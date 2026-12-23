(function (global) {
  'use strict';

  function isAdminPath() {
    const path = String(global.location?.pathname || '')
      .replaceAll('\\', '/')
      .toLowerCase();
    return path.includes('/admin/');
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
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
    const Store = global.LeyecoRequisitionStore;
    const s = String(req.status || '').toLowerCase();
    const po = Store?.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const poSigned = Boolean(
      po?.poSignatories?.prepared_by?.signature_data_url || po?.preparedBySignature
    );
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

  const STAGE_ICONS = {
    'Department Head':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><polyline points="17 11 19 13 23 9"></polyline></svg>',
    'Warehouse Section Head':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>',
    'Budget Officer':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line><line x1="6" y1="15" x2="10" y2="15"></line></svg>',
    Auditor:
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><polyline points="9 12 11 14 15 10"></polyline></svg>',
    'General Manager':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"></circle><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"></polyline></svg>',
    'BAC Canvassing':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line><path d="M16 10a4 4 0 0 1-8 0"></path></svg>',
    'PO Delivery':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
    Receiving:
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
  };

  let inlineHostEl = null;
  let activeTrackRef = null;
  let focusedStepIdx = null;
  let activeStageCount = 8;
  let activeListGetter = null;
  let activeOptions = {};

  function buttonHtml() {
    return '';
  }

  function bindHostEvents(hostEl) {
    if (!hostEl || hostEl.dataset.trackerBound) return;
    hostEl.dataset.trackerBound = '1';

    hostEl.addEventListener('click', (e) => {
      const switchBtn = e.target.closest('[data-tracker-select-id]');
      if (switchBtn) {
        const nextId = switchBtn.getAttribute('data-tracker-select-id');
        if (nextId) {
          activeTrackRef = Number(nextId) || nextId;
          focusedStepIdx = null;
          renderInlineState();
        }
        return;
      }

      const stepBtn = e.target.closest('[data-tracker-step-idx]');
      if (stepBtn && activeTrackRef !== null) {
        focusedStepIdx = Number(stepBtn.getAttribute('data-tracker-step-idx'));
        renderInlineState();
        return;
      }

      const navBtn = e.target.closest('[data-tracker-step-nav]');
      if (navBtn && activeTrackRef !== null) {
        const delta = Number(navBtn.getAttribute('data-tracker-step-nav'));
        const maxIdx = Math.max(0, activeStageCount - 1);
        const next = Math.max(0, Math.min(maxIdx, (focusedStepIdx ?? 0) + delta));
        focusedStepIdx = next;
        renderInlineState();
        return;
      }

      const inspectBtn = e.target.closest('[data-tracker-inspect-id]');
      if (inspectBtn) {
        const id = Number(inspectBtn.getAttribute('data-tracker-inspect-id'));
        const cb = activeOptions?.onInspect;
        if (typeof cb === 'function' && id) cb(id);
        return;
      }

      const createBtn = e.target.closest('[data-tracker-create-new="true"]');
      if (createBtn) {
        const cb = activeOptions?.onCreateNew;
        if (typeof cb === 'function') cb();
      }
    });

    // Subtle spatial 3D tilt on desktop mouse move over the 3D stage deck
    hostEl.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const deck = hostEl.querySelector('.tracker-3d-stage-wrap');
      if (!deck) return;
      const rect = deck.getBoundingClientRect();
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        deck.style.setProperty('--tilt-x', '0deg');
        deck.style.setProperty('--tilt-y', '0deg');
        return;
      }
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      deck.style.setProperty('--tilt-y', `${(nx * 4.5).toFixed(2)}deg`);
      deck.style.setProperty('--tilt-x', `${(-ny * 4).toFixed(2)}deg`);
    });

    hostEl.addEventListener('pointerleave', () => {
      const deck = hostEl.querySelector('.tracker-3d-stage-wrap');
      if (deck) {
        deck.style.setProperty('--tilt-x', '0deg');
        deck.style.setProperty('--tilt-y', '0deg');
      }
    });
  }

  function findReturnRemark(req, stageKey) {
    const history = Array.isArray(req?.approval_history) ? req.approval_history : [];
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (!h) continue;
      const roleNorm = String(h.role || '').trim().toLowerCase();
      const isMatch =
        roleNorm === stageKey.toLowerCase() ||
        (stageKey === 'Warehouse Section Head' && roleNorm === 'warehouse head') ||
        (stageKey === 'Auditor' && roleNorm === 'internal auditor');
      if (
        isMatch &&
        (String(h.action || '').toLowerCase().includes('disapproved') ||
          String(h.action || '').toLowerCase().includes('return'))
      ) {
        return h.remarks || '';
      }
    }
    return '';
  }

  function resolveOwnList() {
    if (typeof activeListGetter === 'function') {
      const res = activeListGetter();
      return Array.isArray(res) ? res : [];
    }
    if (Array.isArray(activeListGetter)) {
      return activeListGetter;
    }
    return null;
  }

  function resolveRequisition(reqIdOrNo, scopedList) {
    const Store = global.LeyecoRequisitionStore;
    if (!Store) return null;
    if (reqIdOrNo && typeof reqIdOrNo === 'object') return reqIdOrNo;
    const pool = Array.isArray(scopedList) && scopedList.length ? scopedList : Store.getRequisitions();
    return (
      pool.find((r) => Number(r.id) === Number(reqIdOrNo)) ||
      pool.find((r) => String(r.rf_control_no).toUpperCase() === String(reqIdOrNo || '').toUpperCase()) ||
      null
    );
  }

  function pickDefaultReq(list) {
    if (!Array.isArray(list) || !list.length) return null;
    const sorted = [...list].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    const livePriority = sorted.find(
      (r) =>
        r.status === 'Pending Approval' ||
        r.status === 'Returned' ||
        r.status === 'Disapproved'
    );
    return livePriority || sorted[0];
  }

  function computeStageModels(req, mergedPo, mergedBac) {
    const sigs = req.signatories || {};
    const statusText = String(req.status || 'Pending Approval');
    const statusLower = statusText.toLowerCase();
    const isRisBranch = isRequestInStockRis(req);
    const poReleased = isPoReleasedForRequestor(req);
    const isCompleted = classifyStatus(req.status) === 'completed';
    const isReturned = classifyStatus(req.status) === 'returned';
    const isCancelled = statusLower === 'cancelled';
    const gmDone = Boolean(
      sigs.approved_by?.signature_data_url || statusLower === 'approved' || isCompleted
    );

    if (isRisBranch) {
      const deptSlot = sigs.recommending_approval || {};
      const deptSigned = Boolean(deptSlot.signature_data_url);
      const deptReturned = deptSlot.status === 'disapproved' || (isReturned && !deptSigned);
      const whSlot = sigs.inventory_checked || {};
      return [
        {
          idx: 0,
          key: 'Department Head',
          icon: STAGE_ICONS['Department Head'],
          shortLabel: '1. Dept Head',
          fullLabel: '1. Dept Head Review',
          state: deptSigned ? 'done' : deptReturned ? 'returned' : 'current',
          badge: deptSigned ? 'Completed' : deptReturned ? 'Returned' : 'In Progress',
          pinText: !deptSigned && !deptReturned ? 'LIVE' : deptReturned ? 'ACTION' : '',
          signer: deptSlot.name || 'Department Head',
          timestamp: deptSlot.signed_at || '',
          sub: deptSlot.signed_at
            ? `Approved by ${deptSlot.name || 'Dept Head'} · ${deptSlot.signed_at}`
            : 'Awaiting Department Head review',
          remark: deptReturned ? findReturnRemark(req, 'Department Head') : '',
          signatureUrl: deptSlot.signature_data_url || '',
        },
        {
          idx: 1,
          key: 'Warehouse Section Head',
          icon: STAGE_ICONS['Warehouse Section Head'],
          shortLabel: '2. Warehouse (RIS)',
          fullLabel: '2. Warehouse Stock Check — Branch A (In Stock)',
          state: 'done',
          badge: 'RIS Issued',
          pinText: '',
          signer: whSlot.name || 'Warehouse Head',
          timestamp: whSlot.signed_at || '',
          sub: `In Stock · RIS Issued${req.ris_no ? ` (${req.ris_no})` : ''} → Completed (Issued from Stock)`,
          remark: '',
          signatureUrl: whSlot.signature_data_url || '',
        },
      ];
    }

    const bacCanvassStatus = poReleased
      ? 'Awarded & PO Released'
      : statusLower.includes('aoc approved') || statusLower.includes('for po')
        ? 'AOC Approved / For PO'
        : statusLower.includes('open for canvassing')
          ? 'Open for Canvassing'
          : gmDone || statusLower.includes('for bac')
            ? 'For BAC Canvassing'
            : 'Waiting for GM Approval';

    const buildApprovalStage = (idx, key, slotKey, shortLabel, fullLabel, prevSigned, pendingSub, isFirst = false) => {
      const slot = sigs[slotKey] || {};
      const signed = Boolean(slot.signature_data_url);
      const returned = slot.status === 'disapproved';
      const isCurrent = !signed && !returned && !isCancelled && (isFirst ? true : Boolean(prevSigned));
      const state = signed ? 'done' : returned ? 'returned' : isCurrent ? 'current' : 'pending';
      const badge = signed
        ? 'Completed'
        : returned
          ? 'Returned'
          : isCurrent
            ? 'In Progress'
            : isCancelled
              ? 'Cancelled'
              : 'Upcoming';

      const subText = slot.signed_at
        ? `${slot.name || fullLabel} · ${slot.signed_at}`
        : pendingSub;

      return {
        idx,
        key,
        icon: STAGE_ICONS[key] || '',
        shortLabel,
        fullLabel,
        state,
        badge,
        pinText: isCurrent ? 'LIVE' : returned ? 'ACTION' : '',
        signer: slot.name || (isCurrent ? `Awaiting ${shortLabel}` : pendingSub),
        timestamp: signed || returned ? slot.signed_at || '' : '',
        sub: subText,
        remark: returned ? findReturnRemark(req, key) : '',
        signatureUrl: slot.signature_data_url || '',
      };
    };

    const stage1 = buildApprovalStage(
      0,
      'Department Head',
      'recommending_approval',
      '1. Dept Head',
      '1. Dept Head Review',
      true,
      'Awaiting Department Head review',
      true
    );

    const stage2 = buildApprovalStage(
      1,
      'Warehouse Section Head',
      'inventory_checked',
      '2. Warehouse',
      '2. Warehouse Stock Check (Branch B: Out of Stock)',
      sigs.recommending_approval?.signature_data_url,
      'Checks stockroom availability (In Stock → RIS, Out of Stock → Steps 3–8)'
    );

    const stage3 = buildApprovalStage(
      2,
      'Budget Officer',
      'budget_approved',
      '3. Budget (FSD)',
      '3. Budget / Funds Check (FSD)',
      sigs.inventory_checked?.signature_data_url,
      'Funds availability certification'
    );

    const stage4 = buildApprovalStage(
      3,
      'Auditor',
      'checked_by',
      '4. Pre-Audit',
      '4. Internal Audit (Pre-Audit)',
      sigs.budget_approved?.signature_data_url,
      'Pre-audit compliance check'
    );

    const stage5 = buildApprovalStage(
      4,
      'General Manager',
      'approved_by',
      '5. GM Approval',
      '5. General Manager Approval',
      sigs.checked_by?.signature_data_url,
      'Final executive approval'
    );

    const bacState = poReleased ? 'done' : gmDone ? 'current' : 'pending';
    const stage6 = {
      idx: 5,
      key: 'BAC Canvassing',
      icon: STAGE_ICONS['BAC Canvassing'],
      shortLabel: '6. BAC Canvass',
      fullLabel: '6. BAC Canvassing',
      state: bacState,
      badge: bacCanvassStatus,
      pinText: bacState === 'current' ? 'LIVE' : '',
      signer: poReleased ? 'Awarded & PO Released' : bacCanvassStatus,
      timestamp: poReleased && mergedPo?.poNo ? mergedPo.poNo : '',
      sub: `Status: ${bacCanvassStatus} — Sealed bidding (supplier names, live quotes, and chat threads are hidden during open canvassing).`,
      remark: '',
      bacSignatories: poReleased ? Object.values(mergedBac?.signatories || {}).filter(Boolean) : null,
    };

    const poDone = isCompleted || statusLower.includes('ready for payment');
    const poCurrent = !poDone && (poReleased || statusLower.includes('conforme') || statusLower.includes('delivery'));
    const poState = poDone ? 'done' : poCurrent ? 'current' : 'pending';
    const poSigUrl = poReleased ? mergedPo?.poSignatories?.prepared_by?.signature_data_url || '' : '';
    const poSigner = poReleased ? mergedPo?.poSignatories?.prepared_by?.name || 'BAC Secretary' : 'Pending PO release';
    const poSignedAt = poReleased ? mergedPo?.poSignatories?.prepared_by?.signed_at || '' : '';
    const stage7 = {
      idx: 6,
      key: 'PO Delivery',
      icon: STAGE_ICONS['PO Delivery'],
      shortLabel: '7. PO & Delivery',
      fullLabel: '7. PO Issued & Supplier Conforme / Delivery',
      state: poState,
      badge: poDone ? 'Completed' : poCurrent ? 'In Progress' : 'Upcoming',
      pinText: poState === 'current' ? 'LIVE' : '',
      signer: poReleased ? `${poSigner}${mergedPo?.poNo ? ` · ${mergedPo.poNo}` : ''}` : 'Pending PO release',
      timestamp: poSignedAt,
      sub: poReleased
        ? 'PO released. Open View Form → Final PO Summary to view/print.'
        : 'Pending PO release after BAC award.',
      remark: '',
      signatureUrl: poSigUrl,
    };

    const recCurrent = !isCompleted && (statusLower.includes('receiving') || statusLower.includes('for delivery'));
    const recState = isCompleted ? 'done' : recCurrent ? 'current' : 'pending';
    const stage8 = {
      idx: 7,
      key: 'Receiving',
      icon: STAGE_ICONS.Receiving,
      shortLabel: '8. Receiving',
      fullLabel: '8. Warehouse Receiving → Completed / Ready for Payment',
      state: recState,
      badge: isCompleted ? 'Completed' : recCurrent ? 'In Progress' : 'Upcoming',
      pinText: recState === 'current' ? 'LIVE' : '',
      signer: isCompleted ? 'Received & Completed' : 'Warehouse Receiving',
      timestamp: '',
      sub: isCompleted
        ? 'Received & completed — Ready for Payment.'
        : 'Awaiting warehouse delivery & receiving.',
      remark: '',
      signatureUrl: '',
    };

    return [stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8];
  }

  function renderEmptyInto(hostEl) {
    const canCreate = typeof activeOptions?.onCreateNew === 'function';
    hostEl.innerHTML = `
      <div class="tracker-shell tracker-empty-shell">
        <div class="tracker-top-bar">
          <div class="tracker-brand">
            <span class="tracker-brand-cube" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2.5"></circle><path d="M12 2v3"></path><path d="M12 19v3"></path><path d="M2 12h3"></path><path d="M19 12h3"></path></svg>
            </span>
            <div class="tracker-brand-copy">
              <h3>Live Request Tracker</h3>
              <span>Real-time 3D approval milestone monitor</span>
            </div>
          </div>
        </div>

        <div class="tracker-3d-empty-card">
          <div class="tracker-3d-empty-orb" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
          </div>
          <h4>No requisitions to track yet</h4>
          <p>Create your first requisition form and watch every stage update live in 3D from Dept Head Review to Warehouse Receiving.</p>
          ${
            canCreate
              ? `<button type="button" class="tracker-3d-cta-btn" data-tracker-create-new="true">Create Requisition</button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderTrackerInto(hostEl, req, scopedList) {
    const Store = global.LeyecoRequisitionStore;
    if (!req || !Store || !hostEl) {
      if (hostEl) renderEmptyInto(hostEl);
      return;
    }

    activeTrackRef = req.id;
    const poReleased = isPoReleasedForRequestor(req);
    const mergedPo = Store.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const mergedBac = Store.buildMergedBacAbstract ? Store.buildMergedBacAbstract(req) : null;
    const totalAmt =
      poReleased && mergedPo?.grandTotal > 0 ? mergedPo.grandTotal : Store.computeRequisitionTotal(req);
    const statusText = String(req.status || 'Pending Approval');
    const bucket = classifyStatus(statusText);
    const shortStatus =
      statusText === 'Pending Approval'
        ? 'In Transit'
        : statusText === 'Disapproved'
          ? 'Returned'
          : statusText;
    const statusTone =
      bucket === 'completed'
        ? 'approved'
        : bucket === 'returned'
          ? 'returned'
          : 'pending';

    const stages = computeStageModels(req, mergedPo, mergedBac);
    activeStageCount = stages.length;
    const doneCount = stages.filter((s) => s.state === 'done').length;
    const progressPct = Math.round((doneCount / stages.length) * 100);
    const activeIdx = stages.findIndex((s) => s.state === 'current' || s.state === 'returned');
    const lastDoneIdx = stages.reduce((acc, s, i) => (s.state === 'done' ? i : acc), 0);
    const defaultIdx = activeIdx >= 0 ? activeIdx : lastDoneIdx;
    const spotIdx =
      Number.isInteger(focusedStepIdx) && focusedStepIdx >= 0 && focusedStepIdx < stages.length
        ? focusedStepIdx
        : defaultIdx;
    focusedStepIdx = spotIdx;
    const spot = stages[spotIdx];

    const railIdx = activeIdx >= 0 ? activeIdx : lastDoneIdx;
    const railDenom = Math.max(1, stages.length - 1);
    const railPercent = Math.round((railIdx / railDenom) * 100);
    const railEdgePct = (50 / stages.length).toFixed(2);
    const isReturnedRail = stages.some((s) => s.state === 'returned');
    const isLiveTransit = statusTone === 'pending' && activeIdx >= 0;

    let switcherHtml = '';
    if (Array.isArray(scopedList) && scopedList.length > 1) {
      const sorted = [...scopedList].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
      switcherHtml = `
        <div class="tracker-switcher-strip" role="tablist" aria-label="Your Requisitions">
          ${sorted
            .map((item) => {
              const isSelected = Number(item.id) === Number(req.id);
              const itemBucket = classifyStatus(item.status);
              const itemTone =
                itemBucket === 'completed'
                  ? 'approved'
                  : itemBucket === 'returned'
                    ? 'returned'
                    : 'pending';
              const stageShort =
                itemBucket === 'completed'
                  ? 'Completed'
                  : itemBucket === 'returned'
                    ? 'Returned'
                    : item.current_stage || 'Pending';
              return `
                <button
                  type="button"
                  role="tab"
                  aria-selected="${isSelected ? 'true' : 'false'}"
                  class="tracker-switch-card${isSelected ? ' active' : ''} ${itemTone}"
                  data-tracker-select-id="${escapeHtml(item.id)}"
                >
                  <span class="tracker-switch-dot ${itemTone}" aria-hidden="true"></span>
                  <span class="tracker-switch-text">
                    <strong>${escapeHtml(item.rf_control_no)}</strong>
                    <small>${escapeHtml(stageShort)}</small>
                  </span>
                </button>`;
            })
            .join('')}
        </div>
      `;
    }

    const nodesHtml = stages
      .map((s) => {
        const isSelected = s.idx === spotIdx;
        const orbIcon =
          s.state === 'returned'
            ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'
            : s.icon;
        const pinHtml = s.pinText
          ? `<span class="tracker-3d-pin">${escapeHtml(s.pinText)}</span>`
          : '';
        const pulseRing =
          s.state === 'current'
            ? '<span class="tracker-3d-sonar" aria-hidden="true"></span>'
            : '';

        return `
          <button
            type="button"
            class="tracker-3d-node ${s.state}${isSelected ? ' selected' : ''}"
            data-tracker-step-idx="${s.idx}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
            title="${escapeHtml(s.fullLabel)} — ${escapeHtml(s.badge)}"
          >
            ${pinHtml}
            <span class="tracker-3d-orb-wrap">
              ${pulseRing}
              <span class="tracker-3d-orb">${orbIcon}</span>
              <span class="tracker-3d-orb-shadow" aria-hidden="true"></span>
            </span>
            <span class="tracker-3d-node-copy">
              <span class="tracker-3d-label">${escapeHtml(s.shortLabel)}</span>
              <span class="tracker-3d-mobile-sub">${escapeHtml(s.signer)}</span>
            </span>
            <span class="tracker-3d-mobile-state">${escapeHtml(s.badge)}</span>
          </button>`;
      })
      .join('');

    const canInspect = typeof activeOptions?.onInspect === 'function';
    const metaParts = [formatDisplayDept(req.department || ''), req.date || '', formatPeso(totalAmt)]
      .filter(Boolean)
      .map((part) => escapeHtml(part))
      .join(' &middot; ');

    hostEl.innerHTML = `
      <div class="tracker-shell">
        <div class="tracker-top-bar">
          <div class="tracker-brand">
            <span class="tracker-brand-cube ${statusTone}" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2.5"></circle><path d="M12 2v3"></path><path d="M12 19v3"></path><path d="M4.93 4.93l2.12 2.12"></path><path d="M16.95 16.95l2.12 2.12"></path><path d="M2 12h3"></path><path d="M19 12h3"></path></svg>
            </span>
            <div class="tracker-brand-copy">
              <h3>Live Request Tracker</h3>
              <span>${doneCount} of ${stages.length} milestones completed &middot; ${progressPct}%</span>
            </div>
          </div>

          <div class="tracker-top-actions">
            ${
              canInspect
                ? `<button type="button" class="tracker-inspect-btn" data-tracker-inspect-id="${escapeHtml(req.id)}" title="Inspect Official Requisition Form">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                    <span>View Form</span>
                  </button>`
                : ''
            }
          </div>
        </div>

        ${switcherHtml}

        <div class="tracker-hero-strip">
          <div class="tracker-hero-left">
            <div class="tracker-hero-title-row">
              <span class="tracker-rf-chip">${escapeHtml(req.rf_control_no)}</span>
              ${poReleased && mergedPo?.poNo ? `<span class="tracker-po-tag">${escapeHtml(mergedPo.poNo)}</span>` : ''}
              <span class="tracker-status-pill ${statusTone}">
                ${isLiveTransit ? '<span class="tracker-live-dot" aria-hidden="true"></span>' : ''}
                ${escapeHtml(shortStatus)}
              </span>
            </div>
            ${req.purpose ? `<p class="tracker-purpose-line">${escapeHtml(req.purpose)}</p>` : ''}
            <div class="tracker-meta-line">${metaParts}</div>
          </div>

          <div class="tracker-hero-gauge" aria-label="Progress ${progressPct}%">
            <div class="tracker-gauge-pct">${progressPct}%</div>
            <div class="tracker-gauge-bar">
              <div class="tracker-gauge-fill ${statusTone}" style="width:${Math.max(progressPct, 6)}%;"></div>
            </div>
          </div>
        </div>

        <div class="tracker-3d-stage-wrap">
          <div class="tracker-3d-stage-plane">
            <div class="tracker-3d-rail" aria-hidden="true" style="left:${railEdgePct}%;right:${railEdgePct}%;">
              <div class="tracker-3d-rail-fill${isReturnedRail ? ' returned' : ''}${isLiveTransit ? ' live' : ''}" style="width:${railPercent}%;">
                <span class="tracker-3d-rail-beam"></span>
              </div>
            </div>
            <div class="tracker-3d-steps" style="grid-template-columns:repeat(${stages.length}, minmax(0, 1fr));">
              ${nodesHtml}
            </div>
          </div>
        </div>

        <div class="tracker-3d-spotlight ${spot.state}">
          <div class="tracker-spot-main">
            <div class="tracker-spot-icon ${spot.state}" aria-hidden="true">
              ${spot.icon}
            </div>
            <div class="tracker-spot-copy">
              <div class="tracker-spot-title-row">
                <span class="tracker-spot-step-num">Step ${spot.idx + 1} of ${stages.length}</span>
                <span class="tracker-spot-badge">${escapeHtml(spot.badge)}</span>
              </div>
              <div class="tracker-spot-title">${escapeHtml(spot.fullLabel)}</div>
              <div class="tracker-spot-sub">${escapeHtml(spot.sub)}</div>
            </div>
          </div>

          <div class="tracker-spot-nav">
            <button type="button" class="tracker-step-nav-btn" data-tracker-step-nav="-1" ${spot.idx === 0 ? 'disabled' : ''} aria-label="Previous stage" title="Previous stage">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <button type="button" class="tracker-step-nav-btn" data-tracker-step-nav="1" ${spot.idx === stages.length - 1 ? 'disabled' : ''} aria-label="Next stage" title="Next stage">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
          </div>

          ${
            spot.remark
              ? `<div class="tracker-spot-remark"><strong>Return Remark:</strong> ${escapeHtml(spot.remark)}</div>`
              : ''
          }
          ${
            Array.isArray(spot.bacSignatories) && spot.bacSignatories.length
              ? `<div class="tracker-bac-sig-grid">
                  ${spot.bacSignatories
                    .map(
                      (s) => `
                    <div class="tracker-bac-sig-card ${s.signature_data_url ? 'is-signed' : 'is-pending'}">
                      <div class="tracker-bac-sig-head">
                        <span class="tracker-bac-sig-role">${escapeHtml(s.roleLabel || 'BAC')}</span>
                        <span class="tracker-bac-sig-state">${s.signature_data_url ? 'Signed ✓' : 'Pending'}</span>
                      </div>
                      <div class="tracker-bac-sig-img-wrap">
                        ${
                          s.signature_data_url
                            ? `<img src="${s.signature_data_url}" alt="Signature of ${escapeHtml(s.name || s.roleLabel || 'BAC')}" />`
                            : `<span class="tracker-bac-sig-empty">No signature yet</span>`
                        }
                      </div>
                      <div class="tracker-bac-sig-name">${escapeHtml(s.name || s.roleLabel || 'BAC Signatory')}</div>
                      ${s.signed_at ? `<div class="tracker-bac-sig-time">${escapeHtml(s.signed_at)}</div>` : ''}
                    </div>`
                    )
                    .join('')}
                </div>`
              : spot.signatureUrl
                ? `<div class="tracker-spot-sig-preview">
                    <img src="${spot.signatureUrl}" alt="Signature for ${escapeHtml(spot.fullLabel)}" />
                    <span>${escapeHtml(spot.signer || spot.fullLabel)}${spot.timestamp ? ` · ${escapeHtml(spot.timestamp)}` : ''}</span>
                  </div>`
                : ''
          }
        </div>
        ${(() => {
          if (!poReleased) return '';
          const poSig = mergedPo?.poSignatories?.prepared_by;
          const bacEntries = Object.values(mergedBac?.signatories || {}).filter((s) => Boolean(s?.signature_data_url));
          if (!poSig?.signature_data_url && !bacEntries.length) return '';
          const pills = [];
          if (poSig?.signature_data_url) {
            pills.push({
              name: poSig.name || 'BAC Secretary',
              role: 'PO Canvasing',
              sig: poSig.signature_data_url,
              time: poSig.signed_at || '',
            });
          }
          bacEntries.forEach((s) => {
            pills.push({
              name: s.name || s.roleLabel || 'BAC',
              role: s.roleLabel || 'BAC Abstract',
              sig: s.signature_data_url,
              time: s.signed_at || '',
            });
          });
          return `<div class="tracker-bac-strip">
            <div class="tracker-bac-strip-title">BAC Signatures (${pills.length})</div>
            <div class="tracker-bac-strip-list">
              ${pills
                .map(
                  (p) => `<div class="tracker-bac-pill">
                    <img src="${p.sig}" alt="${escapeHtml(p.name)}" />
                    <div>
                      <strong>${escapeHtml(p.name)}</strong>
                      <small>${escapeHtml(p.role)}${p.time ? ` · ${escapeHtml(p.time)}` : ''}</small>
                    </div>
                  </div>`
                )
                .join('')}
            </div>
          </div>`;
        })()}
      </div>
    `;
  }

  function renderInlineState() {
    if (isAdminPath() || !inlineHostEl) return;
    const Store = global.LeyecoRequisitionStore;
    if (!Store) return;

    const scopedList = resolveOwnList();
    if (Array.isArray(scopedList)) {
      if (!scopedList.length) {
        activeTrackRef = null;
        renderEmptyInto(inlineHostEl);
        return;
      }
      const existing = activeTrackRef ? resolveRequisition(activeTrackRef, scopedList) : null;
      const chosen = existing || pickDefaultReq(scopedList);
      activeTrackRef = chosen ? chosen.id : null;
      renderTrackerInto(inlineHostEl, chosen, scopedList);
      return;
    }

    const req = resolveRequisition(activeTrackRef, null);
    if (!req) {
      renderEmptyInto(inlineHostEl);
      return;
    }
    renderTrackerInto(inlineHostEl, req, null);
  }

  function mountInline(hostEl, listOrGetter, options = {}) {
    if (isAdminPath() || !hostEl) return;
    inlineHostEl = hostEl;
    bindHostEvents(hostEl);
    activeListGetter = listOrGetter;
    activeOptions = options || {};
    if (options?.initialId !== undefined) {
      activeTrackRef = options.initialId;
      focusedStepIdx = null;
    }
    renderInlineState();
  }

  function refreshInline() {
    if (isAdminPath() || !inlineHostEl) return;
    const parentSection = inlineHostEl.closest('#viewLiveTracker');
    if (parentSection && parentSection.classList.contains('hidden')) return;
    renderInlineState();
  }

  if (!isAdminPath() && global.LeyecoRequisitionStore?.subscribeToStorage) {
    global.LeyecoRequisitionStore.subscribeToStorage(() => {
      refreshInline();
    });
  }

  global.LeyecoReqTracker = {
    mountInline,
    refreshInline,
    buttonHtml,
  };
})(window);
