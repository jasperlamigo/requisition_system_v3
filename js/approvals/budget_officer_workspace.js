/* ==========================================================================
 * Budget Officer Office Workspace Module
 * Real-world Budget Officer tools backed by PostgreSQL:
 *   1. Department Budgets (Annual Allocations, Utilization, Realignment)
 *   2. Budget Ledger (Live RF Earmarks, PO Obligations/CAF, Realignments & CSV Export)
 *   3. Live Funds Check helpers for RF Review (#reviewCard) & PO CAF (#poSignDetailModal)
 * ========================================================================== */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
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
  `₱${Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const CURRENT_YEAR = new Date().getFullYear();

const DEFAULT_BUDGET_SEED = [
  {
    id: 'budget_fsd_opex',
    department: 'FSD (FINANCE SERVICES DEPARTMENT)',
    deptCode: 'FSD',
    accountCode: '501-FSD',
    lineTitle: 'Finance & Administrative Operations',
    fundSource: 'General Fund (OPEX)',
    fiscalYear: CURRENT_YEAR,
    annualBudget: 1500000,
    notes: 'Office supplies, accounting forms, IT & administrative support',
  },
  {
    id: 'budget_tsd_capex',
    department: 'TSD (TECHNICAL SERVICES DEPARTMENT)',
    deptCode: 'TSD',
    accountCode: '502-TSD',
    lineTitle: 'Line Maintenance, Metering & Hardware',
    fundSource: 'CAPEX / Operations',
    fiscalYear: CURRENT_YEAR,
    annualBudget: 4500000,
    notes: 'Distribution lines, kWh meters, poles, transformers & safety gear',
  },
  {
    id: 'budget_isd_opex',
    department: 'ISD (INSTITUTIONAL SERVICES DEPARTMENT)',
    deptCode: 'ISD',
    accountCode: '503-ISD',
    lineTitle: 'Member Services & Field Operations',
    fundSource: 'General Fund (OPEX)',
    fiscalYear: CURRENT_YEAR,
    annualBudget: 1800000,
    notes: 'Member-consumer services, fieldwork materials & institutional outreach',
  },
  {
    id: 'budget_ogm_opex',
    department: 'OGM (OFFICE OF THE GENERAL MANAGER)',
    deptCode: 'OGM',
    accountCode: '504-OGM',
    lineTitle: 'Executive, Governance & Contingency',
    fundSource: 'General Fund (OPEX)',
    fiscalYear: CURRENT_YEAR,
    annualBudget: 1200000,
    notes: 'Board governance, regulatory compliance & executive contingency',
  },
];

function extractDeptCode(rawDept) {
  const txt = String(rawDept || '').trim().toUpperCase();
  if (!txt) return '';
  if (txt.includes('FSD') || txt.includes('FINANCE')) return 'FSD';
  if (txt.includes('TSD') || txt.includes('TECHNICAL') || txt.includes('ENGINEERING')) return 'TSD';
  if (txt.includes('ISD') || txt.includes('INSTITUTIONAL')) return 'ISD';
  if (txt.includes('OGM') || txt.includes('GENERAL MANAGER')) return 'OGM';
  const parenMatch = txt.match(/^([A-Z]{2,6})\b/);
  return parenMatch ? parenMatch[1] : txt.slice(0, 12);
}

function parseEffectivePurchaseQty(item) {
  if (!item) return 0;
  const rawBal = String(item.balance_for_purchase ?? '').trim();
  if (rawBal) {
    const m = rawBal.match(/^\s*([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  }
  const fallback = Number(item.remaining_qty ?? item.balanceQty ?? item.qty ?? item.quantity ?? 0);
  return Number.isFinite(fallback) && fallback >= 0 ? fallback : 0;
}

function getItemUnitPrice(item) {
  if (!item) return 0;
  const cost = Number(item.est_unit_cost ?? item.unit_cost ?? item.unitCost ?? item.cost ?? 0);
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

function getReqPurchaseAmount(req) {
  if (!req) return 0;
  if (window.LeyecoRequisitionStore?.computeRequisitionTotal) {
    const storeTotal = Number(window.LeyecoRequisitionStore.computeRequisitionTotal(req) || 0);
    if (storeTotal > 0) return storeTotal;
  }
  const items = Array.isArray(req.items) ? req.items : [];
  if (items.length) {
    const partialTotal = items.reduce((sum, it) => {
      const qty = parseEffectivePurchaseQty(it);
      const cost = getItemUnitPrice(it);
      const lineTotal = Number(it.total_cost ?? it.totalCost ?? it.amount ?? 0);
      return sum + (cost > 0 ? qty * cost : Math.max(0, Number.isFinite(lineTotal) ? lineTotal : 0));
    }, 0);
    if (partialTotal > 0) return partialTotal;
  }
  return Math.max(0, Number(req.totalEstimated ?? req.total_estimated ?? req.grandTotal ?? 0));
}

function isReqCancelledOrStockOnly(req) {
  const st = String(req?.status || '').toLowerCase();
  const stage = String(req?.currentStage || req?.current_stage || '').toLowerCase();
  return (
    st.includes('returned') ||
    st.includes('disapproved') ||
    st.includes('rejected') ||
    st.includes('cancelled') ||
    st.includes('issued from stock') ||
    stage.includes('issued from stock')
  );
}

function isReqBudgetCommitted(req) {
  if (!req || isReqCancelledOrStockOnly(req)) return false;
  const sigStatus = String(req?.signatories?.budget_approved?.status || '').toLowerCase();
  if (sigStatus === 'signed') return true;
  const stage = String(req?.currentStage || req?.current_stage || '').toLowerCase();
  return (
    stage.includes('auditor') ||
    stage.includes('general manager') ||
    stage.includes('bac') ||
    stage.includes('receiving') ||
    stage.includes('completed')
  );
}

function isPoActiveCommitment(po) {
  const st = String(po?.status || '').toLowerCase();
  return !st.includes('returned') && !st.includes('rejected') && !st.includes('cancelled');
}

const allocView = document.getElementById('viewBudgetAllocations');
const ledgerView = document.getElementById('viewBudgetLedger');

if (allocView || ledgerView) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let currentActorName = 'Budget Officer';
  let seedAttempted = false;

  let allocations = [];
  let requisitions = [];
  let purchaseOrders = [];
  let realignments = [];
  let lastReviewReq = null;

  let allocSearchQuery = '';
  let allocFundFilter = 'all';
  let ledgerSearchQuery = '';
  let ledgerTypeFilter = 'all';
  let ledgerDeptFilter = 'all';

  // DOM References — Department Budgets
  const kpiApprovedEl = document.getElementById('budgetKpiApproved');
  const kpiCommittedEl = document.getElementById('budgetKpiCommitted');
  const kpiAvailableEl = document.getElementById('budgetKpiAvailable');
  const allocSearchInput = document.getElementById('budgetAllocSearch');
  const allocFundSelect = document.getElementById('budgetAllocFundFilter');
  const allocTbody = document.getElementById('budgetAllocTableBody');
  const realignRequestsTbody = document.getElementById('budgetRealignRequestsBody');
  const realignSectionMeta = document.getElementById('budgetRealignSectionMeta');
  const openAddLineBtn = document.getElementById('openAddBudgetLineBtn');
  const openRealignBtn = document.getElementById('openRealignBudgetBtn');
  const openRealignSectionBtn = document.getElementById('openRealignSectionBtn');
  const budgetTabBadge = document.getElementById('menuBudgetLinesCount');
  const ledgerTabBadge = document.getElementById('menuBudgetLedgerCount');

  // DOM References — Budget Ledger
  const ledgerSearchInput = document.getElementById('budgetLedgerSearch');
  const ledgerTypeSelect = document.getElementById('budgetLedgerTypeFilter');
  const ledgerDeptSelect = document.getElementById('budgetLedgerDeptFilter');
  const ledgerExportBtn = document.getElementById('exportBudgetLedgerCsvBtn');
  const ledgerTbody = document.getElementById('budgetLedgerTableBody');

  // DOM References — Modals
  const lineModal = document.getElementById('budgetLineModal');
  const lineModalTitle = document.getElementById('budgetLineModalTitle');
  const lineForm = document.getElementById('budgetLineForm');
  const lineIdInput = document.getElementById('budgetLineIdInput');
  const lineDeptInput = document.getElementById('budgetLineDeptInput');
  const lineCodeInput = document.getElementById('budgetLineCodeInput');
  const lineTitleInput = document.getElementById('budgetLineTitleInput');
  const lineFundInput = document.getElementById('budgetLineFundInput');
  const lineYearInput = document.getElementById('budgetLineYearInput');
  const lineAmountInput = document.getElementById('budgetLineAmountInput');
  const lineNotesInput = document.getElementById('budgetLineNotesInput');
  const closeLineModalBtn = document.getElementById('closeBudgetLineModalBtn');
  const cancelLineBtn = document.getElementById('cancelBudgetLineBtn');

  const realignModal = document.getElementById('budgetRealignModal');
  const realignForm = document.getElementById('budgetRealignForm');
  const realignFromSelect = document.getElementById('realignFromSelect');
  const realignToSelect = document.getElementById('realignToSelect');
  const realignAmountInput = document.getElementById('realignAmountInput');
  const realignMemoInput = document.getElementById('realignMemoInput');
  const realignAvailableHint = document.getElementById('realignAvailableHint');
  const closeRealignModalBtn = document.getElementById('closeRealignModalBtn');
  const cancelRealignBtn = document.getElementById('cancelRealignBtn');

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    }
  }

  function matchBudgetLine({ budgetLineId, department, fundSource }) {
    if (!allocations.length) return null;
    if (budgetLineId) {
      const byId = allocations.find((a) => a.id === budgetLineId);
      if (byId) return byId;
    }
    const targetCode = extractDeptCode(department);
    const targetFund = String(fundSource || '').trim().toLowerCase();
    const deptMatches = targetCode
      ? allocations.filter(
          (a) =>
            extractDeptCode(a.department || a.deptCode) === targetCode ||
            String(a.deptCode || '').toUpperCase() === targetCode
        )
      : [];
    if (deptMatches.length) {
      if (targetFund) {
        const fundHit = deptMatches.find((a) =>
          String(a.fundSource || '').toLowerCase().includes(targetFund.split(' ')[0])
        );
        if (fundHit) return fundHit;
      }
      return deptMatches[0];
    }
    if (targetFund) {
      const anyFund = allocations.find((a) =>
        String(a.fundSource || '').toLowerCase().includes(targetFund.split(' ')[0])
      );
      if (anyFund) return anyFund;
    }
    return allocations[0];
  }

  function computeLedgerAndStats() {
    const lineStatsMap = new Map();
    allocations.forEach((line) => {
      lineStatsMap.set(line.id, {
        line,
        allocated: Math.max(0, Number(line.annualBudget || 0)),
        poCommitted: 0,
        rfEarmarked: 0,
        committed: 0,
        available: Math.max(0, Number(line.annualBudget || 0)),
        utilizationPct: 0,
      });
    });

    const poCoveredRfs = new Set();
    const ledgerEntries = [];

    purchaseOrders.forEach((po) => {
      const active = isPoActiveCommitment(po);
      const stLower = String(po.status || '').toLowerCase();
      const isDraftPo = Boolean(po.isCanvassDraft) || stLower.includes('draft');
      const amt = Math.max(0, Number(po.grandTotal || 0));
      const rfRef = String(po.rfNo || po.reqNo || '').trim();
      if (active && !isDraftPo && amt > 0 && rfRef) {
        poCoveredRfs.add(rfRef.toUpperCase());
      }
      const hit = matchBudgetLine({
        budgetLineId: po.budgetLineId,
        department: po.department,
        fundSource: po.fundSource,
      });
      if (active && hit && lineStatsMap.has(hit.id)) {
        const st = lineStatsMap.get(hit.id);
        st.poCommitted += amt;
        st.committed += amt;
      }
      const statusStr = String(po.status || '');
      const hasCaf = Boolean(po.signatories?.funds_availability?.signedAt || po.cafNo);
      ledgerEntries.push({
        id: `po_${po.id}`,
        sortTs: String(po.updatedAt || po.createdAt || ''),
        kind: 'po',
        refNo: po.poNo || po.id,
        subRef: rfRef ? `RF: ${rfRef}` : '',
        cafNo: po.cafNo || (hasCaf ? 'CAF Certified' : 'Awaiting CAF'),
        department: po.department || hit?.department || '—',
        deptCode: extractDeptCode(po.department || hit?.deptCode),
        fundSource: po.fundSource || hit?.fundSource || 'General Fund',
        particulars: po.supplierName || po.supplier || 'Purchase Order',
        amount: active ? amt : 0,
        rawAmount: amt,
        statusLabel: !active
          ? 'Returned / Released'
          : hasCaf
            ? 'Obligated (PO CAF)'
            : 'Pending CAF Check',
        tone: !active ? 'returned' : hasCaf ? 'certified' : 'pending',
      });
    });

    requisitions.forEach((req) => {
      const rfNo = String(req.rfControlNo || req.rf_control_no || req.id || '').trim();
      const coveredByPo = rfNo && poCoveredRfs.has(rfNo.toUpperCase());
      const cancelledOrStock = isReqCancelledOrStockOnly(req);
      const committed = isReqBudgetCommitted(req);
      const amt = getReqPurchaseAmount(req);
      const reqFundSource = req.source_of_fund || req.fundSource || '';
      const hit = matchBudgetLine({
        budgetLineId: req.budgetLineId,
        department: req.department,
        fundSource: reqFundSource,
      });

      if (committed && !coveredByPo && amt > 0 && hit && lineStatsMap.has(hit.id)) {
        const st = lineStatsMap.get(hit.id);
        st.rfEarmarked += amt;
        st.committed += amt;
      }

      if (committed || String(req.currentStage || req.current_stage || '').toLowerCase() === 'budget officer') {
        const isPendingHere =
          !cancelledOrStock &&
          String(req.currentStage || req.current_stage || '').toLowerCase() === 'budget officer' &&
          !committed;
        ledgerEntries.push({
          id: `rf_${req.id}`,
          sortTs: String(req.updatedAt || req.createdAt || ''),
          kind: 'rf',
          refNo: rfNo || req.id,
          subRef: req.requestor ? `By: ${req.requestor}` : '',
          cafNo: coveredByPo ? 'Superseded by PO' : committed ? 'RF Earmarked' : 'Awaiting Funds Check',
          department: req.department || hit?.department || '—',
          deptCode: extractDeptCode(req.department || hit?.deptCode),
          fundSource: reqFundSource || hit?.fundSource || 'General Fund (OPEX)',
          particulars: req.purpose || 'Requisition Request',
          amount: !cancelledOrStock && !coveredByPo ? amt : 0,
          rawAmount: amt,
          statusLabel: cancelledOrStock
            ? 'Released (Returned/Stock)'
            : coveredByPo
              ? 'Converted to PO'
              : isPendingHere
                ? 'Awaiting RF Check'
                : 'Earmarked (RF)',
          tone: cancelledOrStock
            ? 'returned'
            : coveredByPo
              ? 'converted'
              : isPendingHere
                ? 'pending'
                : 'earmarked',
        });
      }
    });

    realignments.forEach((rel) => {
      const st = String(rel.status || 'Approved').trim();
      const stLower = st.toLowerCase();
      const isPending = stLower.includes('pending');
      const isDisapproved = stLower.includes('disapproved') || stLower.includes('rejected') || stLower.includes('withdrawn');
      const amt = Math.max(0, Number(rel.amount || 0));
      ledgerEntries.push({
        id: `rel_${rel.id}`,
        sortTs: String(rel.decidedAt || rel.updatedAt || rel.createdAt || rel.timestamp || ''),
        kind: 'realignment',
        refNo: rel.memoRef || 'Realignment',
        subRef: `${rel.fromCode || 'Source'} → ${rel.toCode || 'Dest'}`,
        cafNo: isPending ? 'Awaiting GM Approval' : rel.approvedBy || rel.disapprovedBy || rel.actorName || 'Budget Officer',
        department: `${rel.fromCode || ''} → ${rel.toCode || ''}`,
        deptCode: rel.toCode || rel.fromCode || '',
        fundSource: rel.fundSource || 'Budget Realignment',
        particulars: rel.reason || 'Inter-department budget realignment',
        amount: isPending || isDisapproved ? 0 : amt,
        rawAmount: amt,
        statusLabel: isPending
          ? 'Pending GM Approval'
          : stLower.includes('withdrawn')
            ? 'Withdrawn'
            : isDisapproved
              ? 'Disapproved by GM'
              : 'Realigned (GM Approved)',
        tone: isPending ? 'pending' : isDisapproved ? 'returned' : 'realigned',
      });
    });

    let totalApproved = 0;
    let totalCommitted = 0;
    lineStatsMap.forEach((st) => {
      st.available = st.allocated - st.committed;
      st.utilizationPct = st.allocated > 0 ? Math.round((st.committed / st.allocated) * 100) : 0;
      totalApproved += st.allocated;
      totalCommitted += st.committed;
    });

    ledgerEntries.sort((a, b) => String(b.sortTs || '').localeCompare(String(a.sortTs || '')));

    return {
      lineStats: Array.from(lineStatsMap.values()),
      totalApproved,
      totalCommitted,
      totalAvailable: totalApproved - totalCommitted,
      ledgerEntries,
    };
  }

  function renderAllocationsView() {
    const { lineStats, totalApproved, totalCommitted, totalAvailable } = computeLedgerAndStats();

    if (kpiApprovedEl) kpiApprovedEl.textContent = formatPeso(totalApproved);
    if (kpiCommittedEl) kpiCommittedEl.textContent = formatPeso(totalCommitted);
    if (kpiAvailableEl) kpiAvailableEl.textContent = formatPeso(totalAvailable);
    if (budgetTabBadge) budgetTabBadge.textContent = String(lineStats.length);

    if (!allocTbody) return;
    const q = allocSearchQuery.trim().toLowerCase();
    const filtered = lineStats.filter(({ line }) => {
      if (allocFundFilter !== 'all') {
        const fs = String(line.fundSource || '').toLowerCase();
        if (!fs.includes(allocFundFilter.toLowerCase())) return false;
      }
      if (!q) return true;
      const hay = `${line.department || ''} ${line.deptCode || ''} ${line.accountCode || ''} ${line.lineTitle || ''} ${line.fundSource || ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (!filtered.length) {
      allocTbody.innerHTML =
        '<tr><td colspan="7" class="empty-cell">No department budget lines match your filter.</td></tr>';
      return;
    }

    allocTbody.innerHTML = filtered
      .map(({ line, allocated, committed, available, utilizationPct }) => {
        const pctBar = Math.max(0, Math.min(100, utilizationPct));
        let statusCls = 'is-ok';
        let statusText = `${utilizationPct}% Used`;
        if (available < 0) {
          statusCls = 'is-low';
          statusText = 'Over Budget';
        } else if (allocated > 0 && available / allocated <= 0.2) {
          statusCls = 'is-partial';
          statusText = `Low (${utilizationPct}%)`;
        }
        return `<tr data-row-detail-custom="1" data-budget-line-id="${escapeHtml(line.id)}" title="Click to view full budget line details">
          <td>
            <strong>${escapeHtml(line.accountCode || line.deptCode || 'ACCT')} &mdash; ${escapeHtml(line.lineTitle || 'Operating Budget')}</strong>
            <div class="budget-sub-meta">${escapeHtml(line.department || '')}${line.notes ? ` &bull; ${escapeHtml(line.notes)}` : ''}</div>
          </td>
          <td><span class="budget-fund-chip">${escapeHtml(line.fundSource || 'General Fund')}</span><div><small>FY ${escapeHtml(line.fiscalYear || CURRENT_YEAR)}</small></div></td>
          <td style="font-variant-numeric:tabular-nums;"><strong>${formatPeso(allocated)}</strong></td>
          <td style="font-variant-numeric:tabular-nums;">${formatPeso(committed)}</td>
          <td style="font-variant-numeric:tabular-nums;">
            <strong class="${available < 0 ? 'budget-neg-amt' : 'budget-pos-amt'}">${formatPeso(available)}</strong>
            <div class="budget-bar-track" aria-hidden="true"><div class="budget-bar-fill ${available < 0 ? 'is-over' : pctBar >= 80 ? 'is-warn' : ''}" style="width:${pctBar}%;"></div></div>
          </td>
          <td><span class="wh-status-badge ${statusCls}">${escapeHtml(statusText)}</span></td>
          <td style="white-space:nowrap;">
            <button type="button" class="budget-row-icon-btn" data-edit-budget-line="${escapeHtml(line.id)}" title="Edit Allocation" aria-label="Edit Allocation">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            </button>
          </td>
        </tr>`;
      })
      .join('');

    renderRealignmentRequests();
  }

  function getRealignStatus(rel) {
    const raw = String(rel?.status || '').trim();
    return raw || 'Approved';
  }

  function formatRealignTimestamp(rel) {
    if (rel?.decidedAt) {
      const d = new Date(rel.decidedAt);
      if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
    }
    if (rel?.createdAt) {
      const d = new Date(rel.createdAt);
      if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
    }
    if (rel?.createdAtMs) {
      const d = new Date(Number(rel.createdAtMs));
      if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
    }
    return '—';
  }

  function renderRealignmentRequests() {
    if (!realignRequestsTbody) return;
    const sorted = realignments
      .slice()
      .sort((a, b) => {
        const aPend = getRealignStatus(a).toLowerCase().includes('pending') ? 1 : 0;
        const bPend = getRealignStatus(b).toLowerCase().includes('pending') ? 1 : 0;
        if (bPend !== aPend) return bPend - aPend;
        const aTs = Number(a.createdAtMs || 0) || Date.parse(a.decidedAt || a.createdAt || '') || 0;
        const bTs = Number(b.createdAtMs || 0) || Date.parse(b.decidedAt || b.createdAt || '') || 0;
        return bTs - aTs;
      });

    const pendingCount = sorted.filter((r) => getRealignStatus(r).toLowerCase().includes('pending')).length;
    if (realignSectionMeta) {
      realignSectionMeta.textContent = pendingCount
        ? `${pendingCount} request${pendingCount === 1 ? '' : 's'} awaiting General Manager approval before funds move`
        : 'Inter-department transfer requests require General Manager approval before funds move';
    }

    if (!sorted.length) {
      realignRequestsTbody.innerHTML =
        '<tr><td colspan="4" class="empty-cell">No fund realignment requests submitted yet.</td></tr>';
      return;
    }

    realignRequestsTbody.innerHTML = sorted
      .slice(0, 12)
      .map((r) => {
        const status = getRealignStatus(r);
        const stLower = status.toLowerCase();
        const badgeCls = stLower.includes('pending')
          ? 'is-partial'
          : stLower.includes('disapproved') || stLower.includes('rejected') || stLower.includes('withdrawn')
            ? 'is-low'
            : 'is-ok';
        const statusLabel = stLower === 'approved' ? 'GM Approved' : status;
        const fromLbl = r.fromLabel || r.fromCode || 'Source';
        const toLbl = r.toLabel || r.toCode || 'Target';
        const whenTxt = formatRealignTimestamp(r);
        const decisionBy = r.approvedBy || r.disapprovedBy || r.actorName || 'Budget Officer';
        return `<tr data-row-detail-custom="1" data-realign-req-id="${escapeHtml(r.id || '')}" title="Click to inspect realignment request">
          <td>
            <strong>${escapeHtml(fromLbl)}</strong> &rarr; <strong>${escapeHtml(toLbl)}</strong>
            <div class="budget-sub-meta">${escapeHtml(r.memoRef || 'Realignment Request')}</div>
          </td>
          <td style="font-variant-numeric:tabular-nums;"><strong>${formatPeso(r.amount || 0)}</strong></td>
          <td>
            ${escapeHtml(r.reason || '—')}
            ${r.gmRemarks ? `<div class="budget-sub-meta">GM Remarks: ${escapeHtml(r.gmRemarks)}</div>` : ''}
          </td>
          <td>
            <span class="wh-status-badge ${badgeCls}">${escapeHtml(statusLabel)}</span>
            <div class="budget-sub-meta">${escapeHtml(decisionBy)} &bull; ${escapeHtml(whenTxt)}</div>
          </td>
        </tr>`;
      })
      .join('');
  }

  function openRealignRequestDetail(relId) {
    if (!window.LeyecoRowDetailModal?.open) return;
    const item = realignments.find((r) => r.id === relId);
    if (!item) return;
    const status = getRealignStatus(item);
    const stLower = status.toLowerCase();
    const isPending = stLower.includes('pending');
    const isDisapproved = stLower.includes('disapproved') || stLower.includes('rejected') || stLower.includes('withdrawn');
    const fromLbl = item.fromLabel || item.fromCode || 'Source';
    const toLbl = item.toLabel || item.toCode || 'Target';

    const actions = [];
    if (isPending) {
      actions.push({
        label: 'Withdraw Request',
        className: 'btn-outline danger',
        onClick: async () => {
          try {
            await updateDoc(doc(db, 'budget_realignments', item.id), {
              status: 'Withdrawn',
              gmRemarks: 'Withdrawn by Budget Officer before GM decision.',
              decidedAt: new Date().toISOString(),
              decidedAtMs: Date.now(),
              updatedAt: serverTimestamp(),
            });
            notify(`Withdrew realignment request ${item.memoRef || item.id}.`);
          } catch (err) {
            notify(`Failed to withdraw request: ${err.message}`, true);
          }
        },
      });
    }

    window.LeyecoRowDetailModal.open({
      eyebrow: 'Fund Realignment Request',
      title: `${fromLbl} → ${toLbl}`,
      subtitle: `${item.memoRef || 'Realignment'} • ${formatPeso(item.amount || 0)}`,
      accentRgb: isPending ? '79, 70, 229' : isDisapproved ? '220, 38, 38' : '22, 163, 74',
      metrics: [
        { label: 'Amount Requested', value: formatPeso(item.amount || 0) },
        {
          label: 'Approval Status',
          value: stLower === 'approved' ? 'GM Approved' : status,
          tone: isPending ? 'warn' : isDisapproved ? 'neg' : 'pos',
        },
      ],
      fields: [
        { label: 'From Budget Line', value: fromLbl },
        { label: 'To Budget Line', value: toLbl },
        { label: 'Requested By', value: item.actorName || item.createdBy || 'Budget Officer' },
        { label: 'Approved / Decided By', value: item.approvedBy || item.disapprovedBy || (isPending ? 'Pending General Manager' : '—') },
        { label: 'Date / Updated', value: formatRealignTimestamp(item) },
        { label: 'Justification / Memo', value: item.reason || '—', full: true },
        ...(item.gmRemarks ? [{ label: 'GM Remarks', value: item.gmRemarks, full: true }] : []),
      ],
      actions,
    });
  }

  function getFilteredLedgerEntries() {
    const { ledgerEntries } = computeLedgerAndStats();
    const q = ledgerSearchQuery.trim().toLowerCase();
    return ledgerEntries.filter((entry) => {
      if (ledgerTypeFilter !== 'all' && entry.kind !== ledgerTypeFilter) return false;
      if (ledgerDeptFilter !== 'all') {
        const dc = String(entry.deptCode || '').toUpperCase();
        if (dc !== ledgerDeptFilter && !String(entry.department || '').toUpperCase().includes(ledgerDeptFilter)) {
          return false;
        }
      }
      if (!q) return true;
      const hay = `${entry.refNo} ${entry.subRef} ${entry.cafNo} ${entry.department} ${entry.fundSource} ${entry.particulars} ${entry.statusLabel}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function renderLedgerView() {
    const { ledgerEntries } = computeLedgerAndStats();
    if (ledgerTabBadge) ledgerTabBadge.textContent = String(ledgerEntries.length);
    if (!ledgerTbody) return;

    const filtered = getFilteredLedgerEntries();
    if (!filtered.length) {
      ledgerTbody.innerHTML =
        '<tr><td colspan="6" class="empty-cell">No obligations, earmarks, or budget realignments recorded yet.</td></tr>';
      return;
    }

    ledgerTbody.innerHTML = filtered
      .map((e) => {
        const badgeCls =
          e.tone === 'returned'
            ? 'is-low'
            : e.tone === 'pending'
              ? 'is-partial'
              : e.tone === 'certified' || e.tone === 'realigned'
                ? 'is-ok'
                : 'is-zero';
        return `<tr data-row-detail-custom="1" data-ledger-entry-id="${escapeHtml(e.id)}" title="Click to view full ledger entry details">
          <td>
            <strong>${escapeHtml(e.refNo)}</strong>
            ${e.subRef ? `<div class="budget-sub-meta">${escapeHtml(e.subRef)}</div>` : ''}
          </td>
          <td>${escapeHtml(e.department)}<div class="budget-sub-meta">${escapeHtml(e.fundSource)}</div></td>
          <td>${escapeHtml(e.particulars)}</td>
          <td><span class="budget-fund-chip">${escapeHtml(e.cafNo)}</span></td>
          <td style="font-variant-numeric:tabular-nums;"><strong>${formatPeso(e.amount || e.rawAmount)}</strong></td>
          <td><span class="wh-status-badge ${badgeCls}">${escapeHtml(e.statusLabel)}</span></td>
        </tr>`;
      })
      .join('');
  }

  function renderAll() {
    renderAllocationsView();
    renderLedgerView();
    if (lastReviewReq && window.LeyecoBudgetWorkspace?.renderReviewFundsCallout) {
      const liveMatch = requisitions.find(
        (r) =>
          (lastReviewReq.id && r.id === lastReviewReq.id) ||
          (lastReviewReq.rf_control_no &&
            String(r.rf_control_no || r.rfControlNo || '').toUpperCase() ===
              String(lastReviewReq.rf_control_no || '').toUpperCase())
      );
      window.LeyecoBudgetWorkspace.renderReviewFundsCallout(liveMatch || lastReviewReq);
    }
  }

  function openBudgetLineModal(lineId = '') {
    if (!lineModal) return;
    const existing = lineId ? allocations.find((a) => a.id === lineId) : null;
    if (lineModalTitle) {
      lineModalTitle.textContent = existing ? `Edit Budget Line (${existing.accountCode || existing.deptCode})` : 'Add Department Budget Line';
    }
    if (lineIdInput) lineIdInput.value = existing ? existing.id : '';
    if (lineDeptInput) lineDeptInput.value = existing?.department || 'FSD (FINANCE SERVICES DEPARTMENT)';
    if (lineCodeInput) lineCodeInput.value = existing?.accountCode || '';
    if (lineTitleInput) lineTitleInput.value = existing?.lineTitle || '';
    if (lineFundInput) lineFundInput.value = existing?.fundSource || 'General Fund (OPEX)';
    if (lineYearInput) lineYearInput.value = String(existing?.fiscalYear || CURRENT_YEAR);
    if (lineAmountInput) lineAmountInput.value = String(existing?.annualBudget ?? '');
    if (lineNotesInput) lineNotesInput.value = existing?.notes || '';
    lineModal.classList.remove('hidden');
  }

  function closeBudgetLineModal() {
    lineModal?.classList.add('hidden');
  }

  function populateRealignDropdowns() {
    const { lineStats } = computeLedgerAndStats();
    const optsHtml = lineStats
      .map(
        ({ line, available }) =>
          `<option value="${escapeHtml(line.id)}">${escapeHtml(line.accountCode || line.deptCode)} — ${escapeHtml(line.lineTitle)} (Avail: ${escapeHtml(formatPeso(available))})</option>`
      )
      .join('');
    if (realignFromSelect) realignFromSelect.innerHTML = optsHtml;
    if (realignToSelect) {
      realignToSelect.innerHTML = optsHtml;
      if (lineStats.length > 1) {
        realignToSelect.selectedIndex = 1;
      }
    }
    updateRealignHint();
  }

  function updateRealignHint() {
    if (!realignAvailableHint || !realignFromSelect) return;
    const { lineStats } = computeLedgerAndStats();
    const src = lineStats.find((s) => s.line.id === realignFromSelect.value);
    realignAvailableHint.textContent = src
      ? `Available balance on source line: ${formatPeso(src.available)}`
      : 'Select a source budget line.';
  }

  function openRealignModal() {
    if (!realignModal) return;
    if (allocations.length < 2) {
      notify('At least two budget lines are needed before realigning funds.', true);
      return;
    }
    populateRealignDropdowns();
    if (realignAmountInput) realignAmountInput.value = '';
    if (realignMemoInput) realignMemoInput.value = '';
    realignModal.classList.remove('hidden');
  }

  function closeRealignModal() {
    realignModal?.classList.add('hidden');
  }

  // Event Listeners — Filters & Modals
  allocSearchInput?.addEventListener('input', () => {
    allocSearchQuery = allocSearchInput.value || '';
    renderAllocationsView();
  });
  allocFundSelect?.addEventListener('change', () => {
    allocFundFilter = allocFundSelect.value || 'all';
    renderAllocationsView();
  });
  ledgerSearchInput?.addEventListener('input', () => {
    ledgerSearchQuery = ledgerSearchInput.value || '';
    renderLedgerView();
  });
  ledgerTypeSelect?.addEventListener('change', () => {
    ledgerTypeFilter = ledgerTypeSelect.value || 'all';
    renderLedgerView();
  });
  ledgerDeptSelect?.addEventListener('change', () => {
    ledgerDeptFilter = ledgerDeptSelect.value || 'all';
    renderLedgerView();
  });

  const budgetBurgerBtn = document.getElementById('budgetActionsBurgerBtn');
  const budgetBurgerMenu = document.getElementById('budgetActionsBurgerMenu');

  function closeBudgetBurger() {
    if (!budgetBurgerMenu) return;
    budgetBurgerMenu.classList.add('hidden');
    budgetBurgerBtn?.setAttribute('aria-expanded', 'false');
  }

  budgetBurgerBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!budgetBurgerMenu) return;
    const willOpen = budgetBurgerMenu.classList.contains('hidden');
    budgetBurgerMenu.classList.toggle('hidden', !willOpen);
    budgetBurgerBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });

  document.addEventListener('click', (e) => {
    if (!budgetBurgerMenu || budgetBurgerMenu.classList.contains('hidden')) return;
    if (!e.target.closest('#budgetActionsBurgerWrap')) {
      closeBudgetBurger();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeBudgetBurger();
    }
  });

  openAddLineBtn?.addEventListener('click', () => {
    closeBudgetBurger();
    openBudgetLineModal('');
  });
  closeLineModalBtn?.addEventListener('click', closeBudgetLineModal);
  cancelLineBtn?.addEventListener('click', closeBudgetLineModal);

  function openBudgetLineDetail(lineId) {
    if (!window.LeyecoRowDetailModal?.open) return;
    const { lineStats, ledgerEntries } = computeLedgerAndStats();
    const hit = lineStats.find((s) => s.line.id === lineId);
    if (!hit) return;
    const { line, allocated, poCommitted, rfEarmarked, committed, available, utilizationPct } = hit;
    const code = line.accountCode || line.deptCode || 'ACCT';
    const deptCode = extractDeptCode(line.department || line.deptCode);
    const linked = ledgerEntries.filter((e) => {
      if (e.kind === 'realignment') {
        return String(e.department || '').toUpperCase().includes(code.toUpperCase()) ||
               String(e.particulars || '').toUpperCase().includes(code.toUpperCase()) ||
               String(e.deptCode || '').toUpperCase() === deptCode;
      }
      const matched = matchBudgetLine({
        budgetLineId: e.budgetLineId,
        department: e.department,
        fundSource: e.fundSource,
      });
      return matched && matched.id === line.id;
    });

    const linkedHtml = linked.length
      ? `<div>
          <div class="uni-rd-section-title">Linked Transactions (${linked.length})</div>
          <div class="uni-rd-linked-list">${linked
            .slice(0, 12)
            .map(
              (e) => `<div class="uni-rd-linked-item">
                <div class="uni-rd-linked-main">
                  <strong>${escapeHtml(e.refNo)}${e.subRef ? ` &bull; ${escapeHtml(e.subRef)}` : ''}</strong>
                  <span>${escapeHtml(e.particulars || '—')} &bull; ${escapeHtml(e.cafNo || '')}</span>
                </div>
                <div class="uni-rd-linked-side">
                  <span class="uni-rd-linked-amt">${formatPeso(e.amount || e.rawAmount)}</span>
                  <span class="wh-status-badge ${e.tone === 'returned' ? 'is-low' : e.tone === 'pending' ? 'is-partial' : e.tone === 'certified' || e.tone === 'realigned' ? 'is-ok' : 'is-zero'}">${escapeHtml(e.statusLabel)}</span>
                </div>
              </div>`
            )
            .join('')}</div>
        </div>`
      : `<div>
          <div class="uni-rd-section-title">Linked Transactions (0)</div>
          <div class="uni-rd-empty">No linked RF earmarks, PO obligations, or realignments on this budget line yet.</div>
        </div>`;

    window.LeyecoRowDetailModal.open({
      eyebrow: 'Department Budgets',
      title: `${code} — ${line.lineTitle || 'Operating Budget'}`,
      subtitle: `${line.department || ''} • FY ${line.fiscalYear || CURRENT_YEAR}`,
      accentRgb: '22, 163, 74',
      iconSvg: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22h18"></path><path d="M6 18v-7"></path><path d="M10 18v-7"></path><path d="M14 18v-7"></path><path d="M18 18v-7"></path><polygon points="12 2 20 7 4 7"></polygon></svg>',
      metrics: [
        { label: 'Annual Budget', value: formatPeso(allocated) },
        { label: 'Committed / Obligated', value: formatPeso(committed), tone: committed > 0 ? 'warn' : '' },
        { label: 'Available Balance', value: formatPeso(available), tone: available < 0 ? 'neg' : 'pos' },
        { label: 'Utilization', value: `${utilizationPct}%`, tone: available < 0 ? 'neg' : utilizationPct >= 80 ? 'warn' : 'pos' },
      ],
      progress: {
        label: 'Budget Utilization',
        percent: utilizationPct,
        rightText: available < 0 ? 'Over Budget' : `${utilizationPct}% Used`,
        tone: available < 0 ? 'over' : utilizationPct >= 80 ? 'warn' : 'ok',
      },
      fields: [
        { label: 'Account Code', value: code },
        { label: 'Department', value: line.department || '—' },
        { label: 'Fund Source', value: line.fundSource || 'General Fund (OPEX)' },
        { label: 'Fiscal Year', value: `FY ${line.fiscalYear || CURRENT_YEAR}` },
        { label: 'PO Obligations (CAF)', value: formatPeso(poCommitted) },
        { label: 'RF Earmarks (Pre-PO)', value: formatPeso(rfEarmarked) },
        { label: 'Scope / Notes', value: line.notes || 'No additional notes recorded.', full: true },
      ],
      extraHtml: linkedHtml,
      actions: [
        {
          label: 'Edit Allocation',
          primary: true,
          iconSvg: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>',
          onClick: () => openBudgetLineModal(line.id),
        },
      ],
    });
  }

  function openLedgerEntryDetail(entryId) {
    if (!window.LeyecoRowDetailModal?.open) return;
    const { ledgerEntries } = computeLedgerAndStats();
    const entry = ledgerEntries.find((x) => x.id === entryId);
    if (!entry) return;

    let extraHtml = '';
    if (entry.kind === 'rf') {
      const rfId = entryId.replace(/^rf_/, '');
      const req = requisitions.find((r) => r.id === rfId || String(r.rfControlNo || r.rf_control_no || '') === entry.refNo);
      const items = Array.isArray(req?.items) ? req.items : [];
      if (items.length) {
        const rowsHtml = items
          .map((it) => {
            const effQty = parseEffectivePurchaseQty(it);
            const unitCost = getItemUnitPrice(it);
            const sub = effQty * unitCost;
            return `<div class="uni-rd-linked-item">
              <div class="uni-rd-linked-main">
                <strong>${escapeHtml(it.description || it.item_name || it.name || 'Item')}</strong>
                <span>Req: ${escapeHtml(String(it.qty ?? it.quantity ?? '—'))} &bull; Bal. for Purchase: ${escapeHtml(String(it.balance_for_purchase ?? it.balanceForPurchase ?? '—'))} &bull; Unit Price: ${formatPeso(unitCost)}</span>
              </div>
              <div class="uni-rd-linked-side">
                <span class="uni-rd-linked-amt">${formatPeso(sub)}</span>
              </div>
            </div>`;
          })
          .join('');
        extraHtml = `<div><div class="uni-rd-section-title">Itemized Price Breakdown (${items.length})</div><div class="uni-rd-linked-list">${rowsHtml}</div></div>`;
      }
    }

    const typeLabel = entry.kind === 'po' ? 'PO Obligation (CAF)' : entry.kind === 'rf' ? 'RF Earmark' : 'Budget Realignment';
    window.LeyecoRowDetailModal.open({
      eyebrow: 'Budget Ledger',
      title: entry.refNo || 'Ledger Entry',
      subtitle: `${typeLabel}${entry.subRef ? ` • ${entry.subRef}` : ''}`,
      accentRgb: '2, 132, 199',
      iconSvg: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>',
      metrics: [
        { label: 'Active Amount', value: formatPeso(entry.amount), tone: entry.amount > 0 ? 'warn' : '' },
        { label: 'Raw / Original Amount', value: formatPeso(entry.rawAmount) },
        { label: 'Status', value: entry.statusLabel, tone: entry.tone === 'returned' ? 'neg' : entry.tone === 'certified' || entry.tone === 'realigned' ? 'pos' : '' },
      ],
      fields: [
        { label: 'Entry Type', value: typeLabel },
        { label: 'CAF / Tracking', value: entry.cafNo || '—' },
        { label: 'Department', value: entry.department || '—' },
        { label: 'Fund Source', value: entry.fundSource || '—' },
        { label: 'Recorded / Updated', value: entry.sortTs ? new Date(entry.sortTs).toLocaleString() : '—' },
        { label: 'Particulars / Purpose', value: entry.particulars || '—', full: true },
      ],
      extraHtml,
    });
  }

  allocTbody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-budget-line]');
    if (btn) {
      e.stopPropagation();
      openBudgetLineModal(btn.dataset.editBudgetLine || '');
      return;
    }
    const row = e.target.closest('tr[data-budget-line-id]');
    if (row) {
      openBudgetLineDetail(row.dataset.budgetLineId || '');
    }
  });

  ledgerTbody?.addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, select')) return;
    const row = e.target.closest('tr[data-ledger-entry-id]');
    if (row) {
      openLedgerEntryDetail(row.dataset.ledgerEntryId || '');
    }
  });

  realignRequestsTbody?.addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, select')) return;
    const row = e.target.closest('tr[data-realign-req-id]');
    if (row) {
      openRealignRequestDetail(row.dataset.realignReqId || '');
    }
  });

  lineForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser) return;
    const submitBtn = lineForm.querySelector('[type="submit"]');
    if (submitBtn?.disabled) return;

    const existingId = String(lineIdInput?.value || '').trim();
    const department = String(lineDeptInput?.value || '').trim();
    const deptCode = extractDeptCode(department);
    const accountCode = String(lineCodeInput?.value || '').trim().toUpperCase();
    const lineTitle = String(lineTitleInput?.value || '').trim();
    const fundSource = String(lineFundInput?.value || 'General Fund (OPEX)').trim();
    const fiscalYear = Number(lineYearInput?.value || CURRENT_YEAR) || CURRENT_YEAR;
    const annualBudget = Math.max(0, Number(lineAmountInput?.value || 0));
    const notes = String(lineNotesInput?.value || '').trim();

    if (!department || !accountCode || !lineTitle) {
      notify('Please complete department, account code, and budget line title.', true);
      return;
    }

    const docId = existingId || `budget_${deptCode.toLowerCase()}_${Date.now()}`;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
    }
    try {
      await setDoc(
        doc(db, 'budget_allocations', docId),
        {
          department,
          deptCode,
          accountCode,
          lineTitle,
          fundSource,
          fiscalYear,
          annualBudget,
          notes,
          updatedBy: currentActorName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      closeBudgetLineModal();
      notify(`Saved budget allocation ${accountCode} (${formatPeso(annualBudget)}).`);
    } catch (err) {
      notify(`Failed to save budget line: ${err.message}`, true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
      }
    }
  });

  openRealignBtn?.addEventListener('click', () => {
    closeBudgetBurger();
    openRealignModal();
  });
  openRealignSectionBtn?.addEventListener('click', () => {
    closeBudgetBurger();
    openRealignModal();
  });
  closeRealignModalBtn?.addEventListener('click', closeRealignModal);
  cancelRealignBtn?.addEventListener('click', closeRealignModal);
  realignFromSelect?.addEventListener('change', updateRealignHint);

  realignForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser) return;
    const submitBtn = realignForm.querySelector('[type="submit"]');
    if (submitBtn?.disabled) return;

    const fromId = realignFromSelect?.value || '';
    const toId = realignToSelect?.value || '';
    const amount = Number(realignAmountInput?.value || 0);
    const reason = String(realignMemoInput?.value || '').trim();

    if (!fromId || !toId || fromId === toId) {
      notify('Please select two different budget lines to realign funds.', true);
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('Enter a valid realignment amount greater than zero.', true);
      return;
    }
    if (!reason) {
      notify('Please enter a memo reference or reason for the budget realignment.', true);
      realignMemoInput?.focus();
      return;
    }

    const { lineStats } = computeLedgerAndStats();
    const srcStat = lineStats.find((s) => s.line.id === fromId);
    const dstStat = lineStats.find((s) => s.line.id === toId);
    if (!srcStat || !dstStat) return;

    const pendingOutgoing = realignments
      .filter((r) => String(r.status || '').toLowerCase().includes('pending') && r.fromId === srcStat.line.id)
      .reduce((sum, r) => sum + Math.max(0, Number(r.amount || 0)), 0);
    const effectiveAvailable = srcStat.available - pendingOutgoing;

    if (amount > effectiveAvailable) {
      notify(
        `Amount exceeds available balance on ${srcStat.line.accountCode} (${formatPeso(effectiveAvailable)} after pending requests).`,
        true
      );
      return;
    }

    const nextSeq = realignments.length + 1;
    const memoRef = `REALIGN-${CURRENT_YEAR}-${String(nextSeq).padStart(3, '0')}`;
    const fromCode = srcStat.line.accountCode || srcStat.line.deptCode;
    const toCode = dstStat.line.accountCode || dstStat.line.deptCode;
    const fromLabel = `${fromCode} — ${srcStat.line.lineTitle || srcStat.line.department}`;
    const toLabel = `${toCode} — ${dstStat.line.lineTitle || dstStat.line.department}`;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
    }
    try {
      await addDoc(collection(db, 'budget_realignments'), {
        fromId: srcStat.line.id,
        fromCode,
        fromLabel,
        fromDeptCode: srcStat.line.deptCode || extractDeptCode(srcStat.line.department),
        toId: dstStat.line.id,
        toCode,
        toLabel,
        toDeptCode: dstStat.line.deptCode || extractDeptCode(dstStat.line.department),
        fundSource: dstStat.line.fundSource || 'Budget Realignment',
        amount,
        reason,
        memoRef,
        status: 'Pending GM Approval',
        actorUid: currentUser.uid,
        actorName: currentActorName,
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
      });

      addDoc(collection(db, 'notifications'), {
        numericId: Date.now(),
        targetRole: 'General Manager',
        title: `Fund Realignment Request: ${memoRef}`,
        message: `${currentActorName} requested ${formatPeso(amount)} transfer from ${fromCode} to ${toCode}. Reason: ${reason}`,
        type: 'approval',
        ref: memoRef,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      closeRealignModal();
      notify(`Submitted realignment request (${memoRef}) for General Manager approval.`);
    } catch (err) {
      notify(`Failed to submit realignment request: ${err.message}`, true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
      }
    }
  });

  ledgerExportBtn?.addEventListener('click', () => {
    const rows = getFilteredLedgerEntries();
    if (!rows.length) {
      notify('No ledger rows to export.', true);
      return;
    }
    const csvEscape = (val) => `"${String(val ?? '').replaceAll('"', '""')}"`;
    const header = ['Reference No.', 'Sub Ref', 'Department', 'Fund Source', 'Particulars', 'CAF / Ref', 'Amount', 'Status'];
    const lines = [
      header.map(csvEscape).join(','),
      ...rows.map((r) =>
        [
          r.refNo,
          r.subRef,
          r.department,
          r.fundSource,
          r.particulars,
          r.cafNo,
          Number(r.amount || r.rawAmount || 0).toFixed(2),
          r.statusLabel,
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Budget_Ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  // Expose live budget check API to role_approver.js & po_signing_queue.js
  window.LeyecoBudgetWorkspace = {
    getAllocationOptions() {
      const { lineStats } = computeLedgerAndStats();
      return lineStats;
    },
    getBudgetCheckForRecord({ budgetLineId = '', department = '', fundSource = '', amount = 0 } = {}) {
      const { lineStats } = computeLedgerAndStats();
      const matched = matchBudgetLine({ budgetLineId, department, fundSource });
      if (!matched) {
        return { hasLines: false, line: null, allocated: 0, committed: 0, available: 0, remainingAfter: 0, sufficient: true };
      }
      const stat = lineStats.find((s) => s.line.id === matched.id);
      const allocated = stat ? stat.allocated : Number(matched.annualBudget || 0);
      const committed = stat ? stat.committed : 0;
      const available = stat ? stat.available : allocated;
      const reqAmt = Math.max(0, Number(amount || 0));
      return {
        hasLines: true,
        line: matched,
        allocated,
        committed,
        available,
        remainingAfter: available - reqAmt,
        sufficient: available >= reqAmt,
      };
    },
    suggestNextCafNo() {
      let maxSeq = 0;
      purchaseOrders.forEach((po) => {
        const m = String(po.cafNo || '').match(/CAF-\d{4}-(\d+)/i);
        if (m) maxSeq = Math.max(maxSeq, Number(m[1]) || 0);
      });
      return `CAF-${CURRENT_YEAR}-${String(maxSeq + 1).padStart(3, '0')}`;
    },
    renderReviewFundsCallout(req) {
      const container = document.getElementById('budgetReviewFundsCallout');
      if (!container) return;
      if (!req) {
        lastReviewReq = null;
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
      }
      lastReviewReq = req;
      const items = Array.isArray(req.items) ? req.items : [];
      const amt = getReqPurchaseAmount(req);
      const alreadyCommitted = isReqBudgetCommitted(req);
      const reqFundSource = String(req.source_of_fund || req.fundSource || '').trim();
      const check = allocations.length
        ? this.getBudgetCheckForRecord({
            budgetLineId: req.budgetLineId || '',
            department: req.department || '',
            fundSource: reqFundSource,
            amount: amt,
          })
        : { hasLines: false, line: null, available: 0, remainingAfter: 0, sufficient: true };

      const projectedAfter = alreadyCommitted ? check.available : check.available - amt;
      const sufficient = alreadyCommitted ? check.available >= 0 : check.sufficient;
      const cls = sufficient ? 'is-ok' : 'is-over';
      container.className = `budget-check-callout ${cls}`;

      const itemRowsHtml = items.length
        ? items
            .map((it) => {
              const reqQty = Number(it.qty ?? it.quantity ?? 0);
              const unit = String(it.unit || '').trim();
              const whInv = String(it.warehouse_inventory ?? '').trim();
              const effQty = parseEffectivePurchaseQty(it);
              const balDisplay = String(it.balance_for_purchase ?? '').trim() || `${effQty}${unit ? ` ${unit}` : ''}`;
              const unitPrice = getItemUnitPrice(it);
              const lineTotal =
                unitPrice > 0
                  ? effQty * unitPrice
                  : Math.max(0, Number(it.total_cost ?? it.totalCost ?? it.amount ?? 0));
              return `
                <tr>
                  <td>
                    <strong>${escapeHtml(it.description || it.desc || 'Item')}</strong>
                    ${whInv ? `<div class="budget-check-item-sub">Warehouse Stock: ${escapeHtml(whInv)}</div>` : ''}
                  </td>
                  <td class="num">${escapeHtml(reqQty)} ${escapeHtml(unit)}</td>
                  <td class="num"><strong>${escapeHtml(balDisplay)}</strong></td>
                  <td class="num">${unitPrice > 0 ? formatPeso(unitPrice) : '<span class="muted-zero">₱0.00</span>'}</td>
                  <td class="num"><strong>${formatPeso(lineTotal)}</strong></td>
                </tr>`;
            })
            .join('')
        : '<tr><td colspan="5" class="empty-cell">No items listed on this requisition.</td></tr>';

      const displayFundLabel = reqFundSource || check.line?.fundSource || 'General Fund (OPEX)';
      const headerHtml =
        check.hasLines && check.line
          ? `
          <div class="budget-check-callout-top">
            <div class="budget-check-callout-main">
              <strong>Budget &amp; Price Breakdown — ${escapeHtml(check.line.accountCode)} (${escapeHtml(check.line.lineTitle)})</strong>
              <span>
                Source of Fund: <b>${escapeHtml(displayFundLabel)}</b> &bull;
                Available: <b>${formatPeso(check.available)}</b> &bull;
                Est. Request Total: <b>${formatPeso(amt)}</b> &bull;
                ${alreadyCommitted ? 'Status: <b>Already Earmarked</b>' : `Projected Balance: <b>${formatPeso(projectedAfter)}</b>`}
              </span>
            </div>
            <span class="wh-status-badge ${sufficient ? 'is-ok' : 'is-low'}">${alreadyCommitted ? 'Earmarked' : sufficient ? 'Sufficient Funds' : 'Exceeds Line Budget'}</span>
          </div>`
          : `
          <div class="budget-check-callout-top">
            <div class="budget-check-callout-main">
              <strong>Itemized Price Breakdown (From Warehouse Check)</strong>
              <span>Source of Fund: <b>${escapeHtml(displayFundLabel)}</b> &bull; Est. Request Total: <b>${formatPeso(amt)}</b></span>
            </div>
          </div>`;

      container.innerHTML = `
        ${headerHtml}
        <div class="budget-check-items-wrap">
          <table class="budget-check-items-table">
            <thead>
              <tr>
                <th>Item Description</th>
                <th class="num">Req. Qty</th>
                <th class="num">Bal. for Purchase</th>
                <th class="num">Est. Unit Price</th>
                <th class="num">Subtotal</th>
              </tr>
            </thead>
            <tbody>${itemRowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="4" class="num"><strong>Total Estimated Purchase Amount</strong></td>
                <td class="num"><strong>${formatPeso(amt)}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
      `;
    },
  };

  async function seedDefaultAllocationsIfEmpty(list) {
    if (seedAttempted || list.length > 0 || !db) return;
    seedAttempted = true;
    try {
      await Promise.all(
        DEFAULT_BUDGET_SEED.map((item) =>
          setDoc(
            doc(db, 'budget_allocations', item.id),
            {
              ...item,
              updatedBy: 'System Default',
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        )
      );
    } catch {
      // Ignore if concurrent seed succeeded
    }
  }

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfgJson = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfgJson);
    auth = getAuth(app);
    db = cfgJson.firestoreDatabaseId
      ? getFirestore(app, cfgJson.firestoreDatabaseId)
      : getFirestore(app);

    const syncBudgetActorName = (userObj, docData = null) => {
      const popUser = typeof window.LeyecoUserPopover?.getCurrentUser === 'function' ? window.LeyecoUserPopover.getCurrentUser() : null;
      const resolved = String(
        docData?.full_name ||
          docData?.fullName ||
          docData?.name ||
          popUser?.full_name ||
          popUser?.fullName ||
          userObj?.full_name ||
          userObj?.fullName ||
          userObj?.displayName ||
          userObj?.email ||
          'Budget Officer'
      ).trim();
      if (resolved) currentActorName = resolved;
    };

    window.addEventListener('leyeco:user-updated', (ev) => {
      syncBudgetActorName(ev?.detail?.user || currentUser);
    });

    onEffectiveAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      syncBudgetActorName(user);
      getDoc(doc(db, 'users', user.uid))
        .then((snap) => {
          if (snap?.exists()) syncBudgetActorName(user, snap.data());
        })
        .catch(() => {});

      onSnapshot(
        collection(db, 'budget_allocations'),
        (snap) => {
          allocations = snap.docs
            .map((d) => ({ ...d.data(), id: d.id }))
            .sort((a, b) => String(a.accountCode || a.deptCode || '').localeCompare(String(b.accountCode || b.deptCode || '')));
          if (!allocations.length) {
            void seedDefaultAllocationsIfEmpty(allocations);
          }
          renderAll();
        },
        () => {}
      );

      onSnapshot(
        collection(db, 'requisitions'),
        (snap) => {
          requisitions = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          renderAll();
        },
        () => {}
      );

      onSnapshot(
        collection(db, 'purchase_orders'),
        (snap) => {
          purchaseOrders = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          renderAll();
        },
        () => {}
      );

      onSnapshot(
        collection(db, 'budget_realignments'),
        (snap) => {
          realignments = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          renderAll();
        },
        () => {}
      );
    });
  }

  init().catch((err) => console.warn('Budget workspace init:', err.message));
}
