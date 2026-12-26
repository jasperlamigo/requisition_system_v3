/* ==========================================================================
 * BAC Abstract of Quotations / Bids Portal Logic
 * Standalone workspace synced live with Requisitions & Canvasing PO store
 * ========================================================================== */

(function () {
  const Store = window.LeyecoRequisitionStore;
  const renderBacForm = window.renderBacAbstractForm;
  const renderFmForm = window.renderFmPur05Form;
  if (!Store || !renderBacForm) return;

  Store.ensureAllBacAbstractNumbers?.();

  const bacMessage = document.getElementById('bacMessage');
  const bacFormView = document.getElementById('bacFormView');
  const bacListView = document.getElementById('bacListView');
  const viewCreateRequisition = document.getElementById('viewCreateRequisition');
  const viewMyTracker = document.getElementById('viewMyTracker');
  const viewLiveTracker = document.getElementById('viewLiveTracker');
  const liveTrackerMount = document.getElementById('liveTrackerMount');
  const bacReqCountBadge = document.getElementById('bacReqCountBadge');

  const bacReqSelect = document.getElementById('bacReqSelect');
  const bacSaveStatus = document.getElementById('bacSaveStatus');
  const bacRemoveSupplierBtn = document.getElementById('bacRemoveSupplierBtn');
  const bacAddSupplierBtn = document.getElementById('bacAddSupplierBtn');
  const bacAutoLowestBtn = document.getElementById('bacAutoLowestBtn');
  const openBacSignBtn = document.getElementById('openBacSignBtn');
  const viewFmPur05Btn = document.getElementById('viewFmPur05Btn');
  const printBacBtn = document.getElementById('printBacBtn');
  const bacFormPreviewContainer = document.getElementById('bacFormPreviewContainer');

  // Inline Bottom Signature Card (Same Flow as Approver)
  const bacBottomSigSection = document.getElementById('bacBottomSigSection');
  const bacInlineSigBanner = document.getElementById('bacInlineSigBanner');
  const bacInlineSignCanvas = document.getElementById('bacInlineSignCanvas');
  const bacInlineSignPreviewImg = document.getElementById('bacInlineSignPreviewImg');
  const bacInlineSignPreviewName = document.getElementById('bacInlineSignPreviewName');
  const bacInlineSignPreviewRole = document.getElementById('bacInlineSignPreviewRole');
  const clearBacInlineSignBtn = document.getElementById('clearBacInlineSignBtn');
  const submitBacInlineSignBtn = document.getElementById('submitBacInlineSignBtn');

  const bacListSearch = document.getElementById('bacListSearch');
  const bacReqTableBody = document.getElementById('bacReqTableBody');

  // Create Requisition (BAC Self-Service)
  const approverReqBanner = document.getElementById('approverReqBanner');
  const approverReqForm = document.getElementById('approverReqForm');
  const createReqFormTitle = document.getElementById('createReqFormTitle');
  const approverReqName = document.getElementById('approverReqName');
  const approverReqRole = document.getElementById('approverReqRole');
  const approverReqDept = document.getElementById('approverReqDept');
  const approverReqPurpose = document.getElementById('approverReqPurpose');
  const approverItemsBody = document.getElementById('approverItemsBody');
  const approverAddItemBtn = document.getElementById('approverAddItemBtn');
  const approverReqGrandTotal = document.getElementById('approverReqGrandTotal');
  const approverReqSigCanvas = document.getElementById('approverReqSigCanvas');
  const approverLiveReqSigPreviewImg = document.getElementById('approverLiveReqSigPreviewImg');
  const approverLiveReqSigPreviewName = document.getElementById('approverLiveReqSigPreviewName');
  const approverClearReqSigBtn = document.getElementById('approverClearReqSigBtn');
  const approverResetFormBtn = document.getElementById('approverResetFormBtn');

  // Own Requisitions Tracker (hidden until user creates a requisition)
  const myPendingBadge = document.getElementById('myPendingBadge');
  const myReturnedBadge = document.getElementById('myReturnedBadge');
  const myApprovedBadge = document.getElementById('myApprovedBadge');
  const reqHistoryBadge = document.getElementById('reqHistoryBadge');
  const myTrackerTitle = document.getElementById('myTrackerTitle');
  const reqHistorySearch = document.getElementById('reqHistorySearch');
  const reqHistoryFilter = document.getElementById('reqHistoryFilter');
  const reqHistoryTableBody = document.getElementById('reqHistoryTableBody');

  // Signatory Live Signature Modal
  const liveSignModal = document.getElementById('liveSignModal');
  const liveSignMessage = document.getElementById('liveSignMessage');
  const bacSignSlotSelect = document.getElementById('bacSignSlotSelect');
  const liveSignCanvas = document.getElementById('liveSignCanvas');
  const liveSignPreviewImg = document.getElementById('liveSignPreviewImg');
  const liveSignPreviewName = document.getElementById('liveSignPreviewName');
  const liveSignPreviewRole = document.getElementById('liveSignPreviewRole');
  const clearLiveSigBtn = document.getElementById('clearLiveSigBtn');
  const cancelLiveSigBtn = document.getElementById('cancelLiveSigBtn');
  const confirmLiveSigBtn = document.getElementById('confirmLiveSigBtn');

  // FM-PUR-05 Preview Modal
  const fmPreviewModal = document.getElementById('fmPreviewModal');
  const fmPreviewContainer = document.getElementById('fmPreviewContainer');
  const printFmPreviewBtn = document.getElementById('printFmPreviewBtn');
  const closeFmPreviewBtn = document.getElementById('closeFmPreviewBtn');

  let activeView = 'form';
  let selectedReqNo = null;
  let activeFmReqId = null;
  let editingOwnReqId = null;
  let approverReqSigPad = null;
  let bacInlineSignPad = null;
  let liveSignPad = null;
  let knownMaxReqId = 0;
  let saveTimer = null;
  let saveStatusTimer = null;
  let isSigningAbstract = false;
  let pendingCancelReqId = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPeso(num) {
    return (
      '₱' +
      Number(num || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  function showBanner(el, msg, isError = false, opts = {}) {
    if (el) el.classList.add('hidden');
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError, opts);
    } else if (el) {
      el.textContent = msg;
      el.classList.remove('hidden', 'success', 'error');
      el.classList.add(isError ? 'error' : 'success');
    }
  }

  function hideBanner(el) {
    if (!el) return;
    el.classList.add('hidden');
  }

  function setSaveStatus(state) {
    if (!bacSaveStatus) return;
    clearTimeout(saveStatusTimer);
    if (state === 'saving') {
      bacSaveStatus.classList.add('is-saving');
      bacSaveStatus.setAttribute('aria-label', 'Saving...');
      bacSaveStatus.setAttribute('title', 'Saving...');
      bacSaveStatus.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>';
    } else {
      bacSaveStatus.classList.remove('is-saving');
      bacSaveStatus.setAttribute('aria-label', 'Saved');
      bacSaveStatus.setAttribute('title', 'Saved');
      bacSaveStatus.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>';
    }
  }

  function bindSafeBackdropClose(backdropEl, onClose) {
    if (!backdropEl) return;
    let pointerDownOnBackdrop = false;
    backdropEl.addEventListener('pointerdown', (e) => {
      pointerDownOnBackdrop = e.target === backdropEl;
    });
    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl && pointerDownOnBackdrop) {
        onClose();
      }
      pointerDownOnBackdrop = false;
    });
  }

  function isBacInlineFocused() {
    const active = document.activeElement;
    return Boolean(
      active &&
        bacFormPreviewContainer &&
        bacFormPreviewContainer.contains(active) &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')
    );
  }

  function getSelectedRequisition(reqsList) {
    const reqs = reqsList || Store.getRequisitions();
    if (!reqs.length) return null;
    if (selectedReqNo) {
      const found = reqs.find((r) => r.rf_control_no === selectedReqNo);
      if (found) return found;
    }
    selectedReqNo = reqs[0].rf_control_no;
    return reqs[0];
  }

  function renderRequisitionSelector(reqs) {
    if (!bacReqSelect) return;
    const activeReqs = (Array.isArray(reqs) ? reqs : []).filter(
      (r) => r && !Store.isReturnedOrDisapprovedReq?.(r) && !['Cancelled', 'Returned', 'Disapproved'].includes(r.status)
    );
    bacReqCountBadge.textContent = activeReqs.length;

    if (!activeReqs.length) {
      bacReqSelect.innerHTML = '<option value="">No requisitions found</option>';
      return;
    }

    const currentVal =
      activeReqs.some((r) => String(r.rf_control_no) === String(selectedReqNo))
        ? selectedReqNo
        : activeReqs[0].rf_control_no;
    bacReqSelect.innerHTML = activeReqs
      .map((r) => {
        const merged = Store.buildMergedBacAbstract(r);
        const absLabel = merged?.abstractNo ? ` [${merged.abstractNo}]` : '';
        return `<option value="${escapeHtml(r.rf_control_no)}">${escapeHtml(r.rf_control_no)}${escapeHtml(absLabel)} — ${escapeHtml(r.requestor)} (${escapeHtml(r.status)})</option>`;
      })
      .join('');
    bacReqSelect.value = currentVal;
  }

  function updateInlineTotalsInDom(abstractObj) {
    if (!bacFormPreviewContainer || !abstractObj) return;
    const fmt = (n) =>
      `₱${Number(n || 0).toLocaleString('en-PH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    (abstractObj.items || []).forEach((it, i) => {
      (it.quotes || []).forEach((q, sIdx) => {
        const amtBtn = bacFormPreviewContainer.querySelector(
          `[data-bac-amt-cell="${i}-${sIdx}"] [data-bac-win-item]`
        );
        if (amtBtn) {
          amtBtn.textContent = q.amount > 0 ? `${fmt(q.amount)}${q.isWinner ? ' *' : ''}` : '—';
        }
        const td = bacFormPreviewContainer.querySelector(`[data-bac-amt-cell="${i}-${sIdx}"]`);
        if (td) {
          td.classList.toggle('is-winner-cell', Boolean(q.isWinner));
        }
      });
    });

    (abstractObj.grandTotals || []).forEach((gt, sIdx) => {
      const gtCell = bacFormPreviewContainer.querySelector(`[data-bac-gt-sup="${sIdx}"]`);
      if (gtCell) {
        gtCell.textContent = gt > 0 ? fmt(gt) : '-';
      }
    });

    const wordsCell = bacFormPreviewContainer.querySelector('[data-bac-amount-words]');
    if (wordsCell && window.BacAbstractComponent?.computeAbstractSummaryTotal) {
      const summary = window.BacAbstractComponent.computeAbstractSummaryTotal(abstractObj);
      const words = Store.amountToPhilippinePesoWords?.(summary.amount) || '';
      const amtFmt = summary.amount > 0 ? fmt(summary.amount) : '₱0.00';
      wordsCell.innerHTML = `<span class="amount-words-lbl">AMOUNT IN WORDS (${escapeHtml(summary.label)}):</span><span class="amount-words-val">${escapeHtml(words)}</span><span class="amount-words-num">(${escapeHtml(amtFmt)})</span>`;
    }
  }

  function computeAwardedTotal(abstractObj) {
    if (!abstractObj) return 0;
    let total = 0;
    (abstractObj.items || []).forEach((it) => {
      const winner = (it.quotes || []).find((q) => q && q.isWinner && Number(q.amount) > 0);
      if (winner) total += Number(winner.amount || 0);
    });
    return Math.round(total * 100) / 100;
  }

  function renderRequisitionsTable(reqs) {
    if (!bacReqTableBody) return;
    const q = (bacListSearch?.value || '').trim().toLowerCase();

    const activeReqs = (Array.isArray(reqs) ? reqs : []).filter(
      (r) => r && !Store.isReturnedOrDisapprovedReq?.(r) && !['Cancelled', 'Returned', 'Disapproved'].includes(r.status)
    );
    const filtered = activeReqs.filter((r) => {
      if (!q) return true;
      const merged = Store.buildMergedBacAbstract(r);
      return `${r.rf_control_no} ${r.requestor} ${r.department} ${r.purpose} ${r.current_stage} ${r.status} ${merged?.abstractNo || ''} ${merged?.canvassProposalNo || ''} ${merged?.fundSource || ''}`
        .toLowerCase()
        .includes(q);
    });

    if (Store.isLoadingInitialData?.() && !q && Store.buildSkeletonRowsHtml) {
      bacReqTableBody.innerHTML = Store.buildSkeletonRowsHtml(6, 4);
      return;
    }

    if (!filtered.length) {
      bacReqTableBody.innerHTML = Store.buildFriendlyEmptyRowHtml
        ? Store.buildFriendlyEmptyRowHtml({
            colSpan: 6,
            title: q ? 'No matching BAC Abstracts' : 'All caught up!',
            subtitle: q
              ? 'No requisitions match your search query.'
              : 'Submitted requisitions ready for BAC bid evaluation will appear here.',
            icon: q ? 'search' : 'check',
          })
        : '<tr><td colspan="6" class="empty-cell">No requisitions match your search.</td></tr>';
      return;
    }

    bacReqTableBody.innerHTML = filtered
      .map((r) => {
        const merged = Store.buildMergedBacAbstract(r);
        const absDisplay = escapeHtml(merged?.abstractNo || 'Pending');
        const cpDisplay = escapeHtml(merged?.canvassProposalNo || '');
        const awardedTotal = computeAwardedTotal(merged);
        const estTotal = Store.computeRequisitionTotal(r);
        const amountDisplay = awardedTotal > 0 ? awardedTotal : estTotal;
        const amountLabel = awardedTotal > 0 ? 'Awarded' : 'Est.';
        const aging = Store.computePendingAging ? Store.computePendingAging(r) : { rowClass: '' };
        const agingMetaHtml = Store.buildAgingMetaHtml ? Store.buildAgingMetaHtml(r) : '';
        const badgeCls =
          r.status === 'Approved' || r.status === 'Completed'
            ? 'success'
            : r.status === 'Disapproved' || r.status === 'Returned' || r.status === 'Cancelled'
              ? 'danger'
              : 'warn';

        return `
          <tr class="smart-click-row${aging.rowClass ? ` ${aging.rowClass}` : ''}" data-open-bac-row="${escapeHtml(r.rf_control_no)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(r.rf_control_no)}">
            <td>
              <strong>${escapeHtml(r.rf_control_no)}</strong>
              <div><small style="color:var(--text-muted);">${escapeHtml(r.date || '')}</small></div>
            </td>
            <td>
              <div>${escapeHtml(r.requestor)} <small style="color:var(--text-muted);">(${escapeHtml(r.department)})</small></div>
              <small style="color:var(--text-muted);">${escapeHtml(r.purpose || '')}</small>
            </td>
            <td>
              <span class="stage-pill">${escapeHtml(r.current_stage || '')}</span>
              <div><span class="role-pill-badge ${badgeCls}" style="margin-top:0.2rem;">${escapeHtml(r.status)}</span></div>
              ${agingMetaHtml}
            </td>
            <td>
              <strong>${absDisplay}</strong>
              <div><small style="color:var(--text-muted);">Canvass # ${cpDisplay}</small></div>
            </td>
            <td>
              <strong>${escapeHtml(formatPeso(amountDisplay))}</strong>
              <div><small style="color:var(--text-muted);">${amountLabel}</small></div>
            </td>
            <td>
              <div class="action-group">
                <button
                  type="button"
                  class="decision-icon-btn bac-icon-emerald"
                  data-open-bac-req="${escapeHtml(r.rf_control_no)}"
                  aria-label="Open in BAC Abstract"
                  title="Open in BAC Abstract"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                    <circle cx="12" cy="12" r="3"></circle>
                  </svg>
                </button>
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  function updateToolbarSupplierButtons(abstractObj) {
    const supCount = abstractObj?.suppliers?.length || 0;
    if (bacRemoveSupplierBtn) {
      bacRemoveSupplierBtn.classList.toggle('hidden', supCount <= 3);
    }
    if (bacAddSupplierBtn) {
      bacAddSupplierBtn.disabled = supCount >= 6;
    }
  }

  function renderBacAbstractSmartCards(reqs) {
    if (!bacFormView || !bacFormView.parentElement) return;
    let container = document.getElementById('bacAbstractSmartCards');
    if (!container) {
      container = document.createElement('div');
      container.id = 'bacAbstractSmartCards';
      container.className = 'smart-action-cards-grid no-print';
      bacFormView.parentElement.insertBefore(container, bacFormView);
    }
    container.classList.toggle('hidden', activeView === 'create');

    const userSlots = getUserBacSlotKeys();
    const activeReqs = (Array.isArray(reqs) ? reqs : []).filter(
      (r) => r && !Store.isReturnedOrDisapprovedReq?.(r) && !['Cancelled', 'Returned', 'Disapproved'].includes(r.status)
    );

    const needsMySig = [];
    let signedTodayCount = 0;

    activeReqs.forEach((r) => {
      const merged = Store.buildMergedBacAbstract?.(r);
      const sigs = merged?.signatories || {};
      const sigValues = Object.values(sigs);
      if (sigValues.some((s) => s && s.signature_data_url && Store.isTimestampToday?.(s.signed_at))) {
        signedTodayCount += 1;
      }
      if (Store.isSelfApprovalBlocked?.(r)) return;
      if (userSlots.length) {
        const missingMySlot = userSlots.some((slotKey) => !sigs[slotKey]?.signature_data_url);
        if (missingMySlot) needsMySig.push(r);
      } else {
        const signedCount = sigValues.filter((s) => s && s.signature_data_url).length;
        if (signedCount < 6) needsMySig.push(r);
      }
    });

    const ownList = (Array.isArray(reqs) ? reqs : []).filter(isOwnSubmission);
    const ownReturned = ownList.filter((r) => classifyOwnBucket(r) === 'returned');

    const arrowSvg =
      '<svg class="smart-action-card-arrow" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>';

    container.innerHTML = `
      <button type="button" class="smart-action-card is-urgent" data-bac-jump="needs-sig">
        <div class="smart-action-card-body">
          <span class="smart-action-card-label">Needs Your Signature</span>
          <span class="smart-action-card-sub">${
            needsMySig.length
              ? `Next: ${escapeHtml(needsMySig[0].rf_control_no)}`
              : 'All abstracts signed for your slot'
          }</span>
        </div>
        <div class="smart-action-card-right">
          <span class="smart-action-card-count">${needsMySig.length}</span>
          ${arrowSvg}
        </div>
      </button>
      <button type="button" class="smart-action-card is-danger" data-bac-jump="returned">
        <div class="smart-action-card-body">
          <span class="smart-action-card-label">Returned to You</span>
          <span class="smart-action-card-sub">${
            ownReturned.length ? 'Click to revise & resubmit' : 'No returned requests'
          }</span>
        </div>
        <div class="smart-action-card-right">
          <span class="smart-action-card-count">${ownReturned.length}</span>
          ${arrowSvg}
        </div>
      </button>
      <button type="button" class="smart-action-card is-success" data-bac-jump="signed-today">
        <div class="smart-action-card-body">
          <span class="smart-action-card-label">Signed Today</span>
          <span class="smart-action-card-sub">${
            signedTodayCount ? 'Open all abstracts & status list' : 'No abstract signatures today'
          }</span>
        </div>
        <div class="smart-action-card-right">
          <span class="smart-action-card-count">${signedTodayCount}</span>
          ${arrowSvg}
        </div>
      </button>
    `;

    container.querySelector('[data-bac-jump="needs-sig"]')?.addEventListener('click', () => {
      if (needsMySig.length) {
        selectedReqNo = needsMySig[0].rf_control_no;
        switchView('form');
        renderWorkspace();
      } else {
        switchView('list');
      }
    });

    container.querySelector('[data-bac-jump="returned"]')?.addEventListener('click', () => {
      if (ownList.length > 0) {
        switchView('my-returned');
      } else {
        showBanner(bacMessage, 'You have no returned requisitions right now.', false);
      }
    });

    container.querySelector('[data-bac-jump="signed-today"]')?.addEventListener('click', () => {
      switchView('list');
    });
  }

  function renderWorkspace({ checkNewArrival = false, preserveInlineFocus = false } = {}) {
    const reqs = Store.getRequisitions();
    const maxId = reqs.reduce((m, r) => Math.max(m, Number(r.id || 0)), 0);

    if (checkNewArrival && knownMaxReqId > 0 && maxId > knownMaxReqId && !isBacInlineFocused()) {
      const newest = reqs.find((r) => Number(r.id || 0) === maxId);
      if (newest) {
        selectedReqNo = newest.rf_control_no;
      }
    }
    if (maxId > knownMaxReqId) knownMaxReqId = maxId;

    const req = getSelectedRequisition(reqs);
    const mergedAbstract = req ? Store.buildMergedBacAbstract(req) : null;

    renderBacAbstractSmartCards(reqs);
    renderRequisitionSelector(reqs);
    if (preserveInlineFocus && isBacInlineFocused()) {
      updateInlineTotalsInDom(mergedAbstract);
    } else {
      renderBacForm(bacFormPreviewContainer, mergedAbstract, { editable: true });
    }
    updateToolbarSupplierButtons(mergedAbstract);
    updateBacInlineSigPreview();
    ensureBacInlineSignPad();
    updateBacSelfApprovalUiState(req);
    renderRequisitionsTable(reqs);
    renderOwnRequisitionTracker(reqs);

    if (!fmPreviewModal?.classList.contains('hidden') && renderFmForm) {
      const targetFmReq = activeFmReqId ? Store.getRequisitionById(activeFmReqId) : req;
      if (targetFmReq) renderFmForm(fmPreviewContainer, targetFmReq);
    }
  }

  function resolveCurrentUserObj() {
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
        full_name: fbUser.full_name || fbUser.fullName || fbUser.displayName || document.body?.dataset?.userName || '',
        role: document.body?.dataset?.userRole || 'BAC Member',
        department: document.body?.dataset?.userDept || 'BAC',
      };
    }
    return {
      full_name: document.body?.dataset?.userName || '',
      role: document.body?.dataset?.userRole || 'BAC Member',
      department: document.body?.dataset?.userDept || 'BAC',
    };
  }

  // Own Requisition Submission & Self-Service Tracker
  function isOwnSubmission(req) {
    if (!req) return false;
    const u = resolveCurrentUserObj();
    const authUid = String(window.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || u.uid || '').trim();
    const reqOwnerUid = String(req.ownerUid || '').trim();
    if (authUid && reqOwnerUid) return authUid === reqOwnerUid;

    const currentEmail = String(u.email || '').trim().toLowerCase();
    const reqEmail = String(req.requestor_email || '').trim().toLowerCase();
    if (currentEmail && reqEmail) return currentEmail === reqEmail;

    if (u.id != null && req.created_by_id != null && String(u.id) === String(req.created_by_id)) {
      return true;
    }

    const currentName = String(u.full_name || u.name || '').trim().toLowerCase();
    const reqName = String(req.requestor || '').trim().toLowerCase();
    return Boolean(currentName && reqName && currentName === reqName);
  }

  function classifyOwnBucket(req) {
    if (!req) return 'pending';
    if (Store.isReturnedOrDisapprovedReq?.(req)) return 'returned';
    if (req.status === 'Approved' || req.status === 'Completed') return 'approved';
    if (req.status === 'Returned' || req.status === 'Disapproved' || req.status === 'Cancelled') {
      return 'returned';
    }
    return 'pending';
  }

  function createApproverItemRowElement() {
    const tr = document.createElement('tr');
    tr.className = 'item-row';
    tr.innerHTML = `
      <td><textarea class="item-desc" rows="1" placeholder="e.g., Bond Paper A4 / Conductor Wire" required></textarea></td>
      <td><input type="text" class="item-unit" placeholder="ream / pc / box" required /></td>
      <td><input type="number" class="item-qty" min="1" value="1" required /></td>
      <td><input type="number" class="item-cost" min="0" step="0.01" value="0.00" required /></td>
      <td><textarea class="item-remarks" rows="1" placeholder="Optional note"></textarea></td>
      <td class="item-subtotal">₱0.00</td>
      <td><button type="button" class="btn-remove-row" title="Remove row">&times;</button></td>
    `;
    return tr;
  }

  function recalcApproverTotals() {
    if (!approverItemsBody) return;
    let total = 0;
    approverItemsBody.querySelectorAll('.item-row').forEach((row) => {
      const qty = Number(row.querySelector('.item-qty')?.value || 0);
      const cost = Number(row.querySelector('.item-cost')?.value || 0);
      const sub = Math.max(0, qty) * Math.max(0, cost);
      total += sub;
      const cell = row.querySelector('.item-subtotal');
      if (cell) cell.textContent = formatPeso(sub);
    });
    if (approverReqGrandTotal) approverReqGrandTotal.textContent = formatPeso(total);
  }

  const approverAutoItemRows =
    approverItemsBody && Store.attachAutoAddItemRows
      ? Store.attachAutoAddItemRows(approverItemsBody, createApproverItemRowElement, recalcApproverTotals)
      : null;

  function updateCreateLiveSigPreview() {
    const typedName = (approverReqName?.value || resolveCurrentUserObj().full_name || 'STAFF REQUESTOR').trim();
    if (approverLiveReqSigPreviewName) {
      approverLiveReqSigPreviewName.textContent = typedName.toUpperCase();
    }
    if (approverLiveReqSigPreviewImg && approverReqSigPad) {
      const url = approverReqSigPad.toDataURL();
      if (url && !approverReqSigPad.isEmpty()) {
        approverLiveReqSigPreviewImg.src = url;
        approverLiveReqSigPreviewImg.classList.remove('hidden');
      } else {
        approverLiveReqSigPreviewImg.removeAttribute('src');
        approverLiveReqSigPreviewImg.classList.add('hidden');
      }
    }
  }

  function createLivePad(canvasEl, onUpdate) {
    const pad = Store.createSignaturePad(canvasEl, () => onUpdate?.());
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        onUpdate?.();
      });
    };
    ['pointerdown', 'pointermove', 'pointerup', 'mouseup', 'touchend'].forEach((evt) => {
      canvasEl.addEventListener(evt, schedule, { passive: true });
    });
    return pad;
  }

  function ensureCreateSigPad() {
    if (!approverReqSigCanvas || approverReqSigPad) return;
    approverReqSigPad = createLivePad(approverReqSigCanvas, updateCreateLiveSigPreview);
    updateCreateLiveSigPreview();
  }

  function formatAbstractRoleSummary(u) {
    const primary = String(u?.role || 'BAC Member').trim();
    const sec = String(u?.secondary_role || u?.secondaryRole || '').trim();
    if (sec && sec.toLowerCase() !== primary.toLowerCase() && sec.toLowerCase() !== 'requestor') {
      return `${primary} / ${sec}`;
    }
    return primary;
  }

  function selectDepartmentOption(selectEl, deptValue) {
    if (!selectEl) return;
    const dept = String(deptValue || '').trim();
    if (!dept) {
      selectEl.value = '';
      return;
    }
    const opts = Array.from(selectEl.options || []);
    const lowerDept = dept.toLowerCase();
    const deptCode = dept.split(/[\s(]/)[0].trim().toLowerCase();
    let match =
      opts.find((o) => o.value === dept) ||
      opts.find((o) => o.value.toLowerCase() === lowerDept) ||
      opts.find((o) => o.value.toLowerCase().startsWith(lowerDept)) ||
      (deptCode
        ? opts.find((o) => {
            const optCode = o.value.split(/[\s(]/)[0].trim().toLowerCase();
            return optCode && optCode === deptCode;
          })
        : null);
    if (!match) {
      const opt = document.createElement('option');
      opt.value = dept;
      opt.textContent = dept;
      selectEl.appendChild(opt);
      match = opt;
    }
    selectEl.value = match.value;
  }

  function loadCreateIdentityFields(forceUpdate = false) {
    const u = resolveCurrentUserObj();
    const fullName = String(u.full_name || u.name || '').trim();
    const roleLabel = formatAbstractRoleSummary(u);
    const dept = String(u.department || '').trim();
    if (approverReqName && (forceUpdate || !approverReqName.value.trim()) && fullName) {
      approverReqName.value = fullName;
    }
    if (approverReqRole && (forceUpdate || !approverReqRole.value.trim()) && roleLabel) {
      approverReqRole.value = roleLabel;
    }
    if (approverReqDept && (forceUpdate || !approverReqDept.value) && dept) {
      selectDepartmentOption(approverReqDept, dept);
    }
    updateCreateLiveSigPreview();
  }

  let bacDraftControls = null;

  function resetApproverReqForm() {
    editingOwnReqId = null;
    bacDraftControls?.clearActiveDraft?.();
    if (approverReqForm) approverReqForm.reset();
    if (approverItemsBody) {
      approverItemsBody.innerHTML = '';
      approverItemsBody.appendChild(createApproverItemRowElement());
      approverAutoItemRows?.syncRowRequiredAttrs();
    }
    recalcApproverTotals();
    approverReqSigPad?.clear();
    loadCreateIdentityFields(true);
    if (createReqFormTitle) createReqFormTitle.textContent = 'Create Requisition Form';
    const submitBtn = approverReqForm?.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.setAttribute('aria-label', 'Submit');
      submitBtn.setAttribute('title', 'Submit');
    }
  }

  function startOwnEditReq(reqId) {
    const req = Store.getRequisitionById(reqId);
    if (!req || (req.status !== 'Returned' && req.status !== 'Disapproved')) return;
    editingOwnReqId = req.id;
    if (approverReqName) approverReqName.value = req.requestor || '';
    if (approverReqRole) {
      approverReqRole.value = req.requestor_role || req.submitted_by_role || formatAbstractRoleSummary(resolveCurrentUserObj());
    }
    selectDepartmentOption(approverReqDept, req.department || '');
    if (approverReqPurpose) approverReqPurpose.value = req.purpose || '';
    if (approverItemsBody) {
      approverItemsBody.innerHTML = '';
      const items = Array.isArray(req.items) && req.items.length ? req.items : [{}];
      items.forEach((it) => {
        const tr = createApproverItemRowElement();
        tr.querySelector('.item-desc').value = it.description || '';
        tr.querySelector('.item-unit').value = it.unit || '';
        tr.querySelector('.item-qty').value = it.qty ?? 1;
        tr.querySelector('.item-cost').value = Number(it.est_unit_cost || 0).toFixed(2);
        tr.querySelector('.item-remarks').value = it.remarks || '';
        approverItemsBody.appendChild(tr);
      });
      approverAutoItemRows?.syncRowRequiredAttrs();
    }
    recalcApproverTotals();
    approverReqSigPad?.clear();
    updateCreateLiveSigPreview();
    switchView('create');
    if (createReqFormTitle) {
      createReqFormTitle.textContent = `Revise & Resubmit ${req.rf_control_no}`;
    }
    showBanner(
      approverReqBanner,
      `Editing ${req.rf_control_no} (${req.status}). Review items and affix your live e-signature to resubmit.`
    );
  }

  function renderOwnRequisitionTracker(reqsList) {
    const reqs = reqsList || Store.getRequisitions();
    const allOwn = reqs.filter(isOwnSubmission);
    const pendingList = allOwn.filter((r) => classifyOwnBucket(r) === 'pending');
    const returnedList = allOwn.filter((r) => classifyOwnBucket(r) === 'returned');
    const approvedList = allOwn.filter((r) => classifyOwnBucket(r) === 'approved');

    if (myPendingBadge) myPendingBadge.textContent = pendingList.length;
    if (myReturnedBadge) myReturnedBadge.textContent = returnedList.length;
    if (myApprovedBadge) myApprovedBadge.textContent = approvedList.length;
    if (reqHistoryBadge) reqHistoryBadge.textContent = allOwn.length;

    const hasOwnReqs = allOwn.length > 0;
    const ownViews = ['my-pending', 'my-returned', 'my-approved', 'req-history'];
    ownViews.forEach((v) => {
      document.querySelectorAll(`.req-top-tab[data-view="${v}"]`).forEach((tab) => {
        tab.classList.toggle('hidden', !hasOwnReqs);
      });
    });

    const topTrackerBtn = document.getElementById('openTopTrackerBtn');
    const topTrackerCount = document.getElementById('topTrackerCount');
    if (topTrackerCount) topTrackerCount.textContent = allOwn.length;
    if (topTrackerBtn) {
      topTrackerBtn.classList.toggle('hidden', !hasOwnReqs);
    }

    if (!hasOwnReqs && [...ownViews, 'live-tracker'].includes(activeView)) {
      switchView('form');
    } else if (activeView === 'live-tracker') {
      window.LeyecoReqTracker?.refreshInline?.();
    }

    if (!reqHistoryTableBody) return;

    const filterVal = reqHistoryFilter?.value || 'all';
    const q = (reqHistorySearch?.value || '').trim().toLowerCase();
    const bucketList =
      filterVal === 'pending'
        ? pendingList
        : filterVal === 'returned'
          ? returnedList
          : filterVal === 'approved'
            ? approvedList
            : allOwn;

    const filtered = bucketList.filter((r) => {
      if (!q) return true;
      return `${r.rf_control_no} ${r.requestor} ${r.department} ${r.purpose} ${r.current_stage} ${r.status}`
        .toLowerCase()
        .includes(q);
    });

    if (Store.isLoadingInitialData?.() && !q && Store.buildSkeletonRowsHtml) {
      reqHistoryTableBody.innerHTML = Store.buildSkeletonRowsHtml(6, 4);
      return;
    }

    if (!filtered.length) {
      reqHistoryTableBody.innerHTML = Store.buildFriendlyEmptyRowHtml
        ? Store.buildFriendlyEmptyRowHtml({
            colSpan: 6,
            title: q ? 'No matching requisitions' : 'No requisitions in this view',
            subtitle: q
              ? 'Try clearing or adjusting your search query.'
              : 'Your submitted requisitions will appear here automatically.',
            icon: q ? 'search' : 'inbox',
          })
        : '<tr><td colspan="6" class="empty-cell">No submitted requisitions found under this view.</td></tr>';
      return;
    }

    reqHistoryTableBody.innerHTML = filtered
      .map((req) => {
        const sigs = Object.values(req.signatories || {}).filter((s) => s && s.signature_data_url).length;
        const bucket = classifyOwnBucket(req);
        const badgeCls = bucket === 'approved' ? 'success' : bucket === 'returned' ? 'danger' : 'warn';
        const canResubmit = req.status === 'Returned' || req.status === 'Disapproved';
        const canCancel = req.status === 'Pending Approval' || req.status === 'Returned' || req.status === 'Disapproved';

        return `
          <tr class="smart-click-row" data-preview-row-id="${req.id}" tabindex="0" role="button" aria-label="View ${escapeHtml(req.rf_control_no)}">
            <td>
              <strong>${escapeHtml(req.rf_control_no)}</strong>
              <div><small style="color:var(--text-muted);">${escapeHtml(req.date || '')}</small></div>
            </td>
            <td>
              <div>${escapeHtml(req.purpose || '')}</div>
              <small style="color:var(--text-muted);">${escapeHtml(req.department || '')}</small>
            </td>
            <td><span class="stage-pill">${escapeHtml(req.current_stage || '')}</span></td>
            <td><strong>${escapeHtml(formatPeso(Store.computeRequisitionTotal(req)))}</strong></td>
            <td>
              <span class="role-pill-badge ${badgeCls}">${escapeHtml(req.status)}</span>
              <div><small style="color:var(--text-muted);">${sigs} / 6 Signatures</small></div>
            </td>
            <td>
              <div class="action-group">
                <button
                  type="button"
                  class="decision-icon-btn btn-view-icon bac-icon-sky"
                  data-preview-fm-id="${req.id}"
                  aria-label="Inspect Requisition Form"
                  title="Inspect Requisition Form"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                    <circle cx="12" cy="12" r="3"></circle>
                  </svg>
                </button>
                ${
                  canResubmit
                    ? `<button type="button" class="btn-edit-icon" data-edit-own-req-id="${req.id}" aria-label="Revise &amp; Resubmit" title="Revise &amp; Resubmit"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg></button>`
                    : ''
                }
                ${
                  canCancel
                    ? `<button type="button" class="decision-icon-btn decision-icon-danger" data-cancel-own-req-id="${req.id}" aria-label="Withdraw Request" title="Withdraw Request"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg></button>`
                    : ''
                }
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  function switchView(nextView) {
    const aliasMap = {
      form: 'form',
      abstract: 'form',
      list: 'list',
      approvals: 'list',
      create: 'create',
      'my-pending': 'my-pending',
      pending: 'my-pending',
      'my-returned': 'my-returned',
      returned: 'my-returned',
      'my-approved': 'my-approved',
      approved: 'my-approved',
      'req-history': 'req-history',
      history: 'req-history',
      'live-tracker': 'live-tracker',
      tracker: 'live-tracker',
    };
    const normalized = aliasMap[nextView] || 'form';
    activeView = normalized;

    const isTracker = ['my-pending', 'my-returned', 'my-approved', 'req-history'].includes(normalized);
    bacFormView?.classList.toggle('hidden', normalized !== 'form');
    bacListView?.classList.toggle('hidden', normalized !== 'list');
    viewCreateRequisition?.classList.toggle('hidden', normalized !== 'create');
    viewMyTracker?.classList.toggle('hidden', !isTracker);
    viewLiveTracker?.classList.toggle('hidden', normalized !== 'live-tracker');
    const smartCardsEl = document.getElementById('bacAbstractSmartCards');
    if (smartCardsEl) smartCardsEl.classList.toggle('hidden', normalized === 'create');

    document.querySelectorAll('.req-top-tab[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === normalized);
    });

    if (normalized === 'create') {
      loadCreateIdentityFields();
      recalcApproverTotals();
      ensureCreateSigPad();
    } else if (normalized === 'form') {
      requestAnimationFrame(() => ensureBacInlineSignPad());
    } else if (normalized === 'live-tracker') {
      window.LeyecoReqTracker?.mountInline?.(
        liveTrackerMount,
        () => Store.getRequisitions().filter(isOwnSubmission),
        {
          onInspect: (reqId) => {
            const target = Store.getRequisitionById(reqId);
            if (target && renderFmForm && fmPreviewContainer) {
              activeFmReqId = target.id;
              renderFmForm(fmPreviewContainer, target);
              fmPreviewModal?.classList.remove('hidden');
            }
          },
          onCreateNew: () => switchView('create'),
        }
      );
    } else if (isTracker) {
      if (viewMyTracker) viewMyTracker.dataset.cardTone = normalized;
      const titleMap = {
        'my-pending': 'Pending Approval',
        'my-returned': 'Returned',
        'my-approved': 'Approved',
        'req-history': 'Requisition History',
      };
      const filterMap = {
        'my-pending': 'pending',
        'my-returned': 'returned',
        'my-approved': 'approved',
        'req-history': 'all',
      };
      if (myTrackerTitle) myTrackerTitle.textContent = titleMap[normalized] || 'Requisition History';
      if (reqHistoryFilter) reqHistoryFilter.value = filterMap[normalized] || 'all';
      renderOwnRequisitionTracker();
    }
  }

  document.querySelectorAll('.req-top-tab[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
    });
  });

  bacReqSelect?.addEventListener('change', () => {
    selectedReqNo = bacReqSelect.value || null;
    hideBanner(bacMessage);
    renderWorkspace();
  });

  bacListSearch?.addEventListener('input', () => {
    renderRequisitionsTable(Store.getRequisitions());
  });

  bacReqTableBody?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-open-bac-req]');
    const openRow = !e.target.closest('button, a, input, select, textarea')
      ? e.target.closest('tr[data-open-bac-row]')
      : null;
    const targetNo = openBtn?.getAttribute('data-open-bac-req') || openRow?.getAttribute('data-open-bac-row');
    if (!targetNo) return;
    selectedReqNo = targetNo;
    hideBanner(bacMessage);
    switchView('form');
    renderWorkspace();
  });

  bacReqTableBody?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target?.closest?.('tr[data-open-bac-row]');
    if (!row || e.target !== row) return;
    e.preventDefault();
    selectedReqNo = row.getAttribute('data-open-bac-row');
    hideBanner(bacMessage);
    switchView('form');
    renderWorkspace();
  });

  // Collect inline form patch from current BAC Abstract DOM inputs
  function collectBacInlinePatch() {
    if (!bacFormPreviewContainer) return null;
    const req = getSelectedRequisition();
    const currentAbstract = req ? Store.buildMergedBacAbstract(req) : null;
    if (!currentAbstract) return null;

    const getMeta = (field) =>
      bacFormPreviewContainer.querySelector(`[data-bac-meta="${field}"]`)?.value ?? '';

    const supCols = currentAbstract.suppliers || [];
    const abstractSuppliers = supCols.map((sup, sIdx) => {
      const nameInp = bacFormPreviewContainer.querySelector(
        `[data-bac-sup-idx="${sIdx}"][data-bac-sup-field="name"]`
      );
      const addrInp = bacFormPreviewContainer.querySelector(
        `[data-bac-sup-idx="${sIdx}"][data-bac-sup-field="address"]`
      );
      return {
        name: nameInp ? nameInp.value : sup.name || '',
        address: addrInp ? addrInp.value : sup.address || '',
      };
    });

    const quoteMatrix = (currentAbstract.items || []).map((it, itemIdx) =>
      abstractSuppliers.map((_, sIdx) => {
        const prevQuote = it.quotes?.[sIdx] || {};
        const upInp = bacFormPreviewContainer.querySelector(
          `[data-bac-item-idx="${itemIdx}"][data-bac-sup-idx="${sIdx}"][data-bac-quote-field="unitPrice"]`
        );
        const brInp = bacFormPreviewContainer.querySelector(
          `[data-bac-item-idx="${itemIdx}"][data-bac-sup-idx="${sIdx}"][data-bac-quote-field="brand"]`
        );
        return {
          unitPrice: upInp ? upInp.value : prevQuote.unitPrice ?? '',
          brand: brInp ? brInp.value : prevQuote.brand ?? '',
          isWinner: Boolean(prevQuote.isWinner),
        };
      })
    );

    return {
      canvassProposalNo: getMeta('canvassProposalNo'),
      abstractNo: getMeta('abstractNo'),
      fundSource: getMeta('fundSource'),
      venue: getMeta('venue'),
      dateOpening: getMeta('dateOpening'),
      remarks: getMeta('remarks'),
      abstractSuppliers,
      quoteMatrix,
    };
  }

  // Recompute Amount & Grand Totals live while typing inside Unit Price
  function recomputeDomQuoteTotalsFromInputs() {
    const req = getSelectedRequisition();
    if (!req || !bacFormPreviewContainer) return;
    const current = Store.buildMergedBacAbstract(req);
    if (!current) return;

    const fmt = (n) =>
      Number(n || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    const supCount = (current.suppliers || []).length;
    const grandTotals = Array.from({ length: supCount }, () => 0);

    (current.items || []).forEach((it, itemIdx) => {
      const qty = Number(it.qty || 0);
      for (let sIdx = 0; sIdx < supCount; sIdx++) {
        const upInp = bacFormPreviewContainer.querySelector(
          `[data-bac-item-idx="${itemIdx}"][data-bac-sup-idx="${sIdx}"][data-bac-quote-field="unitPrice"]`
        );
        const up = Number(upInp ? upInp.value : it.quotes?.[sIdx]?.unitPrice || 0);
        const validUp = Number.isFinite(up) && up > 0 ? up : 0;
        const amt = Math.round(qty * validUp * 100) / 100;
        grandTotals[sIdx] += amt;

        const amtBtn = bacFormPreviewContainer.querySelector(
          `[data-bac-amt-cell="${itemIdx}-${sIdx}"] [data-bac-win-item]`
        );
        if (amtBtn) {
          const wasWinner = Boolean(it.quotes?.[sIdx]?.isWinner);
          amtBtn.textContent = amt > 0 ? `${fmt(amt)}${wasWinner ? ' *' : ''}` : '—';
        }
      }
    });

    grandTotals.forEach((gt, sIdx) => {
      const gtCell = bacFormPreviewContainer.querySelector(`[data-bac-gt-sup="${sIdx}"]`);
      if (gtCell) {
        gtCell.textContent = gt > 0 ? fmt(gt) : '';
      }
    });
  }

  function scheduleBacInlineSave(immediate = false) {
    const req = getSelectedRequisition();
    if (!req) return;
    setSaveStatus('saving');
    clearTimeout(saveTimer);
    const runSave = () => {
      const patch = collectBacInlinePatch();
      if (!patch) return;
      Store.saveBacAbstractDraft?.(req.rf_control_no, patch);
      setSaveStatus('saved');
      renderRequisitionsTable(Store.getRequisitions());
    };
    if (immediate) {
      runSave();
    } else {
      saveTimer = setTimeout(runSave, 260);
    }
  }

  bacFormPreviewContainer?.addEventListener('input', (e) => {
    const target = e.target;
    if (
      target.matches(
        '[data-bac-meta], [data-bac-sup-idx], [data-bac-item-idx][data-bac-quote-field]'
      )
    ) {
      if (target.matches('[data-bac-quote-field="unitPrice"]')) {
        recomputeDomQuoteTotalsFromInputs();
      }
      scheduleBacInlineSave(false);
    }
  });

  bacFormPreviewContainer?.addEventListener('change', (e) => {
    const target = e.target;
    if (
      target.matches(
        '[data-bac-meta], [data-bac-sup-idx], [data-bac-item-idx][data-bac-quote-field]'
      )
    ) {
      scheduleBacInlineSave(true);
    }
  });

  // Toggle winning supplier cell click & signatory box click
  bacFormPreviewContainer?.addEventListener('click', (e) => {
    const winBtn = e.target.closest('[data-bac-win-item][data-bac-win-sup]');
    if (winBtn) {
      const req = getSelectedRequisition();
      if (!req) return;
      // Flush pending inline edits before toggling winner
      const patch = collectBacInlinePatch();
      if (patch) Store.saveBacAbstractDraft?.(req.rf_control_no, patch);

      const itemIdx = Number(winBtn.getAttribute('data-bac-win-item'));
      const supIdx = Number(winBtn.getAttribute('data-bac-win-sup'));
      Store.toggleBacAbstractWinner?.(req.rf_control_no, itemIdx, supIdx);
      renderWorkspace();
      setSaveStatus('saved');
      return;
    }

    const sigBox = e.target.closest('[data-bac-sig-key]');
    if (sigBox) {
      openBacSignModal(sigBox.getAttribute('data-bac-sig-key'));
    }
  });

  // Add / Remove supplier column buttons
  bacAddSupplierBtn?.addEventListener('click', () => {
    const req = getSelectedRequisition();
    if (!req) return;
    const patch = collectBacInlinePatch();
    if (patch) Store.saveBacAbstractDraft?.(req.rf_control_no, patch);
    Store.addBacAbstractSupplier?.(req.rf_control_no);
    renderWorkspace();
    setSaveStatus('saved');
  });

  bacRemoveSupplierBtn?.addEventListener('click', () => {
    const req = getSelectedRequisition();
    if (!req) return;
    const patch = collectBacInlinePatch();
    if (patch) Store.saveBacAbstractDraft?.(req.rf_control_no, patch);
    Store.removeBacAbstractSupplier?.(req.rf_control_no);
    renderWorkspace();
    setSaveStatus('saved');
  });

  bacAutoLowestBtn?.addEventListener('click', () => {
    const req = getSelectedRequisition();
    if (!req) return;
    hideBanner(bacMessage);
    const patch = collectBacInlinePatch();
    if (patch) Store.saveBacAbstractDraft?.(req.rf_control_no, patch);
    const updated = Store.autoSelectLowestBidsForAbstract?.(req.rf_control_no);
    renderWorkspace();
    setSaveStatus('saved');
    if (updated) {
      const targetRef = updated.reqNo || req.rf_control_no;
      const hasAnyWinner = (updated.items || []).some((it) =>
        (it.quotes || []).some((q) => q && q.isWinner)
      );
      if (hasAnyWinner) {
        showBanner(
          bacMessage,
          `Lowest responsive bids highlighted in green and synced with ${targetRef}.`
        );
      } else {
        showBanner(
          bacMessage,
          `No supplier unit prices encoded yet for ${targetRef}. Enter prices first to auto-select the lowest bid.`,
          true
        );
      }
    }
  });

  printBacBtn?.addEventListener('click', () => {
    scheduleBacInlineSave(true);
    if (Store.triggerSmartPrint) {
      Store.triggerSmartPrint({
        targetSelector: '#bacFormPreviewContainer .bac-form-sheet',
        modalMode: false,
        orientation: 'landscape',
        fileName: `BAC-Abstract-${selectedReqNo || 'Sheet'}.pdf`,
      });
    } else {
      document.body.classList.remove('printing-fm-modal');
      window.print();
    }
  });

  // Self-service Requisition Form events
  approverAddItemBtn?.addEventListener('click', () => {
    approverAutoItemRows?.addBlankRow(true);
  });

  approverItemsBody?.addEventListener('input', recalcApproverTotals);
  approverReqName?.addEventListener('input', updateCreateLiveSigPreview);

  approverItemsBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-remove-row');
    if (!btn) return;
    const rows = approverItemsBody.querySelectorAll('.item-row');
    if (rows.length > 1) {
      btn.closest('.item-row')?.remove();
    } else {
      rows[0].querySelectorAll('input, textarea').forEach((inp) => {
        if (inp.classList.contains('item-qty')) inp.value = '1';
        else if (inp.classList.contains('item-cost')) inp.value = '0.00';
        else inp.value = '';
      });
    }
    approverAutoItemRows?.syncRowRequiredAttrs();
    recalcApproverTotals();
  });

  approverClearReqSigBtn?.addEventListener('click', () => {
    hideBanner(approverReqBanner);
    approverReqSigPad?.clear();
    updateCreateLiveSigPreview();
  });

  approverResetFormBtn?.addEventListener('click', () => {
    hideBanner(approverReqBanner);
    resetApproverReqForm();
  });

  bacDraftControls = Store.mountRequisitionDraftControls?.({
    formEl: approverReqForm,
    getDraftData: () => {
      const items = Array.from(approverItemsBody?.querySelectorAll('.item-row') || [])
        .map((row) => ({
          description: (row.querySelector('.item-desc')?.value || '').trim(),
          unit: (row.querySelector('.item-unit')?.value || '').trim(),
          qty: Number(row.querySelector('.item-qty')?.value || 1),
          est_unit_cost: Number(row.querySelector('.item-cost')?.value || 0),
          remarks: (row.querySelector('.item-remarks')?.value || '').trim(),
        }))
        .filter((it) => it.description || it.unit || it.est_unit_cost > 0 || it.remarks);
      return {
        requestorName: (approverReqName?.value || '').trim(),
        requestorRole: (approverReqRole?.value || '').trim(),
        department: (approverReqDept?.value || '').trim(),
        purpose: (approverReqPurpose?.value || '').trim(),
        items,
      };
    },
    applyDraftData: (draft) => {
      if (!draft) return;
      editingOwnReqId = null;
      if (approverReqName && draft.requestorName) approverReqName.value = draft.requestorName;
      if (approverReqRole && draft.requestorRole) approverReqRole.value = draft.requestorRole;
      if (approverReqDept && draft.department) selectDepartmentOption(approverReqDept, draft.department);
      if (approverReqPurpose) approverReqPurpose.value = draft.purpose || '';
      if (approverItemsBody) {
        approverItemsBody.innerHTML = '';
        const items = Array.isArray(draft.items) && draft.items.length ? draft.items : [{}];
        items.forEach((it) => {
          const tr = createApproverItemRowElement();
          tr.querySelector('.item-desc').value = it.description || '';
          tr.querySelector('.item-unit').value = it.unit || '';
          tr.querySelector('.item-qty').value = it.qty ?? 1;
          tr.querySelector('.item-cost').value = Number(it.est_unit_cost || 0).toFixed(2);
          tr.querySelector('.item-remarks').value = it.remarks || '';
          approverItemsBody.appendChild(tr);
        });
        approverAutoItemRows?.syncRowRequiredAttrs();
      }
      recalcApproverTotals();
      updateCreateLiveSigPreview();
    },
    onStatus: (msg, type) => {
      showBanner(approverReqBanner, msg, type === 'error');
    },
  });

  approverReqForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideBanner(approverReqBanner);

    const u = resolveCurrentUserObj();
    const requestorName = (approverReqName?.value || u.full_name || '').trim();
    const requestorRole = (approverReqRole?.value || formatAbstractRoleSummary(u)).trim();
    const department = (approverReqDept?.value || u.department || '').trim();
    const purpose = (approverReqPurpose?.value || '').trim();

    if (!requestorName || !requestorRole || !department || !purpose) {
      showBanner(approverReqBanner, 'Please fill in Name, Role, Department, and Purpose.', true);
      return;
    }

    const rows = Array.from(approverItemsBody?.querySelectorAll('.item-row') || []);
    const items = rows
      .map((row) => ({
        description: (row.querySelector('.item-desc')?.value || '').trim(),
        unit: (row.querySelector('.item-unit')?.value || '').trim() || 'pc',
        qty: Number(row.querySelector('.item-qty')?.value || 0),
        est_unit_cost: Number(row.querySelector('.item-cost')?.value || 0),
        remarks: (row.querySelector('.item-remarks')?.value || '').trim(),
      }))
      .filter((it) => it.description && it.qty > 0);

    if (!items.length) {
      showBanner(approverReqBanner, 'Please enter at least one valid requisition item.', true);
      return;
    }

    const submitBtn = approverReqForm?.querySelector?.('[type="submit"]') || null;
    if (submitBtn?.disabled) return;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
    }

    try {
      const signatureDataUrl = window.LeyecoUserPopover?.obtainActionSignature
        ? await window.LeyecoUserPopover.obtainActionSignature({
            actionLabel: 'submit Requisition Form',
            roleKey: u.role || 'BAC Secretary',
          })
        : Store.getCurrentUserSignatureState?.(u.role || 'BAC Secretary')?.specimenSignature || '';

      if (!signatureDataUrl) {
        return;
      }
      if (editingOwnReqId && (Store.resubmitRequisitionAsync || Store.resubmitRequisition)) {
        const updated = await (Store.resubmitRequisitionAsync
          ? Store.resubmitRequisitionAsync({
              reqId: editingOwnReqId,
              requestorName,
              requestorRole,
              department,
              purpose,
              items,
              signatureDataUrl,
            })
          : Store.resubmitRequisition({
              reqId: editingOwnReqId,
              requestorName,
              requestorRole,
              department,
              purpose,
              items,
              signatureDataUrl,
            }));
        if (!updated) {
          showBanner(approverReqBanner, 'Could not update requisition in Cloud Firestore. Please try again.', true);
          return;
        }
        resetApproverReqForm();
        selectedReqNo = updated.rf_control_no;
        activeFmReqId = updated.id;
        renderWorkspace();
        if (renderFmForm && fmPreviewContainer) {
          renderFmForm(fmPreviewContainer, updated);
          fmPreviewModal?.classList.remove('hidden');
        }
        showBanner(
          approverReqBanner,
          `${updated.rf_control_no} revised, re-signed, and resubmitted to Department Head!`
        );
        return;
      }

      const created = await (Store.createRequisitionAsync
        ? Store.createRequisitionAsync({
            requestorName,
            requestorRole,
            department,
            purpose,
            items,
            signatureDataUrl,
            submittedByRole: u.role || 'BAC Secretary',
          })
        : Store.createRequisition({
            requestorName,
            requestorRole,
            department,
            purpose,
            items,
            signatureDataUrl,
            submittedByRole: u.role || 'BAC Secretary',
          }));

      if (!created) {
        showBanner(approverReqBanner, 'Could not save requisition to Cloud Firestore. Please try again.', true);
        return;
      }
      bacDraftControls?.clearActiveDraftOnSubmit?.();
      resetApproverReqForm();
      selectedReqNo = created.rf_control_no;
      activeFmReqId = created.id;
      renderWorkspace();
      if (renderFmForm && fmPreviewContainer) {
        renderFmForm(fmPreviewContainer, created);
        fmPreviewModal?.classList.remove('hidden');
      }
      showBanner(
        approverReqBanner,
        `${created.rf_control_no} submitted! It is now auto-filled in BAC Abstract and tracked in Requisition History.`
      );
    } catch (err) {
      showBanner(approverReqBanner, err?.message || 'Failed to save requisition to Cloud Firestore. Please try again.', true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
      }
    }
  });

  reqHistorySearch?.addEventListener('input', () => renderOwnRequisitionTracker());
  reqHistoryFilter?.addEventListener('change', () => renderOwnRequisitionTracker());

  reqHistoryTableBody?.addEventListener('click', (e) => {
    const previewBtn = e.target.closest('[data-preview-fm-id]');
    if (previewBtn) {
      const req = Store.getRequisitionById(Number(previewBtn.getAttribute('data-preview-fm-id')));
      if (req && renderFmForm && fmPreviewContainer) {
        activeFmReqId = req.id;
        renderFmForm(fmPreviewContainer, req);
        fmPreviewModal?.classList.remove('hidden');
      }
      return;
    }

    const editBtn = e.target.closest('[data-edit-own-req-id]');
    if (editBtn) {
      startOwnEditReq(Number(editBtn.getAttribute('data-edit-own-req-id')));
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-own-req-id]');
    if (cancelBtn) {
      openBacCancelModal(Number(cancelBtn.getAttribute('data-cancel-own-req-id')));
      return;
    }

    if (!e.target.closest('button, a, input, select, textarea')) {
      const previewRow = e.target.closest('tr[data-preview-row-id]');
      if (previewRow) {
        const req = Store.getRequisitionById(Number(previewRow.getAttribute('data-preview-row-id')));
        if (req && renderFmForm && fmPreviewContainer) {
          activeFmReqId = req.id;
          renderFmForm(fmPreviewContainer, req);
          fmPreviewModal?.classList.remove('hidden');
        }
      }
    }
  });

  function ensureBacCancelModal() {
    let modal = document.getElementById('bacCancelReqModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'bacCancelReqModal';
    modal.className = 'modal-backdrop hidden';
    modal.innerHTML = `
      <div class="modal-card" style="max-width:440px;">
        <div class="modal-head">
          <h3 style="margin:0;">Withdraw Requisition</h3>
        </div>
        <div class="modal-body" style="padding:1rem 1.25rem;">
          <p id="bacCancelReqText" style="margin:0 0 1rem;line-height:1.5;">Are you sure you want to withdraw this requisition? Cancelled requisitions cannot be resubmitted.</p>
          <div style="display:flex;justify-content:flex-end;gap:0.6rem;">
            <button type="button" id="bacCancelReqDismissBtn" class="btn btn-outline">Keep Request</button>
            <button type="button" id="bacCancelReqConfirmBtn" class="btn btn-danger">Confirm Withdraw</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);
    const close = () => closeBacCancelModal();
    modal.querySelector('#bacCancelReqDismissBtn')?.addEventListener('click', close);
    bindSafeBackdropClose(modal, close);
    const confirmBtn = modal.querySelector('#bacCancelReqConfirmBtn');
    confirmBtn?.addEventListener('click', async () => {
      if (!pendingCancelReqId || confirmBtn.disabled) return;
      const targetId = pendingCancelReqId;
      const prevText = confirmBtn.textContent;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Withdrawing...';
      try {
        const cancelFn = Store.cancelRequisitionAsync || Store.cancelRequisition;
        const cancelled = await cancelFn?.({
          reqId: targetId,
          remarks: 'Withdrawn / cancelled by requestor via BAC Abstract Portal.',
        });
        if (!cancelled) {
          showBanner(bacMessage, 'Unable to cancel this requisition.', true);
          return;
        }
        closeBacCancelModal();
        renderWorkspace();
        showBanner(bacMessage, `${cancelled.rf_control_no} has been withdrawn and cancelled.`);
      } catch (err) {
        showBanner(bacMessage, err?.message || 'Failed to cancel requisition in Cloud Firestore. Please try again.', true);
      } finally {
        confirmBtn.disabled = false;
        confirmBtn.textContent = prevText;
      }
    });
    return modal;
  }

  function openBacCancelModal(reqId) {
    const req = Store.getRequisitionById(reqId);
    if (!req) return;
    if (!isOwnSubmission(req)) {
      showBanner(bacMessage, 'You do not have permission to cancel this requisition.', true);
      return;
    }
    pendingCancelReqId = req.id;
    const modal = ensureBacCancelModal();
    const textEl = modal.querySelector('#bacCancelReqText');
    if (textEl) {
      textEl.textContent = `Withdraw ${req.rf_control_no}? This marks the requisition as Cancelled and removes it from the approval queue.`;
    }
    modal.classList.remove('hidden');
  }

  function closeBacCancelModal() {
    pendingCancelReqId = null;
    document.getElementById('bacCancelReqModal')?.classList.add('hidden');
  }

  // Inspect Requisition Form Modal
  function closeFmModal() {
    fmPreviewModal?.classList.add('hidden');
    activeFmReqId = null;
    document.body.classList.remove('printing-fm-modal');
  }

  viewFmPur05Btn?.addEventListener('click', () => {
    const req = getSelectedRequisition();
    if (!req || !renderFmForm || !fmPreviewContainer) return;
    activeFmReqId = req.id;
    renderFmForm(fmPreviewContainer, req);
    fmPreviewModal?.classList.remove('hidden');
  });

  closeFmPreviewBtn?.addEventListener('click', closeFmModal);
  bindSafeBackdropClose(fmPreviewModal, closeFmModal);

  printFmPreviewBtn?.addEventListener('click', () => {
    if (Store.triggerSmartPrint) {
      Store.triggerSmartPrint({
        targetSelector: '#fmPreviewContainer .fm-pur-05-sheet',
        modalMode: true,
        orientation: 'portrait',
        fileName: `FM-PUR-05-${selectedReqNo || 'Preview'}.pdf`,
      });
    } else {
      document.body.classList.add('printing-fm-modal');
      window.addEventListener(
        'afterprint',
        () => {
          document.body.classList.remove('printing-fm-modal');
        },
        { once: true }
      );
      window.print();
    }
  });

  // BAC Committee Signatory Slots & Live Signature Pads (Inline Card + Modal)
  function mapRoleStringToBacSlot(roleStr) {
    const r = String(roleStr || '').trim().toLowerCase();
    if (!r) return null;
    if (r.includes('secretary') || r.includes('canvas')) return 'prepared_by';
    if (r.includes('vice')) return 'bac_vice_chair';
    if (r.includes('chair')) return 'bac_chair';
    if (r.includes('member 2') || r.includes('member2') || r === 'bac_member_2') return 'bac_member_2';
    if (r.includes('member 3') || r.includes('member3') || r === 'bac_member_3') return 'bac_member_3';
    if (r.includes('member')) return 'bac_member_1';
    return null;
  }

  function getUserBacSlotKeys() {
    const u = resolveCurrentUserObj();
    const slots = [];
    const primarySlot = mapRoleStringToBacSlot(u.role || u.primaryRole);
    const secondarySlot = mapRoleStringToBacSlot(u.secondary_role || u.secondaryRole);
    if (primarySlot) slots.push(primarySlot);
    if (secondarySlot && !slots.includes(secondarySlot)) slots.push(secondarySlot);
    return slots;
  }

  function getDefaultSlotKeyForCurrentUser() {
    const slots = getUserBacSlotKeys();
    return slots[0] || 'bac_member_1';
  }

  function updateBacSelfApprovalUiState(req) {
    const blocked = Boolean(req && Store.isSelfApprovalBlocked?.(req));
    if (submitBacInlineSignBtn) submitBacInlineSignBtn.disabled = blocked;
    if (openBacSignBtn) openBacSignBtn.disabled = blocked;
    if (bacBottomSigSection) {
      let notice = bacBottomSigSection.querySelector('#bacSelfApprovalNotice');
      if (!notice) {
        notice = document.createElement('div');
        notice.id = 'bacSelfApprovalNotice';
        notice.className = 'alert-banner is-error hidden no-print';
        notice.style.marginBottom = '0.75rem';
        bacBottomSigSection.prepend(notice);
      }
      if (blocked) {
        notice.innerHTML = `<strong>Self-Approval Disabled:</strong> You are the requestor of <strong>${escapeHtml(req.rf_control_no)}</strong>. Another authorized BAC signatory or Admin must sign this Abstract of Bids.`;
        notice.classList.remove('hidden');
      } else {
        notice.classList.add('hidden');
      }
    }
    return blocked;
  }

  function getBacSignatorySlots() {
    return (
      Store.BAC_ABSTRACT_SIGNATORIES || [
        { key: 'prepared_by', caption: 'Prepared by:', defaultName: '', defaultRole: 'BAC Secretary' },
        { key: 'bac_member_1', caption: 'Certified Correct:', defaultName: '', defaultRole: 'BAC Member' },
        { key: 'bac_member_2', caption: '', defaultName: '', defaultRole: 'BAC Member' },
        { key: 'bac_member_3', caption: '', defaultName: '', defaultRole: 'BAC Member' },
        { key: 'bac_vice_chair', caption: '', defaultName: '', defaultRole: 'BAC Vice-Chairperson' },
        { key: 'bac_chair', caption: '', defaultName: '', defaultRole: 'BAC Chairperson' },
      ]
    );
  }

  function buildSignSlotOptionsHtml(merged) {
    const slots = getBacSignatorySlots();
    return slots
      .map((slot) => {
        const sig = merged?.signatories?.[slot.key];
        const signedMark = sig?.signature_data_url ? ' ✓' : '';
        const label = [sig?.name || slot.defaultName, slot.defaultRole].filter(Boolean).join(' — ');
        return `<option value="${escapeHtml(slot.key)}">${escapeHtml(label)}${signedMark}</option>`;
      })
      .join('');
  }

  function resolveSignatoryMetaForKey(slotKey) {
    const ownSlots = getUserBacSlotKeys();
    const ownSlotKey = ownSlots[0] || 'bac_member_1';
    const key = slotKey || ownSlotKey;
    const slots = getBacSignatorySlots();
    const slot = slots.find((s) => s.key === key) || slots[0];
    const req = getSelectedRequisition();
    const merged = req ? Store.buildMergedBacAbstract(req) : null;
    const existing = merged?.signatories?.[key];
    const u = resolveCurrentUserObj();
    const sigState = Store.getCurrentUserSignatureState?.();
    const signedInName = String(u.full_name || u.fullName || u.name || sigState?.fullName || '').trim();
    const resolvedName =
      ownSlots.includes(key) && signedInName
        ? signedInName
        : existing?.name || signedInName || slot?.defaultName || slot?.defaultRole || 'BAC Signatory';
    return {
      key,
      name: resolvedName,
      roleLabel: existing?.roleLabel || slot?.defaultRole || 'BAC Secretary',
    };
  }

  function updateBacInlineSigPreview() {
    const meta = resolveSignatoryMetaForKey(getDefaultSlotKeyForCurrentUser());
    if (bacInlineSignPreviewName) {
      bacInlineSignPreviewName.textContent = String(meta.name || '').toUpperCase();
    }
    if (bacInlineSignPreviewRole) {
      bacInlineSignPreviewRole.textContent = meta.roleLabel || 'Signature Over Printed Name';
    }
    if (bacInlineSignPreviewImg && bacInlineSignPad) {
      const url = bacInlineSignPad.toDataURL();
      if (url && !bacInlineSignPad.isEmpty()) {
        bacInlineSignPreviewImg.src = url;
        bacInlineSignPreviewImg.classList.remove('hidden');
      } else {
        bacInlineSignPreviewImg.removeAttribute('src');
        bacInlineSignPreviewImg.classList.add('hidden');
      }
    }
  }

  function ensureBacInlineSignPad() {
    if (!bacInlineSignCanvas || !bacBottomSigSection) return;
    if (!bacInlineSignPad) {
      bacInlineSignPad = createLivePad(bacInlineSignCanvas, updateBacInlineSigPreview);
    } else if (bacInlineSignPad.isEmpty() || bacInlineSignCanvas.width === 0) {
      bacInlineSignPad.resize();
    }
    updateBacInlineSigPreview();
  }

  window.addEventListener('resize', () => {
    if (bacInlineSignPad?.isEmpty()) bacInlineSignPad.resize();
    if (approverReqSigPad?.isEmpty()) approverReqSigPad.resize();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('bacCancelReqModal')?.classList.contains('hidden')) {
      closeBacCancelModal();
    } else if (liveSignModal && !liveSignModal.classList.contains('hidden')) {
      closeLiveSignModal();
    } else if (fmPreviewModal && !fmPreviewModal.classList.contains('hidden')) {
      closeFmModal();
    }
  });

  clearBacInlineSignBtn?.addEventListener('click', () => {
    hideBanner(bacInlineSigBanner);
    bacInlineSignPad?.clear();
    updateBacInlineSigPreview();
  });

  async function signBacAbstractWithSignature(slotKey, signatureDataUrl, feedbackBannerEl, triggerBtn) {
    if (isSigningAbstract || !signatureDataUrl) return;
    const req = getSelectedRequisition();
    if (!req) return;
    isSigningAbstract = true;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const patch = collectBacInlinePatch() || {};
      const meta = resolveSignatoryMetaForKey(slotKey || getDefaultSlotKeyForCurrentUser());
      const nowLabel = Store.formatNow ? Store.formatNow() : new Date().toLocaleString();

      patch.abstractSignatories = {
        [meta.key]: {
          key: meta.key,
          name: meta.name,
          roleLabel: meta.roleLabel,
          signature_data_url: signatureDataUrl,
          signed_at: nowLabel,
        },
      };

      const saveAbsFn = Store.saveBacAbstractDraftAsync || Store.saveBacAbstractDraft;
      await saveAbsFn(req.rf_control_no, patch);
      Store.notifyRequestorBacSigned?.({
        rfControlNo: req.rf_control_no,
        signerName: meta.name,
        signerRole: meta.roleLabel,
        formLabel: 'Abstract of Bids',
      });
      closeLiveSignModal();
      bacInlineSignPad?.clear();
      renderWorkspace();
      if (feedbackBannerEl) {
        showBanner(feedbackBannerEl, `Signature submitted for ${meta.name} (${meta.roleLabel}).`);
      }
    } catch (err) {
      if (feedbackBannerEl) {
        showBanner(feedbackBannerEl, err?.message || 'Failed to save signature to Cloud Firestore. Please try again.', true);
      }
    } finally {
      isSigningAbstract = false;
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  submitBacInlineSignBtn?.addEventListener('click', async () => {
    if (isSigningAbstract || submitBacInlineSignBtn.disabled) return;
    hideBanner(bacInlineSigBanner);
    const req = getSelectedRequisition();
    if (!req) return;
    if (Store.isSelfApprovalBlocked?.(req)) {
      showBanner(
        bacInlineSigBanner,
        'Self-approval is disabled. Another authorized BAC signatory or Admin must sign this Abstract.',
        true
      );
      return;
    }
    isSigningAbstract = true;
    submitBacInlineSignBtn.disabled = true;
    submitBacInlineSignBtn.classList.add('is-loading');
    let signatureDataUrl = '';
    try {
      signatureDataUrl = window.LeyecoUserPopover?.obtainActionSignature
        ? await window.LeyecoUserPopover.obtainActionSignature({
            actionLabel: 'sign the BAC Abstract',
          })
        : Store.getCurrentUserSignatureState?.()?.specimenSignature || '';
    } finally {
      isSigningAbstract = false;
      if (!signatureDataUrl) {
        submitBacInlineSignBtn.disabled = false;
        submitBacInlineSignBtn.classList.remove('is-loading');
      }
    }
    if (!signatureDataUrl) return;
    try {
      await signBacAbstractWithSignature(
        getDefaultSlotKeyForCurrentUser(),
        signatureDataUrl,
        bacInlineSigBanner,
        submitBacInlineSignBtn
      );
    } finally {
      submitBacInlineSignBtn.classList.remove('is-loading');
    }
  });

  function populateSignSlotOptions(preferredKey) {
    if (!bacSignSlotSelect) return;
    const req = getSelectedRequisition();
    const merged = req ? Store.buildMergedBacAbstract(req) : null;
    const slots = getBacSignatorySlots();
    bacSignSlotSelect.innerHTML = buildSignSlotOptionsHtml(merged);

    if (preferredKey && slots.some((s) => s.key === preferredKey)) {
      bacSignSlotSelect.value = preferredKey;
    } else {
      bacSignSlotSelect.value = getDefaultSlotKeyForCurrentUser();
    }
  }

  function resolveSelectedSignatoryMeta() {
    return resolveSignatoryMetaForKey(bacSignSlotSelect?.value);
  }

  function updateLiveSigPreview() {
    const meta = resolveSelectedSignatoryMeta();
    if (liveSignPreviewName) {
      liveSignPreviewName.textContent = String(meta.name || '').toUpperCase();
    }
    if (liveSignPreviewRole) {
      liveSignPreviewRole.textContent = meta.roleLabel || 'Signature Over Printed Name';
    }
    if (liveSignPreviewImg && liveSignPad) {
      const url = liveSignPad.toDataURL();
      if (url && !liveSignPad.isEmpty()) {
        liveSignPreviewImg.src = url;
        liveSignPreviewImg.classList.remove('hidden');
      } else {
        liveSignPreviewImg.removeAttribute('src');
        liveSignPreviewImg.classList.add('hidden');
      }
    }
  }

  function ensureLiveSignPad() {
    if (!liveSignCanvas) return;
    if (!liveSignPad) {
      liveSignPad = createLivePad(liveSignCanvas, updateLiveSigPreview);
    }
    liveSignPad.clear();
    updateLiveSigPreview();
  }

  function closeLiveSignModal() {
    liveSignModal?.classList.add('hidden');
    hideBanner(liveSignMessage);
  }

  async function openBacSignModal(preferredKey) {
    if (isSigningAbstract || openBacSignBtn?.disabled) return;
    const req = getSelectedRequisition();
    if (!req) return;
    if (Store.isSelfApprovalBlocked?.(req)) {
      showBanner(
        bacMessage,
        'Self-approval is disabled. Another authorized BAC signatory or Admin must sign this Abstract.',
        true
      );
      return;
    }
    const slots = getBacSignatorySlots();
    const targetSlotKey =
      preferredKey && slots.some((s) => s.key === preferredKey)
        ? preferredKey
        : getDefaultSlotKeyForCurrentUser();

    isSigningAbstract = true;
    if (openBacSignBtn) {
      openBacSignBtn.disabled = true;
      openBacSignBtn.classList.add('is-loading');
    }
    let signatureDataUrl = '';
    try {
      signatureDataUrl = window.LeyecoUserPopover?.obtainActionSignature
        ? await window.LeyecoUserPopover.obtainActionSignature({
            actionLabel: 'sign the BAC Abstract',
          })
        : Store.getCurrentUserSignatureState?.()?.specimenSignature || '';
    } finally {
      isSigningAbstract = false;
      if (!signatureDataUrl && openBacSignBtn) {
        openBacSignBtn.disabled = false;
        openBacSignBtn.classList.remove('is-loading');
      }
    }
    if (!signatureDataUrl) return;
    try {
      await signBacAbstractWithSignature(targetSlotKey, signatureDataUrl, bacMessage, openBacSignBtn);
    } finally {
      if (openBacSignBtn) openBacSignBtn.classList.remove('is-loading');
    }
  }

  openBacSignBtn?.addEventListener('click', () => openBacSignModal());

  bacSignSlotSelect?.addEventListener('change', () => {
    liveSignPad?.clear();
    updateLiveSigPreview();
  });

  clearLiveSigBtn?.addEventListener('click', () => {
    hideBanner(liveSignMessage);
    liveSignPad?.clear();
    updateLiveSigPreview();
  });

  cancelLiveSigBtn?.addEventListener('click', closeLiveSignModal);
  bindSafeBackdropClose(liveSignModal, closeLiveSignModal);

  confirmLiveSigBtn?.addEventListener('click', async () => {
    if (isSigningAbstract) return;
    const req = getSelectedRequisition();
    if (!req) return;
    if (Store.isSelfApprovalBlocked?.(req)) {
      showBanner(
        liveSignMessage,
        'Self-approval is disabled. Another authorized BAC signatory or Admin must sign this Abstract.',
        true
      );
      return;
    }
    if (!liveSignPad || liveSignPad.isEmpty()) {
      showBanner(liveSignMessage, 'Please draw a signature first before confirming.', true);
      return;
    }

    isSigningAbstract = true;
    confirmLiveSigBtn.disabled = true;
    confirmLiveSigBtn.classList.add('is-loading');
    try {
      if (
        Store.canRunSignatureMatchNow?.({ phase: 'action' }) &&
        !(await Store.verifyPadSignatureMatch(liveSignPad, {
          lockKey: 'bac_modal_sign',
          buttonEl: confirmLiveSigBtn,
          onMismatch: (msg) => showBanner(liveSignMessage, msg, true),
        }))
      ) {
        return;
      }

      const patch = collectBacInlinePatch() || {};
      const meta = resolveSelectedSignatoryMeta();
      const signatureDataUrl = liveSignPad.toDataURL();
      const nowLabel = Store.formatNow ? Store.formatNow() : new Date().toLocaleString();

      patch.abstractSignatories = {
        [meta.key]: {
          key: meta.key,
          name: meta.name,
          roleLabel: meta.roleLabel,
          signature_data_url: signatureDataUrl,
          signed_at: nowLabel,
        },
      };

      const saveAbsFn = Store.saveBacAbstractDraftAsync || Store.saveBacAbstractDraft;
      await saveAbsFn(req.rf_control_no, patch);
      Store.notifyRequestorBacSigned?.({
        rfControlNo: req.rf_control_no,
        signerName: meta.name,
        signerRole: meta.roleLabel,
        formLabel: 'Abstract of Bids',
      });
      closeLiveSignModal();
      renderWorkspace();
      showBanner(bacMessage, `E-signature affixed for ${meta.name} (${meta.roleLabel}).`);
    } catch (err) {
      showBanner(liveSignMessage, err?.message || 'Failed to save signature to Cloud Firestore. Please try again.', true);
    } finally {
      isSigningAbstract = false;
      confirmLiveSigBtn.disabled = false;
      confirmLiveSigBtn.classList.remove('is-loading');
    }
  });

  const handleAbstractIdentityUpdate = () => {
    if (!editingOwnReqId) loadCreateIdentityFields(true);
    renderWorkspace({ preserveInlineFocus: true });
  };
  window.addEventListener('leyeco:user-updated', handleAbstractIdentityUpdate);
  window.addEventListener('leyeco:firebase-auth-changed', handleAbstractIdentityUpdate);

  // Live Cross-Tab & Same-Tab Store Sync
  Store.subscribeToStorage?.(() => {
    bacDraftControls?.refresh?.();
    renderWorkspace({ checkNewArrival: true, preserveInlineFocus: true });
  });

  // Initial URL deep-link support
  const urlParams = new URLSearchParams(window.location.search || '');
  const refParam = urlParams.get('ref');
  const viewParam = urlParams.get('view');
  if (refParam) {
    selectedReqNo = refParam;
  }

  renderWorkspace();
  if (viewParam) {
    switchView(viewParam);
  } else {
    switchView('form');
  }
})();
