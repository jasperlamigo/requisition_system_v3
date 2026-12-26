/* ==========================================================================
 * Internal Auditor Office Workspace Module
 * Real-world LEYECO Internal Auditor tools backed by live PostgreSQL data:
 *   1. Compliance & Post-Audit (RF Signatures, RFQ 3+ Quotes, PO CAF, RR Match)
 *   2. Audit Findings Log (Observations, Red Flags, Severity & Corrective Actions)
 *   3. Audit Reports (Department Summary, Compliance Rate, CSV Export & Print)
 * ========================================================================== */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  addDoc,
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

const DEPTS = [
  { code: 'FSD', label: 'FSD (FINANCE SERVICES DEPARTMENT)' },
  { code: 'TSD', label: 'TSD (TECHNICAL SERVICES DEPARTMENT)' },
  { code: 'ISD', label: 'ISD (INSTITUTIONAL SERVICES DEPARTMENT)' },
  { code: 'OGM', label: 'OGM (OFFICE OF THE GENERAL MANAGER)' },
];

function extractDeptCode(raw) {
  const txt = String(raw || '').trim().toUpperCase();
  if (!txt) return '—';
  if (txt.includes('FSD') || txt.includes('FINANCE')) return 'FSD';
  if (txt.includes('TSD') || txt.includes('TECHNICAL') || txt.includes('ENGINEERING')) return 'TSD';
  if (txt.includes('ISD') || txt.includes('INSTITUTIONAL')) return 'ISD';
  if (txt.includes('OGM') || txt.includes('GENERAL MANAGER')) return 'OGM';
  const m = txt.match(/^([A-Z]{2,6})\b/);
  return m ? m[1] : txt.slice(0, 10);
}

function getReqTotal(req) {
  if (!req) return 0;
  if (window.LeyecoRequisitionStore?.computeRequisitionTotal) {
    const storeTotal = Number(window.LeyecoRequisitionStore.computeRequisitionTotal(req) || 0);
    if (storeTotal > 0) return storeTotal;
  }
  const items = Array.isArray(req.items) ? req.items : [];
  if (items.length) {
    const sum = items.reduce((acc, it) => {
      const rawBal = String(it.balance_for_purchase ?? '').trim();
      const m = rawBal.match(/^\s*([0-9]+(?:\.[0-9]+)?)/);
      const qty = m ? Number(m[1]) : Math.max(0, Number(it.qty ?? it.quantity ?? 0));
      const cost = Math.max(0, Number(it.est_unit_cost ?? it.unit_cost ?? it.unitCost ?? it.cost ?? 0));
      const lineTotal = Math.max(0, Number(it.total_cost ?? it.totalCost ?? it.amount ?? 0));
      return acc + (cost > 0 ? qty * cost : lineTotal);
    }, 0);
    if (sum > 0) return sum;
  }
  return Math.max(0, Number(req.totalEstimated ?? req.total_estimated ?? req.grandTotal ?? 0));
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

function showBanner(msg, isError = false) {
  const banner = document.getElementById('approverBanner');
  if (!banner) return;
  banner.textContent = msg;
  banner.className = `alert-banner ${isError ? 'error' : 'success'}`;
  banner.classList.remove('hidden');
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => banner.classList.add('hidden'), 4200);
}

const ICONS = {
  check:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>',
  warn:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
  minus:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
  flag:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path><line x1="4" y1="22" x2="4" y2="15"></line></svg>',
  edit:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>',
  trash:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>',
  checkCircle:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
  reopen:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path></svg>',
};

const complianceView = document.getElementById('viewAuditCompliance');
const findingsView = document.getElementById('viewAuditFindings');
const reportsView = document.getElementById('viewAuditReports');

if (complianceView || findingsView || reportsView) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let currentActorName = 'Internal Auditor';

  let requisitions = [];
  let rfqs = [];
  let aocs = [];
  let purchaseOrders = [];
  let receivingReports = [];
  let realignments = [];
  let findings = [];

  // Badges
  const menuComplianceBadge = document.getElementById('menuAuditComplianceCount');
  const menuFindingsBadge = document.getElementById('menuAuditFindingsCount');
  const menuReportsBadge = document.getElementById('menuAuditReportsCount');

  // Compliance Controls
  const compSearch = document.getElementById('auditCompSearch');
  const compFilter = document.getElementById('auditCompFilter');
  const compTableBody = document.getElementById('auditCompTableBody');
  const compKpiTotal = document.getElementById('auditCompKpiTotal');
  const compKpiOk = document.getElementById('auditCompKpiOk');
  const compKpiFlag = document.getElementById('auditCompKpiFlag');

  // Findings Controls
  const findSearch = document.getElementById('auditFindSearch');
  const findSeverityFilter = document.getElementById('auditFindSeverityFilter');
  const findStatusFilter = document.getElementById('auditFindStatusFilter');
  const findTableBody = document.getElementById('auditFindTableBody');
  const findKpiOpen = document.getElementById('auditFindKpiOpen');
  const findKpiCritical = document.getElementById('auditFindKpiCritical');
  const findKpiResolved = document.getElementById('auditFindKpiResolved');

  // Burger menu
  const burgerBtn = document.getElementById('auditActionsBurgerBtn');
  const burgerMenu = document.getElementById('auditActionsBurgerMenu');
  const runAutoAuditBtn = document.getElementById('runAutoAuditBtn');
  const openAddFindingBtn = document.getElementById('openAddFindingBtn');
  const exportFindingsCsvBtn = document.getElementById('exportFindingsCsvBtn');

  const loadedCollections = new Set();
  const REQUIRED_COLLECTIONS = [
    'requisitions',
    'rfqs',
    'aocs',
    'purchase_orders',
    'receiving_reports',
    'budget_realignments',
    'audit_findings',
  ];
  const inFlightAutoKeys = new Set();
  let isSyncingAuto = false;
  let autoSyncTimer = null;

  // Reports Controls
  const repKpiRate = document.getElementById('auditRepKpiRate');
  const repKpiValue = document.getElementById('auditRepKpiValue');
  const repKpiRealign = document.getElementById('auditRepKpiRealign');
  const repTableBody = document.getElementById('auditRepTableBody');
  const exportAuditReportCsvBtn = document.getElementById('exportAuditReportCsvBtn');
  const printAuditReportBtn = document.getElementById('printAuditReportBtn');

  // Finding Modal
  const findingModal = document.getElementById('auditFindingModal');
  const findingModalTitle = document.getElementById('auditFindingModalTitle');
  const findingForm = document.getElementById('auditFindingForm');
  const fIdInput = document.getElementById('auditFindingIdInput');
  const fRefInput = document.getElementById('auditFindingRefInput');
  const fDeptInput = document.getElementById('auditFindingDeptInput');
  const fCatInput = document.getElementById('auditFindingCatInput');
  const fSevInput = document.getElementById('auditFindingSeverityInput');
  const fTitleInput = document.getElementById('auditFindingTitleInput');
  const fActionInput = document.getElementById('auditFindingActionInput');
  const fDueInput = document.getElementById('auditFindingDueInput');
  const fStatusInput = document.getElementById('auditFindingStatusInput');
  const closeFindingModalBtn = document.getElementById('closeAuditFindingModalBtn');
  const cancelFindingBtn = document.getElementById('cancelAuditFindingBtn');

  // Compliance Detail Modal
  const compDetailModal = document.getElementById('auditComplianceDetailModal');
  const compDetailTitle = document.getElementById('auditCompDetailTitle');
  const compDetailSub = document.getElementById('auditCompDetailSub');
  const compDetailBody = document.getElementById('auditCompDetailBody');
  const closeCompDetailBtn = document.getElementById('closeAuditCompDetailBtn');
  const compDetailCloseBtn = document.getElementById('auditCompDetailCloseBtn');
  const compDetailBackBtn = document.getElementById('auditCompDetailBackBtn');
  const compDetailFormBtn = document.getElementById('auditCompDetailFormBtn');
  const compDetailFlagBtn = document.getElementById('auditCompDetailFlagBtn');
  let activeCompDetail = null;
  let returnToFindingFromComp = null;
  let lastComplianceRecords = [];

  // Finding Detail Modal
  const findDetailModal = document.getElementById('auditFindingDetailModal');
  const findDetailTitle = document.getElementById('auditFindDetailTitle');
  const findDetailSub = document.getElementById('auditFindDetailSub');
  const findDetailBody = document.getElementById('auditFindDetailBody');
  const closeFindDetailBtn = document.getElementById('closeAuditFindDetailBtn');
  const findDetailCloseBtn = document.getElementById('auditFindDetailCloseBtn');
  const findDetailFormBtn = document.getElementById('auditFindDetailFormBtn');
  const findDetailToggleBtn = document.getElementById('auditFindDetailToggleBtn');
  const findDetailEditBtn = document.getElementById('auditFindDetailEditBtn');
  const findDetailDeleteBtn = document.getElementById('auditFindDetailDeleteBtn');
  let activeFindDetail = null;

  // FM-PUR-05 Form Preview Modal
  const formPreviewModal = document.getElementById('auditFormPreviewModal');
  const formPreviewTitle = document.getElementById('auditFormPreviewTitle');
  const formPreviewSub = document.getElementById('auditFormPreviewSub');
  const formPreviewBody = document.getElementById('auditFormPreviewBody');
  const closeFormPreviewBtn = document.getElementById('closeAuditFormPreviewBtn');
  const formPreviewCloseBtn = document.getElementById('auditFormPreviewCloseBtn');
  const formPreviewPrintBtn = document.getElementById('auditFormPreviewPrintBtn');

  function closeBurger() {
    if (burgerMenu) burgerMenu.classList.add('hidden');
    if (burgerBtn) burgerBtn.setAttribute('aria-expanded', 'false');
  }

  function openFindingModal(prefill = null) {
    if (!findingModal) return;
    const isEdit = Boolean(prefill?.id);
    if (findingModalTitle) {
      findingModalTitle.textContent = isEdit ? 'Edit Audit Finding' : 'Log Audit Finding';
    }
    if (fIdInput) fIdInput.value = isEdit ? prefill.id : '';
    if (fRefInput) fRefInput.value = prefill?.referenceNo || '';
    if (fDeptInput) fDeptInput.value = prefill?.deptCode || 'FSD';
    if (fCatInput) fCatInput.value = prefill?.category || 'Missing Docs';
    if (fSevInput) fSevInput.value = prefill?.severity || 'Medium';
    if (fTitleInput) fTitleInput.value = prefill?.title || '';
    if (fActionInput) fActionInput.value = prefill?.correctiveAction || '';
    if (fDueInput) fDueInput.value = prefill?.targetDate || '';
    if (fStatusInput) fStatusInput.value = prefill?.status || 'Open';
    findingModal.classList.remove('hidden');
    closeBurger();
    setTimeout(() => (fRefInput?.value ? fTitleInput : fRefInput)?.focus(), 40);
  }

  function closeFindingModal() {
    if (findingModal) findingModal.classList.add('hidden');
  }

  function buildComplianceRecords() {
    const openFindingRefs = new Map();
    findings.forEach((f) => {
      if (f.autoDetected) return;
      if (String(f.status || 'Open').toLowerCase() === 'resolved') return;
      const key = String(f.referenceNo || '').trim().toUpperCase();
      if (!key) return;
      openFindingRefs.set(key, (openFindingRefs.get(key) || 0) + 1);
    });

    const rfqByRf = new Map();
    rfqs.forEach((q) => {
      const k = String(q.rfNo || q.reqNo || '').trim().toUpperCase();
      if (k) rfqByRf.set(k, q);
    });

    const aocByRf = new Map();
    aocs.forEach((a) => {
      const k = String(a.rfNo || a.reqNo || '').trim().toUpperCase();
      if (k) aocByRf.set(k, a);
    });

    const rrByPo = new Map();
    receivingReports.forEach((rr) => {
      const poKey = String(rr.poNo || rr.poId || '').trim().toUpperCase();
      if (poKey) rrByPo.set(poKey, rr);
    });

    const reqByRf = new Map();
    requisitions.forEach((req) => {
      const k = String(req.rf_control_no || req.rfControlNo || req.id || '').trim().toUpperCase();
      if (k) reqByRf.set(k, req);
    });

    const records = [];
    const seenRefs = new Set();

    purchaseOrders.forEach((po) => {
      const st = String(po.status || '').toLowerCase();
      const isDraft = Boolean(po.isCanvassDraft) || st.includes('draft');
      const poNo = String(po.poNo || po.id || '').trim();
      const rfNo = String(po.rfNo || po.reqNo || '').trim();
      const poKey = poNo.toUpperCase();
      const rfKey = rfNo.toUpperCase();
      if (rfKey) seenRefs.add(rfKey);

      const req = rfKey ? reqByRf.get(rfKey) : null;
      const rfq = rfKey ? rfqByRf.get(rfKey) : null;
      const aoc = rfKey ? aocByRf.get(rfKey) : null;
      const rr = poKey ? rrByPo.get(poKey) : null;

      const supplierCount = Array.isArray(rfq?.invitedSupplierIds)
        ? rfq.invitedSupplierIds.length
        : Array.isArray(rfq?.invitedSuppliers)
          ? rfq.invitedSuppliers.length
          : Array.isArray(aoc?.suppliers)
            ? aoc.suppliers.length
            : 0;

      const reqSigs = req?.signatories || {};
      const deptSigned = String(reqSigs.recommending_approval?.status || '').toLowerCase() === 'signed';
      const whSigned = String(reqSigs.inventory_checked?.status || '').toLowerCase() === 'signed';
      const budgetSigned = String(reqSigs.budget_approved?.status || '').toLowerCase() === 'signed';
      const hasReqCheck = req ? deptSigned && whSigned && budgetSigned : true;

      const hasCaf = Boolean(po.signatories?.funds_availability?.signedAt || po.cafNo);
      const hasPreAudit = Boolean(
        po.signatories?.pre_audited_by?.signedAt ||
          po.signatories?.pre_audit?.signedAt ||
          st.includes('gm') ||
          st.includes('delivery') ||
          st.includes('completed') ||
          st.includes('received')
      );
      const needsRr = st.includes('received') || st.includes('completed') || st.includes('delivered');
      const hasRr = Boolean(rr);
      const openFindings = (openFindingRefs.get(poKey) || 0) + (rfKey ? openFindingRefs.get(rfKey) || 0 : 0);

      const checks = {
        rfSigs: hasReqCheck ? 'ok' : 'warn',
        caf: isDraft ? 'na' : hasCaf ? 'ok' : 'warn',
        quotes: !rfq && !aoc ? 'na' : supplierCount >= 3 ? 'ok' : 'warn',
        rr: needsRr ? (hasRr ? 'ok' : 'warn') : hasRr ? 'ok' : 'na',
      };

      const checkNotes = {
        rfSigs: req
          ? hasReqCheck
            ? 'Dept Head, Warehouse, at Budget Officer ay nakapirma na sa Requisition.'
            : `Status: Dept Head (${deptSigned ? 'OK' : 'Pending'}), Warehouse (${whSigned ? 'OK' : 'Pending'}), Budget (${budgetSigned ? 'OK' : 'Pending'}).`
          : 'Linked PO record — verified from procurement stage.',
        caf: isDraft
          ? 'Naka-draft pa sa BAC Canvassing. Magkakaroon ng CAF check kapag may awarded PO na.'
          : hasCaf
            ? `Certified available funds${po.cafNo ? ` (${po.cafNo})` : ''} ng Budget Officer.`
            : 'Wala pang Budget CAF signature sa finalized PO na ito.',
        quotes:
          !rfq && !aoc
            ? 'Wala pang RFQ o AOC canvass record na naka-link.'
            : supplierCount >= 3
              ? `${supplierCount} suppliers ang na-invite/lumahok sa RFQ/AOC.`
              : `Kulang pa sa 3 suppliers (${supplierCount} pa lang ang naka-record).`,
        rr: hasRr
          ? `Receiving Report ${rr.rrNo || rr.id} (${rr.status || 'Encoded'}) naka-link na.`
          : needsRr
            ? 'Marked received/delivered na pero wala pang Receiving Report.'
            : 'Wala pang delivery — dito magche-check kapag natanggap na ng Warehouse.',
      };

      const issues = [];
      if (checks.caf === 'warn') issues.push('Missing CAF');
      if (checks.quotes === 'warn') issues.push(`< 3 RFQ suppliers (${supplierCount})`);
      if (checks.rr === 'warn') issues.push('Missing RR');
      if (openFindings > 0) issues.push(`${openFindings} Open Finding${openFindings > 1 ? 's' : ''}`);

      const isDraftPending = isDraft && Number(po.grandTotal || 0) <= 0 && issues.length === 0;
      const compliant = !isDraftPending && issues.length === 0;
      const deptRaw = po.department || req?.department || '';
      records.push({
        id: `po_${po.id}`,
        refNo: poNo,
        rfNo,
        subRef: rfNo ? `RF: ${rfNo}` : '',
        deptCode: extractDeptCode(deptRaw),
        deptLabel: deptRaw || '—',
        typeLabel: isDraft ? 'PO Draft' : 'Purchase Order',
        amount: Math.max(0, Number(po.grandTotal || 0)),
        status: po.status || (isDraft ? 'Canvassing Draft' : 'Pending'),
        hasPreAudit,
        checks,
        checkNotes,
        issues,
        openFindings,
        isDraftPending,
        compliant,
        details: {
          supplier: po.supplierName || po.winnerName || po.supplier || (isDraft ? 'Pending BAC Award' : '—'),
          requestor: req?.requestor || po.requestor || '—',
          purpose: req?.purpose || po.purpose || po.remarks || '—',
          rfqNo: rfq?.canvassProposalNo || rfq?.id || '',
          supplierCount,
          rrNo: rr?.rrNo || '',
          rrStatus: rr?.status || '',
          cafNo: po.cafNo || '',
          fundSource: po.fundSource || req?.fund_source || '—',
        },
      });
    });

    requisitions.forEach((req) => {
      const rfNo = String(req.rf_control_no || req.rfControlNo || req.id || '').trim();
      const rfKey = rfNo.toUpperCase();
      if (seenRefs.has(rfKey)) return;

      const sigs = req.signatories || {};
      const deptSigned = String(sigs.recommending_approval?.status || '').toLowerCase() === 'signed';
      const whSigned = String(sigs.inventory_checked?.status || '').toLowerCase() === 'signed';
      const budgetSigned = String(sigs.budget_approved?.status || '').toLowerCase() === 'signed';
      const st = String(req.status || '').toLowerCase();
      const returned = st.includes('returned') || st.includes('disapproved') || st.includes('cancelled');
      const allPriorSigned = deptSigned && whSigned && budgetSigned;
      const openFindings = openFindingRefs.get(rfKey) || 0;

      const rfq = rfqByRf.get(rfKey);
      const supplierCount = Array.isArray(rfq?.invitedSupplierIds)
        ? rfq.invitedSupplierIds.length
        : Array.isArray(rfq?.invitedSuppliers)
          ? rfq.invitedSuppliers.length
          : 0;

      const checks = {
        rfSigs: returned ? 'na' : allPriorSigned ? 'ok' : 'warn',
        caf: budgetSigned ? 'ok' : 'na',
        quotes: rfq ? (supplierCount >= 3 ? 'ok' : 'warn') : 'na',
        rr: 'na',
      };

      const checkNotes = {
        rfSigs: returned
          ? 'Returned/disapproved o cancelled na ang requisition.'
          : allPriorSigned
            ? 'Kumpleto na ang Dept Head, Warehouse, at Budget signatures.'
            : `Pending signatures: Dept Head (${deptSigned ? 'OK' : 'Pending'}), Warehouse (${whSigned ? 'OK' : 'Pending'}), Budget (${budgetSigned ? 'OK' : 'Pending'}).`,
        caf: budgetSigned
          ? 'Na-approve na ng Budget Officer sa Requisition stage.'
          : 'Wala pang Budget approval / CAF sa stage na ito.',
        quotes: rfq
          ? supplierCount >= 3
            ? `${supplierCount} suppliers ang na-invite sa RFQ.`
            : `Kulang pa sa 3 suppliers (${supplierCount} pa lang ang naka-record).`
          : 'Wala pang RFQ canvass record (nasa approval stage pa).',
        rr: 'Magkakaroon ng RR check pagkatapos ma-award ang PO at ma-deliver sa Warehouse.',
      };

      const issues = [];
      if (checks.rfSigs === 'warn') issues.push('Incomplete Signatures');
      if (checks.quotes === 'warn') issues.push(`< 3 RFQ suppliers (${supplierCount})`);
      if (openFindings > 0) issues.push(`${openFindings} Open Finding${openFindings > 1 ? 's' : ''}`);

      const deptRaw = req.department || '';
      records.push({
        id: `rf_${req.id}`,
        refNo: rfNo,
        rfNo,
        subRef: req.requestor || '',
        deptCode: extractDeptCode(deptRaw),
        deptLabel: deptRaw || '—',
        typeLabel: 'Requisition',
        amount: getReqTotal(req),
        status: req.status || 'Pending',
        hasPreAudit: String(sigs.checked_by?.status || '').toLowerCase() === 'signed',
        checks,
        checkNotes,
        issues,
        openFindings,
        isDraftPending: false,
        compliant: issues.length === 0,
        details: {
          supplier: '— (Requisition Stage)',
          requestor: req.requestor || '—',
          purpose: req.purpose || '—',
          rfqNo: rfq?.canvassProposalNo || rfq?.id || '',
          supplierCount,
          rrNo: '',
          rrStatus: '',
          cafNo: '',
          fundSource: req.fund_source || req.fundSource || '—',
        },
      });
    });

    lastComplianceRecords = records;
    return records;
  }

  function renderCheckPill(state, title) {
    if (state === 'ok' || state === true) {
      return `<span class="audit-check-icon is-ok" title="${escapeHtml(title)}: OK">${ICONS.check}</span>`;
    }
    if (state === 'warn' || state === false) {
      return `<span class="audit-check-icon is-warn" title="${escapeHtml(title)}: Needs Check">${ICONS.warn}</span>`;
    }
    return `<span class="audit-check-icon is-na" title="${escapeHtml(title)}: N/A">${ICONS.minus}</span>`;
  }

  function renderCompliance(records) {
    if (!compTableBody) return;
    const total = records.length;
    const okCount = records.filter((r) => r.compliant).length;
    const flagCount = records.filter((r) => !r.compliant && !r.isDraftPending).length;

    if (compKpiTotal) compKpiTotal.textContent = String(total);
    if (compKpiOk) compKpiOk.textContent = String(okCount);
    if (compKpiFlag) compKpiFlag.textContent = String(flagCount);
    if (menuComplianceBadge) menuComplianceBadge.textContent = String(flagCount);

    const q = String(compSearch?.value || '').trim().toLowerCase();
    const filter = String(compFilter?.value || 'all');

    const filtered = records.filter((r) => {
      if (filter === 'compliant' && !r.compliant) return false;
      if (filter === 'attention' && (r.compliant || r.isDraftPending)) return false;
      if (!q) return true;
      return `${r.refNo} ${r.subRef} ${r.deptCode} ${r.deptLabel} ${r.typeLabel} ${r.status} ${r.issues.join(' ')}`
        .toLowerCase()
        .includes(q);
    });

    if (!filtered.length) {
      compTableBody.innerHTML =
        '<tr><td colspan="7" class="empty-cell">No audit compliance records match the current filter.</td></tr>';
      return;
    }

    compTableBody.innerHTML = filtered
      .map(
        (r) => `
      <tr class="audit-comp-row" data-comp-id="${escapeHtml(r.id)}" tabindex="0" role="button" aria-label="View details for ${escapeHtml(r.refNo)}">
        <td>
          <strong>${escapeHtml(r.refNo)}</strong>
          ${r.subRef ? `<div class="budget-sub-meta">${escapeHtml(r.subRef)}</div>` : ''}
        </td>
        <td>
          <span class="budget-fund-chip">${escapeHtml(r.deptCode)}</span>
          <div class="budget-sub-meta">${escapeHtml(r.typeLabel)}</div>
        </td>
        <td>
          <div class="audit-checks-row">
            ${renderCheckPill(r.checks.rfSigs, 'RF Signatures')}
            ${renderCheckPill(r.checks.caf, 'Budget CAF')}
            ${renderCheckPill(r.checks.quotes, '3+ Quotes')}
            ${renderCheckPill(r.checks.rr, 'RR Match')}
          </div>
          <div class="budget-sub-meta">Sig &bull; CAF &bull; RFQ &bull; RR</div>
        </td>
        <td><strong>${formatPeso(r.amount)}</strong></td>
        <td>
          ${
            r.compliant
              ? `<span class="role-pill-badge success">${ICONS.check}<span>Compliant</span></span>`
              : r.isDraftPending
                ? `<span class="stage-pill">Draft / Pending</span>`
                : `<span class="role-pill-badge warn">${ICONS.warn}<span>${escapeHtml(r.issues[0])}</span></span>`
          }
          ${
            r.issues.length > 1
              ? `<div class="budget-sub-meta">+${r.issues.length - 1} more issue${r.issues.length - 1 > 1 ? 's' : ''}</div>`
              : ''
          }
        </td>
        <td><span class="stage-pill">${escapeHtml(r.status)}</span></td>
        <td style="text-align:right;">
          <button
            type="button"
            class="budget-4d-icon-btn is-indigo"
            data-log-finding-ref="${escapeHtml(r.refNo)}"
            data-log-finding-dept="${escapeHtml(r.deptCode)}"
            data-log-finding-note="${escapeHtml(r.issues.join(', '))}"
            aria-label="Log Finding for ${escapeHtml(r.refNo)}"
            title="Log Audit Finding"
          >${ICONS.flag}</button>
        </td>
      </tr>`
      )
      .join('');
  }

  function renderFindings() {
    if (!findTableBody) return;
    const openCount = findings.filter((f) => String(f.status || 'Open').toLowerCase() !== 'resolved').length;
    const critCount = findings.filter(
      (f) =>
        String(f.status || 'Open').toLowerCase() !== 'resolved' &&
        ['critical', 'high'].includes(String(f.severity || '').toLowerCase())
    ).length;
    const resolvedCount = findings.filter((f) => String(f.status || '').toLowerCase() === 'resolved').length;

    if (findKpiOpen) findKpiOpen.textContent = String(openCount);
    if (findKpiCritical) findKpiCritical.textContent = String(critCount);
    if (findKpiResolved) findKpiResolved.textContent = String(resolvedCount);
    if (menuFindingsBadge) menuFindingsBadge.textContent = String(openCount);

    const q = String(findSearch?.value || '').trim().toLowerCase();
    const sevFilter = String(findSeverityFilter?.value || 'all').toLowerCase();
    const stFilter = String(findStatusFilter?.value || 'all').toLowerCase();

    const sorted = [...findings].sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
    );

    const filtered = sorted.filter((f) => {
      const sev = String(f.severity || 'Medium').toLowerCase();
      const st = String(f.status || 'Open').toLowerCase();
      if (sevFilter !== 'all' && sev !== sevFilter) return false;
      if (stFilter !== 'all' && st !== stFilter) return false;
      if (!q) return true;
      return `${f.referenceNo || ''} ${f.deptCode || ''} ${f.category || ''} ${f.title || ''} ${f.correctiveAction || ''}`
        .toLowerCase()
        .includes(q);
    });

    if (!filtered.length) {
      findTableBody.innerHTML =
        '<tr><td colspan="6" class="empty-cell">No audit findings logged yet. Use the top-right menu to record an observation.</td></tr>';
      return;
    }

    findTableBody.innerHTML = filtered
      .map((f) => {
        const isResolved = String(f.status || '').toLowerCase() === 'resolved';
        const sev = String(f.severity || 'Medium');
        const sevCls =
          sev.toLowerCase() === 'critical' || sev.toLowerCase() === 'high'
            ? 'danger'
            : sev.toLowerCase() === 'medium'
              ? 'warn'
              : 'success';
        const stCls = isResolved ? 'success' : String(f.status || '').toLowerCase() === 'in review' ? '' : 'warn';
        return `
        <tr class="audit-find-row" data-finding-id="${escapeHtml(f.id)}" tabindex="0" role="button" aria-label="View finding details for ${escapeHtml(f.referenceNo || 'General')}">
          <td>
            <strong>${escapeHtml(f.referenceNo || 'General')}</strong>
            <div class="budget-sub-meta">${escapeHtml(f.deptCode || '—')} &bull; ${escapeHtml(f.category || 'Audit')}</div>
          </td>
          <td>
            <strong>${escapeHtml(f.title || 'Observation')}</strong>
            ${f.autoDetected ? ' <span class="role-pill-badge info" style="font-size:0.62rem;padding:0.12rem 0.42rem;vertical-align:middle;">Auto</span>' : ''}
            ${f.correctiveAction ? `<div class="budget-sub-meta">${escapeHtml(f.correctiveAction)}</div>` : ''}
          </td>
          <td><span class="role-pill-badge ${sevCls}">${escapeHtml(sev)}</span></td>
          <td>
            <span class="role-pill-badge ${stCls}">${escapeHtml(f.status || 'Open')}</span>
            ${f.targetDate ? `<div class="budget-sub-meta">Due: ${escapeHtml(f.targetDate)}</div>` : ''}
          </td>
          <td><span class="budget-sub-meta">${escapeHtml(f.loggedBy || 'Auditor')}</span></td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="budget-4d-icon-btn ${isResolved ? 'is-neutral' : 'is-emerald'}" data-toggle-finding-id="${escapeHtml(f.id)}" title="${isResolved ? 'Reopen Finding' : 'Mark Resolved'}" aria-label="${isResolved ? 'Reopen Finding' : 'Mark Resolved'}">
              ${isResolved ? ICONS.reopen : ICONS.checkCircle}
            </button>
            <button type="button" class="budget-4d-icon-btn is-sky" data-edit-finding-id="${escapeHtml(f.id)}" title="Edit Finding" aria-label="Edit Finding">
              ${ICONS.edit}
            </button>
            <button type="button" class="budget-4d-icon-btn is-close" data-delete-finding-id="${escapeHtml(f.id)}" title="Delete Finding" aria-label="Delete Finding">
              ${ICONS.trash}
            </button>
          </td>
        </tr>`;
      })
      .join('');
  }

  function renderReports(records) {
    if (!repTableBody) return;
    const evaluable = records.filter((r) => !r.isDraftPending);
    const compliantCount = evaluable.filter((r) => r.compliant).length;
    const hasEvaluable = evaluable.length > 0;
    const rate = hasEvaluable ? Math.round((compliantCount / evaluable.length) * 100) : null;
    const rateText = rate === null ? '—' : `${rate}%`;

    const activePos = purchaseOrders.filter((p) => {
      const st = String(p.status || '').toLowerCase();
      return !st.includes('cancelled') && !st.includes('rejected') && !st.includes('returned');
    });
    const auditedValue = activePos.reduce((sum, p) => sum + Math.max(0, Number(p.grandTotal || 0)), 0);

    if (repKpiRate) repKpiRate.textContent = rateText;
    if (repKpiValue) repKpiValue.textContent = formatPeso(auditedValue);
    if (repKpiRealign) repKpiRealign.textContent = String(realignments.length);
    if (menuReportsBadge) menuReportsBadge.textContent = rateText;

    const rowsHtml = DEPTS.map((d) => {
      const deptRecords = records.filter((r) => r.deptCode === d.code);
      const deptEval = deptRecords.filter((r) => !r.isDraftPending);
      const deptPos = activePos.filter((p) => extractDeptCode(p.department) === d.code);
      const deptPoValue = deptPos.reduce((s, p) => s + Math.max(0, Number(p.grandTotal || 0)), 0);
      const deptOpenFindings = findings.filter(
        (f) => f.deptCode === d.code && String(f.status || 'Open').toLowerCase() !== 'resolved'
      ).length;
      const deptOk = deptEval.filter((r) => r.compliant).length;
      const deptRate = deptEval.length ? Math.round((deptOk / deptEval.length) * 100) : null;
      const barWidth = deptRate === null ? 0 : deptRate;
      const barCls = deptRate === null ? '' : deptRate < 70 ? 'is-over' : deptRate < 90 ? 'is-warn' : '';
      return `
        <tr data-row-detail-custom="1" data-rep-dept="${escapeHtml(d.code)}" title="Click to view ${escapeHtml(d.code)} audit report details">
          <td>
            <strong>${escapeHtml(d.code)}</strong>
            <div class="budget-sub-meta">${escapeHtml(d.label)}</div>
          </td>
          <td>${deptRecords.length}</td>
          <td>${deptPos.length}</td>
          <td><strong>${formatPeso(deptPoValue)}</strong></td>
          <td>
            ${
              deptOpenFindings > 0
                ? `<button type="button" class="role-pill-badge danger audit-clickable-badge" data-open-dept-findings="${escapeHtml(d.code)}" title="Click to open ${deptOpenFindings} open finding(s) for ${escapeHtml(d.code)}">${deptOpenFindings} Open</button>`
                : `<span class="role-pill-badge success">0</span>`
            }
          </td>
          <td style="min-width:110px;">
            <strong>${deptRate === null ? '—' : `${deptRate}%`}</strong>
            <div class="budget-bar-track"><div class="budget-bar-fill ${barCls}" style="width:${barWidth}%;"></div></div>
          </td>
        </tr>`;
    }).join('');

    repTableBody.innerHTML = rowsHtml;
  }

  function jumpToOpenFindingsForDept(deptCode = '') {
    const cleanDept = String(deptCode || '').trim().toUpperCase();
    const findingsTabBtn = document.querySelector('.req-top-tab[data-view="audit-findings"]');
    if (findingsTabBtn) findingsTabBtn.click();
    if (findStatusFilter) findStatusFilter.value = 'open';
    if (findSeverityFilter) findSeverityFilter.value = 'all';
    if (findSearch) findSearch.value = cleanDept;
    renderFindings();

    if (cleanDept) {
      const deptOpens = findings.filter(
        (f) => f.deptCode === cleanDept && String(f.status || 'Open').toLowerCase() !== 'resolved'
      );
      if (deptOpens.length === 1 && typeof openFindingDetailModal === 'function') {
        openFindingDetailModal(deptOpens[0]);
      }
    }
  }

  function openDeptReportDetail(deptCode) {
    if (!window.LeyecoRowDetailModal?.open) return;
    const d = DEPTS.find((x) => x.code === deptCode);
    if (!d) return;
    const records = buildComplianceRecords();
    const deptRecords = records.filter((r) => r.deptCode === d.code);
    const deptEval = deptRecords.filter((r) => !r.isDraftPending);
    const activePos = purchaseOrders.filter((p) => {
      const st = String(p.status || '').toLowerCase();
      return !st.includes('cancelled') && !st.includes('rejected') && !st.includes('returned') && extractDeptCode(p.department) === d.code;
    });
    const deptPoValue = activePos.reduce((s, p) => s + Math.max(0, Number(p.grandTotal || 0)), 0);
    const deptOk = deptEval.filter((r) => r.compliant).length;
    const deptRate = deptEval.length ? Math.round((deptOk / deptEval.length) * 100) : null;
    const deptOpens = findings.filter(
      (f) => f.deptCode === d.code && String(f.status || 'Open').toLowerCase() !== 'resolved'
    );

    const openHtml = deptOpens.length
      ? `<div>
          <div class="uni-rd-section-title">Open Findings (${deptOpens.length})</div>
          <div class="uni-rd-linked-list">${deptOpens
            .map(
              (f) => `<div class="uni-rd-linked-item">
                <div class="uni-rd-linked-main">
                  <strong>${escapeHtml(f.title || f.category || 'Audit Finding')}</strong>
                  <span>${escapeHtml(f.referenceNo || '—')} &bull; ${escapeHtml(f.correctiveAction || '')}</span>
                </div>
                <div class="uni-rd-linked-side">
                  <button type="button" class="role-pill-badge danger audit-clickable-badge" data-rd-open-finding-id="${escapeHtml(f.id)}">Open</button>
                </div>
              </div>`
            )
            .join('')}</div>
        </div>`
      : `<div><div class="uni-rd-section-title">Open Findings (0)</div><div class="uni-rd-empty">No open audit findings for ${escapeHtml(d.code)}.</div></div>`;

    window.LeyecoRowDetailModal.open({
      eyebrow: 'Audit Reports',
      title: `${d.code} — ${d.label}`,
      subtitle: `${deptRecords.length} audited document(s) • ${activePos.length} active PO(s)`,
      accentRgb: '2, 132, 199',
      metrics: [
        { label: 'Audited Docs', value: String(deptRecords.length) },
        { label: 'Active POs', value: String(activePos.length) },
        { label: 'Total PO Value', value: formatPeso(deptPoValue) },
        { label: 'Open Findings', value: String(deptOpens.length), tone: deptOpens.length > 0 ? 'neg' : 'pos' },
      ],
      progress: deptRate === null ? null : {
        label: 'Compliance Rate',
        percent: deptRate,
        rightText: `${deptRate}%`,
        tone: deptRate < 70 ? 'over' : deptRate < 90 ? 'warn' : 'ok',
      },
      extraHtml: openHtml,
      actions: deptOpens.length
        ? [
            {
              label: `Open Findings (${deptOpens.length})`,
              primary: true,
              iconSvg: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>',
              onClick: () => jumpToOpenFindingsForDept(d.code),
            },
          ]
        : [],
    });

    setTimeout(() => {
      document.querySelectorAll('[data-rd-open-finding-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const fid = btn.dataset.rdOpenFindingId || '';
          const match = findings.find((x) => x.id === fid);
          window.LeyecoRowDetailModal?.close?.();
          if (match && typeof openFindingDetailModal === 'function') {
            openFindingDetailModal(match);
          }
        });
      });
    }, 0);
  }

  function renderAll() {
    const records = buildComplianceRecords();
    renderCompliance(records);
    renderFindings();
    renderReports(records);
  }

  // Events
  compSearch?.addEventListener('input', renderAll);
  compFilter?.addEventListener('change', renderAll);
  findSearch?.addEventListener('input', renderFindings);
  findSeverityFilter?.addEventListener('change', renderFindings);
  findStatusFilter?.addEventListener('change', renderFindings);

  repTableBody?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-open-dept-findings]');
    if (openBtn) {
      e.stopPropagation();
      jumpToOpenFindingsForDept(openBtn.dataset.openDeptFindings || '');
      return;
    }
    const row = e.target.closest('tr[data-rep-dept]');
    if (row) {
      openDeptReportDetail(row.dataset.repDept || '');
    }
  });

  if (findKpiOpen) {
    const openKpiCard = findKpiOpen.closest('.wh-kpi-card');
    if (openKpiCard) {
      openKpiCard.style.cursor = 'pointer';
      openKpiCard.setAttribute('title', 'Click to filter Open findings');
      openKpiCard.addEventListener('click', () => {
        if (findStatusFilter) findStatusFilter.value = 'open';
        renderFindings();
      });
    }
  }

  burgerBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = burgerMenu?.classList.contains('hidden');
    if (isHidden) {
      burgerMenu?.classList.remove('hidden');
      burgerBtn.setAttribute('aria-expanded', 'true');
    } else {
      closeBurger();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#auditActionsBurgerWrap')) closeBurger();
  });

  function detectAutoFindings() {
    const detected = [];
    const seenKeys = new Set();

    const push = (item) => {
      if (!item.autoKey || seenKeys.has(item.autoKey)) return;
      seenKeys.add(item.autoKey);
      detected.push(item);
    };

    const rfqByRf = new Map();
    rfqs.forEach((q) => {
      const k = String(q.rfNo || q.reqNo || '').trim().toUpperCase();
      if (k) rfqByRf.set(k, q);
    });

    const aocByRf = new Map();
    aocs.forEach((a) => {
      const k = String(a.rfNo || a.reqNo || '').trim().toUpperCase();
      if (k) aocByRf.set(k, a);
    });

    const rrByPo = new Map();
    receivingReports.forEach((rr) => {
      const poKey = String(rr.poNo || rr.poId || '').trim().toUpperCase();
      if (poKey) rrByPo.set(poKey, rr);
    });

    const reqByRf = new Map();
    requisitions.forEach((req) => {
      const k = String(req.rf_control_no || req.rfControlNo || req.id || '').trim().toUpperCase();
      if (k) reqByRf.set(k, req);
    });

    const poRfKeys = new Set();

    purchaseOrders.forEach((po) => {
      const st = String(po.status || '').toLowerCase();
      if (st.includes('cancelled') || st.includes('rejected') || st.includes('returned')) return;

      const isDraft = Boolean(po.isCanvassDraft) || st.includes('draft');
      const poNo = String(po.poNo || po.id || '').trim();
      const rfNo = String(po.rfNo || po.reqNo || '').trim();
      const poKey = poNo.toUpperCase();
      const rfKey = rfNo.toUpperCase();
      if (rfKey) poRfKeys.add(rfKey);

      const req = rfKey ? reqByRf.get(rfKey) : null;
      const deptCodeRaw = extractDeptCode(po.department || req?.department || '');
      const deptCode = deptCodeRaw === '—' ? 'FSD' : deptCodeRaw;
      const grandTotal = Math.max(0, Number(po.grandTotal || 0));

      const rfq = rfKey ? rfqByRf.get(rfKey) : null;
      const aoc = rfKey ? aocByRf.get(rfKey) : null;
      const rr = poKey ? rrByPo.get(poKey) : null;

      if (req) {
        const rs = req.signatories || {};
        const dOk = String(rs.recommending_approval?.status || '').toLowerCase() === 'signed';
        const wOk = String(rs.inventory_checked?.status || '').toLowerCase() === 'signed';
        const bOk = String(rs.budget_approved?.status || '').toLowerCase() === 'signed';
        if (!(dOk && wOk && bOk)) {
          push({
            autoKey: `incomplete_rf_sigs::${rfKey || poKey}`,
            referenceNo: poNo || rfNo,
            deptCode,
            category: 'Authorization',
            severity: 'Medium',
            title: 'Incomplete Prior Requisition Signatures',
            correctiveAction: `Verify Dept Head (${dOk ? 'OK' : 'Pending'}), Warehouse (${wOk ? 'OK' : 'Pending'}), and Budget (${bOk ? 'OK' : 'Pending'}) signatures on ${rfNo || 'linked RF'}.`,
          });
        }
      }

      const supplierCount = Array.isArray(rfq?.invitedSupplierIds)
        ? rfq.invitedSupplierIds.length
        : Array.isArray(rfq?.invitedSuppliers)
          ? rfq.invitedSuppliers.length
          : Array.isArray(aoc?.suppliers)
            ? aoc.suppliers.length
            : 0;

      const hasCaf = Boolean(po.signatories?.funds_availability?.signedAt || po.cafNo);
      const hasPreAudit = Boolean(
        po.signatories?.pre_audited_by?.signedAt ||
          po.signatories?.pre_audit?.signedAt ||
          st.includes('gm') ||
          st.includes('delivery') ||
          st.includes('completed') ||
          st.includes('received')
      );
      const needsRr = st.includes('received') || st.includes('completed') || st.includes('delivered');

      if (!isDraft && !hasCaf) {
        push({
          autoKey: `missing_caf::${poKey}`,
          referenceNo: poNo,
          deptCode,
          category: 'Missing Docs',
          severity: 'High',
          title: 'Missing Budget CAF Certification',
          correctiveAction: 'Route PO to Budget Officer to verify funds availability and sign CAF.',
        });
      }

      if (needsRr && !rr) {
        push({
          autoKey: `missing_rr::${poKey}`,
          referenceNo: poNo,
          deptCode,
          category: 'Delivery / RR',
          severity: 'High',
          title: 'Missing Receiving & Inspection Report (RR)',
          correctiveAction: 'Require Warehouse Head to encode and submit the RR matching this PO.',
        });
      }

      if (!isDraft && grandTotal >= 100000 && !hasPreAudit) {
        push({
          autoKey: `high_value_un_audited::${poKey}`,
          referenceNo: poNo,
          deptCode,
          category: 'Policy Compliance',
          severity: grandTotal >= 500000 ? 'Critical' : 'High',
          title: `High-Value PO Pending Pre-Audit (${formatPeso(grandTotal)})`,
          correctiveAction: 'Complete Internal Audit pre-audit verification before GM approval / release.',
        });
      }

      if ((rfq || aoc) && supplierCount < 3) {
        push({
          autoKey: `low_rfq_suppliers::${rfKey || poKey}`,
          referenceNo: rfNo || poNo,
          deptCode,
          category: 'Procurement Rules',
          severity: 'Medium',
          title: `Fewer than 3 RFQ Suppliers (${supplierCount})`,
          correctiveAction: 'Invite at least 3 qualified suppliers or attach written justification for limited canvass.',
        });
      }
    });

    requisitions.forEach((req) => {
      const rfNo = String(req.rf_control_no || req.rfControlNo || req.id || '').trim();
      const rfKey = rfNo.toUpperCase();
      if (!rfKey || poRfKeys.has(rfKey)) return;

      const st = String(req.status || '').toLowerCase();
      const stage = String(req.current_stage || req.currentStage || '').toLowerCase();
      if (st.includes('returned') || st.includes('disapproved') || st.includes('cancelled') || st.includes('draft')) return;

      const deptCodeRaw = extractDeptCode(req.department || '');
      const deptCode = deptCodeRaw === '—' ? 'FSD' : deptCodeRaw;

      const sigs = req.signatories || {};
      const deptSigned = String(sigs.recommending_approval?.status || '').toLowerCase() === 'signed';
      const whSigned = String(sigs.inventory_checked?.status || '').toLowerCase() === 'signed';
      const budgetSigned = String(sigs.budget_approved?.status || '').toLowerCase() === 'signed';
      const pastEarlyStages =
        stage.includes('auditor') || stage.includes('general manager') || stage.includes('gm') || stage.includes('bac');

      if (pastEarlyStages && !(deptSigned && whSigned && budgetSigned)) {
        push({
          autoKey: `incomplete_rf_sigs::${rfKey}`,
          referenceNo: rfNo,
          deptCode,
          category: 'Authorization',
          severity: 'Medium',
          title: 'Incomplete Prior Requisition Signatures',
          correctiveAction: 'Verify Recommending Approval, Warehouse Check, and Budget Approval signatures.',
        });
      }

      const rfq = rfqByRf.get(rfKey);
      if (rfq) {
        const supplierCount = Array.isArray(rfq.invitedSupplierIds)
          ? rfq.invitedSupplierIds.length
          : Array.isArray(rfq.invitedSuppliers)
            ? rfq.invitedSuppliers.length
            : 0;
        if (supplierCount < 3) {
          push({
            autoKey: `low_rfq_suppliers::${rfKey}`,
            referenceNo: rfNo,
            deptCode,
            category: 'Procurement Rules',
            severity: 'Medium',
            title: `Fewer than 3 RFQ Suppliers (${supplierCount})`,
            correctiveAction: 'Invite at least 3 qualified suppliers before AOC evaluation.',
          });
        }
      }
    });

    realignments.forEach((rel) => {
      const statusLower = String(rel.status || 'Approved').trim().toLowerCase();
      if (statusLower.includes('pending') || statusLower.includes('disapproved') || statusLower.includes('rejected') || statusLower.includes('withdrawn')) {
        return;
      }
      const amount = Math.max(0, Number(rel.amount || 0));
      if (amount < 250000) return;
      const refNo = String(rel.memoRef || rel.referenceNo || rel.refNo || rel.id || 'Realignment').trim();
      const deptCodeRaw = extractDeptCode(rel.toDeptCode || rel.toCode || rel.deptCode || rel.fromDeptCode || rel.fromCode || '');
      const deptCode = deptCodeRaw === '—' ? 'FSD' : deptCodeRaw;
      push({
        autoKey: `large_realignment::${String(rel.id || refNo).toUpperCase()}`,
        referenceNo: refNo,
        deptCode,
        category: 'Budget Variance',
        severity: amount >= 500000 ? 'Medium' : 'Low',
        title: `Large Budget Realignment (${formatPeso(amount)})`,
        correctiveAction: 'Verify supporting justification and GM/Board authorization for this transfer.',
      });
    });

    return detected;
  }

  async function syncAutoAuditFindings(manualTrigger = false) {
    if (!db || !currentUser || isSyncingAuto) return;
    if (!manualTrigger && loadedCollections.size < REQUIRED_COLLECTIONS.length) return;

    isSyncingAuto = true;
    let addedCount = 0;
    let resolvedCount = 0;

    try {
      const detected = detectAutoFindings();
      const detectedKeys = new Set(detected.map((d) => d.autoKey));
      const existingByAutoKey = new Map();

      findings.forEach((f) => {
        if (f.autoKey) existingByAutoKey.set(String(f.autoKey), f);
      });

      for (const item of detected) {
        if (existingByAutoKey.has(item.autoKey) || inFlightAutoKeys.has(item.autoKey)) continue;
        inFlightAutoKeys.add(item.autoKey);
        try {
          await addDoc(collection(db, 'audit_findings'), {
            ...item,
            targetDate: '',
            status: 'Open',
            autoDetected: true,
            loggedBy: 'System Auto-Audit',
            loggedByUid: currentUser.uid || '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          addedCount += 1;
        } catch (err) {
          console.warn('Auto-audit add failed:', err?.message || err);
        } finally {
          inFlightAutoKeys.delete(item.autoKey);
        }
      }

      for (const f of findings) {
        if (!f.autoDetected || !f.autoKey) continue;
        if (String(f.status || 'Open').toLowerCase() === 'resolved') continue;
        if (detectedKeys.has(String(f.autoKey))) continue;
        try {
          await updateDoc(doc(db, 'audit_findings', f.id), {
            status: 'Resolved',
            resolvedAt: new Date().toISOString(),
            resolvedBy: 'System Auto-Audit (Verified)',
            updatedAt: serverTimestamp(),
          });
          resolvedCount += 1;
        } catch (err) {
          console.warn('Auto-audit resolve failed:', err?.message || err);
        }
      }

      if (manualTrigger) {
        if (addedCount || resolvedCount) {
          showBanner(`Auto-audit complete: ${addedCount} new finding(s), ${resolvedCount} auto-resolved.`);
        } else {
          showBanner('Auto-audit complete: no new compliance issues detected.');
        }
      } else if (addedCount > 0) {
        showBanner(`Auto-Audit logged ${addedCount} new compliance finding${addedCount > 1 ? 's' : ''}.`);
      }
    } finally {
      isSyncingAuto = false;
    }
  }

  function scheduleAutoSync() {
    if (loadedCollections.size < REQUIRED_COLLECTIONS.length) return;
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      void syncAutoAuditFindings(false);
    }, 700);
  }

  runAutoAuditBtn?.addEventListener('click', () => {
    closeBurger();
    void syncAutoAuditFindings(true);
  });

  openAddFindingBtn?.addEventListener('click', () => openFindingModal());
  closeFindingModalBtn?.addEventListener('click', closeFindingModal);
  cancelFindingBtn?.addEventListener('click', closeFindingModal);
  findingModal?.addEventListener('click', (e) => {
    if (e.target === findingModal) closeFindingModal();
  });

  function openComplianceDetailModal(rec, opts = {}) {
    if (!compDetailModal || !compDetailBody || !rec) return;
    activeCompDetail = rec;
    returnToFindingFromComp = opts.backToFinding || null;
    if (compDetailBackBtn) {
      compDetailBackBtn.classList.toggle('hidden', !returnToFindingFromComp);
    }
    if (compDetailTitle) compDetailTitle.textContent = rec.refNo;
    if (compDetailSub) {
      compDetailSub.textContent = `${rec.typeLabel} • ${rec.deptLabel}${rec.rfNo && rec.rfNo !== rec.refNo ? ` • RF: ${rec.rfNo}` : ''}`;
    }

    const d = rec.details || {};
    const stepBadge = (state) => {
      if (state === 'ok' || state === true) return `<span class="role-pill-badge success">${ICONS.check}<span>OK</span></span>`;
      if (state === 'warn' || state === false) return `<span class="role-pill-badge warn">${ICONS.warn}<span>Needs Check</span></span>`;
      return `<span class="stage-pill">Pending / N/A</span>`;
    };

    const refKeys = [rec.refNo, rec.rfNo].filter(Boolean).map((s) => String(s).trim().toUpperCase());
    const linkedFindings = findings.filter((f) =>
      refKeys.includes(String(f.referenceNo || '').trim().toUpperCase())
    );

    const steps = [
      { key: 'rfSigs', label: '1. Sig — Requisition Signatures', state: rec.checks.rfSigs, note: rec.checkNotes?.rfSigs || '' },
      { key: 'caf', label: '2. CAF — Budget Funds Certification', state: rec.checks.caf, note: rec.checkNotes?.caf || '' },
      { key: 'quotes', label: '3. RFQ — 3+ Suppliers Canvass', state: rec.checks.quotes, note: rec.checkNotes?.quotes || '' },
      { key: 'rr', label: '4. RR — Receiving & Inspection Report', state: rec.checks.rr, note: rec.checkNotes?.rr || '' },
    ];

    compDetailBody.innerHTML = `
      <div class="audit-detail-grid">
        <div class="audit-detail-item">
          <span class="audit-detail-k">Department</span>
          <strong class="audit-detail-v">${escapeHtml(rec.deptCode)} (${escapeHtml(rec.typeLabel)})</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Amount</span>
          <strong class="audit-detail-v">${formatPeso(rec.amount)}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Status</span>
          <strong class="audit-detail-v">${escapeHtml(rec.status)}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Pre-Audit Signature</span>
          <strong class="audit-detail-v">${rec.hasPreAudit ? 'Signed' : 'Pending'}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Supplier</span>
          <strong class="audit-detail-v">${escapeHtml(d.supplier || '—')}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Requestor</span>
          <strong class="audit-detail-v">${escapeHtml(d.requestor || '—')}</strong>
        </div>
        ${d.purpose && d.purpose !== '—' ? `<div class="audit-detail-item is-full"><span class="audit-detail-k">Purpose / Remarks</span><strong class="audit-detail-v">${escapeHtml(d.purpose)}</strong></div>` : ''}
      </div>

      <div class="audit-detail-section-title">Checklist Breakdown (Sig &bull; CAF &bull; RFQ &bull; RR)</div>
      <div class="audit-step-list">
        ${steps
          .map(
            (s) => `
          <div class="audit-step-card is-${s.state === 'ok' ? 'ok' : s.state === 'warn' ? 'warn' : 'na'}">
            <div class="audit-step-head">
              <strong>${escapeHtml(s.label)}</strong>
              ${stepBadge(s.state)}
            </div>
            <div class="budget-sub-meta">${escapeHtml(s.note)}</div>
          </div>`
          )
          .join('')}
      </div>

      ${
        linkedFindings.length
          ? `<div class="audit-detail-section-title">Linked Audit Findings (${linkedFindings.length})</div>
             <div class="audit-step-list">
               ${linkedFindings
                 .map(
                   (f) => {
                     const targetReq = findRequisitionForRef(f.referenceNo || rec.rfNo || rec.refNo);
                     const stLabel = escapeHtml(f.status || 'Open');
                     const stClass = String(f.status || '').toLowerCase() === 'resolved' ? 'success' : 'danger';
                     return `
                 <div class="audit-step-card is-${String(f.status || '').toLowerCase() === 'resolved' ? 'ok' : 'warn'}">
                   <div class="audit-step-head">
                     <strong>${escapeHtml(f.title || 'Finding')}</strong>
                     ${
                       targetReq
                         ? `<button type="button" class="role-pill-badge ${stClass} audit-clickable-badge" data-open-form-ref="${escapeHtml(f.referenceNo || rec.rfNo || rec.refNo)}" title="Click to inspect Requisition Form (RF)">${stLabel}</button>`
                         : `<span class="role-pill-badge ${stClass}">${stLabel}</span>`
                     }
                   </div>
                   ${f.correctiveAction ? `<div class="budget-sub-meta">${escapeHtml(f.correctiveAction)}</div>` : ''}
                   ${targetReq ? `<div class="budget-sub-meta" style="margin-top:0.2rem;color:#0284c7;">I-click ang <strong>${stLabel}</strong> para buksan ang Requisition Form (RF).</div>` : ''}
                 </div>`;
                   }
                 )
                 .join('')}
             </div>`
          : `<div class="audit-detail-section-title">Linked Audit Findings</div>
             <div class="budget-sub-meta" style="padding:0.25rem 0;">${
               rec.isDraftPending
                 ? 'Normal pa ito — naka-draft pa sa BAC Canvassing kaya wala pang violation o finding.'
                 : rec.compliant
                   ? 'Malinis ang transaksyong ito — pasado lahat ng active compliance checks.'
                   : 'May detected issue — i-run ang Auto-Audit Scan o pindutin ang Flag button para i-log.'
             }</div>`
      }
    `;
    const recReq = findRequisitionForRef(rec.rfNo || rec.refNo);
    if (compDetailFormBtn) compDetailFormBtn.classList.toggle('hidden', !recReq);
    compDetailModal.classList.remove('hidden');
  }

  function findRequisitionForRef(refText) {
    const key = String(refText || '').trim().toUpperCase();
    if (!key) return null;
    const direct = requisitions.find(
      (r) => String(r.rf_control_no || r.rfControlNo || r.id || '').trim().toUpperCase() === key
    );
    if (direct) return direct;
    const po = purchaseOrders.find(
      (p) => String(p.poNo || p.id || '').trim().toUpperCase() === key
    );
    const linkedRf = String(po?.rfNo || po?.reqNo || '').trim().toUpperCase();
    if (linkedRf) {
      return (
        requisitions.find(
          (r) => String(r.rf_control_no || r.rfControlNo || r.id || '').trim().toUpperCase() === linkedRf
        ) || null
      );
    }
    return null;
  }

  function openFormPreviewModal(refText) {
    if (!formPreviewModal || !formPreviewBody) return;
    const reqObj = findRequisitionForRef(refText);
    if (!reqObj) {
      showBanner(`No Requisition Form (RF) found for ${refText}.`, true);
      return;
    }
    if (formPreviewTitle) {
      formPreviewTitle.textContent = `RF — ${reqObj.rf_control_no || reqObj.rfControlNo || refText}`;
    }
    if (formPreviewSub) {
      formPreviewSub.textContent = `${reqObj.department || '—'} • Requestor: ${reqObj.requestor || '—'} • Status: ${reqObj.status || 'Pending'}`;
    }
    if (typeof window.renderFmPur05Form === 'function') {
      window.renderFmPur05Form(formPreviewBody, reqObj);
    } else {
      formPreviewBody.innerHTML = '<div class="empty-cell">Form preview renderer not loaded.</div>';
    }
    formPreviewModal.classList.remove('hidden');
  }

  function closeFormPreviewModal() {
    if (formPreviewModal) formPreviewModal.classList.add('hidden');
  }

  closeFormPreviewBtn?.addEventListener('click', closeFormPreviewModal);
  formPreviewCloseBtn?.addEventListener('click', closeFormPreviewModal);
  formPreviewModal?.addEventListener('click', (e) => {
    if (e.target === formPreviewModal) closeFormPreviewModal();
  });
  formPreviewPrintBtn?.addEventListener('click', () => {
    const fileLabel = (formPreviewTitle?.textContent || 'Audit-RF').replace(/^RF\s*[—-]\s*/i, '').trim() || 'Audit-RF';
    if (typeof window.LeyecoRequisitionStore?.triggerSmartPrint === 'function') {
      window.LeyecoRequisitionStore.triggerSmartPrint({
        modalMode: true,
        targetSelector: '#auditFormPreviewBody .fm-pur-05-sheet',
        fileName: `Requisition-${fileLabel}`,
      });
      return;
    }
    window.print();
  });

  compDetailBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-form-ref]');
    if (!btn) return;
    openFormPreviewModal(btn.dataset.openFormRef || '');
  });

  compDetailFormBtn?.addEventListener('click', () => {
    if (!activeCompDetail) return;
    openFormPreviewModal(activeCompDetail.rfNo || activeCompDetail.refNo);
  });

  function closeComplianceDetailModal() {
    if (compDetailModal) compDetailModal.classList.add('hidden');
    activeCompDetail = null;
    returnToFindingFromComp = null;
    if (compDetailBackBtn) compDetailBackBtn.classList.add('hidden');
  }

  compDetailBackBtn?.addEventListener('click', () => {
    const prevFinding = returnToFindingFromComp;
    closeComplianceDetailModal();
    if (prevFinding) {
      openFindingDetailModal(prevFinding);
    }
  });

  closeCompDetailBtn?.addEventListener('click', closeComplianceDetailModal);
  compDetailCloseBtn?.addEventListener('click', closeComplianceDetailModal);
  compDetailModal?.addEventListener('click', (e) => {
    if (e.target === compDetailModal) closeComplianceDetailModal();
  });
  compDetailFlagBtn?.addEventListener('click', () => {
    const rec = activeCompDetail;
    closeComplianceDetailModal();
    if (!rec) return;
    openFindingModal({
      referenceNo: rec.refNo || '',
      deptCode: rec.deptCode && rec.deptCode !== '—' ? rec.deptCode : 'FSD',
      title: rec.issues.join(', ') || '',
      severity: 'Medium',
      status: 'Open',
    });
  });

  compTableBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-log-finding-ref]');
    if (btn) {
      e.stopPropagation();
      openFindingModal({
        referenceNo: btn.dataset.logFindingRef || '',
        deptCode: btn.dataset.logFindingDept && btn.dataset.logFindingDept !== '—' ? btn.dataset.logFindingDept : 'FSD',
        title: btn.dataset.logFindingNote || '',
        severity: 'Medium',
        status: 'Open',
      });
      return;
    }
    const row = e.target.closest('tr[data-comp-id]');
    if (!row) return;
    const rec = lastComplianceRecords.find((r) => r.id === row.dataset.compId);
    if (rec) openComplianceDetailModal(rec);
  });

  compTableBody?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('tr[data-comp-id]');
    if (!row) return;
    e.preventDefault();
    const rec = lastComplianceRecords.find((r) => r.id === row.dataset.compId);
    if (rec) openComplianceDetailModal(rec);
  });

  function openFindingDetailModal(f) {
    if (!findDetailModal || !findDetailBody || !f) return;
    activeFindDetail = f;
    const isResolved = String(f.status || '').toLowerCase() === 'resolved';
    const sev = String(f.severity || 'Medium');
    const sevCls =
      sev.toLowerCase() === 'critical' || sev.toLowerCase() === 'high'
        ? 'danger'
        : sev.toLowerCase() === 'medium'
          ? 'warn'
          : 'success';
    const stCls = isResolved ? 'success' : String(f.status || '').toLowerCase() === 'in review' ? '' : 'warn';

    if (findDetailTitle) findDetailTitle.textContent = f.referenceNo || 'Audit Finding';
    if (findDetailSub) {
      findDetailSub.textContent = `${f.deptCode || '—'} • ${f.category || 'Audit'}${f.autoDetected ? ' • System Auto-Audit' : ' • Manual Entry'}`;
    }

    if (findDetailToggleBtn) {
      findDetailToggleBtn.innerHTML = isResolved ? ICONS.reopen : ICONS.checkCircle;
      findDetailToggleBtn.title = isResolved ? 'Reopen Finding' : 'Mark Resolved';
      findDetailToggleBtn.setAttribute('aria-label', isResolved ? 'Reopen Finding' : 'Mark Resolved');
      findDetailToggleBtn.className = `budget-4d-icon-btn ${isResolved ? 'is-neutral' : 'is-emerald'}`;
    }

    const refKey = String(f.referenceNo || '').trim().toUpperCase();
    const linkedRec = lastComplianceRecords.find(
      (r) =>
        String(r.refNo || '').trim().toUpperCase() === refKey ||
        (r.rfNo && String(r.rfNo).trim().toUpperCase() === refKey)
    );

    const linkedHtml = linkedRec
      ? `
      <button type="button" class="audit-linked-jump-btn" data-open-linked-comp="${escapeHtml(linkedRec.id)}" title="Open Compliance &amp; Post-Audit details for ${escapeHtml(linkedRec.refNo)}">
        <span class="audit-linked-jump-left">
          <span class="audit-linked-jump-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
          </span>
          <span class="audit-linked-jump-text">
            <strong>Linked Transaction &amp; Checklist</strong>
            <span>${escapeHtml(linkedRec.refNo)} &bull; ${escapeHtml(linkedRec.typeLabel)} &bull; View Compliance &amp; Post-Audit</span>
          </span>
        </span>
        <svg class="audit-linked-jump-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
      </button>`
      : `<div class="audit-detail-section-title is-rose">Linked Transaction &amp; Checklist</div>
         <div class="budget-sub-meta">Walang katugmang live PO/RF record para sa reference na ito.</div>`;

    findDetailBody.innerHTML = `
      <div class="audit-detail-grid">
        <div class="audit-detail-item is-full">
          <span class="audit-detail-k">Finding / Observation</span>
          <strong class="audit-detail-v">
            ${escapeHtml(f.title || 'Observation')}
            ${f.autoDetected ? ' <span class="role-pill-badge info" style="font-size:0.62rem;padding:0.12rem 0.42rem;vertical-align:middle;">Auto</span>' : ''}
          </strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Severity</span>
          <div><span class="role-pill-badge ${sevCls}">${escapeHtml(sev)}</span></div>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Status</span>
          <div>${
            findRequisitionForRef(f.referenceNo)
              ? `<button type="button" class="role-pill-badge ${stCls} audit-clickable-badge" data-open-form-ref="${escapeHtml(f.referenceNo)}" title="Click to inspect Requisition Form (RF)">${escapeHtml(f.status || 'Open')}</button>`
              : `<span class="role-pill-badge ${stCls}">${escapeHtml(f.status || 'Open')}</span>`
          }</div>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Department &amp; Category</span>
          <strong class="audit-detail-v">${escapeHtml(f.deptCode || '—')} &bull; ${escapeHtml(f.category || 'Audit')}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Logged By</span>
          <strong class="audit-detail-v">${escapeHtml(f.loggedBy || 'Auditor')}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Target Date</span>
          <strong class="audit-detail-v">${escapeHtml(f.targetDate || 'Not set')}</strong>
        </div>
        <div class="audit-detail-item">
          <span class="audit-detail-k">Resolved Info</span>
          <strong class="audit-detail-v">${isResolved ? escapeHtml(f.resolvedBy || 'Resolved') : 'Pending Action'}</strong>
        </div>
        <div class="audit-detail-item is-full">
          <span class="audit-detail-k">Corrective Action Required</span>
          <strong class="audit-detail-v">${escapeHtml(f.correctiveAction || '—')}</strong>
        </div>
      </div>
      ${linkedHtml}
    `;
    const fReq = findRequisitionForRef(f.referenceNo);
    if (findDetailFormBtn) findDetailFormBtn.classList.toggle('hidden', !fReq);
    findDetailModal.classList.remove('hidden');
  }

  findDetailBody?.addEventListener('click', (e) => {
    const linkedBtn = e.target.closest('[data-open-linked-comp]');
    if (linkedBtn) {
      const compId = linkedBtn.dataset.openLinkedComp || '';
      const rec = lastComplianceRecords.find((r) => r.id === compId);
      const prevFinding = activeFindDetail;
      if (rec) {
        closeFindingDetailModal();
        openComplianceDetailModal(rec, { backToFinding: prevFinding });
      }
      return;
    }
    const btn = e.target.closest('[data-open-form-ref]');
    if (!btn) return;
    openFormPreviewModal(btn.dataset.openFormRef || '');
  });

  findDetailFormBtn?.addEventListener('click', () => {
    if (!activeFindDetail) return;
    openFormPreviewModal(activeFindDetail.referenceNo || '');
  });

  function closeFindingDetailModal() {
    if (findDetailModal) findDetailModal.classList.add('hidden');
    activeFindDetail = null;
  }

  closeFindDetailBtn?.addEventListener('click', closeFindingDetailModal);
  findDetailCloseBtn?.addEventListener('click', closeFindingDetailModal);
  findDetailModal?.addEventListener('click', (e) => {
    if (e.target === findDetailModal) closeFindingDetailModal();
  });

  findDetailToggleBtn?.addEventListener('click', async () => {
    const target = activeFindDetail;
    if (!target || !db) return;
    const nextStatus = String(target.status || '').toLowerCase() === 'resolved' ? 'Open' : 'Resolved';
    try {
      await updateDoc(doc(db, 'audit_findings', target.id), {
        status: nextStatus,
        resolvedAt: nextStatus === 'Resolved' ? new Date().toISOString() : '',
        resolvedBy: nextStatus === 'Resolved' ? currentActorName : '',
        updatedAt: serverTimestamp(),
      });
      showBanner(`Finding marked as ${nextStatus}.`);
      closeFindingDetailModal();
    } catch (err) {
      showBanner(err.message || 'Could not update finding status.', true);
    }
  });

  findDetailEditBtn?.addEventListener('click', () => {
    const target = activeFindDetail;
    closeFindingDetailModal();
    if (target) openFindingModal(target);
  });

  findDetailDeleteBtn?.addEventListener('click', async () => {
    const target = activeFindDetail;
    if (!target || !db) return;
    try {
      await deleteDoc(doc(db, 'audit_findings', target.id));
      showBanner('Audit finding deleted.');
      closeFindingDetailModal();
    } catch (err) {
      showBanner(err.message || 'Could not delete finding.', true);
    }
  });

  findTableBody?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-finding-id]');
    if (editBtn) {
      e.stopPropagation();
      const target = findings.find((f) => f.id === editBtn.dataset.editFindingId);
      if (target) openFindingModal(target);
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-finding-id]');
    if (toggleBtn && db) {
      e.stopPropagation();
      const id = toggleBtn.dataset.toggleFindingId;
      const target = findings.find((f) => f.id === id);
      if (!target) return;
      const nextStatus = String(target.status || '').toLowerCase() === 'resolved' ? 'Open' : 'Resolved';
      try {
        await updateDoc(doc(db, 'audit_findings', id), {
          status: nextStatus,
          resolvedAt: nextStatus === 'Resolved' ? new Date().toISOString() : '',
          resolvedBy: nextStatus === 'Resolved' ? currentActorName : '',
          updatedAt: serverTimestamp(),
        });
        showBanner(`Finding marked as ${nextStatus}.`);
      } catch (err) {
        showBanner(err.message || 'Could not update finding status.', true);
      }
      return;
    }

    const delBtn = e.target.closest('[data-delete-finding-id]');
    if (delBtn && db) {
      e.stopPropagation();
      const id = delBtn.dataset.deleteFindingId;
      try {
        await deleteDoc(doc(db, 'audit_findings', id));
        showBanner('Audit finding deleted.');
      } catch (err) {
        showBanner(err.message || 'Could not delete finding.', true);
      }
      return;
    }

    const row = e.target.closest('tr[data-finding-id]');
    if (!row) return;
    const target = findings.find((f) => f.id === row.dataset.findingId);
    if (target) openFindingDetailModal(target);
  });

  findTableBody?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('tr[data-finding-id]');
    if (!row) return;
    e.preventDefault();
    const target = findings.find((f) => f.id === row.dataset.findingId);
    if (target) openFindingDetailModal(target);
  });

  findingForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db) return;
    const id = String(fIdInput?.value || '').trim();
    const payload = {
      referenceNo: String(fRefInput?.value || '').trim() || 'General',
      deptCode: String(fDeptInput?.value || 'FSD').trim(),
      category: String(fCatInput?.value || 'Missing Docs').trim(),
      severity: String(fSevInput?.value || 'Medium').trim(),
      title: String(fTitleInput?.value || '').trim(),
      correctiveAction: String(fActionInput?.value || '').trim(),
      targetDate: String(fDueInput?.value || '').trim(),
      status: String(fStatusInput?.value || 'Open').trim(),
      loggedBy: currentActorName,
      loggedByUid: currentUser?.uid || '',
      updatedAt: serverTimestamp(),
    };
    if (!payload.title) {
      showBanner('Please enter an observation / finding title.', true);
      return;
    }
    try {
      if (id) {
        await updateDoc(doc(db, 'audit_findings', id), payload);
        showBanner('Audit finding updated.');
      } else {
        await addDoc(collection(db, 'audit_findings'), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showBanner('Audit finding logged.');
      }
      closeFindingModal();
    } catch (err) {
      showBanner(err.message || 'Could not save audit finding.', true);
    }
  });

  exportFindingsCsvBtn?.addEventListener('click', () => {
    downloadCsv(
      `leyeco-audit-findings-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Reference', 'Department', 'Category', 'Severity', 'Observation', 'Corrective Action', 'Target Date', 'Status', 'Logged By'],
      findings.map((f) => [
        f.referenceNo || '',
        f.deptCode || '',
        f.category || '',
        f.severity || '',
        f.title || '',
        f.correctiveAction || '',
        f.targetDate || '',
        f.status || '',
        f.loggedBy || '',
      ])
    );
    closeBurger();
    showBanner('Audit findings exported to CSV.');
  });

  exportAuditReportCsvBtn?.addEventListener('click', () => {
    const records = buildComplianceRecords();
    downloadCsv(
      `leyeco-audit-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Reference', 'Dept', 'Type', 'Amount', 'Status', 'Compliant', 'Issues'],
      records.map((r) => [
        r.refNo,
        r.deptCode,
        r.typeLabel,
        r.amount.toFixed(2),
        r.status,
        r.compliant ? 'Yes' : 'No',
        r.issues.join('; '),
      ])
    );
    showBanner('Audit report exported to CSV.');
  });

  printAuditReportBtn?.addEventListener('click', () => {
    const today = new Date().toISOString().slice(0, 10);
    if (typeof window.LeyecoRequisitionStore?.triggerSmartPrint === 'function') {
      window.LeyecoRequisitionStore.triggerSmartPrint({
        modalMode: false,
        targetSelector: '#viewAuditReports',
        fileName: `LEYECO-Audit-Report-${today}`,
      });
      return;
    }
    window.print();
  });

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfgJson = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfgJson);
    auth = getAuth(app);
    db = cfgJson.firestoreDatabaseId
      ? getFirestore(app, cfgJson.firestoreDatabaseId)
      : getFirestore(app);

    const syncAuditorActorName = (userObj, docData = null) => {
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
          'Internal Auditor'
      ).trim();
      if (resolved) currentActorName = resolved;
    };

    window.addEventListener('leyeco:user-updated', (ev) => {
      syncAuditorActorName(ev?.detail?.user || currentUser);
    });

    onEffectiveAuthStateChanged(auth, async (user) => {
      if (!user) return;
      currentUser = user;
      syncAuditorActorName(user);
      getDoc(doc(db, 'users', user.uid))
        .then((snap) => {
          if (snap?.exists()) syncAuditorActorName(user, snap.data());
        })
        .catch(() => {});

      const onErr = (name) => (err) => {
        console.warn(`Auditor snapshot (${name}):`, err?.message || err);
        loadedCollections.add(name);
      };

      const markLoadedAndRender = (name) => {
        loadedCollections.add(name);
        renderAll();
        scheduleAutoSync();
      };

      onSnapshot(
        collection(db, 'requisitions'),
        (snap) => {
          requisitions = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('requisitions');
        },
        onErr('requisitions')
      );
      onSnapshot(
        collection(db, 'rfqs'),
        (snap) => {
          rfqs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('rfqs');
        },
        onErr('rfqs')
      );
      onSnapshot(
        collection(db, 'aocs'),
        (snap) => {
          aocs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('aocs');
        },
        onErr('aocs')
      );
      onSnapshot(
        collection(db, 'purchase_orders'),
        (snap) => {
          purchaseOrders = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('purchase_orders');
        },
        onErr('purchase_orders')
      );
      onSnapshot(
        collection(db, 'receiving_reports'),
        (snap) => {
          receivingReports = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('receiving_reports');
        },
        onErr('receiving_reports')
      );
      onSnapshot(
        collection(db, 'budget_realignments'),
        (snap) => {
          realignments = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('budget_realignments');
        },
        onErr('budget_realignments')
      );
      onSnapshot(
        collection(db, 'audit_findings'),
        (snap) => {
          findings = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          markLoadedAndRender('audit_findings');
        },
        onErr('audit_findings')
      );
    });
  }

  init().catch((err) => console.warn('Auditor workspace init:', err.message));
}
