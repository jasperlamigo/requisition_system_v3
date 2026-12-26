/* ==========================================================================
 * Live Warehouse Inventory & Auto-Stock Branching (100% Firebase Firestore)
 * Matches Pending Stock Check PR items against `inventory/{itemId}` and
 * automatically classifies each PR as:
 *   - 100% In Stock (Branch A -> RIS)
 *   - Partial Stock (Branch A partial RIS + Branch B remaining -> Budget)
 *   - Out of Stock (Branch B -> Pending Funds Check)
 * Human-in-the-loop: displays recommendation; Warehouse Head confirms.
 * ========================================================================== */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  limit,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  onEffectiveAuthStateChanged,
} from '/js/pg-firestore-client.js';

const escapeHtml = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const normText = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function matchInventoryItem(prItem, inventoryList) {
  const target = normText(prItem.description || prItem.desc || '');
  if (!target) return null;
  let exact = inventoryList.find((inv) => normText(inv.description) === target);
  if (exact) return exact;
  return (
    inventoryList.find((inv) => {
      const n = normText(inv.description);
      return n && (target.includes(n) || n.includes(target));
    }) || null
  );
}

function classifyStockBranch(prItems, inventoryList) {
  if (!Array.isArray(prItems) || !prItems.length) {
    return { branch: 'Out of Stock', badge: 'No items', details: [] };
  }
  let fullCount = 0;
  let partialCount = 0;
  let outCount = 0;

  const details = prItems.map((it) => {
    const reqQty = Math.max(0, Number(it.qty || 1));
    const hit = matchInventoryItem(it, inventoryList);
    const onHand = Math.max(0, Number(hit?.qtyOnHand || 0));
    const issueQty = Math.min(reqQty, onHand);
    const remainingQty = Math.max(0, reqQty - issueQty);
    let state = 'Out of Stock';
    if (onHand >= reqQty && reqQty > 0) {
      state = 'In Stock';
      fullCount++;
    } else if (onHand > 0) {
      state = 'Partial';
      partialCount++;
    } else {
      outCount++;
    }
    return {
      description: it.description || it.desc || 'Item',
      unit: it.unit || '',
      reqQty,
      onHand,
      issueQty,
      remainingQty,
      state,
      inventoryId: hit?.id || '',
    };
  });

  if (fullCount === prItems.length) {
    return { branch: '100% In Stock', badge: 'Auto: Issue Full RIS', details };
  }
  if (fullCount > 0 || partialCount > 0) {
    return { branch: 'Partial Stock', badge: 'Auto: Partial RIS + Funds Check', details };
  }
  return { branch: 'Out of Stock', badge: 'Auto: Route to Funds Check', details };
}

const host = document.getElementById('viewWarehouseInventory') || document.getElementById('viewPoReceiving') || document.querySelector('main');
if (host) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let inventory = [];
  let pendingStockReqs = [];

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    }
  }

  let invSearchQuery = '';
  let invCategoryFilter = 'all';

  function ensureCard() {
    let card = document.getElementById('whSmartInventoryCard');
    if (card) return card;
    card = document.createElement('div');
    card.id = 'whSmartInventoryCard';
    const insideDedicatedView = host.id === 'viewWarehouseInventory';
    card.className = insideDedicatedView ? 'no-print' : 'panel-card no-print';
    if (!insideDedicatedView) card.style.marginTop = '1rem';
    card.innerHTML = `
      <div class="wh-inv-header">
        <div class="wh-inv-title-wrap">
          <div class="wh-inv-icon-badge" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
          </div>
          <h3>Inventory</h3>
        </div>
        <div class="wh-burger-wrap">
          <button type="button" id="whInvBurgerBtn" class="wh-burger-btn" aria-label="Inventory Actions" aria-expanded="false" aria-controls="whInvBurgerMenu" title="Inventory Menu">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>
          <div id="whInvBurgerMenu" class="wh-burger-menu hidden" role="menu">
            <button type="button" id="whOpenAddItemModalBtn" class="wh-burger-item" role="menuitem">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
              <span>Add Item</span>
            </button>
            <button type="button" id="whLoadStdCatalogBtn" class="wh-burger-item" role="menuitem">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
              <span>Load Standard Items</span>
            </button>
          </div>
        </div>
      </div>

      <div class="wh-kpi-strip" id="whAutoMgrSummary" aria-label="Inventory Summary">
        <div class="wh-kpi-card">
          <span class="wh-kpi-label">Total Inventory</span>
          <strong class="wh-kpi-value" id="whKpiTotal">0</strong>
        </div>
        <div class="wh-kpi-card is-warn">
          <span class="wh-kpi-label">Low / Zero Stock</span>
          <strong class="wh-kpi-value" id="whKpiLow">0</strong>
        </div>
        <button type="button" id="whPendingStockBtn" class="wh-kpi-card is-pending is-clickable" title="Open Auto Stock Check">
          <span class="wh-kpi-label">Pending Stock</span>
          <span class="wh-kpi-action-meta">
            <strong class="wh-kpi-value" id="whKpiPending">0</strong>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </span>
        </button>
      </div>

      <div class="wh-inv-filter-bar">
        <div class="wh-search-wrap">
          <svg class="wh-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          <input type="text" id="whInvSearchInput" class="mini-search wh-search-input" placeholder="Search inventory item or unit..." />
        </div>
        <select id="whInvCategorySelect" class="mini-search">
          <option value="all">All Categories</option>
          <option value="Office & Paper Supplies">Office &amp; Paper Supplies</option>
          <option value="Printer, Billing & IT Consumables">Printer, Billing &amp; IT Consumables</option>
          <option value="Electrical, Metering & Line Hardware">Electrical, Metering &amp; Line Hardware</option>
          <option value="Safety Gear & PPE">Safety Gear &amp; PPE</option>
          <option value="Janitorial & Building Supplies">Janitorial &amp; Building Supplies</option>
          <option value="Custom / Other">Custom / Other</option>
        </select>
      </div>

      <div class="table-wrap wh-inv-table-wrap">
        <table class="data-table">
          <thead><tr><th>Item Description</th><th>Unit</th><th>Stock Quantity</th><th>Stock Status</th><th>Quick Adjust</th></tr></thead>
          <tbody id="whInvTableBody"><tr><td colspan="5" class="empty-cell">Loading inventory items...</td></tr></tbody>
        </table>
      </div>
    `;
    host.appendChild(card);

    let addModal = document.getElementById('whAddItemModal');
    if (!addModal) {
      addModal = document.createElement('div');
      addModal.id = 'whAddItemModal';
      addModal.className = 'fm-modal-backdrop hidden no-print';
      addModal.innerHTML = `
        <div class="fm-modal-dialog wh-add-item-dialog" role="dialog" aria-modal="true" aria-labelledby="whAddModalTitle">
          <div class="fm-modal-toolbar">
            <strong id="whAddModalTitle">Add Inventory Item</strong>
            <button type="button" id="whCloseAddModalBtn" class="btn-modal-close-corner" aria-label="Close" title="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
          <form id="whInvAddForm" class="wh-add-modal-form">
            <label class="wh-field-col">
              <span class="wh-field-label">Item Description</span>
              <input type="text" id="whInvDesc" placeholder="e.g., Bond Paper A4" required />
            </label>
            <div class="wh-add-modal-row3">
              <label class="wh-field-col">
                <span class="wh-field-label">Unit</span>
                <input type="text" id="whInvUnit" placeholder="ream / pc / box" required />
              </label>
              <label class="wh-field-col">
                <span class="wh-field-label">Stock Qty</span>
                <input type="number" id="whInvQty" min="0" value="0" required />
              </label>
              <label class="wh-field-col">
                <span class="wh-field-label">Reorder Alert</span>
                <input type="number" id="whInvReorder" min="0" value="5" />
              </label>
            </div>
            <div class="wh-add-modal-actions">
              <button type="button" id="whCancelAddModalBtn" class="wh-action-btn wh-action-secondary">Cancel</button>
              <button type="submit" class="wh-action-btn wh-action-primary">Save Item</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(addModal);
    }

    let autoCheckModal = document.getElementById('whAutoCheckModal');
    if (!autoCheckModal) {
      autoCheckModal = document.createElement('div');
      autoCheckModal.id = 'whAutoCheckModal';
      autoCheckModal.className = 'fm-modal-backdrop hidden no-print';
      autoCheckModal.innerHTML = `
        <div class="fm-modal-dialog wh-autocheck-dialog" role="dialog" aria-modal="true" aria-labelledby="whAutoCheckModalTitle">
          <div class="fm-modal-toolbar">
            <div class="wh-autocheck-title-wrap">
              <span class="wh-autocheck-icon-badge" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
              </span>
              <strong id="whAutoCheckModalTitle">Auto Stock Check</strong>
            </div>
            <button type="button" id="whCloseAutoCheckModalBtn" class="btn-modal-close-corner" aria-label="Close" title="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
          <div class="wh-autocheck-modal-body">
            <div id="whAutoCheckStatusBar" class="wh-autocheck-inline-bar hidden no-print" role="status" aria-live="polite"></div>
            <div id="whLastRisPrintBar" class="wh-autocheck-inline-bar is-success hidden no-print">
              <span id="whLastRisPrintLabel">RIS generated.</span>
              <button type="button" id="whPrintLastRisBtn" class="wh-action-btn wh-action-secondary" style="padding:0.42rem 0.85rem;font-size:0.8rem;">Print RIS</button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>RF Control No.</th><th>Items Check</th><th>Action</th></tr></thead>
                <tbody id="whAutoBranchBody"><tr><td colspan="3" class="empty-cell">No PRs currently in Pending Stock Check.</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(autoCheckModal);
    }

    const burgerBtn = card.querySelector('#whInvBurgerBtn');
    const burgerMenu = card.querySelector('#whInvBurgerMenu');
    const closeBurgerMenu = () => {
      burgerMenu?.classList.add('hidden');
      burgerBtn?.setAttribute('aria-expanded', 'false');
    };
    const openAddModal = () => {
      closeBurgerMenu();
      addModal.classList.remove('hidden');
      setTimeout(() => document.getElementById('whInvDesc')?.focus(), 40);
    };
    const closeAddModal = () => {
      addModal.classList.add('hidden');
    };
    const openAutoCheckModal = () => {
      closeBurgerMenu();
      autoCheckModal.classList.remove('hidden');
    };
    const closeAutoCheckModal = () => {
      autoCheckModal.classList.add('hidden');
    };

    burgerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = burgerMenu?.classList.contains('hidden');
      burgerMenu?.classList.toggle('hidden', !willOpen);
      burgerBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    document.addEventListener('click', (e) => {
      if (!burgerMenu || burgerMenu.classList.contains('hidden')) return;
      if (!e.target.closest('.wh-burger-wrap')) {
        closeBurgerMenu();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeBurgerMenu();
        closeAddModal();
        closeAutoCheckModal();
      }
    });

    card.querySelector('#whPendingStockBtn')?.addEventListener('click', openAutoCheckModal);
    card.querySelector('#whOpenAddItemModalBtn')?.addEventListener('click', openAddModal);
    addModal.querySelector('#whCloseAddModalBtn')?.addEventListener('click', closeAddModal);
    addModal.querySelector('#whCancelAddModalBtn')?.addEventListener('click', closeAddModal);
    addModal.addEventListener('click', (e) => {
      if (e.target === addModal) closeAddModal();
    });
    autoCheckModal.querySelector('#whCloseAutoCheckModalBtn')?.addEventListener('click', closeAutoCheckModal);
    autoCheckModal.addEventListener('click', (e) => {
      if (e.target === autoCheckModal) closeAutoCheckModal();
    });

    card.querySelector('#whInvSearchInput')?.addEventListener('input', (e) => {
      invSearchQuery = String(e.target.value || '').trim().toLowerCase();
      render();
    });

    card.querySelector('#whInvCategorySelect')?.addEventListener('change', (e) => {
      invCategoryFilter = String(e.target.value || 'all');
      render();
    });

    card.querySelector('#whLoadStdCatalogBtn')?.addEventListener('click', async () => {
      const btn = card.querySelector('#whLoadStdCatalogBtn');
      const labelSpan = btn?.querySelector('span');
      if (!btn || !currentUser) return;
      btn.disabled = true;
      const orig = labelSpan ? labelSpan.textContent : 'Load Standard Items';
      if (labelSpan) labelSpan.textContent = 'Loading...';
      try {
        const token = typeof currentUser.getIdToken === 'function' ? await currentUser.getIdToken().catch(() => '') : '';
        const resp = await fetch('/api/pg/inventory/seed-catalog', {
          method: 'POST',
          credentials: 'same-origin',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) {
          notify(data.error || 'Failed to load standard items.', true);
        } else {
          const added = Number(data.addedCount || 0);
          notify(
            added > 0
              ? `Added ${added} standard LEYECO item(s) initialized at 0 stock.`
              : 'All standard LEYECO inventory items are already in the list.'
          );
        }
      } catch (_err) {
        notify('Unable to reach inventory service.', true);
      } finally {
        btn.disabled = false;
        if (labelSpan) labelSpan.textContent = orig;
        closeBurgerMenu();
      }
    });

    addModal.querySelector('#whInvAddForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db || !currentUser) return;
      const desc = document.getElementById('whInvDesc')?.value.trim() || '';
      const unit = document.getElementById('whInvUnit')?.value.trim() || '';
      const qtyOnHand = Math.max(0, Number(document.getElementById('whInvQty')?.value || 0));
      const reorderPoint = Math.max(0, Number(document.getElementById('whInvReorder')?.value || 5));
      if (!desc) return;

      const existing = inventory.find((i) => normText(i.description) === normText(desc));
      if (existing) {
        await updateDoc(doc(db, 'inventory', existing.id), {
          unit,
          qtyOnHand,
          reorderPoint,
          updatedByUid: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        notify(`Updated stock: ${desc} (${qtyOnHand} ${unit})`);
      } else {
        await addDoc(collection(db, 'inventory'), {
          description: desc,
          unit,
          category: 'Custom / Other',
          qtyOnHand,
          reorderPoint,
          createdByUid: currentUser.uid,
          updatedByUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify(`Added inventory item: ${desc} (${qtyOnHand} ${unit})`);
      }
      e.target.reset();
      closeAddModal();
    });

    async function saveDirectStockQty(itemId, rawVal) {
      if (!db || !currentUser || !itemId) return;
      const item = inventory.find((x) => x.id === itemId);
      if (!item) return;
      const parsed = Math.max(0, Math.floor(Number(rawVal)));
      const next = Number.isFinite(parsed) ? parsed : 0;
      await updateDoc(doc(db, 'inventory', itemId), {
        qtyOnHand: next,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      notify(`Saved stock for ${item.description}: ${next} ${item.unit || ''}`.trim());
    }

    card.querySelector('#whInvTableBody')?.addEventListener('click', async (e) => {
      const saveBtn = e.target.closest('[data-inv-save-id]');
      if (saveBtn) {
        const id = saveBtn.dataset.invSaveId;
        const row = saveBtn.closest('tr');
        const input = row?.querySelector('.wh-stock-num-input');
        if (id && input) {
          saveBtn.disabled = true;
          try {
            await saveDirectStockQty(id, input.value);
          } finally {
            saveBtn.disabled = false;
          }
        }
        return;
      }

      const btn = e.target.closest('[data-inv-adj]');
      if (!btn || !db || !currentUser) return;
      const id = btn.dataset.invId;
      const delta = Number(btn.dataset.invAdj || 0);
      const item = inventory.find((x) => x.id === id);
      if (!item) return;
      const next = Math.max(0, Number(item.qtyOnHand || 0) + delta);
      await updateDoc(doc(db, 'inventory', id), {
        qtyOnHand: next,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    });

    card.querySelector('#whInvTableBody')?.addEventListener('keydown', async (e) => {
      const input = e.target.closest('.wh-stock-num-input');
      if (!input || e.key !== 'Enter') return;
      e.preventDefault();
      const id = input.dataset.invInputId;
      if (id) {
        await saveDirectStockQty(id, input.value);
      }
    });

    let lastRisRecord = null;
    const printCenteredDoc = (title, metaLines, rowsHtml, sigRef) => {
      const customHtml = `<!doctype html><html><head><title>${escapeHtml(title)}</title><style>body{font-family:sans-serif;max-width:740px;margin:24px auto;padding:16px;color:#0f172a}h2{text-align:center;margin:0 0 4px}p.meta{text-align:center;font-size:12px;margin:2px 0}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}th,td{border:1px solid #334155;padding:6px 8px;text-align:left}.sig{margin-top:34px;text-align:center}.sig img{max-height:56px}@media print{@page{margin:12mm}}</style></head><body><h2>REQUISITION SYSTEM</h2><p class="meta"><strong>${escapeHtml(title)}</strong></p>${metaLines.map((m) => `<p class="meta">${escapeHtml(m)}</p>`).join('')}<table><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="sig">${sigRef && (String(sigRef).startsWith('data:') || String(sigRef).startsWith('http')) ? `<img src="${escapeHtml(sigRef)}" alt="Signature" />` : ''}<div><strong>Warehouse Section Head</strong></div></div></body></html>`;
      window.LeyecoRequisitionStore?.triggerSmartPrint?.({
        customHtml,
        orientation: 'portrait',
        fileName: `${title || 'RIS'}.pdf`,
      });
    };
    autoCheckModal.querySelector('#whPrintLastRisBtn')?.addEventListener('click', () => {
      if (!lastRisRecord) return;
      const rows = (lastRisRecord.items || []).map((i) => `<tr><td>${escapeHtml(i.description || '')}</td><td>${escapeHtml(i.issueQty ?? i.reqQty ?? 1)}</td><td>${escapeHtml(i.unit || '')}</td><td>${escapeHtml(i.state || lastRisRecord.branch)}</td></tr>`).join('');
      printCenteredDoc(`REQUISITION & ISSUE SLIP (${lastRisRecord.risNo})`, [`RF Control No.: ${lastRisRecord.rfNo}`, `Branch: ${lastRisRecord.branch}`, `Date: ${new Date().toLocaleDateString('en-PH')}`], rows, lastRisRecord.signatureRef);
    });

    const statusBarEl = autoCheckModal.querySelector('#whAutoCheckStatusBar');
    const setAutoCheckStatus = (message = '', tone = 'info') => {
      if (!statusBarEl) return;
      if (!message) {
        statusBarEl.textContent = '';
        statusBarEl.classList.add('hidden');
        statusBarEl.classList.remove('is-success', 'is-error');
        return;
      }
      statusBarEl.textContent = String(message);
      statusBarEl.classList.remove('hidden', 'is-success', 'is-error');
      if (tone === 'success') statusBarEl.classList.add('is-success');
      if (tone === 'error') statusBarEl.classList.add('is-error');
    };

    autoCheckModal.querySelector('#whAutoBranchBody')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-apply-branch]');
      if (!btn || btn.disabled || !db || !currentUser) return;
      const reqId = btn.dataset.reqId;
      const branch = btn.dataset.applyBranch;
      const req = pendingStockReqs.find((r) => r.id === reqId);
      if (!req) return;

      const reqOwnerUid = String(req.ownerUid || req.requestorUid || '').trim();
      const reqStage = String(req.currentStage || req.current_stage || '').trim();
      if (reqStage && reqStage !== 'Warehouse Section Head' && reqStage !== 'Warehouse Head') {
        const msg = `This requisition is already at ${reqStage}. Refreshing queue.`;
        setAutoCheckStatus(msg, 'error');
        notify(msg, true);
        return;
      }

      const rfNo = String(req.rfControlNo || req.rf_control_no || reqId).trim();
      const prevBtnHtml = btn.innerHTML;

      btn.disabled = true;
      btn.style.opacity = '0.6';
      btn.classList.add('is-loading');
      setAutoCheckStatus(`Signing & processing ${rfNo}...`, 'info');
      try {
        const userEmail = String(currentUser.email || '').trim().toLowerCase();
        // Mandatory signature gate: check popover/store cache first (0ms), else user_signatures/{uid}, email fallback, users/{uid}, else prompt
        const cachedSigState =
          window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.('Warehouse Section Head') ||
          window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.('Warehouse Head') ||
          null;
        let u = {};
        let sigDoc = {};
        let sigRef =
          (typeof window.LeyecoUserPopover?.getSavedOfficialSignature === 'function'
            ? window.LeyecoUserPopover.getSavedOfficialSignature('Warehouse Section Head') ||
              window.LeyecoUserPopover.getSavedOfficialSignature('Warehouse Head')
            : '') ||
          cachedSigState?.specimenSignature ||
          '';

        if (!sigRef) {
          const [uSnap, sigSnap] = await Promise.all([
            getDoc(doc(db, 'users', currentUser.uid)).catch(() => null),
            getDoc(doc(db, 'user_signatures', currentUser.uid)).catch(() => null),
          ]);
          u = uSnap?.exists() ? uSnap.data() : {};
          sigDoc = sigSnap?.exists() ? sigSnap.data() : {};

          if (!sigDoc?.specimenSignature && userEmail) {
            try {
              const byEmailSnap = await getDocs(
                query(collection(db, 'user_signatures'), where('email', '==', userEmail), limit(1))
              );
              if (!byEmailSnap.empty) {
                sigDoc = byEmailSnap.docs[0].data() || {};
              }
            } catch (_e) {
              // ignore email lookup fallback error
            }
          }

          sigRef =
            sigDoc.specimenSignature ||
            sigDoc.signatureDataUrl ||
            sigDoc.signatureUrl ||
            sigDoc.signature_data_url ||
            u.specimenSignature ||
            u.signatureDataUrl ||
            u.signatureUrl ||
            u.signature_data_url ||
            '';
        }

        if (!sigRef && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
          const resSig = await window.LeyecoUserPopover
            .obtainActionSignature({
              actionLabel: `approve & route ${rfNo}`,
              roleKey: 'Warehouse Section Head',
            })
            .catch(() => null);
          sigRef = typeof resSig === 'string' ? resSig : resSig?.dataUrl || resSig?.url || '';
        }

        if (!sigRef) {
          const gateMsg = 'Mandatory Signature Gate: Please save/draw your digital signature before issuing RIS or routing.';
          setAutoCheckStatus(gateMsg, 'error');
          notify(gateMsg, true);
          return;
        }

        const isFullStock = branch === '100% In Stock';
        const isPartialStock = branch === 'Partial Stock';
        const stockResult = isFullStock ? 'in_stock' : isPartialStock ? 'partial' : 'out_of_stock';
        const stockBranchLabel = isFullStock
          ? 'Branch A (In Stock)'
          : isPartialStock
            ? 'Branch A (Partial RIS)'
            : 'Branch B (Out of Stock)';
        const nextStatus = isFullStock ? 'Completed - Issued from Stock' : 'Pending Funds Check';
        const risNo = isFullStock || isPartialStock
          ? `RIS-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`
          : '';
        const classified = classifyStockBranch(req.items || [], inventory);
        const updatedItems = Array.isArray(req.items)
          ? req.items.map((it, idx) => {
              const det = classified.details[idx];
              if (!det) return it;
              const unitStr = String(it.unit || det.unit || '').trim();
              const whInvStr = `${det.issueQty}${unitStr ? ` ${unitStr}` : ''}`.trim();
              const balStr = `${det.remainingQty}${unitStr ? ` ${unitStr}` : ''}`.trim();
              return {
                ...it,
                warehouse_inventory: whInvStr,
                balance_for_purchase: balStr,
              };
            })
          : [];

        const popUser = typeof window.LeyecoUserPopover?.getCurrentUser === 'function' ? window.LeyecoUserPopover.getCurrentUser() : null;
        const approverDisplayName = String(
          popUser?.full_name || popUser?.fullName || u.full_name || u.fullName || u.name || sigDoc.fullName || currentUser.displayName || currentUser.email || 'Warehouse Head'
        ).slice(0, 120);
        const signedAtStr = new Date().toLocaleString('en-PH').slice(0, 64);
        const safeSigRef = String(sigRef).slice(0, 220000);
        const auditEntry = {
          actorUid: String(currentUser.uid || ''),
          approverName: approverDisplayName,
          role: 'Warehouse Section Head',
          slotKey: 'inventory_checked',
          action: (risNo ? `Stock Check (${branch}) — ${risNo}` : `Approved & Routed (${branch})`).slice(0, 80),
          remarks: `Routed to ${nextStatus}`.slice(0, 400),
          timestamp: signedAtStr,
          signatureRef: `${rfNo}/inventory_checked`,
          signatureDataUrl: safeSigRef,
        };

        const existingSigs = req.signatories && typeof req.signatories === 'object' ? req.signatories : {};
        const nextSignatories = {
          ...existingSigs,
          inventory_checked: {
            ...(existingSigs.inventory_checked || {}),
            role_label: existingSigs.inventory_checked?.role_label || 'Warehouse Section Head',
            name: approverDisplayName,
            signature_data_url: safeSigRef,
            signed_at: signedAtStr,
            status: 'signed',
          },
        };

        const nextStage = isFullStock ? 'Completed - Issued from Stock' : 'Budget Officer';
        const existingHist = Array.isArray(req.approval_history)
          ? req.approval_history
          : Array.isArray(req.approvalHistory)
            ? req.approvalHistory
            : [];
        const nextHistory = existingHist.concat([auditEntry]).slice(-30);

        const reqPatch = {
          status: nextStatus,
          currentStage: nextStage,
          current_stage: nextStage,
          stock_result: stockResult,
          stock_branch: stockBranchLabel,
          items: updatedItems,
          ...(isFullStock ? { issued_from_stock: true } : {}),
          ...(isPartialStock ? { partial_ris: true } : {}),
          ...(risNo ? { risNo, ris_no: risNo } : {}),
          signatories: nextSignatories,
          approvalHistory: nextHistory,
          approval_history: nextHistory,
          updatedAt: serverTimestamp(),
        };

        await updateDoc(doc(db, 'requisitions', reqId), reqPatch);

        pendingStockReqs = pendingStockReqs.filter((r) => r.id !== reqId);
        render();
        refreshAutoManagerStatus();

        // Immediately sync LeyecoRequisitionStore so Needs Your Signature, Warehouse History, and badges update without waiting for SSE
        const Store = window.LeyecoRequisitionStore;
        try {
          if (Store && typeof Store.getRequisitions === 'function' && typeof Store.applyCloudState === 'function') {
            const currentReqs = Store.getRequisitions();
            const mergedReqs = currentReqs.map((item) => {
              const itemReqId = String(item?.reqId || '');
              const itemNumId = Number(item?.id || 0);
              const targetNumId = Number(req.numericId || req.id || 0);
              if ((itemReqId && itemReqId === reqId) || (targetNumId && itemNumId === targetNumId)) {
                return {
                  ...item,
                  status: nextStatus,
                  current_stage: nextStage,
                  stock_result: stockResult,
                  stock_branch: stockBranchLabel,
                  items: updatedItems,
                  ...(isFullStock ? { issued_from_stock: true } : {}),
                  ...(isPartialStock ? { partial_ris: true } : {}),
                  ...(risNo ? { risNo, ris_no: risNo } : {}),
                  signatories: nextSignatories,
                  approval_history: nextHistory,
                };
              }
              return item;
            });
            Store.applyCloudState({ requisitions: mergedReqs });
          }
          Store?.refreshFromCloud?.().catch(() => {});
        } catch (_e) {
          // ignore local store sync error
        }

        try {
          window.LeyecoFirebaseSDK?.dismissNotificationsByRef?.(rfNo, {
            targetRoles: ['Warehouse Section Head', 'Warehouse Head'],
            titleIncludes: ['new requisition', 'resubmitted', 'signed (', 'ready for', 'returned', 'disapproved'],
          })?.catch?.(() => {});
        } catch (_e) {
          // ignore notif cleanup error
        }

        const doneMsg = `Applied "${stockBranchLabel}"${risNo ? ` (${risNo})` : ''} → ${nextStatus}`;
        setAutoCheckStatus(doneMsg, 'success');

        if (risNo) {
          lastRisRecord = { risNo, rfNo, branch: stockBranchLabel, items: classified.details, signatureRef: sigRef };
          const bar = autoCheckModal.querySelector('#whLastRisPrintBar');
          const lbl = autoCheckModal.querySelector('#whLastRisPrintLabel');
          if (lbl) lbl.textContent = `Generated ${risNo} for ${rfNo} (${stockBranchLabel}).`;
          bar?.classList.remove('hidden');
        } else if (!pendingStockReqs.length) {
          setTimeout(() => {
            setAutoCheckStatus('');
            closeAutoCheckModal();
          }, 550);
        }

        await addDoc(collection(db, 'notifications'), {
          numericId: Date.now(),
          targetUid: reqOwnerUid,
          targetRole: isFullStock ? 'Requestor' : 'Budget Officer',
          title: `Auto-Stock Branch: ${rfNo}`,
          message: `Warehouse Head applied "${stockBranchLabel}"${risNo ? ` (${risNo})` : ''} -> ${nextStatus}.`,
          type: 'signature',
          ref: rfNo,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});

        notify(doneMsg);
      } catch (err) {
        const errMsg = `Unable to update PR: ${err?.message || 'Permission denied.'}`;
        setAutoCheckStatus(errMsg, 'error');
        notify(errMsg, true);
      } finally {
        btn.disabled = false;
        btn.style.opacity = '';
        btn.classList.remove('is-loading');
        if (btn.innerHTML !== prevBtnHtml) btn.innerHTML = prevBtnHtml;
      }
    });

    return card;
  }

  function render() {
    ensureCard();
    const invCountBadge = document.getElementById('menuInventoryCount');
    if (invCountBadge) invCountBadge.textContent = String(inventory.length);
    const invBody = document.getElementById('whInvTableBody');
    const brBody = document.getElementById('whAutoBranchBody');

    const totalEl = document.getElementById('whKpiTotal');
    const lowEl = document.getElementById('whKpiLow');
    const pendingEl = document.getElementById('whKpiPending');
    const lowCountLive = inventory.filter((it) => {
      const qty = Math.max(0, Number(it.qtyOnHand || 0));
      const rp = Math.max(0, Number(it.reorderPoint || 5));
      return qty === 0 || qty <= rp;
    }).length;
    if (totalEl) totalEl.textContent = String(inventory.length);
    if (lowEl) lowEl.textContent = String(lowCountLive);
    if (pendingEl) pendingEl.textContent = String(pendingStockReqs.length);

    if (invBody) {
      const filtered = inventory
        .filter((it) => {
          const itemCat = String(it.category || 'Custom / Other');
          if (invCategoryFilter !== 'all' && itemCat !== invCategoryFilter) {
            return false;
          }
          if (invSearchQuery) {
            const hay = `${it.description || ''} ${it.unit || ''} ${itemCat}`.toLowerCase();
            if (!hay.includes(invSearchQuery)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const catCmp = String(a.category || 'zzz').localeCompare(String(b.category || 'zzz'));
          if (catCmp !== 0) return catCmp;
          return String(a.description || '').localeCompare(String(b.description || ''));
        });

      if (!filtered.length) {
        invBody.innerHTML = inventory.length
          ? '<tr><td colspan="5" class="empty-cell">No inventory items match your search or category filter.</td></tr>'
          : '<tr><td colspan="5" class="empty-cell">No inventory items yet. Click "Load Standard Items" above to populate the LEYECO catalog at 0 stock.</td></tr>';
      } else {
        invBody.innerHTML = filtered
          .map((it) => {
            const qty = Math.max(0, Number(it.qtyOnHand || 0));
            const reorderPt = Math.max(0, Number(it.reorderPoint || 5));
            const isZero = qty === 0;
            const low = qty > 0 && qty <= reorderPt;
            const statusPill = isZero
              ? '<span class="wh-status-badge is-zero">No Stock (0)</span>'
              : low
                ? '<span class="wh-status-badge is-low">Low Stock</span>'
                : '<span class="wh-status-badge is-ok">In Stock</span>';
            const catBadge = it.category
              ? `<div class="wh-item-cat-sub">${escapeHtml(it.category)}</div>`
              : '';
            return `<tr>
              <td>
                <strong>${escapeHtml(it.description)}</strong>
                ${catBadge}
              </td>
              <td><span class="wh-unit-label">${escapeHtml(it.unit)}</span></td>
              <td>
                <div class="wh-stock-edit-wrap">
                  <input type="number" min="0" step="1" class="wh-stock-num-input" data-inv-input-id="${escapeHtml(it.id)}" value="${qty}" aria-label="Stock quantity for ${escapeHtml(it.description)}" />
                  <button type="button" class="wh-stock-save-btn" data-inv-save-id="${escapeHtml(it.id)}" title="Save stock quantity">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    <span>Save</span>
                  </button>
                </div>
              </td>
              <td>${statusPill}</td>
              <td>
                <div class="wh-adj-group">
                  <button type="button" class="wh-adj-btn is-minus" data-inv-id="${escapeHtml(it.id)}" data-inv-adj="-1" title="Decrease stock by 1">−1</button>
                  <button type="button" class="wh-adj-btn is-plus" data-inv-id="${escapeHtml(it.id)}" data-inv-adj="5" title="Increase stock by 5">+5</button>
                </div>
              </td>
            </tr>`;
          })
          .join('');
      }
    }

    if (brBody) {
      if (!pendingStockReqs.length) {
        brBody.innerHTML = '<tr><td colspan="3" class="empty-cell">No PRs currently in Pending Stock Check.</td></tr>';
      } else {
        brBody.innerHTML = pendingStockReqs
          .map((r) => {
            const res = classifyStockBranch(r.items || [], inventory);
            const summary = res.details
              .map((d) => `${escapeHtml(d.description)}: <strong>${d.onHand}/${d.reqQty}</strong> (${d.state})`)
              .join('<br>');
            const btnTitle =
              res.branch === '100% In Stock'
                ? 'In Stock — Confirm Full RIS'
                : res.branch === 'Partial Stock'
                  ? 'Partial Stock — Issue Partial RIS & Route to Funds Check'
                  : 'Out of Stock — Route to Funds Check';
            const btnTone =
              res.branch === '100% In Stock'
                ? 'is-full'
                : res.branch === 'Partial Stock'
                  ? 'is-partial'
                  : 'is-purchase';
            const actionIcon =
              res.branch === '100% In Stock'
                ? '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>'
                : res.branch === 'Partial Stock'
                  ? '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>'
                  : '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 16 16 12 12 8"></polyline><line x1="8" y1="12" x2="16" y2="12"></line></svg>';
            return `<tr>
              <td><strong>${escapeHtml(r.rfControlNo || r.rf_control_no || r.id)}</strong></td>
              <td><small class="wh-branch-items-summary">${summary || '—'}</small></td>
              <td>
                <button type="button" class="wh-branch-icon-only ${btnTone}" data-req-id="${escapeHtml(r.id)}" data-apply-branch="${escapeHtml(res.branch)}" title="${btnTitle}" aria-label="${btnTitle}">
                  ${actionIcon}
                </button>
              </td>
            </tr>`;
          })
          .join('');
      }
    }
  }

  function renderAutoManagerStatus(statusData) {
    if (!statusData) return;
    const totalEl = document.getElementById('whKpiTotal');
    const lowEl = document.getElementById('whKpiLow');
    const pendingEl = document.getElementById('whKpiPending');
    if (totalEl && typeof statusData.inventoryCount === 'number') totalEl.textContent = String(statusData.inventoryCount);
    if (lowEl && typeof statusData.lowStockCount === 'number') lowEl.textContent = String(statusData.lowStockCount);
    if (pendingEl && typeof statusData.pendingStockChecksCount === 'number') pendingEl.textContent = String(statusData.pendingStockChecksCount);
  }

  async function refreshAutoManagerStatus() {
    if (!currentUser) return;
    try {
      const token = typeof currentUser.getIdToken === 'function' ? await currentUser.getIdToken().catch(() => '') : '';
      const resp = await fetch('/api/pg/auto-manager/status', {
        credentials: 'same-origin',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data?.ok) renderAutoManagerStatus(data);
    } catch (_err) {
      // ignore transient network errors
    }
  }

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfg = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfg);
    auth = getAuth(app);
    db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);

    onEffectiveAuthStateChanged(auth, (user) => {
      if (!user) return;
      currentUser = user;
      refreshAutoManagerStatus();
      onSnapshot(
        collection(db, 'inventory'),
        (snap) => {
          inventory = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          render();
          refreshAutoManagerStatus();
        },
        () => {}
      );
      onSnapshot(
        query(collection(db, 'requisitions'), where('status', 'in', ['Pending Stock Check', 'Pending Approval'])),
        (snap) => {
          pendingStockReqs = snap.docs
            .map((d) => {
              const raw = d.data() || {};
              return { ...raw, id: d.id, reqId: raw.reqId || d.id };
            })
            .filter((r) => {
              const st = String(r.currentStage || r.current_stage || '').trim();
              return st === 'Warehouse Section Head' || st === 'Warehouse Head';
            });
          render();
          refreshAutoManagerStatus();
        },
        () => {}
      );
    });
  }

  window.LeyecoSmartStock = { classifyStockBranch, refreshAutoManagerStatus };
  init().catch((err) => console.warn('Smart inventory init:', err.message));
}
