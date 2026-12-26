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
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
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

const STAGE_CONFIG = {
  budget: {
    title: 'PO Funds Availability',
    emptyLabel: 'funds availability',
    slotKey: 'funds_availability',
    cfgKey: 'budgetOfficer',
    roleKey: 'Budget Officer',
    roleSlug: 'budget_officer',
    defaultName: 'Budget Officer',
    defaultTitle: 'Budget Officer',
    listenStatus: 'Pending Funds Availability',
    nextStatus: 'Pending PO Pre-Audit',
    nextRole: 'Internal Auditor',
  },
  audit: {
    title: 'PO Pre-Audit',
    emptyLabel: 'pre-audit',
    slotKey: 'pre_audited_by',
    cfgKey: 'internalAuditor',
    roleKey: 'Auditor',
    roleSlug: 'internal_auditor',
    defaultName: 'Internal Auditor',
    defaultTitle: 'Internal Auditor',
    listenStatus: 'Pending PO Pre-Audit',
    nextStatus: 'Pending PO GM Approval',
    nextRole: 'General Manager',
  },
  gm: {
    title: 'PO Final Approval (GM)',
    emptyLabel: 'GM approval',
    slotKey: 'approved_by',
    cfgKey: 'generalManager',
    roleKey: 'General Manager',
    roleSlug: 'general_manager',
    defaultName: 'General Manager',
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
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No Purchase Orders awaiting ${escapeHtml(cfg.emptyLabel || cfg.title)} right now.</td></tr>`;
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
      let budgetCheckHtml = '';
      if (cfg.slotKey === 'funds_availability' && window.LeyecoBudgetWorkspace?.getAllocationOptions) {
        const lineStats = window.LeyecoBudgetWorkspace.getAllocationOptions();
        const check = window.LeyecoBudgetWorkspace.getBudgetCheckForRecord({
          budgetLineId: po.budgetLineId || '',
          department: po.department || '',
          fundSource: po.fundSource || '',
          amount: po.grandTotal || 0,
        });
        const suggestedCaf = po.cafNo || window.LeyecoBudgetWorkspace.suggestNextCafNo?.() || `CAF-${new Date().getFullYear()}-001`;
        const lineOptions = lineStats
          .map(
            ({ line, available }) =>
              `<option value="${escapeHtml(line.id)}" ${check.line?.id === line.id ? 'selected' : ''}>${escapeHtml(line.accountCode || line.deptCode)} — ${escapeHtml(line.lineTitle)} (Avail: ${escapeHtml(formatPeso(available))})</option>`
          )
          .join('');
        budgetCheckHtml = `
          <div class="budget-check-callout ${check.sufficient ? 'is-ok' : 'is-over'}" style="margin-bottom:0.75rem;">
            <div class="budget-check-callout-main">
              <strong>Funds Availability Check${check.line ? ` (${escapeHtml(check.line.accountCode)})` : ''}</strong>
              <span>Available: <b>${formatPeso(check.available)}</b> &bull; PO Total: <b>${formatPeso(po.grandTotal || 0)}</b> &bull; After CAF: <b>${formatPeso(check.remainingAfter)}</b></span>
            </div>
            <span class="wh-status-badge ${check.sufficient ? 'is-ok' : 'is-low'}">${check.sufficient ? 'Funds Sufficient' : 'Exceeds Line'}</span>
          </div>
          <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:0.6rem;margin-bottom:0.75rem;">
            <div class="field-group">
              <label for="poSignBudgetLineSelect">Charge to Budget Line</label>
              <select id="poSignBudgetLineSelect">${lineOptions || '<option value="">General Fund</option>'}</select>
            </div>
            <div class="field-group">
              <label for="poSignCafInput">CAF / Obligation No.</label>
              <input type="text" id="poSignCafInput" value="${escapeHtml(suggestedCaf)}" placeholder="CAF-2026-001" />
            </div>
          </div>
        `;
      }
      modalBody.innerHTML = `
        ${budgetCheckHtml}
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
    let sig =
      (typeof window.LeyecoUserPopover?.getSavedOfficialSignature === 'function'
        ? window.LeyecoUserPopover.getSavedOfficialSignature(cfg.roleKey || '')
        : '') ||
      window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.(cfg.roleKey || '')?.specimenSignature ||
      '';
    const popUser =
      typeof window.LeyecoUserPopover?.getCurrentUser === 'function'
        ? window.LeyecoUserPopover.getCurrentUser()
        : null;
    const cachedName = String(
      popUser?.full_name ||
        popUser?.fullName ||
        window.LeyecoRequisitionStore?.getCurrentUserSignatureState?.(cfg.roleKey || '')?.fullName ||
        currentUser.displayName ||
        ''
    ).trim();
    if (cachedName) signatoryMeta.name = cachedName;

    if (!sig) {
      const [uSnap, sigSnap] = await Promise.all([
        getDoc(doc(db, 'users', currentUser.uid)).catch(() => null),
        getDoc(doc(db, 'user_signatures', currentUser.uid)).catch(() => null),
      ]);
      const u = uSnap?.exists() ? uSnap.data() : {};
      const sigDoc = sigSnap?.exists() ? sigSnap.data() : {};
      const resolvedName = String(
        popUser?.full_name || popUser?.fullName || u.full_name || u.fullName || u.name || sigDoc.fullName || currentUser.displayName || ''
      ).trim();
      if (resolvedName) signatoryMeta.name = resolvedName;

      sig =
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
    if (!sig && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
      const res = await window.LeyecoUserPopover
        .obtainActionSignature({
          actionLabel: `sign Purchase Order (${cfg.title})`,
          roleKey: cfg.roleKey || '',
        })
        .catch(() => null);
      sig = typeof res === 'string' ? res : res?.dataUrl || res?.url || '';
    }
    return sig;
  }

  let isSubmittingPoAction = false;
  function setPoActionBusy(busy) {
    isSubmittingPoAction = busy;
    if (approveBtn) {
      approveBtn.disabled = busy;
      approveBtn.classList.toggle('is-loading', busy);
    }
    if (returnBtn) {
      returnBtn.disabled = busy;
      returnBtn.classList.toggle('is-loading', busy);
    }
  }

  approveBtn?.addEventListener('click', async () => {
    if (!activePo || !db || !currentUser || isSubmittingPoAction || approveBtn.disabled) return;
    setPoActionBusy(true);
    try {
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

      const updatePayload = {
        signatories: nextSigs,
        status: cfg.nextStatus,
        approvalHistory: arrayUnion(auditEntry),
        updatedAt: serverTimestamp(),
      };
      if (cfg.slotKey === 'funds_availability') {
        const selectedLineId = String(document.getElementById('poSignBudgetLineSelect')?.value || '').trim();
        const cafNo = String(document.getElementById('poSignCafInput')?.value || '').trim();
        if (selectedLineId) {
          updatePayload.budgetLineId = selectedLineId;
          const matchLine = window.LeyecoBudgetWorkspace?.getAllocationOptions?.().find((s) => s.line.id === selectedLineId)?.line;
          if (matchLine?.fundSource) updatePayload.fundSource = matchLine.fundSource;
        }
        if (cafNo) updatePayload.cafNo = cafNo;
      }
      await updateDoc(doc(db, 'purchase_orders', activePo.id), updatePayload);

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
      addDoc(collection(db, 'notifications'), notifPayload).catch(() => {});

      notify(`Signed ${activePo.poNo || activePo.id} -> ${cfg.nextStatus}.`);
      closePoModal();
    } catch (err) {
      notify(`PO sign failed: ${err.message}`, true);
    } finally {
      setPoActionBusy(false);
    }
  });

  returnBtn?.addEventListener('click', async () => {
    if (!activePo || !db || !currentUser || isSubmittingPoAction || returnBtn.disabled) return;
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
    setPoActionBusy(true);
    try {
      await updateDoc(doc(db, 'purchase_orders', activePo.id), {
        status: 'Returned / Rejected',
        remarks,
        approvalHistory: arrayUnion(auditEntry),
        updatedAt: serverTimestamp(),
      });
      addDoc(collection(db, 'notifications'), {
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
    } finally {
      setPoActionBusy(false);
    }
  });

  // Tab switcher wiring (backup for pages without role_approver.js; always hides #viewAwaiting and #reviewCard)
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.req-top-tab[data-view]');
    if (!tab) return;
    const isPoQueue = tab.dataset.view === 'po-signing-queue';
    section.classList.toggle('hidden', !isPoQueue);
    if (isPoQueue) {
      document.getElementById('viewAwaiting')?.classList.add('hidden');
      document.getElementById('reviewCard')?.classList.add('hidden');
      document.getElementById('viewApproverHistory')?.classList.add('hidden');
      document.getElementById('viewBudgetAllocations')?.classList.add('hidden');
      document.getElementById('viewBudgetLedger')?.classList.add('hidden');
      document.getElementById('viewAuditCompliance')?.classList.add('hidden');
      document.getElementById('viewAuditFindings')?.classList.add('hidden');
      document.getElementById('viewAuditReports')?.classList.add('hidden');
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

    onEffectiveAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      const [sigSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'config', 'signatories')).catch(() => null),
        getDoc(doc(db, 'users', user.uid)).catch(() => null),
      ]);
      const uData = userSnap?.exists() ? userSnap.data() : {};
      const popUser = typeof window.LeyecoUserPopover?.getCurrentUser === 'function' ? window.LeyecoUserPopover.getCurrentUser() : null;
      const liveUserName = String(
        uData?.full_name || uData?.fullName || uData?.name || popUser?.full_name || popUser?.fullName || user.displayName || ''
      ).trim();
      if (sigSnap?.exists()) {
        const entry = sigSnap.data()?.[cfg.cfgKey];
        if (entry?.name) signatoryMeta.name = entry.name;
        if (entry?.title) signatoryMeta.title = entry.title;
      }
      if (liveUserName) {
        signatoryMeta.name = liveUserName;
      }
      onSnapshot(
        query(collection(db, 'purchase_orders'), where('status', '==', cfg.listenStatus)),
        (snap) => {
          queuePos = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          renderQueue();
        },
        () => {}
      );
    });
  }

  init().catch((err) => console.warn('PO signing queue init:', err.message));
}
