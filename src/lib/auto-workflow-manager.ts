import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  inventoryItems,
  notifications,
  requisitions,
  systemKv,
  userSignatures,
  users,
} from '../db/schema.ts';
import { broadcastWorkflowEvent } from './sse.ts';

export type StockBranchKey = 'in_stock_full' | 'in_stock_partial' | 'out_of_stock';

export interface StockCheckItemDetail {
  description: string;
  unit: string;
  reqQty: number;
  onHand: number;
  issueQty: number;
  remainingQty: number;
  state: 'In Stock' | 'Partial' | 'Out of Stock';
  inventoryDocId: string;
}

export interface StockClassification {
  branch: StockBranchKey;
  branchLabel: string;
  stockResult: 'in_stock' | 'partial' | 'out_of_stock';
  badge: string;
  destination: string;
  explanation: string;
  details: StockCheckItemDetail[];
}

export interface AutoManagerDecision {
  id: string;
  timestamp: string;
  rfControlNo: string;
  reqId: string;
  stage: string;
  action: string;
  branch?: string;
  destination: string;
  signedBy: string;
  autoSigned: boolean;
  reason: string;
}

const PRE_APPROVAL_STAGES = [
  'Department Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'General Manager',
] as const;

const STAGE_TO_SLOT: Record<string, string> = {
  'Department Head': 'recommending_approval',
  'Warehouse Section Head': 'inventory_checked',
  'Budget Officer': 'budget_approved',
  Auditor: 'checked_by',
  'General Manager': 'approved_by',
};

const STAGE_STATUS_MAP: Record<string, string> = {
  'Department Head': 'Pending Dept Head',
  'Warehouse Section Head': 'Pending Stock Check',
  'Budget Officer': 'Pending Funds Check',
  Auditor: 'Pending Pre-Audit',
  'General Manager': 'Pending GM Approval',
  'BAC Canvassing': 'For BAC Canvassing',
  'Completed - Issued from Stock': 'Completed - Issued from Stock',
};

const TERMINAL_OR_POST_APPROVAL_STAGES = new Set([
  'BAC Canvassing',
  'Warehouse Receiving',
  'Warehouse Partial Delivery (Backorder)',
  'Completed & Archived',
  'Completed - Issued from Stock',
  'Returned to Requestor',
  'Cancelled',
]);

const TERMINAL_STATUS_TERMS = [
  'completed',
  'returned',
  'disapproved',
  'cancelled',
  'rejected',
  'for bac canvassing',
];

const LOG_COLLECTION = 'system';
const LOG_DOC_ID = 'auto_manager_log';
const MAX_LOG_ENTRIES = 50;

let isSweepRunning = false;
let pendingSweepReasons = new Set<string>();

function normText(s: unknown): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStageKey(raw: unknown): string {
  const clean = String(raw || '').trim();
  if (/^warehouse(?:\s+section)?\s+head$/i.test(clean) || /^warehousecheck$/i.test(clean)) {
    return 'Warehouse Section Head';
  }
  if (/^(?:internal\s+)?auditor$/i.test(clean)) return 'Auditor';
  if (/^department\s+head$/i.test(clean)) return 'Department Head';
  if (/^budget\s+officer$/i.test(clean)) return 'Budget Officer';
  if (/^general\s+manager$/i.test(clean)) return 'General Manager';
  return clean;
}

function formatStageLabel(stage: string): string {
  return stage === 'Warehouse Section Head' ? 'Warehouse Head' : stage;
}

function formatPhTimestamp(): string {
  try {
    return new Date().toLocaleString('en-PH', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Manila',
    });
  } catch {
    return new Date().toISOString();
  }
}

function isTerminalRequisition(status: string, stage: string): boolean {
  if (TERMINAL_OR_POST_APPROVAL_STAGES.has(stage)) return true;
  const s = status.trim().toLowerCase();
  if (!s) return false;
  return TERMINAL_STATUS_TERMS.some((term) => s.includes(term));
}

function matchInventoryRow(
  prItem: Record<string, unknown>,
  invRows: Array<{ docId: string; payload: Record<string, unknown> }>,
) {
  const target = normText(prItem.description || prItem.desc || '');
  if (!target) return null;
  const exact = invRows.find((r) => normText(r.payload.description) === target);
  if (exact) return exact;
  return (
    invRows.find((r) => {
      const n = normText(r.payload.description);
      return Boolean(n && (target.includes(n) || n.includes(target)));
    }) || null
  );
}

export function classifyItemsAgainstInventory(
  prItems: Array<Record<string, unknown>>,
  invRows: Array<{ docId: string; payload: Record<string, unknown> }>,
): StockClassification {
  if (!Array.isArray(prItems) || !prItems.length) {
    return {
      branch: 'out_of_stock',
      branchLabel: 'Branch B (Out of Stock)',
      stockResult: 'out_of_stock',
      badge: 'Out of Stock — Route to Funds Check',
      destination: 'Budget Officer',
      explanation: 'No matching items were found in warehouse inventory; routing to the Budget Officer for Funds Check.',
      details: [],
    };
  }

  let fullCount = 0;
  let partialCount = 0;
  const details: StockCheckItemDetail[] = prItems.map((it) => {
    const reqQty = Math.max(0, Number(it.qty || 1));
    const hit = matchInventoryRow(it, invRows);
    const onHand = Math.max(0, Number(hit?.payload?.qtyOnHand ?? 0));
    const issueQty = Math.min(reqQty, onHand);
    const remainingQty = Math.max(0, reqQty - issueQty);
    let state: StockCheckItemDetail['state'] = 'Out of Stock';
    if (onHand >= reqQty && reqQty > 0) {
      state = 'In Stock';
      fullCount += 1;
    } else if (onHand > 0) {
      state = 'Partial';
      partialCount += 1;
    }
    return {
      description: String(it.description || it.desc || 'Item').trim(),
      unit: String(it.unit || '').trim(),
      reqQty,
      onHand,
      issueQty,
      remainingQty,
      state,
      inventoryDocId: hit?.docId || '',
    };
  });

  if (fullCount === prItems.length) {
    return {
      branch: 'in_stock_full',
      branchLabel: 'Branch A (In Stock)',
      stockResult: 'in_stock',
      badge: '100% In Stock — Issue RIS & Return to Requestor',
      destination: 'Completed - Issued from Stock',
      explanation: 'Sufficient warehouse stock is available for all requested items — recommend issuing an RIS and returning as completed to the Requestor.',
      details,
    };
  }
  if (fullCount > 0 || partialCount > 0) {
    return {
      branch: 'in_stock_partial',
      branchLabel: 'Branch A (Partial RIS)',
      stockResult: 'partial',
      badge: 'Partial Stock — Partial RIS + Funds Check',
      destination: 'Budget Officer',
      explanation: 'Partial warehouse stock is available — recommend issuing a Partial RIS for available quantities and forwarding the remaining balance to the Budget Officer.',
      details,
    };
  }
  return {
    branch: 'out_of_stock',
    branchLabel: 'Branch B (Out of Stock)',
    stockResult: 'out_of_stock',
    badge: 'Out of Stock — Route to Funds Check',
    destination: 'Budget Officer',
    explanation: 'Out of stock in warehouse inventory — recommend signing and forwarding to the Budget Officer for Funds Check.',
    details,
  };
}

function getCanonicalOwnRoles(userRow: typeof users.$inferSelect | null): string[] {
  if (!userRow) return [];
  const rawList: string[] = [];
  if (Array.isArray(userRow.roles)) {
    userRow.roles.forEach((r) => rawList.push(String(r || '')));
  }
  if (userRow.role) rawList.push(String(userRow.role));
  if (userRow.secondaryRole) rawList.push(String(userRow.secondaryRole));
  const matched = new Set<string>();
  rawList.forEach((raw) => {
    const canon = normalizeStageKey(raw);
    if ((PRE_APPROVAL_STAGES as readonly string[]).includes(canon)) {
      matched.add(canon);
    }
  });
  return PRE_APPROVAL_STAGES.filter((s) => matched.has(s));
}

function extractSignatureFromPayload(
  sigRowPayload: Record<string, unknown> | null,
  reqPayload: Record<string, unknown>,
): string {
  const fromProfile = String(
    sigRowPayload?.specimenSignature ||
      sigRowPayload?.signatureUrl ||
      sigRowPayload?.signature_data_url ||
      '',
  ).trim();
  if (fromProfile) return fromProfile;
  const sigs = (reqPayload.signatories || {}) as Record<string, Record<string, unknown>>;
  const fromReq = String(sigs?.requested_by?.signature_data_url || '').trim();
  return fromReq;
}

function generateRisNo(): string {
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  return `RIS-${year}-${suffix}`;
}

async function appendAutoManagerLogs(newEntries: AutoManagerDecision[]): Promise<void> {
  if (!newEntries.length) return;
  try {
    const existingRows = await db
      .select()
      .from(systemKv)
      .where(and(eq(systemKv.collectionName, LOG_COLLECTION), eq(systemKv.docId, LOG_DOC_ID)))
      .limit(1);
    const prevLogs = Array.isArray(existingRows[0]?.data?.entries)
      ? (existingRows[0].data.entries as AutoManagerDecision[])
      : [];
    const merged = [...newEntries, ...prevLogs].slice(0, MAX_LOG_ENTRIES);
    const data = {
      entries: merged,
      lastRunAt: new Date().toISOString(),
    };
    await db
      .insert(systemKv)
      .values({ collectionName: LOG_COLLECTION, docId: LOG_DOC_ID, data })
      .onConflictDoUpdate({
        target: [systemKv.collectionName, systemKv.docId],
        set: { data, updatedAt: new Date() },
      });
  } catch (err) {
    console.warn('AutoManager log persist failed:', err);
  }
}

async function createAutoNotification(params: {
  targetUid?: string;
  targetEmail?: string;
  targetRole: string;
  title: string;
  message: string;
  ref: string;
  type?: string;
}) {
  const notifId = `auto_notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const numericId = Date.now() + Math.floor(Math.random() * 999);
  const payload = {
    notifId,
    numericId,
    targetUid: params.targetUid || '',
    targetEmail: (params.targetEmail || '').toLowerCase(),
    targetRole: params.targetRole,
    title: params.title,
    message: params.message,
    type: params.type || 'signature',
    ref: params.ref,
    read: false,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  await db
    .insert(notifications)
    .values({
      notifId,
      numericId,
      targetUid: payload.targetUid,
      targetEmail: payload.targetEmail,
      targetRole: payload.targetRole,
      isRead: false,
      payload,
    })
    .onConflictDoNothing();
}

export async function getAutoManagerStatus() {
  const existingRows = await db
    .select()
    .from(systemKv)
    .where(and(eq(systemKv.collectionName, LOG_COLLECTION), eq(systemKv.docId, LOG_DOC_ID)))
    .limit(1);
  const logData = existingRows[0]?.data || {};
  const entries = Array.isArray(logData.entries) ? (logData.entries as AutoManagerDecision[]) : [];
  const lastRunAt = typeof logData.lastRunAt === 'string' ? logData.lastRunAt : null;

  const invRows = await db.select().from(inventoryItems);
  const reqRows = await db.select().from(requisitions);
  const activeStockChecks = reqRows
    .filter((r) => {
      const payload = (r.payload || {}) as Record<string, unknown>;
      const stage = normalizeStageKey(r.currentStage || payload.currentStage || payload.current_stage);
      const status = String(r.status || payload.status || '');
      return stage === 'Warehouse Section Head' && !isTerminalRequisition(status, stage);
    })
    .map((r) => {
      const payload = (r.payload || {}) as Record<string, unknown>;
      const items = Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : [];
      const classification = classifyItemsAgainstInventory(items, invRows);
      return {
        reqId: r.reqId,
        rfControlNo: String(r.rfControlNo || payload.rfControlNo || payload.rf_control_no || r.reqId),
        department: String(r.department || payload.department || ''),
        requestor: String(payload.requestor || ''),
        ...classification,
      };
    });

  return {
    ok: true,
    inventoryCount: invRows.length,
    lowStockCount: invRows.filter(
      (i) => Number(i.payload?.qtyOnHand ?? 0) <= Number(i.payload?.reorderPoint ?? 5),
    ).length,
    pendingStockChecksCount: activeStockChecks.length,
    activeStockChecks,
    lastRunAt,
    entries,
  };
}

export async function runAutoWorkflowSweep(reason = 'manual'): Promise<{
  ok: boolean;
  reason: string;
  scanned: number;
  updated: number;
  decisions: AutoManagerDecision[];
}> {
  if (isSweepRunning) {
    pendingSweepReasons.add(reason);
    return { ok: true, reason, scanned: 0, updated: 0, decisions: [] };
  }

  isSweepRunning = true;
  const decisions: AutoManagerDecision[] = [];
  let scanned = 0;
  let updated = 0;

  try {
    const allUsers = await db.select().from(users);
    const userByUid = new Map<string, typeof users.$inferSelect>();
    const userByEmail = new Map<string, typeof users.$inferSelect>();
    allUsers.forEach((u) => {
      if (u.uid) userByUid.set(u.uid, u);
      if (u.email) userByEmail.set(u.email.toLowerCase(), u);
    });

    const allSigs = await db.select().from(userSignatures);
    const sigByUid = new Map<string, Record<string, unknown>>();
    allSigs.forEach((s) => {
      if (s.uid) sigByUid.set(s.uid, (s.payload || {}) as Record<string, unknown>);
    });

    const invRows = await db.select().from(inventoryItems);
    const invQtyMap = new Map<string, number>();
    invRows.forEach((r) => {
      invQtyMap.set(r.docId, Math.max(0, Number(r.payload?.qtyOnHand ?? 0)));
    });

    const allReqs = await db.select().from(requisitions);

    for (const reqRow of allReqs) {
      const payload = { ...((reqRow.payload || {}) as Record<string, unknown>) };
      let currentStage = normalizeStageKey(
        payload.currentStage || payload.current_stage || reqRow.currentStage,
      );
      let currentStatus = String(payload.status || reqRow.status || '');
      const rfControlNo = String(
        payload.rfControlNo || payload.rf_control_no || reqRow.rfControlNo || reqRow.reqId,
      ).trim();

      if (!currentStage || isTerminalRequisition(currentStatus, currentStage)) {
        continue;
      }

      scanned += 1;
      const ownerUid = String(reqRow.ownerUid || payload.ownerUid || '').trim();
      const ownerEmail = String(
        reqRow.requestorEmail || payload.requestor_email || payload.requestorEmail || '',
      )
        .trim()
        .toLowerCase();
      const ownerUser =
        (ownerUid ? userByUid.get(ownerUid) : undefined) ||
        (ownerEmail ? userByEmail.get(ownerEmail) : undefined) ||
        null;
      const ownRoles = getCanonicalOwnRoles(ownerUser);
      const ownerSigPayload = ownerUser ? sigByUid.get(ownerUser.uid) || null : null;
      const ownerSignature = extractSignatureFromPayload(ownerSigPayload, payload);
      const nameCandidates = [
        String(ownerSigPayload?.fullName || '').trim(),
        String(payload.requestor || '').trim(),
        String(ownerUser?.fullName || '').trim(),
      ];
      const ownerName =
        nameCandidates.find((n) => n && !n.includes('@')) ||
        nameCandidates.find(Boolean) ||
        'Staff';

      let changed = false;
      const modifiedInvIds = new Set<string>();
      const history = Array.isArray(payload.approvalHistory || payload.approval_history)
        ? [...((payload.approvalHistory || payload.approval_history) as Array<Record<string, unknown>>)]
        : [];
      const signatories = {
        ...((payload.signatories && typeof payload.signatories === 'object'
          ? payload.signatories
          : {}) as Record<string, Record<string, unknown>>),
      };

      // Step through eligible stages in order (max 6 iterations safety bound)
      for (let step = 0; step < 6; step += 1) {
        if (isTerminalRequisition(currentStatus, currentStage)) break;

        const slotKey = STAGE_TO_SLOT[currentStage];
        if (!slotKey) break;

        const existingSlot = (signatories[slotKey] || {}) as Record<string, unknown>;
        const alreadySigned =
          existingSlot.status === 'signed' && Boolean(existingSlot.signature_data_url);
        const nowText = formatPhTimestamp();

        // Special handling for Warehouse Section Head — always compute live stock check recommendation ONLY (no auto-sign)
        if (currentStage === 'Warehouse Section Head') {
          const items = Array.isArray(payload.items)
            ? (payload.items as Array<Record<string, unknown>>)
            : [];
          const liveInvView = invRows.map((ir) => ({
            docId: ir.docId,
            payload: { ...ir.payload, qtyOnHand: invQtyMap.get(ir.docId) ?? 0 },
          }));
          const check = classifyItemsAgainstInventory(items, liveInvView);

          const prevRaw =
            payload.aiStockCheck && typeof payload.aiStockCheck === 'object'
              ? (payload.aiStockCheck as Record<string, unknown>)
              : null;
          const prevCheck: Record<string, unknown> | null = prevRaw ? { ...prevRaw } : null;
          if (prevCheck) delete prevCheck.checkedAt;
          const nextCore = {
            branch: check.branch,
            branchLabel: check.branchLabel,
            stockResult: check.stockResult,
            badge: check.badge,
            destination: check.destination,
            explanation: check.explanation,
            ownRoleMatched: false,
            details: check.details,
          };
          const prevCheckedAt = typeof prevRaw?.checkedAt === 'string' ? prevRaw.checkedAt : '';
          const isUnchanged = JSON.stringify(nextCore) === JSON.stringify(prevCheck);
          const nextStockCheck = {
            checkedAt: isUnchanged && prevCheckedAt ? prevCheckedAt : new Date().toISOString(),
            ...nextCore,
          };
          payload.aiStockCheck = nextStockCheck;
          if (!isUnchanged) {
            changed = true;
            decisions.push({
              id: `dec_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
              timestamp: nowText,
              rfControlNo,
              reqId: reqRow.reqId,
              stage: 'Warehouse Head',
              action: `Stock Check Recommendation — ${check.branchLabel}`,
              branch: check.branchLabel,
              destination: check.destination,
              signedBy: 'Awaiting Manual Signature',
              autoSigned: false,
              reason: check.explanation,
            });
          }
          break;
        }

        // All other stages require manual review and signature (own-role auto-sign disabled)
        break;
      }

      if (changed) {
        // Persist any inventory deductions first
        for (const invDocId of modifiedInvIds) {
          const origRow = invRows.find((ir) => ir.docId === invDocId);
          if (!origRow) continue;
          const nextQty = invQtyMap.get(invDocId) ?? 0;
          const nextPayload = {
            ...origRow.payload,
            qtyOnHand: nextQty,
            updatedAt: new Date().toISOString(),
          };
          await db
            .update(inventoryItems)
            .set({ payload: nextPayload, updatedAt: new Date() })
            .where(eq(inventoryItems.docId, invDocId));
          origRow.payload = nextPayload;
        }

        payload.signatories = signatories;
        payload.approvalHistory = history.slice(-40);
        payload.approval_history = history.slice(-40);
        payload.currentStage = currentStage;
        payload.current_stage = currentStage;
        payload.status = currentStatus;
        payload.rfControlNo = rfControlNo;
        payload.rf_control_no = rfControlNo;
        payload.updatedAt = new Date().toISOString();

        const updatedRows = await db
          .update(requisitions)
          .set({
            rfControlNo,
            currentStage,
            status: currentStatus,
            payload,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(requisitions.reqId, reqRow.reqId),
              eq(requisitions.updatedAt, reqRow.updatedAt),
            ),
          )
          .returning({ reqId: requisitions.reqId });

        if (updatedRows.length > 0) {
          updated += 1;
          broadcastWorkflowEvent('workflow_changed', {
            reason: `auto_manager_${reason}`,
            col: 'requisitions',
            docId: reqRow.reqId,
          });
        }
      }
    }

    if (decisions.length > 0) {
      await appendAutoManagerLogs(decisions);
    }

    return { ok: true, reason, scanned, updated, decisions };
  } catch (err) {
    console.error('runAutoWorkflowSweep error:', err);
    return { ok: false, reason, scanned, updated, decisions };
  } finally {
    isSweepRunning = false;
    if (pendingSweepReasons.size > 0) {
      const nextReasons = Array.from(pendingSweepReasons).join(',');
      pendingSweepReasons.clear();
      setImmediate(() => {
        void runAutoWorkflowSweep(nextReasons);
      });
    }
  }
}

export function scheduleAutoWorkflowSweep(reason: string): void {
  setImmediate(() => {
    void runAutoWorkflowSweep(reason);
  });
}
