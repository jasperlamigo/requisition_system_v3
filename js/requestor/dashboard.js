(function () {
  'use strict';

  const Store = window.LeyecoRequisitionStore;
  const renderForm = window.renderFmPur05Form;

  if (!Store || !renderForm) {
    console.error('Required FM-PUR-05 modules are not loaded.');
    return;
  }

  const workspaceHeading = document.getElementById('workspaceHeading');
  const workspaceSubheading = document.getElementById('workspaceSubheading');
  const openMenuBtn = document.getElementById('openMenuBtn');

  const createRequisitionSection = document.getElementById('createRequisitionSection');
  const menuHubSection = document.getElementById('menuHubSection');
  const trackerSection = document.getElementById('trackerSection');
  const liveTrackerSection = document.getElementById('viewLiveTracker');
  const liveTrackerMount = document.getElementById('liveTrackerMount');
  const trackerTitle = document.getElementById('trackerTitle');
  const trackerHint = document.getElementById('trackerHint');

  const reqRequestorNameInput = document.getElementById('reqRequestorName');
  const reqRequestorRoleInput = document.getElementById('reqRequestorRole');
  const reqSourceOfFundSelect = document.getElementById('reqSourceOfFund');
  const reqRfNoPreview = document.getElementById('reqRfNoPreview');
  const reqSigGateAlert = document.getElementById('reqSigGateAlert');
  const reqSetupSigBtn = document.getElementById('reqSetupSigBtn');
  const itemsTableBody = document.getElementById('itemsTableBody');
  const addItemRowBtn = document.getElementById('addItemRowBtn');
  const clearFormBtn = document.getElementById('clearFormBtn');
  const requisitionForm = document.getElementById('requisitionForm');
  const requisitionsBody = document.getElementById('requisitionsBody');
  const reqBanner = document.getElementById('reqBanner');
  const reqGrandTotal = document.getElementById('reqGrandTotal');
  const reqSearch = document.getElementById('reqSearch');

  // Signature Pad (`Requested by`)
  const requestorSigCanvas = document.getElementById('requestorSigCanvas');
  const clearReqSigBtn = document.getElementById('clearReqSigBtn');
  const liveReqSigPreviewImg = document.getElementById('liveReqSigPreviewImg');
  const liveReqSigPreviewName = document.getElementById('liveReqSigPreviewName');
  const submittedFormSection = document.getElementById('submittedFormSection');
  const submittedFormTitle = document.getElementById('submittedFormTitle');
  const submittedFormBanner = document.getElementById('submittedFormBanner');
  const submittedFormContainer = document.getElementById('submittedFormContainer');
  const printSubmittedFormBtn = document.getElementById('printSubmittedFormBtn');
  const requestorSigPad = Store.createSignaturePad(requestorSigCanvas);

  // Live FM-PUR-05 + 8-Stage Tracker + Read-Only Docs Modal
  const fmFormModal = document.getElementById('fmFormModal');
  const fmModalTitle = document.getElementById('fmModalTitle');
  const fmModalFormContainer = document.getElementById('fmModalFormContainer');
  const reqModalTrackerPane = document.getElementById('reqModalTrackerPane');
  const reqModalRisContainer = document.getElementById('reqModalRisContainer');
  const reqModalPoSummaryContainer = document.getElementById('reqModalPoSummaryContainer');
  const reqDocTabPrBtn = document.getElementById('reqDocTabPrBtn');
  const reqDocTabRisBtn = document.getElementById('reqDocTabRisBtn');
  const reqDocTabPoBtn = document.getElementById('reqDocTabPoBtn');
  const reqModalEditLockBadge = document.getElementById('reqModalEditLockBadge');
  const fmModalRemarksBox = document.getElementById('fmModalRemarksBox');
  const closeFmModalBtn = document.getElementById('closeFmModalBtn');
  const printFmBtn = document.getElementById('printFmBtn');
  let activeModalDocTab = 'pr';

  let activeView = 'create';
  let lastNonMenuView = 'create';
  let activeModalReqId = null;
  let activeModalControlNo = null;
  let editingReqId = null;
  const createFormTitleEl = document.querySelector('#createRequisitionSection .panel-head h2');
  const submitReqBtn = requisitionForm?.querySelector('button[type="submit"]');

  const VIEW_META = {
    create: {
      heading: 'Create Requisition Form',
      subheading: 'Submit material, equipment, or service requests with your live e-signature.',
    },
    menu: {
      heading: 'Requisition Menu',
      subheading: 'Choose an option below to open Create Requisition or inspect status queues.',
    },
    pending: {
      heading: 'Pending Approvals',
      subheading: 'Draft, Dept Head, Stock Check, Funds Check, Pre-Audit, and GM Approval.',
      title: 'Pending Approvals',
      hint: 'Requests currently moving through internal approvals',
      empty: 'No pending approval requisitions found.',
    },
    'in-bac': {
      heading: 'In BAC / For Delivery',
      subheading: 'BAC Canvassing (status only), AOC Approved, Supplier Conforme, and Delivery.',
      title: 'In BAC / For Delivery',
      hint: 'Live quotes and supplier bids remain strictly hidden during open canvassing',
      empty: 'No requisitions currently in BAC or delivery.',
    },
    completed: {
      heading: 'Completed / Issued',
      subheading: 'Completed requests issued from stock (RIS) or ready for payment.',
      title: 'Completed / Issued',
      hint: 'Completed Requisition Form, RIS, and final released PO summaries',
      empty: 'No completed or issued requisitions yet.',
    },
    returned: {
      heading: 'Returned / Rejected',
      subheading: 'Requests requiring your revision or resubmission.',
      title: 'Returned / Rejected',
      hint: 'Requests returned with approver comments for revision or review',
      empty: 'No returned or rejected requisitions.',
    },
    approved: {
      heading: 'In BAC / For Delivery',
      subheading: 'BAC Canvassing, AOC Approved, PO & Delivery.',
      title: 'In BAC / For Delivery',
      hint: 'Live quotes remain hidden during open canvassing',
      empty: 'No requisitions currently in BAC or delivery.',
    },
    'live-tracker': {
      heading: 'Live Request Tracker',
      subheading: 'Track your requisition routing progress in real time across every approval stage.',
      title: 'Live Request Tracker',
      hint: 'Interactive 3D requisition progress timeline',
      empty: 'No requisitions to track yet.',
    },
  };

  /* --------------------------------------------------------------------------
   * Identity Sync
   * ----------------------------------------------------------------------- */
  function readSessionUserForForm() {
    const fbUser = window.LeyecoFirebaseSDK?.getAuthUser?.() || null;
    const popUser =
      typeof window.LeyecoUserPopover?.getCurrentUser === 'function'
        ? window.LeyecoUserPopover.getCurrentUser()
        : null;
    if (popUser && typeof popUser === 'object') {
      return Object.assign({}, popUser, {
        uid: fbUser?.uid || popUser.uid || '',
        email: fbUser?.email || popUser.email || '',
        full_name: popUser.full_name || popUser.name || fbUser?.displayName || '',
      });
    }
    if (fbUser && (fbUser.uid || fbUser.email || fbUser.displayName)) {
      return {
        uid: fbUser.uid || '',
        email: fbUser.email || '',
        full_name: fbUser.displayName || document.body.dataset.userName || '',
        role: document.body.dataset.userRole || 'Requestor',
        department: document.body.dataset.userDept || '',
      };
    }
    const dsName = String(document.body.dataset.userName || '').trim();
    const dsDept = String(document.body.dataset.userDept || '').trim();
    if (dsName || dsDept) {
      return {
        full_name: dsName,
        role: document.body.dataset.userRole || 'Requestor',
        department: dsDept,
      };
    }
    return null;
  }

  function applyDepartmentSelectMatch(selectEl, rawDept, forceUpdate = false) {
    if (!selectEl) return;
    const cleanDept = String(rawDept || '').replace(/\s*\/\s*Internal Audit\b/gi, '').trim();
    if (!cleanDept) return;
    if (!forceUpdate && selectEl.value) return;

    const options = Array.from(selectEl.options || []);
    const lowerDept = cleanDept.toLowerCase();
    const deptCode = cleanDept.split(/[\s(]/)[0].trim().toLowerCase();

    let match =
      options.find((opt) => opt.value === cleanDept) ||
      options.find((opt) => opt.value.toLowerCase() === lowerDept) ||
      (deptCode
        ? options.find((opt) => {
            const optCode = opt.value.split(/[\s(]/)[0].trim().toLowerCase();
            return optCode && optCode === deptCode;
          })
        : null);

    if (!match) {
      const opt = document.createElement('option');
      opt.value = cleanDept;
      opt.textContent = cleanDept;
      selectEl.appendChild(opt);
      match = opt;
    }

    selectEl.value = match.value;
  }

  function formatAccountRolesSummary(user, fallbackRole = 'Requestor') {
    const primary = formatDisplayRole(String(user?.role || fallbackRole || 'Requestor').trim());
    const secondaryRaw = String(user?.secondary_role || user?.secondaryRole || '').trim();
    const secondary = secondaryRaw ? formatDisplayRole(secondaryRaw) : '';
    if (secondary && secondary.toLowerCase() !== primary.toLowerCase()) {
      return `${primary} / ${secondary}`;
    }
    return primary;
  }

  function loadCurrentRequestorIdentity(forceOverwrite = false) {
    const user = readSessionUserForForm();
    const defaultName =
      String(user?.full_name || user?.name || document.body.dataset.userName || '').trim();
    const defaultRole = formatAccountRolesSummary(user, document.body.dataset.userRole || 'Requestor');
    const defaultDept = String(user?.department || document.body.dataset.userDept || '').trim();
    const reqDepartmentSelect = document.getElementById('reqDepartment');

    if (reqRequestorNameInput && (forceOverwrite || !reqRequestorNameInput.value.trim())) {
      reqRequestorNameInput.value = defaultName;
    }
    if (reqRequestorRoleInput && (forceOverwrite || !reqRequestorRoleInput.value.trim())) {
      reqRequestorRoleInput.value = defaultRole;
    }
    if (reqDepartmentSelect && defaultDept) {
      applyDepartmentSelectMatch(reqDepartmentSelect, defaultDept, forceOverwrite);
    }
  }

  const refreshRequestorIdentityFromAuth = () => {
    if (!editingReqId) {
      loadCurrentRequestorIdentity(true);
      updateLiveReqPreview();
    }
    renderRequisitionsTable();
  };

  window.addEventListener('leyeco:user-updated', refreshRequestorIdentityFromAuth);
  window.addEventListener('leyeco:firebase-auth-changed', refreshRequestorIdentityFromAuth);

  /* --------------------------------------------------------------------------
   * Helpers
   * ----------------------------------------------------------------------- */
  function escapeHtml(val) {
    return String(val ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatDisplayRole(val) {
    return String(val || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head');
  }

  function formatDisplayDept(val) {
    return String(val || '').replace(/\s*\/\s*Internal Audit\b/gi, '');
  }

  function formatPeso(amount) {
    return `₱${Number(amount || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function showBanner(el, msg, isError = false, opts = {}) {
    if (el) el.classList.add('hidden');
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError, opts);
    } else if (el) {
      el.textContent = msg;
      el.classList.remove('hidden', 'error');
      if (isError) el.classList.add('error');
    }
  }

  function countSignedSlots(req) {
    const sigs = req.signatories || {};
    return Object.values(sigs).filter((s) => s && s.signature_data_url).length;
  }

  function classifyStatus(status) {
    const s = String(status || '').trim().toLowerCase();
    if (
      s.includes('returned') ||
      s.includes('rejected') ||
      s.includes('disapproved') ||
      s === 'cancelled'
    ) {
      return 'returned';
    }
    if (
      s.includes('completed') ||
      s.includes('issued from stock') ||
      s.includes('ready for payment') ||
      s.includes('ris issued')
    ) {
      return 'completed';
    }
    if (
      s.includes('for bac') ||
      s.includes('open for canvassing') ||
      s.includes('canvassing') ||
      s.includes('aoc approved') ||
      s.includes('for po') ||
      s.includes('pending supplier conforme') ||
      s.includes('for delivery') ||
      s === 'approved'
    ) {
      return 'in-bac';
    }
    return 'pending';
  }

  function hasUserDigitalSignature() {
    const sigState = Store.getCurrentUserSignatureState?.('Requestor');
    if (sigState?.specimenSignature) return true;
    const popUser = readSessionUserForForm();
    if (popUser?.signatureUrl || popUser?.specimenSignature) return true;
    return false;
  }

  function syncSignatureGateUI() {
    const hasSig = hasUserDigitalSignature();
    if (reqSigGateAlert) {
      reqSigGateAlert.classList.add('hidden');
    }
    if (reqRfNoPreview && !editingReqId) {
      const year = new Date().getFullYear();
      const yearEl = document.getElementById('reqRfYearLabel');
      const seqInput = document.getElementById('reqRfSeqInput');
      const nextPreview = Store.suggestNextRfControlNo?.() || `RF-${year}-001`;
      const m = String(nextPreview).match(/(\d+)$/);
      if (yearEl) yearEl.textContent = String(year);
      if (seqInput && !seqInput.dataset.userEdited) {
        seqInput.value = m ? m[1] : '001';
      } else if (!seqInput) {
        reqRfNoPreview.textContent = `RF NO.: ${nextPreview}`;
      }
    }
    return hasSig;
  }

  document.getElementById('reqRfSeqInput')?.addEventListener('input', (e) => {
    e.target.dataset.userEdited = '1';
  });

  reqSetupSigBtn?.addEventListener('click', () => {
    if (window.LeyecoUserPopover?.openSignatureSecurityModal) {
      window.LeyecoUserPopover.openSignatureSecurityModal({ forceSetup: true });
    } else if (window.LeyecoUserPopover?.openSignatureChangeModal) {
      window.LeyecoUserPopover.openSignatureChangeModal();
    }
  });

  window.addEventListener('leyeco:signature-verified', () => syncSignatureGateUI());
  window.addEventListener('leyeco:signature-updated', () => syncSignatureGateUI());

  function isRequestInStockRis(req) {
    if (!req) return false;
    const s = String(req.status || '').toLowerCase();
    return Boolean(
      req.ris_no ||
        req.risNo ||
        req.stock_result === 'in_stock' ||
        req.issued_from_stock ||
        s.includes('ris') ||
        s.includes('issued from stock')
    );
  }

  function isPoReleasedForRequestor(req) {
    if (!req) return false;
    const s = String(req.status || '').toLowerCase();
    const po = Store.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const poSigned = Boolean(po?.poSignatories?.prepared_by?.signature_data_url || po?.preparedBySignature);
    if (
      s.includes('po issued') ||
      s.includes('pending supplier conforme') ||
      s.includes('for delivery') ||
      s.includes('completed / ready for payment') ||
      s.includes('ready for payment')
    ) {
      return true;
    }
    return poSigned && !s.includes('open for canvassing') && !s.includes('for bac canvassing');
  }

  function canRequestorEditOrCancel(req) {
    if (!req) return false;
    const s = String(req.status || '').trim().toLowerCase();
    const stage = String(req.current_stage || '').trim().toLowerCase();
    if (s === 'cancelled' || s.includes('completed') || s.includes('issued from stock') || s.includes('ready for payment')) {
      return false;
    }
    if (s === 'draft' || s.includes('returned') || s.includes('rejected') || s.includes('disapproved')) {
      return true;
    }
    const deptHeadSigned = Boolean(req.signatories?.recommending_approval?.signature_data_url);
    if (
      (s === 'pending dept head' || s === 'pending approval') &&
      !deptHeadSigned &&
      (!stage || stage === 'department head' || stage === 'dept head')
    ) {
      return true;
    }
    return false;
  }

  /* --------------------------------------------------------------------------
   * Single-View Swapping (`create`, `menu`, `pending`, `returned`, `approved`, `history`)
   * ----------------------------------------------------------------------- */
  function updateLiveReqPreview() {
    if (liveReqSigPreviewName) {
      const n = (reqRequestorNameInput?.value || '').trim();
      liveReqSigPreviewName.textContent = (n || 'STAFF REQUESTOR').toUpperCase();
    }
    if (liveReqSigPreviewImg && requestorSigPad) {
      if (!requestorSigPad.isEmpty()) {
        liveReqSigPreviewImg.src = requestorSigPad.toDataURL();
        liveReqSigPreviewImg.classList.remove('hidden');
      } else {
        liveReqSigPreviewImg.removeAttribute('src');
        liveReqSigPreviewImg.classList.add('hidden');
      }
    }
  }

  reqRequestorNameInput?.addEventListener('input', updateLiveReqPreview);
  if (requestorSigCanvas) {
    let sigPreviewRaf = 0;
    const scheduleLiveSigPreview = () => {
      if (sigPreviewRaf) return;
      sigPreviewRaf = requestAnimationFrame(() => {
        sigPreviewRaf = 0;
        updateLiveReqPreview();
      });
    };
    ['pointerdown', 'pointermove', 'mousedown', 'mousemove', 'touchstart', 'touchmove'].forEach((evt) => {
      requestorSigCanvas.addEventListener(evt, scheduleLiveSigPreview, { passive: true });
    });
    ['pointerup', 'mouseup', 'touchend', 'pointercancel'].forEach((evt) => {
      requestorSigCanvas.addEventListener(evt, () => setTimeout(updateLiveReqPreview, 10));
    });
  }

  let activeSubmittedReqId = null;
  let activeSubmittedControlNo = null;

  function showSubmittedFormView(req, bannerMsg = '') {
    if (!req || !submittedFormSection || !submittedFormContainer) return;
    activeView = 'form';
    activeSubmittedReqId = req.id;
    activeSubmittedControlNo = req.rf_control_no || null;
    createRequisitionSection?.classList.add('hidden');
    trackerSection?.classList.add('hidden');
    liveTrackerSection?.classList.add('hidden');
    submittedFormSection.classList.remove('hidden');
    document.querySelectorAll('.menu-option-card[data-view]').forEach((btn) => {
      btn.classList.remove('active');
    });

    if (submittedFormTitle) {
      submittedFormTitle.textContent = '';
    }
    if (renderForm) {
      renderForm(submittedFormContainer, req);
    }
    if (bannerMsg) {
      showBanner(submittedFormBanner, bannerMsg);
    } else {
      submittedFormBanner?.classList.add('hidden');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  printSubmittedFormBtn?.addEventListener('click', () => {
    document.body.classList.remove('printing-fm-modal');
    window.print();
  });

  function setActiveView(view) {
    const normalizedView = view === 'history' ? 'pending' : view;
    activeView = VIEW_META[normalizedView] && normalizedView !== 'menu' ? normalizedView : lastNonMenuView || 'create';
    lastNonMenuView = activeView;
    window.LeyecoUserPopover?.closeNotificationHistoryView?.(true);
    submittedFormSection?.classList.add('hidden');
    createRequisitionSection?.classList.remove('notif-suppressed-view');
    submittedFormSection?.classList.remove('notif-suppressed-view');
    trackerSection?.classList.remove('notif-suppressed-view');
    liveTrackerSection?.classList.remove('notif-suppressed-view');
    const meta = VIEW_META[activeView];

    if (workspaceHeading) workspaceHeading.textContent = meta.heading;
    if (workspaceSubheading) workspaceSubheading.textContent = meta.subheading;

    const isCreate = activeView === 'create';
    const isLiveTracker = activeView === 'live-tracker';
    const isTracker = !isCreate && !isLiveTracker;

    createRequisitionSection?.classList.toggle('hidden', !isCreate);
    trackerSection?.classList.toggle('hidden', !isTracker);
    liveTrackerSection?.classList.toggle('hidden', !isLiveTracker);

    document.querySelectorAll('.menu-option-card[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === activeView);
    });

    if (isCreate) {
      requestAnimationFrame(() => requestorSigPad?.resize());
    } else if (isLiveTracker) {
      window.LeyecoReqTracker?.mountInline?.(
        liveTrackerMount,
        () => Store.getRequisitions().filter(isMyRequisition),
        {
          onInspect: (reqId) => openFmModal(reqId),
          onCreateNew: () => setActiveView('create'),
        }
      );
    } else if (isTracker) {
      if (trackerSection) trackerSection.dataset.cardTone = activeView;
      if (trackerTitle) trackerTitle.textContent = meta.title;
      if (trackerHint) trackerHint.textContent = meta.hint;
    }

    renderRequisitionsTable();
  }

  document.querySelectorAll('.menu-option-card[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  /* --------------------------------------------------------------------------
   * Dynamic Items Table
   * ----------------------------------------------------------------------- */
  function recalculateTotals() {
    let grandTotal = 0;
    itemsTableBody?.querySelectorAll('.item-row').forEach((row) => {
      const qty = parseFloat(row.querySelector('.item-qty')?.value || 0);
      const cost = parseFloat(row.querySelector('.item-cost')?.value || 0);
      const sub = Math.max(0, qty) * Math.max(0, cost);
      grandTotal += sub;
      const subCell = row.querySelector('.item-subtotal');
      if (subCell) subCell.textContent = formatPeso(sub);
    });
    if (reqGrandTotal) reqGrandTotal.textContent = formatPeso(grandTotal);
    return grandTotal;
  }

  function createItemRow(initial = null) {
    const tr = document.createElement('tr');
    tr.className = 'item-row';
    const desc = initial ? escapeHtml(initial.description || initial.desc || '') : '';
    const unit = initial ? escapeHtml(initial.unit || '') : '';
    const qty = initial ? Number(initial.qty || 1) : 1;
    const brandSpecs = initial ? escapeHtml(initial.preferred_brand || initial.brand_specs || initial.specs || '') : '';
    const cost = initial ? Number(initial.est_unit_cost ?? initial.cost ?? 0).toFixed(2) : '0.00';
    const rem = initial ? escapeHtml(initial.remarks || '') : '';
    tr.innerHTML = `
      <td><input type="number" class="item-qty" min="1" value="${qty}" required /></td>
      <td><input type="text" class="item-unit" placeholder="unit" value="${unit}" required /></td>
      <td><textarea class="item-desc" rows="1" placeholder="Item description / particulars" required>${desc}</textarea></td>
      <td><input type="text" class="item-brand-specs" placeholder="Optional brand / specs" value="${brandSpecs}" /></td>
      <td><input type="number" class="item-cost" min="0" step="0.01" value="${cost}" required /></td>
      <td><textarea class="item-remarks" rows="1" placeholder="Optional note">${rem}</textarea></td>
      <td class="item-subtotal">₱0.00</td>
      <td><button type="button" class="btn-remove-row" title="Remove row" aria-label="Remove row"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg></button></td>
    `;
    return tr;
  }

  const autoItemRowsHelper = Store.attachAutoAddItemRows?.(
    itemsTableBody,
    createItemRow,
    recalculateTotals
  );

  addItemRowBtn?.addEventListener('click', () => {
    itemsTableBody.appendChild(createItemRow());
    autoItemRowsHelper?.syncRowRequiredAttrs();
    recalculateTotals();
  });

  itemsTableBody?.addEventListener('input', (e) => {
    if (e.target.classList.contains('item-qty') || e.target.classList.contains('item-cost')) {
      recalculateTotals();
    }
  });

  itemsTableBody?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('.btn-remove-row');
    if (removeBtn) {
      const rows = itemsTableBody.querySelectorAll('.item-row');
      if (rows.length > 1) {
        removeBtn.closest('tr').remove();
        autoItemRowsHelper?.syncRowRequiredAttrs();
        recalculateTotals();
      }
    }
  });

  clearReqSigBtn?.addEventListener('click', () => {
    requestorSigPad?.clear();
    updateLiveReqPreview();
  });

  function resetEditModeUI() {
    editingReqId = null;
    if (createFormTitleEl) {
      createFormTitleEl.textContent = 'Create Requisition Form';
    }
    if (submitReqBtn) {
      submitReqBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>';
      submitReqBtn.title = 'Submit Requisition';
      submitReqBtn.setAttribute('aria-label', 'Submit Requisition');
    }
    if (clearFormBtn) {
      clearFormBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path></svg>';
      clearFormBtn.title = 'Reset Form';
      clearFormBtn.setAttribute('aria-label', 'Reset Form');
    }
  }

  function startEditReturnedRequisition(reqId) {
    const req = Store.getRequisitionById(reqId);
    if (!req) return;
    if (!isMyRequisition(req)) {
      showBanner(reqBanner, 'You do not have permission to edit or resubmit this requisition.', true);
      return;
    }
    if (!canRequestorEditOrCancel(req)) {
      showBanner(reqBanner, `Requisition ${req.rf_control_no} (${req.status}) is locked after Department Head review and can no longer be edited.`, true);
      return;
    }

    editingReqId = req.id;
    setActiveView('create');
    if (reqRfNoPreview) reqRfNoPreview.textContent = `RF NO.: ${req.rf_control_no}`;
    if (reqSourceOfFundSelect && req.source_of_fund) {
      reqSourceOfFundSelect.value = req.source_of_fund;
    }

    if (reqRequestorNameInput) reqRequestorNameInput.value = req.requestor || '';
    if (reqRequestorRoleInput) {
      reqRequestorRoleInput.value =
        req.requestor_role ||
        (req.submitted_by_role ? formatDisplayRole(req.submitted_by_role) : '') ||
        formatAccountRolesSummary(readSessionUserForForm(), document.body.dataset.userRole || 'Requestor');
    }
    const deptEl = document.getElementById('reqDepartment');
    if (deptEl) applyDepartmentSelectMatch(deptEl, req.department || '', true);
    const purpEl = document.getElementById('reqPurpose');
    if (purpEl) purpEl.value = req.purpose || '';

    if (itemsTableBody) {
      itemsTableBody.innerHTML = '';
      const srcItems = Array.isArray(req.items) && req.items.length ? req.items : [null];
      srcItems.forEach((it) => itemsTableBody.appendChild(createItemRow(it)));
      autoItemRowsHelper?.syncRowRequiredAttrs();
    }
    requestorSigPad?.clear();
    recalculateTotals();

    if (createFormTitleEl) {
      createFormTitleEl.textContent = 'Revise & Resubmit Requisition';
    }
    if (submitReqBtn) {
      submitReqBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>';
      submitReqBtn.title = `Re-Sign & Resubmit ${req.rf_control_no}`;
      submitReqBtn.setAttribute('aria-label', `Re-Sign & Resubmit ${req.rf_control_no}`);
    }
    if (clearFormBtn) {
      clearFormBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
      clearFormBtn.title = 'Cancel Edit';
      clearFormBtn.setAttribute('aria-label', 'Cancel Edit');
    }

    showBanner(
      reqBanner,
      `Editing ${req.rf_control_no} (${req.status}). Update items or purpose, affix a fresh e-signature below, and resubmit — or click Cancel Edit.`
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  let reqDraftControls = null;

  clearFormBtn?.addEventListener('click', () => {
    const wasEditing = Boolean(editingReqId);
    resetEditModeUI();
    reqDraftControls?.clearActiveDraft?.();
    requisitionForm?.reset();
    loadCurrentRequestorIdentity(true);
    if (itemsTableBody) {
      itemsTableBody.innerHTML = '';
      itemsTableBody.appendChild(createItemRow());
      autoItemRowsHelper?.syncRowRequiredAttrs();
    }
    requestorSigPad?.clear();
    updateLiveReqPreview();
    recalculateTotals();
    if (wasEditing) {
      reqBanner?.classList.add('hidden');
    }
  });

  reqDraftControls = Store.mountRequisitionDraftControls?.({
    formEl: requisitionForm,
    getDraftData: () => {
      const items = [];
      itemsTableBody?.querySelectorAll('.item-row').forEach((row) => {
        const description = row.querySelector('.item-desc')?.value.trim() || '';
        const unit = row.querySelector('.item-unit')?.value.trim() || '';
        const qty = parseFloat(row.querySelector('.item-qty')?.value || 1);
        const preferred_brand = row.querySelector('.item-brand-specs')?.value.trim() || '';
        const est_unit_cost = parseFloat(row.querySelector('.item-cost')?.value || 0);
        const remarks = row.querySelector('.item-remarks')?.value.trim() || '';
        if (description || unit || preferred_brand || est_unit_cost > 0 || remarks) {
          items.push({ qty, unit, description, preferred_brand, est_unit_cost, remarks });
        }
      });
      return {
        requestorName: (reqRequestorNameInput?.value || '').trim(),
        requestorRole: (reqRequestorRoleInput?.value || '').trim(),
        department: document.getElementById('reqDepartment')?.value || '',
        purpose: (document.getElementById('reqPurpose')?.value || '').trim(),
        items,
      };
    },
    applyDraftData: (draft) => {
      if (!draft) return;
      resetEditModeUI();
      if (reqRequestorNameInput && draft.requestorName) reqRequestorNameInput.value = draft.requestorName;
      if (reqRequestorRoleInput && draft.requestorRole) reqRequestorRoleInput.value = draft.requestorRole;
      const deptEl = document.getElementById('reqDepartment');
      if (deptEl && draft.department) applyDepartmentSelectMatch(deptEl, draft.department, true);
      const purpEl = document.getElementById('reqPurpose');
      if (purpEl) purpEl.value = draft.purpose || '';
      if (itemsTableBody) {
        itemsTableBody.innerHTML = '';
        const src = Array.isArray(draft.items) && draft.items.length ? draft.items : [null];
        src.forEach((it) => itemsTableBody.appendChild(createItemRow(it)));
        autoItemRowsHelper?.syncRowRequiredAttrs();
      }
      recalculateTotals();
      updateLiveReqPreview();
    },
    onStatus: (msg, type) => {
      showBanner(reqBanner, msg, type === 'error');
    },
  });

  /* --------------------------------------------------------------------------
   * Render Badges, Filtered Table & Live FM-PUR-05 Modal
   * ----------------------------------------------------------------------- */
  function getCurrentRequestorIdentity() {
    const user = readSessionUserForForm();
    const fbUser = window.LeyecoFirebaseSDK?.getAuthUser?.() || null;
    const name = String(user?.full_name || user?.name || fbUser?.displayName || document.body.dataset.userName || '')
      .trim()
      .toLowerCase();
    const email = String(fbUser?.email || user?.email || '').trim().toLowerCase();
    const id = user?.id ? Number(user.id) : null;
    const uid = String(fbUser?.uid || user?.uid || '').trim();
    const role = String(user?.role || document.body.dataset.userRole || '').trim().toLowerCase();
    return { name, email, id, uid, role };
  }

  function isMyRequisition(req) {
    if (!req) return false;
    const me = getCurrentRequestorIdentity();
    const docUid = String(req.requestorUid || req.ownerUid || '').trim();
    // Strict Firestore scoping: requestorUid == auth.uid
    if (me.uid && docUid) {
      return docUid === me.uid;
    }
    if (me.uid && !docUid) {
      // Only fall back for legacy documents missing requestorUid/ownerUid
      if (me.id && req.created_by_id && Number(req.created_by_id) === me.id) return true;
      if (me.email && req.requestor_email && String(req.requestor_email).trim().toLowerCase() === me.email) return true;
      return false;
    }
    if (me.id && req.created_by_id && Number(req.created_by_id) === me.id) return true;
    if (me.email && req.requestor_email && String(req.requestor_email).trim().toLowerCase() === me.email) return true;
    return false;
  }

  function renderRequisitionsTable() {
    const allReqs = Store.getRequisitions().filter(isMyRequisition);
    const pendingReqs = allReqs.filter((r) => classifyStatus(r.status) === 'pending');
    const inBacReqs = allReqs.filter((r) => classifyStatus(r.status) === 'in-bac');
    const completedReqs = allReqs.filter((r) => classifyStatus(r.status) === 'completed');
    const returnedReqs = allReqs.filter((r) => classifyStatus(r.status) === 'returned');

    const pendingBadge = document.getElementById('pendingReqBadge');
    const inBacBadge = document.getElementById('inBacReqBadge');
    const completedBadge = document.getElementById('completedReqBadge');
    const returnedBadge = document.getElementById('returnedReqBadge');
    const historyBadge = document.getElementById('historyReqBadge');

    if (pendingBadge) pendingBadge.textContent = pendingReqs.length;
    if (inBacBadge) inBacBadge.textContent = inBacReqs.length;
    if (completedBadge) completedBadge.textContent = completedReqs.length;
    if (returnedBadge) returnedBadge.textContent = returnedReqs.length;
    if (historyBadge) historyBadge.textContent = allReqs.length;

    const topTrackerCount = document.getElementById('topTrackerCount');
    if (topTrackerCount) topTrackerCount.textContent = allReqs.length;

    if (activeView === 'live-tracker') {
      window.LeyecoReqTracker?.refreshInline?.();
      return;
    }

    if (activeView === 'create' || activeView === 'menu' || !requisitionsBody) return;

    const bucket =
      activeView === 'returned'
        ? returnedReqs
        : activeView === 'completed'
          ? completedReqs
          : activeView === 'in-bac' || activeView === 'approved'
            ? inBacReqs
            : pendingReqs;

    const q = (reqSearch?.value || '').trim().toLowerCase();
    const filtered = bucket.filter(
      (r) =>
        !q ||
        (r.rf_control_no || '').toLowerCase().includes(q) ||
        (r.purpose || '').toLowerCase().includes(q) ||
        (r.department || '').toLowerCase().includes(q) ||
        (r.requestor || '').toLowerCase().includes(q)
    );

    if (Store.isLoadingInitialData?.() && !q && Store.buildSkeletonRowsHtml) {
      requisitionsBody.innerHTML = Store.buildSkeletonRowsHtml(6, 4);
      return;
    }

    if (!filtered.length) {
      const emptyMsg = VIEW_META[activeView]?.empty || 'No requisitions found.';
      requisitionsBody.innerHTML = Store.buildFriendlyEmptyRowHtml
        ? Store.buildFriendlyEmptyRowHtml({
            colSpan: 6,
            title: q ? 'No matching requisitions' : emptyMsg,
            subtitle: q
              ? 'Try clearing or adjusting your search keywords.'
              : 'New or updated requisitions will appear here automatically.',
            icon: q ? 'search' : activeView === 'returned' ? 'check' : 'inbox',
          })
        : `<tr><td colspan="6" class="empty-cell">${escapeHtml(emptyMsg)}</td></tr>`;
      return;
    }

    requisitionsBody.innerHTML = filtered
      .map((r) => {
        const total = Store.computeRequisitionTotal(r);
        const signedCount = countSignedSlots(r);
        const bucketKey = classifyStatus(r.status);
        const pillClass =
          bucketKey === 'completed'
            ? 'approved'
            : bucketKey === 'returned'
              ? 'returned'
              : bucketKey === 'in-bac'
                ? 'in-bac'
                : '';

        const canEdit = canRequestorEditOrCancel(r);
        const stageDisplay =
          bucketKey === 'in-bac' && String(r.status || '').toLowerCase().includes('canvassing')
            ? 'BAC Canvassing (Sealed)'
            : formatDisplayRole(r.current_stage);

        return `
          <tr class="smart-click-row" data-open-fm-row-id="${r.id}" tabindex="0" role="button" aria-label="View ${escapeHtml(r.rf_control_no)}">
            <td>
              <strong>${escapeHtml(r.rf_control_no)}</strong>
              <div><small style="color: var(--text-muted);">${escapeHtml(r.date)}</small></div>
            </td>
            <td>
              <div>${escapeHtml(r.purpose)}</div>
              <small style="color: var(--text-muted);">${escapeHtml(formatDisplayDept(r.department))}</small>
            </td>
            <td>${escapeHtml(stageDisplay)}</td>
            <td><strong>${formatPeso(total)}</strong></td>
            <td>
              <span class="status-pill ${pillClass}">${escapeHtml(r.status)}</span>
              <span class="sig-progress-text">${signedCount} / 6 signed</span>
            </td>
            <td style="text-align:left;vertical-align:top;">
              <div class="req-form-actions-col">
                ${
                  canEdit
                    ? `<button type="button" class="btn-edit-icon" data-edit-req-id="${r.id}" aria-label="${String(r.status || '').toLowerCase().includes('return') || String(r.status || '').toLowerCase().includes('disapproved') || String(r.status || '').toLowerCase().includes('reject') ? 'Revise &amp; Resubmit' : 'Edit'}" title="${String(r.status || '').toLowerCase().includes('return') || String(r.status || '').toLowerCase().includes('disapproved') || String(r.status || '').toLowerCase().includes('reject') ? 'Revise &amp; Resubmit' : 'Edit'}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg></button>`
                    : ''
                }
                <button type="button" class="ghost-3d-btn btn-view-icon" data-open-fm-id="${r.id}" aria-label="Open Tracker & Documents" title="Open Tracker & Documents"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg></button>
                ${
                  canEdit
                    ? `<button type="button" class="danger-3d-btn" data-cancel-req-id="${r.id}" aria-label="Cancel" title="Cancel"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg></button>`
                    : ''
                }
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  function buildEightStageTrackerHtml(req) {
    const sigs = req.signatories || {};
    const statusLower = String(req.status || '').toLowerCase();
    const isRisBranch = isRequestInStockRis(req);
    const poReleased = isPoReleasedForRequestor(req);
    const isCompleted = classifyStatus(req.status) === 'completed';
    const isReturned = classifyStatus(req.status) === 'returned';
    const gmDone = Boolean(sigs.approved_by?.signature_data_url || statusLower === 'approved' || isCompleted);
    const bacCanvassStatus =
      poReleased
        ? 'Awarded & PO Released'
        : statusLower.includes('aoc approved') || statusLower.includes('for po')
          ? 'AOC Approved / For PO'
          : statusLower.includes('open for canvassing')
            ? 'Open for Canvassing'
            : gmDone || statusLower.includes('for bac')
              ? 'For BAC Canvassing'
              : 'Waiting for GM Approval';

    const steps = isRisBranch
      ? [
          {
            num: 1,
            title: 'Dept Head Review',
            state: sigs.recommending_approval?.signature_data_url ? 'done' : isReturned ? 'returned' : 'current',
            detail: sigs.recommending_approval?.signed_at
              ? `Approved by ${sigs.recommending_approval.name || 'Dept Head'} · ${sigs.recommending_approval.signed_at}`
              : 'Awaiting Department Head review',
          },
          {
            num: 2,
            title: 'Warehouse Stock Check — Branch A (In Stock)',
            state: 'done',
            detail: `In Stock · RIS Issued${req.ris_no ? ` (${req.ris_no})` : ''} → Completed (Issued from Stock)`,
          },
        ]
      : [
          {
            num: 1,
            title: 'Dept Head Review',
            state: sigs.recommending_approval?.signature_data_url
              ? 'done'
              : sigs.recommending_approval?.status === 'disapproved'
                ? 'returned'
                : 'current',
            detail: sigs.recommending_approval?.signed_at
              ? `${sigs.recommending_approval.name || 'Dept Head'} · ${sigs.recommending_approval.signed_at}`
              : 'Awaiting Department Head review',
          },
          {
            num: 2,
            title: 'Warehouse Stock Check (Branch B: Out of Stock)',
            state: sigs.inventory_checked?.signature_data_url
              ? 'done'
              : sigs.inventory_checked?.status === 'disapproved'
                ? 'returned'
                : sigs.recommending_approval?.signature_data_url
                  ? 'current'
                  : 'pending',
            detail: sigs.inventory_checked?.signed_at
              ? `${sigs.inventory_checked.name || 'Warehouse Head'} · ${sigs.inventory_checked.signed_at}`
              : 'Checks stockroom availability (In Stock → RIS, Out of Stock → Steps 3–8)',
          },
          {
            num: 3,
            title: 'Budget / Funds Check (FSD)',
            state: sigs.budget_approved?.signature_data_url
              ? 'done'
              : sigs.budget_approved?.status === 'disapproved'
                ? 'returned'
                : sigs.inventory_checked?.signature_data_url
                  ? 'current'
                  : 'pending',
            detail: sigs.budget_approved?.signed_at
              ? `${sigs.budget_approved.name || 'Budget Officer'} · ${sigs.budget_approved.signed_at}`
              : 'Funds availability certification',
          },
          {
            num: 4,
            title: 'Internal Audit (Pre-Audit)',
            state: sigs.checked_by?.signature_data_url
              ? 'done'
              : sigs.checked_by?.status === 'disapproved'
                ? 'returned'
                : sigs.budget_approved?.signature_data_url
                  ? 'current'
                  : 'pending',
            detail: sigs.checked_by?.signed_at
              ? `${sigs.checked_by.name || 'Internal Auditor'} · ${sigs.checked_by.signed_at}`
              : 'Pre-audit compliance check',
          },
          {
            num: 5,
            title: 'General Manager Approval',
            state: sigs.approved_by?.signature_data_url
              ? 'done'
              : sigs.approved_by?.status === 'disapproved'
                ? 'returned'
                : sigs.checked_by?.signature_data_url
                  ? 'current'
                  : 'pending',
            detail: sigs.approved_by?.signed_at
              ? `${sigs.approved_by.name || 'General Manager'} · ${sigs.approved_by.signed_at}`
              : 'Final executive approval',
          },
          {
            num: 6,
            title: 'BAC Canvassing',
            state: poReleased ? 'done' : gmDone ? 'current' : 'pending',
            detail: `Status: ${bacCanvassStatus} — Sealed bidding (supplier names, live quotes, and chat threads are hidden during open canvassing).`,
          },
          {
            num: 7,
            title: 'PO Issued & Supplier Conforme / Delivery',
            state:
              isCompleted || statusLower.includes('ready for payment')
                ? 'done'
                : poReleased || statusLower.includes('conforme') || statusLower.includes('delivery')
                  ? 'current'
                  : 'pending',
            detail: poReleased
              ? 'PO released. Open the Final PO Summary tab to view/print.'
              : 'Pending PO release after BAC award.',
          },
          {
            num: 8,
            title: 'Warehouse Receiving → Completed / Ready for Payment',
            state: isCompleted ? 'done' : 'pending',
            detail: isCompleted ? 'Received & completed — Ready for Payment.' : 'Awaiting warehouse delivery & receiving.',
          },
        ];

    const remarksHtml = (req.approval_history || [])
      .filter((h) => String(h.action || '').toLowerCase().includes('disapprov') || String(h.action || '').toLowerCase().includes('return'))
      .slice(-2)
      .map(
        (h) =>
          `<div class="req-tracker-remark"><strong>${escapeHtml(h.role || 'Approver')} Remark:</strong> ${escapeHtml(h.remarks || 'Returned for revision.')}</div>`
      )
      .join('');

    return `
      <div class="req-detail-header">
        <div>
          <h3>${escapeHtml(req.rf_control_no)} — ${escapeHtml(req.purpose || 'Purchase Request')}</h3>
          <p>${escapeHtml(formatDisplayDept(req.department))} &bull; Status: <strong>${escapeHtml(req.status)}</strong></p>
        </div>
        ${canRequestorEditOrCancel(req) ? `<span class="req-edit-open-badge">Editable</span>` : ''}
      </div>
      <div class="req-8stage-list">
        ${steps
          .map(
            (st) => `
          <div class="req-8stage-step state-${st.state}">
            <div class="req-8stage-num">${st.state === 'returned' ? '!' : st.num}</div>
            <div class="req-8stage-body">
              <strong>${st.num}. ${escapeHtml(st.title)}</strong>
              <span>${escapeHtml(st.detail)}</span>
            </div>
          </div>`
          )
          .join('')}
      </div>
      ${remarksHtml}
    `;
  }

  function renderReadOnlyRisHtml(req) {
    const items = Array.isArray(req.items) ? req.items : [];
    return `
      <div class="req-readonly-doc">
        <div class="req-readonly-doc-head">
          <h3>Requisition System — Requisition and Issue Slip (RIS)</h3>
          <p>Ref: <strong>${escapeHtml(req.ris_no || req.risNo || req.rf_control_no)}</strong> &bull; Department: ${escapeHtml(formatDisplayDept(req.department))} &bull; Status: <strong>Completed (Issued from Stock)</strong></p>
        </div>
        <table class="data-table">
          <thead><tr><th>#</th><th>Qty</th><th>Unit</th><th>Description</th><th>Brand / Specs</th></tr></thead>
          <tbody>
            ${items
              .map(
                (it, idx) => `<tr><td>${idx + 1}</td><td>${Number(it.qty || 0)}</td><td>${escapeHtml(it.unit || '')}</td><td>${escapeHtml(it.description || it.desc || '')}</td><td>${escapeHtml(it.preferred_brand || it.remarks || '—')}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderReadOnlyPoSummaryHtml(req) {
    const po = Store.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    if (!po || !isPoReleasedForRequestor(req)) {
      return `<div class="req-readonly-doc"><p>Final Purchase Order Summary will be available here once released by BAC. Live canvassing bids and supplier quotes remain hidden during open canvassing.</p></div>`;
    }
    const items = Array.isArray(po.items) ? po.items : [];
    return `
      <div class="req-readonly-doc">
        <div class="req-readonly-doc-head">
          <h3>Requisition System — Final Purchase Order Summary (Read-Only)</h3>
          <p>PO No.: <strong>${escapeHtml(po.poNo || '—')}</strong> &bull; RF No.: <strong>${escapeHtml(req.rf_control_no)}</strong> &bull; Awarded Supplier: <strong>${escapeHtml(po.supplier || 'Released')}</strong> &bull; Date: ${escapeHtml(po.date || req.date || '—')}</p>
        </div>
        <table class="data-table">
          <thead><tr><th>#</th><th>Qty &amp; Unit</th><th>Description</th><th>Brand</th><th>Unit Price</th><th>Total</th></tr></thead>
          <tbody>
            ${items
              .map(
                (it, idx) => `<tr><td>${idx + 1}</td><td>${Number(it.qty || 0)} ${escapeHtml(it.unit || '')}</td><td>${escapeHtml(it.description || '')}</td><td>${escapeHtml(it.brand || '—')}</td><td>${formatPeso(it.unitPrice || 0)}</td><td><strong>${formatPeso(it.total || 0)}</strong></td></tr>`
              )
              .join('')}
          </tbody>
        </table>
        <div class="total-bar"><span>Grand Total:</span><strong>${formatPeso(po.grandTotal || 0)}</strong></div>
      </div>
    `;
  }

  function setModalDocTab(tab) {
    const resolvedTab = tab === 'ris' || tab === 'po' ? tab : 'pr';
    activeModalDocTab = resolvedTab;
    document.querySelectorAll('#reqModalDocTabs .req-doc-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.docTab === resolvedTab);
    });
    reqModalTrackerPane?.classList.add('hidden');
    fmModalFormContainer?.classList.toggle('hidden', resolvedTab !== 'pr');
    reqModalRisContainer?.classList.toggle('hidden', resolvedTab !== 'ris');
    reqModalPoSummaryContainer?.classList.toggle('hidden', resolvedTab !== 'po');
  }

  document.querySelectorAll('#reqModalDocTabs .req-doc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('hidden')) return;
      setModalDocTab(btn.dataset.docTab || 'pr');
    });
  });

  function openFmModal(reqId) {
    let req = Store.getRequisitionById(reqId);
    if (!req && activeModalControlNo) {
      req = Store.getRequisitions().find((r) => r.rf_control_no === activeModalControlNo) || null;
    }
    if (!req || !isMyRequisition(req)) return;

    const isSwitchingReq = activeModalReqId !== req.id;
    activeModalReqId = req.id;
    activeModalControlNo = req.rf_control_no;
    if (fmModalTitle) {
      fmModalTitle.textContent = '';
    }

    const hasRis = isRequestInStockRis(req);
    const hasPo = isPoReleasedForRequestor(req);
    reqDocTabPrBtn?.classList.toggle('hidden', !hasRis && !hasPo);
    reqDocTabRisBtn?.classList.toggle('hidden', !hasRis);
    reqDocTabPoBtn?.classList.toggle('hidden', !hasPo);
    reqModalEditLockBadge?.classList.add('hidden');

    renderForm(fmModalFormContainer, req);
    if (reqModalRisContainer && hasRis) reqModalRisContainer.innerHTML = renderReadOnlyRisHtml(req);
    if (reqModalPoSummaryContainer) reqModalPoSummaryContainer.innerHTML = renderReadOnlyPoSummaryHtml(req);

    if (fmModalRemarksBox) {
      fmModalRemarksBox.classList.add('hidden');
      fmModalRemarksBox.innerHTML = '';
    }

    const nextTab = isSwitchingReq
      ? 'pr'
      : activeModalDocTab === 'ris' && !hasRis
        ? 'pr'
        : activeModalDocTab === 'po' && !hasPo
          ? 'pr'
          : activeModalDocTab || 'pr';
    setModalDocTab(nextTab);
    fmFormModal?.classList.remove('hidden');
  }

  const cancelReqModal = document.getElementById('cancelReqModal');
  const cancelReqModalTitle = document.getElementById('cancelReqModalTitle');
  const cancelReqModalDesc = document.getElementById('cancelReqModalDesc');
  const cancelReqReasonInput = document.getElementById('cancelReqReasonInput');
  const closeCancelReqModalBtn = document.getElementById('closeCancelReqModalBtn');
  const keepReqModalBtn = document.getElementById('keepReqModalBtn');
  const confirmCancelReqBtn = document.getElementById('confirmCancelReqBtn');
  let pendingCancelReqId = null;

  function openCancelReqModal(req) {
    if (!req || !cancelReqModal) return;
    if (!isMyRequisition(req)) {
      showBanner(reqBanner, 'You do not have permission to cancel this requisition.', true);
      return;
    }
    pendingCancelReqId = req.id;
    if (cancelReqModalTitle) {
      cancelReqModalTitle.textContent = `Cancel ${req.rf_control_no}?`;
    }
    if (cancelReqModalDesc) {
      cancelReqModalDesc.textContent = `Cancel requisition ${req.rf_control_no} (${req.purpose || 'Requisition'})? Once cancelled, it is permanently withdrawn and cannot be resubmitted.`;
    }
    if (cancelReqReasonInput) {
      cancelReqReasonInput.value = '';
    }
    cancelReqModal.classList.remove('hidden');
    cancelReqReasonInput?.focus();
  }

  function closeCancelReqModal() {
    pendingCancelReqId = null;
    cancelReqModal?.classList.add('hidden');
  }

  closeCancelReqModalBtn?.addEventListener('click', closeCancelReqModal);
  keepReqModalBtn?.addEventListener('click', closeCancelReqModal);
  cancelReqModal?.addEventListener('click', (e) => {
    if (e.target === cancelReqModal) closeCancelReqModal();
  });

  confirmCancelReqBtn?.addEventListener('click', async () => {
    if (!pendingCancelReqId || confirmCancelReqBtn.disabled) return;
    const targetId = pendingCancelReqId;
    const customRemarks = (cancelReqReasonInput?.value || '').trim();
    const prevText = confirmCancelReqBtn.textContent;
    confirmCancelReqBtn.disabled = true;
    confirmCancelReqBtn.textContent = 'Cancelling...';
    try {
      const cancelFn = Store.cancelRequisitionAsync || Store.cancelRequisition;
      const cancelled = await cancelFn({
        reqId: targetId,
        remarks: customRemarks || 'Withdrawn / cancelled by requestor via Requestor Portal.',
      });
      if (!cancelled) {
        showBanner(reqBanner, 'Unable to cancel this requisition. Please try again.', true);
        return;
      }
      closeCancelReqModal();
      renderRequisitionsTable();
      showBanner(reqBanner, `Requisition ${cancelled.rf_control_no} has been cancelled and withdrawn.`);
    } catch (err) {
      showBanner(reqBanner, err?.message || 'Failed to cancel requisition in Cloud Firestore. Please try again.', true);
    } finally {
      confirmCancelReqBtn.disabled = false;
      confirmCancelReqBtn.textContent = prevText;
    }
  });

  document.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-req-id]');
    if (editBtn) {
      startEditReturnedRequisition(Number(editBtn.dataset.editReqId));
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-req-id]');
    if (cancelBtn) {
      const targetId = Number(cancelBtn.dataset.cancelReqId);
      const targetReq = Store.getRequisitionById(targetId);
      if (!targetReq) return;
      openCancelReqModal(targetReq);
      return;
    }

    const btn = e.target.closest('[data-open-fm-id]');
    if (btn) {
      openFmModal(Number(btn.dataset.openFmId));
      return;
    }

    if (!e.target.closest('button, a, input, select, textarea')) {
      const row = e.target.closest('tr[data-open-fm-row-id]');
      if (row) openFmModal(Number(row.dataset.openFmRowId));
    }
  });

  requisitionsBody?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target?.closest?.('tr[data-open-fm-row-id]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    openFmModal(Number(row.dataset.openFmRowId));
  });

  const closeFmModalAction = () => {
    document.body.classList.remove('printing-fm-modal');
    fmFormModal?.classList.add('hidden');
    activeModalReqId = null;
    activeModalDocTab = 'pr';
  };
  closeFmModalBtn?.addEventListener('click', closeFmModalAction);
  document.getElementById('backToMyReqsModalBtn')?.addEventListener('click', closeFmModalAction);

  // Explicit "← Back" button in PR form footer -> switches to My Requests without resetting inputs
  document.getElementById('reqFormBackBtn')?.addEventListener('click', () => {
    document.querySelector('.req-top-tab[data-view="pending"]')?.click();
    document.getElementById('menuHubSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  let fmModalDownOnBackdrop = false;
  fmFormModal?.addEventListener('pointerdown', (e) => {
    fmModalDownOnBackdrop = e.target === fmFormModal;
  });
  fmFormModal?.addEventListener('click', (e) => {
    if (fmModalDownOnBackdrop && e.target === fmFormModal) {
      closeFmModalAction();
    }
    fmModalDownOnBackdrop = false;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (cancelReqModal && !cancelReqModal.classList.contains('hidden')) {
        closeCancelReqModal();
        return;
      }
      if (fmFormModal && !fmFormModal.classList.contains('hidden')) {
        closeFmModalAction();
      }
    }
  });

  printFmBtn?.addEventListener('click', () => {
    document.body.classList.add('printing-fm-modal');
    window.addEventListener(
      'afterprint',
      () => {
        document.body.classList.remove('printing-fm-modal');
      },
      { once: true }
    );
    window.print();
  });

  /* --------------------------------------------------------------------------
   * Form Submission with Live `Requested by` Signature
   * ----------------------------------------------------------------------- */
  requisitionForm?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const requestorName = (reqRequestorNameInput?.value || '').trim();
    const requestorRole = (reqRequestorRoleInput?.value || '').trim();
    const department = document.getElementById('reqDepartment')?.value || '';
    const source_of_fund = reqSourceOfFundSelect?.value || '';
    const purpose = (document.getElementById('reqPurpose')?.value || '').trim();

    if (!requestorName || !requestorRole || !department || !purpose) {
      showBanner(reqBanner, 'Please complete Name, Role, Department, and Purpose before submitting.', true);
      return;
    }

    const items = [];
    itemsTableBody?.querySelectorAll('.item-row').forEach((row) => {
      const description = row.querySelector('.item-desc')?.value.trim() || '';
      const unit = row.querySelector('.item-unit')?.value.trim() || '';
      const qty = parseFloat(row.querySelector('.item-qty')?.value || 1);
      const preferred_brand = row.querySelector('.item-brand-specs')?.value.trim() || '';
      const est_unit_cost = parseFloat(row.querySelector('.item-cost')?.value || 0);
      const remarks = row.querySelector('.item-remarks')?.value.trim() || '';
      if (description) {
        items.push({ qty, unit, description, preferred_brand, est_unit_cost, remarks });
      }
    });

    if (!items.length) {
      showBanner(reqBanner, 'Add at least one item to the requisition form.', true);
      return;
    }

    if (submitReqBtn?.disabled) return;

    const signatureDataUrl = window.LeyecoUserPopover?.obtainActionSignature
      ? await window.LeyecoUserPopover.obtainActionSignature({
          actionLabel: 'submit Requisition Form',
          roleKey: 'Requestor',
        })
      : Store.getCurrentUserSignatureState?.('Requestor')?.specimenSignature || '';

    if (!signatureDataUrl) {
      return;
    }

    const prevSubmitDisabled = Boolean(submitReqBtn?.disabled);
    if (submitReqBtn) submitReqBtn.disabled = true;

    try {
      if (editingReqId && (Store.resubmitRequisitionAsync || Store.resubmitRequisition)) {
        const resubmitFn = Store.resubmitRequisitionAsync || Store.resubmitRequisition;
        const updated = await resubmitFn({
          reqId: editingReqId,
          requestorName,
          requestorRole,
          department,
          purpose,
          items,
          signatureDataUrl,
        });
        if (!updated) {
          showBanner(reqBanner, 'Unable to resubmit this requisition. Please verify ownership and try again.', true);
          return;
        }
        resetEditModeUI();
        clearFormBtn?.click();
        renderRequisitionsTable();
        showSubmittedFormView(
          updated,
          `Requisition ${updated.rf_control_no} revised, re-signed, and resubmitted to Department Head!`
        );
        return;
      }

      const seqInputEl = document.getElementById('reqRfSeqInput');
      const rawSeqVal = seqInputEl && seqInputEl.dataset.userEdited ? parseInt(seqInputEl.value, 10) : 0;
      const customRfSeq = Number.isInteger(rawSeqVal) && rawSeqVal > 0 ? rawSeqVal : 0;

      const createFn = Store.createRequisitionAsync || Store.createRequisition;
      const created = await createFn({
        requestorName,
        requestorRole,
        department,
        source_of_fund,
        purpose,
        customRfSeq,
        items,
        signatureDataUrl,
      });
      if (!created || !created.rf_control_no) {
        showBanner(reqBanner, 'Failed to save requisition in Cloud Firestore. Please try again.', true);
        return;
      }

      reqDraftControls?.clearActiveDraftOnSubmit?.();
      clearFormBtn?.click();
      updateLiveReqPreview();
      renderRequisitionsTable();

      showSubmittedFormView(
        created,
        `Requisition ${created.rf_control_no} submitted! Your e-signature is placed directly above your name on the Requisition Form.`
      );
    } catch (err) {
      showBanner(reqBanner, err?.message || 'Could not save to Cloud Firestore. Your form was preserved — please try again.', true);
    } finally {
      if (submitReqBtn) submitReqBtn.disabled = prevSubmitDisabled;
    }
  });

  /* --------------------------------------------------------------------------
   * Live Cross-Tab Sync (`storage` event)
   * ----------------------------------------------------------------------- */
  Store.subscribeToStorage(() => {
    reqDraftControls?.refresh?.();
    renderRequisitionsTable();
    if (activeModalReqId && fmFormModal && !fmFormModal.classList.contains('hidden')) {
      openFmModal(activeModalReqId);
    }
    if (activeView === 'form' && (activeSubmittedReqId || activeSubmittedControlNo) && submittedFormContainer && renderForm) {
      const liveReq =
        (activeSubmittedReqId && Store.getRequisitionById(activeSubmittedReqId)) ||
        (activeSubmittedControlNo && Store.getRequisitions().find((r) => r.rf_control_no === activeSubmittedControlNo)) ||
        null;
      if (liveReq) {
        renderForm(submittedFormContainer, liveReq);
      }
    }
  });

  reqSearch?.addEventListener('input', renderRequisitionsTable);
  window.addEventListener('resize', () => requestorSigPad?.resize());

  function applyNotificationRoute(route) {
    if (!route || !route.view) return;
    setActiveView(route.view);
    const ref = (route.ref || '').trim().toLowerCase();
    if (ref) {
      const hit = Store.getRequisitions().find((r) => (r.rf_control_no || '').toLowerCase() === ref);
      if (hit) openFmModal(hit.id);
    }
  }

  window.addEventListener('leyeco:navigate', (e) => applyNotificationRoute(e.detail));

  loadCurrentRequestorIdentity(true);
  syncSignatureGateUI();
  updateLiveReqPreview();
  recalculateTotals();
  setActiveView('create');
  const pendingNav = window.LeyecoUserPopover?.consumePendingNavigation?.();
  if (pendingNav) applyNotificationRoute(pendingNav);
  try {
    const urlParams = new URLSearchParams(window.location.search || '');
    const urlView = (urlParams.get('view') || '').trim();
    const urlRef = (urlParams.get('ref') || '').trim();
    if (urlView || urlRef) {
      applyNotificationRoute({ view: urlView || 'pending', ref: urlRef });
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  } catch (e) {
    // ignore URL param errors
  }
})();
