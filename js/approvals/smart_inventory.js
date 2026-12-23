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
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  getDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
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

const host = document.getElementById('viewPoReceiving') || document.querySelector('main');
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

  function ensureCard() {
    let card = document.getElementById('whSmartInventoryCard');
    if (card) return card;
    card = document.createElement('section');
    card.id = 'whSmartInventoryCard';
    card.className = 'panel-card no-print';
    card.style.marginTop = '1rem';
    card.innerHTML = `
      <div class="panel-head" style="padding:0 0 0.75rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">
        <div>
          <h3 style="margin:0;">Live Inventory &amp; Stock Check Assistant</h3>
          <p id="whAutoMgrSummary" style="margin:0.2rem 0 0;font-size:0.8rem;opacity:0.78;">Checks live inventory automatically and recommends Branch A (RIS) / Partial / Branch B (Funds Check) — manual review &amp; signature required at every stage.</p>
        </div>
        <button type="button" id="whRunAutoMgrBtn" class="primary-3d-btn" style="padding:0.4rem 0.85rem;font-size:0.82rem;white-space:nowrap;">Run Auto-Check</button>
      </div>

      <form id="whInvAddForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:0.5rem;margin-bottom:0.85rem;">
        <input type="text" id="whInvDesc" placeholder="Item description (e.g., Bond Paper A4)" required />
        <input type="text" id="whInvUnit" placeholder="Unit (ream / pc / box)" required />
        <input type="number" id="whInvQty" min="0" value="0" placeholder="Qty on Hand" required />
        <input type="number" id="whInvReorder" min="0" value="5" placeholder="Reorder Pt" />
        <button type="submit" class="wh-inv-add-icon-btn" aria-label="Add or Update Stock" title="Add / Update Stock">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>
      </form>

      <div class="table-wrap" style="margin-bottom:1rem;">
        <table class="data-table">
          <thead><tr><th>Item Description</th><th>Unit</th><th>Qty on Hand</th><th>Reorder Alert</th><th>Quick Adjust</th></tr></thead>
          <tbody id="whInvTableBody"><tr><td colspan="5" class="empty-cell">No inventory items yet.</td></tr></tbody>
        </table>
      </div>

      <h4 style="margin:0.5rem 0;">Auto-Stock Check Suggestions (Pending Stock Check Queue)</h4>
      <div id="whLastRisPrintBar" class="alert-banner success hidden no-print" style="margin-top:0.75rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">
        <span id="whLastRisPrintLabel">RIS generated.</span>
        <button type="button" id="whPrintLastRisBtn" class="ghost-3d-btn" style="padding:0.3rem 0.7rem;font-size:0.8rem;font-weight:700;">Print RIS</button>
      </div>
      <div class="table-wrap" style="margin-bottom:1rem;">
        <table class="data-table">
          <thead><tr><th>RF Control No.</th><th>Items Check</th><th>Suggested Branch</th><th>Action</th></tr></thead>
          <tbody id="whAutoBranchBody"><tr><td colspan="4" class="empty-cell">No PRs currently in Pending Stock Check.</td></tr></tbody>
        </table>
      </div>

      <h4 style="margin:0.5rem 0;">Auto-Manager Decisions Log (Own-Role Auto-Sign &amp; Stock Routing)</h4>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>RF Control No.</th><th>Stage &amp; Decision</th><th>Destination</th><th>Signer</th><th>Time</th></tr></thead>
          <tbody id="whAutoMgrLogBody"><tr><td colspan="5" class="empty-cell">No automatic decisions recorded yet.</td></tr></tbody>
        </table>
      </div>
    `;
    host.appendChild(card);

    card.querySelector('#whRunAutoMgrBtn')?.addEventListener('click', async () => {
      const btn = card.querySelector('#whRunAutoMgrBtn');
      if (!btn || !currentUser) return;
      btn.disabled = true;
      const orig = btn.textContent;
      btn.textContent = 'Checking...';
      try {
        const token = await currentUser.getIdToken();
        const resp = await fetch('/api/pg/auto-manager/run', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) {
          notify(data.error || 'Auto-Check failed.', true);
        } else {
          renderAutoManagerStatus(data.status || null);
          const count = Number(data.decisions?.length || 0);
          notify(
            count > 0
              ? `Auto-Manager processed ${count} stage action(s) and updated routing.`
              : `Auto-Check complete: scanned ${Number(data.scanned || 0)} active request(s).`
          );
          if (typeof window.LeyecoRequisitionStore?.syncFromServer === 'function') {
            window.LeyecoRequisitionStore.syncFromServer();
          }
        }
      } catch (_err) {
        notify('Unable to reach Auto-Manager service.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });

    card.querySelector('#whInvAddForm')?.addEventListener('submit', async (e) => {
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
    });

    card.querySelector('#whInvTableBody')?.addEventListener('click', async (e) => {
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

    let lastRisRecord = null;
    const printCenteredDoc = (title, metaLines, rowsHtml, sigRef) => {
      const w = window.open('', '_blank', 'width=820,height=680');
      if (!w) return;
      w.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>body{font-family:sans-serif;max-width:740px;margin:24px auto;padding:16px;color:#0f172a}h2{text-align:center;margin:0 0 4px}p.meta{text-align:center;font-size:12px;margin:2px 0}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}th,td{border:1px solid #334155;padding:6px 8px;text-align:left}.sig{margin-top:34px;text-align:center}.sig img{max-height:56px}@media print{@page{margin:12mm}}</style></head><body><h2>REQUISITION SYSTEM</h2><p class="meta"><strong>${escapeHtml(title)}</strong></p>${metaLines.map((m) => `<p class="meta">${escapeHtml(m)}</p>`).join('')}<table><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="sig">${sigRef && String(sigRef).startsWith('data:') || String(sigRef).startsWith('http') ? `<img src="${escapeHtml(sigRef)}" alt="Signature" />` : ''}<div><strong>Warehouse Section Head</strong></div></div><script>window.onload=()=>window.print();<\/script></body></html>`);
      w.document.close();
    };
    card.querySelector('#whPrintLastRisBtn')?.addEventListener('click', () => {
      if (!lastRisRecord) return;
      const rows = (lastRisRecord.items || []).map((i) => `<tr><td>${escapeHtml(i.description || '')}</td><td>${escapeHtml(i.issueQty ?? i.reqQty ?? 1)}</td><td>${escapeHtml(i.unit || '')}</td><td>${escapeHtml(i.state || lastRisRecord.branch)}</td></tr>`).join('');
      printCenteredDoc(`REQUISITION & ISSUE SLIP (${lastRisRecord.risNo})`, [`RF Control No.: ${lastRisRecord.rfNo}`, `Branch: ${lastRisRecord.branch}`, `Date: ${new Date().toLocaleDateString('en-PH')}`], rows, lastRisRecord.signatureRef);
    });

    card.querySelector('#whAutoBranchBody')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-apply-branch]');
      if (!btn || !db || !currentUser) return;
      const reqId = btn.dataset.reqId;
      const branch = btn.dataset.applyBranch;
      const req = pendingStockReqs.find((r) => r.id === reqId);
      if (!req) return;

      const reqOwnerUid = String(req.ownerUid || req.requestorUid || '').trim();

      const reqStage = String(req.currentStage || '').trim();
      if (reqStage && reqStage !== 'Warehouse Section Head' && reqStage !== 'Warehouse Head') {
        notify(`This requisition is already at ${reqStage}. Refreshing queue.`, true);
        return;
      }

      const rfNo = String(req.rfControlNo || req.rf_control_no || reqId).trim();

      // Mandatory signature gate
      const uSnap = await getDoc(doc(db, 'users', currentUser.uid)).catch(() => null);
      const u = uSnap?.exists() ? uSnap.data() : {};
      let sigRef = u.signatureUrl || u.signature_data_url || u.specimenSignature || '';
      if (!sigRef && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
        const resSig = await window.LeyecoUserPopover.obtainActionSignature({ title: 'Warehouse Head Signature Required' }).catch(() => null);
        sigRef = resSig?.dataUrl || resSig?.url || '';
      }
      if (!sigRef) {
        notify('Mandatory Signature Gate: Please save/draw your digital signature before issuing RIS or routing.', true);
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
      const approverDisplayName = String(
        u.fullName || u.name || currentUser.displayName || currentUser.email || 'Warehouse Head'
      ).slice(0, 120);
      const signedAtStr = new Date().toLocaleString('en-PH').slice(0, 64);
      const safeSigRef = String(sigRef).slice(0, 220000);
      const auditEntry = {
        approverName: approverDisplayName,
        role: 'Warehouse Section Head',
        slotKey: 'inventory_checked',
        action: (risNo ? `Stock Check (${branch}) — ${risNo}` : `Approved & Routed (${branch})`).slice(0, 80),
        remarks: `Routed to ${nextStatus}`.slice(0, 400),
        timestamp: signedAtStr,
        signatureDataUrl: safeSigRef,
      };

      const existingSigs = req.signatories && typeof req.signatories === 'object' ? req.signatories : {};
      const nextSignatories = {
        ...existingSigs,
        inventory_checked: {
          name: approverDisplayName,
          signature_data_url: safeSigRef,
          signed_at: signedAtStr,
          status: 'signed',
        },
      };

      const nextStage = isFullStock ? 'Completed - Issued from Stock' : 'Budget Officer';
      const nextHistory = Array.isArray(req.approvalHistory)
        ? req.approvalHistory.concat([auditEntry]).slice(-30)
        : [auditEntry];

      try {
        await updateDoc(doc(db, 'requisitions', reqId), {
          status: nextStatus,
          currentStage: nextStage,
          stock_result: stockResult,
          stock_branch: stockBranchLabel,
          ...(isFullStock ? { issued_from_stock: true } : {}),
          ...(isPartialStock ? { partial_ris: true } : {}),
          ...(risNo ? { risNo, ris_no: risNo } : {}),
          signatories: nextSignatories,
          approvalHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        notify(`Unable to update PR: ${err?.message || 'Permission denied.'}`, true);
        return;
      }

      if (risNo) {
        lastRisRecord = { risNo, rfNo, branch: stockBranchLabel, items: classified.details, signatureRef: sigRef };
        const bar = card.querySelector('#whLastRisPrintBar');
        const lbl = card.querySelector('#whLastRisPrintLabel');
        if (lbl) lbl.textContent = `Generated ${risNo} for ${rfNo} (${stockBranchLabel}).`;
        bar?.classList.remove('hidden');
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

      notify(`Applied "${stockBranchLabel}"${risNo ? ` (${risNo})` : ''} -> ${nextStatus}`);
    });

    return card;
  }

  function render() {
    ensureCard();
    const invBody = document.getElementById('whInvTableBody');
    const brBody = document.getElementById('whAutoBranchBody');

    if (invBody) {
      if (!inventory.length) {
        invBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No inventory items yet. Add items above to enable Auto-Stock Branching.</td></tr>';
      } else {
        invBody.innerHTML = inventory
          .map((it) => {
            const low = Number(it.qtyOnHand || 0) <= Number(it.reorderPoint || 5);
            return `<tr>
              <td><strong>${escapeHtml(it.description)}</strong></td>
              <td>${escapeHtml(it.unit)}</td>
              <td><strong>${Number(it.qtyOnHand || 0)}</strong></td>
              <td>${low ? '<span class="status-pill" style="background:rgba(225,29,72,.15);color:#be123c;">Low Stock</span>' : '<span class="status-pill">OK</span>'}</td>
              <td style="display:flex;gap:0.3rem;">
                <button type="button" class="ghost-3d-btn" data-inv-id="${escapeHtml(it.id)}" data-inv-adj="-1" style="padding:0.2rem 0.5rem;">-1</button>
                <button type="button" class="ghost-3d-btn" data-inv-id="${escapeHtml(it.id)}" data-inv-adj="5" style="padding:0.2rem 0.5rem;">+5</button>
              </td>
            </tr>`;
          })
          .join('');
      }
    }

    if (brBody) {
      if (!pendingStockReqs.length) {
        brBody.innerHTML = '<tr><td colspan="4" class="empty-cell">No PRs currently in Pending Stock Check.</td></tr>';
      } else {
        brBody.innerHTML = pendingStockReqs
          .map((r) => {
            const res = classifyStockBranch(r.items || [], inventory);
            const summary = res.details
              .map((d) => `${escapeHtml(d.description)}: ${d.onHand}/${d.reqQty} (${d.state})`)
              .join('<br>');
            const btnLabel =
              res.branch === '100% In Stock'
                ? 'Confirm Full RIS'
                : res.branch === 'Partial Stock'
                  ? 'Apply Partial + Funds Check'
                  : 'Route to Funds Check';
            return `<tr>
              <td><strong>${escapeHtml(r.rfControlNo || r.rf_control_no || r.id)}</strong></td>
              <td><small>${summary || '—'}</small></td>
              <td><span class="status-pill">${escapeHtml(res.badge)}</span></td>
              <td><button type="button" class="primary-3d-btn" data-req-id="${escapeHtml(r.id)}" data-apply-branch="${escapeHtml(res.branch)}">${btnLabel}</button></td>
            </tr>`;
          })
          .join('');
      }
    }
  }

  let autoMgrEntries = [];

  function renderAutoManagerStatus(statusData) {
    if (statusData && Array.isArray(statusData.entries)) {
      autoMgrEntries = statusData.entries;
    }
    const sumEl = document.getElementById('whAutoMgrSummary');
    if (sumEl && statusData) {
      sumEl.textContent = `Inventory: ${Number(statusData.inventoryCount || 0)} item(s) • Low Stock: ${Number(statusData.lowStockCount || 0)} • Pending Stock Check: ${Number(statusData.pendingStockChecksCount || 0)}`;
    }
    const logBody = document.getElementById('whAutoMgrLogBody');
    if (!logBody) return;
    if (!autoMgrEntries.length) {
      logBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No automatic decisions recorded yet.</td></tr>';
      return;
    }
    logBody.innerHTML = autoMgrEntries
      .slice(0, 15)
      .map((entry) => {
        const dest = escapeHtml(entry.destination || '—');
        const badgeStyle = String(entry.branch || '').includes('In Stock')
          ? 'background:rgba(16,185,129,.15);color:#047857;'
          : String(entry.branch || '').includes('Partial')
            ? 'background:rgba(245,158,11,.18);color:#b45309;'
            : 'background:rgba(14,165,233,.14);color:#0369a1;';
        return `<tr>
          <td><strong>${escapeHtml(entry.rfControlNo || entry.reqId || '')}</strong></td>
          <td>
            <div style="font-weight:700;font-size:0.82rem;">${escapeHtml(entry.action || '')}</div>
            <div style="font-size:0.74rem;opacity:0.78;">${escapeHtml(entry.reason || '')}</div>
          </td>
          <td><span class="status-pill" style="${badgeStyle}">${dest}</span></td>
          <td>${escapeHtml(entry.signedBy || '—')}</td>
          <td><small>${escapeHtml(entry.timestamp || '')}</small></td>
        </tr>`;
      })
      .join('');
  }

  async function refreshAutoManagerStatus() {
    if (!currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      const resp = await fetch('/api/pg/auto-manager/status', {
        headers: { Authorization: `Bearer ${token}` },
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

    onAuthStateChanged(auth, (user) => {
      if (!user) return;
      currentUser = user;
      refreshAutoManagerStatus();
      onSnapshot(
        collection(db, 'inventory'),
        (snap) => {
          inventory = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          render();
          refreshAutoManagerStatus();
        },
        () => {}
      );
      onSnapshot(
        query(collection(db, 'requisitions'), where('status', 'in', ['Pending Stock Check', 'Pending Approval'])),
        (snap) => {
          pendingStockReqs = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((r) => {
              const st = String(r.currentStage || '').trim();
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
