(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  const SIGNATORY_LAYOUT = [
    {
      slotKey: 'requested_by',
      stageName: 'Requestor',
      boxTitle: 'Requested by:',
      defaultRoleLabel: 'Name & Signature',
    },
    {
      slotKey: 'recommending_approval',
      stageName: 'Department Head',
      boxTitle: 'Recommending Approval:',
      defaultRoleLabel: 'Section Head/ Div. Head/Department Head',
    },
    {
      slotKey: 'inventory_checked',
      stageName: 'Warehouse Section Head',
      boxTitle: 'Inventory Checked:',
      defaultRoleLabel: 'Warehouse Head',
    },
    {
      slotKey: 'budget_approved',
      stageName: 'Budget Officer',
      boxTitle: 'Budget Approved:',
      defaultRoleLabel: 'Acctg. Div. Supervisor/Budget Officer',
    },
    {
      slotKey: 'checked_by',
      stageName: 'Auditor',
      boxTitle: 'Checked by:',
      defaultRoleLabel: 'Internal Auditor',
    },
    {
      slotKey: 'approved_by',
      stageName: 'General Manager',
      boxTitle: 'Approved By:',
      defaultRoleLabel: 'General Manager',
    },
  ];

  function isPendingRequisitionStatus(status) {
    const s = String(status || '').trim().toLowerCase();
    return s === 'pending approval' || s.startsWith('pending');
  }

  function normalizeStageMatch(stageVal) {
    const s = String(stageVal || '').trim().toLowerCase();
    if (!s) return '';
    if (s.includes('requestor') || s === 'pr') return 'requestor';
    if (s.includes('department head') || s.includes('dept head')) return 'dept_head';
    if (s.includes('warehouse')) return 'warehouse';
    if (s.includes('budget')) return 'budget';
    if (s.includes('auditor')) return 'auditor';
    if (s.includes('general manager') || s === 'gm' || s.includes('ogm')) return 'gm';
    if (s.includes('bac') || s.includes('canvass') || s.includes('aoc') || s.includes('rfq')) return 'bac';
    if (s.includes('po') || s.includes('purchase order') || s.includes('receiving') || s.includes('completed')) return 'po_rr';
    return s;
  }

  function parseTsMs(val) {
    if (global.LeyecoRequisitionStore?.parseFlexibleTimestampMs) {
      return global.LeyecoRequisitionStore.parseFlexibleTimestampMs(val);
    }
    const ms = Date.parse(String(val || ''));
    return Number.isFinite(ms) ? ms : NaN;
  }

  function formatDuration(ms) {
    if (global.LeyecoRequisitionStore?.formatLeadDuration) {
      return global.LeyecoRequisitionStore.formatLeadDuration(ms);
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

  function findLatestHistoryForStage(history, { slotKey = '', roleMatch = '' }) {
    if (!Array.isArray(history) || !history.length) return null;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const h = history[i];
      if (!h) continue;
      if (slotKey && h.slotKey === slotKey) return h;
      const rNorm = normalizeStageMatch(h.role || '');
      if (roleMatch && rNorm === roleMatch) return h;
    }
    return null;
  }

  function build4dLifecycleStages(requisitionObj) {
    if (!requisitionObj) return [];
    const Store = global.LeyecoRequisitionStore;
    const sigs = requisitionObj.signatories || {};
    const history = Array.isArray(requisitionObj.approval_history) ? requisitionObj.approval_history : [];
    const dept = String(requisitionObj.department || 'General Office').trim();
    const statusLower = String(requisitionObj.status || '').trim().toLowerCase();
    const currentNorm = normalizeStageMatch(requisitionObj.current_stage);
    const isCancelledFlow =
      statusLower === 'cancelled' ||
      statusLower === 'canceled' ||
      currentNorm === 'cancelled' ||
      String(requisitionObj.current_stage || '').trim().toLowerCase().includes('cancel');
    const isReturnedFlow =
      isCancelledFlow ||
      Boolean(Store?.isReturnedOrDisapprovedReq?.(requisitionObj)) ||
      statusLower.includes('returned') ||
      statusLower.includes('disapproved') ||
      statusLower.includes('rejected');
    const isPendingFlow = !isReturnedFlow && isPendingRequisitionStatus(requisitionObj.status);
    const isInStockFull =
      !isReturnedFlow &&
      (requisitionObj.stock_result === 'in_stock' ||
        (Boolean(requisitionObj.ris_no) &&
          (statusLower === 'completed' || String(requisitionObj.current_stage || '').toLowerCase().includes('ris'))));

    const buildSignatoryStage = ({
      key,
      shortLabel,
      fullTitle,
      slotKey,
      roleMatch,
      defaultRole,
      stageDept,
    }) => {
      const slot = sigs[slotKey] || {};
      const hist = findLatestHistoryForStage(history, { slotKey, roleMatch });
      const sigUrl = slot.signature_data_url || hist?.signatureDataUrl || '';
      const slotStatus = String(slot.status || (sigUrl ? 'signed' : 'pending')).toLowerCase();
      const histActionLower = String(hist?.action || '').toLowerCase();

      let state = 'pending';
      let stateLabel = 'Pending';
      if (slotStatus === 'disapproved' || (isReturnedFlow && histActionLower.includes('disapproved'))) {
        state = 'returned';
        stateLabel = 'Disapproved & Returned';
      } else if (slotStatus === 'signed' || Boolean(sigUrl)) {
        state = 'done';
        stateLabel = slotKey === 'requested_by' ? 'Submitted' : 'Approved & Signed';
      } else if (isPendingFlow && currentNorm === roleMatch) {
        state = 'active';
        stateLabel = 'Awaiting Action';
      } else if (isInStockFull && ['budget', 'auditor', 'gm'].includes(roleMatch)) {
        state = 'done';
        stateLabel = 'Bypassed (In Stock)';
      }

      const rawTs = slot.signed_at || hist?.timestamp || (slotKey === 'requested_by' ? requisitionObj.date : '');
      const tsMs = parseTsMs(rawTs);
      const signerName =
        (slot.name || hist?.approverName || (slotKey === 'requested_by' ? requisitionObj.requestor : '') || '').trim();
      const remarks =
        (hist?.remarks || '').trim() ||
        (slotKey === 'inventory_checked' && requisitionObj.ris_no
          ? `RIS Issued: ${requisitionObj.ris_no}${isInStockFull ? ' (Full Stock Issuance)' : ' (Partial Stock)'}`
          : '');

      return {
        key,
        shortLabel,
        fullTitle,
        state,
        stateLabel,
        signerName: signerName || defaultRole,
        role: String(slot.role_label || defaultRole).replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head'),
        department: stageDept || dept,
        timestamp: String(rawTs || '').trim(),
        timestampMs: tsMs,
        remarks,
        signatureUrl: sigUrl,
        leadShort: '',
        leadFull: '',
        leadTone: '',
      };
    };

    const stages = [
      buildSignatoryStage({
        key: 'pr',
        shortLabel: 'RF',
        fullTitle: 'Requisition Form (RF)',
        slotKey: 'requested_by',
        roleMatch: 'requestor',
        defaultRole: 'Requestor',
        stageDept: dept,
      }),
      buildSignatoryStage({
        key: 'dept_head',
        shortLabel: 'Dept Head',
        fullTitle: 'Department Head (FSD / TSD / ISD / OGM)',
        slotKey: 'recommending_approval',
        roleMatch: 'dept_head',
        defaultRole: 'Department Head',
        stageDept: dept,
      }),
      buildSignatoryStage({
        key: 'warehouse',
        shortLabel: 'Warehouse',
        fullTitle: 'Warehouse Stock Check & RIS',
        slotKey: 'inventory_checked',
        roleMatch: 'warehouse',
        defaultRole: 'Warehouse Head',
        stageDept: 'Warehouse & Logistics',
      }),
      buildSignatoryStage({
        key: 'budget',
        shortLabel: 'Budget',
        fullTitle: 'Budget Officer Verification',
        slotKey: 'budget_approved',
        roleMatch: 'budget',
        defaultRole: 'Budget Officer',
        stageDept: 'Finance & Accounting (FSD)',
      }),
      buildSignatoryStage({
        key: 'auditor',
        shortLabel: 'Auditor',
        fullTitle: 'Internal Auditor Pre-Audit',
        slotKey: 'checked_by',
        roleMatch: 'auditor',
        defaultRole: 'Internal Auditor',
        stageDept: 'Internal Audit',
      }),
      buildSignatoryStage({
        key: 'gm',
        shortLabel: 'GM (OGM)',
        fullTitle: 'General Manager Approval (OGM)',
        slotKey: 'approved_by',
        roleMatch: 'gm',
        defaultRole: 'General Manager',
        stageDept: 'Office of the General Manager',
      }),
    ];

    // Short-circuit timeline for Returned / Disapproved / Cancelled requisitions:
    // Show only PR -> stages actually signed/disapproved -> Back to PR (no fake BAC / AOC / PO Award stages).
    if (isReturnedFlow) {
      const approvalStages = stages.slice(1);
      const returnedStages = [stages[0]];
      let returnEntryStage = null;

      approvalStages.forEach((st) => {
        if (st.state === 'done' || st.state === 'returned') {
          returnedStages.push(st);
          if (st.state === 'returned') returnEntryStage = st;
        }
      });

      // Ensure at least the stage where it was returned/cancelled is visible
      if (returnedStages.length === 1 && approvalStages.length > 0) {
        const fallbackStage = approvalStages[0];
        if (isCancelledFlow) {
          returnedStages.push(
            Object.assign({}, fallbackStage, {
              state: 'returned',
              stateLabel: 'Cancelled',
              signerName: fallbackStage.signerName.replace(/^Pending\s+/i, '') || fallbackStage.role,
              remarks: 'Request was cancelled before procurement approval.',
            })
          );
          returnEntryStage = returnedStages[returnedStages.length - 1];
        } else {
          returnedStages.push(fallbackStage);
        }
      }

      const backToPrTs = returnEntryStage?.timestamp || '';
      const backToPrMs = returnEntryStage?.timestampMs ?? NaN;
      returnedStages.push({
        key: 'back_to_pr',
        shortLabel: isCancelledFlow ? 'Closed' : 'Back to RF',
        fullTitle: isCancelledFlow
          ? 'Cancelled — Closed (No BAC / No PO Award)'
          : 'Returned to Requestor (RF)',
        state: isCancelledFlow ? 'returned' : 'active',
        stateLabel: isCancelledFlow ? 'Cancelled' : 'Returned for Revision',
        signerName: requisitionObj.requestor || stages[0].signerName || 'Requestor',
        role: isCancelledFlow ? 'Request Closed' : 'Requestor Action Needed',
        department: dept,
        timestamp: backToPrTs,
        timestampMs: backToPrMs,
        remarks: isCancelledFlow
          ? 'This requisition was cancelled and did not proceed to BAC Canvassing or Purchase Order award.'
          : returnEntryStage?.remarks
            ? `Returned by ${returnEntryStage.signerName}: ${returnEntryStage.remarks}. Revise & resubmit RF to restart approval.`
            : 'Returned to Requestor. Revise & resubmit RF to restart approval — did not proceed to BAC or PO.',
        signatureUrl: '',
        leadShort: isCancelledFlow ? 'Cancelled' : 'Revise RF',
        leadFull: isCancelledFlow ? 'Stopped — No BAC / PO' : 'Back to Requestor for Revision',
        leadTone: 'is-overdue',
      });

      // Compute lead times cleanly for the shortened returned/cancelled path
      let prevMs = NaN;
      returnedStages.forEach((st, idx) => {
        if (idx === 0) {
          st.leadShort = st.timestamp ? 'Filed' : 'Start';
          st.leadFull = st.timestamp ? 'Requisition Filed' : 'Initial Submission';
          if (Number.isFinite(st.timestampMs)) prevMs = st.timestampMs;
          return;
        }
        if (st.key === 'back_to_pr') {
          st.leadShort = isCancelledFlow ? 'Cancelled' : 'Revise RF';
          st.leadFull = isCancelledFlow ? 'Stopped — No BAC / PO' : 'Back to Requestor for Revision';
          st.leadTone = 'is-overdue';
          return;
        }
        if (st.state === 'done') {
          if (Number.isFinite(st.timestampMs) && Number.isFinite(prevMs)) {
            const dur = formatDuration(Math.max(0, st.timestampMs - prevMs));
            st.leadShort = dur;
            st.leadFull = `Approved in ${dur}`;
          } else {
            st.leadShort = 'Done';
            st.leadFull = st.stateLabel;
          }
          if (Number.isFinite(st.timestampMs)) prevMs = st.timestampMs;
        } else if (st.state === 'returned') {
          if (Number.isFinite(st.timestampMs) && Number.isFinite(prevMs)) {
            const dur = formatDuration(Math.max(0, st.timestampMs - prevMs));
            st.leadShort = isCancelledFlow ? `Canc. ${dur}` : `Ret. ${dur}`;
            st.leadFull = isCancelledFlow ? `Cancelled after ${dur}` : `Returned after ${dur}`;
          } else {
            st.leadShort = isCancelledFlow ? 'Cancelled' : 'Returned';
            st.leadFull = isCancelledFlow ? 'Cancelled' : 'Returned to Requestor';
          }
          st.leadTone = 'is-overdue';
          if (Number.isFinite(st.timestampMs)) prevMs = st.timestampMs;
        } else {
          st.leadShort = 'Stopped';
          st.leadFull = 'Not completed';
        }
      });

      return returnedStages;
    }

    if (isInStockFull) {
      const risStages = stages.slice(0, 3);
      let prevMs = NaN;
      risStages.forEach((st, idx) => {
        if (idx === 0) {
          st.leadShort = st.timestamp ? 'Filed' : 'Start';
          st.leadFull = st.timestamp ? 'Requisition Filed' : 'Initial Submission';
          if (Number.isFinite(st.timestampMs)) prevMs = st.timestampMs;
          return;
        }
        if (st.state === 'done') {
          if (Number.isFinite(st.timestampMs) && Number.isFinite(prevMs)) {
            const dur = formatDuration(Math.max(0, st.timestampMs - prevMs));
            st.leadShort = dur;
            st.leadFull = idx === 2 ? `Issued in ${dur}` : `Approved in ${dur}`;
          } else {
            st.leadShort = idx === 2 ? 'RIS Done' : 'Done';
            st.leadFull = st.stateLabel;
          }
          if (Number.isFinite(st.timestampMs)) prevMs = st.timestampMs;
        } else {
          st.leadShort = 'Done';
          st.leadFull = st.stateLabel;
        }
      });
      if (risStages[2]) {
        risStages[2].state = 'done';
        risStages[2].stateLabel = 'Issued from Stock (RIS Complete)';
        risStages[2].leadShort = risStages[2].leadShort || 'RIS Done';
      }
      return risStages;
    }

    // Compute stage-to-stage lead times
    let prevCompletedMs = NaN;
    const nowMs = Date.now();
    stages.forEach((st, idx) => {
      if (idx === 0) {
        st.leadShort = st.timestamp ? 'Filed' : 'Start';
        st.leadFull = st.timestamp ? 'Requisition Filed' : 'Initial Submission';
        if (Number.isFinite(st.timestampMs)) prevCompletedMs = st.timestampMs;
        return;
      }
      if (st.state === 'done') {
        if (Number.isFinite(st.timestampMs) && Number.isFinite(prevCompletedMs)) {
          const delta = Math.max(0, st.timestampMs - prevCompletedMs);
          const dur = formatDuration(delta);
          st.leadShort = dur;
          st.leadFull = `Approved in ${dur}`;
        } else {
          st.leadShort = 'Done';
          st.leadFull = st.stateLabel;
        }
        if (Number.isFinite(st.timestampMs)) prevCompletedMs = st.timestampMs;
      } else if (st.state === 'returned') {
        if (Number.isFinite(st.timestampMs) && Number.isFinite(prevCompletedMs)) {
          const delta = Math.max(0, st.timestampMs - prevCompletedMs);
          const dur = formatDuration(delta);
          st.leadShort = `Ret. ${dur}`;
          st.leadFull = `Returned after ${dur}`;
        } else {
          st.leadShort = 'Returned';
          st.leadFull = 'Returned to Requestor';
        }
        st.leadTone = 'is-overdue';
        if (Number.isFinite(st.timestampMs)) prevCompletedMs = st.timestampMs;
      } else if (st.state === 'active') {
        if (Number.isFinite(prevCompletedMs)) {
          const waitMs = Math.max(0, nowMs - prevCompletedMs);
          const waitHours = waitMs / 3600000;
          const dur = formatDuration(waitMs);
          st.leadShort = `Now · ${dur}`;
          st.leadFull =
            waitHours >= 24
              ? `Waiting ${dur} · Overdue (>24h)`
              : waitHours >= 12
                ? `Waiting ${dur} · Aging (>12h)`
                : `Waiting ${dur} in queue`;
          st.leadTone = waitHours >= 24 ? 'is-overdue' : 'is-waiting';
        } else {
          st.leadShort = 'Active';
          st.leadFull = 'Currently awaiting action';
          st.leadTone = 'is-waiting';
        }
      } else {
        st.leadShort = 'Upcoming';
        st.leadFull = 'Not yet reached';
      }
    });

    return stages;
  }

  function buildPostPrStages(requisitionObj, prStages) {
    if (!requisitionObj) return [];
    const rfNo = String(requisitionObj.rf_control_no || requisitionObj.controlNo || '').trim();
    const statusLower = String(requisitionObj.status || '').trim().toLowerCase();
    const isReturnedFlow =
      statusLower === 'cancelled' ||
      statusLower === 'canceled' ||
      Boolean(global.LeyecoRequisitionStore?.isReturnedOrDisapprovedReq?.(requisitionObj)) ||
      statusLower.includes('returned') ||
      statusLower.includes('disapproved') ||
      statusLower.includes('rejected');
    const isInStockFull =
      !isReturnedFlow &&
      (String(requisitionObj.stock_result || '').toLowerCase() === 'in_stock' ||
        statusLower.includes('issued from stock'));
    if (isReturnedFlow || isInStockFull) return [];

    const gmStageDone = Boolean(
      (Array.isArray(prStages) && prStages[5]?.state === 'done') ||
        requisitionObj.signatories?.approved_by?.signature_data_url ||
        statusLower === 'approved' ||
        statusLower === 'completed' ||
        statusLower.includes('bac') ||
        statusLower.includes('canvass') ||
        statusLower.includes('aoc') ||
        statusLower.includes('for po') ||
        statusLower.includes('po issued')
    );

    const reqId = requisitionObj.id;
    const aocList =
      typeof global.LeyecoRequisitionStore?.getAocs === 'function'
        ? global.LeyecoRequisitionStore.getAocs()
        : [];
    const aoc =
      aocList.find(
        (a) =>
          a &&
          ((rfNo && String(a.reqNo || a.rfControlNo || a.rf_control_no || '').trim() === rfNo) ||
            (reqId != null && a.reqId != null && String(a.reqId) === String(reqId)))
      ) || null;
    const poList =
      typeof global.LeyecoRequisitionStore?.getPurchaseOrders === 'function'
        ? global.LeyecoRequisitionStore.getPurchaseOrders()
        : [];
    const po =
      poList.find(
        (p) =>
          p &&
          ((rfNo && String(p.reqNo || p.rfControlNo || p.rf_control_no || '').trim() === rfNo) ||
            (reqId != null && p.reqId != null && String(p.reqId) === String(reqId)))
      ) || null;

    if (!gmStageDone && !aoc && !po) return [];

    const absSigs = aoc?.abstractSignatories && typeof aoc.abstractSignatories === 'object' ? aoc.abstractSignatories : {};
    const bacKeys = ['prepared_by', 'bac_member_1', 'bac_member_2', 'bac_member_3', 'bac_vice_chair', 'bac_chair'];
    const bacSignedCount = bacKeys.filter((k) => Boolean(absSigs[k]?.signature_data_url)).length;
    const bacDone = bacSignedCount === 6 || Boolean(po && !po.isCanvassDraft);
    const bacLastSig = bacKeys.map((k) => absSigs[k]).filter((s) => s?.signature_data_url).pop() || {};

    const poOwnSigs = po?.signatories && typeof po.signatories === 'object' ? po.signatories : {};
    const poNestedSigs = po?.poSignatories && typeof po.poSignatories === 'object' ? po.poSignatories : {};
    const getPoSlot = (k) => poOwnSigs[k] || poNestedSigs[k] || {};
    const getPoSigUrl = (slot, flat) => slot?.signatureDataUrl || slot?.signature_data_url || flat || '';
    const getPoSigTime = (slot, flat) => String(slot?.signedAt || slot?.signed_at || flat || '').trim();

    const prepSig = getPoSigUrl(getPoSlot('prepared_by'), po?.preparedBySignature);
    const fundsSig = getPoSigUrl(getPoSlot('funds_availability'), po?.fundsBySignature);
    const auditSig = getPoSigUrl(getPoSlot('pre_audited_by'), po?.preAuditedBySignature);
    const gmSig = getPoSigUrl(getPoSlot('approved_by'), po?.approvedBySignature);

    const poStatusLower = String(po?.status || '').toLowerCase();
    const conformeSig = String(
      po?.conformeSignature || po?.conforme_signature || poOwnSigs?.conforme?.signatureDataUrl || poOwnSigs?.conforme?.signature_data_url || ''
    ).trim();
    const supplierSigned = Boolean(
      conformeSig ||
        po?.conforme === true ||
        poStatusLower.includes('for delivery') ||
        poStatusLower.includes('partially delivered') ||
        poStatusLower.includes('delivered') ||
        poStatusLower.includes('completed') ||
        poStatusLower.includes('ready for payment')
    );
    const poSignedCount = [prepSig, fundsSig, auditSig, gmSig, supplierSigned].filter(Boolean).length;
    const poAllDone = poSignedCount === 5;

    const rrNo = String(po?.rrNo || po?.rr_no || '').trim();
    const isPartialDelivery = Boolean(poStatusLower.includes('partially delivered') || statusLower.includes('partially delivered'));
    const deliveryDone = Boolean(
      !isPartialDelivery &&
        (poStatusLower.includes('ready for payment') ||
          poStatusLower.includes('fully received') ||
          poStatusLower === 'delivered' ||
          poStatusLower === 'completed' ||
          statusLower === 'completed' ||
          Boolean(rrNo))
    );
    const reqReceivedDone = Boolean(
      statusLower === 'completed' ||
        poStatusLower === 'completed' ||
        requisitionObj?.requestor_received === true ||
        requisitionObj?.received_by_requestor === true ||
        requisitionObj?.released_to_requestor === true
    );

    const items = [
      {
        key: 'stage2_bac',
        formTag: 'STAGE 2 · BAC',
        shortLabel: 'BAC Abstract (6)',
        fullTitle: '2nd Stage — BAC Abstract of Quotations (Up to Chairperson)',
        done: bacDone,
        stateLabel: bacDone ? `Signed (${bacSignedCount || 6}/6)` : `${bacSignedCount}/6 Signed`,
        signerName: bacLastSig?.name || 'BAC Committee',
        role: 'Secretary · 3 Members · Vice-Chair · Chair',
        timestamp: String(bacLastSig?.signed_at || '').trim(),
        remarks: bacDone
          ? 'BAC Abstract completed (6 signatories, up to Chairperson).'
          : 'Awaiting BAC Secretary, 3 Members, Vice-Chairperson, and Chairperson.',
      },
      {
        key: 'stage3_po',
        formTag: 'STAGE 3 · PO',
        shortLabel: 'PO Signing (5)',
        fullTitle: '3rd Stage — Purchase Order Signing (5 Signatories)',
        done: poAllDone || deliveryDone || reqReceivedDone,
        stateLabel: poAllDone ? 'Signed (5/5)' : `${poSignedCount}/5 Signed`,
        signerName: po?.supplier || po?.winningSupplier || 'BAC → Budget → Audit → GM → Supplier',
        role: po?.poNo ? `${po.poNo} · 5 Signatories` : 'Purchase Order',
        timestamp: getPoSigTime(getPoSlot('approved_by'), po?.approvedBySignedAt),
        remarks: poAllDone
          ? 'All 5 PO signatories signed (incl. Supplier Conforme).'
          : 'BAC Secretary → Budget Officer → Internal Auditor → GM → Supplier Conforme.',
      },
      {
        key: 'stage4_rr',
        formTag: 'STAGE 4 · RR',
        shortLabel: 'For Delivery / RR',
        fullTitle: '4th Stage — Delivery & Warehouse Receiving (RR)',
        done: deliveryDone,
        stateLabel: deliveryDone ? (rrNo ? `Received · ${rrNo}` : 'Received (RR)') : isPartialDelivery ? 'Partial Delivery' : supplierSigned ? 'For Delivery' : 'Upcoming',
        signerName: po?.supplier || 'Winning Supplier',
        role: rrNo ? `RR ${rrNo}` : 'Warehouse Receiving',
        timestamp: String(po?.receivedAt || po?.deliveredAt || '').trim(),
        remarks: deliveryDone
          ? `Delivered and inspected at Warehouse${rrNo ? ` (${rrNo})` : ''}.`
          : isPartialDelivery
            ? 'Partial delivery received; remaining balance pending.'
            : 'For delivery to Warehouse Receiving.',
      },
      {
        key: 'stage5_req',
        formTag: 'STAGE 5 · DONE',
        shortLabel: 'Received by Requestor',
        fullTitle: '5th Stage — Received by Requestor',
        done: reqReceivedDone,
        stateLabel: reqReceivedDone ? 'Order Received' : deliveryDone ? 'Ready for Release' : 'Upcoming',
        signerName: requisitionObj.requestor || 'Requestor',
        role: 'Final Handover',
        timestamp: String(requisitionObj?.completed_at || '').trim(),
        remarks: reqReceivedDone
          ? 'Order released and received by Requestor.'
          : deliveryDone
            ? 'Ready for release/pickup from Warehouse.'
            : 'Completes once Requestor receives the delivered items.',
      },
    ];

    let pickedActive = false;
    return items.map((it) => {
      let state = 'pending';
      if (it.done) state = 'done';
      else if (!pickedActive && gmStageDone) {
        state = 'active';
        pickedActive = true;
      }
      return { ...it, state };
    });
  }

  function renderTimelineDetailHtml(stage, idx, total) {
    if (!stage) return '';
    const stateClass =
      stage.state === 'done'
        ? 'is-done'
        : stage.state === 'active'
          ? 'is-active'
          : stage.state === 'returned'
            ? 'is-returned'
            : '';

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
            ? 'Disapproved — returned to requestor'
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
        ${
          stage.remarks
            ? `<div class="tl4d-remarks">${escapeHtml(stage.remarks)}</div>`
            : ''
        }
      </div>
      <div class="tl4d-sig-card" aria-label="Digital signature preview">
        <span class="tl4d-sig-caption">Live Digital Signature</span>
        <div class="tl4d-sig-stage">${sigStageHtml}</div>
        <span class="tl4d-sig-caption">${escapeHtml(stage.timestamp || stage.stateLabel)}</span>
      </div>
    `;
  }

  function buildAuditTimelineHtml(requisitionObj, prebuiltStages) {
    const stages = Array.isArray(prebuiltStages)
      ? prebuiltStages
      : build4dLifecycleStages(requisitionObj);
    if (!stages.length) return '';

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
    const totalElapsedMs = Number.isFinite(firstTsMs)
      ? Math.max(0, stopTsMs - firstTsMs)
      : NaN;
    const totalCycleText = Number.isFinite(totalElapsedMs)
      ? `Total cycle ${formatDuration(totalElapsedMs)}`
      : '';
    const doneCount = stages.filter((s) => s.state === 'done').length;
    const isPrComplete = !hasStoppedAtReturn && stages.length > 0 && doneCount === stages.length;
    const nextStageHtml = '';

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
          </button>
        `;
      })
      .join('');

    return `
      <section class="tl4d-shell no-print" data-tl4d-root="true" aria-label="Interactive Requisition Form Approval Timeline">
        <div class="tl4d-header">
          <div class="tl4d-title-group">
            <h3 class="tl4d-title">RF Approval Timeline (Requisition Form)</h3>
            <div class="tl4d-meta-line">
              <span>${doneCount} of ${stages.length} stages completed${isPrComplete ? ' · Done' : ''}</span>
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

        <div class="tl4d-track${hasStoppedAtReturn ? ' is-returned-track' : ''}" data-tl4d-count="${stages.length}" role="group" aria-label="RF approval stages">
          <div class="tl4d-track-progress" style="transform: scaleX(${progressRatio.toFixed(4)});" aria-hidden="true"></div>
          ${nodesHtml}
        </div>

        <div class="tl4d-scrubber-row">
          <label class="tl4d-scrubber-lbl" for="tl4dRange_${escapeHtml(requisitionObj?.id || 'doc')}">Time Scrubber</label>
          <input
            id="tl4dRange_${escapeHtml(requisitionObj?.id || 'doc')}"
            type="range"
            class="tl4d-scrubber"
            data-tl4d-scrubber="true"
            min="0"
            max="${stages.length - 1}"
            step="1"
            value="${defaultIdx}"
            aria-label="Scrub through RF approval stages"
          />
        </div>

        <div class="tl4d-detail" data-tl4d-detail="true">
          ${renderTimelineDetailHtml(stages[defaultIdx], defaultIdx, stages.length)}
        </div>
        ${nextStageHtml}
      </section>
    `;
  }

  function bindInteractive4dTimeline(containerEl, stages) {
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
      if (scrubber && Number(scrubber.value) !== clamped) {
        scrubber.value = String(clamped);
      }
      if (counterEl) {
        counterEl.textContent = `${clamped + 1} / ${stages.length}`;
      }
      if (prevBtn) prevBtn.disabled = clamped <= 0;
      if (nextBtn) nextBtn.disabled = clamped >= stages.length - 1;
      if (detailEl) {
        detailEl.innerHTML = renderTimelineDetailHtml(stages[clamped], clamped, stages.length);
        detailEl.style.animation = 'none';
        void detailEl.offsetWidth;
        detailEl.style.animation = '';
      }
    };

    nodes.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectStage(Number(btn.getAttribute('data-tl4d-idx')));
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const target = Math.min(stages.length - 1, activeIdx + 1);
          selectStage(target);
          nodes[target]?.focus();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const target = Math.max(0, activeIdx - 1);
          selectStage(target);
          nodes[target]?.focus();
        }
      });
    });

    scrubber?.addEventListener('input', () => {
      selectStage(Number(scrubber.value));
    });

    prevBtn?.addEventListener('click', () => {
      selectStage(activeIdx - 1);
    });

    nextBtn?.addEventListener('click', () => {
      selectStage(activeIdx + 1);
    });
  }

  /**
   * Renders the official REQUISITION SYSTEM — REQUISITION FORM
   * with live floating signatures positioned neatly right above each printed uppercase name.
   */
  function computeFmTotal(requisitionObj) {
    if (global.LeyecoRequisitionStore?.computeRequisitionTotal) {
      return Number(global.LeyecoRequisitionStore.computeRequisitionTotal(requisitionObj) || 0);
    }
    const items = Array.isArray(requisitionObj?.items) ? requisitionObj.items : [];
    return items.reduce((sum, it) => {
      const rawBal = String(it?.balance_for_purchase ?? '').trim();
      const m = rawBal.match(/^\s*([0-9]+(?:\.[0-9]+)?)/);
      const qty = m ? Number(m[1]) : Number(it?.qty || 0);
      const cost = Number(it?.est_unit_cost ?? it?.unit_cost ?? it?.cost ?? 0);
      return sum + Math.max(0, qty) * Math.max(0, cost);
    }, 0);
  }

  function formatFmPeso(amount) {
    if (global.LeyecoRequisitionStore?.formatPesoCurrency) {
      return global.LeyecoRequisitionStore.formatPesoCurrency(amount);
    }
    return `₱${Number(amount || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function renderFmPur05Form(containerEl, requisitionObj) {
    if (!containerEl) return;
    if (!requisitionObj) {
      const emptyHtml = global.LeyecoRequisitionStore?.buildFriendlyEmptyCardHtml
        ? global.LeyecoRequisitionStore.buildFriendlyEmptyCardHtml({
            title: 'No requisition selected',
            subtitle: 'Select a requisition from the list to inspect or print the Requisition Form.',
            icon: 'document',
          })
        : `<div class="empty-cell">No requisition selected.</div>`;
      containerEl.innerHTML = emptyHtml;
      return;
    }

    const items = Array.isArray(requisitionObj.items) ? requisitionObj.items : [];
    const minRows = Math.max(6, items.length);
    const fmDensityClass =
      items.length >= 16 ? ' fm-dense-print' : items.length >= 12 ? ' fm-compact-print' : '';
    const paddedRows = [];

    for (let i = 0; i < minRows; i++) {
      const item = items[i];
      if (item) {
        paddedRows.push(`
          <tr>
            <td class="fm-col-center">${escapeHtml(item.qty)}</td>
            <td class="fm-col-center">${escapeHtml(item.unit)}</td>
            <td>${escapeHtml(item.description || item.desc || '')}</td>
            <td class="fm-col-center">${escapeHtml(item.warehouse_inventory ?? '')}</td>
            <td class="fm-col-center">${escapeHtml(item.balance_for_purchase ?? '')}</td>
            <td>${escapeHtml(item.remarks ?? '')}</td>
          </tr>
        `);
      } else {
        paddedRows.push(`
          <tr>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
          </tr>
        `);
      }
    }

    const signatories = requisitionObj.signatories || {};
    const currentStageNorm = normalizeStageMatch(requisitionObj.current_stage);
    const signatoryBoxesHtml = SIGNATORY_LAYOUT.map((meta) => {
      const slot = signatories[meta.slotKey] || {};
      const sigUrl = slot.signature_data_url || '';
      const slotStatus = slot.status || (sigUrl ? 'signed' : 'pending');
      const hasActorActed =
        slotStatus === 'signed' || slotStatus === 'disapproved' || Boolean(sigUrl);
      const printedName = hasActorActed ? (slot.name || '').trim() : '';
      const roleLabel = slot.role_label || meta.defaultRoleLabel;
      const isCurrentStage =
        isPendingRequisitionStatus(requisitionObj.status) &&
        currentStageNorm === normalizeStageMatch(meta.stageName);

      const cellClasses = ['fm-sig-cell'];
      if (isCurrentStage) cellClasses.push('is-active-stage');
      if (slotStatus === 'disapproved') cellClasses.push('is-disapproved');

      const stateLabel =
        slotStatus === 'signed'
          ? 'Signed'
          : slotStatus === 'disapproved'
            ? 'Returned'
            : isCurrentStage
              ? 'Next'
              : 'Pending';

      return `
        <div class="${cellClasses.join(' ')}">
          <div class="fm-sig-cell-head">
            <span class="fm-sig-title">${escapeHtml(meta.boxTitle)}</span>
            <span class="fm-sig-state ${escapeHtml(slotStatus)}">${escapeHtml(stateLabel)}</span>
          </div>

          <div class="fm-sig-stage">
            <div class="fm-sig-ink-slot">
              ${
                sigUrl
                  ? `<img class="fm-sig-overlay" src="${sigUrl}" alt="Signature of ${escapeHtml(printedName || meta.stageName)}" />`
                  : ''
              }
            </div>
            <div class="fm-sig-name">${escapeHtml(printedName || '______________________')}</div>
            <div class="fm-sig-role">${escapeHtml(roleLabel)}</div>
          </div>
        </div>
      `;
    }).join('');

    const lifecycleStages = build4dLifecycleStages(requisitionObj);
    const timelineHtml = buildAuditTimelineHtml(requisitionObj, lifecycleStages);
    const fmTotal = computeFmTotal(requisitionObj);
    const fmTotalFmt = formatFmPeso(fmTotal);
    const fmAmountWords = global.LeyecoRequisitionStore?.amountToPhilippinePesoWords
      ? global.LeyecoRequisitionStore.amountToPhilippinePesoWords(fmTotal)
      : '';
    const printGuardHtml = global.LeyecoRequisitionStore?.buildPrintGuardBarHtml
      ? global.LeyecoRequisitionStore.buildPrintGuardBarHtml({
          orientation: 'portrait',
          label: 'Requisition Form Print Guard',
        })
      : '';

    containerEl.innerHTML = `
      ${printGuardHtml}
      <div class="fm-pur-05-scroll">
        <article class="fm-pur-05-sheet${fmDensityClass}" aria-label="Official Requisition Form">
          <table class="fm-items-table">
            <colgroup>
              <col style="width: 7%;" />
              <col style="width: 10%;" />
              <col style="width: 39%;" />
              <col style="width: 15%;" />
              <col style="width: 15%;" />
              <col style="width: 14%;" />
            </colgroup>
            <thead>
              <tr class="fm-repeat-header-row">
                <th colspan="6" class="fm-repeat-header-cell">
                  <div class="fm-header">
                    <div class="fm-logo-badge" aria-hidden="true">
                      <img src="../../assets/leyeco3-logo-clean.png" alt="LEYECO III Logo" />
                    </div>

                    <div class="fm-title-block">
                      <h2 class="fm-coop-name">LEYECO III</h2>
                      <div class="fm-coop-sub">LEYTE III ELECTRIC COOPERATIVE, INC.</div>
                      <div class="fm-coop-tagline">Lighting Houses, Lighting Homes, Lighting Hopes</div>
                      <div class="fm-doc-title">REQUISITION FORM</div>
                    </div>

                    <div class="fm-meta-right">
                      <div class="fm-meta-line">
                        <span>Date:</span>
                        <strong>${escapeHtml(requisitionObj.date || '-')}</strong>
                      </div>
                      <div class="fm-meta-line">
                        <span>RF Control No.:</span>
                        <strong>${escapeHtml(requisitionObj.rf_control_no || requisitionObj.controlNo || '-')}</strong>
                      </div>
                    </div>
                  </div>

                  <div class="fm-dept-bar">
                    <div class="fm-dept-field">
                      <span>Department:</span>
                      <strong>${escapeHtml(requisitionObj.department || '-')}</strong>
                    </div>
                  </div>
                </th>
              </tr>
              <tr class="fm-col-head-row">
                <th style="width: 7%;">QTY</th>
                <th style="width: 10%;">Unit</th>
                <th style="width: 39%;">Description/Specifications</th>
                <th style="width: 15%;">Warehouse Inventory</th>
                <th style="width: 15%;">Balance for Purchase</th>
                <th style="width: 14%;">Remarks</th>
              </tr>
            </thead>
            <tbody>
              ${paddedRows.join('')}
            </tbody>
          </table>

          <div class="fm-amount-summary-bar">
            <span class="fm-amount-total-pair">
              <span>EST. GRAND TOTAL:</span>
              <strong>${escapeHtml(fmTotalFmt)}</strong>
            </span>
            ${
              fmAmountWords
                ? `<span class="fm-amount-words-pair"><span class="amount-words-lbl">AMOUNT IN WORDS:</span><span class="amount-words-val">${escapeHtml(fmAmountWords)}</span></span>`
                : ''
            }
          </div>

          <div class="fm-purpose-box">
            <span class="fm-purpose-label">Purpose:</span>
            <span>${escapeHtml(requisitionObj.purpose || '')}</span>
          </div>

          <div class="fm-sig-grid">
            ${signatoryBoxesHtml}
          </div>
        </article>
      </div>
      ${timelineHtml}
    `;

    bindInteractive4dTimeline(containerEl, lifecycleStages);

    global.LeyecoRequisitionStore?.bindPrintGuardBar?.(containerEl, {
      onExportDocx: (exporter) => exporter.exportFmPur05Word(requisitionObj),
      onExportXlsx: (exporter) => exporter.exportFmPur05Excel(requisitionObj),
    });
  }

  global.renderFmPur05Form = renderFmPur05Form;
  global.FmPur05Component = {
    render: renderFmPur05Form,
    buildAuditTimelineHtml,
    build4dLifecycleStages,
    bindInteractive4dTimeline,
  };
})(window);
