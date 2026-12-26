/**
 * LEYECO III Requisition System — PostgreSQL Cloud Client
 * ---------------------------------------------------------------------------
 * Drop-in ESM replacement for Firestore & Firebase Storage SDK calls.
 * Authenticates requests using Firebase Auth ID tokens (Bearer header)
 * and persists all data to Cloud SQL PostgreSQL via /api/pg/*.
 */

import { getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';

function randomId(len = 20) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  const arr = new Uint8Array(len);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < len; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < len; i += 1) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

async function getBearerHeaders(extra = {}, forceRefresh = false) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, extra);
  try {
    const apps = getApps();
    if (apps.length > 0) {
      const auth = getAuth(apps[0]);
      if (auth.currentUser) {
        const token = await auth.currentUser.getIdToken(Boolean(forceRefresh));
        if (token) headers['Authorization'] = `Bearer ${token}`;
      }
    }
  } catch {
    // Session cookie fallback still applies on same-origin requests
  }
  return headers;
}

const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);

function isIdempotentPgRequest(url, method) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') return true;
  if (m === 'POST' && String(url || '').startsWith('/api/pg/query')) return true;
  return false;
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pgFetch(url, init = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const canRetry = isIdempotentPgRequest(url, method);
  const maxAttempts = canRetry ? 4 : 2;
  let forceTokenRefresh = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const headers = await getBearerHeaders(init.headers || {}, forceTokenRefresh);
    forceTokenRefresh = false;

    let resp;
    try {
      resp = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...init,
        headers,
      });
    } catch (netErr) {
      if (canRetry && attempt < maxAttempts) {
        await waitMs(500 * attempt);
        continue;
      }
      const err = new Error(netErr?.message || 'Network error while connecting to PostgreSQL');
      err.code = 'unavailable';
      err.status = 0;
      throw err;
    }

    // If an idle browser tab sent an expired Firebase ID token, refresh once and retry
    if (resp.status === 401 && attempt === 1) {
      try {
        const apps = getApps();
        const auth = apps.length > 0 ? getAuth(apps[0]) : null;
        if (auth?.currentUser) {
          forceTokenRefresh = true;
          continue;
        }
      } catch {
        // fall through to normal 401 handling
      }
    }

    if (RETRYABLE_HTTP_STATUSES.has(resp.status) && attempt < maxAttempts) {
      // Cloud Run / Cloud SQL cold start or transient gateway wake-up
      await waitMs(600 * attempt);
      continue;
    }

    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }

    if (!resp.ok) {
      const err = new Error(data?.error || `PostgreSQL request failed (${resp.status})`);
      err.code = resp.status === 401 || resp.status === 403 ? 'permission-denied' : 'unavailable';
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  const fallbackErr = new Error('PostgreSQL request failed after retries');
  fallbackErr.code = 'unavailable';
  fallbackErr.status = 502;
  throw fallbackErr;
}

// ---------------------------------------------------------------------------
// Query / Doc Deduplication Cache & Real-time Event Listener Hub
// ---------------------------------------------------------------------------
const snapshotListeners = new Set();
let sharedEventSource = null;
let sseReconnectTimer = null;
let visibilityBound = false;

const inFlightQueries = new Map();
const recentQueryCache = new Map(); // key -> { col, ts, rawJson, docs }
const inFlightDocs = new Map();
const recentDocCache = new Map(); // key -> { col, ts, rawJson, exists, data }
const lastCollectionNotifiedAt = new Map(); // col -> ts (dedupes pg_changed + workflow_changed)
const QUERY_CACHE_TTL_MS = 850;

function invalidateCollectionCache(col = '') {
  if (!col) {
    recentQueryCache.clear();
    recentDocCache.clear();
    return;
  }
  for (const [k, entry] of recentQueryCache.entries()) {
    if (entry.col === col) recentQueryCache.delete(k);
  }
  for (const [k, entry] of recentDocCache.entries()) {
    if (entry.col === col) recentDocCache.delete(k);
  }
}

function notifyMatchingListeners(changedCol = '', { fromLocal = false } = {}) {
  const colKey = String(changedCol || '').trim();
  const now = Date.now();
  // Coalesce duplicate SSE events (e.g. pg_changed + workflow_changed emitted 2ms apart for the same col)
  if (!fromLocal && colKey) {
    const prevAt = lastCollectionNotifiedAt.get(colKey) || 0;
    if (now - prevAt < 420) {
      return;
    }
  }
  if (colKey) {
    lastCollectionNotifiedAt.set(colKey, now);
  }
  invalidateCollectionCache(colKey);

  const isHidden = typeof document !== 'undefined' && document.hidden === true;
  for (const listener of Array.from(snapshotListeners)) {
    if (!colKey || !listener.col || listener.col === colKey) {
      if (isHidden && !fromLocal) {
        listener.dirtyWhileHidden = true;
      } else {
        listener.dirtyWhileHidden = false;
        listener.trigger();
      }
    }
  }
}

function ensureVisibilityResume() {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    for (const listener of Array.from(snapshotListeners)) {
      if (listener.dirtyWhileHidden) {
        listener.dirtyWhileHidden = false;
        listener.trigger();
      }
    }
  });
}

function ensureSharedSse() {
  ensureVisibilityResume();
  if (typeof EventSource === 'undefined' || sharedEventSource) return;
  try {
    sharedEventSource = new EventSource('/api/db/events');
    const handleColEvt = (ev) => {
      let col = '';
      let reason = '';
      try {
        const parsed = JSON.parse(ev.data || '{}');
        col = String(parsed.col || '').trim();
        reason = String(parsed.reason || '').trim();
      } catch {
        col = '';
      }
      if (!col && reason === 'user_login') {
        // User login does not mutate active procurement tables on other sessions
        return;
      }
      if (!col && reason) {
        if (reason.includes('requisition')) col = 'requisitions';
        else if (reason.includes('sig_request')) col = 'signature_change_requests';
        else if (reason.includes('sig_history')) col = 'signature_history';
      }
      notifyMatchingListeners(col);
    };
    sharedEventSource.addEventListener('pg_changed', handleColEvt);
    sharedEventSource.addEventListener('workflow_changed', handleColEvt);
    sharedEventSource.addEventListener('users_changed', (ev) => {
      let col = 'users';
      try {
        const parsed = JSON.parse(ev.data || '{}');
        if (parsed.col) col = String(parsed.col).trim();
      } catch {
        col = 'users';
      }
      notifyMatchingListeners(col);
    });
    sharedEventSource.onerror = () => {
      try {
        sharedEventSource?.close();
      } catch {
        // ignore
      }
      sharedEventSource = null;
      if (snapshotListeners.size > 0 && !sseReconnectTimer) {
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          if (snapshotListeners.size > 0) ensureSharedSse();
        }, 4000);
      }
    };
  } catch {
    // ignore SSE unavailability
  }
}

function emitLocalMutation(col) {
  notifyMatchingListeners(col, { fromLocal: true });
  try {
    window.dispatchEvent(new CustomEvent('leyeco:pg-mutated', { detail: { col } }));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Firestore-Compatible Reference & Query Builders
// ---------------------------------------------------------------------------
export function getFirestore(app, _databaseId) {
  return { __type: 'pg-db', app };
}

export function initializeFirestore(app, _settings, _databaseId) {
  return { __type: 'pg-db', app };
}

export async function enableNetwork(_db) {
  return true;
}

export function serverTimestamp() {
  return { __serverTimestamp: true };
}

export function arrayUnion(...elements) {
  return { __arrayUnion: true, elements };
}

export function collection(_db, ...segments) {
  const parts = segments.map((s) => String(s || '').replace(/^\/+|\/+$/g, '')).filter(Boolean);
  if (parts.length === 1) {
    return { __type: 'collection', col: parts[0], subPath: '', path: parts[0] };
  }
  const col = parts[0];
  const subPath = parts.slice(1).join('/');
  return { __type: 'collection', col, subPath, path: parts.join('/') };
}

export function doc(dbOrCol, ...segments) {
  if (dbOrCol && dbOrCol.__type === 'collection' && segments.length === 0) {
    const id = randomId(20);
    return {
      __type: 'doc',
      col: dbOrCol.col,
      id,
      subPath: dbOrCol.subPath ? `${dbOrCol.subPath}/${id}` : '',
      path: `${dbOrCol.path}/${id}`,
    };
  }
  const parts = segments.map((s) => String(s || '').replace(/^\/+|\/+$/g, '')).filter(Boolean);
  if (dbOrCol && dbOrCol.__type === 'collection') {
    const id = parts[parts.length - 1] || randomId(20);
    const prefix = dbOrCol.subPath ? `${dbOrCol.subPath}/` : '';
    return {
      __type: 'doc',
      col: dbOrCol.col,
      id,
      subPath: prefix ? `${prefix}${parts.join('/')}` : '',
      path: `${dbOrCol.path}/${parts.join('/')}`,
    };
  }
  if (parts.length === 2) {
    return { __type: 'doc', col: parts[0], id: parts[1], subPath: '', path: `${parts[0]}/${parts[1]}` };
  }
  if (parts.length >= 4) {
    // e.g. ('rfq_messages', threadId, 'messages', msgId)
    return {
      __type: 'doc',
      col: parts[0],
      id: parts[1],
      subPath: parts.slice(2).join('/'),
      path: parts.join('/'),
    };
  }
  const col = parts[0] || 'system_kv';
  const id = parts[1] || randomId(20);
  return { __type: 'doc', col, id, subPath: '', path: `${col}/${id}` };
}

export function where(field, op, value) {
  return { __type: 'where', field, op, value };
}

export function orderBy(field, dir = 'asc') {
  return { __type: 'orderBy', field, dir };
}

export function limit(count) {
  return { __type: 'limit', count: Number(count) || 0 };
}

export function query(target, ...constraints) {
  const base = target.__type === 'query' ? target : { __type: 'query', colRef: target, filters: [], orderBy: [], limitCount: 0 };
  const filters = [...base.filters];
  const ob = [...base.orderBy];
  let limitCount = base.limitCount;
  for (const c of constraints) {
    if (!c) continue;
    if (c.__type === 'where') filters.push({ field: c.field, op: c.op, value: c.value });
    else if (c.__type === 'orderBy') ob.push({ field: c.field, dir: c.dir });
    else if (c.__type === 'limit') limitCount = c.count;
  }
  return { __type: 'query', colRef: base.colRef, filters, orderBy: ob, limitCount };
}

function hydrateTimestampStrings(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(hydrateTimestampStrings);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
      const ms = Date.parse(v);
      if (!Number.isNaN(ms) && (k.endsWith('At') || k === 'createdAt' || k === 'updatedAt' || k === 'timestamp')) {
        // Keep string compatible with Date/String calls while adding Firestore-like helpers
        out[k] = v;
        continue;
      }
    }
    out[k] = v;
  }
  return out;
}

function makeDocSnapshot(docRef, exists, rawData) {
  const cleanData = rawData && typeof rawData === 'object' ? hydrateTimestampStrings(rawData) : undefined;
  const docId = String(cleanData?._docId || docRef?.id || '');
  if (cleanData && '_docId' in cleanData) delete cleanData._docId;
  return {
    id: docId,
    ref: docRef,
    exists: () => Boolean(exists && cleanData),
    data: () => (exists && cleanData ? Object.assign({}, cleanData) : undefined),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

function makeQuerySnapshot(colRef, docsList) {
  const docs = (Array.isArray(docsList) ? docsList : []).map((d) => {
    const id = String(d?._docId || d?.id || d?.reqId || d?.notifId || d?.draftId || d?.trackId || d?.uid || '');
    const refObj = doc(colRef, id);
    return makeDocSnapshot(refObj, true, d);
  });
  return {
    docs,
    empty: docs.length === 0,
    size: docs.length,
    forEach: (cb) => docs.forEach((d) => cb(d)),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

function resolveArrayUnions(payload, existingData) {
  if (!payload || typeof payload !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v && typeof v === 'object' && v.__arrayUnion) {
      const prev = Array.isArray(existingData?.[k]) ? existingData[k] : [];
      const next = [...prev];
      for (const el of v.elements || []) {
        const key = typeof el === 'object' ? JSON.stringify(el) : el;
        if (!next.some((x) => (typeof x === 'object' ? JSON.stringify(x) : x) === key)) {
          next.push(el);
        }
      }
      out[k] = next;
    } else if (v && typeof v === 'object' && v.__serverTimestamp) {
      out[k] = new Date().toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

function buildDocCacheKey(docRef) {
  return `${docRef.col}|${docRef.id}|${docRef.subPath || ''}`;
}

function buildQueryCacheKey(qObj) {
  return JSON.stringify({
    col: qObj.colRef.col,
    subPath: qObj.colRef.subPath || '',
    filters: qObj.filters || [],
    orderBy: qObj.orderBy || [],
    limitCount: qObj.limitCount || 0,
  });
}

async function fetchDocRawDeduped(docRef, { bypassCache = false } = {}) {
  const key = buildDocCacheKey(docRef);
  if (!bypassCache) {
    const cached = recentDocCache.get(key);
    if (cached && Date.now() - cached.ts < QUERY_CACHE_TTL_MS) {
      return cached;
    }
  }
  if (inFlightDocs.has(key)) {
    return inFlightDocs.get(key);
  }
  const q = docRef.subPath ? `?subPath=${encodeURIComponent(docRef.subPath)}` : '';
  const promise = pgFetch(`/api/pg/doc/${encodeURIComponent(docRef.col)}/${encodeURIComponent(docRef.id)}${q}`, {
    method: 'GET',
  })
    .then((res) => {
      const exists = Boolean(res?.exists);
      const data = res?.data;
      let rawJson = '';
      try {
        rawJson = JSON.stringify({ exists, data });
      } catch {
        rawJson = String(Date.now());
      }
      const entry = { col: docRef.col, ts: Date.now(), exists, data, rawJson };
      recentDocCache.set(key, entry);
      if (recentDocCache.size > 160) recentDocCache.clear();
      return entry;
    })
    .finally(() => {
      inFlightDocs.delete(key);
    });
  inFlightDocs.set(key, promise);
  return promise;
}

async function fetchQueryRawDeduped(qObj, { bypassCache = false } = {}) {
  const key = buildQueryCacheKey(qObj);
  if (!bypassCache) {
    const cached = recentQueryCache.get(key);
    if (cached && Date.now() - cached.ts < QUERY_CACHE_TTL_MS) {
      return cached;
    }
  }
  if (inFlightQueries.has(key)) {
    return inFlightQueries.get(key);
  }
  const promise = pgFetch('/api/pg/query', {
    method: 'POST',
    body: key,
  })
    .then((res) => {
      const docs = Array.isArray(res?.docs) ? res.docs : [];
      let rawJson = '';
      try {
        rawJson = JSON.stringify(docs);
      } catch {
        rawJson = String(Date.now());
      }
      const entry = { col: qObj.colRef.col, ts: Date.now(), docs, rawJson };
      recentQueryCache.set(key, entry);
      if (recentQueryCache.size > 120) recentQueryCache.clear();
      return entry;
    })
    .finally(() => {
      inFlightQueries.delete(key);
    });
  inFlightQueries.set(key, promise);
  return promise;
}

export async function getDoc(docRef) {
  const entry = await fetchDocRawDeduped(docRef);
  return makeDocSnapshot(docRef, entry.exists, entry.data);
}

export async function getDocFromServer(docRef) {
  const entry = await fetchDocRawDeduped(docRef, { bypassCache: true });
  return makeDocSnapshot(docRef, entry.exists, entry.data);
}

export async function getDocs(target) {
  const qObj = target.__type === 'query' ? target : query(target);
  const entry = await fetchQueryRawDeduped(qObj);
  return makeQuerySnapshot(qObj.colRef, entry.docs);
}

export async function setDoc(docRef, data, opts = {}) {
  const hasUnion = Object.values(data || {}).some((v) => v && typeof v === 'object' && v.__arrayUnion);
  let existingData = null;
  if (hasUnion) {
    const snap = await getDoc(docRef).catch(() => null);
    existingData = snap?.exists() ? snap.data() : {};
  }
  const cleanPayload = resolveArrayUnions(data, existingData);
  await pgFetch(`/api/pg/doc/${encodeURIComponent(docRef.col)}/${encodeURIComponent(docRef.id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      data: cleanPayload,
      merge: Boolean(opts?.merge),
      subPath: docRef.subPath || '',
    }),
  });
  emitLocalMutation(docRef.col);
}

export async function updateDoc(docRef, data) {
  const hasUnion = Object.values(data || {}).some((v) => v && typeof v === 'object' && v.__arrayUnion);
  let existingData = null;
  if (hasUnion) {
    const snap = await getDoc(docRef).catch(() => null);
    existingData = snap?.exists() ? snap.data() : {};
  }
  const cleanPayload = resolveArrayUnions(data, existingData);
  await pgFetch(`/api/pg/doc/${encodeURIComponent(docRef.col)}/${encodeURIComponent(docRef.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      data: cleanPayload,
      subPath: docRef.subPath || '',
    }),
  });
  emitLocalMutation(docRef.col);
}

export async function addDoc(colRef, data) {
  const cleanPayload = resolveArrayUnions(data, {});
  const res = await pgFetch(`/api/pg/doc/${encodeURIComponent(colRef.col)}`, {
    method: 'POST',
    body: JSON.stringify({
      data: cleanPayload,
      subPath: colRef.subPath || '',
    }),
  });
  emitLocalMutation(colRef.col);
  return doc(colRef, res.id);
}

export async function deleteDoc(docRef) {
  const q = docRef.subPath ? `?subPath=${encodeURIComponent(docRef.subPath)}` : '';
  await pgFetch(`/api/pg/doc/${encodeURIComponent(docRef.col)}/${encodeURIComponent(docRef.id)}${q}`, {
    method: 'DELETE',
  });
  emitLocalMutation(docRef.col);
}

export function onSnapshot(target, onNext, onError) {
  let active = true;
  let inFlight = false;
  let pendingTrigger = false;
  let lastRawFingerprint = null;
  const targetCol = target.__type === 'doc'
    ? target.col
    : target.__type === 'query'
      ? target.colRef.col
      : target.col;

  const runFetch = async () => {
    if (!active) return;
    if (inFlight) {
      pendingTrigger = true;
      return;
    }
    inFlight = true;
    try {
      let snap;
      let fingerprint = '';
      if (target.__type === 'doc') {
        const entry = await fetchDocRawDeduped(target);
        fingerprint = entry.rawJson;
        if (fingerprint === lastRawFingerprint) return;
        snap = makeDocSnapshot(target, entry.exists, entry.data);
      } else {
        const qObj = target.__type === 'query' ? target : query(target);
        const entry = await fetchQueryRawDeduped(qObj);
        fingerprint = entry.rawJson;
        if (fingerprint === lastRawFingerprint) return;
        snap = makeQuerySnapshot(qObj.colRef, entry.docs);
      }
      lastRawFingerprint = fingerprint;
      if (active && typeof onNext === 'function') {
        onNext(snap);
      }
    } catch (err) {
      if (active && typeof onError === 'function') {
        onError(err);
      }
    } finally {
      inFlight = false;
      if (active && pendingTrigger) {
        pendingTrigger = false;
        setTimeout(runFetch, 180);
      }
    }
  };

  let debounceTimer = null;
  const entry = {
    col: targetCol,
    dirtyWhileHidden: false,
    trigger: () => {
      if (!active) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runFetch, 220);
    },
  };

  snapshotListeners.add(entry);
  ensureSharedSse();
  runFetch();

  return () => {
    active = false;
    if (debounceTimer) clearTimeout(debounceTimer);
    snapshotListeners.delete(entry);
    if (snapshotListeners.size === 0 && sharedEventSource) {
      try {
        sharedEventSource.close();
      } catch {
        // ignore
      }
      sharedEventSource = null;
    }
  };
}

export async function runTransaction(_db, updateFn) {
  const ops = [];
  const tx = {
    async get(docRef) {
      return getDoc(docRef);
    },
    set(docRef, data, opts) {
      ops.push({ type: 'set', docRef, data, opts });
      return tx;
    },
    update(docRef, data) {
      ops.push({ type: 'update', docRef, data });
      return tx;
    },
    delete(docRef) {
      ops.push({ type: 'delete', docRef });
      return tx;
    },
  };

  const result = await updateFn(tx);
  for (const op of ops) {
    if (op.type === 'set') await setDoc(op.docRef, op.data, op.opts);
    else if (op.type === 'update') await updateDoc(op.docRef, op.data);
    else if (op.type === 'delete') await deleteDoc(op.docRef);
  }
  return result;
}

// ---------------------------------------------------------------------------
// PostgreSQL File Storage Replacement (replaces firebase-storage.js)
// ---------------------------------------------------------------------------
export function getStorage(app) {
  return { __type: 'pg-storage', app };
}

export function ref(_storage, pathStr) {
  return { __type: 'pg-storage-ref', path: String(pathStr || 'file') };
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export async function uploadBytes(storageRefObj, file) {
  const dataBase64 = await fileToBase64(file);
  const filename = file?.name || storageRefObj?.path?.split('/').pop() || 'attachment.bin';
  const mimeType = file?.type || 'application/octet-stream';
  const res = await pgFetch('/api/pg/upload', {
    method: 'POST',
    body: JSON.stringify({ filename, mimeType, dataBase64 }),
  });
  storageRefObj.__uploadedUrl = res.url;
  return { ref: storageRefObj, url: res.url };
}

export async function getDownloadURL(storageRefObj) {
  if (storageRefObj?.__uploadedUrl) return storageRefObj.__uploadedUrl;
  throw new Error('File URL unavailable');
}

// ---------------------------------------------------------------------------
// Unified Auth Session Resolver (Firebase Auth + Server Email/Password Cookie)
// ---------------------------------------------------------------------------
let cachedServerActor = null;
let cachedServerActorAt = 0;
let serverSessionInFlight = null;

export function clearCachedServerSession() {
  cachedServerActor = null;
  cachedServerActorAt = 0;
  serverSessionInFlight = null;
}

function buildServerSessionActor(u) {
  if (!u || typeof u !== 'object') return null;
  const email = String(u.email || '').trim().toLowerCase();
  const uid = String(u.uid || (u.id ? `local_${u.id}` : '')).trim();
  const status = String(u.status || '').trim().toLowerCase();
  if (!email || !uid || status !== 'active') return null;
  const candidateName = String(u.full_name || u.fullName || u.name || u.displayName || '').trim();
  const displayName = candidateName || email.split('@')[0] || 'Staff';
  const roles = Array.isArray(u.roles) && u.roles.length
    ? u.roles.map((r) => String(r || '').trim()).filter(Boolean)
    : [u.role, u.secondary_role].map((r) => String(r || '').trim()).filter(Boolean);
  return {
    uid,
    email,
    displayName,
    full_name: candidateName || displayName,
    fullName: candidateName || displayName,
    name: candidateName || displayName,
    emailVerified: u.email_verified !== false,
    isAnonymous: false,
    isServerSession: true,
    role: String(u.role || roles[0] || '').trim(),
    secondaryRole: String(u.secondary_role || roles[1] || '').trim(),
    roles,
    status: 'active',
    providerData: [{ providerId: 'password', displayName, email, photoURL: u.avatar_url || null }],
    getIdToken: async () => '',
    getIdTokenResult: async () => ({
      claims: { email_verified: true },
      signInProvider: 'password',
    }),
  };
}

export async function resolveEffectiveAuthUser(auth, { forceRefresh = false } = {}) {
  const fbUser = auth?.currentUser || null;
  if (fbUser && fbUser.emailVerified) {
    return fbUser;
  }
  if (!forceRefresh && cachedServerActor && Date.now() - cachedServerActorAt < 15000) {
    return cachedServerActor;
  }
  if (serverSessionInFlight && !forceRefresh) {
    return await serverSessionInFlight;
  }
  const run = (async () => {
    try {
      const resp = await fetch('/api/db/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!resp.ok) {
        cachedServerActor = null;
        cachedServerActorAt = Date.now();
        return null;
      }
      const data = await resp.json().catch(() => null);
      const actor = data?.authenticated && data?.user ? buildServerSessionActor(data.user) : null;
      cachedServerActor = actor;
      cachedServerActorAt = Date.now();
      return actor;
    } catch {
      return cachedServerActor || null;
    } finally {
      if (serverSessionInFlight === run) {
        serverSessionInFlight = null;
      }
    }
  })();
  serverSessionInFlight = run;
  return await run;
}

export function onEffectiveAuthStateChanged(auth, callback) {
  if (!auth || typeof callback !== 'function') return () => {};
  return onAuthStateChanged(auth, async (fbUser) => {
    if (fbUser) {
      callback(fbUser);
      return;
    }
    const serverActor = await resolveEffectiveAuthUser(auth);
    callback(serverActor || null);
  });
}
