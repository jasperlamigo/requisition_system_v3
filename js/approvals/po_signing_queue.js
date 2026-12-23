/* ==========================================================================
 * Requisition System Sequential PO Signing Queue Module
 * Shared by: budget_officer, internal_auditor, general_manager
 * 100% Firebase Auth + Cloud Firestore (zero PHP/MySQL, zero localStorage)
 *
 * Flow:
 *   Pending Funds Availability (budget_officer)
 *     -> Pending PO Pre-Audit (internal_auditor)
 *     -> Pending PO GM Approval (general_manager)
 *     -> Pending Supplier Conforme (released to Supplier Portal)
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
  arrayUnion,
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

const formatPeso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STAGE_CONFIG = {
  budget: {
    title: 'PO Funds Availability Queue',
    slotKey: 'funds_availability',
    cfgKey: 'budgetOfficer',
    roleSlug: 'budget_officer',
    defaultName: 'Abraham Mendiola Abarca, Jr.',
    defaultTitle: 'Accounting Div. Supervisor/Budget Officer',
    listenStatus: 'Pending Funds Availability',
    nextStatus: 'Pending PO Pre-Audit',
    nextRole: 'Internal Auditor',
  },
  audit: {
    title: 'PO Pre-Audit Queue',
    slotKey: 'pre_audited_by',
    cfgKey: 'internalAuditor',
    roleSlug: 'internal_auditor',
    defaultName: 'Renee Aguirre Ong, CPA',
    defaultTitle: 'Internal Audit Dept. Manager',
    listenStatus: 'Pending PO Pre-Audit',
    nextStatus: 'Pending PO GM Approval',
    nextRole: 'General Manager',
  },
  gm: {
    title: 'PO Final Approval Queue (GM)',
    slotKey: 'approved_by',
    cfgKey: 'generalManager',
    roleSlug: 'general_manager',
    defaultName: 'Dr. Allan Lamparaz Laniba, OFS',
    defaultTitle: 'General Manager',
    listenStatus: 'Pending PO GM Approval',
    nextStatus: 'Pending Supplier Conforme',
    nextRole: 'Supplier',
  },
};

const section = document.getElementById('poSigningQueueSection');
if (section) {
  const stageKey = section.dataset.poSignStage || 'budget';
  const cfg = STAGE_CONFIG[stageKey] || STAGE_CONFIG.budget;

  let db = null;
  let auth = null;
  let currentUser = null;
  let queuePos = [];
  let activePo = null;
  let signatoryMeta = { name: cfg.defaultName, title: cfg.defaultTitle };

  const countBadge = document.getElementById('poSignQueueBadge');
  const tbody = document.getElementById('poSignQueueBody');
  const modal = document.getElementById('poSignDetailModal');
  const modalTitle = document.getElementById('poSignModalTitle');
  const modalBody = document.getElementById('poSignModalBody');
  const remarksInput = document.getElementById('poSignRemarksInput');
  const approveBtn = document.getElementById('poSignApproveBtn');
  const returnBtn = document.getElementById('poSignReturnBtn');
  const backBtn = document.getElementById('poSignBackBtn');

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    }
  }

  function renderQueue() {
    if (countBadge) countBadge.textContent = String(queuePos.length);
    if (!tbody) return;
    if (!queuePos.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No Purchase Orders awaiting ${escapeHtml(cfg.title)}.</td></tr>`;
      return;
    }
    tbody.innerHTML = queuePos
      .map(
        (po) => `<tr>
          <td><strong>${escapeHtml(po.poNo || po.id)}</strong><div><small>RF: ${escapeHtml(po.rfNo || po.reqNo || '—')}</small></div></td>
          <td>${escapeHtml(po.supplierName || po.supplier || '—')}<div><small>${escapeHtml(po.fundSource || 'General Fund')}</small></div></td>
          <td><strong>${formatPeso(po.grandTotal || 0)}</strong></td>
          <td><span class="status-pill">${escapeHtml(po.status || cfg.listenStatus)}</span></td>
          <td><button type="button" class="primary-3d-btn" data-open-po-sign="${escapeHtml(po.id)}">Review &amp; Sign PO</button></td>
        </tr>`
      )
      .join('');
  }

  function openPoModal(po) {
    activePo = po;
    if (!modal) return;
    if (modalTitle) modalTitle.textContent = `${po.poNo || po.id} — ${cfg.title}`;
    const itemsRows = (po.items || [])
      .map(
        (it, i) => `<tr>
          <td>${i + 1}</td>
          <td>${escapeHtml(it.qty || 1)} ${escapeHtml(it.unit || '')}</td>
          <td>${escapeHtml(it.description || '')}${it.brand ? ` <small>(${escapeHtml(it.brand)})</small>` : ''}</td>
          <td style="text-align:right;">${formatPeso(it.unitPrice || 0)}</td>
          <td style="text-align:right;"><strong>${formatPeso(it.amount || 0)}</strong></td>
        </tr>`
      )
      .join('');
    if (modalBody) {
      modalBody.innerHTML = `
        <div style="font-size:0.86rem;margin-bottom:0.75rem;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.45rem;">
          <div><strong>Supplier:</strong> ${escapeHtml(po.supplierName || po.supplier || '—')}</div>
          <div><strong>RF / Abstract:</strong> ${escapeHtml(po.rfNo || po.reqNo || '—')} / ${escapeHtml(po.abstractNo || '—')}</div>
          <div><strong>Fund Source:</strong> ${escapeHtml(po.fundSource || 'General Fund')}</div>
          <div><strong>Signatory:</strong> ${escapeHtml(signatoryMeta.name)}</div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>#</th><th>Qty/Unit</th><th>Description</th><th style="text-align:right;">Unit Price</th><th style="text-align:right;">Amount</th></tr></thead>
            <tbody>${itemsRows || '<tr><td colspan="5" class="empty-cell">No items.</td></tr>'}</tbody>
            <tfoot><tr><td colspan="4" style="text-align:right;"><strong>GRAND TOTAL</strong></td><td style="text-align:right;"><strong>${formatPeso(po.grandTotal || 0)}</strong></td></tr></tfoot>
          </table>
        </div>
      `;
    }
    if (remarksInput) remarksInput.value = '';
    modal.classList.remove('hidden');
  }

  function closePoModal() {
    activePo = null;
    modal?.classList.add('hidden');
  }

  tbody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-po-sign]');
    if (!btn) return;
    const po = queuePos.find((p) => p.id === btn.dataset.openPoSign);
    if (po) openPoModal(po);
  });
  backBtn?.addEventListener('click', closePoModal);

  async function requireSignature() {
    if (!db || !currentUser) return '';
    const uSnap = await getDoc(doc(db, 'users', currentUser.uid)).catch(() => null);
    const u = uSnap?.exists() ? uSnap.data() : {};
    let sig = u.signatureUrl || u.signature_data_url || u.specimenSignature || '';
    if (!sig && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
      const res = await window.LeyecoUserPopover.obtainActionSignature({ title: `${cfg.title} Signature` }).catch(() => null);
      sig = res?.dataUrl || res?.url || '';
    }
    return sig;
  }

  approveBtn?.addEventListener('click', async () => {
    if (!activePo || !db || !currentUser) return;
    const sig = await requireSignature();
    if (!sig) {
      notify('Mandatory Signature Gate: Please save or draw your digital signature before approving this PO.', true);
      return;
    }
    const remarks = (remarksInput?.value || '').trim();
    const nextSigs = {
      ...(activePo.signatories || {}),
      [cfg.slotKey]: {
        uid: currentUser.uid,
        name: signatoryMeta.name,
        role: signatoryMeta.title,
        signatureDataUrl: sig,
        signedAt: new Date().toLocaleString('en-PH'),
      },
    };
    const auditEntry = {
      actorUid: currentUser.uid,
      role: cfg.roleSlug,
      action: `PO Signed (${cfg.slotKey}) -> ${cfg.nextStatus}`,
      signatureRef: sig,
      remarks,
      timestamp: new Date().toISOString(),
    };

    try {
      await updateDoc(doc(db, 'purchase_orders', activePo.id), {
        signatories: nextSigs,
        status: cfg.nextStatus,
        approvalHistory: arrayUnion(auditEntry),
        updatedAt: serverTimestamp(),
      });

      const notifPayload = {
        numericId: Date.now(),
        targetRole: cfg.nextRole,
        title: `PO ${cfg.nextStatus}: ${activePo.poNo || activePo.id}`,
        message: `${signatoryMeta.name} signed ${activePo.poNo || activePo.id} (${formatPeso(activePo.grandTotal || 0)}).`,
        type: 'delivery',
        ref: activePo.poNo || activePo.rfNo || activePo.id,
        read: false,
        createdAt: serverTimestamp(),
      };
      if (cfg.roleSlug === 'gm' || cfg.roleSlug === 'general_manager') {
        if (activePo.winnerUid) notifPayload.targetUid = activePo.winnerUid;
      }
      await addDoc(collection(db, 'notifications'), notifPayload).catch(() => {});

      notify(`Signed ${activePo.poNo || activePo.id} -> ${cfg.nextStatus}.`);
      closePoModal();
    } catch (err) {
      notify(`PO sign failed: ${err.message}`, true);
    }
  });

  returnBtn?.addEventListener('click', async () => {
    if (!activePo || !db || !currentUser) return;
    const remarks = (remarksInput?.value || '').trim();
    if (!remarks) {
      notify('Remarks are required to return or reject a Purchase Order.', true);
      remarksInput?.focus();
      return;
    }
    const auditEntry = {
      actorUid: currentUser.uid,
      role: cfg.roleSlug,
      action: `PO Returned / Rejected`,
      signatureRef: '',
      remarks,
      timestamp: new Date().toISOString(),
    };
    try {
      await updateDoc(doc(db, 'purchase_orders', activePo.id), {
        status: 'Returned / Rejected',
        remarks,
        approvalHistory: arrayUnion(auditEntry),
        updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'notifications'), {
        numericId: Date.now(),
        targetRole: 'BAC Secretary',
        title: `PO Returned: ${activePo.poNo || activePo.id}`,
        message: `${signatoryMeta.name} returned ${activePo.poNo || activePo.id}. Remarks: ${remarks}`,
        type: 'approval',
        ref: activePo.poNo || activePo.rfNo || activePo.id,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});
      notify(`Returned ${activePo.poNo || activePo.id} to BAC Secretary.`);
      closePoModal();
    } catch (err) {
      notify(`PO return failed: ${err.message}`, true);
    }
  });

  // Tab switcher wiring
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.req-top-tab[data-view]');
    if (!tab) return;
    const isPoQueue = tab.dataset.view === 'po-signing-queue';
    section.classList.toggle('hidden', !isPoQueue);
    if (isPoQueue) {
      document.getElementById('viewApprover')?.classList.add('hidden');
      document.getElementById('viewApproverHistory')?.classList.add('hidden');
      document.getElementById('viewCreateRequisition')?.classList.add('hidden');
      document.getElementById('viewMyTracker')?.classList.add('hidden');
      document.getElementById('viewLiveTracker')?.classList.add('hidden');
      document.getElementById('bacAocModuleView')?.classList.add('hidden');
      document.querySelectorAll('.req-top-tab[data-view]').forEach((b) => b.classList.toggle('active', b === tab));
    }
  });

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfgJson = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfgJson);
    auth = getAuth(app);
    db = cfgJson.firestoreDatabaseId ? getFirestore(app, cfgJson.firestoreDatabaseId) : getFirestore(app);

    onAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      const sigSnap = await getDoc(doc(db, 'config', 'signatories')).catch(() => null);
      if (sigSnap?.exists()) {
        const entry = sigSnap.data()?.[cfg.cfgKey];
        if (entry?.name) signatoryMeta.name = entry.name;
        if (entry?.title) signatoryMeta.title = entry.title;
      }
      onSnapshot(
        query(collection(db, 'purchase_orders'), where('status', '==', cfg.listenStatus)),
        (snap) => {
          queuePos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          renderQueue();
        },
        () => {}
      );
    });
  }

  init().catch((err) => console.warn('PO signing queue init:', err.message));
}
