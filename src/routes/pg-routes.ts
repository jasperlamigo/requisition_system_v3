import express, { type Request, type Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { withPgRetry } from '../db/index.ts';
import { broadcastAdminEvent, broadcastWorkflowEvent } from '../lib/sse.ts';
import {
  pgAddDoc,
  pgClaimAdminBootstrap,
  pgDeleteDoc,
  pgGetDoc,
  pgGetSessionUser,
  pgGetUploadedFile,
  pgNextRfControlNo,
  pgQueryDocs,
  pgSaveUploadedFile,
  pgSetDoc,
  type PgFilterClause,
  type PgOrderByClause,
} from '../db/pg-store.ts';
import { findUserByEmail, findUserByUid } from '../db/users.ts';
import {
  getAutoManagerStatus,
  runAutoWorkflowSweep,
  scheduleAutoWorkflowSweep,
} from '../lib/auto-workflow-manager.ts';
import {
  insertMissingDefaultInventoryItems,
  receivePoItemsIntoInventory,
} from '../lib/default-inventory-catalog.ts';
import {
  clearSampleWorkflowData,
  seedSampleWorkflowForAdmin,
} from '../lib/sample-workflow-seeder.ts';

const router = express.Router();
const pgJsonParser = express.json({ limit: '10mb' });

const PUBLIC_READ_DOCS = new Set([
  'system_meta/admin_status',
  'system/admin_bootstrap',
  'config/signatories',
]);

function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = String(req.headers?.cookie || '');
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx <= 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

export interface ResolvedActor {
  uid: string;
  email: string;
  role: string;
  secondaryRole: string;
  status: string;
  via: 'firebase' | 'session';
}

async function resolveActor(req: Request): Promise<ResolvedActor | null> {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        if (decoded?.uid) {
          const email = String(decoded.email || '').trim().toLowerCase();
          let existing = await withPgRetry(() => findUserByUid(decoded.uid));
          if (!existing && email) {
            existing = await withPgRetry(() => findUserByEmail(email));
          }
          return {
            uid: decoded.uid,
            email: email || String(existing?.email || ''),
            role: String(existing?.role || ''),
            secondaryRole: String(existing?.secondaryRole || ''),
            status: String(existing?.status || 'unregistered'),
            via: 'firebase',
          };
        }
      } catch {
        // Fall through to session cookie check
      }
    }
  }

  const cookies = parseCookies(req);
  const sid = cookies['leyeco_sid'];
  if (sid) {
    const sessUser = await withPgRetry(() => pgGetSessionUser(sid));
    if (sessUser) {
      return {
        uid: String(sessUser.uid || `local_${sessUser.id}`),
        email: String(sessUser.email || '').toLowerCase(),
        role: String(sessUser.role || ''),
        secondaryRole: String(sessUser.secondary_role || ''),
        status: String(sessUser.status || 'active'),
        via: 'session',
      };
    }
  }
  return null;
}

function isActorAdmin(actor: ResolvedActor | null): boolean {
  if (!actor) return false;
  const r = String(actor.role || '').trim().toLowerCase();
  const s = String(actor.secondaryRole || '').trim().toLowerCase();
  const st = String(actor.status || '').trim().toLowerCase();
  return st === 'active' && (r === 'admin' || r === 'super_admin' || s === 'admin' || s === 'super_admin');
}

const DEFAULT_DEPARTMENTS = [
  { code: 'OGM', label: 'Office of the GM', fullName: 'OGM (OFFICE OF THE GENERAL MANAGER)', officeNote: 'Executive oversight, final PR/PO approval & policy direction', active: true },
  { code: 'FSD', label: 'Finance Services', fullName: 'FSD (FINANCE SERVICES DEPARTMENT)', officeNote: 'Budget certification (CAF), accounting, audit & warehouse', active: true },
  { code: 'TSD', label: 'Technical Services', fullName: 'TSD (TECHNICAL SERVICES DEPARTMENT)', officeNote: 'Engineering, line operations & technical maintenance', active: true },
  { code: 'ISD', label: 'Institutional Services', fullName: 'ISD (INSTITUTIONAL SERVICES DEPARTMENT)', officeNote: 'Member-consumer services, HR, admin & community support', active: true },
];

const DEFAULT_SYSTEM_RULES = {
  bacMinQuotes: 3,
  highValuePoThreshold: 50000,
  largeRealignmentThreshold: 100000,
  bottleneckAlertDays: 3,
  insufficientFundsMode: 'block',
  autoAuditEnabled: true,
  policyReference: 'LEYECO III Procurement & Internal Control Policy',
};

function sanitizeDepartmentsPayload(rawList: unknown) {
  if (!Array.isArray(rawList)) return null;
  const out: Array<{ code: string; label: string; fullName: string; officeNote: string; active: boolean }> = [];
  const seen = new Set<string>();
  for (const item of rawList.slice(0, 40)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const code = String(obj.code || '').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().slice(0, 16);
    const label = String(obj.label || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const fullName = String(obj.fullName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const officeNote = String(obj.officeNote || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!code || !fullName || seen.has(code)) continue;
    seen.add(code);
    out.push({
      code,
      label: label || code,
      fullName,
      officeNote,
      active: obj.active !== false,
    });
  }
  return out.length ? out : null;
}

function sanitizeSystemRulesPayload(raw: Record<string, unknown>) {
  const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const mode = String(raw.insufficientFundsMode || 'block').trim().toLowerCase() === 'warn' ? 'warn' : 'block';
  return {
    bacMinQuotes: Math.round(clampNum(raw.bacMinQuotes, 1, 10, DEFAULT_SYSTEM_RULES.bacMinQuotes)),
    highValuePoThreshold: Math.round(clampNum(raw.highValuePoThreshold, 0, 50000000, DEFAULT_SYSTEM_RULES.highValuePoThreshold) * 100) / 100,
    largeRealignmentThreshold: Math.round(clampNum(raw.largeRealignmentThreshold, 0, 50000000, DEFAULT_SYSTEM_RULES.largeRealignmentThreshold) * 100) / 100,
    bottleneckAlertDays: Math.round(clampNum(raw.bottleneckAlertDays, 1, 60, DEFAULT_SYSTEM_RULES.bottleneckAlertDays)),
    insufficientFundsMode: mode,
    autoAuditEnabled: raw.autoAuditEnabled !== false,
    policyReference: String(raw.policyReference || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
}

async function logAdminActivity(
  actor: ResolvedActor | null,
  entry: { category: string; action: string; target: string; details: string; severity?: 'info' | 'warn' | 'alert' }
) {
  try {
    let actorName = actor?.email || 'System';
    if (actor?.uid) {
      const u = await withPgRetry(() => findUserByUid(actor.uid)).catch(() => null);
      if (u?.fullName) actorName = u.fullName;
    }
    const now = new Date();
    const tsIso = now.toISOString();
    const saved = await withPgRetry(() =>
      pgAddDoc('admin_activity_logs', {
        actorUid: actor?.uid || '',
        actorName,
        actorEmail: actor?.email || '',
        actorRole: actor?.role || 'System',
        category: String(entry.category || 'system').slice(0, 40),
        action: String(entry.action || 'Updated').slice(0, 120),
        target: String(entry.target || '').slice(0, 160),
        details: String(entry.details || '').slice(0, 400),
        severity: entry.severity || 'info',
        timestamp: tsIso,
        createdAt: tsIso,
      })
    );
    broadcastAdminEvent('admin_logs_changed', { id: String(saved?._docId || '') });
  } catch (err) {
    console.warn('admin_activity_logs write skipped:', err instanceof Error ? err.message : String(err));
  }
}

function emitPgMutation(col: string, docId: string, action: string) {
  broadcastWorkflowEvent('pg_changed', { col, docId, action });
  if (col === 'users' || col === 'admins' || col === 'role_requests' || col === 'login_history' || col === 'config' || col === 'admin_activity_logs') {
    broadcastAdminEvent('users_changed', { col, docId, action });
  }
  if (
    col === 'requisitions' ||
    col === 'purchase_orders' ||
    col === 'bac_abstracts' ||
    col === 'aocs' ||
    col === 'notifications' ||
    col === 'signature_change_requests' ||
    col === 'signature_history' ||
    col === 'approver_profiles'
  ) {
    broadcastWorkflowEvent('workflow_changed', { reason: `${col}_${action}`, col, docId });
  }
  if (
    action !== 'delete' &&
    (col === 'requisitions' ||
      col === 'users' ||
      col === 'role_requests' ||
      col === 'user_signatures' ||
      col === 'inventory')
  ) {
    scheduleAutoWorkflowSweep(`${col}_${action}`);
  }
}

router.get('/doc/:col/:id', async (req: Request, res: Response) => {
  try {
    const col = String(req.params.col || '').trim();
    const id = String(req.params.id || '').trim();
    const subPath = String(req.query.subPath || '').trim();
    const docKey = `${col}/${id}`;

    if (!PUBLIC_READ_DOCS.has(docKey)) {
      const actor = await resolveActor(req);
      if (!actor) {
        res.status(401).json({ error: 'Unauthorized: Sign in required' });
        return;
      }
    }

    const data = await withPgRetry(() => pgGetDoc(col, id, subPath));
    res.json({ exists: Boolean(data), id, data });
  } catch (error) {
    console.error('GET /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

router.put('/doc/:col/:id', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const col = String(req.params.col || '').trim();
    const id = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const data = body.data && typeof body.data === 'object' ? body.data : body;
    const merge = Boolean(body.merge);
    const subPath = String(body.subPath || req.query.subPath || '').trim();

    if (col === 'admin_activity_logs') {
      res.status(403).json({ error: 'Forbidden: Activity logs are read-only and immutable.' });
      return;
    }
    if (col === 'config' && !isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required to update system configuration.' });
      return;
    }

    const saved = await withPgRetry(() =>
      pgSetDoc(col, id, data as Record<string, unknown>, merge, subPath)
    );
    emitPgMutation(col, id, 'set');
    if (col === 'config') {
      void logAdminActivity(actor, {
        category: 'config',
        action: `Updated config/${id}`,
        target: id,
        details: `Saved configuration document config/${id}.`,
        severity: 'info',
      });
    } else if (col === 'users' && isActorAdmin(actor)) {
      const targetLabel = String((data as any).fullName || (data as any).full_name || (data as any).email || id);
      void logAdminActivity(actor, {
        category: 'users',
        action: 'Updated User Account',
        target: targetLabel,
        details: `Modified user record (${Object.keys(data || {}).filter((k) => k !== 'updatedAt' && k !== 'passwordHash').slice(0, 8).join(', ')}).`,
        severity: 'info',
      });
    }
    res.json({ ok: true, id, data: saved });
  } catch (error) {
    console.error('PUT /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database write failed. Please try again later.' });
  }
});

router.patch('/doc/:col/:id', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const col = String(req.params.col || '').trim();
    const id = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const data = body.data && typeof body.data === 'object' ? body.data : body;
    const subPath = String(body.subPath || req.query.subPath || '').trim();

    if (col === 'admin_activity_logs') {
      res.status(403).json({ error: 'Forbidden: Activity logs are read-only and immutable.' });
      return;
    }
    if (col === 'config' && !isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required to update system configuration.' });
      return;
    }

    const saved = await withPgRetry(() =>
      pgSetDoc(col, id, data as Record<string, unknown>, true, subPath)
    );
    emitPgMutation(col, id, 'update');
    if (col === 'config') {
      void logAdminActivity(actor, {
        category: 'config',
        action: `Updated config/${id}`,
        target: id,
        details: `Updated settings in config/${id}.`,
        severity: 'info',
      });
    } else if (col === 'users' && isActorAdmin(actor)) {
      const targetLabel = String((data as any).fullName || (data as any).full_name || (data as any).email || (saved as any)?.fullName || id);
      const changedKeys = Object.keys(data || {}).filter((k) => k !== 'updatedAt' && k !== 'passwordHash');
      void logAdminActivity(actor, {
        category: 'users',
        action: changedKeys.includes('role') || changedKeys.includes('roles')
          ? 'Updated Role / Access'
          : changedKeys.includes('status')
            ? `Account Status: ${String((data as any).status || '')}`
            : 'Updated User Account',
        target: targetLabel,
        details: `Fields updated: ${changedKeys.slice(0, 8).join(', ') || 'profile'}.`,
        severity: changedKeys.includes('status') && String((data as any).status || '').toLowerCase() !== 'active' ? 'warn' : 'info',
      });
    } else if (col === 'role_requests') {
      const st = String((data as any).status || '').toLowerCase();
      void logAdminActivity(actor, {
        category: 'users',
        action: st === 'approved' ? 'Approved Role Request' : st === 'rejected' || st === 'disapproved' ? 'Disapproved Role Request' : 'Updated Role Request',
        target: String((saved as any)?.userName || (data as any).userName || id),
        details: `Requested role: ${String((saved as any)?.requestedRole || (data as any).requestedRole || '—')}${st ? ` (${st})` : ''}.`,
        severity: st === 'rejected' || st === 'disapproved' ? 'warn' : 'info',
      });
    }
    res.json({ ok: true, id, data: saved });
  } catch (error) {
    console.error('PATCH /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database update failed. Please try again later.' });
  }
});

router.post('/doc/:col', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const col = String(req.params.col || '').trim();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const data = body.data && typeof body.data === 'object' ? body.data : body;
    const subPath = String(body.subPath || '').trim();

    if (col === 'admin_activity_logs') {
      res.status(403).json({ error: 'Forbidden: Activity logs are recorded automatically by the server.' });
      return;
    }
    if (col === 'config' && !isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }

    const saved = await withPgRetry(() => pgAddDoc(col, data as Record<string, unknown>, subPath));
    const createdId = String(saved._docId || saved.id || '');
    emitPgMutation(col, createdId, 'add');
    res.status(201).json({ ok: true, id: createdId, data: saved });
  } catch (error) {
    console.error('POST /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database insert failed. Please try again later.' });
  }
});

router.delete('/doc/:col/:id', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const col = String(req.params.col || '').trim();
    const id = String(req.params.id || '').trim();
    const subPath = String(req.query.subPath || '').trim();

    if (col === 'admin_activity_logs') {
      res.status(403).json({ error: 'Forbidden: Security and activity logs cannot be deleted.' });
      return;
    }
    if (col === 'config' && !isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }

    await withPgRetry(() => pgDeleteDoc(col, id, subPath));
    emitPgMutation(col, id, 'delete');
    if (col === 'users' || col === 'config' || col === 'admins') {
      void logAdminActivity(actor, {
        category: col === 'config' ? 'config' : 'users',
        action: `Deleted ${col} record`,
        target: id,
        details: `Removed ${col}/${id}.`,
        severity: 'warn',
      });
    }
    res.json({ ok: true, id });
  } catch (error) {
    console.error('DELETE /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database delete failed. Please try again later.' });
  }
});

// Governance configuration: Departments & System Rules (PostgreSQL system_kv)
router.get('/config/governance', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const [deptDoc, rulesDoc] = await Promise.all([
      withPgRetry(() => pgGetDoc('config', 'departments')),
      withPgRetry(() => pgGetDoc('config', 'system_rules')),
    ]);
    const departments =
      Array.isArray((deptDoc as any)?.departments) && (deptDoc as any).departments.length
        ? (deptDoc as any).departments
        : DEFAULT_DEPARTMENTS;
    const rules = rulesDoc
      ? sanitizeSystemRulesPayload({ ...DEFAULT_SYSTEM_RULES, ...(rulesDoc as Record<string, unknown>) })
      : DEFAULT_SYSTEM_RULES;
    res.json({
      ok: true,
      departments,
      departmentsUpdatedAt: (deptDoc as any)?.updatedAt || null,
      departmentsUpdatedBy: (deptDoc as any)?.updatedBy || null,
      rules,
      rulesUpdatedAt: (rulesDoc as any)?.updatedAt || null,
      rulesUpdatedBy: (rulesDoc as any)?.updatedBy || null,
    });
  } catch (error) {
    console.error('GET /api/pg/config/governance error:', error);
    res.status(500).json({ error: 'Unable to load departments and system rules.' });
  }
});

router.put('/config/departments', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    if (!isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }
    const clean = sanitizeDepartmentsPayload(req.body?.departments);
    if (!clean) {
      res.status(400).json({ error: 'Please provide at least one valid department (Code and Full Name required).' });
      return;
    }
    const nowIso = new Date().toISOString();
    const actorUser = await withPgRetry(() => findUserByUid(actor.uid)).catch(() => null);
    const updatedBy = actorUser?.fullName || actor.email || 'Admin';
    await withPgRetry(() =>
      pgSetDoc('config', 'departments', {
        departments: clean,
        updatedAt: nowIso,
        updatedBy,
        updatedByUid: actor.uid,
      }, false)
    );
    emitPgMutation('config', 'departments', 'set');
    await logAdminActivity(actor, {
      category: 'config',
      action: 'Updated Departments Directory',
      target: `${clean.length} department(s)`,
      details: `Active offices: ${clean.filter((d) => d.active).map((d) => d.code).join(', ') || 'None'}.`,
      severity: 'info',
    });
    res.json({ ok: true, departments: clean, updatedAt: nowIso, updatedBy });
  } catch (error) {
    console.error('PUT /api/pg/config/departments error:', error);
    res.status(500).json({ error: 'Unable to save departments configuration.' });
  }
});

router.put('/config/system_rules', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    if (!isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }
    const rules = sanitizeSystemRulesPayload((req.body?.rules || req.body || {}) as Record<string, unknown>);
    const nowIso = new Date().toISOString();
    const actorUser = await withPgRetry(() => findUserByUid(actor.uid)).catch(() => null);
    const updatedBy = actorUser?.fullName || actor.email || 'Admin';
    await withPgRetry(() =>
      pgSetDoc('config', 'system_rules', {
        ...rules,
        updatedAt: nowIso,
        updatedBy,
        updatedByUid: actor.uid,
      }, false)
    );
    emitPgMutation('config', 'system_rules', 'set');
    await logAdminActivity(actor, {
      category: 'config',
      action: 'Updated System Rules & Thresholds',
      target: rules.policyReference || 'Procurement Policy',
      details: `BAC Min Quotes: ${rules.bacMinQuotes}, High-Value PO: ₱${rules.highValuePoThreshold.toLocaleString('en-PH', { minimumFractionDigits: 2 })}, Realignment Alert: ₱${rules.largeRealignmentThreshold.toLocaleString('en-PH', { minimumFractionDigits: 2 })}, Bottleneck: ${rules.bottleneckAlertDays}d, Funds Guard: ${rules.insufficientFundsMode.toUpperCase()}, Auto-Audit: ${rules.autoAuditEnabled ? 'ON' : 'OFF'}.`,
      severity: 'info',
    });
    res.json({ ok: true, rules, updatedAt: nowIso, updatedBy });
  } catch (error) {
    console.error('PUT /api/pg/config/system_rules error:', error);
    res.status(500).json({ error: 'Unable to save system rules.' });
  }
});

// Unified Read-Only Security & Activity Logs (Admin-only)
router.get('/admin/security-logs', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    if (!isActorAdmin(actor)) {
      res.status(403).json({ error: 'Forbidden: Administrator access required.' });
      return;
    }

    const [loginDocs, activityDocs, sigHistDocs, roleReqDocs] = await Promise.all([
      withPgRetry(() => pgQueryDocs('login_history', { limitCount: 150 })).catch(() => []),
      withPgRetry(() => pgQueryDocs('admin_activity_logs', { limitCount: 150 })).catch(() => []),
      withPgRetry(() => pgQueryDocs('signature_history', { limitCount: 100 })).catch(() => []),
      withPgRetry(() => pgQueryDocs('role_requests', { limitCount: 100 })).catch(() => []),
    ]);

    const events: Array<{
      id: string;
      category: 'logins' | 'users' | 'signatures' | 'config' | 'alerts';
      severity: 'info' | 'warn' | 'alert';
      action: string;
      actorName: string;
      actorEmail: string;
      actorRole: string;
      target: string;
      details: string;
      timestamp: string;
      sortMs: number;
    }> = [];

    const toSortMs = (ts: unknown) => {
      if (!ts) return 0;
      const d = new Date(String(ts));
      return Number.isFinite(d.getTime()) ? d.getTime() : 0;
    };

    for (const d of loginDocs as any[]) {
      const status = String(d.status || 'Success').trim();
      const statusLow = status.toLowerCase();
      const isFail = statusLow.includes('fail') || statusLow.includes('deny') || statusLow.includes('block') || statusLow.includes('invalid') || statusLow.includes('error');
      const ts = String(d.timestamp || d.createdAt || d.created_at || '');
      events.push({
        id: `login_${d._docId || d.eventId || d.id || Math.random()}`,
        category: isFail ? 'alerts' : 'logins',
        severity: isFail ? 'alert' : 'info',
        action: isFail ? `Failed Login (${status})` : `Sign-In (${d.method || 'Credentials'})`,
        actorName: String(d.fullName || d.full_name || d.email || 'Staff User'),
        actorEmail: String(d.email || ''),
        actorRole: String(d.role || 'Staff'),
        target: String(d.department || 'Portal'),
        details: `Method: ${String(d.method || 'Credentials')} · Status: ${status}${d.department ? ` · Office: ${d.department}` : ''}`,
        timestamp: ts,
        sortMs: toSortMs(ts),
      });
    }

    for (const d of activityDocs as any[]) {
      const rawCat = String(d.category || 'config').toLowerCase();
      const sev: 'info' | 'warn' | 'alert' = d.severity === 'alert' ? 'alert' : d.severity === 'warn' ? 'warn' : 'info';
      const cat: 'logins' | 'users' | 'signatures' | 'config' | 'alerts' =
        rawCat === 'users' ? 'users' : rawCat === 'signatures' ? 'signatures' : rawCat === 'logins' ? 'logins' : rawCat === 'alerts' ? 'alerts' : 'config';
      const ts = String(d.timestamp || d.createdAt || '');
      events.push({
        id: `act_${d._docId || d.id || Math.random()}`,
        category: cat,
        severity: sev,
        action: String(d.action || 'Admin Action'),
        actorName: String(d.actorName || d.actorEmail || 'Admin'),
        actorEmail: String(d.actorEmail || ''),
        actorRole: String(d.actorRole || 'Admin'),
        target: String(d.target || 'System'),
        details: String(d.details || ''),
        timestamp: ts,
        sortMs: toSortMs(ts),
      });
    }

    for (const d of sigHistDocs as any[]) {
      const ts = String(d.createdAt || d.updatedAt || d.registeredAt || d.archivedAt || '');
      const status = String(d.status || 'Active');
      events.push({
        id: `sig_${d._docId || d.historyId || d.id || Math.random()}`,
        category: 'signatures',
        severity: status.toLowerCase() === 'rejected' ? 'warn' : 'info',
        action: `Signature ${status}`,
        actorName: String(d.approverName || d.fullName || d.ownerEmail || 'Staff'),
        actorEmail: String(d.ownerEmail || d.email || ''),
        actorRole: String(d.role || d.roleKey || 'Staff'),
        target: String(d.department || 'Signature Registry'),
        details: String(d.reason || `Official signature status: ${status}`),
        timestamp: ts,
        sortMs: toSortMs(ts),
      });
    }

    for (const d of roleReqDocs as any[]) {
      const status = String(d.status || 'pending');
      const ts = String(d.reviewedAt || d.submittedAt || d.createdAt || '');
      events.push({
        id: `role_${d._docId || d.requestId || d.id || Math.random()}`,
        category: 'users',
        severity: status.toLowerCase() === 'rejected' || status.toLowerCase() === 'disapproved' ? 'warn' : 'info',
        action: `Role Request (${status})`,
        actorName: String(d.userName || d.userEmail || 'Staff'),
        actorEmail: String(d.userEmail || ''),
        actorRole: Array.isArray(d.currentRoles) ? d.currentRoles.join(', ') : String(d.role || 'Staff'),
        target: `Requested: ${String(d.requestedRole || '—')}`,
        details: `${String(d.reason || 'Role access request.')}${d.adminNote ? ` · Admin Note: ${d.adminNote}` : ''}`,
        timestamp: ts,
        sortMs: toSortMs(ts),
      });
    }

    events.sort((a, b) => b.sortMs - a.sortMs || String(b.timestamp).localeCompare(String(a.timestamp)));
    const trimmed = events.slice(0, 300);
    const counts = {
      total: trimmed.length,
      logins: trimmed.filter((e) => e.category === 'logins').length,
      users: trimmed.filter((e) => e.category === 'users').length,
      signatures: trimmed.filter((e) => e.category === 'signatures').length,
      config: trimmed.filter((e) => e.category === 'config').length,
      alerts: trimmed.filter((e) => e.category === 'alerts' || e.severity === 'alert').length,
    };

    res.json({ ok: true, events: trimmed, counts });
  } catch (error) {
    console.error('GET /api/pg/admin/security-logs error:', error);
    res.status(500).json({ error: 'Unable to load security and activity logs.' });
  }
});

router.post('/query', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const col = String(body.col || '').trim();
    const subPath = String(body.subPath || '').trim();
    const filters = Array.isArray(body.filters) ? (body.filters as PgFilterClause[]) : [];
    const orderBy = Array.isArray(body.orderBy) ? (body.orderBy as PgOrderByClause[]) : [];
    const limitCount = Number(body.limitCount || 0) || 0;

    if (col !== 'system_meta' && col !== 'config') {
      const actor = await resolveActor(req);
      if (!actor) {
        res.status(401).json({ error: 'Unauthorized: Sign in required' });
        return;
      }
    }

    const docs = await withPgRetry(() =>
      pgQueryDocs(col, { subPath, filters, orderBy, limitCount })
    );
    res.json({ ok: true, docs });
  } catch (error) {
    console.error('POST /api/pg/query error:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

router.post('/rf-counter/next', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const year = Number(req.body?.year) || new Date().getFullYear();
    const rfControlNo = await withPgRetry(() => pgNextRfControlNo(year));
    res.json({ ok: true, rfControlNo });
  } catch (error) {
    console.error('POST /api/pg/rf-counter/next error:', error);
    res.status(500).json({ error: 'Failed to generate RF Control Number.' });
  }
});

router.post('/admin-bootstrap/claim', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const uid = String(req.body?.uid || actor.uid).trim();
    const email = String(req.body?.email || actor.email).trim().toLowerCase();
    const result = await withPgRetry(() => pgClaimAdminBootstrap(uid, email));
    emitPgMutation('system', 'admin_bootstrap', 'claim');
    res.json({ ok: true, ...result });
  } catch (error) {
    console.error('POST /api/pg/admin-bootstrap/claim error:', error);
    res.status(500).json({ error: 'Failed to claim admin bootstrap.' });
  }
});

router.post('/upload', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const filename = String(body.filename || 'attachment.bin').slice(0, 200);
    const mimeType = String(body.mimeType || 'application/octet-stream').slice(0, 120);
    const dataBase64 = String(body.dataBase64 || '');
    if (!dataBase64) {
      res.status(400).json({ error: 'Missing file payload' });
      return;
    }
    const id = await withPgRetry(() =>
      pgSaveUploadedFile({
        filename,
        mimeType,
        dataBase64,
        ownerUid: actor.uid,
      })
    );
    res.status(201).json({ ok: true, id, url: `/api/pg/files/${id}` });
  } catch (error) {
    console.error('POST /api/pg/upload error:', error);
    res.status(500).json({ error: 'File upload failed.' });
  }
});

router.get('/files/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const file = await withPgRetry(() => pgGetUploadedFile(id));
    if (!file) {
      res.status(404).send('File not found');
      return;
    }
    const rawBase64 = file.dataBase64.includes(',')
      ? file.dataBase64.split(',').pop() || ''
      : file.dataBase64;
    const buf = Buffer.from(rawBase64, 'base64');
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename.replace(/"/g, '')}"`);
    res.send(buf);
  } catch (error) {
    console.error('GET /api/pg/files error:', error);
    res.status(500).send('Failed to retrieve file');
  }
});

router.get('/auto-manager/status', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const status = await withPgRetry(() => getAutoManagerStatus());
    res.json(status);
  } catch (error) {
    console.error('GET /api/pg/auto-manager/status error:', error);
    res.status(500).json({ error: 'Failed to load Auto-Manager status.' });
  }
});

router.post('/auto-manager/run', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const result = await withPgRetry(() => runAutoWorkflowSweep('manual'));
    const status = await withPgRetry(() => getAutoManagerStatus());
    res.json({ ...result, status });
  } catch (error) {
    console.error('POST /api/pg/auto-manager/run error:', error);
    res.status(500).json({ error: 'Failed to run Auto-Manager sweep.' });
  }
});

router.post('/inventory/seed-catalog', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const roleSet = new Set(
      [actor.role, actor.secondaryRole]
        .map((r) => String(r || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const allowed =
      roleSet.has('warehouse section head') ||
      roleSet.has('warehouse head') ||
      roleSet.has('admin') ||
      roleSet.has('super admin');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: Warehouse Head or Admin role required' });
      return;
    }
    const result = await withPgRetry(() => insertMissingDefaultInventoryItems());
    if (result.addedCount > 0) {
      emitPgMutation('inventory', 'catalog_seed', 'set');
    }
    res.json({ ok: true, addedCount: result.addedCount });
  } catch (error) {
    console.error('POST /api/pg/inventory/seed-catalog error:', error);
    res.status(500).json({ error: 'Failed to load default inventory catalog.' });
  }
});

router.post('/inventory/receive-po', pgJsonParser, async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const roleSet = new Set(
      [actor.role, actor.secondaryRole]
        .map((r) => String(r || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const allowed =
      roleSet.has('warehouse section head') ||
      roleSet.has('warehouse head') ||
      roleSet.has('admin') ||
      roleSet.has('super admin');
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: Warehouse Head or Admin role required' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const poNo = String(body.poNo || '').trim();
    const result = await withPgRetry(() =>
      receivePoItemsIntoInventory({
        items: rawItems.map((it: Record<string, unknown>) => ({
          description: String(it?.description || it?.desc || '').trim(),
          unit: String(it?.unit || '').trim(),
          qty: Number(it?.qty ?? it?.arrivedQty ?? it?.receivedQty ?? 0),
        })),
        poNo,
        actorUid: actor.uid,
      })
    );
    if (result.totalUnitsAdded > 0) {
      emitPgMutation('inventory', `po_receive_${poNo || 'batch'}`, 'set');
    }
    res.json({ ok: true, ...result });
  } catch (error) {
    console.error('POST /api/pg/inventory/receive-po error:', error);
    res.status(500).json({ error: 'Failed to add received PO items to inventory.' });
  }
});

router.post('/admin/seed-sample-flow', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const roleSet = new Set(
      [actor.role, actor.secondaryRole]
        .map((r) => String(r || '').trim().toLowerCase())
        .filter(Boolean)
    );
    if (!roleSet.has('admin') && !roleSet.has('super admin')) {
      res.status(403).json({ error: 'Forbidden: Admin role required' });
      return;
    }
    const dbUser = await findUserByUid(actor.uid);
    const result = await withPgRetry(() =>
      seedSampleWorkflowForAdmin({
        uid: actor.uid,
        email: actor.email,
        fullName: dbUser?.fullName || actor.email.split('@')[0] || 'System Administrator',
        department: dbUser?.department || 'FSD (FINANCE SERVICES DEPARTMENT)',
      })
    );
    emitPgMutation('requisitions', 'sample_seed', 'set');
    emitPgMutation('bac_abstracts', 'sample_seed', 'set');
    emitPgMutation('purchase_orders', 'sample_seed', 'set');
    emitPgMutation('inventory', 'sample_seed', 'set');
    res.json(result);
  } catch (error) {
    console.error('POST /api/pg/admin/seed-sample-flow error:', error);
    res.status(500).json({ error: 'Failed to save sample workflow data to database.' });
  }
});

router.post('/admin/clear-sample-flow', async (req: Request, res: Response) => {
  try {
    const actor = await resolveActor(req);
    if (!actor) {
      res.status(401).json({ error: 'Unauthorized: Sign in required' });
      return;
    }
    const roleSet = new Set(
      [actor.role, actor.secondaryRole]
        .map((r) => String(r || '').trim().toLowerCase())
        .filter(Boolean)
    );
    if (!roleSet.has('admin') && !roleSet.has('super admin')) {
      res.status(403).json({ error: 'Forbidden: Admin role required' });
      return;
    }
    const result = await withPgRetry(() => clearSampleWorkflowData());
    emitPgMutation('requisitions', 'sample_clear', 'delete');
    emitPgMutation('bac_abstracts', 'sample_clear', 'delete');
    emitPgMutation('purchase_orders', 'sample_clear', 'delete');
    res.json(result);
  } catch (error) {
    console.error('POST /api/pg/admin/clear-sample-flow error:', error);
    res.status(500).json({ error: 'Failed to clear sample workflow data.' });
  }
});

export default router;
