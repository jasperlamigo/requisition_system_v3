/**
 * LEYECO III Requisition System — PostgreSQL Cloud Client
 * ---------------------------------------------------------------------------
 * Drop-in ESM replacement for Firestore & Firebase Storage SDK calls.
 * Authenticates requests using Firebase Auth ID tokens (Bearer header)
 * and persists all data to Cloud SQL PostgreSQL via /api/pg/*.
 */

import { getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';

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
// Real-time Event Listener Hub (SSE /api/db/events + local mutation bus)
// ---------------------------------------------------------------------------
const snapshotListeners = new Set();
let sharedEventSource = null;
let sseReconnectTimer = null;

function notifyMatchingListeners(changedCol = '') {
  for (const listener of Array.from(snapshotListeners)) {
    if (!changedCol || !listener.col || listener.col === changedCol) {
      listener.trigger();
    }
  }
}

function ensureSharedSse() {
  if (typeof EventSource === 'undefined' || sharedEventSource) return;
  try {
    sharedEventSource = new EventSource('/api/db/events');
    const handleEvt = (ev) => {
      let col = '';
      try {
        const parsed = JSON.parse(ev.data || '{}');
        col = String(parsed.col || '');
      } catch {
        col = '';
      }
      notifyMatchingListeners(col);
    };
    sharedEventSource.addEventListener('pg_changed', handleEvt);
    sharedEventSource.addEventListener('workflow_changed', () => notifyMatchingListeners(''));
    sharedEventSource.addEventListener('users_changed', () => notifyMatchingListeners('users'));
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
  notifyMatchingListeners(col);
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

export async function getDoc(docRef) {
  const q = docRef.subPath ? `?subPath=${encodeURIComponent(docRef.subPath)}` : '';
  const res = await pgFetch(`/api/pg/doc/${encodeURIComponent(docRef.col)}/${encodeURIComponent(docRef.id)}${q}`, {
    method: 'GET',
  });
  return makeDocSnapshot(docRef, res.exists, res.data);
}

export async function getDocFromServer(docRef) {
  return getDoc(docRef);
}

export async function getDocs(target) {
  const qObj = target.__type === 'query' ? target : query(target);
  const res = await pgFetch('/api/pg/query', {
    method: 'POST',
    body: JSON.stringify({
      col: qObj.colRef.col,
      subPath: qObj.colRef.subPath || '',
      filters: qObj.filters || [],
      orderBy: qObj.orderBy || [],
      limitCount: qObj.limitCount || 0,
    }),
  });
  return makeQuerySnapshot(qObj.colRef, res.docs || []);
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
      const snap = target.__type === 'doc' ? await getDoc(target) : await getDocs(target);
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
        setTimeout(runFetch, 120);
      }
    }
  };

  let debounceTimer = null;
  const entry = {
    col: targetCol,
    trigger: () => {
      if (!active) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runFetch, 150);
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
