import express, { type Request, type Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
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
import { findUserByUid, getOrCreateUser } from '../db/users.ts';
import {
  getAutoManagerStatus,
  runAutoWorkflowSweep,
  scheduleAutoWorkflowSweep,
} from '../lib/auto-workflow-manager.ts';

const router = express.Router();
const pgJsonParser = express.json({ limit: '10mb' });

const PUBLIC_READ_DOCS = new Set([
  'system_meta/admin_status',
  'system/admin_bootstrap',
  'config/signatories',
]);

function isTransientPgError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = String(e?.code || '').toUpperCase();
  const msg = String(e?.message || '').toLowerCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08001' ||
    code === '08006'
  ) {
    return true;
  }
  return (
    msg.includes('connection terminated') ||
    msg.includes('timeout expired') ||
    msg.includes('socket hang up') ||
    msg.includes('the database system is starting up')
  );
}

async function withPgRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientPgError(err) || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
  throw lastErr;
}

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
          let existing = await findUserByUid(decoded.uid);
          if (!existing && email) {
            existing = await getOrCreateUser(decoded.uid, email, {
              fullName: String(decoded.name || email.split('@')[0] || ''),
              avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
              status: 'pending',
              role: '',
            });
          }
          return {
            uid: decoded.uid,
            email: email || String(existing?.email || ''),
            role: String(existing?.role || ''),
            secondaryRole: String(existing?.secondaryRole || ''),
            status: String(existing?.status || 'pending'),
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
    const sessUser = await pgGetSessionUser(sid);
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

function emitPgMutation(col: string, docId: string, action: string) {
  broadcastWorkflowEvent('pg_changed', { col, docId, action });
  if (col === 'users' || col === 'admins' || col === 'role_requests' || col === 'login_history') {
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

    const saved = await pgSetDoc(col, id, data as Record<string, unknown>, merge, subPath);
    emitPgMutation(col, id, 'set');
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

    const saved = await pgSetDoc(col, id, data as Record<string, unknown>, true, subPath);
    emitPgMutation(col, id, 'update');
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

    const saved = await pgAddDoc(col, data as Record<string, unknown>, subPath);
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

    await pgDeleteDoc(col, id, subPath);
    emitPgMutation(col, id, 'delete');
    res.json({ ok: true, id });
  } catch (error) {
    console.error('DELETE /api/pg/doc error:', error);
    res.status(500).json({ error: 'Database delete failed. Please try again later.' });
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
    const rfControlNo = await pgNextRfControlNo(year);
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
    const result = await pgClaimAdminBootstrap(uid, email);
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
    const id = await pgSaveUploadedFile({
      filename,
      mimeType,
      dataBase64,
      ownerUid: actor.uid,
    });
    res.status(201).json({ ok: true, id, url: `/api/pg/files/${id}` });
  } catch (error) {
    console.error('POST /api/pg/upload error:', error);
    res.status(500).json({ error: 'File upload failed.' });
  }
});

router.get('/files/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const file = await pgGetUploadedFile(id);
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

export default router;
