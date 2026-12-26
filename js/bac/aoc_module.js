/* ==========================================================================
 * Stage 4: Abstract of Canvass (AOC) — Split/Item-Level Awarding
 * & BAC/GM Digital Approval Chain -> Stage 5 PO-YYYY-XXXX Bridge
 * 100% Firebase Auth + Cloud Firestore (zero localStorage, zero PHP/MySQL)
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
  updateDoc,
  arrayUnion,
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

const formatPeso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const DEFAULT_SIGNATORIES = {
  preparedBy: {
    name: 'ENGR. THOMAS JOHN C. BURERES',
    role: 'BAC Secretary',
  },
  concurredBy: {
    name: 'BAC MEMBERS / CHAIRPERSON',
    role: 'BAC Review & Concurrence',
  },
  approvedBy: {
    name: 'DR. ALLAN LAMPARAZ LANIBA, OFS',
    role: 'General Manager',
  },
};

const rootSection = document.getElementById('bacAocModuleView');
if (rootSection) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let userProfile = null;
  let aocs = [];
  let activeAocId = null;
  let draftItemAwards = {}; // itemIdx -> winningSupplierId
  let configSignatories = { ...DEFAULT_SIGNATORIES };

  const aocListBody = document.getElementById('aocListBody');
  const aocCountBadge = document.getElementById('bacAocCountBadge');
  const aocWorkspace = document.getElementById('aocWorkspaceCard');
  const aocMetaGrid = document.getElementById('aocMetaGrid');
  const aocMatrixWrap = document.getElementById('aocMatrixWrap');
  const aocJustificationInput = document.getElementById('aocJustificationNote');
  const aocSigGrid = document.getElementById('aocSigGrid');
  const aocStatusChip = document.getElementById('aocStatusChip');
  const aocTitleEl = document.getElementById('aocWorkspaceTitle');
  const aocSaveAwardsBtn = document.getElementById('aocSaveAwardsBtn');
  const aocSignPreparedBtn = document.getElementById('aocSignPreparedBtn');
  const aocSignConcurBtn = document.getElementById('aocSignConcurBtn');
  const aocSignApproveBtn = document.getElementById('aocSignApproveBtn');
  const aocGeneratePoBtn = document.getElementById('aocGeneratePoBtn');
  const aocPrintBtn = document.getElementById('aocPrintBtn');
  const aocPoResultEl = document.getElementById('aocGeneratedPosInfo');

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    } else {
      console.log(isError ? '[AOC ERROR]' : '[AOC]', msg);
    }
  }

  function makeAbstractNo() {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const seq = String(aocs.length + 1).padStart(3, '0');
    return `${ym}-${seq}`;
  }

  function makePoNo(offset = 0) {
    const yr = new Date().getFullYear();
    const rand = String(Math.floor(1000 + Math.random() * 8999) + offset).slice(-4);
    return `PO-${yr}-${rand}`;
  }

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfg = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfg);
    auth = getAuth(app);
    db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);

    onEffectiveAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      const uSnap = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
      userProfile = uSnap?.exists() ? uSnap.data() : {};

      const sigCfg = await getDoc(doc(db, 'config', 'signatories')).catch(() => null);
      if (sigCfg?.exists()) {
        const d = sigCfg.data();
        if (d.generalManager?.name) configSignatories.approvedBy.name = d.generalManager.name;
        if (d.bacSecretary?.name) configSignatories.preparedBy.name = d.bacSecretary.name;
      }

      onSnapshot(collection(db, 'aocs'), (snap) => {
        aocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (aocCountBadge) aocCountBadge.textContent = String(aocs.length);
        renderAocList();
        if (activeAocId) {
          const hit = aocs.find((a) => a.id === activeAocId);
          if (hit) renderWorkspace(hit);
        }
      });
    });
  }

  /**
   * Called directly from Stage 3 (`rfq_canvassing.js`) when BAC Secretary clicks
   * "Close Canvass & Generate AOC". Pulls directly from rfqs/{rfqId} & rfq_quotes.
   */
  async function generateAocFromRfq(rfq, quotes = [], suppliers = []) {
    if (!db || !currentUser || !rfq?.id) {
      throw new Error('Firebase is not ready or RFQ is missing.');
    }

    // Check if an AOC already exists for this RFQ
    const existingSnap = await getDocs(
      query(collection(db, 'aocs'), where('rfqId', '==', rfq.id))
    ).catch(() => null);
    if (existingSnap && !existingSnap.empty) {
      const existingDoc = existingSnap.docs[0];
      switchToAocTab();
      openAoc(existingDoc.id);
      notify(`Opened existing Abstract of Canvass (${existingDoc.data().abstractNo || existingDoc.id}).`);
      return existingDoc.id;
    }

    // Pull submitted/revised quotes if not passed in
    let quoteDocs = Array.isArray(quotes) && quotes.length ? quotes : [];
    if (!quoteDocs.length) {
      const qSnap = await getDocs(
        query(collection(db, 'rfq_quotes'), where('rfqId', '==', rfq.id))
      );
      quoteDocs = qSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    // Build supplier columns from submitted/revised quotes (fallback to invited list)
    const supplierCols = [];
    const seenSup = new Set();
    quoteDocs.forEach((q) => {
      const sid = q.supplierId || q.submittedByUid || q.id;
      if (seenSup.has(sid)) return;
      seenSup.add(sid);
      const supMeta = (suppliers || []).find(
        (s) => s.id === sid || (Array.isArray(s.linkedUids) && s.linkedUids.includes(sid))
      );
      supplierCols.push({
        supplierId: sid,
        name: supMeta?.businessName || supMeta?.name || q.supplierName || q.supplierEmail || sid.slice(0, 10),
        email: supMeta?.contactEmail || q.supplierEmail || '',
        address: supMeta?.address || q.supplierAddress || '—',
        status: q.status || 'Submitted',
        grandTotal: Number(q.totalAmount || 0),
      });
    });

    (rfq.invitedSupplierIds || []).forEach((sid) => {
      if (seenSup.has(sid)) return;
      seenSup.add(sid);
      const supMeta = (suppliers || []).find(
        (s) => s.id === sid || (Array.isArray(s.linkedUids) && s.linkedUids.includes(sid))
      );
      supplierCols.push({
        supplierId: sid,
        name: supMeta?.businessName || supMeta?.name || sid.slice(0, 10),
        email: supMeta?.contactEmail || '',
        address: supMeta?.address || '—',
        status: rfq.supplierStatuses?.[sid] || 'No Quote',
        grandTotal: 0,
      });
    });

    // Build item-by-item comparison matrix (no manual re-encoding)
    const baseItems = Array.isArray(rfq.itemSnapshot) ? rfq.itemSnapshot : [];
    const matrixItems = baseItems.map((it, idx) => {
      const qty = Number(it.qty || 1);
      const offers = supplierCols.map((sc) => {
        const qDoc = quoteDocs.find(
          (q) => (q.supplierId || q.submittedByUid) === sc.supplierId
        );
        const line = qDoc?.items?.[idx] || {};
        const unitPrice = Number(line.unitPrice || 0);
        const amount = unitPrice > 0 ? unitPrice * qty : Number(line.amount || 0);
        return {
          supplierId: sc.supplierId,
          unitPrice,
          brand: String(line.brand || ''),
          amount,
          deliveryDays: Number(line.deliveryDays || 0),
          notes: String(line.notes || ''),
        };
      });

      // Compute lowest valid offer (> 0) for automatic recommendation
      const positiveOffers = offers.filter((o) => o.amount > 0);
      positiveOffers.sort((a, b) => a.amount - b.amount);
      const lowest = positiveOffers[0] || null;

      return {
        itemNo: idx + 1,
        qty,
        unit: String(it.unit || ''),
        description: String(it.description || ''),
        offers,
        lowestSupplierId: lowest?.supplierId || '',
      };
    });

    // Recompute grand totals per supplier from matrixItems
    supplierCols.forEach((sc) => {
      sc.grandTotal = matrixItems.reduce((sum, item) => {
        const match = item.offers.find((o) => o.supplierId === sc.supplierId);
        return sum + Number(match?.amount || 0);
      }, 0);
    });

    // Pre-select lowest complying bid per item as default itemAwards
    const itemAwards = matrixItems
      .filter((it) => it.lowestSupplierId)
      .map((it) => {
        const off = it.offers.find((o) => o.supplierId === it.lowestSupplierId);
        const sup = supplierCols.find((s) => s.supplierId === it.lowestSupplierId);
        return {
          itemNo: it.itemNo,
          description: it.description,
          unit: it.unit,
          qty: it.qty,
          winningSupplierId: it.lowestSupplierId,
          winningSupplierName: sup?.name || '',
          winningSupplierEmail: sup?.email || '',
          winningSupplierAddress: sup?.address || '',
          unitPrice: Number(off?.unitPrice || 0),
          brand: off?.brand || '',
          total: Number(off?.amount || 0),
        };
      });

    const abstractNo = makeAbstractNo();
    const today = new Date().toISOString().slice(0, 10);
    const aocPayload = {
      abstractNo,
      rfqId: rfq.id,
      prId: rfq.prId || '',
      rfNo: rfq.rfNo || '',
      canvassProposalNo: rfq.canvassProposalNo || '',
      date: today,
      fundSource: rfq.fundSource || 'General Fund',
      venue: rfq.venue || 'Main Office',
      openingDate: rfq.openingDate || today,
      status: 'Draft AOC',
      suppliers: supplierCols,
      matrixItems,
      itemAwards,
      justificationNote: '',
      signatories: {
        preparedBy: null,
        concurredBy: null,
        approvedBy: null,
      },
      poGenerated: false,
      generatedPoNos: [],
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const docRef = await addDoc(collection(db, 'aocs'), aocPayload);

    // Mark RFQ linked to AOC
    await updateDoc(doc(db, 'rfqs', rfq.id), {
      aocId: docRef.id,
      abstractNo,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    notify(`Abstract of Canvass ${abstractNo} generated from RFQ ${rfq.canvassProposalNo || rfq.rfNo}.`);
    switchToAocTab();
    openAoc(docRef.id);
    return docRef.id;
  }

  function switchToAocTab() {
    const tab = document.querySelector('.req-top-tab[data-view="aoc-matrix"]');
    if (tab) {
      tab.click();
    } else {
      rootSection.classList.remove('hidden');
    }
  }

  function renderAocList() {
    if (!aocListBody) return;
    if (!aocs.length) {
      aocListBody.innerHTML =
        '<tr><td colspan="6" class="empty-cell">No Abstracts of Canvass generated yet. Close a Stage 3 RFQ using "Close Canvass &amp; Generate AOC".</td></tr>';
      return;
    }
    aocListBody.innerHTML = aocs
      .map((a) => {
        const isApproved = a.status === 'AOC Approved / For PO';
        const awardsCount = Array.isArray(a.itemAwards) ? a.itemAwards.length : 0;
        const uniqueWinners = new Set((a.itemAwards || []).map((x) => x.winningSupplierId)).size;
        return `<tr>
          <td><strong>${escapeHtml(a.abstractNo || a.id)}</strong><div><small>CP: ${escapeHtml(a.canvassProposalNo || '—')}</small></div></td>
          <td>${escapeHtml(a.rfNo || '—')}<div><small>${escapeHtml(a.fundSource || 'General Fund')}</small></div></td>
          <td><small>${escapeHtml(a.venue || 'Main Office')}<br>Open: ${escapeHtml(a.openingDate || '—')}</small></td>
          <td><small>${awardsCount} awarded item(s) • ${uniqueWinners} supplier(s)</small></td>
          <td><span class="aoc-status-chip ${isApproved ? 'is-approved' : ''}">${escapeHtml(a.status || 'Draft AOC')}</span></td>
          <td><button type="button" class="primary-3d-btn" data-open-aoc="${escapeHtml(a.id)}">Open AOC</button></td>
        </tr>`;
      })
      .join('');
  }

  aocListBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-aoc]');
    if (btn) openAoc(btn.dataset.openAoc);
  });

  function openAoc(aocId) {
    activeAocId = aocId;
    const aoc = aocs.find((a) => a.id === aocId);
    if (!aoc || !aocWorkspace) return;
    draftItemAwards = {};
    (aoc.itemAwards || []).forEach((aw) => {
      draftItemAwards[Number(aw.itemNo)] = aw.winningSupplierId;
    });
    renderWorkspace(aoc);
  }

  function renderWorkspace(aoc) {
    if (!aocWorkspace) return;
    aocWorkspace.classList.remove('hidden');
    const isApproved = aoc.status === 'AOC Approved / For PO';
    const isLocked = isApproved || Boolean(aoc.poGenerated);

    if (aocTitleEl) aocTitleEl.textContent = `Abstract of Canvass — ${aoc.abstractNo || aoc.id}`;
    if (aocStatusChip) {
      aocStatusChip.textContent = aoc.status || 'Draft AOC';
      aocStatusChip.classList.toggle('is-approved', isApproved);
    }

    if (aocMetaGrid) {
      aocMetaGrid.innerHTML = `
        <div class="aoc-meta-item"><label>ABSTRACT No.</label><strong>${escapeHtml(aoc.abstractNo || '—')}</strong></div>
        <div class="aoc-meta-item"><label>Canvass Proposal #</label><strong>${escapeHtml(aoc.canvassProposalNo || '—')}</strong></div>
        <div class="aoc-meta-item"><label>RF NO.</label><strong>${escapeHtml(aoc.rfNo || '—')}</strong></div>
        <div class="aoc-meta-item"><label>Date</label><strong>${escapeHtml(aoc.date || '—')}</strong></div>
        <div class="aoc-meta-item"><label>Fund Source</label><strong>${escapeHtml(aoc.fundSource || 'General Fund')}</strong></div>
        <div class="aoc-meta-item"><label>Venue</label><strong>${escapeHtml(aoc.venue || 'Main Office')}</strong></div>
        <div class="aoc-meta-item"><label>Date Opening</label><strong>${escapeHtml(aoc.openingDate || '—')}</strong></div>
      `;
    }

    // Side-by-side comparison matrix (3+ suppliers)
    const sups = Array.isArray(aoc.suppliers) ? aoc.suppliers : [];
    const items = Array.isArray(aoc.matrixItems) ? aoc.matrixItems : [];

    if (aocMatrixWrap) {
      const supHeaders = sups
        .map(
          (s) => `<th>
            <span class="aoc-sup-head">${escapeHtml(s.name || s.supplierId)}</span>
            <span class="aoc-sup-addr">${escapeHtml(s.address || '—')}</span>
          </th>`
        )
        .join('');

      const rowsHtml = items
        .map((it) => {
          const pickedWinner = draftItemAwards[Number(it.itemNo)] || it.lowestSupplierId || '';
          const offerCells = sups
            .map((s) => {
              const off = (it.offers || []).find((o) => o.supplierId === s.supplierId) || {};
              const amt = Number(off.amount || 0);
              const isLowest = Boolean(it.lowestSupplierId && it.lowestSupplierId === s.supplierId && amt > 0);
              const isWinner = Boolean(pickedWinner && pickedWinner === s.supplierId && amt > 0);
              const cls = isWinner ? 'aoc-winner-cell' : isLowest ? 'aoc-lowest-cell' : '';
              return `<td class="${cls}">
                ${
                  amt > 0
                    ? `<div><strong>${formatPeso(off.unitPrice || 0)}</strong> <small>/ unit</small></div>
                       <div><small>Brand: ${escapeHtml(off.brand || 'N/A')}</small></div>
                       <div><strong>Total: ${formatPeso(amt)}</strong></div>
                       ${isLowest ? '<span class="aoc-lowest-tag">Lowest Offer</span>' : ''}
                       <label class="aoc-award-radio">
                         <input type="radio" name="aoc_award_item_${it.itemNo}" value="${escapeHtml(s.supplierId)}" ${isWinner ? 'checked' : ''} ${isLocked ? 'disabled' : ''} data-aoc-item="${it.itemNo}" />
                         <span>Award Item</span>
                       </label>`
                    : '<span style="opacity:0.55;">No Quote</span>'
                }
              </td>`;
            })
            .join('');

          return `<tr>
            <td style="text-align:center;"><strong>${it.itemNo}</strong></td>
            <td style="text-align:center;">${it.qty} ${escapeHtml(it.unit || '')}</td>
            <td><strong>${escapeHtml(it.description || '')}</strong></td>
            ${offerCells}
          </tr>`;
        })
        .join('');

      const totalsHtml = sups
        .map((s) => `<td>${s.grandTotal > 0 ? formatPeso(s.grandTotal) : '—'}</td>`)
        .join('');

      aocMatrixWrap.innerHTML = `
        <table class="aoc-matrix-table">
          <thead>
            <tr>
              <th style="width:48px;">#</th>
              <th style="width:90px;">Qty / Unit</th>
              <th style="min-width:190px;">Item Description</th>
              ${supHeaders}
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || '<tr><td colspan="6" class="empty-cell">No items in this AOC.</td></tr>'}
            <tr class="aoc-total-row">
              <td colspan="3">GRAND TOTAL PER SUPPLIER</td>
              ${totalsHtml}
            </tr>
          </tbody>
        </table>
      `;
    }

    if (aocJustificationInput) {
      aocJustificationInput.value = aoc.justificationNote || '';
      aocJustificationInput.disabled = isLocked;
    }

    // Digital approval signature slots
    if (aocSigGrid) {
      const s = aoc.signatories || {};
      const slotHtml = (caption, data, fallbackName, fallbackRole) => `
        <div class="aoc-sig-slot">
          <div class="aoc-sig-caption">${escapeHtml(caption)}</div>
          <div class="aoc-sig-img-box">
            ${
              data?.signatureDataUrl
                ? `<img src="${escapeHtml(data.signatureDataUrl)}" alt="${escapeHtml(caption)} signature" />`
                : '<span style="opacity:0.4;font-size:0.74rem;">Pending Signature</span>'
            }
          </div>
          <div class="aoc-sig-name">${escapeHtml(data?.name || fallbackName)}</div>
          <div class="aoc-sig-role">${escapeHtml(data?.role || fallbackRole)}</div>
          ${data?.signedAt ? `<small style="opacity:0.7;">${escapeHtml(data.signedAt)}</small>` : ''}
        </div>
      `;
      aocSigGrid.innerHTML =
        slotHtml('Prepared by', s.preparedBy, configSignatories.preparedBy.name, configSignatories.preparedBy.role) +
        slotHtml('Reviewed / Concurred by', s.concurredBy, configSignatories.concurredBy.name, configSignatories.concurredBy.role) +
        slotHtml('Approved by', s.approvedBy, configSignatories.approvedBy.name, configSignatories.approvedBy.role);
    }

    // Action button states
    if (aocSaveAwardsBtn) aocSaveAwardsBtn.disabled = isLocked;
    if (aocSignPreparedBtn) aocSignPreparedBtn.disabled = Boolean(aoc.signatories?.preparedBy);
    if (aocSignConcurBtn) aocSignConcurBtn.disabled = !aoc.signatories?.preparedBy || Boolean(aoc.signatories?.concurredBy);
    if (aocSignApproveBtn) aocSignApproveBtn.disabled = !aoc.signatories?.concurredBy || Boolean(aoc.signatories?.approvedBy);
    if (aocGeneratePoBtn) aocGeneratePoBtn.disabled = !isApproved || Boolean(aoc.poGenerated);

    if (aocPoResultEl) {
      if (aoc.poGenerated && Array.isArray(aoc.generatedPoNos) && aoc.generatedPoNos.length) {
        aocPoResultEl.innerHTML = `Generated Stage 5 Purchase Orders: <strong>${aoc.generatedPoNos.map(escapeHtml).join(', ')}</strong>`;
        aocPoResultEl.classList.remove('hidden');
      } else {
        aocPoResultEl.classList.add('hidden');
      }
    }
  }

  aocMatrixWrap?.addEventListener('change', (e) => {
    const radio = e.target.closest('input[type="radio"][data-aoc-item]');
    if (!radio) return;
    draftItemAwards[Number(radio.dataset.aocItem)] = radio.value;
    const aoc = aocs.find((a) => a.id === activeAocId);
    if (aoc) renderWorkspace(aoc);
  });

  function buildItemAwardsArray(aoc) {
    const sups = aoc.suppliers || [];
    const items = aoc.matrixItems || [];
    return items
      .map((it) => {
        const winId = draftItemAwards[Number(it.itemNo)] || it.lowestSupplierId || '';
        if (!winId) return null;
        const off = (it.offers || []).find((o) => o.supplierId === winId);
        if (!off || Number(off.amount || 0) <= 0) return null;
        const sup = sups.find((s) => s.supplierId === winId);
        return {
          itemNo: it.itemNo,
          description: it.description,
          unit: it.unit,
          qty: Number(it.qty || 1),
          winningSupplierId: winId,
          winningSupplierName: sup?.name || '',
          winningSupplierEmail: sup?.email || '',
          winningSupplierAddress: sup?.address || '',
          unitPrice: Number(off.unitPrice || 0),
          brand: off.brand || '',
          total: Number(off.amount || 0),
        };
      })
      .filter(Boolean);
  }

  let isAocBusy = false;

  aocSaveAwardsBtn?.addEventListener('click', async () => {
    if (isAocBusy || aocSaveAwardsBtn.disabled) return;
    const aoc = aocs.find((a) => a.id === activeAocId);
    if (!aoc || !db) return;
    const note = (aocJustificationInput?.value || '').trim();
    if (!note) {
      notify('Evaluation / Award Justification Note is required before saving item awards.', true);
      aocJustificationInput?.focus();
      return;
    }
    const itemAwards = buildItemAwardsArray(aoc);
    if (!itemAwards.length) {
      notify('Select at least one winning supplier item offer.', true);
      return;
    }
    isAocBusy = true;
    aocSaveAwardsBtn.disabled = true;
    aocSaveAwardsBtn.classList.add('is-loading');
    try {
      await updateDoc(doc(db, 'aocs', aoc.id), {
        itemAwards,
        justificationNote: note,
        updatedAt: serverTimestamp(),
      });
      notify(`Saved ${itemAwards.length} item award(s) to AOC ${aoc.abstractNo}.`);
    } catch (err) {
      notify(err?.message || 'Unable to save item awards.', true);
    } finally {
      isAocBusy = false;
      aocSaveAwardsBtn.disabled = false;
      aocSaveAwardsBtn.classList.remove('is-loading');
    }
  });

  async function requireSavedSignature(roleKeyHint = '') {
    if (!currentUser || !db) throw new Error('Not signed in.');
    let sig =
      (typeof window.LeyecoUserPopover?.getSavedOfficialSignature === 'function'
        ? window.LeyecoUserPopover.getSavedOfficialSignature(roleKeyHint)
        : '') ||
      window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.(roleKeyHint)?.specimenSignature ||
      '';
    const popUser =
      typeof window.LeyecoUserPopover?.getCurrentUser === 'function'
        ? window.LeyecoUserPopover.getCurrentUser()
        : null;
    let resolvedName = String(
      popUser?.full_name ||
        popUser?.fullName ||
        window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.(roleKeyHint)?.fullName ||
        currentUser.displayName ||
        currentUser.email ||
        'Authorized Signatory'
    ).trim();
    let resolvedRole = roleKeyHint || 'BAC Signatory';

    if (!sig) {
      const [uSnap, sigSnap] = await Promise.all([
        getDoc(doc(db, 'users', currentUser.uid)).catch(() => null),
        getDoc(doc(db, 'user_signatures', currentUser.uid)).catch(() => null),
      ]);
      const u = uSnap?.exists() ? uSnap.data() : {};
      const sigDoc = sigSnap?.exists() ? sigSnap.data() : {};
      sig =
        sigDoc.specimenSignature ||
        sigDoc.signatureDataUrl ||
        u.signature_data_url ||
        u.signatureUrl ||
        u.signature ||
        '';
      resolvedName =
        popUser?.full_name || popUser?.fullName || u.full_name || u.fullName || sigDoc.fullName || u.displayName || u.name || resolvedName;
      resolvedRole = u.role || resolvedRole;
    }
    if (!sig && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
      const res = await window.LeyecoUserPopover
        .obtainActionSignature({
          actionLabel: `sign Abstract of Canvass`,
          roleKey: roleKeyHint || resolvedRole,
        })
        .catch(() => null);
      sig = typeof res === 'string' ? res : res?.dataUrl || res?.url || '';
    }
    if (!sig) {
      throw new Error('Mandatory Signature Gate: Please draw/register your digital signature before signing the AOC.');
    }
    return {
      uid: currentUser.uid,
      name: resolvedName,
      role: resolvedRole,
      signatureDataUrl: sig,
      signedAt: new Date().toLocaleString('en-PH'),
    };
  }

  async function signSlot(slotKey, nextStatus, defaultRoleLabel, triggerBtn = null) {
    if (isAocBusy || triggerBtn?.disabled) return;
    const aoc = aocs.find((a) => a.id === activeAocId);
    if (!aoc || !db) return;
    const note = (aocJustificationInput?.value || '').trim();
    if (slotKey === 'preparedBy' && !note) {
      notify('Evaluation / Award Justification Note is required before signing.', true);
      aocJustificationInput?.focus();
      return;
    }
    isAocBusy = true;
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.classList.add('is-loading');
    }
    try {
      const sigObj = await requireSavedSignature(defaultRoleLabel);
      sigObj.role = defaultRoleLabel;
      const itemAwards = buildItemAwardsArray(aoc);
      const nextSigs = { ...(aoc.signatories || {}), [slotKey]: sigObj };
      await updateDoc(doc(db, 'aocs', aoc.id), {
        itemAwards: itemAwards.length ? itemAwards : aoc.itemAwards || [],
        justificationNote: note || aoc.justificationNote || '',
        signatories: nextSigs,
        status: nextStatus,
        approvalHistory: arrayUnion({
          actorUid: currentUser.uid,
          role: defaultRoleLabel,
          action: `AOC Signed (${slotKey}) -> ${nextStatus}`,
          signatureRef: sigObj.signatureDataUrl || '',
          timestamp: new Date().toISOString(),
        }),
        updatedAt: serverTimestamp(),
      });

      const targetRole =
        slotKey === 'preparedBy'
          ? 'BAC Member'
          : slotKey === 'concurredBy'
            ? 'General Manager'
            : 'BAC Secretary';

      addDoc(collection(db, 'notifications'), {
        numericId: Date.now(),
        targetRole,
        title: `AOC ${nextStatus}: ${aoc.abstractNo || aoc.id}`,
        message: `${sigObj.name} signed "${slotKey}" on Abstract of Canvass ${aoc.abstractNo} (RF: ${aoc.rfNo}).`,
        type: 'aoc',
        ref: aoc.abstractNo || aoc.rfNo || aoc.id,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      notify(`AOC signed (${nextStatus}).`);
    } catch (err) {
      notify(err.message || 'Unable to sign AOC.', true);
    } finally {
      isAocBusy = false;
      if (triggerBtn) {
        triggerBtn.classList.remove('is-loading');
      }
      const liveAoc = aocs.find((a) => a.id === activeAocId);
      if (liveAoc) renderWorkspace(liveAoc);
      else if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  aocSignPreparedBtn?.addEventListener('click', () =>
    signSlot('preparedBy', 'Pending BAC Concurrence', 'BAC Secretary', aocSignPreparedBtn)
  );
  aocSignConcurBtn?.addEventListener('click', () =>
    signSlot('concurredBy', 'Pending GM Approval', 'BAC Member / Chair', aocSignConcurBtn)
  );
  aocSignApproveBtn?.addEventListener('click', () =>
    signSlot('approvedBy', 'AOC Approved / For PO', 'General Manager', aocSignApproveBtn)
  );

  // STAGE 5 BRIDGE: Generate one PO-YYYY-XXXX per unique winningSupplierId in itemAwards
  aocGeneratePoBtn?.addEventListener('click', async () => {
    const aoc = aocs.find((a) => a.id === activeAocId);
    if (!aoc || !db || !currentUser) return;
    if (aoc.status !== 'AOC Approved / For PO') {
      notify('AOC must be fully approved by the General Manager before generating POs.', true);
      return;
    }
    const awards = Array.isArray(aoc.itemAwards) ? aoc.itemAwards : [];
    if (!awards.length) {
      notify('No awarded items found in this AOC.', true);
      return;
    }

    // Group awarded items by unique winningSupplierId (split awards = separate POs)
    const groups = new Map();
    awards.forEach((aw) => {
      const sid = aw.winningSupplierId;
      if (!sid) return;
      if (!groups.has(sid)) groups.set(sid, []);
      groups.get(sid).push(aw);
    });

    const createdPoNos = [];
    let offset = 0;
    for (const [winnerUid, winItems] of groups.entries()) {
      const first = winItems[0] || {};
      const poNo = makePoNo(offset++);
      const grandTotal = winItems.reduce((sum, x) => sum + Number(x.total || 0), 0);

      await addDoc(collection(db, 'purchase_orders'), {
        poNo,
        reqNo: aoc.rfNo || '',
        rfNo: aoc.rfNo || '',
        prId: aoc.prId || '',
        aocId: aoc.id,
        abstractNo: aoc.abstractNo || '',
        fundSource: aoc.fundSource || 'General Fund',
        deliveryAddress: 'Main Office',
        supplierName: first.winningSupplierName || '',
        supplierAddress: first.winningSupplierAddress || '',
        supplierEmail: first.winningSupplierEmail || '',
        winnerUid,
        items: winItems.map((it, idx) => ({
          itemNo: idx + 1,
          qty: Number(it.qty || 1),
          unit: it.unit || '',
          description: it.description || '',
          sourceOfFund: aoc.fundSource || 'General Fund',
          unitPrice: Number(it.unitPrice || 0),
          brand: it.brand || '',
          amount: Number(it.total || 0),
        })),
        grandTotal,
        status: 'Pending Funds Availability',
        conforme: false,
        signatories: {
          prepared_by: aoc.signatories?.preparedBy || null,
        },
        approvalHistory: [
          {
            actorUid: currentUser.uid,
            role: 'bac_secretary',
            action: `PO Generated (${poNo}) -> Pending Funds Availability`,
            signatureRef: aoc.signatories?.preparedBy?.signatureDataUrl || '',
            timestamp: new Date().toISOString(),
          },
        ],
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await addDoc(collection(db, 'notifications'), {
        numericId: Date.now() + offset,
        targetRole: 'Budget Officer',
        title: `PO Funds Availability Required: ${poNo}`,
        message: `New PO ${poNo} (RF: ${aoc.rfNo}) amounting to ${formatPeso(grandTotal)} is awaiting Budget Officer signature.`,
        type: 'approval',
        ref: poNo,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      createdPoNos.push(poNo);
    }

    await updateDoc(doc(db, 'aocs', aoc.id), {
      poGenerated: true,
      generatedPoNos: createdPoNos,
      approvalHistory: arrayUnion({
        actorUid: currentUser.uid,
        role: 'bac_secretary',
        action: `PO Generated (${createdPoNos.join(', ')})`,
        signatureRef: aoc.signatories?.preparedBy?.signatureDataUrl || '',
        timestamp: new Date().toISOString(),
      }),
      updatedAt: serverTimestamp(),
    });

    if (aoc.rfqId) {
      await updateDoc(doc(db, 'rfqs', aoc.rfqId), {
        status: 'Awarded',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    notify(`Generated ${createdPoNos.length} Purchase Order(s): ${createdPoNos.join(', ')}`);
  });

  aocPrintBtn?.addEventListener('click', () => {
    if (window.LeyecoRequisitionStore?.triggerSmartPrint) {
      window.LeyecoRequisitionStore.triggerSmartPrint({
        targetSelector: '#aocWorkspaceCard',
        modalMode: false,
        orientation: 'landscape',
        fileName: 'AOC-Matrix.pdf',
      });
    } else {
      window.print();
    }
  });

  // Tab toggle wiring on canvassing.html
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.req-top-tab[data-view]');
    if (!tab) return;
    const isAoc = tab.dataset.view === 'aoc-matrix';
    rootSection.classList.toggle('hidden', !isAoc);
    if (isAoc) {
      document.getElementById('canvassFormView')?.classList.add('hidden');
      document.getElementById('canvassListView')?.classList.add('hidden');
      document.getElementById('canvassHistoryView')?.classList.add('hidden');
      document.getElementById('bacRfqCanvassView')?.classList.add('hidden');
      document.getElementById('bacFormView')?.classList.add('hidden');
      document.getElementById('bacListView')?.classList.add('hidden');
      document.getElementById('viewAwaiting')?.classList.add('hidden');
      document.getElementById('reviewCard')?.classList.add('hidden');
      document.getElementById('viewApproverHistory')?.classList.add('hidden');
      document.getElementById('viewCreateRequisition')?.classList.add('hidden');
      document.getElementById('viewMyTracker')?.classList.add('hidden');
      document.getElementById('viewLiveTracker')?.classList.add('hidden');
      document.getElementById('poSigningQueueSection')?.classList.add('hidden');
      document.querySelectorAll('.req-top-tab[data-view]').forEach((b) => b.classList.toggle('active', b === tab));
    }
  });

  // Expose Stage 3 -> Stage 4 bridge globally
  window.LeyecoAocModule = {
    generateAocFromRfq,
    openAoc,
  };

  init().catch((err) => console.error('AOC module init error:', err));
}
