(function () {
  'use strict';

  const Store = window.LeyecoRequisitionStore;
  const renderForm = window.renderFmPur05Form;

  if (!Store || !renderForm) {
    console.error('Required Requisition Form modules are not loaded.');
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
  const reqModalBacContainer = document.getElementById('reqModalBacContainer');
  const reqModalPoSummaryContainer = document.getElementById('reqModalPoSummaryContainer');
  const reqModalDeliveryContainer = document.getElementById('reqModalDeliveryContainer');
  const reqDocTabPrBtn = document.getElementById('reqDocTabPrBtn');
  const reqDocTabBacBtn = document.getElementById('reqDocTabBacBtn');
  const reqDocTabRisBtn = document.getElementById('reqDocTabRisBtn');
  const reqDocTabPoBtn = document.getElementById('reqDocTabPoBtn');
  const reqDocTabDeliveryBtn = document.getElementById('reqDocTabDeliveryBtn');
  const reqModalEditLockBadge = document.getElementById('reqModalEditLockBadge');
  const fmModalRemarksBox = document.getElementById('fmModalRemarksBox');
  const closeFmModalBtn = document.getElementById('closeFmModalBtn');
  const printFmBtn = document.getElementById('printFmBtn');
  let activeModalDocTab = 'pr';
  let activeModalExportContext = { req: null, abstractObj: null, poObj: null };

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
      subheading: 'Completed Requisition Forms (Stage 1 done), RIS stock issuances, and received orders.',
      title: 'Completed / Issued',
      hint: 'Finished Stage 1 Requisition Forms (6/6), RIS issuances, and completed orders',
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
        full_name: popUser.full_name || popUser.fullName || popUser.name || fbUser?.displayName || '',
      });
    }
    if (fbUser && (fbUser.uid || fbUser.email || fbUser.displayName)) {
      return {
        uid: fbUser.uid || '',
        email: fbUser.email || '',
        full_name: fbUser.full_name || fbUser.fullName || fbUser.displayName || document.body.dataset.userName || '',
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
      String(user?.full_name || user?.fullName || user?.name || document.body.dataset.userName || '').trim();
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

  function classifyStatus(reqOrStatus) {
    const isObj = reqOrStatus && typeof reqOrStatus === 'object';
    if (isObj && Store.isReturnedOrDisapprovedReq?.(reqOrStatus)) {
      return 'returned';
    }
    const rawStatus = isObj ? reqOrStatus.status : reqOrStatus;
    const rawStage = isObj ? reqOrStatus.current_stage || reqOrStatus.currentStage || '' : '';
    const s = String(rawStatus || '').trim().toLowerCase();
    const stg = String(rawStage || '').trim().toLowerCase();
    const hasDisapprovedSlot =
      isObj &&
      reqOrStatus.signatories &&
      typeof reqOrStatus.signatories === 'object' &&
      Object.values(reqOrStatus.signatories).some(
        (slot) => slot && String(slot.status || '').trim().toLowerCase() === 'disapproved'
      );
    if (
      s.includes('returned') ||
      s.includes('rejected') ||
      s.includes('disapproved') ||
      s === 'cancelled' ||
      stg.includes('returned') ||
      stg.includes('rejected') ||
      stg.includes('disapproved') ||
      stg === 'cancelled' ||
      hasDisapprovedSlot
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
    if (req.partial_ris || String(req.stock_result || '').toLowerCase() === 'partial') {
      return false;
    }
    const s = String(req.status || '').toLowerCase();
    const stage = String(req.current_stage || '').toLowerCase();
    if (
      s.includes('funds check') ||
      s.includes('pre-audit') ||
      s.includes('gm approval') ||
      s.includes('bac') ||
      s.includes('canvassing') ||
      s.includes('aoc') ||
      s.includes('po issued') ||
      s.includes('conforme') ||
      s.includes('delivery') ||
      s.includes('ready for payment')
    ) {
      return false;
    }
    return Boolean(
      req.stock_result === 'in_stock' ||
        req.issued_from_stock ||
        s.includes('issued from stock') ||
        stage.includes('issued from stock') ||
        ((req.ris_no || req.risNo || s.includes('ris')) && !s.includes('pending'))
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

  function isStage1RfComplete(req) {
    if (!req) return false;
    const bucket = classifyStatus(req);
    if (bucket === 'returned') return false;
    if (bucket === 'completed' || bucket === 'in-bac') return true;
    const s = String(req.status || '').trim().toLowerCase();
    return Boolean(req.signatories?.approved_by?.signature_data_url) || s === 'approved';
  }

  function getPostPrStageInfo(req) {
    const s = String(req?.status || '').trim().toLowerCase();
    const bucket = classifyStatus(req);
    const mergedPo = Store.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const mergedBac =
      (Store.getBacAbstractByReqId && Store.getBacAbstractByReqId(req.id)) ||
      (mergedPo?.bacAbstract) ||
      req?.bac_abstract ||
      null;
    const poStatus = String(mergedPo?.status || '').trim().toLowerCase();
    const bacSigs = mergedBac?.signatories || {};
    const bacDefs = [
      { key: 'prepared_by', tag: 'BAC · 1', role: 'BAC Secretary', caption: 'Prepared by' },
      { key: 'bac_member_1', tag: 'BAC · 2', role: 'BAC Member 1', caption: 'Certified Correct' },
      { key: 'bac_member_2', tag: 'BAC · 3', role: 'BAC Member 2', caption: 'Certified Correct' },
      { key: 'bac_member_3', tag: 'BAC · 4', role: 'BAC Member 3', caption: 'Certified Correct' },
      { key: 'bac_vice_chair', tag: 'BAC · 5', role: 'BAC Vice-Chairperson', caption: 'Certified Correct' },
      { key: 'bac_chair', tag: 'BAC · 6', role: 'BAC Chairperson', caption: 'Certified Correct' },
    ];
    const bacSlots = bacDefs.map((d) => {
      const slot = bacSigs[d.key] || {};
      const sig = slot.signature_data_url || '';
      return { ...d, signed: Boolean(sig), sig, name: slot.name || d.role, time: slot.signed_at || '' };
    });
    const bacDoneCount = bacSlots.filter((x) => x.signed).length;
    const bacAllDone = bacDoneCount === bacSlots.length;

    const poSigs = mergedPo?.poSignatories || {};
    const conformeSig =
      poSigs?.conforme?.signature_data_url ||
      mergedPo?.conformeSignature ||
      mergedPo?.conforme_signature ||
      '';
    const poSlots = [
      { tag: 'PO · 1', role: 'BAC Secretary', caption: 'Prepared by', sig: poSigs.prepared_by?.signature_data_url || '', name: poSigs.prepared_by?.name || 'BAC Secretary', time: poSigs.prepared_by?.signed_at || '' },
      { tag: 'PO · 2', role: 'Budget Officer', caption: 'Funds Availability', sig: poSigs.funds_availability?.signature_data_url || '', name: poSigs.funds_availability?.name || 'Budget Officer', time: poSigs.funds_availability?.signed_at || '' },
      { tag: 'PO · 3', role: 'Internal Auditor', caption: 'Pre-Audited by', sig: poSigs.pre_audited_by?.signature_data_url || '', name: poSigs.pre_audited_by?.name || 'Internal Auditor', time: poSigs.pre_audited_by?.signed_at || '' },
      { tag: 'PO · 4', role: 'General Manager', caption: 'Approved by', sig: poSigs.approved_by?.signature_data_url || '', name: poSigs.approved_by?.name || 'General Manager', time: poSigs.approved_by?.signed_at || '' },
      { tag: 'PO · 5', role: 'Supplier (Conforme)', caption: 'Conforme', sig: conformeSig, name: mergedPo?.conformeName || mergedPo?.supplier || 'Winning Supplier', time: mergedPo?.conformeDate || '' },
    ].map((x) => ({ ...x, signed: Boolean(x.sig) }));
    const poDoneCount = poSlots.filter((x) => x.signed).length;

    const rrNo = String(mergedPo?.rrNo || mergedPo?.rr_no || req?.rr_no || '').trim();
    const isDeliveredDone =
      bucket === 'completed' ||
      s.includes('completed') ||
      s.includes('ready for payment') ||
      poStatus.includes('completed') ||
      poStatus.includes('ready for payment') ||
      Boolean(rrNo);
    const isForDelivery =
      !isDeliveredDone &&
      (s.includes('for delivery') ||
        s.includes('partial') ||
        poStatus.includes('for delivery') ||
        poStatus.includes('partial') ||
        (poDoneCount === poSlots.length && poSlots.length > 0));
    const isPoStage =
      !isDeliveredDone &&
      !isForDelivery &&
      (bacAllDone ||
        s.includes('aoc approved') ||
        s.includes('for po') ||
        s.includes('po issued') ||
        s.includes('pending supplier conforme') ||
        poDoneCount > 0);

    let stageNum = 2;
    let stageLabel = `Stage 2 · BAC Abstract (${bacDoneCount}/6)`;
    let defaultTab = 'bac';
    if (isDeliveredDone) {
      stageNum = 5;
      stageLabel = 'Stage 5 · Completed';
      defaultTab = isRequestInStockRis(req) ? 'ris' : 'delivery';
    } else if (isForDelivery) {
      stageNum = 4;
      stageLabel = poStatus.includes('partial') ? 'Stage 4 · Partial Delivery' : 'Stage 4 · For Delivery';
      defaultTab = 'delivery';
    } else if (isPoStage) {
      stageNum = 3;
      stageLabel = `Stage 3 · Purchase Order (${poDoneCount}/5)`;
      defaultTab = 'po';
    }

    return {
      stageNum,
      stageLabel,
      defaultTab,
      bacSlots,
      bacDoneCount,
      bacAllDone,
      poSlots,
      poDoneCount,
      mergedPo,
      mergedBac,
      rrNo,
      supplierName: String(mergedPo?.supplier || mergedPo?.supplierName || '').trim(),
      expectedDelivery: String(mergedPo?.expectedDeliveryDate || mergedPo?.expected_delivery_date || '').trim(),
      isDeliveredDone,
      isForDelivery,
    };
  }

  function canRequestorEditOrCancel(req) {
    if (!req) return false;
    const s = String(req.status || '').trim().toLowerCase();
    const stage = String(req.current_stage || '').trim().toLowerCase();
    if (s === 'cancelled' || s.includes('completed') || s.includes('issued from stock') || s.includes('ready for payment')) {
      return false;
    }
    if (
      s === 'draft' ||
      s.includes('returned') ||
      s.includes('rejected') ||
      s.includes('disapproved') ||
      stage.includes('returned') ||
      Store.isReturnedOrDisapprovedReq?.(req)
    ) {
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
    const ctrl = activeSubmittedControlNo || 'RF';
    if (typeof Store?.triggerSmartPrint === 'function') {
      Store.triggerSmartPrint({
        modalMode: false,
        targetSelector: '#submittedFormContainer .fm-pur-05-sheet',
        fileName: `Requisition-${ctrl}`,
      });
      return;
    }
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
    if (reqSourceOfFundSelect) {
      const savedFund = String(req.source_of_fund || req.fundSource || 'General Fund (OPEX)').trim() || 'General Fund (OPEX)';
      const hasOption = Array.from(reqSourceOfFundSelect.options).some((opt) => opt.value === savedFund);
      if (!hasOption) {
        const opt = document.createElement('option');
        opt.value = savedFund;
        opt.textContent = savedFund;
        reqSourceOfFundSelect.appendChild(opt);
      }
      reqSourceOfFundSelect.value = savedFund;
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
    if (reqSourceOfFundSelect) reqSourceOfFundSelect.value = 'General Fund (OPEX)';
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
        source_of_fund: reqSourceOfFundSelect?.value || 'General Fund (OPEX)',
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
      if (reqSourceOfFundSelect) {
        const draftFund = String(draft.source_of_fund || draft.fundSource || 'General Fund (OPEX)').trim() || 'General Fund (OPEX)';
        if (!Array.from(reqSourceOfFundSelect.options).some((opt) => opt.value === draftFund)) {
          const opt = document.createElement('option');
          opt.value = draftFund;
          opt.textContent = draftFund;
          reqSourceOfFundSelect.appendChild(opt);
        }
        reqSourceOfFundSelect.value = draftFund;
      }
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
    const pendingReqs = allReqs.filter((r) => classifyStatus(r) === 'pending');
    const inBacReqs = allReqs.filter((r) => classifyStatus(r) === 'in-bac');
    const completedReqs = allReqs.filter(
      (r) => classifyStatus(r) === 'completed' || (classifyStatus(r) === 'in-bac' && isStage1RfComplete(r))
    );
    const returnedReqs = allReqs.filter((r) => classifyStatus(r) === 'returned');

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
        const bucketKey = classifyStatus(r);
        const pillClass =
          bucketKey === 'completed'
            ? 'approved'
            : bucketKey === 'returned'
              ? 'returned'
              : bucketKey === 'in-bac'
                ? 'in-bac'
                : '';

        const canEdit = canRequestorEditOrCancel(r);
        const aging = Store.computePendingAging ? Store.computePendingAging(r) : { rowClass: '' };
        const agingMetaHtml = Store.buildAgingMetaHtml ? Store.buildAgingMetaHtml(r) : '';
        const postInfo = bucketKey === 'in-bac' || bucketKey === 'completed' ? getPostPrStageInfo(r) : null;
        const isRfOnlyCompletedRow = activeView === 'completed' && bucketKey === 'in-bac';
        const openMode = isRfOnlyCompletedRow ? 'pr' : activeView === 'in-bac' || activeView === 'approved' ? 'active' : 'auto';
        const stageDisplay = isRfOnlyCompletedRow
          ? `Requisition Form Complete · Now in ${postInfo?.stageLabel || 'Stage 2'}`
          : activeView === 'in-bac' || activeView === 'approved'
            ? postInfo?.stageLabel || 'Stage 2 · BAC Abstract'
            : formatDisplayRole(r.current_stage);
        const statusLabel = isRfOnlyCompletedRow ? 'RF Done (6/6)' : r.status;
        const rowPillClass = isRfOnlyCompletedRow ? 'approved' : pillClass;

        return `
          <tr class="smart-click-row${aging.rowClass ? ` ${aging.rowClass}` : ''}" data-open-fm-row-id="${r.id}" data-open-mode="${openMode}" tabindex="0" role="button" aria-label="View ${escapeHtml(r.rf_control_no)}">
            <td>
              <strong>${escapeHtml(r.rf_control_no)}</strong>
              <div><small style="color: var(--text-muted);">${escapeHtml(r.date)}</small></div>
            </td>
            <td>
              <div>${escapeHtml(r.purpose)}</div>
              <small style="color: var(--text-muted);">${escapeHtml(formatDisplayDept(r.department))}</small>
            </td>
            <td>
              <div><strong>${escapeHtml(stageDisplay)}</strong></div>
              ${agingMetaHtml}
            </td>
            <td><strong>${formatPeso(total)}</strong></td>
            <td>
              <span class="status-pill ${rowPillClass}">${escapeHtml(statusLabel)}</span>
              <span class="sig-progress-text">${signedCount} / 6 signed</span>
            </td>
            <td style="text-align:left;vertical-align:top;">
              <div class="req-form-actions-col">
                ${
                  canEdit
                    ? `<button type="button" class="btn-edit-icon" data-edit-req-id="${r.id}" aria-label="${String(r.status || '').toLowerCase().includes('return') || String(r.status || '').toLowerCase().includes('disapproved') || String(r.status || '').toLowerCase().includes('reject') ? 'Revise &amp; Resubmit' : 'Edit'}" title="${String(r.status || '').toLowerCase().includes('return') || String(r.status || '').toLowerCase().includes('disapproved') || String(r.status || '').toLowerCase().includes('reject') ? 'Revise &amp; Resubmit' : 'Edit'}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg></button>`
                    : ''
                }
                <button type="button" class="ghost-3d-btn btn-view-icon" data-open-fm-id="${r.id}" data-open-mode="${openMode}" aria-label="Open Form" title="Open Form"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg></button>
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
    const isCompleted = classifyStatus(req) === 'completed';
    const isReturned = classifyStatus(req) === 'returned';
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

    const isPartialStock = Boolean(req.partial_ris || String(req.stock_result || '').toLowerCase() === 'partial');
    const requestorStep0 = {
      num: 0,
      title: isReturned ? 'Requestor — Returned for Revision' : 'Requestor Submitted',
      state: isReturned ? 'returned' : 'done',
      detail: `${req.requestor || 'Requestor'}${req.createdAt || req.date ? ` · ${req.createdAt || req.date}` : ''}`,
    };

    const steps = isRisBranch
      ? [
          requestorStep0,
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
            detail: `In Stock · RIS Issued${req.ris_no ? ` (${req.ris_no})` : ''}`,
          },
          {
            num: 3,
            title: 'Returned to Requestor (Issued from Stock)',
            state: 'done',
            detail: `Stock items released back to ${req.requestor || 'Requestor'}${req.ris_no ? ` (${req.ris_no})` : ''}.`,
          },
        ]
      : [
          requestorStep0,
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
            title: isPartialStock
              ? 'Warehouse Stock Check (Partial Stock — Ordering Balance)'
              : 'Warehouse Stock Check (Out of Stock — For Order)',
            state: sigs.inventory_checked?.signature_data_url
              ? 'done'
              : sigs.inventory_checked?.status === 'disapproved'
                ? 'returned'
                : sigs.recommending_approval?.signature_data_url
                  ? 'current'
                  : 'pending',
            detail: sigs.inventory_checked?.signed_at
              ? `${sigs.inventory_checked.name || 'Warehouse Head'} · ${sigs.inventory_checked.signed_at}${isPartialStock && req.ris_no ? ` · Partial RIS ${req.ris_no}` : ''}`
              : 'Checks stockroom availability (In Stock → Return to Requestor, Lacking → Purchase Order)',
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

  function renderRequestedItemsTableHtml(req, poObj) {
    const items = Array.isArray(req?.items) && req.items.length
      ? req.items
      : Array.isArray(poObj?.items)
        ? poObj.items
        : [];
    if (!items.length) {
      return `<p class="req-stage-muted">No requested items recorded.</p>`;
    }
    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Qty</th>
              <th>Unit</th>
              <th>Description</th>
              <th>Brand / Specs</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map((it, idx) => {
                const rawBal = String(it?.balance_for_purchase ?? '').trim();
                const m = rawBal.match(/^\s*([0-9]+(?:\.[0-9]+)?)/);
                const qtyVal = m && Number(m[1]) > 0 ? m[1] : (it?.qty ?? it?.quantity ?? 0);
                return `<tr>
                  <td>${idx + 1}</td>
                  <td><strong>${escapeHtml(qtyVal)}</strong></td>
                  <td>${escapeHtml(it?.unit || it?.uom || '')}</td>
                  <td>${escapeHtml(it?.description || it?.desc || '—')}</td>
                  <td>${escapeHtml(it?.preferred_brand || it?.brand_specs || it?.brand || it?.remarks || '—')}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderSignatoryGridHtml(slots, colsClass = '') {
    return `
      <div class="req-sig-status-grid ${colsClass}">
        ${slots
          .map(
            (sl) => `
          <div class="req-sig-status-card ${sl.signed ? 'is-signed' : 'is-pending'}">
            <div class="req-sig-status-top">
              <span class="req-sig-tag">${escapeHtml(sl.tag)}</span>
              <span class="req-sig-state ${sl.signed ? 'is-signed' : ''}">${sl.signed ? 'Signed' : 'Pending'}</span>
            </div>
            <strong class="req-sig-role">${escapeHtml(sl.role)}</strong>
            <div class="req-sig-box">
              ${
                sl.signed
                  ? `<img src="${sl.sig}" alt="Signature of ${escapeHtml(sl.name)}" />`
                  : `<span>No signature yet</span>`
              }
            </div>
            <small class="req-sig-name">${escapeHtml(sl.signed ? sl.name : sl.caption)}${sl.time ? ` &middot; ${escapeHtml(sl.time)}` : ''}</small>
          </div>`
          )
          .join('')}
      </div>`;
  }

  function redactOpenCanvassAbstract(rawAbs, req, info) {
    const absCopy = JSON.parse(JSON.stringify(rawAbs || {}));
    const poReleased = isPoReleasedForRequestor(req);
    const hasFinalAward =
      poReleased ||
      info?.isDeliveredDone ||
      info?.isForDelivery ||
      Boolean(info?.bacAllDone);
    if (hasFinalAward) return { abstractObj: absCopy, isSealed: false };

    const suppliers = Array.isArray(absCopy.suppliers) ? absCopy.suppliers : [];
    absCopy.suppliers = suppliers.map((_, idx) => ({
      name: `SUPPLIER ${idx + 1} (SEALED)`,
      address: 'Confidential during open canvassing',
    }));
    absCopy.items = (Array.isArray(absCopy.items) ? absCopy.items : []).map((it) => ({
      ...it,
      quotes: (Array.isArray(it.quotes) ? it.quotes : []).map(() => ({
        unitPrice: 0,
        brand: '',
        amount: 0,
        isWinner: false,
      })),
    }));
    absCopy.grandTotals = suppliers.map(() => 0);
    return { abstractObj: absCopy, isSealed: true };
  }

  function parseTl4dTsMs(val) {
    if (Store.parseFlexibleTimestampMs) {
      return Store.parseFlexibleTimestampMs(val);
    }
    const ms = Date.parse(String(val || ''));
    return Number.isFinite(ms) ? ms : NaN;
  }

  function formatTl4dDuration(ms) {
    if (Store.formatLeadDuration) {
      return Store.formatLeadDuration(ms);
    }
    if (!Number.isFinite(ms) || ms < 0) return '';
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return '< 1m';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    if (hrs < 24) return remM ? `${hrs}h ${remM}m` : `${hrs}h`;
    const days = Math.floor(hrs / 24);
    const remH = hrs % 24;
    return remH ? `${days}d ${remH}h` : `${days}d`;
  }

  function buildSequentialTl4dStages(defs, prevBaselineMs = NaN) {
    let lastDoneMs = prevBaselineMs;
    let pickedActive = false;
    const nowMs = Date.now();
    return defs.map((d, idx) => {
      const hasSig = Boolean(d.signatureUrl);
      const isReturned = String(d.status || '').toLowerCase() === 'disapproved' || String(d.status || '').toLowerCase() === 'returned';
      const tsMs = parseTl4dTsMs(d.timestamp);
      let state = 'upcoming';
      let stateLabel = 'Upcoming';
      let leadShort = 'Pending';
      let leadFull = '';
      let leadTone = '';

      if (isReturned) {
        state = 'returned';
        stateLabel = 'Returned';
        leadShort = 'Returned';
        if (Number.isFinite(tsMs) && Number.isFinite(lastDoneMs) && tsMs >= lastDoneMs) {
          leadFull = `Returned after ${formatTl4dDuration(tsMs - lastDoneMs)}`;
        } else {
          leadFull = 'Returned for revision';
        }
        leadTone = 'is-returned';
        pickedActive = true;
      } else if (hasSig || d.forceDone) {
        state = 'done';
        stateLabel = 'Signed';
        if (Number.isFinite(tsMs) && Number.isFinite(lastDoneMs) && tsMs >= lastDoneMs) {
          const dur = formatTl4dDuration(tsMs - lastDoneMs);
          leadShort = dur;
          leadFull = `${idx === 0 ? 'Prepared' : 'Approved'} in ${dur}`;
        } else {
          leadShort = idx === 0 ? 'Prepared' : 'Signed';
          leadFull = idx === 0 ? 'Signed & prepared' : 'Digitally signed';
        }
        if (Number.isFinite(tsMs)) lastDoneMs = tsMs;
      } else if (!pickedActive) {
        state = 'active';
        stateLabel = 'Waiting Sign';
        if (Number.isFinite(lastDoneMs) && nowMs >= lastDoneMs) {
          const wait = formatTl4dDuration(nowMs - lastDoneMs);
          leadShort = `Wait ${wait}`;
          leadFull = `Waiting for ${wait}`;
          leadTone = 'is-waiting';
        } else {
          leadShort = 'Awaiting';
          leadFull = 'Awaiting signature';
          leadTone = 'is-waiting';
        }
        pickedActive = true;
      }

      return {
        shortLabel: d.shortLabel,
        fullTitle: d.fullTitle,
        signerName: d.signerName || d.fullTitle,
        timestamp: d.timestamp || '',
        timestampMs: tsMs,
        signatureUrl: d.signatureUrl || '',
        remarks: d.remarks || (state === 'done' ? d.doneRemarks : state === 'active' ? d.activeRemarks : ''),
        state,
        stateLabel,
        leadShort,
        leadFull,
        leadTone,
      };
    });
  }

  function buildAoc4dStages(mergedAbs, req) {
    const sigs = mergedAbs?.signatories || {};
    const gmBaselineMs = parseTl4dTsMs(req?.signatories?.approved_by?.signed_at);
    const defs = [
      {
        shortLabel: 'BAC Sec',
        fullTitle: 'BAC Secretary',
        signerName: sigs.prepared_by?.name || 'BAC Secretary',
        timestamp: sigs.prepared_by?.signed_at || '',
        signatureUrl: sigs.prepared_by?.signature_data_url || '',
        status: sigs.prepared_by?.status || '',
        remarks: sigs.prepared_by?.remarks || '',
        doneRemarks: 'BAC Abstract prepared for committee review.',
        activeRemarks: 'Awaiting BAC Secretary signature on BAC Abstract.',
      },
      {
        shortLabel: 'Member 1',
        fullTitle: 'BAC Member 1',
        signerName: sigs.bac_member_1?.name || 'BAC Member 1',
        timestamp: sigs.bac_member_1?.signed_at || '',
        signatureUrl: sigs.bac_member_1?.signature_data_url || '',
        status: sigs.bac_member_1?.status || '',
        remarks: sigs.bac_member_1?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 1.',
        activeRemarks: 'Awaiting BAC Member 1 signature.',
      },
      {
        shortLabel: 'Member 2',
        fullTitle: 'BAC Member 2',
        signerName: sigs.bac_member_2?.name || 'BAC Member 2',
        timestamp: sigs.bac_member_2?.signed_at || '',
        signatureUrl: sigs.bac_member_2?.signature_data_url || '',
        status: sigs.bac_member_2?.status || '',
        remarks: sigs.bac_member_2?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 2.',
        activeRemarks: 'Awaiting BAC Member 2 signature.',
      },
      {
        shortLabel: 'Member 3',
        fullTitle: 'BAC Member 3',
        signerName: sigs.bac_member_3?.name || 'BAC Member 3',
        timestamp: sigs.bac_member_3?.signed_at || '',
        signatureUrl: sigs.bac_member_3?.signature_data_url || '',
        status: sigs.bac_member_3?.status || '',
        remarks: sigs.bac_member_3?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 3.',
        activeRemarks: 'Awaiting BAC Member 3 signature.',
      },
      {
        shortLabel: 'Vice-Chair',
        fullTitle: 'BAC Vice-Chairperson',
        signerName: sigs.bac_vice_chair?.name || 'BAC Vice-Chairperson',
        timestamp: sigs.bac_vice_chair?.signed_at || '',
        signatureUrl: sigs.bac_vice_chair?.signature_data_url || '',
        status: sigs.bac_vice_chair?.status || '',
        remarks: sigs.bac_vice_chair?.remarks || '',
        doneRemarks: 'Certified correct by BAC Vice-Chairperson.',
        activeRemarks: 'Awaiting BAC Vice-Chairperson signature.',
      },
      {
        shortLabel: 'Chair',
        fullTitle: 'BAC Chairperson',
        signerName: sigs.bac_chair?.name || 'BAC Chairperson',
        timestamp: sigs.bac_chair?.signed_at || '',
        signatureUrl: sigs.bac_chair?.signature_data_url || '',
        status: sigs.bac_chair?.status || '',
        remarks: sigs.bac_chair?.remarks || '',
        doneRemarks: 'Final BAC committee certification completed.',
        activeRemarks: 'Awaiting BAC Chairperson signature.',
      },
    ];
    return buildSequentialTl4dStages(defs, gmBaselineMs);
  }

  function buildPo4dStages(mergedPo, req, info, poReleased) {
    const poSigs = mergedPo?.poSignatories || {};
    const bacChairMs = parseTl4dTsMs(info?.mergedBac?.signatories?.bac_chair?.signed_at);
    const conformeSig =
      poSigs?.conforme?.signature_data_url ||
      mergedPo?.conformeSignature ||
      mergedPo?.conforme_signature ||
      '';
    const revealSupplier = poReleased || info?.isDeliveredDone || info?.isForDelivery;
    const supplierLabel = revealSupplier
      ? (mergedPo?.conformeName || mergedPo?.supplier || 'Winning Supplier')
      : 'Winning Supplier (Sealed)';
    const defs = [
      {
        shortLabel: 'BAC Sec',
        fullTitle: 'BAC Secretary',
        signerName: poSigs.prepared_by?.name || 'BAC Secretary',
        timestamp: poSigs.prepared_by?.signed_at || '',
        signatureUrl: poSigs.prepared_by?.signature_data_url || mergedPo?.preparedBySignature || '',
        status: poSigs.prepared_by?.status || '',
        remarks: poSigs.prepared_by?.remarks || '',
        doneRemarks: 'Purchase Order prepared in BAC Canvassing Portal.',
        activeRemarks: 'Awaiting BAC Secretary signature on PO.',
      },
      {
        shortLabel: 'Budget',
        fullTitle: 'Budget Officer',
        signerName: poSigs.funds_availability?.name || 'Budget Officer',
        timestamp: poSigs.funds_availability?.signed_at || '',
        signatureUrl: poSigs.funds_availability?.signature_data_url || '',
        status: poSigs.funds_availability?.status || '',
        remarks: poSigs.funds_availability?.remarks || '',
        doneRemarks: 'Funds availability certified for the final PO amount.',
        activeRemarks: 'Awaiting Budget Officer certification.',
      },
      {
        shortLabel: 'Auditor',
        fullTitle: 'Internal Auditor',
        signerName: poSigs.pre_audited_by?.name || 'Internal Auditor',
        timestamp: poSigs.pre_audited_by?.signed_at || '',
        signatureUrl: poSigs.pre_audited_by?.signature_data_url || '',
        status: poSigs.pre_audited_by?.status || '',
        remarks: poSigs.pre_audited_by?.remarks || '',
        doneRemarks: 'PO pre-audited against quotes and BAC Abstract.',
        activeRemarks: 'Awaiting Internal Auditor pre-audit signature.',
      },
      {
        shortLabel: 'GM (OGM)',
        fullTitle: 'General Manager',
        signerName: poSigs.approved_by?.name || 'General Manager',
        timestamp: poSigs.approved_by?.signed_at || '',
        signatureUrl: poSigs.approved_by?.signature_data_url || '',
        status: poSigs.approved_by?.status || '',
        remarks: poSigs.approved_by?.remarks || '',
        doneRemarks: 'Final PO approval granted for release.',
        activeRemarks: 'Awaiting General Manager approval.',
      },
      {
        shortLabel: 'Supplier',
        fullTitle: 'Supplier (Conforme)',
        signerName: supplierLabel,
        timestamp: poSigs.conforme?.signed_at || mergedPo?.conformeDate || '',
        signatureUrl: conformeSig,
        status: poSigs.conforme?.status || '',
        remarks: poSigs.conforme?.remarks || '',
        doneRemarks: 'Winning supplier accepted and signed Conforme.',
        activeRemarks: 'Awaiting supplier Conforme signature.',
      },
    ];
    return buildSequentialTl4dStages(defs, bacChairMs);
  }

  function renderTl4dDetailHtml(stage) {
    if (!stage) return '';
    const timeParts = [];
    if (stage.timestamp) {
      timeParts.push(`<span>${escapeHtml(stage.timestamp)}</span>`);
    }
    if (stage.leadFull) {
      timeParts.push(
        `<span class="tl4d-lead-highlight${stage.leadTone ? ` ${stage.leadTone}` : ''}">${escapeHtml(stage.leadFull)}</span>`
      );
    }
    const sigStageHtml = stage.signatureUrl
      ? `<img src="${escapeHtml(stage.signatureUrl)}" alt="Digital signature of ${escapeHtml(stage.signerName)}" />`
      : `<span class="tl4d-sig-empty">${
          stage.state === 'returned'
            ? 'Disapproved — returned for revision'
            : stage.state === 'active'
              ? 'Awaiting live digital signature'
              : stage.state === 'done'
                ? 'Verified digitally in workflow'
                : 'Not yet signed'
        }</span>`;

    return `
      <div class="tl4d-detail-info">
        <div class="tl4d-signer-name">${escapeHtml(stage.signerName)}</div>
        ${
          timeParts.length
            ? `<div class="tl4d-timing-row">${timeParts.join('<span aria-hidden="true">·</span>')}</div>`
            : ''
        }
        ${stage.remarks ? `<div class="tl4d-remarks">${escapeHtml(stage.remarks)}</div>` : ''}
      </div>
      <div class="tl4d-sig-card" aria-label="Digital signature preview">
        <span class="tl4d-sig-caption">Live Digital Signature</span>
        <div class="tl4d-sig-stage">${sigStageHtml}</div>
        <span class="tl4d-sig-caption">${escapeHtml(stage.timestamp || stage.stateLabel)}</span>
      </div>
    `;
  }

  function buildForm4dTimelineHtml(uid, title, ariaLabel, stages) {
    if (!Array.isArray(stages) || !stages.length) return '';
    let defaultIdx = stages.findIndex((s) => s.state === 'returned');
    if (defaultIdx === -1) defaultIdx = stages.findIndex((s) => s.state === 'active');
    if (defaultIdx === -1) {
      for (let i = stages.length - 1; i >= 0; i -= 1) {
        if (stages[i].state === 'done') {
          defaultIdx = i;
          break;
        }
      }
    }
    if (defaultIdx < 0) defaultIdx = 0;

    let highestReachedIdx = 0;
    stages.forEach((s, i) => {
      if (s.state === 'done' || s.state === 'active' || s.state === 'returned') {
        highestReachedIdx = i;
      }
    });
    const progressRatio = stages.length > 1 ? highestReachedIdx / (stages.length - 1) : 1;

    const firstTsMs = stages[0]?.timestampMs;
    const activeOrLast = stages[highestReachedIdx];
    const hasStoppedAtReturn = stages.some((s) => s.state === 'returned');
    const stopTsMs = (() => {
      if (activeOrLast?.state === 'done' && Number.isFinite(activeOrLast.timestampMs)) {
        return activeOrLast.timestampMs;
      }
      if (hasStoppedAtReturn) {
        for (let i = stages.length - 1; i >= 0; i -= 1) {
          if (stages[i].state === 'returned' && Number.isFinite(stages[i].timestampMs)) {
            return stages[i].timestampMs;
          }
        }
      }
      return Date.now();
    })();
    const totalElapsedMs = Number.isFinite(firstTsMs) ? Math.max(0, stopTsMs - firstTsMs) : NaN;
    const totalCycleText = Number.isFinite(totalElapsedMs) ? `Total cycle ${formatTl4dDuration(totalElapsedMs)}` : '';
    const doneCount = stages.filter((s) => s.state === 'done').length;
    const isComplete = !hasStoppedAtReturn && doneCount === stages.length;

    const nodesHtml = stages
      .map((st, idx) => {
        const cls = ['tl4d-node'];
        if (st.state === 'done') cls.push('is-done');
        else if (st.state === 'active') cls.push('is-active');
        else if (st.state === 'returned') cls.push('is-returned');
        if (idx === defaultIdx) cls.push('is-selected');

        const orbInner =
          st.state === 'done'
            ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`
            : st.state === 'returned'
              ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`
              : `${idx + 1}`;

        return `
          <button
            type="button"
            class="${cls.join(' ')}"
            data-tl4d-idx="${idx}"
            aria-pressed="${idx === defaultIdx ? 'true' : 'false'}"
            title="${escapeHtml(st.fullTitle)} — ${escapeHtml(st.stateLabel)}"
          >
            <span class="tl4d-node-orb" aria-hidden="true">${orbInner}</span>
            <span class="tl4d-node-text">
              <span class="tl4d-node-label">${escapeHtml(st.shortLabel)}</span>
              <span class="tl4d-node-lead">${escapeHtml(st.leadShort)}</span>
            </span>
          </button>`;
      })
      .join('');

    return `
      <section class="tl4d-shell req-doc-tl4d no-print" data-tl4d-root="true" aria-label="${escapeHtml(ariaLabel)}">
        <div class="tl4d-header">
          <div class="tl4d-title-group">
            <h3 class="tl4d-title">${escapeHtml(title)}</h3>
            <div class="tl4d-meta-line">
              <span>${doneCount} of ${stages.length} stages completed${isComplete ? ' · Done' : ''}</span>
              ${totalCycleText ? `<span aria-hidden="true">·</span><span>${escapeHtml(totalCycleText)}</span>` : ''}
            </div>
          </div>
          <div class="tl4d-step-nav">
            <button type="button" class="tl4d-nav-btn" data-tl4d-prev="true" aria-label="Previous stage"${defaultIdx === 0 ? ' disabled' : ''}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <span class="tl4d-step-counter" data-tl4d-counter="true">${defaultIdx + 1} / ${stages.length}</span>
            <button type="button" class="tl4d-nav-btn" data-tl4d-next="true" aria-label="Next stage"${defaultIdx === stages.length - 1 ? ' disabled' : ''}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
          </div>
        </div>

        <div class="tl4d-track${hasStoppedAtReturn ? ' is-returned-track' : ''}" data-tl4d-count="${stages.length}" role="group" aria-label="${escapeHtml(ariaLabel)} stages">
          <div class="tl4d-track-progress" style="transform: scaleX(${progressRatio.toFixed(4)});" aria-hidden="true"></div>
          ${nodesHtml}
        </div>

        <div class="tl4d-scrubber-row">
          <label class="tl4d-scrubber-lbl" for="${escapeHtml(uid)}">Time Scrubber</label>
          <input
            id="${escapeHtml(uid)}"
            type="range"
            class="tl4d-scrubber"
            data-tl4d-scrubber="true"
            min="0"
            max="${stages.length - 1}"
            step="1"
            value="${defaultIdx}"
            aria-label="Scrub through ${escapeHtml(title)} stages"
          />
        </div>

        <div class="tl4d-detail" data-tl4d-detail="true">
          ${renderTl4dDetailHtml(stages[defaultIdx])}
        </div>
      </section>`;
  }

  function bindForm4dTimeline(containerEl, stages) {
    if (!containerEl || !Array.isArray(stages) || !stages.length) return;
    const root = containerEl.querySelector('[data-tl4d-root="true"]');
    if (!root) return;

    const nodes = Array.from(root.querySelectorAll('[data-tl4d-idx]'));
    const scrubber = root.querySelector('[data-tl4d-scrubber="true"]');
    const detailEl = root.querySelector('[data-tl4d-detail="true"]');
    const counterEl = root.querySelector('[data-tl4d-counter="true"]');
    const prevBtn = root.querySelector('[data-tl4d-prev="true"]');
    const nextBtn = root.querySelector('[data-tl4d-next="true"]');

    let activeIdx = Number(scrubber?.value || 0);
    const selectStage = (nextIdx) => {
      const clamped = Math.max(0, Math.min(stages.length - 1, Number(nextIdx) || 0));
      activeIdx = clamped;
      nodes.forEach((btn, idx) => {
        const selected = idx === clamped;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      if (scrubber && Number(scrubber.value) !== clamped) scrubber.value = String(clamped);
      if (counterEl) counterEl.textContent = `${clamped + 1} / ${stages.length}`;
      if (prevBtn) prevBtn.disabled = clamped <= 0;
      if (nextBtn) nextBtn.disabled = clamped >= stages.length - 1;
      if (detailEl) {
        detailEl.innerHTML = renderTl4dDetailHtml(stages[clamped]);
        detailEl.style.animation = 'none';
        void detailEl.offsetWidth;
        detailEl.style.animation = '';
      }
    };

    nodes.forEach((btn) => {
      btn.addEventListener('click', () => selectStage(Number(btn.getAttribute('data-tl4d-idx'))));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const t = Math.min(stages.length - 1, activeIdx + 1);
          selectStage(t);
          nodes[t]?.focus();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const t = Math.max(0, activeIdx - 1);
          selectStage(t);
          nodes[t]?.focus();
        }
      });
    });
    scrubber?.addEventListener('input', () => selectStage(Number(scrubber.value)));
    prevBtn?.addEventListener('click', () => selectStage(activeIdx - 1));
    nextBtn?.addEventListener('click', () => selectStage(activeIdx + 1));
  }


  function renderReadOnlyBacStageHtml(req, info) {
    const mergedAbs =
      (Store.buildMergedBacAbstract && Store.buildMergedBacAbstract(req)) ||
      info?.mergedBac || {
        rf_control_no: req.rf_control_no,
        department: req.department,
        purpose: req.purpose,
        date: req.date,
        suppliers: [{ name: '', address: '' }, { name: '', address: '' }, { name: '', address: '' }],
        items: (req.items || []).map((it) => ({
          qty: it.qty,
          unit: it.unit,
          description: it.description || it.desc || '',
          quotes: [{}, {}, {}],
        })),
        grandTotals: [0, 0, 0],
        signatories: {},
      };
    const { abstractObj, isSealed } = redactOpenCanvassAbstract(mergedAbs, req, info);
    const aocStages = buildAoc4dStages(mergedAbs, req);
    const timelineHtml = buildForm4dTimelineHtml(
      `tl4dAoc_${req?.id || 'doc'}`,
      'BAC Abstract Timeline (AOC)',
      'Interactive BAC Abstract Approval Timeline',
      aocStages
    );

    if (typeof window.renderBacAbstractForm === 'function') {
      const tmp = document.createElement('div');
      window.renderBacAbstractForm(tmp, abstractObj, { editable: false, hideTimeline: true });
      const sealedNote = isSealed
        ? `<div class="req-sealed-notice no-print">Sealed canvassing active — competitor supplier names and bid prices remain hidden until award/PO release.</div>`
        : '';
      return {
        html: `${sealedNote}${tmp.innerHTML}${timelineHtml}`,
        stages: aocStages,
        abstractObj,
      };
    }
    return {
      html: `
        <div class="req-readonly-doc req-stage-doc-card">
          <div class="req-readonly-doc-head">
            <h3>2nd Stage &middot; BAC Abstract of Quotations</h3>
            <p>RF No.: <strong>${escapeHtml(req.rf_control_no)}</strong> &bull; Signatories: <strong>${info.bacDoneCount} / 6 signed</strong></p>
          </div>
          ${renderSignatoryGridHtml(info.bacSlots, 'is-cols-3')}
        </div>${timelineHtml}`,
      stages: aocStages,
      abstractObj,
    };
  }

  function renderReadOnlyPoSummaryHtml(req, info = null) {
    const stageInfo = info || getPostPrStageInfo(req);
    const mergedPo =
      stageInfo.mergedPo ||
      (Store.buildMergedCanvassPo && Store.buildMergedCanvassPo(req)) || {
        poNo: 'PENDING',
        reqNo: req.rf_control_no,
        date: req.date || '',
        supplier: 'Pending Award',
        address: '',
        items: [],
        grandTotal: 0,
        poSignatories: {},
      };
    const poReleased = isPoReleasedForRequestor(req);
    const poForView = JSON.parse(JSON.stringify(mergedPo));
    if (!poReleased && !stageInfo.isDeliveredDone && !stageInfo.isForDelivery) {
      poForView.supplier = 'PENDING AWARD (SEALED)';
      poForView.address = '';
    }
    const poStages = buildPo4dStages(mergedPo, req, stageInfo, poReleased);
    const timelineHtml = buildForm4dTimelineHtml(
      `tl4dPo_${req?.id || 'doc'}`,
      'PO Approval Timeline',
      'Interactive Purchase Order Approval Timeline',
      poStages
    );

    if (typeof window.renderPurchaseOrderForm === 'function') {
      const tmp = document.createElement('div');
      window.renderPurchaseOrderForm(tmp, poForView, { editable: false, hideTimeline: true });
      const note = !poReleased
        ? `<div class="req-sealed-notice no-print">Purchase Order preview — final awarded supplier and signed totals appear once released by BAC.</div>`
        : '';
      return {
        html: `${note}${tmp.innerHTML}${timelineHtml}`,
        stages: poStages,
        poObj: poForView,
      };
    }
    return {
      html: `
        <div class="req-readonly-doc req-stage-doc-card">
          <div class="req-readonly-doc-head">
            <h3>3rd Stage &middot; Purchase Order (PO)</h3>
            <p>RF No.: <strong>${escapeHtml(req.rf_control_no)}</strong> &bull; Signatories: <strong>${stageInfo.poDoneCount} / 5 signed</strong></p>
          </div>
          ${renderSignatoryGridHtml(stageInfo.poSlots, 'is-cols-5')}
        </div>${timelineHtml}`,
      stages: poStages,
      poObj: poForView,
    };
  }

  function renderDeliveryStageHtml(req, info) {
    const isDone = info.isDeliveredDone;
    const iconSvg = isDone
      ? `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="9 12 11 14 15 10"></polyline></svg>`
      : `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>`;

    return `
      <div class="req-readonly-doc req-stage-doc-card">
        <div class="req-truck-hero ${isDone ? 'is-done' : 'is-transit'}">
          <div class="req-truck-icon-badge" aria-hidden="true">${iconSvg}</div>
          <div class="req-truck-copy">
            <span class="req-truck-eyebrow">${isDone ? '5th Stage &middot; Order Received' : '4th Stage &middot; Logistics &amp; Delivery'}</span>
            <h3>${isDone ? 'Completed / Ready for Release to Requestor' : 'On the Way &middot; For Delivery &amp; Warehouse Receiving'}</h3>
            <p>
              RF No.: <strong>${escapeHtml(req.rf_control_no)}</strong>
              ${info.mergedPo?.poNo ? ` &bull; PO: <strong>${escapeHtml(info.mergedPo.poNo)}</strong>` : ''}
              ${info.supplierName ? ` &bull; Supplier: <strong>${escapeHtml(info.supplierName)}</strong>` : ''}
              ${info.expectedDelivery ? ` &bull; ETA: <strong>${escapeHtml(info.expectedDelivery)}</strong>` : ''}
              ${info.rrNo ? ` &bull; RR: <strong>${escapeHtml(info.rrNo)}</strong>` : ''}
            </p>
          </div>
        </div>
        <div class="req-delivery-items-section">
          <h4>${isDone ? 'Order Items Received' : 'Items You Requested (For Delivery)'}</h4>
          ${renderRequestedItemsTableHtml(req, info.mergedPo)}
        </div>
      </div>`;
  }

  function syncActiveModalExportIcons(resolvedTab) {
    if (!Store.syncHeaderExportIcons) return;
    if (resolvedTab === 'pr' && activeModalExportContext.req && fmModalFormContainer) {
      const targetReq = activeModalExportContext.req;
      Store.syncHeaderExportIcons(fmModalFormContainer, {
        onExportDocx: (exporter) => exporter.exportFmPur05Word(targetReq),
        onExportXlsx: (exporter) => exporter.exportFmPur05Excel(targetReq),
      });
    } else if (resolvedTab === 'bac' && activeModalExportContext.abstractObj && reqModalBacContainer) {
      const targetAbs = activeModalExportContext.abstractObj;
      Store.syncHeaderExportIcons(reqModalBacContainer, {
        onExportDocx: (exporter) => exporter.exportBacAbstractWord(targetAbs),
        onExportXlsx: (exporter) => exporter.exportBacAbstractExcel(targetAbs),
      });
    } else if (resolvedTab === 'po' && activeModalExportContext.poObj && reqModalPoSummaryContainer) {
      const targetPo = activeModalExportContext.poObj;
      Store.syncHeaderExportIcons(reqModalPoSummaryContainer, {
        onExportDocx: (exporter) => exporter.exportPurchaseOrderWord(targetPo),
        onExportXlsx: (exporter) => exporter.exportPurchaseOrderExcel(targetPo),
      });
    } else if (fmModalFormContainer) {
      Store.syncHeaderExportIcons(fmModalFormContainer, null);
    }
  }

  function setModalDocTab(tab) {
    const allowed = ['pr', 'bac', 'po', 'delivery', 'ris'];
    const resolvedTab = allowed.includes(tab) ? tab : 'pr';
    activeModalDocTab = resolvedTab;
    document.querySelectorAll('#reqModalDocTabs .req-doc-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.docTab === resolvedTab);
    });
    reqModalTrackerPane?.classList.add('hidden');
    fmModalFormContainer?.classList.toggle('hidden', resolvedTab !== 'pr');
    reqModalBacContainer?.classList.toggle('hidden', resolvedTab !== 'bac');
    reqModalPoSummaryContainer?.classList.toggle('hidden', resolvedTab !== 'po');
    reqModalDeliveryContainer?.classList.toggle('hidden', resolvedTab !== 'delivery');
    reqModalRisContainer?.classList.toggle('hidden', resolvedTab !== 'ris');
    syncActiveModalExportIcons(resolvedTab);
  }

  document.querySelectorAll('#reqModalDocTabs .req-doc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('hidden')) return;
      setModalDocTab(btn.dataset.docTab || 'pr');
    });
  });

  function openFmModal(reqId, openMode = 'auto') {
    let req = Store.getRequisitionById(reqId);
    if (!req && activeModalControlNo) {
      req = Store.getRequisitions().find((r) => r.rf_control_no === activeModalControlNo) || null;
    }
    if (!req || !isMyRequisition(req)) return;

    const isSwitchingReq = activeModalReqId !== req.id;
    activeModalReqId = req.id;
    activeModalControlNo = req.rf_control_no;
    activeModalExportContext = { req, abstractObj: null, poObj: null };
    if (fmModalTitle) {
      fmModalTitle.textContent = '';
    }

    const bucket = classifyStatus(req);
    const hasRis = isRequestInStockRis(req);
    const postStageActive = (bucket === 'in-bac' || bucket === 'completed') && !hasRis;
    const postInfo = postStageActive ? getPostPrStageInfo(req) : null;
    const hasBac = Boolean(postInfo);
    const hasPo = Boolean(postInfo);
    const hasDelivery = Boolean(postInfo && postInfo.stageNum >= 4);
    const hasExtraTabs = hasRis || hasBac || hasPo || hasDelivery;

    reqDocTabPrBtn?.classList.toggle('hidden', !hasExtraTabs);
    reqDocTabBacBtn?.classList.toggle('hidden', !hasBac);
    reqDocTabPoBtn?.classList.toggle('hidden', !hasPo);
    reqDocTabDeliveryBtn?.classList.toggle('hidden', !hasDelivery);
    reqDocTabRisBtn?.classList.toggle('hidden', !hasRis);
    reqModalEditLockBadge?.classList.add('hidden');

    renderForm(fmModalFormContainer, req);
    if (reqModalBacContainer && hasBac && postInfo) {
      const bacRendered = renderReadOnlyBacStageHtml(req, postInfo);
      activeModalExportContext.abstractObj = bacRendered.abstractObj || null;
      reqModalBacContainer.innerHTML = bacRendered.html;
      bindForm4dTimeline(reqModalBacContainer, bacRendered.stages);
      Store.bindPrintGuardBar?.(reqModalBacContainer, activeModalExportContext.abstractObj ? {
        onExportDocx: (exporter) => exporter.exportBacAbstractWord(activeModalExportContext.abstractObj),
        onExportXlsx: (exporter) => exporter.exportBacAbstractExcel(activeModalExportContext.abstractObj),
      } : null);
    }
    if (reqModalPoSummaryContainer && hasPo && postInfo) {
      const poRendered = renderReadOnlyPoSummaryHtml(req, postInfo);
      activeModalExportContext.poObj = poRendered.poObj || null;
      reqModalPoSummaryContainer.innerHTML = poRendered.html;
      bindForm4dTimeline(reqModalPoSummaryContainer, poRendered.stages);
      Store.bindPrintGuardBar?.(reqModalPoSummaryContainer, activeModalExportContext.poObj ? {
        onExportDocx: (exporter) => exporter.exportPurchaseOrderWord(activeModalExportContext.poObj),
        onExportXlsx: (exporter) => exporter.exportPurchaseOrderExcel(activeModalExportContext.poObj),
      } : null);
    }
    if (reqModalDeliveryContainer && hasDelivery && postInfo) {
      reqModalDeliveryContainer.innerHTML = renderDeliveryStageHtml(req, postInfo);
    }
    if (reqModalRisContainer && hasRis) {
      reqModalRisContainer.innerHTML = renderReadOnlyRisHtml(req);
    }

    if (fmModalRemarksBox) {
      fmModalRemarksBox.classList.add('hidden');
      fmModalRemarksBox.innerHTML = '';
    }

    let nextTab = 'pr';
    if (openMode === 'pr') {
      nextTab = 'pr';
    } else if (openMode === 'active' && postInfo) {
      nextTab = postInfo.defaultTab;
    } else if (openMode === 'auto' && postInfo && bucket === 'in-bac') {
      nextTab = postInfo.defaultTab;
    } else if (openMode === 'auto' && hasRis) {
      nextTab = 'ris';
    } else if (!isSwitchingReq) {
      nextTab = activeModalDocTab || 'pr';
    }
    fmFormModal?.classList.remove('hidden');
    setModalDocTab(nextTab);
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
      openFmModal(Number(btn.dataset.openFmId), btn.dataset.openMode || 'auto');
      return;
    }

    if (!e.target.closest('button, a, input, select, textarea')) {
      const row = e.target.closest('tr[data-open-fm-row-id]');
      if (row) openFmModal(Number(row.dataset.openFmRowId), row.dataset.openMode || 'auto');
    }
  });

  requisitionsBody?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target?.closest?.('tr[data-open-fm-row-id]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    openFmModal(Number(row.dataset.openFmRowId), row.dataset.openMode || 'auto');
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
    const ctrl = activeModalControlNo || 'RF';
    if (typeof Store?.triggerSmartPrint === 'function') {
      Store.triggerSmartPrint({
        modalMode: true,
        targetSelector: '#fmModalFormContainer .fm-pur-05-sheet',
        fileName: `Requisition-${ctrl}`,
      });
      return;
    }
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
    const source_of_fund = (reqSourceOfFundSelect?.value || '').trim() || 'General Fund (OPEX)';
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
    const prevSubmitDisabled = Boolean(submitReqBtn?.disabled);
    if (submitReqBtn) {
      submitReqBtn.disabled = true;
      submitReqBtn.classList.add('is-loading');
    }

    try {
      const signatureDataUrl = window.LeyecoUserPopover?.obtainActionSignature
        ? await window.LeyecoUserPopover.obtainActionSignature({
            actionLabel: 'submit Requisition Form',
            roleKey: 'Requestor',
          })
        : Store.getCurrentUserSignatureState?.('Requestor')?.specimenSignature || '';

      if (!signatureDataUrl) {
        return;
      }

      if (editingReqId && (Store.resubmitRequisitionAsync || Store.resubmitRequisition)) {
        const resubmitFn = Store.resubmitRequisitionAsync || Store.resubmitRequisition;
        const updated = await resubmitFn({
          reqId: editingReqId,
          requestorName,
          requestorRole,
          department,
          source_of_fund,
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
      if (submitReqBtn) {
        submitReqBtn.disabled = prevSubmitDisabled;
        submitReqBtn.classList.remove('is-loading');
      }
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
