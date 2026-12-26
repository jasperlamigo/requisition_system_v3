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

  function classifyStatus(reqOrStatus) {
    const isObj = reqOrStatus && typeof reqOrStatus === 'object';
    if (isObj && global.LeyecoRequisitionStore?.isReturnedOrDisapprovedReq?.(reqOrStatus)) {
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
      (s.includes('ris') && !s.includes('partial'))
    ) {
      return 'completed';
    }
    if (
      s.includes('for bac') ||
      s.includes('open for canvassing') ||
      s.includes('canvassing') ||
      s.includes('aoc') ||
      s.includes('for po') ||
      s.includes('pending funds availability') ||
      s.includes('pending po') ||
      s.includes('po issued') ||
      s.includes('pending supplier conforme') ||
      s.includes('for delivery') ||
      s.includes('partially delivered') ||
      s === 'approved'
    ) {
      return 'in-bac';
    }
    return 'pending';
  }

  function isPartialStockOrder(req) {
    if (!req) return false;
    return Boolean(req.partial_ris || String(req.stock_result || '').toLowerCase() === 'partial');
  }

  function isRequestInStockRis(req) {
    if (!req) return false;
    if (isPartialStockOrder(req)) return false;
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

  function getPoRecordForReq(req) {
    if (!req) return null;
    const Store = global.LeyecoRequisitionStore;
    if (!Store?.getPurchaseOrders) return null;
    const list = Store.getPurchaseOrders();
    return Array.isArray(list)
      ? list.find((p) => String(p.reqNo) === String(req.rf_control_no)) || null
      : null;
  }

  function isPoReleasedForRequestor(req, poRec) {
    if (!req) return false;
    const Store = global.LeyecoRequisitionStore;
    const s = String(req.status || '').toLowerCase();
    const poStatus = String(poRec?.status || '').toLowerCase();
    const po = Store?.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const poSigned = Boolean(
      po?.poSignatories?.prepared_by?.signature_data_url || po?.preparedBySignature
    );
    if (
      s.includes('po issued') ||
      s.includes('pending supplier conforme') ||
      s.includes('for delivery') ||
      s.includes('partially delivered') ||
      s.includes('completed / ready for payment') ||
      s.includes('ready for payment') ||
      poStatus.includes('po issued') ||
      poStatus.includes('pending supplier conforme') ||
      poStatus.includes('for delivery') ||
      poStatus.includes('partially delivered') ||
      poStatus === 'delivered' ||
      poStatus === 'completed'
    ) {
      return true;
    }
    return (
      poSigned &&
      !s.includes('open for canvassing') &&
      !s.includes('for bac canvassing') &&
      !poStatus.includes('canvassing draft') &&
      !poStatus.includes('pending funds availability') &&
      !poStatus.includes('pending po')
    );
  }

  const STAGE_ICONS = {
    Requestor:
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>',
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
    'AOC Award':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>',
    'PO Delivery':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
    Receiving:
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
    'Requestor Return':
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle><polyline points="16 11 18 13 22 9"></polyline></svg>',
  };

  let inlineHostEl = null;
  let activeTrackRef = null;
  let focusedStepIdx = null;
  let activeStageCount = 6;
  let activeListGetter = null;
  let activeOptions = {};
  const expandedNextStageIds = new Set();
  const selectedJourneyStageByReq = new Map();
  const focusedSubStepByKey = new Map();
  let activeSpotlightCtx = null;

  function buildUniformSpotlightHtml(stageNum, safeSteps, selIdx, stageIcons, roleIcons) {
    const active = safeSteps[selIdx];
    if (!active) return '';
    const activeIcon = active.iconSvg || roleIcons?.[active.iconKey] || stageIcons?.[stageNum] || '';
    const isSigned = Boolean(active.signatureUrl);
    const sigBlockHtml = isSigned
      ? `<div class="tracker-spot-sig-preview">
            <img src="${active.signatureUrl}" alt="Signature for ${escapeHtml(active.fullLabel || active.label)}" />
            <span>${escapeHtml(active.signer || active.label)}${active.timestamp ? ` · ${escapeHtml(active.timestamp)}` : ''}</span>
          </div>`
      : `<div class="tracker-spot-sig-empty">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            <span>${active.state === 'returned' ? 'Returned for revision — awaiting new signature.' : 'No signature yet — waiting for signature.'}</span>
          </div>`;

    return `
          <div class="tracker-3d-spotlight tracker-uniform-spotlight is-${escapeHtml(active.state)}">
            <div class="tracker-spot-main">
              <div class="tracker-spot-icon ${escapeHtml(active.state)}" aria-hidden="true">
                ${activeIcon}
              </div>
              <div class="tracker-spot-copy">
                <div class="tracker-spot-title-row">
                  <span class="tracker-spot-step-num">${escapeHtml(active.formTag)} &middot; ${selIdx + 1} of ${safeSteps.length}</span>
                  <span class="tracker-spot-badge">${escapeHtml(active.badge)}</span>
                </div>
                <div class="tracker-spot-title">${escapeHtml(active.fullLabel || active.label)}</div>
                <div class="tracker-spot-sub">${escapeHtml(active.detail)}</div>
              </div>
            </div>

            <div class="tracker-spot-nav">
              <button
                type="button"
                class="tracker-step-nav-btn"
                data-tracker-subnav="${stageNum}:-1:${safeSteps.length}"
                data-cur-idx="${selIdx}"
                ${selIdx === 0 ? 'disabled' : ''}
                aria-label="Previous signatory"
                title="Previous signatory"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>
              </button>
              <button
                type="button"
                class="tracker-step-nav-btn"
                data-tracker-subnav="${stageNum}:1:${safeSteps.length}"
                data-cur-idx="${selIdx}"
                ${selIdx === safeSteps.length - 1 ? 'disabled' : ''}
                aria-label="Next signatory"
                title="Next signatory"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </button>
            </div>

            ${
              active.remark
                ? `<div class="tracker-spot-remark"><strong>Return Remark:</strong> ${escapeHtml(active.remark)}</div>`
                : ''
            }
            ${sigBlockHtml}
          </div>`;
  }

  function updateUniformSpotlightInPlace(hostEl, stageNum, selIdx) {
    if (!hostEl || !activeSpotlightCtx) return false;
    if (activeSpotlightCtx.stageNum !== stageNum) return false;
    if (String(activeSpotlightCtx.reqId) !== String(activeTrackRef)) return false;
    const steps = activeSpotlightCtx.steps;
    if (!Array.isArray(steps) || selIdx < 0 || selIdx >= steps.length) return false;

    const spotEl = hostEl.querySelector('.tracker-uniform-spotlight');
    if (!spotEl) return false;

    const buttons = hostEl.querySelectorAll('button.tracker-next-step-card[data-tracker-substep]');
    buttons.forEach((btn) => {
      const target = `${stageNum}:${selIdx}`;
      const isSel = btn.getAttribute('data-tracker-substep') === target;
      btn.classList.toggle('is-selected', isSel);
      btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
    });

    const nextHtml = buildUniformSpotlightHtml(
      stageNum,
      steps,
      selIdx,
      activeSpotlightCtx.stageIcons,
      activeSpotlightCtx.roleIcons
    );
    if (!nextHtml) return false;
    spotEl.outerHTML = nextHtml;
    return true;
  }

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
        return;
      }

      const stageTabBtn = e.target.closest('[data-tracker-select-stage]');
      if (stageTabBtn && activeTrackRef !== null) {
        const num = Number(stageTabBtn.getAttribute('data-tracker-select-stage'));
        if (num >= 1 && num <= 5) {
          selectedJourneyStageByReq.set(String(activeTrackRef), num);
          renderInlineState();
        }
        return;
      }

      const subStepBtn = e.target.closest('[data-tracker-substep]');
      if (subStepBtn && activeTrackRef !== null) {
        const raw = String(subStepBtn.getAttribute('data-tracker-substep') || '');
        const [stStr, idxStr] = raw.split(':');
        const stNum = Number(stStr);
        const idxNum = Number(idxStr);
        if (Number.isFinite(stNum) && Number.isFinite(idxNum)) {
          focusedSubStepByKey.set(`${activeTrackRef}:${stNum}`, idxNum);
          if (stNum === 1) focusedStepIdx = idxNum;
          if (!updateUniformSpotlightInPlace(hostEl, stNum, idxNum)) {
            renderInlineState();
          }
        }
        return;
      }

      const subNavBtn = e.target.closest('[data-tracker-subnav]');
      if (subNavBtn && activeTrackRef !== null) {
        const raw = String(subNavBtn.getAttribute('data-tracker-subnav') || '');
        const [stStr, deltaStr, lenStr] = raw.split(':');
        const stNum = Number(stStr);
        const delta = Number(deltaStr);
        const total = Math.max(1, Number(lenStr) || 1);
        const k = `${activeTrackRef}:${stNum}`;
        const cur = Number(subNavBtn.getAttribute('data-cur-idx')) || 0;
        const next = Math.max(0, Math.min(total - 1, cur + delta));
        focusedSubStepByKey.set(k, next);
        if (stNum === 1) focusedStepIdx = next;
        if (!updateUniformSpotlightInPlace(hostEl, stNum, next)) {
          renderInlineState();
        }
        return;
      }

      const nextToggleBtn = e.target.closest('[data-tracker-toggle-next]');
      if (nextToggleBtn && activeTrackRef !== null) {
        const key = String(nextToggleBtn.getAttribute('data-tracker-toggle-next') || activeTrackRef);
        if (expandedNextStageIds.has(key)) {
          expandedNextStageIds.delete(key);
        } else {
          expandedNextStageIds.add(key);
        }
        renderInlineState();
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
        !stageKey ||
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

  function findLatestReturnEntry(req) {
    const history = Array.isArray(req?.approval_history) ? req.approval_history : [];
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (!h) continue;
      const act = String(h.action || '').toLowerCase();
      if (act.includes('disapproved') || act.includes('return')) {
        return h;
      }
    }
    return null;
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

  function buildRequestorStep0(req, options = {}) {
    const sigs = req.signatories || {};
    const reqSlot = sigs.requested_by || {};
    const requestorName = reqSlot.name || req.requestor || 'Requestor';
    const submittedAt = reqSlot.signed_at || req.createdAt || req.date || '';
    const isActionRequired = Boolean(options.actionRequired);
    const returnEntry = options.returnEntry || null;

    return {
      idx: 0,
      stepNum: 0,
      key: 'Requestor',
      icon: STAGE_ICONS.Requestor,
      shortLabel: '0. Requestor',
      fullLabel: isActionRequired
        ? '0. Requestor — Returned for Revision'
        : '0. Requestor Submitted',
      state: isActionRequired ? 'returned' : 'done',
      badge: isActionRequired ? 'Action Needed' : 'Submitted',
      pinText: isActionRequired ? 'ACTION' : '',
      signer: requestorName,
      timestamp: submittedAt,
      sub: isActionRequired
        ? `Returned${returnEntry?.role ? ` by ${returnEntry.role}` : ''} to ${requestorName}. Edit and resubmit your requisition.`
        : `Submitted by ${requestorName}${submittedAt ? ` · ${submittedAt}` : ''}`,
      remark: isActionRequired ? returnEntry?.remarks || req.return_remarks || '' : '',
      signatureUrl: reqSlot.signature_data_url || '',
    };
  }

  function computeTrackerModel(req, mergedPo, mergedBac, poRec) {
    const sigs = req.signatories || {};
    const statusText = String(req.status || 'Pending Approval');
    const statusLower = statusText.toLowerCase();
    const stageLower = String(req.current_stage || '').toLowerCase();
    const poStatusLower = String(poRec?.status || '').toLowerCase();

    const isRisBranch = isRequestInStockRis(req);
    const isPartialStock = isPartialStockOrder(req);
    const poReleased = isPoReleasedForRequestor(req, poRec);
    const isCompleted =
      classifyStatus(req) === 'completed' || poStatusLower === 'completed';
    const isReturned = classifyStatus(req) === 'returned';
    const isCancelled = statusLower === 'cancelled';

    const gmSigned = Boolean(sigs.approved_by?.signature_data_url);
    const whSigned = Boolean(sigs.inventory_checked?.signature_data_url);
    const stockResultLower = String(req.stock_result || '').toLowerCase();
    const enteredOrderPath = Boolean(
      whSigned ||
        isPartialStock ||
        stockResultLower === 'out_of_stock' ||
        statusLower.includes('funds check') ||
        statusLower.includes('pre-audit') ||
        statusLower.includes('gm approval') ||
        stageLower === 'budget officer' ||
        stageLower === 'auditor' ||
        stageLower === 'general manager'
    );
    const inBacOrPostBac = Boolean(
      gmSigned ||
        statusLower === 'approved' ||
        statusLower.includes('for bac') ||
        statusLower.includes('open for canvassing') ||
        statusLower.includes('canvassing') ||
        statusLower.includes('aoc') ||
        statusLower.includes('for po') ||
        statusLower.includes('pending funds availability') ||
        statusLower.includes('pending po') ||
        poReleased ||
        isCompleted
    );

    const buildApprovalStage = (
      idx,
      stepNum,
      key,
      slotKey,
      shortLabel,
      fullLabel,
      prevSigned,
      pendingSub,
      isFirst = false,
      doneBadgeOverride = '',
      doneSubOverride = ''
    ) => {
      const slot = sigs[slotKey] || {};
      const signed = Boolean(slot.signature_data_url);
      const returned = slot.status === 'disapproved';
      const isCurrent =
        !signed && !returned && !isCancelled && !isReturned && (isFirst ? true : Boolean(prevSigned));
      const state = signed ? 'done' : returned ? 'returned' : isCurrent ? 'current' : 'pending';
      const badge = signed
        ? doneBadgeOverride || 'Completed'
        : returned
          ? 'Returned'
          : isCurrent
            ? 'In Progress'
            : isCancelled
              ? 'Cancelled'
              : 'Upcoming';

      const subText = signed
        ? doneSubOverride || `${slot.name || fullLabel}${slot.signed_at ? ` · ${slot.signed_at}` : ''}`
        : returned
          ? `Returned by ${slot.name || fullLabel}${slot.signed_at ? ` · ${slot.signed_at}` : ''}`
          : pendingSub;

      return {
        idx,
        stepNum,
        key,
        icon: STAGE_ICONS[key] || '',
        shortLabel,
        fullLabel,
        state,
        badge,
        pinText: isCurrent ? 'LIVE' : returned ? 'RETURNED' : '',
        signer: slot.name || (isCurrent ? `Awaiting ${shortLabel}` : pendingSub),
        timestamp: signed || returned ? slot.signed_at || '' : '',
        sub: subText,
        remark: returned ? findReturnRemark(req, key) : '',
        signatureUrl: slot.signature_data_url || '',
      };
    };

    // 1) PHASE: IN-STOCK RIS RETURN TO REQUESTOR (0 -> 1 -> 2 -> 3 Requestor Issued)
    if (isRisBranch && !isReturned) {
      const deptSlot = sigs.recommending_approval || {};
      const whSlot = sigs.inventory_checked || {};
      const risTag = req.ris_no || req.risNo || '';
      const whDate = whSlot.signed_at || req.updatedAt || req.date || '';

      const stages = [
        buildRequestorStep0(req),
        {
          idx: 1,
          stepNum: 1,
          key: 'Department Head',
          icon: STAGE_ICONS['Department Head'],
          shortLabel: '1. Dept Head',
          fullLabel: '1. Department Head Approval',
          state: 'done',
          badge: 'Approved',
          pinText: '',
          signer: deptSlot.name || 'Department Head',
          timestamp: deptSlot.signed_at || '',
          sub: deptSlot.signed_at
            ? `Approved by ${deptSlot.name || 'Dept Head'} · ${deptSlot.signed_at}`
            : `Approved by ${deptSlot.name || 'Department Head'}`,
          remark: '',
          signatureUrl: deptSlot.signature_data_url || '',
        },
        {
          idx: 2,
          stepNum: 2,
          key: 'Warehouse Section Head',
          icon: STAGE_ICONS['Warehouse Section Head'],
          shortLabel: '2. Warehouse (RIS)',
          fullLabel: '2. Warehouse Stock Check — 100% In Stock',
          state: 'done',
          badge: risTag ? `RIS ${risTag}` : 'RIS Issued',
          pinText: '',
          signer: whSlot.name || 'Warehouse Head',
          timestamp: whDate,
          sub: `All items available in stockroom${risTag ? ` · Requisition & Issue Slip (${risTag}) generated` : ''}. No purchase order required.`,
          remark: '',
          signatureUrl: whSlot.signature_data_url || '',
        },
        {
          idx: 3,
          stepNum: 3,
          key: 'Requestor Return',
          icon: STAGE_ICONS['Requestor Return'],
          shortLabel: '3. Requestor (Issued)',
          fullLabel: '3. Returned to Requestor — Issued from Stock',
          state: 'done',
          badge: 'Returned to Requestor',
          pinText: 'ISSUED',
          signer: req.requestor || 'Requestor',
          timestamp: whDate,
          sub: `Stock items released back to ${req.requestor || 'Requestor'}${risTag ? ` under ${risTag}` : ''}. Requisition completed.`,
          remark: '',
          signatureUrl: '',
        },
      ];

      return {
        phaseKey: 'ris-return',
        phaseEyebrow: 'Stock Available · Direct Release',
        phaseTitle: 'Returned to Requestor (Issued from Stock)',
        phaseSummary: `Warehouse confirmed 100% stock availability${risTag ? ` (${risTag})` : ''}. Items are issued directly to the requestor without PO or BAC canvassing.`,
        phaseTag: risTag ? `RIS · ${risTag}` : 'In Stock · RIS',
        stages,
      };
    }

    // 2) PHASE: RETURNED / DISAPPROVED BACK TO REQUESTOR FOR REVISION
    if (isReturned) {
      const latestReturn = findLatestReturnEntry(req);
      const stages = [
        buildRequestorStep0(req, { actionRequired: true, returnEntry: latestReturn }),
        buildApprovalStage(
          1,
          1,
          'Department Head',
          'recommending_approval',
          '1. Dept Head',
          '1. Department Head Review',
          true,
          'Department Head review',
          true
        ),
      ];

      if (sigs.inventory_checked?.signature_data_url || sigs.inventory_checked?.status === 'disapproved') {
        stages.push(
          buildApprovalStage(
            2,
            2,
            'Warehouse Section Head',
            'inventory_checked',
            '2. Warehouse',
            '2. Warehouse Stock Check',
            sigs.recommending_approval?.signature_data_url,
            'Stockroom availability check'
          )
        );
      }
      if (sigs.budget_approved?.signature_data_url || sigs.budget_approved?.status === 'disapproved') {
        stages.push(
          buildApprovalStage(
            stages.length,
            3,
            'Budget Officer',
            'budget_approved',
            '3. Budget (FSD)',
            '3. Budget / Funds Check (FSD)',
            sigs.inventory_checked?.signature_data_url,
            'Funds availability certification'
          )
        );
      }
      if (sigs.checked_by?.signature_data_url || sigs.checked_by?.status === 'disapproved') {
        stages.push(
          buildApprovalStage(
            stages.length,
            4,
            'Auditor',
            'checked_by',
            '4. Pre-Audit',
            '4. Internal Audit (Pre-Audit)',
            sigs.budget_approved?.signature_data_url,
            'Pre-audit compliance check'
          )
        );
      }
      if (sigs.approved_by?.status === 'disapproved') {
        stages.push(
          buildApprovalStage(
            stages.length,
            5,
            'General Manager',
            'approved_by',
            '5. GM Approval',
            '5. General Manager Approval',
            sigs.checked_by?.signature_data_url,
            'Executive approval'
          )
        );
      }

      return {
        phaseKey: 'returned-revision',
        phaseEyebrow: 'Revision Required · Back to Origin',
        phaseTitle: 'Returned to Requestor for Revision',
        phaseSummary: latestReturn?.role
          ? `Returned by ${latestReturn.role}${latestReturn.remarks ? `: "${latestReturn.remarks}"` : '. Please review and resubmit.'}`
          : 'This requisition was returned to the Requestor. Update the details and resubmit for approval.',
        phaseTag: isCancelled ? 'Cancelled' : 'Returned to Requestor',
        stages,
      };
    }

    // 3) PHASE: PR APPROVALS (0. Requestor -> 1. Dept Head -> 2. Warehouse -> 3. Budget -> 4. Pre-Audit -> 5. GM Approval)
    // Once GM approves (or BAC/PO has started), the PR Form tracker stops cleanly at 6/6 DONE.
    // Subsequent BAC / AOC / PO / Delivery forms are exposed via the "Next Stage" button right below GM.
    if (enteredOrderPath || inBacOrPostBac || poReleased || isCompleted) {
      const prDone = Boolean(
        inBacOrPostBac || poReleased || isCompleted || sigs.approved_by?.signature_data_url
      );
      const risTag = req.ris_no || req.risNo || '';
      const whDoneSub = isPartialStock
        ? `Partial Stock · RIS Issued${risTag ? ` (${risTag})` : ''} for available stock; remaining balance forwarded for Purchase Order.`
        : 'Out of Stock · Confirmed items need to be ordered. Routed to Budget, Pre-Audit, and GM.';

      const buildCompletedFallback = (idx, stepNum, key, slotKey, shortLabel, fullLabel, fallbackSub) => {
        const slot = sigs[slotKey] || {};
        const signed = Boolean(slot.signature_data_url);
        if (signed || !prDone) {
          return buildApprovalStage(
            idx,
            stepNum,
            key,
            slotKey,
            shortLabel,
            fullLabel,
            true,
            fallbackSub,
            idx === 1
          );
        }
        return {
          idx,
          stepNum,
          key,
          icon: STAGE_ICONS[key] || '',
          shortLabel,
          fullLabel,
          state: 'done',
          badge: 'Completed',
          pinText: '',
          signer: slot.name || fullLabel,
          timestamp: slot.signed_at || '',
          sub: slot.name
            ? `${slot.name}${slot.signed_at ? ` · ${slot.signed_at}` : ''}`
            : 'Completed prior to BAC / PO handoff.',
          remark: '',
          signatureUrl: slot.signature_data_url || '',
        };
      };

      const stages = [
        buildRequestorStep0(req),
        buildCompletedFallback(
          1,
          1,
          'Department Head',
          'recommending_approval',
          '1. Dept Head',
          '1. Dept Head Review',
          'Awaiting Department Head review'
        ),
        prDone && !sigs.inventory_checked?.signature_data_url
          ? buildCompletedFallback(
              2,
              2,
              'Warehouse Section Head',
              'inventory_checked',
              isPartialStock ? '2. Warehouse (Partial)' : '2. Warehouse',
              isPartialStock
                ? '2. Warehouse Check — Partial Stock (Order Balance)'
                : '2. Warehouse Check — Out of Stock (For Purchase)',
              'Checks stockroom availability'
            )
          : buildApprovalStage(
              2,
              2,
              'Warehouse Section Head',
              'inventory_checked',
              isPartialStock ? '2. Warehouse (Partial)' : '2. Warehouse',
              isPartialStock
                ? '2. Warehouse Check — Partial Stock (Order Balance)'
                : '2. Warehouse Check — Out of Stock (For Purchase)',
              sigs.recommending_approval?.signature_data_url || prDone,
              'Checks stockroom availability',
              false,
              isPartialStock ? 'Partial RIS' : 'Out of Stock',
              whDoneSub
            ),
        buildCompletedFallback(
          3,
          3,
          'Budget Officer',
          'budget_approved',
          '3. Budget (FSD)',
          '3. Budget / Funds Check (FSD)',
          'Certifies funds availability for ordering'
        ),
        buildCompletedFallback(
          4,
          4,
          'Auditor',
          'checked_by',
          '4. Pre-Audit',
          '4. Internal Audit (Pre-Audit)',
          'Pre-audit compliance verification'
        ),
        prDone
          ? buildCompletedFallback(
              5,
              5,
              'General Manager',
              'approved_by',
              '5. GM Approval',
              '5. General Manager Final Approval',
              'Executive sign-off completing Requisition Form (RF)'
            )
          : buildApprovalStage(
              5,
              5,
              'General Manager',
              'approved_by',
              '5. GM Approval',
              '5. General Manager Final Approval',
              sigs.checked_by?.signature_data_url,
              'Executive sign-off completing Requisition Form (RF)'
            ),
      ];

      // Build TikTok-style post-PR journey (Stage 2 BAC Abstract [6] -> Stage 3 PO [5] -> Stage 4 Delivery/RR [Truck] -> Stage 5 Received by Requestor)
      let nextStage = null;
      if (prDone) {
        const poNo = poRec?.poNo || mergedPo?.poNo || '';
        const rrNo = String(poRec?.rrNo || poRec?.rr_no || req?.rr_no || req?.rrNo || '').trim();
        const supplierName = String(
          poRec?.supplier || poRec?.supplierName || mergedPo?.supplier || ''
        ).trim();
        const expectedDelivery = String(
          poRec?.expectedDeliveryDate || poRec?.expected_delivery_date || ''
        ).trim();

        // --- STAGE 2: BAC Abstract (6 signatories — Secretary, 3 Members, Vice-Chair, Chairperson; NO GM) ---
        const bacSigsMap = mergedBac?.signatories || {};
        const bacSlotDefs = [
          { key: 'prepared_by', tag: 'BAC · 1', label: 'BAC Secretary', caption: 'Prepared by' },
          { key: 'bac_member_1', tag: 'BAC · 2', label: 'BAC Member 1', caption: 'Certified Correct' },
          { key: 'bac_member_2', tag: 'BAC · 3', label: 'BAC Member 2', caption: 'Certified Correct' },
          { key: 'bac_member_3', tag: 'BAC · 4', label: 'BAC Member 3', caption: 'Certified Correct' },
          { key: 'bac_vice_chair', tag: 'BAC · 5', label: 'BAC Vice-Chairperson', caption: 'Certified Correct' },
          { key: 'bac_chair', tag: 'BAC · 6', label: 'BAC Chairperson', caption: 'Certified Correct' },
        ];
        let bacFoundCur = false;
        const bacRawSteps = bacSlotDefs.map((def) => {
          const slot = bacSigsMap[def.key] || {};
          const done = Boolean(slot.signature_data_url);
          let state = 'pending';
          if (done) state = 'done';
          else if (!bacFoundCur) {
            state = 'current';
            bacFoundCur = true;
          }
          return {
            formTag: def.tag,
            label: def.label,
            done,
            state,
            badge: done ? 'Signed' : state === 'current' ? 'Waiting Sign' : 'Upcoming',
            detail: done
              ? `${def.caption}: ${slot.name || def.label}${slot.signed_at ? ` · ${slot.signed_at}` : ''}.`
              : `Awaiting ${def.label} signature on BAC Abstract.`,
          };
        });
        const bacSignedEntries = bacSlotDefs
          .map((def) => {
            const slot = bacSigsMap[def.key] || {};
            if (!slot.signature_data_url) return null;
            return {
              name: slot.name || def.label,
              role: `BAC · ${def.label}`,
              sig: slot.signature_data_url,
              time: slot.signed_at || '',
            };
          })
          .filter(Boolean);
        const bacDoneCount = bacRawSteps.filter((s) => s.done).length;
        const bacAllDone = bacDoneCount === bacSlotDefs.length;
        const bacCurrentSigner = bacRawSteps.find((s) => s.state === 'current') || null;

        // --- STAGE 3: Purchase Order (5 signatories incl. Supplier Conforme) ---
        const poSigs = mergedPo?.poSignatories || {};
        const poPrep = poSigs.prepared_by || {};
        const poFunds = poSigs.funds_availability || {};
        const poAudit = poSigs.pre_audited_by || {};
        const poGm = poSigs.approved_by || {};

        const bacSecSigned = Boolean(poPrep.signature_data_url);
        const poFundsSigned = Boolean(poFunds.signature_data_url);
        const poAuditSigned = Boolean(poAudit.signature_data_url);
        const poGmSigned = Boolean(poGm.signature_data_url);

        const conformeSig = String(
          poRec?.conformeSignature ||
            poRec?.conforme_signature ||
            poSigs?.conforme?.signature_data_url ||
            poSigs?.conforme?.signatureDataUrl ||
            ''
        ).trim();
        const conformeName = String(
          poRec?.conformeName ||
            poRec?.conforme_name ||
            poSigs?.conforme?.name ||
            supplierName ||
            'Supplier'
        ).trim();
        const conformeDate = String(
          poRec?.conformeDate ||
            poRec?.conforme_date ||
            poSigs?.conforme?.signed_at ||
            poSigs?.conforme?.signedAt ||
            ''
        ).trim();
        const supplierSigned = Boolean(
          conformeSig ||
            poRec?.conforme === true ||
            poStatusLower.includes('for delivery') ||
            poStatusLower.includes('partially delivered') ||
            poStatusLower === 'delivered' ||
            poStatusLower === 'completed' ||
            poStatusLower.includes('ready for payment')
        );

        const poRawDefs = [
          {
            formTag: 'PO · 1',
            label: 'BAC Secretary',
            done: bacSecSigned,
            detailDone: `Prepared by ${poPrep.name || 'BAC Secretary'}${poPrep.signed_at ? ` · ${poPrep.signed_at}` : ''}.`,
            detailPending: 'Prepared by BAC Secretary in BAC Canvassing Portal.',
          },
          {
            formTag: 'PO · 2',
            label: 'Budget Officer',
            done: poFundsSigned,
            detailDone: `Funds certified by ${poFunds.name || 'Budget Officer'}${poFunds.signed_at ? ` · ${poFunds.signed_at}` : ''}.`,
            detailPending: 'Budget Officer certifies funds availability for the final PO amount.',
          },
          {
            formTag: 'PO · 3',
            label: 'Internal Auditor',
            done: poAuditSigned,
            detailDone: `Pre-audited by ${poAudit.name || 'Internal Auditor'}${poAudit.signed_at ? ` · ${poAudit.signed_at}` : ''}.`,
            detailPending: 'Internal Auditor pre-audits the PO against quotes and BAC Abstract.',
          },
          {
            formTag: 'PO · 4',
            label: 'General Manager',
            done: poGmSigned,
            detailDone: `Approved by ${poGm.name || 'General Manager'}${poGm.signed_at ? ` · ${poGm.signed_at}` : ''}.`,
            detailPending: 'General Manager gives final signature to release the PO.',
          },
          {
            formTag: 'PO · 5',
            label: 'Supplier (Conforme)',
            done: supplierSigned,
            detailDone: `Conforme signed by ${conformeName}${conformeDate ? ` · ${conformeDate}` : ''}.`,
            detailPending: poGmSigned
              ? 'Waiting for winning supplier to sign Conforme.'
              : 'Winning supplier signs Conforme after GM approval.',
          },
        ];
        let poFoundCur = false;
        const poSteps = poRawDefs.map((st) => {
          let state = 'pending';
          if (st.done) state = 'done';
          else if (!poFoundCur) {
            state = 'current';
            poFoundCur = true;
          }
          return {
            formTag: st.formTag,
            label: st.label,
            done: st.done,
            state,
            badge: st.done ? 'Signed' : state === 'current' ? 'Waiting Sign' : 'Upcoming',
            detail: st.done ? st.detailDone : st.detailPending,
          };
        });
        const poDoneCount = poSteps.filter((s) => s.done).length;
        const poAllDone = poDoneCount === poSteps.length;
        const poCurrentSigner = poSteps.find((s) => s.state === 'current') || null;
        const poHasActivity = poDoneCount > 0 || Boolean(poNo && !poRec?.isCanvassDraft);

        const poSignedEntries = [
          { slot: poPrep, roleLabel: 'PO · Prepared by (BAC Secretary)' },
          { slot: poFunds, roleLabel: 'PO · Funds Availability (Budget Officer)' },
          { slot: poAudit, roleLabel: 'PO · Pre-Audited by (Internal Auditor)' },
          { slot: poGm, roleLabel: 'PO · Approved by (General Manager)' },
          {
            slot: conformeSig
              ? { name: conformeName, signature_data_url: conformeSig, signed_at: conformeDate }
              : null,
            roleLabel: 'PO · Conforme (Supplier)',
          },
        ]
          .filter((x) => Boolean(x.slot?.signature_data_url))
          .map((x) => ({
            name: x.slot.name || x.roleLabel,
            role: x.roleLabel,
            sig: x.slot.signature_data_url,
            time: x.slot.signed_at || '',
          }));

        // --- STAGE 4: Delivery & Receiving (Warehouse RR) ---
        const isPartialDelivery = Boolean(
          poStatusLower.includes('partially delivered') || statusLower.includes('partially delivered')
        );
        const deliveryDone = Boolean(
          !isPartialDelivery &&
            (poStatusLower.includes('ready for payment') ||
              poStatusLower.includes('fully received') ||
              poStatusLower === 'delivered' ||
              poStatusLower === 'completed' ||
              statusLower === 'completed' ||
              (rrNo && !poStatusLower.includes('partial')))
        );
        const deliveryActive = Boolean(
          !deliveryDone &&
            (isPartialDelivery ||
              poStatusLower.includes('for delivery') ||
              statusLower.includes('for delivery') ||
              supplierSigned)
        );
        const deliveryState = deliveryDone ? 'done' : deliveryActive ? 'current' : 'pending';
        const deliveryBadge = deliveryDone
          ? rrNo
            ? `Received · ${rrNo}`
            : 'Received (RR)'
          : isPartialDelivery
            ? `Partial Delivery${rrNo ? ` · ${rrNo}` : ''}`
            : deliveryActive
              ? 'For Delivery'
              : 'Upcoming';
        const deliveryDetail = deliveryDone
          ? `Delivered and inspected at Warehouse${rrNo ? ` (${rrNo})` : ''}${supplierName ? ` by ${supplierName}` : ''}.`
          : isPartialDelivery
            ? `Partial delivery received at Warehouse${rrNo ? ` (${rrNo})` : ''}. Waiting for remaining items.`
            : deliveryActive
              ? `Order is on the way to Warehouse${supplierName ? ` from ${supplierName}` : ''}${expectedDelivery ? ` · ETA: ${expectedDelivery}` : ''}.`
              : 'Starts once Supplier signs PO Conforme and ships the items.';

        // --- STAGE 5: Received by Requestor (Final Order Completion) ---
        const reqReceivedDone = Boolean(
          statusLower === 'completed' ||
            poStatusLower === 'completed' ||
            req?.requestor_received === true ||
            req?.received_by_requestor === true ||
            req?.released_to_requestor === true ||
            req?.ris_released === true
        );
        const reqReceivedState = reqReceivedDone ? 'done' : deliveryDone ? 'current' : 'pending';
        const reqReceivedBadge = reqReceivedDone
          ? 'Order Received'
          : deliveryDone
            ? 'Ready for Release'
            : 'Upcoming';
        const reqReceivedDetail = reqReceivedDone
          ? `Items have been released back and received by ${req.requestor || 'Requestor'}. Transaction complete!`
          : deliveryDone
            ? `Items are inspected in Warehouse${rrNo ? ` (${rrNo})` : ''} and ready to be released to ${req.requestor || 'Requestor'}.`
            : 'Completes once Warehouse releases the received items to the Requestor.';

        // --- Overall stage states (Stages 2–5) ---
        const stage2Done = bacAllDone || poHasActivity || deliveryActive || deliveryDone || reqReceivedDone;
        const stage2State = stage2Done ? 'done' : 'current';
        const stage3State = poAllDone || deliveryActive || deliveryDone || reqReceivedDone
          ? 'done'
          : stage2Done || poHasActivity
            ? 'current'
            : 'pending';
        const stage4State = deliveryState;
        const stage5State = reqReceivedState;

        const completedPostStages = [stage2State, stage3State, stage4State, stage5State].filter(
          (st) => st === 'done'
        ).length;

        const stage2Badge = stage2Done
          ? `Signed (${bacDoneCount || 6}/6)`
          : `${bacDoneCount}/6 Signed`;
        const stage3Badge = poAllDone
          ? `Signed (${poDoneCount}/5)`
          : `${poDoneCount}/5 Signed`;

        let nextBadge = '';
        let summary = '';
        if (stage5State === 'done') {
          nextBadge = 'Delivered to Requestor (5/5)';
          summary = `Order complete${poNo ? ` (${poNo})` : ''}${rrNo ? ` · ${rrNo}` : ''}. Items received by ${req.requestor || 'Requestor'}.`;
        } else if (stage5State === 'current') {
          nextBadge = 'Stage 5 · Ready for Release';
          summary = `Warehouse finished receiving${rrNo ? ` (${rrNo})` : ''}. Ready to release order back to ${req.requestor || 'Requestor'}.`;
        } else if (stage4State === 'current') {
          nextBadge = isPartialDelivery ? 'Stage 4 · Partial Delivery' : 'Stage 4 · For Delivery';
          summary = isPartialDelivery
            ? `Partial items arrived at Warehouse${rrNo ? ` (${rrNo})` : ''}. Waiting for remaining delivery.`
            : `All 5 PO signatures done${poNo ? ` (${poNo})` : ''}. Order is for delivery to Warehouse Receiving${expectedDelivery ? ` · ETA ${expectedDelivery}` : ''}.`;
        } else if (stage3State === 'current') {
          nextBadge = `Stage 3 · ${poCurrentSigner?.label || 'PO'} (${poDoneCount}/5)`;
          summary = `Next to sign on PO${poNo ? ` ${poNo}` : ''}: ${poCurrentSigner?.label || 'PO Signatory'} (${poCurrentSigner?.formTag || 'PO'}). Progress: ${poDoneCount} of 5 signed.`;
        } else {
          nextBadge = `Stage 2 · ${bacCurrentSigner?.label || 'BAC Abstract'} (${bacDoneCount}/6)`;
          summary = `Next to sign on BAC Abstract: ${bacCurrentSigner?.label || 'BAC Signatory'} (${bacCurrentSigner?.formTag || 'BAC'}). Progress: ${bacDoneCount} of 6 signed (up to Chairperson).`;
        }

        const railStages = [
          { num: 2, label: 'BAC Abstract', state: stage2State },
          { num: 3, label: 'PO Signing', state: stage3State },
          { num: 4, label: 'Delivery & RR', state: stage4State },
          { num: 5, label: 'Received', state: stage5State },
        ];
        const progressPctPost = Math.round(
          ((completedPostStages +
            (stage2State === 'current' ? bacDoneCount / 6 : 0) +
            (stage3State === 'current' ? poDoneCount / 5 : 0) +
            (stage4State === 'current' ? 0.5 : 0) +
            (stage5State === 'current' ? 0.7 : 0)) /
            4) *
            100
        );

        nextStage = {
          badge: nextBadge,
          poNo,
          rrNo,
          summary,
          progressPct: Math.min(100, Math.max(4, progressPctPost)),
          railStages,
          stage2: {
            state: stage2State,
            badge: stage2Badge,
            doneCount: bacDoneCount,
            total: 6,
            steps: bacRawSteps,
            signedEntries: bacSignedEntries,
          },
          stage3: {
            state: stage3State,
            badge: stage3Badge,
            doneCount: poDoneCount,
            total: 5,
            steps: poSteps,
            signedEntries: poSignedEntries,
          },
          stage4: {
            state: deliveryState,
            badge: deliveryBadge,
            detail: deliveryDetail,
            isPartial: isPartialDelivery,
            poNo,
            rrNo,
            supplierName,
            expectedDelivery,
          },
          stage5: {
            state: reqReceivedState,
            badge: reqReceivedBadge,
            detail: reqReceivedDetail,
            requestorName: req.requestor || 'Requestor',
          },
        };
      }

      return {
        phaseKey: prDone ? 'order-completed' : 'order-approval',
        phaseEyebrow: prDone
          ? 'Requisition Form Complete · Approved by GM'
          : isPartialStock
            ? 'Partial Stock · Ordering Remaining Items'
            : 'Out of Stock · Purchase Approval',
        phaseTitle: prDone
          ? 'Requisition Form Done (Up to GM — 6/6)'
          : isPartialStock
            ? 'Partial RIS Issued — Approvals Up to GM'
            : 'For Purchase Order — Approvals Up to GM',
        phaseSummary: prDone
          ? 'All Requisition Form (RF) signatories through the General Manager have approved this requisition. Use Next Stage below to track Stages 2 to 5 (BAC Abstract, PO, Delivery, and Requestor Receipt).'
          : isPartialStock
            ? `Available items were released via RIS${risTag ? ` (${risTag})` : ''}. Remaining items require Budget, Pre-Audit, and GM approval.`
            : 'Warehouse confirmed items are not in stock. Completing internal approvals up to the General Manager.',
        phaseTag: prDone ? 'RF Done (6/6)' : isPartialStock ? 'Partial Stock → GM' : 'Order Approval (1–5)',
        stages,
        nextStage,
      };
    }

    // 6) PHASE: INITIAL VERIFICATION (0. REQUESTOR -> 1. DEPT HEAD -> 2. WAREHOUSE CHECK)
    const stages = [
      buildRequestorStep0(req),
      buildApprovalStage(
        1,
        1,
        'Department Head',
        'recommending_approval',
        '1. Dept Head',
        '1. Department Head Review',
        true,
        'Awaiting Department Head endorsement',
        true
      ),
      buildApprovalStage(
        2,
        2,
        'Warehouse Section Head',
        'inventory_checked',
        '2. Warehouse Check',
        '2. Warehouse Stock Check',
        sigs.recommending_approval?.signature_data_url,
        'If In Stock → Returns to Requestor (RIS) · If Lacking → Proceeds to Order Approvals'
      ),
    ];

    return {
      phaseKey: 'initial-review',
      phaseEyebrow: 'Initial Verification · Stock Routing',
      phaseTitle: 'Department Review & Warehouse Stock Check',
      phaseSummary:
        'Requisition is undergoing Department Head endorsement and Warehouse inventory verification to determine if stock is ready or needs purchasing.',
      phaseTag: 'Dept & Stock Check',
      stages,
    };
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
              <span>Real-time phase-aware milestone monitor</span>
            </div>
          </div>
        </div>

        <div class="tracker-3d-empty-card">
          <div class="tracker-3d-empty-orb" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
          </div>
          <h4>No requisitions to track yet</h4>
          <p>Create your first requisition form and watch every stage update live from Requestor Submission to Stock Return or BAC Procurement.</p>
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
    const poRec = getPoRecordForReq(req);
    const poReleased = isPoReleasedForRequestor(req, poRec);
    const mergedPo = Store.buildMergedCanvassPo ? Store.buildMergedCanvassPo(req) : null;
    const mergedBac = Store.buildMergedBacAbstract ? Store.buildMergedBacAbstract(req) : null;
    const totalAmt =
      poReleased && mergedPo?.grandTotal > 0 ? mergedPo.grandTotal : Store.computeRequisitionTotal(req);
    const statusText = String(req.status || 'Pending Approval');
    const bucket = classifyStatus(req);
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

    const trackerModel = computeTrackerModel(req, mergedPo, mergedBac, poRec);
    const stages = trackerModel.stages;
    const phaseKey = trackerModel.phaseKey;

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
              const itemBucket = classifyStatus(item);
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

    const spotStepNum = Number.isInteger(spot.stepNum) ? spot.stepNum : spot.idx;

    const buildMasterJourneyData = () => {
      const poNo = poRec?.poNo || mergedPo?.poNo || '';
      const rrNo = String(poRec?.rrNo || poRec?.rr_no || req?.rr_no || req?.rrNo || '').trim();
      const supplierName = String(
        poRec?.supplier || poRec?.supplierName || mergedPo?.supplier || ''
      ).trim();
      const expectedDelivery = String(
        poRec?.expectedDeliveryDate || poRec?.expected_delivery_date || ''
      ).trim();
      const statusLower = String(req.status || '').trim().toLowerCase();
      const poStatusLower = String(poRec?.status || mergedPo?.status || '').trim().toLowerCase();

      const stage1Done =
        phaseKey === 'order-completed' ||
        (phaseKey === 'order-approval' &&
          Boolean(req.signatories?.approved_by?.signature_data_url));
      const stage1Returned = phaseKey === 'returned' || statusTone === 'returned';
      const stage1State = stage1Done ? 'done' : stage1Returned ? 'returned' : 'current';

      // --- STAGE 2: BAC Abstract (6 signatories — Secretary, 3 Members, Vice-Chair, Chairperson; NO GM) ---
      const bacSigsMap = mergedBac?.signatories || {};
      const bacSlotDefs = [
        { key: 'prepared_by', tag: 'BAC · 1', label: 'BAC Secretary', caption: 'Prepared by', iconKey: 'bac_sec' },
        { key: 'bac_member_1', tag: 'BAC · 2', label: 'BAC Member 1', caption: 'Certified Correct', iconKey: 'bac_member' },
        { key: 'bac_member_2', tag: 'BAC · 3', label: 'BAC Member 2', caption: 'Certified Correct', iconKey: 'bac_member' },
        { key: 'bac_member_3', tag: 'BAC · 4', label: 'BAC Member 3', caption: 'Certified Correct', iconKey: 'bac_member' },
        { key: 'bac_vice_chair', tag: 'BAC · 5', label: 'BAC Vice-Chairperson', caption: 'Certified Correct', iconKey: 'bac_vice' },
        { key: 'bac_chair', tag: 'BAC · 6', label: 'BAC Chairperson', caption: 'Certified Correct', iconKey: 'bac_chair' },
      ];
      let bacFoundCur = false;
      const bacRawSteps = bacSlotDefs.map((def) => {
        const slot = bacSigsMap[def.key] || {};
        const sigUrl = slot.signature_data_url || '';
        const done = Boolean(sigUrl);
        let state = 'pending';
        if (done) state = 'done';
        else if (stage1Done && !bacFoundCur) {
          state = 'current';
          bacFoundCur = true;
        }
        return {
          formTag: def.tag,
          label: def.label,
          fullLabel: `${def.caption} — ${def.label}`,
          iconKey: def.iconKey,
          done,
          state,
          badge: done ? 'Signed' : state === 'current' ? 'Waiting Sign' : 'Upcoming',
          signatureUrl: sigUrl,
          signer: slot.name || def.label,
          timestamp: slot.signed_at || '',
          detail: done
            ? `${def.caption}: ${slot.name || def.label}${slot.signed_at ? ` · ${slot.signed_at}` : ''}.`
            : stage1Done
              ? `Awaiting ${def.label} signature on BAC Abstract.`
              : 'Starts after Stage 1 (Requisition Form / RF) is approved by GM.',
        };
      });
      const bacSignedEntries = bacSlotDefs
        .map((def) => {
          const slot = bacSigsMap[def.key] || {};
          if (!slot.signature_data_url) return null;
          return {
            name: slot.name || def.label,
            role: `BAC · ${def.label}`,
            sig: slot.signature_data_url,
            time: slot.signed_at || '',
          };
        })
        .filter(Boolean);
      const bacDoneCount = bacRawSteps.filter((s) => s.done).length;
      const bacAllDone = bacDoneCount === bacSlotDefs.length;

      // --- STAGE 3: Purchase Order (5 signatories incl. Supplier Conforme) ---
      const poSigs = mergedPo?.poSignatories || {};
      const poPrep = poSigs.prepared_by || {};
      const poFunds = poSigs.funds_availability || {};
      const poAudit = poSigs.pre_audited_by || {};
      const poGm = poSigs.approved_by || {};

      const bacSecSigned = Boolean(poPrep.signature_data_url);
      const poFundsSigned = Boolean(poFunds.signature_data_url);
      const poAuditSigned = Boolean(poAudit.signature_data_url);
      const poGmSigned = Boolean(poGm.signature_data_url);

      const conformeSig = String(
        poRec?.conformeSignature ||
          poRec?.conforme_signature ||
          poSigs?.conforme?.signature_data_url ||
          poSigs?.conforme?.signatureDataUrl ||
          ''
      ).trim();
      const conformeName = String(
        poRec?.conformeName ||
          poRec?.conforme_name ||
          poSigs?.conforme?.name ||
          supplierName ||
          'Supplier'
      ).trim();
      const conformeDate = String(
        poRec?.conformeDate ||
          poRec?.conforme_date ||
          poSigs?.conforme?.signed_at ||
          poSigs?.conforme?.signedAt ||
          ''
      ).trim();
      const supplierSigned = Boolean(
        conformeSig ||
          poRec?.conforme === true ||
          poStatusLower.includes('for delivery') ||
          poStatusLower.includes('partially delivered') ||
          poStatusLower === 'delivered' ||
          poStatusLower === 'completed' ||
          poStatusLower.includes('ready for payment')
      );
      const poHasActivity =
        bacSecSigned ||
        poFundsSigned ||
        poAuditSigned ||
        poGmSigned ||
        supplierSigned ||
        Boolean(poNo && !poRec?.isCanvassDraft);

      // --- STAGE 4: Delivery & Receiving (Warehouse RR) ---
      const isPartialDelivery = Boolean(
        poStatusLower.includes('partially delivered') || statusLower.includes('partially delivered')
      );
      const deliveryDone = Boolean(
        !isPartialDelivery &&
          (poStatusLower.includes('ready for payment') ||
            poStatusLower.includes('fully received') ||
            poStatusLower === 'delivered' ||
            poStatusLower === 'completed' ||
            statusLower === 'completed' ||
            (rrNo && !poStatusLower.includes('partial')))
      );
      const deliveryActive = Boolean(
        !deliveryDone &&
          (isPartialDelivery ||
            poStatusLower.includes('for delivery') ||
            statusLower.includes('for delivery') ||
            supplierSigned)
      );

      // --- STAGE 5: Received by Requestor ---
      const reqReceivedDone = Boolean(
        statusLower === 'completed' ||
          poStatusLower === 'completed' ||
          req?.requestor_received === true ||
          req?.received_by_requestor === true ||
          req?.released_to_requestor === true ||
          req?.ris_released === true
      );

      const stage2Done = stage1Done && (bacAllDone || poHasActivity || deliveryActive || deliveryDone || reqReceivedDone);
      const stage2State = stage2Done ? 'done' : stage1Done ? 'current' : 'pending';
      const poDoneCountPreview = [bacSecSigned, poFundsSigned, poAuditSigned, poGmSigned, supplierSigned].filter(Boolean).length;
      const poAllDone = poDoneCountPreview === 5;
      const stage3State = poAllDone || deliveryActive || deliveryDone || reqReceivedDone
        ? 'done'
        : stage2Done || poHasActivity
          ? 'current'
          : 'pending';
      const stage4State = deliveryDone ? 'done' : deliveryActive ? 'current' : 'pending';
      const stage5State = reqReceivedDone ? 'done' : deliveryDone ? 'current' : 'pending';

      const poRawDefs = [
        {
          formTag: 'PO · 1',
          label: 'BAC Secretary',
          fullLabel: 'Prepared by — BAC Secretary',
          iconKey: 'bac_sec',
          done: bacSecSigned,
          signatureUrl: poPrep.signature_data_url || '',
          signer: poPrep.name || 'BAC Secretary',
          timestamp: poPrep.signed_at || '',
          detailDone: `Prepared by ${poPrep.name || 'BAC Secretary'}${poPrep.signed_at ? ` · ${poPrep.signed_at}` : ''}.`,
          detailPending: 'Prepared by BAC Secretary in BAC Canvassing Portal.',
        },
        {
          formTag: 'PO · 2',
          label: 'Budget Officer',
          fullLabel: 'Funds Availability — Budget Officer',
          iconKey: 'budget',
          done: poFundsSigned,
          signatureUrl: poFunds.signature_data_url || '',
          signer: poFunds.name || 'Budget Officer',
          timestamp: poFunds.signed_at || '',
          detailDone: `Funds certified by ${poFunds.name || 'Budget Officer'}${poFunds.signed_at ? ` · ${poFunds.signed_at}` : ''}.`,
          detailPending: 'Budget Officer certifies funds availability for the final PO amount.',
        },
        {
          formTag: 'PO · 3',
          label: 'Internal Auditor',
          fullLabel: 'Pre-Audited by — Internal Auditor',
          iconKey: 'auditor',
          done: poAuditSigned,
          signatureUrl: poAudit.signature_data_url || '',
          signer: poAudit.name || 'Internal Auditor',
          timestamp: poAudit.signed_at || '',
          detailDone: `Pre-audited by ${poAudit.name || 'Internal Auditor'}${poAudit.signed_at ? ` · ${poAudit.signed_at}` : ''}.`,
          detailPending: 'Internal Auditor pre-audits the PO against quotes and BAC Abstract.',
        },
        {
          formTag: 'PO · 4',
          label: 'General Manager',
          fullLabel: 'Approved by — General Manager',
          iconKey: 'gm',
          done: poGmSigned,
          signatureUrl: poGm.signature_data_url || '',
          signer: poGm.name || 'General Manager',
          timestamp: poGm.signed_at || '',
          detailDone: `Approved by ${poGm.name || 'General Manager'}${poGm.signed_at ? ` · ${poGm.signed_at}` : ''}.`,
          detailPending: 'General Manager gives final signature to release the PO.',
        },
        {
          formTag: 'PO · 5',
          label: 'Supplier (Conforme)',
          fullLabel: 'Conforme — Supplier',
          iconKey: 'supplier',
          done: supplierSigned,
          signatureUrl: conformeSig || '',
          signer: conformeName,
          timestamp: conformeDate || '',
          detailDone: `Conforme signed by ${conformeName}${conformeDate ? ` · ${conformeDate}` : ''}.`,
          detailPending: poGmSigned
            ? 'Waiting for winning supplier to sign Conforme.'
            : 'Winning supplier signs Conforme after GM approval.',
        },
      ];
      let poFoundCur = false;
      const poSteps = poRawDefs.map((st) => {
        let state = 'pending';
        if (st.done) state = 'done';
        else if (stage3State === 'current' && !poFoundCur) {
          state = 'current';
          poFoundCur = true;
        }
        return {
          formTag: st.formTag,
          label: st.label,
          fullLabel: st.fullLabel,
          iconKey: st.iconKey,
          done: st.done,
          state,
          badge: st.done ? 'Signed' : state === 'current' ? 'Waiting Sign' : 'Upcoming',
          signatureUrl: st.signatureUrl,
          signer: st.signer,
          timestamp: st.timestamp,
          detail: st.done ? st.detailDone : st.detailPending,
        };
      });
      const poSignedEntries = [
        { slot: poPrep, roleLabel: 'PO · Prepared by (BAC Secretary)' },
        { slot: poFunds, roleLabel: 'PO · Funds Availability (Budget Officer)' },
        { slot: poAudit, roleLabel: 'PO · Pre-Audited by (Internal Auditor)' },
        { slot: poGm, roleLabel: 'PO · Approved by (General Manager)' },
        {
          slot: conformeSig
            ? { name: conformeName, signature_data_url: conformeSig, signed_at: conformeDate }
            : null,
          roleLabel: 'PO · Conforme (Supplier)',
        },
      ]
        .filter((x) => Boolean(x.slot?.signature_data_url))
        .map((x) => ({
          name: x.slot.name || x.roleLabel,
          role: x.roleLabel,
          sig: x.slot.signature_data_url,
          time: x.slot.signed_at || '',
        }));

      const railItems = [
        { num: 1, short: 'RF', label: 'Stage 1', state: stage1State },
        { num: 2, short: 'BAC Abstract', label: 'Stage 2', state: stage2State },
        { num: 3, short: 'PO Signing', label: 'Stage 3', state: stage3State },
        { num: 4, short: 'Delivery & RR', label: 'Stage 4', state: stage4State, isTruckLive: stage4State === 'current' },
        { num: 5, short: 'Received', label: 'Stage 5', state: stage5State },
      ];

      const doneStagesTotal = railItems.filter((r) => r.state === 'done').length;
      const defaultStageNum =
        stage5State === 'done'
          ? 5
          : stage5State === 'current'
            ? 5
            : stage4State === 'current'
              ? 4
              : stage3State === 'current'
                ? 3
                : stage2State === 'current'
                  ? 2
                  : 1;

      const progressBarPct = Math.round(
        ((doneStagesTotal +
          (stage1State === 'current' ? doneCount / Math.max(1, stages.length) : 0) +
          (stage2State === 'current' ? bacDoneCount / 6 : 0) +
          (stage3State === 'current' ? poDoneCountPreview / 5 : 0) +
          (stage4State === 'current' ? 0.5 : 0) +
          (stage5State === 'current' ? 0.7 : 0)) /
          5) *
          100
      );

      return {
        poNo,
        rrNo,
        supplierName,
        expectedDelivery,
        railItems,
        doneStagesTotal,
        defaultStageNum,
        progressBarPct: Math.min(100, Math.max(4, progressBarPct)),
        stage2: {
          state: stage2State,
          badge: stage2Done ? `Signed (${bacDoneCount || 6}/6)` : stage1Done ? `${bacDoneCount}/6 Signed` : 'Locked · Stage 1 First',
          doneCount: bacDoneCount,
          steps: bacRawSteps,
          signedEntries: bacSignedEntries,
        },
        stage3: {
          state: stage3State,
          badge: poAllDone ? `Signed (${poDoneCountPreview}/5)` : stage2Done || poHasActivity ? `${poDoneCountPreview}/5 Signed` : 'Upcoming',
          doneCount: poDoneCountPreview,
          steps: poSteps,
          signedEntries: poSignedEntries,
        },
        stage4: {
          state: stage4State,
          badge: deliveryDone
            ? rrNo ? `Received · ${rrNo}` : 'Received (RR)'
            : isPartialDelivery
              ? `Partial Delivery${rrNo ? ` · ${rrNo}` : ''}`
              : deliveryActive
                ? 'For Delivery'
                : 'Upcoming',
          detail: deliveryDone
            ? `Delivered and inspected at Warehouse${rrNo ? ` (${rrNo})` : ''}${supplierName ? ` by ${supplierName}` : ''}.`
            : isPartialDelivery
              ? `Partial delivery received at Warehouse${rrNo ? ` (${rrNo})` : ''}. Waiting for remaining items.`
              : deliveryActive
                ? `Order is on the way to Warehouse${supplierName ? ` from ${supplierName}` : ''}${expectedDelivery ? ` · ETA: ${expectedDelivery}` : ''}.`
                : 'Starts once Supplier signs PO Conforme and ships the items.',
        },
        stage5: {
          state: stage5State,
          badge: reqReceivedDone ? 'Order Received' : deliveryDone ? 'Ready for Release' : 'Upcoming',
          detail: reqReceivedDone
            ? `Items have been released back and received by ${req.requestor || 'Requestor'}. Transaction complete!`
            : deliveryDone
              ? `Items are inspected in Warehouse${rrNo ? ` (${rrNo})` : ''} and ready to be released to ${req.requestor || 'Requestor'}.`
              : 'Completes once Warehouse releases the received items to the Requestor.',
          requestorName: req.requestor || 'Requestor',
        },
      };
    };

    const showMasterRail = phaseKey !== 'in-stock';
    const masterJourney = showMasterRail ? buildMasterJourneyData() : null;
    const reqKeyStr = String(req.id);
    const activeJourneyStage = masterJourney
      ? selectedJourneyStageByReq.get(reqKeyStr) || masterJourney.defaultStageNum
      : 1;

    const stageIcons = {
      1: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path><rect x="9" y="3" width="6" height="4" rx="1"></rect><polyline points="9 14 11 16 15 12"></polyline></svg>',
      2: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="21" x2="9" y2="9"></line></svg>',
      3: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>',
      4: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13" rx="1"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
      5: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="9 12 11 14 15 10"></polyline></svg>',
    };

    const masterRailHtml = masterJourney
      ? `<div class="tracker-master-rail-wrap" role="tablist" aria-label="Order journey stages 1 to 5">
          <div class="tracker-master-rail-track" aria-hidden="true">
            <div class="tracker-master-rail-fill" style="width:${masterJourney.progressBarPct}%;"></div>
          </div>
          <div class="tracker-master-rail-grid">
            ${masterJourney.railItems
              .map((item) => {
                const isSel = activeJourneyStage === item.num;
                return `<button
                  type="button"
                  role="tab"
                  aria-selected="${isSel ? 'true' : 'false'}"
                  data-tracker-select-stage="${item.num}"
                  class="tracker-master-node is-${escapeHtml(item.state)}${isSel ? ' is-selected' : ''}${item.isTruckLive ? ' is-truck-live' : ''}"
                  title="${escapeHtml(item.label)}: ${escapeHtml(item.short)}"
                >
                  <span class="tracker-master-orb">${stageIcons[item.num]}</span>
                  <span class="tracker-master-copy">
                    <strong>${escapeHtml(item.label)}</strong>
                    <small>${escapeHtml(item.short)}</small>
                  </span>
                </button>`;
              })
              .join('')}
          </div>
        </div>`
      : '';

    const roleIcons = {
      requestor: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>',
      dept_head: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"></rect><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"></path></svg>',
      warehouse: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>',
      budget: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"></rect><path d="M16 12h.01"></path><line x1="2" y1="10" x2="22" y2="10"></line></svg>',
      auditor: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><polyline points="9 12 11 14 15 10"></polyline></svg>',
      gm: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="6"></circle><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"></path></svg>',
      bac_sec: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 15l2 2 4-4"></path></svg>',
      bac_member: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
      bac_vice: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><polyline points="17 11 19 13 23 9"></polyline></svg>',
      bac_chair: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"></path></svg>',
      supplier: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>',
    };

    const guessStage1IconKey = (st) => {
      const lbl = `${st.shortLabel || ''} ${st.fullLabel || ''}`.toLowerCase();
      if (lbl.includes('requestor') || lbl.includes('submit') || lbl.includes('ris received')) return 'requestor';
      if (lbl.includes('dept')) return 'dept_head';
      if (lbl.includes('warehouse') || lbl.includes('stock') || lbl.includes('issue')) return 'warehouse';
      if (lbl.includes('budget') || lbl.includes('fund')) return 'budget';
      if (lbl.includes('audit') || lbl.includes('pre-audit')) return 'auditor';
      if (lbl.includes('gm') || lbl.includes('general manager')) return 'gm';
      return 'bac_sec';
    };

    const renderUniformStepStage = ({ stageNum, eyebrow, title, badge, cardState, gridCls, steps }) => {
      const safeSteps = Array.isArray(steps) ? steps : [];
      if (!safeSteps.length) return '';
      const key = `${req.id}:${stageNum}`;
      const defActiveIdx = safeSteps.findIndex((s) => s.state === 'current' || s.state === 'returned');
      const lastDone = safeSteps.reduce((acc, s, i) => (s.state === 'done' ? i : acc), 0);
      const fallbackIdx = defActiveIdx >= 0 ? defActiveIdx : lastDone;
      const savedIdx = focusedSubStepByKey.get(key);
      const selIdx =
        Number.isInteger(savedIdx) && savedIdx >= 0 && savedIdx < safeSteps.length
          ? savedIdx
          : stageNum === 1 && Number.isInteger(focusedStepIdx) && focusedStepIdx >= 0 && focusedStepIdx < safeSteps.length
            ? focusedStepIdx
            : fallbackIdx;
      activeSpotlightCtx = { reqId: req.id, stageNum, steps: safeSteps, stageIcons, roleIcons };
      const spotlightHtml = buildUniformSpotlightHtml(stageNum, safeSteps, selIdx, stageIcons, roleIcons);

      return `
        <div class="tracker-journey-card tracker-stage-panel is-${escapeHtml(cardState)}">
          <div class="tracker-journey-card-head">
            <span class="tracker-journey-node-icon is-${escapeHtml(cardState)}">${stageIcons[stageNum]}</span>
            <div class="tracker-journey-card-title-wrap">
              <span class="tracker-journey-eyebrow">${escapeHtml(eyebrow)}</span>
              <strong>${escapeHtml(title)}</strong>
            </div>
            <span class="tracker-journey-badge is-${escapeHtml(cardState)}">${escapeHtml(badge)}</span>
          </div>

          <div class="tracker-next-stage-steps ${gridCls}">
            ${safeSteps
              .map((st, idx) => {
                const isSel = idx === selIdx;
                const ic = st.iconSvg || roleIcons[st.iconKey] || stageIcons[stageNum];
                return `<button
                  type="button"
                  data-tracker-substep="${stageNum}:${idx}"
                  aria-pressed="${isSel ? 'true' : 'false'}"
                  class="tracker-next-step-card is-clickable is-${escapeHtml(st.state)}${isSel ? ' is-selected' : ''}"
                >
                  <div class="tracker-next-step-top">
                    <span class="tracker-next-form-tag">${escapeHtml(st.formTag)}</span>
                    <span class="tracker-next-step-state is-${escapeHtml(st.state)}">${escapeHtml(st.badge)}</span>
                  </div>
                  <div class="tracker-next-step-title-row">
                    <span class="tracker-step-role-ico is-${escapeHtml(st.state)}" aria-hidden="true">${ic}</span>
                    <span class="tracker-next-step-title">${escapeHtml(st.label)}</span>
                  </div>
                  <div class="tracker-next-step-detail">${escapeHtml(st.detail)}</div>
                </button>`;
              })
              .join('')}
          </div>

          ${spotlightHtml}
        </div>`;
    };

    const stage1UnifiedSteps = stages.map((st, idx) => ({
      formTag: `RF · ${Number.isInteger(st.stepNum) ? st.stepNum : idx}`,
      label: String(st.shortLabel || '').replace(/^\d+\.\s*/, ''),
      fullLabel: st.fullLabel,
      iconKey: guessStage1IconKey(st),
      state: st.state,
      badge: st.badge,
      detail: st.sub,
      signatureUrl: st.signatureUrl || '',
      signer: st.signer || st.fullLabel,
      timestamp: st.timestamp || '',
      remark: st.remark || '',
    }));
    const stage1CardState = masterJourney ? masterJourney.railItems[0].state : statusTone === 'approved' ? 'done' : statusTone === 'returned' ? 'returned' : 'current';
    const stage1DoneTotal = stages.filter((s) => s.state === 'done').length;
    const stage1DetailHtml = renderUniformStepStage({
      stageNum: 1,
      eyebrow: '1st Stage · Requisition Form (RF)',
      title: `Requisition Form (${stages.length} Steps)`,
      badge: stage1DoneTotal === stages.length ? `Signed (${stage1DoneTotal}/${stages.length})` : `${stage1DoneTotal}/${stages.length} Done`,
      cardState: stage1CardState,
      gridCls: stages.length >= 6 ? 'is-cols-6' : 'is-cols-auto',
      steps: stage1UnifiedSteps,
    });

    let selectedStagePanelHtml = stage1DetailHtml;
    if (masterJourney && activeJourneyStage === 2) {
      selectedStagePanelHtml = renderUniformStepStage({
        stageNum: 2,
        eyebrow: '2nd Stage · BAC Abstract of Quotations',
        title: 'BAC Abstract (6 Signatories · Up to Chairperson)',
        badge: masterJourney.stage2.badge,
        cardState: masterJourney.stage2.state,
        gridCls: 'is-cols-6',
        steps: masterJourney.stage2.steps,
      });
    } else if (masterJourney && activeJourneyStage === 3) {
      selectedStagePanelHtml = renderUniformStepStage({
        stageNum: 3,
        eyebrow: `3rd Stage · Purchase Order${masterJourney.poNo ? ` (${masterJourney.poNo})` : ''}`,
        title: 'PO Signing (5 Signatories · incl. Supplier Conforme)',
        badge: masterJourney.stage3.badge,
        cardState: masterJourney.stage3.state,
        gridCls: 'is-cols-5',
        steps: masterJourney.stage3.steps,
      });
    } else if (masterJourney && (activeJourneyStage === 4 || activeJourneyStage === 5)) {
      const srcItems =
        Array.isArray(req.items) && req.items.length
          ? req.items
          : Array.isArray(mergedPo?.items)
            ? mergedPo.items
            : [];
      const orderItemsHtml = srcItems.length
        ? `<div class="tracker-stage-items-box">
            <div class="tracker-stage-items-head">
              <strong>${activeJourneyStage === 4 ? 'Requested Items for Delivery' : 'Order Items (For Release / Received)'}</strong>
              <span>${srcItems.length} item${srcItems.length === 1 ? '' : 's'}</span>
            </div>
            <div class="table-wrap tracker-stage-items-wrap">
              <table class="data-table tracker-stage-items-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Qty</th>
                    <th>Unit</th>
                    <th>Item Description</th>
                    <th>Specs / Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  ${srcItems
                    .map((it, idx) => {
                      const rawBal = String(it?.balance_for_purchase ?? '').trim();
                      const m = rawBal.match(/^\s*([0-9]+(?:\.[0-9]+)?)/);
                      const qtyVal = m && Number(m[1]) > 0 ? m[1] : (it?.qty ?? it?.quantity ?? 0);
                      const unitVal = it?.unit || it?.uom || '';
                      const descVal = it?.description || it?.desc || '—';
                      const specVal = it?.preferred_brand || it?.brand_specs || it?.brand || it?.remarks || '—';
                      return `<tr>
                        <td>${idx + 1}</td>
                        <td><strong>${escapeHtml(qtyVal)}</strong></td>
                        <td>${escapeHtml(unitVal)}</td>
                        <td>${escapeHtml(descVal)}</td>
                        <td>${escapeHtml(specVal)}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>`
        : '';

      if (activeJourneyStage === 4) {
        selectedStagePanelHtml = `
          <div class="tracker-journey-card tracker-stage-panel tracker-journey-compact is-${escapeHtml(masterJourney.stage4.state)}">
            <div class="tracker-journey-card-head">
              <span class="tracker-journey-node-icon is-${escapeHtml(masterJourney.stage4.state)}${masterJourney.stage4.state === 'current' ? ' is-truck-live' : ''}">${stageIcons[4]}</span>
              <div class="tracker-journey-card-title-wrap">
                <span class="tracker-journey-eyebrow">4th Stage &middot; Logistics &amp; Receiving Report (RR)</span>
                <strong>For Delivery &amp; Warehouse Receiving</strong>
                <p class="tracker-journey-desc">${escapeHtml(masterJourney.stage4.detail)}</p>
                ${
                  masterJourney.supplierName || masterJourney.expectedDelivery || masterJourney.rrNo
                    ? `<div class="tracker-journey-meta-chips">
                        ${masterJourney.supplierName ? `<span>Supplier: <b>${escapeHtml(masterJourney.supplierName)}</b></span>` : ''}
                        ${masterJourney.expectedDelivery ? `<span>ETA: <b>${escapeHtml(masterJourney.expectedDelivery)}</b></span>` : ''}
                        ${masterJourney.rrNo ? `<span>RR: <b>${escapeHtml(masterJourney.rrNo)}</b></span>` : ''}
                      </div>`
                    : ''
                }
              </div>
              <span class="tracker-journey-badge is-${escapeHtml(masterJourney.stage4.state)}">${escapeHtml(masterJourney.stage4.badge)}</span>
            </div>
            ${orderItemsHtml}
          </div>`;
      } else {
        selectedStagePanelHtml = `
          <div class="tracker-journey-card tracker-stage-panel tracker-journey-compact is-${escapeHtml(masterJourney.stage5.state)}">
            <div class="tracker-journey-card-head">
              <span class="tracker-journey-node-icon is-${escapeHtml(masterJourney.stage5.state)}">${stageIcons[5]}</span>
              <div class="tracker-journey-card-title-wrap">
                <span class="tracker-journey-eyebrow">5th Stage &middot; Final Handover</span>
                <strong>Received by Requestor (${escapeHtml(masterJourney.stage5.requestorName)})</strong>
                <p class="tracker-journey-desc">${escapeHtml(masterJourney.stage5.detail)}</p>
              </div>
              <span class="tracker-journey-badge is-${escapeHtml(masterJourney.stage5.state)}">${escapeHtml(masterJourney.stage5.badge)}</span>
            </div>
            ${orderItemsHtml}
          </div>`;
      }
    }

    hostEl.innerHTML = `
      <div class="tracker-shell" data-tracker-phase="${escapeHtml(phaseKey)}">
        <div class="tracker-top-bar">
          <div class="tracker-brand">
            <span class="tracker-brand-cube ${statusTone}" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2.5"></circle><path d="M12 2v3"></path><path d="M12 19v3"></path><path d="M4.93 4.93l2.12 2.12"></path><path d="M16.95 16.95l2.12 2.12"></path><path d="M2 12h3"></path><path d="M19 12h3"></path></svg>
            </span>
            <div class="tracker-brand-copy">
              <h3>Live Request Tracker</h3>
              <span>${
                masterJourney
                  ? `${masterJourney.doneStagesTotal} of 5 stages completed &middot; Tap any stage below to view steps`
                  : `${doneCount} of ${stages.length} stage milestones completed &middot; ${progressPct}%`
              }</span>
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

        ${masterRailHtml}

        <div class="tracker-hero-strip">
          <div class="tracker-hero-left">
            <div class="tracker-hero-title-row">
              <span class="tracker-rf-chip">${escapeHtml(req.rf_control_no)}</span>
              ${(req.ris_no || req.risNo) ? `<span class="tracker-ris-tag">${escapeHtml(req.ris_no || req.risNo)}</span>` : ''}
              ${poReleased && mergedPo?.poNo ? `<span class="tracker-po-tag">${escapeHtml(mergedPo.poNo)}</span>` : ''}
              <span class="tracker-status-pill ${statusTone}">
                ${isLiveTransit ? '<span class="tracker-live-dot" aria-hidden="true"></span>' : ''}
                ${escapeHtml(shortStatus)}
              </span>
            </div>
            ${req.purpose ? `<p class="tracker-purpose-line">${escapeHtml(req.purpose)}</p>` : ''}
            <div class="tracker-meta-line">${metaParts}</div>
          </div>

          <div class="tracker-hero-gauge" aria-label="Progress ${masterJourney ? masterJourney.progressBarPct : progressPct}%">
            <div class="tracker-gauge-pct">${masterJourney ? masterJourney.progressBarPct : progressPct}%</div>
            <div class="tracker-gauge-bar">
              <div class="tracker-gauge-fill ${statusTone}" style="width:${Math.max(masterJourney ? masterJourney.progressBarPct : progressPct, 6)}%;"></div>
            </div>
          </div>
        </div>

        <div class="tracker-selected-stage-body" data-active-stage="${activeJourneyStage}">
          ${selectedStagePanelHtml}
        </div>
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
