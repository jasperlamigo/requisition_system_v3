/* ==========================================================================
 * General Manager Executive Oversight Workspace Module
 * Live Firestore-backed executive visibility:
 *   1. Executive Overview (Pipeline KPIs, Stage Bottlenecks, Priority Queue)
 *   2. Department Budget Overview (Read-only Annual, Committed, Available & Realignments)
 *   3. Monitoring & Audit (All Procurement RF->AOC->PO->RR + Audit Findings Log + CSV)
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
  if (!txt) return 'OTHER';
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

function getReqAmount(req) {
  if (!req) return 0;
  if (window.LeyecoRequisitionStore?.computeRequisitionTotal) {
    const storeTotal = Number(window.LeyecoRequisitionStore.computeRequisitionTotal(req) || 0);
    if (storeTotal > 0) return storeTotal;
  }
  const items = Array.isArray(req.items) ? req.items : [];
  if (items.length) {
    const sum = items.reduce((acc, it) => {
      const qty = parseEffectivePurchaseQty(it);
      const cost = getItemUnitPrice(it);
      const lineTotal = Number(it.total_cost ?? it.totalCost ?? it.amount ?? 0);
      return acc + (cost > 0 ? qty * cost : Math.max(0, Number.isFinite(lineTotal) ? lineTotal : 0));
    }, 0);
    if (sum > 0) return sum;
  }
  return Math.max(0, Number(req.totalEstimated ?? req.total_estimated ?? req.grandTotal ?? 0));
}

function getPoAmount(po) {
  if (!po) return 0;
  const val = Number(po.grandTotal ?? po.totalAmount ?? po.total ?? 0);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function isCancelledOrReturned(rec) {
  const st = String(rec?.status || '').toLowerCase();
  const stage = String(rec?.currentStage || rec?.current_stage || '').toLowerCase();
  return (
    st.includes('returned') ||
    st.includes('disapproved') ||
    st.includes('rejected') ||
    st.includes('cancelled') ||
    stage.includes('returned') ||
    stage.includes('disapproved')
  );
}

function isReqBudgetCommitted(req) {
  if (!req || isCancelledOrReturned(req)) return false;
  const st = String(req.status || '').toLowerCase();
  const stage = String(req.currentStage || req.current_stage || '').toLowerCase();
  if (st.includes('issued from stock') || stage.includes('issued from stock')) return false;
  const sigStatus = String(req?.signatories?.budget_approved?.status || '').toLowerCase();
  if (sigStatus === 'signed') return true;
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

function isPoDraftOrUnpriced(po) {
  const st = String(po?.status || '').toLowerCase();
  return Boolean(po?.isCanvassDraft) || st.includes('draft') || getPoAmount(po) <= 0;
}

function getReqRef(req) {
  return String(req?.rfControlNo || req?.rf_control_no || req?.id || '').trim();
}

function getPoRfRef(po) {
  return String(po?.rfNo || po?.reqNo || po?.rf_control_no || '').trim();
}

function getTransactionAmount(req, linkedPos = []) {
  const pricedPos = (linkedPos || []).filter((p) => isPoActiveCommitment(p) && !isPoDraftOrUnpriced(p));
  if (pricedPos.length) {
    return pricedPos.reduce((s, p) => s + getPoAmount(p), 0);
  }
  return getReqAmount(req);
}

function csvCell(v) {
  const s = String(v ?? '').replaceAll('"', '""');
  return `"${s}"`;
}

function downloadCsv(filename, headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  rows.forEach((r) => lines.push(r.map(csvCell).join(',')));
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function switchTabView(viewKey) {
  const tab = document.querySelector(`.req-top-tab[data-view="${viewKey}"]`);
  if (tab) tab.click();
}

function openDetailModal(payload) {
  if (window.LeyecoRowDetailModal?.open) {
    window.LeyecoRowDetailModal.open(payload);
  }
}

const overviewView = document.getElementById('viewGmOverview');
const budgetsView = document.getElementById('viewGmBudgets');
const monitoringView = document.getElementById('viewGmMonitoring');

if (overviewView || budgetsView || monitoringView) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let currentActorName = 'General Manager';
  let activeRealignItem = null;

  let requisitions = [];
  let rfqs = [];
  let aocs = [];
  let purchaseOrders = [];
  let receivingReports = [];
  let budgetAllocations = [];
  let budgetRealignments = [];
  let auditFindings = [];

  let monitoringSubView = 'all';
  let monitoringSearchQuery = '';
  let monitoringDeptFilter = 'all';
  let budgetSearchQuery = '';
  let budgetFundFilter = 'all';

  // Tab Badges
  const overviewTabBadge = document.getElementById('menuGmOverviewCount');
  const budgetsTabBadge = document.getElementById('menuGmBudgetsCount');
  const monitoringTabBadge = document.getElementById('menuGmMonitoringCount');

  // Overview DOM
  const ovKpiPendingCard = document.getElementById('gmOvKpiPendingCard');
  const ovKpiPendingCount = document.getElementById('gmOvKpiPendingCount');
  const ovKpiPendingMeta = document.getElementById('gmOvKpiPendingMeta');
  const ovKpiPipelineValue = document.getElementById('gmOvKpiPipelineValue');
  const ovKpiPipelineMeta = document.getElementById('gmOvKpiPipelineMeta');
  const ovKpiBudgetUsed = document.getElementById('gmOvKpiBudgetUsed');
  const ovKpiBudgetMeta = document.getElementById('gmOvKpiBudgetMeta');
  const ovKpiFindingsCard = document.getElementById('gmOvKpiFindingsCard');
  const ovKpiOpenFindings = document.getElementById('gmOvKpiOpenFindings');
  const ovKpiFindingsMeta = document.getElementById('gmOvKpiFindingsMeta');
  const ovPipelineBody = document.getElementById('gmOvPipelineBody');
  const ovPriorityBody = document.getElementById('gmOvPriorityBody');

  // Budgets DOM
  const budgetKpiApproved = document.getElementById('gmBudgetKpiApproved');
  const budgetKpiCommitted = document.getElementById('gmBudgetKpiCommitted');
  const budgetKpiAvailable = document.getElementById('gmBudgetKpiAvailable');
  const budgetSearchInput = document.getElementById('gmBudgetSearch');
  const budgetFundSelect = document.getElementById('gmBudgetFundFilter');
  const budgetTableBody = document.getElementById('gmBudgetTableBody');
  const budgetRealignBody = document.getElementById('gmBudgetRealignBody');
  const realignSectionMeta = document.getElementById('gmRealignSectionMeta');

  // Realignment Approval Modal DOM
  const gmRelModal = document.getElementById('gmRealignDecisionModal');
  const closeGmRelModalBtn = document.getElementById('closeGmRelModalBtn');
  const gmRelMeta = document.getElementById('gmRelMeta');
  const gmRelPath = document.getElementById('gmRelPath');
  const gmRelAmount = document.getElementById('gmRelAmount');
  const gmRelReason = document.getElementById('gmRelReason');
  const gmRelImpact = document.getElementById('gmRelImpact');
  const gmRelRemarks = document.getElementById('gmRelRemarks');
  const gmRelApproveBtn = document.getElementById('gmRelApproveBtn');
  const gmRelDisapproveBtn = document.getElementById('gmRelDisapproveBtn');

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    }
  }

  function getRealignStatus(rel) {
    const raw = String(rel?.status || '').trim();
    return raw || 'Approved';
  }

  function isRealignPending(rel) {
    return getRealignStatus(rel).toLowerCase().includes('pending');
  }

  // Monitoring & Audit DOM
  const monKpiActive = document.getElementById('gmMonKpiActive');
  const monKpiDeliveries = document.getElementById('gmMonKpiDeliveries');
  const monKpiFindings = document.getElementById('gmMonKpiFindings');
  const monSegButtons = Array.from(document.querySelectorAll('.gm-seg-btn[data-gm-mon]'));
  const monSearchInput = document.getElementById('gmMonSearch');
  const monDeptSelect = document.getElementById('gmMonDeptFilter');
  const monExportBtn = document.getElementById('gmMonExportCsvBtn');
  const monProcWrap = document.getElementById('gmMonProcWrap');
  const monProcBody = document.getElementById('gmMonProcBody');
  const monFindWrap = document.getElementById('gmMonFindWrap');
  const monFindBody = document.getElementById('gmMonFindBody');

  function resolveBudgetLinesWithMetrics() {
    const baseLines = budgetAllocations.length ? budgetAllocations : DEFAULT_BUDGET_SEED;
    const poCommittedByLine = new Map();
    const rfEarmarkedByLine = new Map();
    const committedByLine = new Map();
    const txCountByLine = new Map();
    baseLines.forEach((line) => {
      poCommittedByLine.set(line.id, 0);
      rfEarmarkedByLine.set(line.id, 0);
      committedByLine.set(line.id, 0);
      txCountByLine.set(line.id, 0);
    });

    const matchLineForRecord = ({ budgetLineId, department, fundSource }) => {
      if (!baseLines.length) return null;
      if (budgetLineId) {
        const byId = baseLines.find((b) => b.id === budgetLineId);
        if (byId) return byId;
      }
      const code = extractDeptCode(department);
      const fundLower = String(fundSource || '').trim().toLowerCase();
      const deptHits = code && code !== 'OTHER'
        ? baseLines.filter(
            (b) =>
              extractDeptCode(b.deptCode || b.department) === code ||
              String(b.deptCode || '').toUpperCase() === code
          )
        : [];
      if (deptHits.length) {
        if (fundLower) {
          const exact = deptHits.find((b) =>
            String(b.fundSource || '').toLowerCase().includes(fundLower.split(' ')[0])
          );
          if (exact) return exact;
        }
        return deptHits[0];
      }
      if (fundLower) {
        const anyFund = baseLines.find((b) =>
          String(b.fundSource || '').toLowerCase().includes(fundLower.split(' ')[0])
        );
        if (anyFund) return anyFund;
      }
      return baseLines[0];
    };

    const poCoveredRfs = new Set();
    purchaseOrders.forEach((po) => {
      const active = isPoActiveCommitment(po);
      const isDraftPo = isPoDraftOrUnpriced(po);
      const amt = getPoAmount(po);
      const rfRef = getPoRfRef(po);
      if (active && !isDraftPo && amt > 0 && rfRef) {
        poCoveredRfs.add(rfRef.toUpperCase());
      }
      if (!active || isDraftPo || amt <= 0) return;
      const line = matchLineForRecord({
        budgetLineId: po.budgetLineId,
        department: po.department,
        fundSource: po.fundSource,
      });
      if (!line) return;
      poCommittedByLine.set(line.id, (poCommittedByLine.get(line.id) || 0) + amt);
      committedByLine.set(line.id, (committedByLine.get(line.id) || 0) + amt);
      txCountByLine.set(line.id, (txCountByLine.get(line.id) || 0) + 1);
    });

    requisitions.forEach((req) => {
      if (!isReqBudgetCommitted(req)) return;
      const rf = getReqRef(req);
      const coveredByPo = Boolean(rf && poCoveredRfs.has(rf.toUpperCase()));
      if (coveredByPo) return;
      const amt = getReqAmount(req);
      if (amt <= 0) return;
      const line = matchLineForRecord({
        budgetLineId: req.budgetLineId,
        department: req.department,
        fundSource: req.fundSource,
      });
      if (!line) return;
      rfEarmarkedByLine.set(line.id, (rfEarmarkedByLine.get(line.id) || 0) + amt);
      committedByLine.set(line.id, (committedByLine.get(line.id) || 0) + amt);
      txCountByLine.set(line.id, (txCountByLine.get(line.id) || 0) + 1);
    });

    return baseLines.map((line) => {
      const annual = Math.max(0, Number(line.annualBudget || 0));
      const poCommitted = poCommittedByLine.get(line.id) || 0;
      const rfEarmarked = rfEarmarkedByLine.get(line.id) || 0;
      const committed = committedByLine.get(line.id) || 0;
      const available = annual - committed;
      const rawPct = annual > 0 ? Math.min(100, (committed / annual) * 100) : 0;
      const pct = rawPct > 0 && rawPct < 1 ? Number(rawPct.toFixed(1)) : Math.round(rawPct);
      return {
        ...line,
        annual,
        poCommitted,
        rfEarmarked,
        committed,
        available,
        pct,
        txCount: txCountByLine.get(line.id) || 0,
      };
    });
  }

  function classifyWorkflowStage(req, linkedAoc, linkedPos) {
    const st = String(req?.status || '').trim();
    const stage = String(req?.currentStage || req?.current_stage || '').trim();
    const combined = `${stage} ${st}`.toLowerCase();
    const nonDraftPos = (linkedPos || []).filter((p) => !Boolean(p?.isCanvassDraft) && !String(p?.status || '').toLowerCase().includes('draft'));

    if (combined.includes('returned') || combined.includes('disapproved') || combined.includes('rejected') || combined.includes('cancelled')) {
      return { key: 'returned', label: 'Returned / Cancelled' };
    }
    if (combined.includes('issued from stock') || combined.includes('completed')) {
      return { key: 'completed', label: 'Completed / Issued' };
    }
    if (nonDraftPos.some((p) => String(p.status || '').toLowerCase().includes('pending po gm'))) {
      return { key: 'gm', label: 'General Manager (RF / AOC / PO)' };
    }
    if (nonDraftPos.some((p) => {
      const ps = String(p.status || '').toLowerCase();
      return ps.includes('conforme') || ps.includes('delivery') || ps.includes('partial') || ps.includes('delivered');
    })) {
      return { key: 'delivery', label: 'Supplier & Warehouse Delivery' };
    }
    if (nonDraftPos.some((p) => {
      const ps = String(p.status || '').toLowerCase();
      return ps.includes('funds availability') || ps.includes('pre-audit');
    })) {
      return { key: 'po_sign', label: 'PO Budget & Pre-Audit' };
    }
    if (linkedAoc && String(linkedAoc.status || '').toLowerCase().includes('pending gm')) {
      return { key: 'gm', label: 'General Manager (RF / AOC / PO)' };
    }
    if (combined.includes('general manager') || combined.includes('pending gm')) {
      return { key: 'gm', label: 'General Manager (RF / AOC / PO)' };
    }
    if (combined.includes('bac') || combined.includes('canvass') || linkedAoc) {
      return { key: 'bac', label: 'BAC Canvassing & AOC' };
    }
    if (combined.includes('auditor')) return { key: 'auditor', label: 'Internal Auditor' };
    if (combined.includes('budget')) return { key: 'budget', label: 'Budget Officer' };
    if (combined.includes('warehouse')) return { key: 'warehouse', label: 'Warehouse Check' };
    if (combined.includes('department head')) return { key: 'dept_head', label: 'Department Head' };
    return { key: 'other', label: stage || st || 'In Progress' };
  }

  function renderOverview() {
    const reqPendingGm = requisitions.filter((r) => {
      const stage = String(r.currentStage || r.current_stage || '').toLowerCase();
      const st = String(r.status || '').toLowerCase();
      return !isCancelledOrReturned(r) && (stage === 'general manager' || st === 'pending gm approval');
    });
    const aocPendingGm = aocs.filter((a) => String(a.status || '').toLowerCase().includes('pending gm'));
    const poPendingGm = purchaseOrders.filter((p) => String(p.status || '').toLowerCase() === 'pending po gm approval');
    const realignPendingGm = budgetRealignments.filter(isRealignPending);
    const totalPendingGm = reqPendingGm.length + aocPendingGm.length + poPendingGm.length + realignPendingGm.length;

    if (overviewTabBadge) overviewTabBadge.textContent = String(totalPendingGm);
    if (ovKpiPendingCount) ovKpiPendingCount.textContent = String(totalPendingGm);
    if (ovKpiPendingMeta) {
      ovKpiPendingMeta.textContent = `RF: ${reqPendingGm.length} · AOC: ${aocPendingGm.length} · PO: ${poPendingGm.length} · Realign: ${realignPendingGm.length}`;
    }

    const activeReqs = requisitions.filter((r) => !isCancelledOrReturned(r));
    const poByReq = new Map();
    purchaseOrders.forEach((po) => {
      const rfKey = getPoRfRef(po).toUpperCase();
      if (!rfKey || !isPoActiveCommitment(po)) return;
      const list = poByReq.get(rfKey) || [];
      list.push(po);
      poByReq.set(rfKey, list);
    });
    const aocByReq = new Map();
    aocs.forEach((a) => {
      const rfKey = String(a.rfNo || a.rf_control_no || a.reqNo || '').trim().toUpperCase();
      if (rfKey) aocByReq.set(rfKey, a);
    });

    const totalPipelineVal = activeReqs.reduce((sum, r) => {
      const rfKey = getReqRef(r).toUpperCase();
      const pos = rfKey ? poByReq.get(rfKey) || [] : [];
      return sum + getTransactionAmount(r, pos);
    }, 0);

    const activePricedPosCount = purchaseOrders.filter((p) => isPoActiveCommitment(p) && !isPoDraftOrUnpriced(p)).length;
    if (ovKpiPipelineValue) ovKpiPipelineValue.textContent = formatPeso(totalPipelineVal);
    if (ovKpiPipelineMeta) {
      ovKpiPipelineMeta.textContent = `${activeReqs.length} active RF · ${activePricedPosCount} awarded PO`;
    }

    const budgetLines = resolveBudgetLinesWithMetrics();
    const totalBudget = budgetLines.reduce((s, b) => s + b.annual, 0);
    const totalCommitted = budgetLines.reduce((s, b) => s + b.committed, 0);
    const rawPctUsed = totalBudget > 0 ? Math.min(100, (totalCommitted / totalBudget) * 100) : 0;
    const pctUsedLabel = rawPctUsed > 0 && rawPctUsed < 1 ? rawPctUsed.toFixed(1) : String(Math.round(rawPctUsed));
    if (ovKpiBudgetUsed) ovKpiBudgetUsed.textContent = `${pctUsedLabel}%`;
    if (ovKpiBudgetMeta) ovKpiBudgetMeta.textContent = `${formatPeso(totalCommitted)} / ${formatPeso(totalBudget)}`;

    const openFindings = auditFindings.filter((f) => String(f.status || 'Open').toLowerCase() !== 'resolved');
    const critFindings = openFindings.filter((f) => {
      const sev = String(f.severity || '').toLowerCase();
      return sev === 'critical' || sev === 'high';
    });
    if (ovKpiOpenFindings) ovKpiOpenFindings.textContent = String(openFindings.length);
    if (ovKpiFindingsMeta) {
      ovKpiFindingsMeta.textContent = critFindings.length
        ? `${critFindings.length} high/critical open`
        : openFindings.length
          ? 'Monitor audit log'
          : 'All clear';
    }

    // Pipeline Stages Summary Table
    if (ovPipelineBody) {
      const stageBuckets = new Map();
      const ORDERED_BUCKETS = [
        'Department Head',
        'Warehouse Check',
        'Budget Officer',
        'Internal Auditor',
        'General Manager (RF / AOC / PO)',
        'BAC Canvassing & AOC',
        'PO Budget & Pre-Audit',
        'Supplier & Warehouse Delivery',
        'Completed / Issued',
        'Returned / Cancelled',
      ];
      ORDERED_BUCKETS.forEach((lbl) => stageBuckets.set(lbl, { label: lbl, items: [], value: 0 }));

      requisitions.forEach((req) => {
        const rf = getReqRef(req);
        const rfKey = rf.toUpperCase();
        const linkedAoc = rfKey ? aocByReq.get(rfKey) : null;
        const linkedPos = rfKey ? poByReq.get(rfKey) || [] : [];
        const info = classifyWorkflowStage(req, linkedAoc, linkedPos);
        const bucket = stageBuckets.get(info.label) || { label: info.label, items: [], value: 0 };
        const amt = getTransactionAmount(req, linkedPos);
        bucket.items.push({ rf: rf || 'RF', dept: extractDeptCode(req.department), amt, status: req.status || info.label });
        bucket.value += amt;
        stageBuckets.set(info.label, bucket);
      });

      const nonEmptyBuckets = Array.from(stageBuckets.values()).filter((b) => b.items.length > 0);
      const totalItemsCount = nonEmptyBuckets.reduce((s, b) => s + b.items.length, 0) || 1;

      if (!nonEmptyBuckets.length) {
        ovPipelineBody.innerHTML = '<tr><td colspan="4" class="empty-cell">No requisition or procurement records yet.</td></tr>';
      } else {
        ovPipelineBody.innerHTML = nonEmptyBuckets
          .map((b) => {
            const share = Math.round((b.items.length / totalItemsCount) * 100);
            const barClass = b.label.includes('General Manager') ? 'is-warn' : '';
            return `
              <tr class="gm-clickable-row" data-row-detail-custom="1" data-stage-label="${escapeHtml(b.label)}">
                <td><strong>${escapeHtml(b.label)}</strong></td>
                <td class="gm-tabular"><strong>${b.items.length}</strong> record${b.items.length === 1 ? '' : 's'}</td>
                <td class="gm-tabular"><strong>${formatPeso(b.value)}</strong></td>
                <td>
                  <div class="gm-tabular"><strong>${share}%</strong> of workflow</div>
                  <div class="budget-bar-track"><div class="budget-bar-fill ${barClass}" style="width:${share}%"></div></div>
                </td>
              </tr>`;
          })
          .join('');

        ovPipelineBody.querySelectorAll('tr[data-stage-label]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const lbl = tr.dataset.stageLabel;
            const bucket = stageBuckets.get(lbl);
            if (!bucket) return;
            const previewList = bucket.items
              .slice(0, 12)
              .map((it) => `${it.rf} (${it.dept}) — ${formatPeso(it.amt)}`)
              .join('\n');
            openDetailModal({
              eyebrow: 'Pipeline Stage Breakdown',
              title: lbl,
              subtitle: `${bucket.items.length} record(s) · Total ${formatPeso(bucket.value)}`,
              accentRgb: '217, 119, 6',
              fields: [
                { label: 'Workflow Stage', value: lbl },
                { label: 'Record Count', value: String(bucket.items.length) },
                { label: 'Combined Value', value: formatPeso(bucket.value) },
                {
                  label: 'Included Records',
                  value: previewList || 'No records',
                  full: true,
                },
              ],
            });
          });
        });
      }
    }

    // Priority & High-Value Active Transactions
    if (ovPriorityBody) {
      const priorityRows = activeReqs
        .map((req) => {
          const rf = getReqRef(req);
          const rfKey = rf.toUpperCase();
          const linkedAoc = rfKey ? aocByReq.get(rfKey) : null;
          const linkedPos = rfKey ? poByReq.get(rfKey) || [] : [];
          const amt = getTransactionAmount(req, linkedPos);
          const info = classifyWorkflowStage(req, linkedAoc, linkedPos);
          const needsGm = info.key === 'gm';
          return {
            req,
            rf,
            amt,
            info,
            needsGm,
            linkedAoc,
            linkedPos,
          };
        })
        .sort((a, b) => Number(b.needsGm) - Number(a.needsGm) || b.amt - a.amt)
        .slice(0, 8);

      if (!priorityRows.length) {
        ovPriorityBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No active requisitions found.</td></tr>';
      } else {
        ovPriorityBody.innerHTML = priorityRows
          .map((row) => {
            const dept = extractDeptCode(row.req.department);
            const requestor = row.req.requestor_name || row.req.requestor || 'Staff';
            const purpose = row.req.purpose || 'General request';
            const badgeCls = row.needsGm ? 'warn' : row.info.key === 'completed' ? 'success' : 'info';
            return `
              <tr class="gm-clickable-row" data-row-detail-custom="1" data-rf-no="${escapeHtml(row.rf)}">
                <td>
                  <strong>${escapeHtml(row.rf)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(dept)} · ${escapeHtml(requestor)}</div>
                </td>
                <td>${escapeHtml(purpose.length > 56 ? `${purpose.slice(0, 56)}...` : purpose)}</td>
                <td><span class="role-pill-badge ${badgeCls}">${escapeHtml(row.info.label)}</span></td>
                <td class="gm-tabular"><strong>${formatPeso(row.amt)}</strong></td>
                <td>${row.needsGm ? '<span class="role-pill-badge warn">Needs GM</span>' : escapeHtml(row.req.status || 'Active')}</td>
              </tr>`;
          })
          .join('');

        ovPriorityBody.querySelectorAll('tr[data-rf-no]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const row = priorityRows.find((r) => r.rf === tr.dataset.rfNo);
            if (!row) return;
            openDetailModal({
              eyebrow: 'Executive Transaction Summary',
              title: `${row.rf} — ${extractDeptCode(row.req.department)}`,
              subtitle: row.info.label,
              accentRgb: row.needsGm ? '217, 119, 6' : '29, 78, 216',
              fields: [
                { label: 'Control No.', value: row.rf },
                { label: 'Requestor', value: row.req.requestor_name || row.req.requestor || '—' },
                { label: 'Department', value: row.req.department || '—' },
                { label: 'Amount', value: formatPeso(row.amt) },
                { label: 'Workflow Stage', value: row.info.label },
                { label: 'Status', value: row.req.status || '—' },
                { label: 'Linked POs', value: row.linkedPos.length ? row.linkedPos.map((p) => `${p.poNo || p.id} (${p.status || 'Active'})`).join(', ') : 'None yet' },
                { label: 'AOC Status', value: row.linkedAoc ? `${row.linkedAoc.abstractNo || row.linkedAoc.id} — ${row.linkedAoc.status || 'Draft'}` : 'None yet' },
                { label: 'Purpose', value: row.req.purpose || '—', full: true },
              ],
            });
          });
        });
      }
    }
  }

  function renderBudgets() {
    const computed = resolveBudgetLinesWithMetrics();
    const totalApproved = computed.reduce((s, b) => s + b.annual, 0);
    const totalCommitted = computed.reduce((s, b) => s + b.committed, 0);
    const totalAvailable = totalApproved - totalCommitted;

    const pendingRealignCount = budgetRealignments.filter(isRealignPending).length;
    if (budgetsTabBadge) {
      budgetsTabBadge.textContent = String(pendingRealignCount > 0 ? pendingRealignCount : computed.length);
      budgetsTabBadge.classList.toggle('warn', pendingRealignCount > 0);
    }
    if (budgetKpiApproved) budgetKpiApproved.textContent = formatPeso(totalApproved);
    if (budgetKpiCommitted) budgetKpiCommitted.textContent = formatPeso(totalCommitted);
    if (budgetKpiAvailable) budgetKpiAvailable.textContent = formatPeso(totalAvailable);

    const q = budgetSearchQuery.trim().toLowerCase();
    const filtered = computed.filter((b) => {
      const matchFund =
        budgetFundFilter === 'all' || String(b.fundSource || '').toLowerCase() === budgetFundFilter.toLowerCase();
      const matchQuery =
        !q ||
        String(b.department || '').toLowerCase().includes(q) ||
        String(b.accountCode || '').toLowerCase().includes(q) ||
        String(b.lineTitle || '').toLowerCase().includes(q) ||
        String(b.fundSource || '').toLowerCase().includes(q);
      return matchFund && matchQuery;
    });

    if (budgetTableBody) {
      if (!filtered.length) {
        budgetTableBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No department budget lines match your filter.</td></tr>';
      } else {
        budgetTableBody.innerHTML = filtered
          .map((b) => {
            const barClass = b.pct >= 95 ? 'is-over' : b.pct >= 75 ? 'is-warn' : '';
            const availClass = b.available < 0 ? 'budget-neg-amt' : 'budget-pos-amt';
            return `
              <tr class="gm-clickable-row" data-row-detail-custom="1" data-budget-id="${escapeHtml(b.id)}">
                <td>
                  <strong>${escapeHtml(b.accountCode || b.deptCode)} — ${escapeHtml(b.lineTitle || b.department)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(b.department)} · ${escapeHtml(b.notes || 'Standard line')}</div>
                </td>
                <td>
                  <span class="budget-fund-chip">${escapeHtml(b.fundSource || 'General Fund')}</span>
                  <div class="gm-inline-meta">FY ${escapeHtml(String(b.fiscalYear || CURRENT_YEAR))}</div>
                </td>
                <td class="gm-tabular"><strong>${formatPeso(b.annual)}</strong></td>
                <td class="gm-tabular">${formatPeso(b.committed)}</td>
                <td class="gm-tabular ${availClass}"><strong>${formatPeso(b.available)}</strong></td>
                <td>
                  <div class="gm-tabular"><strong>${b.pct}%</strong> Used</div>
                  <div class="budget-bar-track"><div class="budget-bar-fill ${barClass}" style="width:${b.pct}%"></div></div>
                </td>
              </tr>`;
          })
          .join('');

        budgetTableBody.querySelectorAll('tr[data-budget-id]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const line = computed.find((b) => b.id === tr.dataset.budgetId);
            if (!line) return;
            openDetailModal({
              eyebrow: 'Department Budget Allocation (Read-Only)',
              title: `${line.accountCode || line.deptCode} — ${line.lineTitle || line.department}`,
              subtitle: `${line.department} · FY ${line.fiscalYear || CURRENT_YEAR}`,
              accentRgb: '22, 163, 74',
              fields: [
                { label: 'Account Code', value: line.accountCode || line.deptCode },
                { label: 'Fund Source', value: line.fundSource || 'General Fund' },
                { label: 'Annual Budget', value: formatPeso(line.annual) },
                { label: 'PO Obligations (CAF)', value: formatPeso(line.poCommitted) },
                { label: 'RF Earmarks (Pre-PO)', value: formatPeso(line.rfEarmarked) },
                { label: 'Total Committed', value: formatPeso(line.committed) },
                { label: 'Available Balance', value: formatPeso(line.available) },
                { label: 'Utilization Rate', value: `${line.pct}% (${line.txCount} active transaction${line.txCount === 1 ? '' : 's'})` },
                { label: 'Line Scope & Notes', value: line.notes || '—', full: true },
              ],
            });
          });
        });
      }
    }

    const openRealignReviewModal = (item) => {
      if (!gmRelModal || !item) return;
      activeRealignItem = item;
      const fromLbl = item.fromLabel || item.fromCode || item.fromDept || 'Source';
      const toLbl = item.toLabel || item.toCode || item.toDept || 'Target';
      const amt = Math.max(0, Number(item.amount || 0));
      const metricsNow = resolveBudgetLinesWithMetrics();
      const srcLine = metricsNow.find((b) => b.id === item.fromId) ||
        metricsNow.find((b) => (b.accountCode || b.deptCode) === item.fromCode);
      const dstLine = metricsNow.find((b) => b.id === item.toId) ||
        metricsNow.find((b) => (b.accountCode || b.deptCode) === item.toCode);

      if (gmRelMeta) {
        gmRelMeta.textContent = `${item.memoRef || 'REALIGN'} · Requested by ${item.actorName || item.createdBy || 'Budget Officer'}`;
      }
      if (gmRelPath) gmRelPath.textContent = `${fromLbl} → ${toLbl}`;
      if (gmRelAmount) gmRelAmount.textContent = formatPeso(amt);
      if (gmRelReason) gmRelReason.textContent = item.reason || item.memo || 'No justification provided.';
      if (gmRelRemarks) gmRelRemarks.value = '';

      if (gmRelImpact) {
        const srcAvailAfter = srcLine ? srcLine.available - amt : 0;
        const dstAvailAfter = dstLine ? dstLine.available + amt : amt;
        const srcLow = srcLine && srcAvailAfter < 0;
        gmRelImpact.innerHTML = `
          <div class="gm-rel-impact-card">
            <span class="gm-rel-impact-k">Source Line After Transfer</span>
            <strong>${escapeHtml(srcLine ? (srcLine.accountCode || srcLine.deptCode) : (item.fromCode || 'Source'))}</strong>
            <span class="gm-tabular ${srcLow ? 'budget-neg-amt' : ''}">
              ${srcLine ? `${formatPeso(srcLine.available)} → <b>${formatPeso(srcAvailAfter)}</b>` : 'Line unavailable'}
            </span>
          </div>
          <div class="gm-rel-impact-card">
            <span class="gm-rel-impact-k">Destination Line After Transfer</span>
            <strong>${escapeHtml(dstLine ? (dstLine.accountCode || dstLine.deptCode) : (item.toCode || 'Target'))}</strong>
            <span class="gm-tabular budget-pos-amt">
              ${dstLine ? `${formatPeso(dstLine.available)} → <b>${formatPeso(dstAvailAfter)}</b>` : 'Line unavailable'}
            </span>
          </div>
        `;
      }

      gmRelModal.classList.remove('hidden');
    };

    if (budgetRealignBody) {
      const getRealignTs = (r) =>
        Number(r.createdAtMs || 0) || Date.parse(r.decidedAt || r.createdAt || r.timestamp || '') || 0;
      const getRealignWhen = (r) => {
        if (r.decidedAt) {
          const d = new Date(r.decidedAt);
          if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
        }
        if (r.timestamp) return String(r.timestamp);
        if (r.createdAt) {
          const d = new Date(r.createdAt);
          if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
        }
        if (r.createdAtMs) {
          const d = new Date(Number(r.createdAtMs));
          if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-PH');
        }
        return '—';
      };

      const sortedRealigns = budgetRealignments
        .slice()
        .sort((a, b) => {
          const aPend = isRealignPending(a) ? 1 : 0;
          const bPend = isRealignPending(b) ? 1 : 0;
          if (bPend !== aPend) return bPend - aPend;
          return getRealignTs(b) - getRealignTs(a);
        })
        .slice(0, 14);

      if (realignSectionMeta) {
        realignSectionMeta.textContent = pendingRealignCount
          ? `${pendingRealignCount} request${pendingRealignCount === 1 ? '' : 's'} awaiting General Manager approval before funds move`
          : 'Inter-department transfers requiring General Manager approval';
      }

      if (!sortedRealigns.length) {
        budgetRealignBody.innerHTML = '<tr><td colspan="4" class="empty-cell">No fund realignments recorded yet.</td></tr>';
      } else {
        budgetRealignBody.innerHTML = sortedRealigns
          .map((r) => {
            const fromLbl = r.fromLabel || r.fromCode || r.fromDept || '—';
            const toLbl = r.toLabel || r.toCode || r.toDept || '—';
            const memoTxt = r.reason || r.memo || 'Fund adjustment';
            const actorTxt = r.actorName || r.createdBy || 'Budget Officer';
            const whenTxt = getRealignWhen(r);
            const status = getRealignStatus(r);
            const stLower = status.toLowerCase();
            const isPend = stLower.includes('pending');
            const isDisapproved = stLower.includes('disapproved') || stLower.includes('rejected') || stLower.includes('withdrawn');
            const badgeCls = isPend ? 'warn' : isDisapproved ? 'danger' : 'success';
            const statusLbl = stLower === 'approved' ? 'GM Approved' : status;
            const deciderTxt = r.approvedBy || r.disapprovedBy || actorTxt;
            return `
            <tr class="gm-clickable-row" data-row-detail-custom="1" data-realign-id="${escapeHtml(r.id || '')}">
              <td>
                <strong>${escapeHtml(fromLbl)}</strong> &rarr; <strong>${escapeHtml(toLbl)}</strong>
                <div class="gm-inline-meta">${escapeHtml(r.memoRef || 'Realignment')} · By ${escapeHtml(actorTxt)}</div>
              </td>
              <td class="gm-tabular"><strong>${formatPeso(r.amount || 0)}</strong></td>
              <td>
                ${escapeHtml(memoTxt)}
                ${r.gmRemarks ? `<div class="gm-inline-meta">GM Remarks: ${escapeHtml(r.gmRemarks)}</div>` : ''}
              </td>
              <td>
                <div class="gm-rel-status-cell">
                  <span class="role-pill-badge ${badgeCls}">${escapeHtml(statusLbl)}</span>
                  ${isPend ? `<button type="button" class="btn-outline gm-rel-review-btn" data-gm-review-rel="${escapeHtml(r.id || '')}">Review</button>` : ''}
                </div>
                <div class="gm-inline-meta">${escapeHtml(deciderTxt)} · ${escapeHtml(whenTxt)}</div>
              </td>
            </tr>`;
          })
          .join('');

        budgetRealignBody.querySelectorAll('tr[data-realign-id]').forEach((tr, idx) => {
          tr.addEventListener('click', (ev) => {
            const item = sortedRealigns[idx];
            if (!item) return;
            if (isRealignPending(item) || ev.target.closest('[data-gm-review-rel]')) {
              openRealignReviewModal(item);
              return;
            }
            const fromLbl = item.fromLabel || item.fromCode || item.fromDept || 'Source';
            const toLbl = item.toLabel || item.toCode || item.toDept || 'Target';
            const status = getRealignStatus(item);
            openDetailModal({
              eyebrow: 'Budget Realignment Record',
              title: `${fromLbl} → ${toLbl}`,
              subtitle: `${item.memoRef || 'Realignment'} · ${formatPeso(item.amount || 0)}`,
              accentRgb: status.toLowerCase().includes('disapproved') ? '220, 38, 38' : '22, 163, 74',
              fields: [
                { label: 'From Line', value: fromLbl },
                { label: 'To Line', value: toLbl },
                { label: 'Amount Realigned', value: formatPeso(item.amount || 0) },
                { label: 'Status', value: status === 'Approved' ? 'GM Approved' : status },
                { label: 'Requested By', value: item.actorName || item.createdBy || 'Budget Officer' },
                { label: 'Decided By', value: item.approvedBy || item.disapprovedBy || item.actorName || '—' },
                { label: 'Date & Time', value: getRealignWhen(item) },
                { label: 'Memo / Justification', value: item.reason || item.memo || '—', full: true },
                ...(item.gmRemarks ? [{ label: 'GM Remarks', value: item.gmRemarks, full: true }] : []),
              ],
            });
          });
        });
      }
    }
  }

  function renderMonitoring() {
    const aocByReq = new Map();
    aocs.forEach((a) => {
      const rfKey = String(a.rfNo || a.rf_control_no || a.reqNo || '').trim().toUpperCase();
      if (rfKey) aocByReq.set(rfKey, a);
    });
    const poByReq = new Map();
    purchaseOrders.forEach((po) => {
      const rfKey = getPoRfRef(po).toUpperCase();
      if (!rfKey) return;
      const list = poByReq.get(rfKey) || [];
      list.push(po);
      poByReq.set(rfKey, list);
    });
    const rrByPo = new Map();
    receivingReports.forEach((rr) => {
      const key = String(rr.poNo || rr.poId || '').trim().toUpperCase();
      if (key) rrByPo.set(key, rr);
    });
    const openFindingsByRef = new Map();
    auditFindings.forEach((f) => {
      if (String(f.status || 'Open').toLowerCase() === 'resolved') return;
      const ref = String(f.referenceNo || f.refNo || '').trim().toUpperCase();
      if (ref) openFindingsByRef.set(ref, (openFindingsByRef.get(ref) || 0) + 1);
    });

    const activeReqs = requisitions.filter((r) => !isCancelledOrReturned(r));
    const deliveryOrCompleted = activeReqs.filter((r) => {
      const rfKey = getReqRef(r).toUpperCase();
      const pos = rfKey ? poByReq.get(rfKey) || [] : [];
      const st = String(r.status || '').toLowerCase();
      return st.includes('completed') || st.includes('issued') || pos.some((p) => {
        const ps = String(p.status || '').toLowerCase();
        return ps.includes('conforme') || ps.includes('delivery') || ps.includes('partial') || ps.includes('delivered') || ps.includes('completed');
      });
    });
    const openFindings = auditFindings.filter((f) => String(f.status || 'Open').toLowerCase() !== 'resolved');

    if (monitoringTabBadge) monitoringTabBadge.textContent = String(openFindings.length);
    if (monKpiActive) monKpiActive.textContent = String(activeReqs.length);
    if (monKpiDeliveries) monKpiDeliveries.textContent = String(deliveryOrCompleted.length);
    if (monKpiFindings) monKpiFindings.textContent = String(openFindings.length);

    monSegButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gmMon === monitoringSubView);
    });

    const showFindings = monitoringSubView === 'findings';
    if (monProcWrap) monProcWrap.classList.toggle('hidden', showFindings);
    if (monFindWrap) monFindWrap.classList.toggle('hidden', !showFindings);

    const q = monitoringSearchQuery.trim().toLowerCase();
    const deptFilter = monitoringDeptFilter;

    if (!showFindings && monProcBody) {
      const sourceReqs = monitoringSubView === 'delivery' ? deliveryOrCompleted : requisitions;
      const rows = sourceReqs.filter((req) => {
        const deptCode = extractDeptCode(req.department);
        if (deptFilter !== 'all' && deptCode !== deptFilter) return false;
        if (!q) return true;
        const rf = getReqRef(req).toLowerCase();
        const pos = poByReq.get(rf.toUpperCase()) || [];
        const poTxt = pos.map((p) => `${p.poNo || ''} ${p.supplierName || p.supplier || ''}`).join(' ').toLowerCase();
        return (
          rf.includes(q) ||
          String(req.requestor_name || req.requestor || '').toLowerCase().includes(q) ||
          String(req.department || '').toLowerCase().includes(q) ||
          String(req.purpose || '').toLowerCase().includes(q) ||
          poTxt.includes(q)
        );
      });

      if (!rows.length) {
        monProcBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No procurement records match your current filter.</td></tr>';
      } else {
        monProcBody.innerHTML = rows
          .slice(0, 80)
          .map((req) => {
            const rf = getReqRef(req);
            const rfKey = rf.toUpperCase();
            const linkedAoc = rfKey ? aocByReq.get(rfKey) : null;
            const linkedPos = rfKey ? poByReq.get(rfKey) || [] : [];
            const linkedRrs = linkedPos.map((p) => rrByPo.get(String(p.poNo || p.id || '').trim().toUpperCase())).filter(Boolean);
            const info = classifyWorkflowStage(req, linkedAoc, linkedPos);
            const amt = getTransactionAmount(req, linkedPos);
            const dept = extractDeptCode(req.department);
            const requestor = req.requestor_name || req.requestor || 'Staff';
            const poLabel = linkedPos.length ? linkedPos.map((p) => p.poNo || p.id).join(', ') : 'No PO yet';
            const rrLabel = linkedRrs.length
              ? `RR Logged (${linkedRrs.map((x) => x.rrNo || 'RR').join(', ')})`
              : linkedPos.length
                ? linkedPos[0].status || 'PO Active'
                : req.status || 'In Review';
            const refFlags =
              (openFindingsByRef.get(rfKey) || 0) +
              linkedPos.reduce((s, p) => s + (openFindingsByRef.get(String(p.poNo || '').toUpperCase()) || 0), 0);
            const complianceBadge = refFlags
              ? `<span class="role-pill-badge danger">${refFlags} Open Finding${refFlags > 1 ? 's' : ''}</span>`
              : '<span class="role-pill-badge success">Clear</span>';
            return `
              <tr class="gm-clickable-row" data-row-detail-custom="1" data-mon-rf="${escapeHtml(rf)}">
                <td>
                  <strong>${escapeHtml(rf)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(poLabel)}</div>
                </td>
                <td>
                  <strong>${escapeHtml(dept)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(requestor)}</div>
                </td>
                <td>${escapeHtml((req.purpose || '—').slice(0, 52))}${String(req.purpose || '').length > 52 ? '...' : ''}</td>
                <td>
                  <strong>${escapeHtml(info.label)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(rrLabel)}</div>
                </td>
                <td class="gm-tabular"><strong>${formatPeso(amt)}</strong></td>
                <td>${complianceBadge}</td>
              </tr>`;
          })
          .join('');

        monProcBody.querySelectorAll('tr[data-mon-rf]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const rf = tr.dataset.monRf;
            const rfKey = String(rf || '').toUpperCase();
            const req = rows.find((r) => getReqRef(r).toUpperCase() === rfKey);
            if (!req) return;
            const linkedAoc = rfKey ? aocByReq.get(rfKey) : null;
            const linkedPos = rfKey ? poByReq.get(rfKey) || [] : [];
            const linkedRrs = linkedPos.map((p) => rrByPo.get(String(p.poNo || p.id || '').trim().toUpperCase())).filter(Boolean);
            const amt = getTransactionAmount(req, linkedPos);
            const info = classifyWorkflowStage(req, linkedAoc, linkedPos);
            openDetailModal({
              eyebrow: 'Procurement Lifecycle Oversight',
              title: `${rf} — ${extractDeptCode(req.department)}`,
              subtitle: `${info.label} · ${formatPeso(amt)}`,
              accentRgb: '29, 78, 216',
              fields: [
                { label: 'Requisition No.', value: rf },
                { label: 'Requestor', value: req.requestor_name || req.requestor || '—' },
                { label: 'Department', value: req.department || '—' },
                { label: 'Total Amount', value: formatPeso(amt) },
                { label: 'Current Stage', value: info.label },
                { label: 'Status', value: req.status || '—' },
                { label: 'AOC Reference', value: linkedAoc ? `${linkedAoc.abstractNo || linkedAoc.id} (${linkedAoc.status || 'Draft'})` : 'Pending / N/A' },
                { label: 'Purchase Order(s)', value: linkedPos.length ? linkedPos.map((p) => `${p.poNo || p.id} — ${p.supplierName || p.supplier || 'Supplier'} (${p.status || 'Active'})`).join('\n') : 'None yet', full: linkedPos.length > 0 },
                { label: 'Receiving Report(s)', value: linkedRrs.length ? linkedRrs.map((x) => `${x.rrNo || 'RR'} — ${x.status || 'Received'}`).join(', ') : 'Pending delivery' },
                { label: 'Purpose', value: req.purpose || '—', full: true },
              ],
            });
          });
        });
      }
    }

    if (showFindings && monFindBody) {
      const fRows = auditFindings.filter((f) => {
        const rawDept = f.deptCode || f.department || '';
        const deptCode = extractDeptCode(rawDept);
        if (deptFilter !== 'all' && deptCode !== deptFilter) return false;
        if (!q) return true;
        return (
          String(f.referenceNo || f.refNo || '').toLowerCase().includes(q) ||
          String(f.title || f.observation || '').toLowerCase().includes(q) ||
          String(f.correctiveAction || '').toLowerCase().includes(q) ||
          String(rawDept).toLowerCase().includes(q)
        );
      });

      if (!fRows.length) {
        monFindBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No audit findings match your filter.</td></tr>';
      } else {
        monFindBody.innerHTML = fRows
          .map((f, idx) => {
            const ref = f.referenceNo || f.refNo || 'General';
            const deptLbl = extractDeptCode(f.deptCode || f.department);
            const sev = String(f.severity || 'Medium');
            const sevLower = sev.toLowerCase();
            const sevCls = sevLower === 'critical' || sevLower === 'high' ? 'danger' : sevLower === 'medium' ? 'warn' : 'info';
            const st = String(f.status || 'Open');
            const stCls = st.toLowerCase() === 'resolved' ? 'success' : st.toLowerCase() === 'in review' ? 'info' : 'warn';
            const due = f.targetDate || f.dueDate || '—';
            const auditor = f.loggedBy || f.auditorName || 'Internal Auditor';
            return `
              <tr class="gm-clickable-row" data-row-detail-custom="1" data-find-idx="${idx}">
                <td>
                  <strong>${escapeHtml(ref)}</strong>
                  <div class="gm-inline-meta">${escapeHtml(deptLbl)}</div>
                </td>
                <td>
                  <strong>${escapeHtml(f.title || f.observation || 'Audit Observation')}</strong>
                  <div class="gm-inline-meta">${escapeHtml((f.correctiveAction || 'Pending action').slice(0, 68))}</div>
                </td>
                <td><span class="role-pill-badge ${sevCls}">${escapeHtml(sev)}</span></td>
                <td>${escapeHtml(due)}</td>
                <td><span class="role-pill-badge ${stCls}">${escapeHtml(st)}</span></td>
                <td>${escapeHtml(auditor)}</td>
              </tr>`;
          })
          .join('');

        monFindBody.querySelectorAll('tr[data-find-idx]').forEach((tr) => {
          tr.addEventListener('click', () => {
            const f = fRows[Number(tr.dataset.findIdx)];
            if (!f) return;
            const ref = f.referenceNo || f.refNo || 'General';
            const deptVal = f.deptCode || f.department || '—';
            openDetailModal({
              eyebrow: 'Internal Audit Finding',
              title: f.title || f.observation || 'Audit Observation',
              subtitle: `${ref} · ${extractDeptCode(deptVal)} · ${f.severity || 'Medium'}`,
              accentRgb: String(f.status || '').toLowerCase() === 'resolved' ? '22, 163, 74' : '220, 38, 38',
              fields: [
                { label: 'Reference No.', value: ref },
                { label: 'Department', value: deptVal },
                { label: 'Category', value: f.category || 'Compliance' },
                { label: 'Severity', value: f.severity || 'Medium' },
                { label: 'Status', value: f.status || 'Open' },
                { label: 'Target Due Date', value: f.targetDate || f.dueDate || '—' },
                { label: 'Logged By', value: f.loggedBy || f.auditorName || 'Internal Auditor' },
                { label: 'Observation', value: f.title || f.observation || '—', full: true },
                { label: 'Corrective Action Required', value: f.correctiveAction || '—', full: true },
              ],
            });
          });
        });
      }
    }
  }

  function renderAll() {
    renderOverview();
    renderBudgets();
    renderMonitoring();
  }

  // Event listeners
  ovKpiPendingCard?.addEventListener('click', () => {
    const reqPending = requisitions.some((r) => !isCancelledOrReturned(r) && String(r.currentStage || r.current_stage || '').toLowerCase() === 'general manager');
    const aocPending = aocs.some((a) => String(a.status || '').toLowerCase().includes('pending gm'));
    const poPending = purchaseOrders.some((p) => String(p.status || '').toLowerCase() === 'pending po gm approval');
    if (reqPending) switchTabView('awaiting');
    else if (aocPending) switchTabView('aoc-matrix');
    else if (poPending) switchTabView('po-signing-queue');
    else switchTabView('awaiting');
  });

  ovKpiFindingsCard?.addEventListener('click', () => {
    monitoringSubView = 'findings';
    switchTabView('gm-monitoring');
    renderMonitoring();
  });

  budgetSearchInput?.addEventListener('input', (e) => {
    budgetSearchQuery = e.target.value || '';
    renderBudgets();
  });
  budgetFundSelect?.addEventListener('change', (e) => {
    budgetFundFilter = e.target.value || 'all';
    renderBudgets();
  });

  monSegButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      monitoringSubView = btn.dataset.gmMon || 'all';
      renderMonitoring();
    });
  });

  monSearchInput?.addEventListener('input', (e) => {
    monitoringSearchQuery = e.target.value || '';
    renderMonitoring();
  });
  monDeptSelect?.addEventListener('change', (e) => {
    monitoringDeptFilter = e.target.value || 'all';
    renderMonitoring();
  });

  monExportBtn?.addEventListener('click', () => {
    if (monitoringSubView === 'findings') {
      const headers = ['Ref No.', 'Department', 'Observation', 'Severity', 'Status', 'Target Due', 'Corrective Action', 'Auditor'];
      const rows = auditFindings.map((f) => [
        f.referenceNo || f.refNo || 'General',
        f.deptCode || f.department || '',
        f.title || f.observation || '',
        f.severity || 'Medium',
        f.status || 'Open',
        f.targetDate || f.dueDate || '',
        f.correctiveAction || '',
        f.loggedBy || f.auditorName || 'Internal Auditor',
      ]);
      downloadCsv(`gm_audit_findings_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    } else {
      const headers = ['RF Control No.', 'Department', 'Requestor', 'Purpose', 'Current Stage', 'Status', 'Estimated Amount'];
      const rows = requisitions.map((r) => [
        r.rf_control_no || r.rfControlNo || r.id || '',
        r.department || '',
        r.requestor_name || r.requestor || '',
        r.purpose || '',
        r.currentStage || r.current_stage || '',
        r.status || '',
        getReqAmount(r).toFixed(2),
      ]);
      downloadCsv(`gm_procurement_monitoring_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    }
  });

  function closeGmRelModal() {
    activeRealignItem = null;
    gmRelModal?.classList.add('hidden');
  }

  closeGmRelModalBtn?.addEventListener('click', closeGmRelModal);
  gmRelModal?.addEventListener('click', (e) => {
    if (e.target === gmRelModal) closeGmRelModal();
  });

  gmRelApproveBtn?.addEventListener('click', async () => {
    if (!db || !currentUser || !activeRealignItem) return;
    if (!isRealignPending(activeRealignItem)) {
      closeGmRelModal();
      return;
    }
    const item = activeRealignItem;
    const amt = Math.max(0, Number(item.amount || 0));
    const remarks = String(gmRelRemarks?.value || '').trim();
    const metricsNow = resolveBudgetLinesWithMetrics();
    const srcLine = metricsNow.find((b) => b.id === item.fromId) ||
      metricsNow.find((b) => (b.accountCode || b.deptCode) === item.fromCode);
    const dstLine = metricsNow.find((b) => b.id === item.toId) ||
      metricsNow.find((b) => (b.accountCode || b.deptCode) === item.toCode);

    if (!srcLine || !dstLine) {
      notify('Source or destination budget line could not be found.', true);
      return;
    }
    if (amt <= 0 || amt > srcLine.available) {
      notify(`Insufficient available balance on ${srcLine.accountCode || srcLine.deptCode} (${formatPeso(srcLine.available)}).`, true);
      return;
    }

    if (gmRelApproveBtn.disabled || gmRelDisapproveBtn?.disabled) return;
    gmRelApproveBtn.disabled = true;
    gmRelApproveBtn.classList.add('is-loading');
    if (gmRelDisapproveBtn) gmRelDisapproveBtn.disabled = true;
    try {
      await Promise.all([
        setDoc(
          doc(db, 'budget_allocations', srcLine.id),
          {
            department: srcLine.department,
            deptCode: srcLine.deptCode,
            accountCode: srcLine.accountCode,
            lineTitle: srcLine.lineTitle,
            fundSource: srcLine.fundSource,
            fiscalYear: srcLine.fiscalYear || CURRENT_YEAR,
            notes: srcLine.notes || '',
            annualBudget: Math.max(0, srcLine.annual - amt),
            updatedBy: currentActorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        setDoc(
          doc(db, 'budget_allocations', dstLine.id),
          {
            department: dstLine.department,
            deptCode: dstLine.deptCode,
            accountCode: dstLine.accountCode,
            lineTitle: dstLine.lineTitle,
            fundSource: dstLine.fundSource,
            fiscalYear: dstLine.fiscalYear || CURRENT_YEAR,
            notes: dstLine.notes || '',
            annualBudget: dstLine.annual + amt,
            updatedBy: currentActorName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        updateDoc(doc(db, 'budget_realignments', item.id), {
          status: 'Approved',
          approvedByUid: currentUser.uid,
          approvedBy: currentActorName,
          gmRemarks: remarks || 'Approved by General Manager',
          decidedAt: new Date().toISOString(),
          decidedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        }),
      ]);

      const notifPayload = {
        numericId: Date.now(),
        targetRole: 'Budget Officer',
        title: `Fund Realignment Approved: ${item.memoRef || item.id}`,
        message: `${currentActorName} approved ${formatPeso(amt)} transfer from ${item.fromCode || 'Source'} to ${item.toCode || 'Target'}.`,
        type: 'approval',
        ref: item.memoRef || item.id,
        read: false,
        createdAt: serverTimestamp(),
      };
      if (item.actorUid) notifPayload.targetUid = item.actorUid;
      addDoc(collection(db, 'notifications'), notifPayload).catch(() => {});

      closeGmRelModal();
      notify(`Approved realignment of ${formatPeso(amt)} from ${item.fromCode || 'Source'} to ${item.toCode || 'Target'}.`);
    } catch (err) {
      notify(`Failed to approve realignment: ${err.message}`, true);
    } finally {
      gmRelApproveBtn.disabled = false;
      gmRelApproveBtn.classList.remove('is-loading');
      if (gmRelDisapproveBtn) gmRelDisapproveBtn.disabled = false;
    }
  });

  gmRelDisapproveBtn?.addEventListener('click', async () => {
    if (!db || !currentUser || !activeRealignItem) return;
    if (gmRelDisapproveBtn.disabled || gmRelApproveBtn?.disabled) return;
    if (!isRealignPending(activeRealignItem)) {
      closeGmRelModal();
      return;
    }
    const remarks = String(gmRelRemarks?.value || '').trim();
    if (!remarks) {
      notify('Remarks are required when disapproving a fund realignment request.', true);
      gmRelRemarks?.focus();
      return;
    }
    const item = activeRealignItem;
    const amt = Math.max(0, Number(item.amount || 0));

    gmRelDisapproveBtn.disabled = true;
    gmRelDisapproveBtn.classList.add('is-loading');
    if (gmRelApproveBtn) gmRelApproveBtn.disabled = true;
    try {
      await updateDoc(doc(db, 'budget_realignments', item.id), {
        status: 'Disapproved',
        disapprovedByUid: currentUser.uid,
        disapprovedBy: currentActorName,
        gmRemarks: remarks,
        decidedAt: new Date().toISOString(),
        decidedAtMs: Date.now(),
        updatedAt: serverTimestamp(),
      });

      const notifPayload = {
        numericId: Date.now(),
        targetRole: 'Budget Officer',
        title: `Fund Realignment Disapproved: ${item.memoRef || item.id}`,
        message: `${currentActorName} disapproved ${formatPeso(amt)} transfer (${item.fromCode || 'Source'} → ${item.toCode || 'Target'}). Remarks: ${remarks}`,
        type: 'approval',
        ref: item.memoRef || item.id,
        read: false,
        createdAt: serverTimestamp(),
      };
      if (item.actorUid) notifPayload.targetUid = item.actorUid;
      addDoc(collection(db, 'notifications'), notifPayload).catch(() => {});

      closeGmRelModal();
      notify(`Disapproved realignment request ${item.memoRef || item.id}.`);
    } catch (err) {
      notify(`Failed to disapprove realignment: ${err.message}`, true);
    } finally {
      gmRelDisapproveBtn.disabled = false;
      gmRelDisapproveBtn.classList.remove('is-loading');
      if (gmRelApproveBtn) gmRelApproveBtn.disabled = false;
    }
  });

  window.addEventListener('leyeco:approver-view-changed', (ev) => {
    const v = ev?.detail?.view;
    if (v === 'gm-overview' || v === 'gm-budgets' || v === 'gm-monitoring') {
      renderAll();
    }
  });

  window.addEventListener('leyeco:store-synced', renderAll);

  // Firebase / PostgreSQL Firestore Live Subscriptions
  async function init() {
    let cfgJson = window.LEYECO_FIREBASE_CONFIG;
    if (!cfgJson || !cfgJson.apiKey) {
      const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
      cfgJson = await res.json();
    }
    if (!cfgJson || !cfgJson.apiKey) return;

    const app = getApps().length ? getApps()[0] : initializeApp(cfgJson);
    auth = getAuth(app);
    db = cfgJson.firestoreDatabaseId
      ? getFirestore(app, cfgJson.firestoreDatabaseId)
      : getFirestore(app);

    const syncGmActorName = (userObj, docData = null) => {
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
          'General Manager'
      ).trim();
      if (resolved) currentActorName = resolved;
    };

    window.addEventListener('leyeco:user-updated', (ev) => {
      syncGmActorName(ev?.detail?.user || currentUser);
    });

    onEffectiveAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      syncGmActorName(user);
      getDoc(doc(db, 'users', user.uid))
        .then((snap) => {
          if (snap?.exists()) syncGmActorName(user, snap.data());
        })
        .catch(() => {});
      const attach = (colName, assign) => {
        onSnapshot(
          collection(db, colName),
          (snap) => {
            assign(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
            renderAll();
          },
          (err) => {
            console.warn(`GM snapshot (${colName}):`, err?.message || err);
          }
        );
      };
      attach('requisitions', (list) => { requisitions = list; });
      attach('rfqs', (list) => { rfqs = list; });
      attach('aocs', (list) => { aocs = list; });
      attach('purchase_orders', (list) => { purchaseOrders = list; });
      attach('receiving_reports', (list) => { receivingReports = list; });
      attach('budget_allocations', (list) => { budgetAllocations = list; });
      attach('budget_realignments', (list) => { budgetRealignments = list; });
      attach('audit_findings', (list) => { auditFindings = list; });
    });
  }

  init().catch((err) => console.warn('GM workspace init:', err?.message || err));
}


