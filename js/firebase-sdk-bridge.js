/**
 * Requisition System — Firebase Web Modular SDK v11.4.0 Bridge
 * ---------------------------------------------------------------------------
 * Zero-build CDN ESM bridge for Firebase Auth (Google Sign-In via Popup) and
 * Cloud Firestore Enterprise (explicitly targeting cfg.firestoreDatabaseId).
 */
import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  EmailAuthProvider,
  linkWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  getRedirectResult,
  reauthenticateWithPopup,
  deleteUser,
  signOut,
  updateProfile,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  initializeFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  enableNetwork,
  resolveEffectiveAuthUser,
  clearCachedServerSession,
} from '/js/pg-firestore-client.js';

const BOOTSTRAP_ADMIN_EMAIL = 'jaspernarido75@gmail.com';

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
];
let cachedWorkspaceAccessToken = null;
let cachedWorkspaceEmail = '';
let workspacePopupInFlight = null;

function clearGoogleWorkspaceToken() {
  cachedWorkspaceAccessToken = null;
  cachedWorkspaceEmail = '';
}

function getGoogleWorkspaceToken() {
  return {
    accessToken: cachedWorkspaceAccessToken,
    email: cachedWorkspaceEmail,
    connected: Boolean(cachedWorkspaceAccessToken),
  };
}

const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

const ROLE_TO_PROFILE_SLUG = Object.freeze({
  'Department Head': 'department_head',
  'Warehouse Section Head': 'warehouse_section_head',
  'Warehouse Head': 'warehouse_section_head',
  'Budget Officer': 'budget_officer',
  Auditor: 'auditor',
  'Internal Auditor': 'auditor',
  'General Manager': 'general_manager',
  Canvasing: 'bac_secretary',
  Canvassing: 'bac_secretary',
  'BAC Member': 'bac_member',
  'BAC Member 2': 'bac_member_2',
  'BAC Vice-Chairperson': 'bac_vice_chairperson',
  'BAC Vice -Chairperson': 'bac_vice_chairperson',
  'BAC Chairperson': 'bac_chairperson',
  'BAC Secretary': 'bac_secretary',
});

const CANONICAL_ROLE_KEY = Object.freeze({
  'Department Head': 'Department Head',
  'Warehouse Section Head': 'Warehouse Section Head',
  'Warehouse Head': 'Warehouse Section Head',
  'Budget Officer': 'Budget Officer',
  Auditor: 'Auditor',
  'Internal Auditor': 'Auditor',
  'General Manager': 'General Manager',
  Canvasing: 'BAC Secretary',
  Canvassing: 'BAC Secretary',
  'BAC Member': 'BAC Member',
  'BAC Member 2': 'BAC Member 2',
  'BAC Vice-Chairperson': 'BAC Vice-Chairperson',
  'BAC Vice -Chairperson': 'BAC Vice-Chairperson',
  'BAC Chairperson': 'BAC Chairperson',
  'BAC Secretary': 'BAC Secretary',
});

const APPROVER_ROLE_KEYS = [
  'Department Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'General Manager',
  'BAC Secretary',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Chairperson',
];

const VALID_ROLES = new Set([
  '',
  'Requestor',
  'Department Head',
  'Warehouse Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'Internal Auditor',
  'General Manager',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Vice -Chairperson',
  'BAC Chairperson',
  'BAC Secretary',
  'Supplier',
  'Admin',
]);

const VALID_SECONDARY_ROLES = new Set([
  '',
  'Requestor',
  'Department Head',
  'Warehouse Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'Internal Auditor',
  'General Manager',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Vice -Chairperson',
  'BAC Chairperson',
  'BAC Secretary',
]);

function canonicalizeRoleAliasForDedup(roleVal) {
  const r = String(roleVal || '').trim().toLowerCase();
  if (r === 'warehouse head' || r === 'warehouse section head') return 'warehouse head';
  if (r === 'auditor' || r === 'internal auditor') return 'internal auditor';
  if (r === 'bac vice -chairperson' || r === 'bac vice-chairperson') return 'bac vice-chairperson';
  if (r === 'canvasing' || r === 'canvassing' || r === 'bac_secretary' || r === 'bac secretary') return 'bac_secretary';
  if (r === 'requester' || r === 'requestor') return 'requestor';
  return r;
}

function normalizeUserRolesList({ role = '', secondaryRole = '', roles = null, allowAdmin = true } = {}) {
  const rawList = [];
  if (Array.isArray(roles)) rawList.push(...roles);
  if (role) rawList.push(role);
  if (secondaryRole) rawList.push(secondaryRole);

  const seen = new Set();
  const deduped = [];
  rawList.forEach((entry) => {
    const clean = String(entry || '').trim();
    if (!clean) return;
    if (!VALID_ROLES.has(clean)) return;
    if (!allowAdmin && clean === 'Admin') return;
    const key = canonicalizeRoleAliasForDedup(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    deduped.push(clean);
  });

  return deduped.slice(0, 12);
}

const VALID_REQUISITION_STAGES = new Set([
  'Department Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'General Manager',
  'BAC Canvassing',
  'Warehouse Receiving',
  'Warehouse Partial Delivery (Backorder)',
  'Completed & Archived',
  'Completed - Issued from Stock',
  'Returned to Requestor',
  'Cancelled',
]);

const VALID_REQUISITION_STATUS_LIST = [
  'Pending Approval',
  'Approved',
  'Returned',
  'Disapproved',
  'Cancelled',
  'Completed',
  'Pending Dept Head',
  'Pending Stock Check',
  'Completed - Issued from Stock',
  'Pending Funds Check',
  'Pending Pre-Audit',
  'Pending GM Approval',
  'For BAC Canvassing',
  'Returned / Rejected',
];

const VALID_REQUISITION_STATUSES = new Set(VALID_REQUISITION_STATUS_LIST);

const PENDING_ACTIONABLE_REQUISITION_STATUSES = new Set([
  'Pending Approval',
  'Pending Dept Head',
  'Pending Stock Check',
  'Pending Funds Check',
  'Pending Pre-Audit',
  'Pending GM Approval',
]);

const VALID_NOTIF_TYPES = new Set([
  'info',
  'signature',
  'requisition',
  'warning',
  'delivery',
  'aoc',
]);

const VALID_PO_STATUS_LIST = [
  'Canvassing Draft',
  'Canvassing Ready',
  'Ready for PO',
  'PO Issued',
  'Partially Delivered',
  'Delivered',
  'Completed',
];
const VALID_PO_STATUSES = new Set(VALID_PO_STATUS_LIST);

let app = null;
let auth = null;
let db = null;
let firebaseConfig = null;
let authReady = false;
let currentAuthUser = null;
let currentServerActor = null;
let activeUnsubscribers = [];

function getEffectiveAuthUser() {
  return auth?.currentUser || currentAuthUser || currentServerActor || null;
}

function capStr(val, maxLen, fallback = '') {
  const s = String(val ?? fallback).trim();
  if (!s) return String(fallback).slice(0, maxLen);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function safeStr(val, maxLen) {
  const s = String(val ?? '');
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function isApproverRoleName(roleVal) {
  const r = String(roleVal || '').trim();
  return [
    'Department Head',
    'Warehouse Head',
    'Warehouse Section Head',
    'Budget Officer',
    'Auditor',
    'Internal Auditor',
    'General Manager',
    'BAC Member',
    'BAC Member 2',
    'BAC Vice-Chairperson',
    'BAC Vice -Chairperson',
    'BAC Chairperson',
    'BAC Secretary',
    'Admin',
  ].includes(r);
}

function isTransientFirestoreOfflineError(err) {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('the client is offline') ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('could not reach cloud firestore')
  );
}

function decodeFirestoreRestValue(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return String(v.stringValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) {
    const raw = String(v.timestampValue);
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      return {
        seconds: Math.floor(ms / 1000),
        nanoseconds: (ms % 1000) * 1e6,
        toDate: () => new Date(ms),
        toMillis: () => ms,
        toString: () => raw,
      };
    }
    return raw;
  }
  if ('arrayValue' in v) {
    const vals = Array.isArray(v.arrayValue?.values) ? v.arrayValue.values : [];
    return vals.map(decodeFirestoreRestValue);
  }
  if ('mapValue' in v) {
    const obj = {};
    const fields = v.mapValue?.fields || {};
    for (const [k, fv] of Object.entries(fields)) {
      obj[k] = decodeFirestoreRestValue(fv);
    }
    return obj;
  }
  return undefined;
}

function buildFirestoreRestDocUrl(docPath, includeApiKey = false) {
  const projectId = String(firebaseConfig?.projectId || '').trim();
  const databaseId = String(firebaseConfig?.firestoreDatabaseId || '(default)').trim() || '(default)';
  const apiKey = String(firebaseConfig?.apiKey || '').trim();
  if (!projectId || !docPath) return '';
  const encodedPath = String(docPath)
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  if (!encodedPath) return '';
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodedPath}`;
  return includeApiKey && apiKey ? `${base}?key=${encodeURIComponent(apiKey)}` : base;
}

async function fetchDocViaFirestoreRest(docRef) {
  if (!docRef?.col || !docRef?.id) return null;
  try {
    return await getDocFromServer(docRef);
  } catch (err) {
    if (String(err?.code || "").toLowerCase() === "permission-denied") {
      throw err;
    }
    return null;
  }
}

async function probeFirestoreRestReachability() {
  try {
    const resp = await fetch("/api/health", { method: "GET", cache: "no-store" });
    return resp.ok;
  } catch (_err) {
    return false;
  }
}

async function getDocFresh(docRef) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await new Promise((res) => setTimeout(res, 400));
      if (db) {
        try {
          await enableNetwork(db);
        } catch (_netErr) {
          // ignore
        }
      }
    }
    try {
      return await getDocFromServer(docRef);
    } catch (err) {
      lastErr = err;
      if (!isTransientFirestoreOfflineError(err)) {
        throw err;
      }
    }
  }

  // Fallback to authenticated Firestore v1 REST API when WebChannel transport is unavailable
  const restSnap = await fetchDocViaFirestoreRest(docRef);
  if (restSnap) {
    return restSnap;
  }

  try {
    return await getDoc(docRef);
  } catch (_cacheErr) {
    throw lastErr || _cacheErr;
  }
}

function normalizeStage(stage) {
  const s = String(stage || '').trim();
  if (s === 'Warehouse Head') return 'Warehouse Section Head';
  if (s === 'Internal Auditor') return 'Auditor';
  if (s === 'Cancelled by Requestor') return 'Cancelled';
  return VALID_REQUISITION_STAGES.has(s) ? s : 'Department Head';
}

function normalizeStatus(status) {
  const s = String(status || '').trim();
  if (VALID_REQUISITION_STATUSES.has(s)) return s;
  const lower = s.toLowerCase();
  if (lower.includes('disapprov')) return 'Disapproved';
  if (lower.includes('return') || lower.includes('reject')) return 'Returned';
  if (lower.includes('cancel')) return 'Cancelled';
  if (lower.includes('issued from stock')) return 'Completed - Issued from Stock';
  if (lower.includes('complete')) return 'Completed';
  return 'Pending Approval';
}

function formatTs(tsVal, fallbackStr = '') {
  if (!tsVal) return fallbackStr;
  if (typeof tsVal === 'string') return tsVal;
  if (typeof tsVal.toDate === 'function') {
    const d = tsVal.toDate();
    return d.toISOString().slice(0, 19).replace('T', ' ');
  }
  return fallbackStr;
}

function displayNow() {
  return new Date().toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

let lastQuotaErrorAt = 0;
let lastQuotaEventDispatchedAt = 0;

function isQuotaExceededError(error) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error instanceof Error ? error.message : error || '').toLowerCase();
  return code === 'resource-exhausted' || msg.includes('quota exceeded') || msg.includes('resource_exhausted');
}

function isQuotaExhaustedRecently() {
  return lastQuotaErrorAt > 0 && Date.now() - lastQuotaErrorAt < 60000;
}

function handleFirestoreError(error, operationType, path, details = null) {
  const actor = getEffectiveAuthUser();
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: actor?.uid,
      email: actor?.email,
      emailVerified: actor?.emailVerified,
      isAnonymous: actor?.isAnonymous,
      tenantId: actor?.tenantId,
      providerInfo:
        actor?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  if (details && typeof details === 'object') {
    errInfo.details = details;
  }
  if (isQuotaExceededError(error)) {
    lastQuotaErrorAt = Date.now();
    if (Date.now() - lastQuotaEventDispatchedAt > 15000) {
      lastQuotaEventDispatchedAt = Date.now();
      try {
        window.dispatchEvent(
          new CustomEvent('leyeco:firestore-quota-exceeded', {
            detail: { path, operationType, message: errInfo.error },
          })
        );
      } catch (_e) {
        // ignore
      }
    }
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(`${errInfo.error} [${operationType} -> ${path}]`);
}

async function testConnection(retried = 0) {
  if (!db) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    try {
      sessionStorage.setItem('leyeco_fb_conn_ok_v1', '1');
    } catch (_ssErr) {}
  } catch (error) {
    if (isTransientFirestoreOfflineError(error)) {
      const restReachable = await probeFirestoreRestReachability();
      if (restReachable) {
        try {
          sessionStorage.setItem('leyeco_fb_conn_ok_v1', '1');
        } catch (_ssErr) {}
        // Firestore backend & configuration are valid; only the WebChannel stream had a transient error.
        return;
      }
      if (retried < 1 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          await enableNetwork(db);
        } catch (_netErr) {
          // ignore
        }
        setTimeout(() => {
          testConnection(retried + 1);
        }, 2000);
        return;
      }
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }
}

async function initFirebaseSdk() {
  const cfgCacheKey = 'leyeco_fb_cfg_v1';
  let cachedCfg = null;
  try {
    const raw = sessionStorage.getItem(cfgCacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.apiKey && parsed?.projectId) cachedCfg = parsed;
    }
  } catch (_cacheErr) {
    cachedCfg = null;
  }

  if (cachedCfg) {
    firebaseConfig = cachedCfg;
  } else {
    const configUrl = new URL('../firebase-applet-config.json', import.meta.url);
    const res = await fetch(configUrl.href, { cache: 'default' });
    if (!res.ok) {
      throw new Error('Could not load firebase-applet-config.json');
    }
    firebaseConfig = await res.json();
    if (!firebaseConfig?.apiKey || !firebaseConfig?.projectId) {
      throw new Error('Invalid firebase-applet-config.json');
    }
    try {
      sessionStorage.setItem(cfgCacheKey, JSON.stringify(firebaseConfig));
    } catch (_storeErr) {}
  }

  app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  auth = getAuth(app);
  const targetDbId = firebaseConfig.firestoreDatabaseId || undefined;
  const firestoreSettings = {
    experimentalForceLongPolling: true,
    experimentalLongPollingOptions: { timeoutSeconds: 30 },
    useFetchStreams: false,
  };
  try {
    db = targetDbId
      ? initializeFirestore(app, firestoreSettings, targetDbId)
      : initializeFirestore(app, firestoreSettings);
  } catch (_initErr) {
    db = targetDbId ? getFirestore(app, targetDbId) : getFirestore(app);
  }

  // Startup connectivity probe (once per tab session to keep role switching snappy)
  let connAlreadyVerified = false;
  try {
    connAlreadyVerified = sessionStorage.getItem('leyeco_fb_conn_ok_v1') === '1';
  } catch (_ssErr) {}
  if (!connAlreadyVerified) {
    testConnection();
  }

  return new Promise((resolve) => {
    let firstResolved = false;
    const finishInit = () => {
      if (!firstResolved) {
        firstResolved = true;
        clearTimeout(fallbackTimer);
        resolve(true);
      }
    };
    // Safety fallback so slow storage/auth restoration never stalls readyPromise indefinitely
    const fallbackTimer = setTimeout(async () => {
      if (!authReady) {
        currentAuthUser = auth?.currentUser || null;
        if (!currentAuthUser) {
          currentServerActor = await resolveEffectiveAuthUser(auth).catch(() => null);
        }
        authReady = true;
      }
      finishInit();
    }, 3500);

    onAuthStateChanged(auth, async (user) => {
      currentAuthUser = user || null;
      if (user) {
        currentServerActor = null;
      } else {
        clearGoogleWorkspaceToken();
        currentServerActor = await resolveEffectiveAuthUser(auth, { forceRefresh: true }).catch(() => null);
      }
      authReady = true;
      const effectiveUser = currentAuthUser || currentServerActor || null;
      if (!effectiveUser) {
        clearGoogleWorkspaceToken();
        stopLiveSync();
      }
      window.dispatchEvent(
        new CustomEvent('leyeco:firebase-auth-changed', {
          detail: { ready: true, user: effectiveUser },
        })
      );
      finishInit();
    });
  });
}

let activeInitPromise = null;
async function ensureFirebaseSdkReady() {
  if (auth && db && authReady) return true;
  if (readyPromise) {
    const ok = await readyPromise;
    if (ok && auth && db) return true;
  }
  if (!activeInitPromise) {
    activeInitPromise = initFirebaseSdk()
      .catch((err) => {
        console.error('Firebase SDK retry initialization error:', err);
        authReady = true;
        return false;
      })
      .finally(() => {
        activeInitPromise = null;
      });
  }
  const retryOk = await activeInitPromise;
  return Boolean(retryOk && auth && db);
}

function isSignedInVerified() {
  const fbUser = auth?.currentUser || currentAuthUser;
  if (fbUser && fbUser.emailVerified) return true;
  return Boolean(
    currentServerActor &&
    currentServerActor.uid &&
    currentServerActor.email &&
    currentServerActor.status === 'active'
  );
}

function getRoleRedirect(role) {
  if (window.LeyecoData?.roleRedirect) {
    return window.LeyecoData.roleRedirect(role);
  }
  const norm = String(role || '').trim().toLowerCase();
  if (norm === 'admin' || norm === 'super_admin') return '../admin/dashboard.html';
  if (norm === 'department head' || norm === 'depthead' || norm === 'approver') return '../approvals/dept_head.html';
  if (norm === 'warehouse head' || norm === 'warehouse section head' || norm === 'warehousecheck') return '../approvals/warehouse_check.html';
  if (norm === 'budget officer' || norm === 'budget') return '../approvals/budget_officer.html';
  if (norm === 'internal auditor' || norm === 'auditor') return '../approvals/auditor.html';
  if (norm === 'general manager' || norm === 'gm') return '../approvals/general_manager.html';
  if (
    norm === 'bac' ||
    norm === 'bac member' ||
    norm === 'bac member 2' ||
    norm === 'bac vice-chairperson' ||
    norm === 'bac vice -chairperson' ||
    norm === 'bac chairperson'
  ) {
    return '../bac/abstract.html';
  }
  if (norm === 'supplier') {
    return '../supplier/dashboard.html';
  }
  if (
    norm === 'bac secretary' ||
    norm === 'bac_secretary'
  ) {
    return '../bac/canvassing.html';
  }
  return '../requestor/dashboard.html';
}

function mapUserDocToAppUser(data) {
  const rawRole = String(data.role || '').trim();
  const rawSecRole = String(data.secondaryRole || '').trim();
  const normalizedRoles = normalizeUserRolesList({
    role: rawRole,
    secondaryRole: rawSecRole,
    roles: Array.isArray(data.roles) ? data.roles : null,
    allowAdmin: true,
  });
  const primary = normalizedRoles[0] || rawRole;
  const secondary = normalizedRoles[1] || '';
  const resolvedFullName = String(data.fullName || data.full_name || data.name || '').trim();
  return {
    id: Number(data.numericId) || Date.now(),
    uid: data.uid,
    full_name: resolvedFullName,
    fullName: resolvedFullName,
    email: String(data.email || '').trim().toLowerCase(),
    department: String(data.department || '').trim(),
    gender: String(data.gender || '').trim().toLowerCase() === 'female' ? 'female' : 'male',
    role: primary,
    secondary_role: secondary,
    roles: normalizedRoles,
    status: String(data.status || 'pending').trim().toLowerCase(),
    avatarDataUrl: data.avatarUrl || null,
    avatar_url: data.avatarUrl || null,
    created_at: formatTs(data.createdAt, ''),
    updated_at: formatTs(data.updatedAt, formatTs(data.createdAt, '')),
    authSource: 'firebase',
  };
}

function mapRoleRequestDocToApp(data) {
  return {
    id: Number(data.numericId) || 0,
    requestId: String(data.requestId || ''),
    ownerUid: String(data.ownerUid || ''),
    userName: String(data.userName || '').trim(),
    userEmail: String(data.userEmail || '').trim().toLowerCase(),
    department: String(data.department || '').trim(),
    currentRoles: Array.isArray(data.currentRoles) ? data.currentRoles : [],
    requestedRole: String(data.requestedRole || '').trim(),
    reason: String(data.reason || '').trim(),
    status: String(data.status || 'pending').trim().toLowerCase(),
    adminNote: String(data.adminNote || '').trim(),
    submittedAt: String(data.submittedAt || formatTs(data.createdAt, '')),
    reviewedAt: String(data.reviewedAt || ''),
  };
}

function mapRequisitionDocToApp(data) {
  const rawStatus = String(data.status || '').trim();
  const rawStage = String(data.currentStage || data.current_stage || '').trim();
  const rawSigs = data.signatories && typeof data.signatories === 'object' ? data.signatories : {};
  const stLower = rawStatus.toLowerCase();
  const stageLower = rawStage.toLowerCase();
  const hasDisapprovedSlot = Object.values(rawSigs).some(
    (slot) => slot && String(slot.status || '').trim().toLowerCase() === 'disapproved'
  );
  const isReturnedState =
    stLower.includes('returned') ||
    stLower.includes('disapproved') ||
    stLower.includes('rejected') ||
    stageLower.includes('returned') ||
    stageLower.includes('disapproved') ||
    stageLower.includes('rejected') ||
    hasDisapprovedSlot;
  const isCancelledState =
    stLower === 'cancelled' || stLower === 'canceled' || stageLower === 'cancelled' || stageLower === 'canceled';
  const resolvedStatus = isCancelledState
    ? 'Cancelled'
    : isReturnedState &&
        !stLower.includes('returned') &&
        !stLower.includes('disapproved') &&
        !stLower.includes('rejected')
      ? 'Returned'
      : rawStatus;
  const resolvedStage =
    isReturnedState && !stageLower.includes('returned') && !stageLower.includes('cancelled')
      ? 'Returned to Requestor'
      : rawStage;
  const resolvedFund = safeStr(data.fundSource || data.sourceOfFund || data.source_of_fund || '', 120);
  const mapped = {
    id: Number(data.numericId),
    reqId: data.reqId,
    rf_control_no: data.rfControlNo,
    date: data.date,
    department: data.department,
    source_of_fund: resolvedFund,
    fundSource: resolvedFund,
    requestor: data.requestor,
    ownerUid: data.ownerUid,
    purpose: data.purpose,
    current_stage: resolvedStage,
    status: resolvedStatus,
    submitted_by_role: data.submittedByRole || null,
    items: Array.isArray(data.items) ? data.items : [],
    signatories: rawSigs,
    approval_history: Array.isArray(data.approvalHistory) ? data.approvalHistory : [],
  };
  if (typeof data.ris_no === 'string' && data.ris_no) mapped.ris_no = data.ris_no;
  if (typeof data.risNo === 'string' && data.risNo) mapped.risNo = data.risNo;
  if (typeof data.stock_result === 'string' && data.stock_result) mapped.stock_result = data.stock_result;
  if (typeof data.issued_from_stock === 'boolean') mapped.issued_from_stock = data.issued_from_stock;
  if (typeof data.stock_branch === 'string' && data.stock_branch) mapped.stock_branch = data.stock_branch;
  if (typeof data.partial_ris === 'boolean') mapped.partial_ris = data.partial_ris;
  return mapped;
}

function mapChangeRequestDocToApp(data) {
  return {
    id: Number(data.numericId),
    requestId: data.requestId,
    ownerUid: data.ownerUid,
    roleKey: data.roleKey,
    approverName: data.approverName,
    role: data.role,
    department: data.department,
    currentSignature: data.currentSignature || null,
    proposedName: data.proposedName || '',
    proposedSignature: data.proposedSignature,
    reason: data.reason,
    status: data.status,
    submittedAt: data.submittedAt,
    reviewedAt: data.reviewedAt || null,
  };
}

function mapSigHistoryDocToApp(data) {
  return {
    id: Number(data.numericId),
    historyId: data.historyId,
    ownerUid: data.ownerUid,
    roleKey: data.roleKey,
    approverName: data.approverName,
    role: data.role,
    department: data.department,
    signatureDataUrl: data.signatureDataUrl,
    status: data.status,
    reason: data.reason,
    timestamp: data.timestamp,
  };
}

function mapNotificationDocToApp(data) {
  return {
    id: Number(data.numericId),
    notifId: data.notifId,
    targetRole: data.targetRole,
    targetUid: data.targetUid || '',
    title: data.title,
    message: data.message,
    type: data.type,
    ref: data.ref || '',
    timestamp: data.timestamp,
    read: Boolean(data.read),
    readAt: data.readAt || null,
  };
}

function mapLoginHistoryDocToApp(data, docId = '') {
  const safeDocId = String(docId || data.eventId || '').trim();
  return {
    id: Number(data.numericId) || Date.now(),
    docId: safeDocId,
    eventId: String(data.eventId || safeDocId || '').trim(),
    uid: data.ownerUid || '',
    full_name: data.fullName || data.email || 'Staff User',
    email: String(data.email || '').trim().toLowerCase(),
    role: data.role || '',
    department: data.department || '',
    method: data.method || 'Google Sign-In',
    status: data.status || 'Success',
    timestamp: data.timestamp || formatTs(data.createdAt, ''),
  };
}

async function seedDefaultApproverProfilesIfEmpty() {
  // Real data mode: never seed fake approver profiles into Firestore.
  return;
}

function mapGoogleAuthError(err) {
  const code = String(err?.code || '').trim();
  if (code === 'auth/popup-closed-by-user') {
    return { ok: false, cancelled: true };
  }
  if (code === 'auth/cancelled-popup-request') {
    return {
      ok: false,
      error: 'Another Google Sign-In window was interrupted or is already open. Please click Continue with Google again.',
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      ok: false,
      error: 'Google Sign-In popup was blocked by your browser. Please allow popups for this site and try again, or sign in with your email and password.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = window.location.hostname || 'this address';
    return {
      ok: false,
      error: `Google Sign-In is not authorized for "${host}". Please open the official app web link or sign in with your email and password.`,
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      ok: false,
      error: 'Network error while connecting to Google. Please check your internet connection and try again.',
    };
  }
  if (code === 'auth/web-storage-unsupported' || code === 'auth/operation-not-supported-in-this-environment') {
    return {
      ok: false,
      error: 'Google Sign-In requires cookies/storage to be enabled. Please open the app link directly in Chrome or Edge.',
    };
  }
  if (code === 'auth/internal-error') {
    return {
      ok: false,
      error: 'Google Sign-In could not complete right now. Please allow popups, check your connection, and try again.',
    };
  }
  return {
    ok: false,
    error: err?.message ? `Google Sign-In failed: ${err.message}` : 'Unable to complete Google Sign-In. Please try again.',
  };
}

function mapEmailAuthError(err) {
  const code = String(err?.code || '').trim();
  if (code === 'auth/operation-not-allowed') {
    return {
      ok: false,
      code,
      providerDisabled: true,
      error: 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). You can sign in using Continue with Google.',
    };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return {
      ok: false,
      code,
      error: 'Invalid email or password.',
    };
  }
  if (code === 'auth/invalid-email') {
    return {
      ok: false,
      code,
      error: 'Please enter a valid email address.',
    };
  }
  if (code === 'auth/user-disabled') {
    return {
      ok: false,
      code,
      error: 'This account has been disabled. Please contact the Administrator.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      ok: false,
      code,
      error: 'Too many failed attempts. Please wait a few minutes or reset your password.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      ok: false,
      code,
      error: 'Network error connecting to Firebase Authentication. Check your internet connection and try again.',
    };
  }
  return {
    ok: false,
    code,
    error: err?.message ? `Sign-in failed: ${err.message}` : 'Unable to sign in with Firebase Authentication.',
  };
}

async function signInWithEmailPassword(emailInput, passwordInput) {
  await readyPromise;
  if (!auth || !db) {
    return {
      ok: false,
      error: 'Firebase authentication failed to initialize. Please refresh the page or check your internet connection.',
    };
  }
  const email = String(emailInput || '').trim().toLowerCase();
  const password = String(passwordInput || '');
  if (!email || !password) {
    return { ok: false, error: 'Please enter your email and password.' };
  }

  let credential = null;
  try {
    credential = await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    return mapEmailAuthError(err);
  }

  const fbUser = credential?.user;
  if (!fbUser || !fbUser.email) {
    return { ok: false, error: 'Unable to complete sign-in with Firebase.' };
  }
  if (!fbUser.emailVerified) {
    await signOutFirebase();
    return {
      ok: false,
      emailUnverified: true,
      error: 'Your email address is not yet verified in Firebase. Please verify your email or sign in using Continue with Google.',
    };
  }

  const uid = fbUser.uid;
  const userPath = `users/${uid}`;
  let userSnap = null;
  try {
    userSnap = await getDocFresh(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
    return { ok: false, error: 'Unable to load your account profile from Firebase Firestore.' };
  }

  if (!userSnap || !userSnap.exists()) {
    await signOutFirebase();
    return {
      ok: false,
      notRegistered: true,
      email,
      error: `No account profile found in Firebase for ${email}. Please complete registration first.`,
    };
  }

  const data = userSnap.data() || {};
  let statusLower = String(data.status || '').trim().toLowerCase();
  if (statusLower === 'active' && !String(data.role || '').trim()) {
    data.role = 'Requestor';
    try {
      await updateDoc(doc(db, 'users', uid), { role: 'Requestor', updatedAt: serverTimestamp() });
    } catch (_e) {}
  }
  if (statusLower === 'pending') {
    const fallbackRole = String(data.role || '').trim() || 'Requestor';
    data.status = 'active';
    data.role = fallbackRole;
    statusLower = 'active';
    try {
      await updateDoc(doc(db, 'users', uid), { status: 'active', role: fallbackRole, updatedAt: serverTimestamp() });
    } catch (_e) {}
  }
  if (statusLower === 'deactivated') {
    await signOutFirebase();
    return {
      ok: false,
      error: 'Your account has been deactivated. Please contact the Administrator.',
    };
  }
  if (statusLower === 'rejected') {
    await signOutFirebase();
    return {
      ok: false,
      error: 'Your account registration was rejected. Please contact the Administrator or re-register in Create Account.',
    };
  }
  if (statusLower !== 'active') {
    await signOutFirebase();
    return {
      ok: false,
      error: `Your account is ${data.status || 'inactive'}. Please contact the Administrator.`,
    };
  }

  const appUser = mapUserDocToAppUser(data);
  if (appUser.full_name && fbUser && !fbUser.isServerSession && fbUser.displayName !== appUser.full_name) {
    updateProfile(fbUser, { displayName: appUser.full_name }).catch(() => {});
  }
  appUser.provider = 'Email/Password';
  appUser.authSource = 'firebase';
  appUser.loginEventRecorded = true;
  const greetingMode = await determineCloudLoginGreetingMode(uid, appUser.last_login_at);
  appUser.loginGreetingMode = greetingMode;

  try {
    const idToken = await fbUser.getIdToken();
    if (idToken) {
      await fetch('/api/db/auth/firebase-session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
        body: JSON.stringify({ idToken }),
      });
    }
  } catch (_err) {
    // Non-fatal: Firebase Auth + Firestore remain authoritative
  }

  await Promise.race([
    Promise.allSettled([
      recordLoginEvent({
        full_name: appUser.full_name,
        email: appUser.email,
        role: appUser.role,
        department: appUser.department,
        method: 'Email/Password (Firebase)',
        status: 'Success',
      }),
      recordLoginNotifications(appUser, 'Email/Password (Firebase)', greetingMode),
    ]),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);

  return {
    ok: true,
    user: appUser,
    redirect: getRoleRedirect(appUser.role),
  };
}

async function sendFirebasePasswordReset(emailInput) {
  await readyPromise;
  if (!auth) {
    return {
      ok: false,
      error: 'Firebase authentication failed to initialize. Please refresh the page and try again.',
    };
  }
  const email = String(emailInput || '').trim().toLowerCase();
  if (!email) {
    return { ok: false, error: 'Please enter your email address.' };
  }
  try {
    await sendPasswordResetEmail(auth, email);
    return {
      ok: true,
      firebaseResetLinkSent: true,
      message: `If a Firebase account exists for ${email}, a password reset link has been sent to your inbox.`,
    };
  } catch (err) {
    const code = String(err?.code || '').trim();
    if (code === 'auth/operation-not-allowed') {
      return {
        ok: false,
        code,
        providerDisabled: true,
        error: 'Email/Password reset is disabled until Email/Password sign-in is enabled in Firebase Console.',
      };
    }
    if (code === 'auth/invalid-email') {
      return { ok: false, code, error: 'Please enter a valid email address.' };
    }
    if (code === 'auth/too-many-requests') {
      return { ok: false, code, error: 'Too many reset requests. Please wait a few minutes before trying again.' };
    }
    if (code === 'auth/user-not-found') {
      return {
        ok: true,
        firebaseResetLinkSent: true,
        message: `If a Firebase account exists for ${email}, a password reset link has been sent to your inbox.`,
      };
    }
    return mapEmailAuthError(err);
  }
}

const GOOGLE_REDIRECT_PENDING_KEY = 'leyeco_google_redirect_pending';
let googlePopupInFlight = null;

function isTopLevelWindow() {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

async function fetchServerFirebaseSession(idToken, timeoutMsOrOpts = 5500) {
  if (!idToken) return { ok: false, status: 0, data: null };
  const opts =
    timeoutMsOrOpts && typeof timeoutMsOrOpts === 'object'
      ? timeoutMsOrOpts
      : { timeoutMs: Number(timeoutMsOrOpts) || 5500 };
  const timeoutMs = Number(opts.timeoutMs) || 5500;
  const payload = { idToken };
  if (opts.skipBootstrapCreate) payload.skipBootstrapCreate = true;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetch('/api/db/auth/firebase-session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined,
    });
    const data = await resp.json().catch(() => null);
    return { ok: resp.ok, status: resp.status, data };
  } catch (_err) {
    return { ok: false, status: 0, data: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function determineCloudLoginGreetingModeSafe(uid, fallbackLastLoginAt = null) {
  try {
    return await Promise.race([
      determineCloudLoginGreetingMode(uid, fallbackLastLoginAt),
      new Promise((resolve) => setTimeout(() => resolve('none'), 2500)),
    ]);
  } catch (_err) {
    return 'none';
  }
}

function signInWithGoogle() {
  if (googlePopupInFlight) {
    return googlePopupInFlight;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  // CRITICAL: Call signInWithPopup SYNCHRONOUSLY inside the click handler turn
  // whenever auth is already initialized so browsers preserve user activation and never block the popup.
  const immediatePopupPromise = auth ? signInWithPopup(auth, provider) : null;

  const run = (async () => {
    let result = null;
    try {
      if (immediatePopupPromise) {
        result = await immediatePopupPromise;
        if (!db) {
          await ensureFirebaseSdkReady();
        }
      } else {
        const initialized = await ensureFirebaseSdkReady();
        if (!initialized || !auth || !db) {
          return {
            ok: false,
            error: 'Firebase authentication failed to initialize. Please refresh the page or check your internet connection.',
          };
        }
        result = await signInWithPopup(auth, provider);
      }
    } catch (err) {
      const code = String(err?.code || '').trim();
      if (
        isTopLevelWindow() &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          try {
            sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
          } catch (_e) {
            // ignore storage errors
          }
          await signInWithRedirect(auth, provider);
          return { ok: false, redirecting: true };
        } catch (redirErr) {
          try {
            sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
          } catch (_e) {
            // ignore
          }
          return mapGoogleAuthError(redirErr);
        }
      }
      return mapGoogleAuthError(err);
    }

    if (result?.user) {
      authReady = true;
      currentAuthUser = result.user;
    }
    return await finalizeGoogleSignIn(result?.user);
  })().finally(() => {
    googlePopupInFlight = null;
  });

  googlePopupInFlight = run;
  return run;
}

function connectGoogleWorkspace() {
  if (workspacePopupInFlight) {
    return workspacePopupInFlight;
  }

  const provider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => provider.addScope(scope));
  provider.setCustomParameters({ prompt: 'select_account' });

  // Call signInWithPopup synchronously inside the click handler turn when auth is ready
  // so browsers preserve user activation and never block the popup.
  const immediatePopupPromise = auth ? signInWithPopup(auth, provider) : null;

  const run = (async () => {
    let result = null;
    try {
      if (immediatePopupPromise) {
        result = await immediatePopupPromise;
      } else {
        const initialized = await ensureFirebaseSdkReady();
        if (!initialized || !auth) {
          return {
            ok: false,
            error: 'Google sign-in is not ready yet. Please refresh the page and try again.',
          };
        }
        result = await signInWithPopup(auth, provider);
      }
    } catch (err) {
      const code = String(err?.code || '').trim();
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { ok: false, cancelled: true, error: 'Google sign-in was cancelled.' };
      }
      if (code === 'auth/popup-blocked') {
        return {
          ok: false,
          error: 'Pop-up was blocked by your browser. Please allow pop-ups for this site and try again.',
        };
      }
      return {
        ok: false,
        error: err?.message || 'Unable to connect to Google Workspace. Please try again.',
      };
    }

    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken || '';
    if (!accessToken) {
      clearGoogleWorkspaceToken();
      return {
        ok: false,
        error: 'Google did not grant Drive file permission. Please sign in again and allow access.',
      };
    }

    cachedWorkspaceAccessToken = accessToken;
    cachedWorkspaceEmail = result?.user?.email || '';
    return {
      ok: true,
      accessToken: cachedWorkspaceAccessToken,
      email: cachedWorkspaceEmail,
    };
  })().finally(() => {
    workspacePopupInFlight = null;
  });

  workspacePopupInFlight = run;
  return run;
}

async function consumeGoogleRedirectResult() {
  if (!isTopLevelWindow()) return null;
  let pendingRedirect = false;
  try {
    pendingRedirect = sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
    if (pendingRedirect) {
      sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    }
  } catch (_e) {
    pendingRedirect = false;
  }
  if (!pendingRedirect) return null;

  const initialized = await ensureFirebaseSdkReady();
  if (!initialized || !auth || !db) return null;
  try {
    const result = await getRedirectResult(auth);
    if (!result || !result.user) return null;
    authReady = true;
    currentAuthUser = result.user;
    return await finalizeGoogleSignIn(result.user);
  } catch (err) {
    return mapGoogleAuthError(err);
  }
}

async function finalizeGoogleSignIn(fbUser) {
  if (!fbUser || !fbUser.email) {
    return { ok: false, error: 'Google account did not return an email address.' };
  }
  if (!fbUser.emailVerified) {
    return { ok: false, error: 'Your Google email address must be verified to sign in.' };
  }

  if (!db) {
    await ensureFirebaseSdkReady();
  }

  const uid = fbUser.uid;
  const email = fbUser.email.trim();
  const isBootstrap = email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const userPath = `users/${uid}`;

  let userSnap = null;
  let firestoreReadFailed = false;
  if (db) {
    try {
      userSnap = await getDocFresh(doc(db, 'users', uid));
    } catch (err) {
      firestoreReadFailed = true;
      console.warn('Google Sign-In Firestore profile lookup failed; falling back to server verification:', err?.message || err);
    }
  } else {
    firestoreReadFailed = true;
  }

  if (firestoreReadFailed) {
    try {
      const idToken = await fbUser.getIdToken();
      const srv = await fetchServerFirebaseSession(idToken);
      const srvData = srv.data;
      if (srv.ok && srvData?.sessionIssued && String(srvData.user?.status || '').toLowerCase() === 'active' && srvData.user?.role) {
        const serverAppUser = Object.assign({}, srvData.user, {
          uid,
          provider: 'Google',
          authSource: 'firebase',
          loginGreetingMode: srvData.loginGreetingMode || 'none',
        });
        return {
          ok: true,
          user: serverAppUser,
          redirect: srvData.redirect || getRoleRedirect(serverAppUser.role),
        };
      }
      if (srvData?.status === 'deactivated') {
        await signOutFirebase();
        return {
          ok: false,
          error: 'Your account has been deactivated. Please contact the Administrator.',
        };
      }
      if (srvData?.status === 'rejected') {
        await signOutFirebase();
        return {
          ok: false,
          error: 'Your account registration was rejected. Please contact the Administrator or re-register in Create Account.',
        };
      }
      if (srv.ok && srvData?.success && !srvData?.sessionIssued && !srvData?.status) {
        return {
          ok: false,
          notRegistered: true,
          googleVerified: true,
          uid,
          email,
          displayName: String(fbUser.displayName || '').trim(),
          photoURL: String(fbUser.photoURL || '').trim(),
          error: `Google verified (${email})! Complete your Department, Gender, and Role in Create Account, then click Register.`,
        };
      }
    } catch (_fallbackErr) {
      // fall through to clean error message
    }
    return {
      ok: false,
      error: 'Unable to connect to the account database right now. Please check your internet connection and try again.',
    };
  }

  if (isBootstrap) {
    const adminPath = `admins/${uid}`;
    let adminSnap = null;
    try {
      adminSnap = await getDocFresh(doc(db, 'admins', uid));
    } catch (err) {
      console.warn('Bootstrap admin lookup warning:', err?.message || err);
    }
    if (!adminSnap || !adminSnap.exists()) {
      try {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email: capStr(email, 200, email),
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Bootstrap admin create warning:', adminPath, err?.message || err);
      }
    }
    markCloudAdminExists(uid, email).catch(() => {});

    if (!userSnap || !userSnap.exists()) {
      const adminUserDoc = {
        uid,
        numericId: Date.now(),
        fullName: capStr(fbUser.displayName || 'System Administrator', 120, 'System Administrator'),
        email: capStr(email, 200, email),
        department: 'Administration',
        gender: 'male',
        role: 'Admin',
        secondaryRole: '',
        status: 'active',
        avatarUrl: safeStr(fbUser.photoURL || '', 150000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'users', uid), adminUserDoc);
        userSnap = await getDocFresh(doc(db, 'users', uid));
      } catch (err) {
        console.warn('Bootstrap user create warning:', userPath, err?.message || err);
      }
    } else {
      const existingData = userSnap.data();
      if (existingData.role !== 'Admin' || existingData.status !== 'active') {
        try {
          await updateDoc(doc(db, 'users', uid), {
            role: 'Admin',
            status: 'active',
            updatedAt: serverTimestamp(),
          });
          userSnap = await getDocFresh(doc(db, 'users', uid));
        } catch (err) {
          console.warn('Bootstrap user update warning:', userPath, err?.message || err);
        }
      }
    }

    const bootstrapData = (userSnap && userSnap.exists() ? userSnap.data() : null) || {
      uid,
      numericId: Date.now(),
      fullName: capStr(fbUser.displayName || 'System Administrator', 120, 'System Administrator'),
      email: capStr(email, 200, email),
      department: 'Administration',
      gender: 'male',
      role: 'Admin',
      secondaryRole: '',
      status: 'active',
      avatarUrl: safeStr(fbUser.photoURL || '', 150000),
    };
    const appUser = mapUserDocToAppUser(bootstrapData);
    appUser.provider = 'Google';
    appUser.loginEventRecorded = true;
    const greetingMode = await determineCloudLoginGreetingModeSafe(uid, appUser.last_login_at);
    appUser.loginGreetingMode = greetingMode;
    try {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        await fetchServerFirebaseSession(idToken);
      }
    } catch (_err) {
      // Non-fatal if server session mirror fails
    }
    await Promise.race([
      Promise.allSettled([
        recordLoginEvent({
          full_name: appUser.full_name,
          email: appUser.email,
          role: appUser.role,
          department: appUser.department,
          method: 'Google Sign-In',
          status: 'Success',
        }),
        recordLoginNotifications(appUser, 'Google Sign-In', greetingMode),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
    return {
      ok: true,
      user: appUser,
      redirect: getRoleRedirect(appUser.role),
    };
  }

  // Non-bootstrap Google user
  if (!userSnap || !userSnap.exists()) {
    try {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        const srv = await fetchServerFirebaseSession(idToken);
        const srvData = srv.data;
        if (srv.ok && srvData?.sessionIssued && String(srvData.user?.status || '').toLowerCase() === 'active' && srvData.user?.role) {
          const serverAppUser = Object.assign({}, srvData.user, {
            uid,
            provider: 'Google',
            authSource: 'firebase',
            loginGreetingMode: srvData.loginGreetingMode || 'none',
          });
          return {
            ok: true,
            user: serverAppUser,
            redirect: srvData.redirect || getRoleRedirect(serverAppUser.role),
          };
        }
        if (srvData?.status === 'deactivated') {
          await signOutFirebase();
          return {
            ok: false,
            error: 'Your account has been deactivated. Please contact the Administrator.',
          };
        }
        if (srvData?.status === 'rejected') {
          await signOutFirebase();
          return {
            ok: false,
            error: 'Your account registration was rejected. Please contact the Administrator or re-register in Create Account.',
          };
        }
      }
    } catch (_err) {
      // Fall through to unregistered guard
    }

    // Keep the verified Google session ready so the user can complete Create Account directly online in Firestore
    return {
      ok: false,
      notRegistered: true,
      googleVerified: true,
      uid,
      email,
      displayName: String(fbUser.displayName || '').trim(),
      photoURL: String(fbUser.photoURL || '').trim(),
      error: `Google verified (${email})! Complete your Department, Gender, and Role in Create Account, then click Register.`,
    };
  }

  const data = userSnap.data() || {};
  const userStatusLower = String(data.status || '').trim().toLowerCase();
  const userRoleTrimmed = String(data.role || '').trim();
  if (userStatusLower !== 'active' || !userRoleTrimmed) {
    try {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        const srv = await fetchServerFirebaseSession(idToken);
        const srvData = srv.data;
        if (srv.ok && srvData?.sessionIssued && String(srvData.user?.status || '').toLowerCase() === 'active' && srvData.user?.role) {
          const serverAppUser = Object.assign({}, mapUserDocToAppUser(data), srvData.user, {
            uid,
            provider: 'Google',
            loginGreetingMode: srvData.loginGreetingMode || 'none',
          });
          return {
            ok: true,
            user: serverAppUser,
            redirect: srvData.redirect || getRoleRedirect(serverAppUser.role),
          };
        }
        if (srvData?.status === 'rejected') {
          await signOutFirebase();
          return {
            ok: false,
            error: 'Your account registration was rejected. Please contact the Administrator or re-register in Create Account.',
          };
        }
      }
    } catch (_err) {
      // ignore fallback check errors
    }
    // Incomplete pending stub with no chosen role -> send user to Create Account so their typed Full Name & Role are saved
    if (userStatusLower === 'pending' && !userRoleTrimmed) {
      return {
        ok: false,
        notRegistered: true,
        googleVerified: true,
        uid,
        email,
        displayName: '',
        photoURL: String(fbUser.photoURL || '').trim(),
        error: `Google verified (${email})! Enter your Full Name, Department, Gender, and Role in Create Account, then click Register.`,
      };
    }
    if (userStatusLower === 'pending' || (userStatusLower === 'active' && !userRoleTrimmed)) {
      const resolvedRole = userRoleTrimmed || 'Requestor';
      data.status = 'active';
      data.role = resolvedRole;
      try {
        await updateDoc(doc(db, 'users', uid), {
          status: 'active',
          role: resolvedRole,
          updatedAt: serverTimestamp(),
        });
      } catch (_e) {
        // proceed with active session fallback
      }
    } else if (userStatusLower === 'deactivated') {
      await signOutFirebase();
      return {
        ok: false,
        error: 'Your account has been deactivated. Please contact the Administrator.',
      };
    } else if (userStatusLower === 'rejected') {
      await signOutFirebase();
      return {
        ok: false,
        error: 'Your account registration was rejected. You may re-register in Create Account using Verify with Google or contact the Administrator.',
      };
    }
    if (userStatusLower !== 'pending' && userStatusLower !== 'active') {
      await signOutFirebase();
      return {
        ok: false,
        error: `Your account is ${data.status || 'inactive'}. Please contact the Administrator.`,
      };
    }
  }

  const appUser = mapUserDocToAppUser(data);
  if (appUser.full_name && fbUser && !fbUser.isServerSession && fbUser.displayName !== appUser.full_name) {
    updateProfile(fbUser, { displayName: appUser.full_name }).catch(() => {});
  }
  appUser.provider = 'Google';
  appUser.loginEventRecorded = true;
  const greetingMode = await determineCloudLoginGreetingModeSafe(uid, appUser.last_login_at);
  appUser.loginGreetingMode = greetingMode;
  try {
    const idToken = await fbUser.getIdToken();
    if (idToken) {
      await fetchServerFirebaseSession(idToken);
    }
  } catch (_err) {
    // Non-fatal if server session mirror fails
  }
  await Promise.race([
    Promise.allSettled([
      recordLoginEvent({
        full_name: appUser.full_name,
        email: appUser.email,
        role: appUser.role,
        department: appUser.department,
        method: 'Google Sign-In',
        status: 'Success',
      }),
      recordLoginNotifications(appUser, 'Google Sign-In', greetingMode),
    ]),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);
  return {
    ok: true,
    user: appUser,
    redirect: getRoleRedirect(appUser.role),
  };
}

async function buildActiveGoogleSignInResult(fbUser, existingDocData = null, options = {}) {
  const uid = fbUser.uid;
  let srvData = null;
  let srvOk = false;
  try {
    const idToken = await fbUser.getIdToken();
    if (idToken) {
      const srv = await fetchServerFirebaseSession(idToken, {
        timeoutMs: 5500,
        skipBootstrapCreate: Boolean(options?.skipBootstrapCreate),
      });
      srvOk = Boolean(srv?.ok);
      srvData = srv?.data || null;
    }
  } catch (_srvErr) {
    // Fall back to verified Firestore user doc below
  }

  const srvStatus = String(srvData?.status || srvData?.user?.status || '').toLowerCase();
  if (srvStatus === 'deactivated') {
    await signOutFirebase();
    return {
      ok: false,
      error: 'Your account has been deactivated. Please contact the Administrator.',
    };
  }
  if (srvStatus === 'rejected') {
    await signOutFirebase();
    return {
      ok: false,
      error: 'Your account registration was rejected. Please contact the Administrator or re-register in Create Account.',
    };
  }

  const hasActiveServerUser = Boolean(srvOk && srvData?.sessionIssued && srvStatus === 'active' && srvData?.user?.role);
  const hasActiveDocUser = Boolean(existingDocData && String(existingDocData.status || '').toLowerCase() === 'active');
  if (!hasActiveServerUser && !hasActiveDocUser) {
    return null;
  }

  const baseAppUser = hasActiveDocUser ? mapUserDocToAppUser(existingDocData) : {};
  const mergedSrvUser = hasActiveServerUser ? srvData.user : {};
  const mergedFullName = String(
    mergedSrvUser.full_name || mergedSrvUser.fullName || baseAppUser.full_name || ''
  ).trim();
  const appUser = Object.assign({}, baseAppUser, mergedSrvUser, {
    uid,
    full_name: mergedFullName || baseAppUser.full_name || '',
    fullName: mergedFullName || baseAppUser.full_name || '',
    provider: 'Google',
    authSource: 'firebase',
    loginEventRecorded: true,
  });
  if (appUser.full_name && fbUser && !fbUser.isServerSession && fbUser.displayName !== appUser.full_name) {
    updateProfile(fbUser, { displayName: appUser.full_name }).catch(() => {});
  }
  const greetingMode =
    srvData?.loginGreetingMode || (await determineCloudLoginGreetingModeSafe(uid, appUser.last_login_at));
  appUser.loginGreetingMode = greetingMode;

  await Promise.race([
    Promise.allSettled([
      recordLoginEvent({
        full_name: appUser.full_name,
        email: appUser.email,
        role: appUser.role,
        department: appUser.department,
        method: 'Google Sign-In',
        status: 'Success',
      }),
      recordLoginNotifications(appUser, 'Google Sign-In', greetingMode),
    ]),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);

  return {
    ok: true,
    alreadyExists: true,
    autoSignedIn: true,
    user: appUser,
    redirect: srvData?.redirect || getRoleRedirect(appUser.role),
  };
}

function verifyGoogleForRegistration() {
  if (googlePopupInFlight) {
    return googlePopupInFlight;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const immediatePopupPromise = auth ? signInWithPopup(auth, provider) : null;

  const run = (async () => {
    let result = null;
    try {
      if (immediatePopupPromise) {
        result = await immediatePopupPromise;
        if (!db) {
          await ensureFirebaseSdkReady();
        }
      } else {
        const initialized = await ensureFirebaseSdkReady();
        if (!initialized || !auth || !db) {
          return {
            ok: false,
            error: 'Firebase authentication is not ready yet. Please refresh the page and try again.',
          };
        }
        result = await signInWithPopup(auth, provider);
      }
    } catch (err) {
      return mapGoogleAuthError(err);
    }

    const fbUser = result?.user;
    if (!fbUser || !fbUser.email || !fbUser.emailVerified) {
      await signOutFirebase();
      return { ok: false, error: 'A verified Google email address is required.' };
    }
    authReady = true;
    currentAuthUser = fbUser;

    const uid = fbUser.uid;
    const email = fbUser.email.trim().toLowerCase();
    try {
      const userSnap = await getDocFresh(doc(db, 'users', uid));
      if (userSnap.exists()) {
        const existing = userSnap.data() || {};
        const st = String(existing.status || '').toLowerCase();
        if (st === 'active') {
          const directSignIn = await buildActiveGoogleSignInResult(fbUser, existing, { skipBootstrapCreate: true });
          if (directSignIn) {
            return directSignIn;
          }
        }
        if (st === 'deactivated') {
          await signOutFirebase();
          return {
            ok: false,
            error: 'Your account has been deactivated. Please contact the Administrator.',
          };
        }
      } else {
        const directSignIn = await buildActiveGoogleSignInResult(fbUser, null, { skipBootstrapCreate: true });
        if (directSignIn) {
          return directSignIn;
        }
      }
    } catch (err) {
      console.warn('Google verification Firestore check warning:', err?.message || err);
    }

    return {
      ok: true,
      uid,
      email,
      displayName: '',
      photoURL: String(fbUser.photoURL || '').trim(),
    };
  })().finally(() => {
    googlePopupInFlight = null;
  });

  googlePopupInFlight = run;
  return run;
}

async function registerCloudPendingUser(profile = {}) {
  await readyPromise;
  if (!auth || !db || !isSignedInVerified()) {
    return {
      ok: false,
      googleVerifyRequired: true,
      error: 'Please click "Verify with Google" first so your account can be saved directly to Firebase online.',
    };
  }

  const fbUser = auth.currentUser;
  const uid = fbUser.uid;
  const authEmail = String(fbUser.email || '').trim().toLowerCase();
  const targetEmail = String(profile.email || authEmail).trim().toLowerCase();
  if (!authEmail || targetEmail !== authEmail) {
    return {
      ok: false,
      googleVerifyRequired: true,
      error: `Email must match your verified Google account (${authEmail}).`,
    };
  }

  const fullName = String(profile.full_name ?? profile.fullName ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!fullName || fullName.length < 2) {
    return {
      ok: false,
      error: 'Please enter your Full Name (at least 2 characters).',
    };
  }
  if (fbUser && !fbUser.isServerSession && fbUser.displayName !== fullName) {
    await updateProfile(fbUser, { displayName: fullName }).catch(() => {});
  }
  const department = capStr(profile.department || 'OGM (OFFICE OF THE GENERAL MANAGER)', 120, 'OGM (OFFICE OF THE GENERAL MANAGER)');
  const gender = String(profile.gender || '').toLowerCase() === 'female' ? 'female' : 'male';
  const rawRole = String(profile.role || 'Requestor').trim();
  const rawSecRole = String(profile.secondary_role ?? profile.secondaryRole ?? '').trim();
  const rawRolesArr = Array.isArray(profile.roles) ? profile.roles : [];
  const requestedAdminPrimary = rawRole.toLowerCase() === 'admin' || rawRole.toLowerCase() === 'super_admin';
  const requestedAdminSecondary =
    rawSecRole.toLowerCase() === 'admin' ||
    rawSecRole.toLowerCase() === 'super_admin' ||
    rawRolesArr.some((r) => {
      const rl = String(r || '').trim().toLowerCase();
      return rl === 'admin' || rl === 'super_admin';
    });

  if (requestedAdminSecondary) {
    return {
      ok: false,
      error: 'Admin cannot be requested alongside other roles.',
    };
  }

  const avatarUrl = safeStr(profile.avatarUrl || fbUser.photoURL || '', 150000);
  const numericId = Date.now() + Math.floor(Math.random() * 1000);
  const userPath = `users/${uid}`;

  // Atomic First-Admin Bootstrap Transaction using system/admin_bootstrap lock
  if (requestedAdminPrimary) {
    // Also double-check server DB admin status before attempting Firestore transaction
    try {
      const srvCheck = await fetch('/api/db/auth/admin-status', { method: 'GET', cache: 'no-store' });
      const srvJson = await srvCheck.json().catch(() => null);
      if (srvCheck.ok && srvJson?.hasDatabaseAdmin) {
        await signOutFirebase();
        return {
          ok: false,
          adminAlreadyExists: true,
          hasDatabaseAdmin: true,
          error: 'An Administrator account already exists. Registration with Primary Role = Admin is blocked.',
        };
      }
    } catch (_e) {
      // Proceed to authoritative Firestore transaction lock
    }

    const recoveryToken = String(profile.admin_recreate_token || '').trim();
    const bootstrapRef = doc(db, 'system', 'admin_bootstrap');
    const legacyStatusRef = doc(db, 'system_meta', 'admin_status');
    const adminRef = doc(db, 'admins', uid);
    const userRef = doc(db, 'users', uid);

    try {
      const candidateHash = recoveryToken ? await sha256HexBrowser(recoveryToken) : '';
      await runTransaction(db, async (tx) => {
        const [bootstrapSnap, legacySnap, existingUserSnap] = await Promise.all([
          tx.get(bootstrapRef),
          tx.get(legacyStatusRef),
          tx.get(userRef),
        ]);

        const bsData = bootstrapSnap.exists() ? bootstrapSnap.data() || {} : null;
        const isRecoveryState = Boolean(bsData && bsData.adminExists === false && bsData.recoveryRequired === true);

        if (
          (bsData && bsData.adminExists === true) ||
          (!isRecoveryState && legacySnap.exists() && legacySnap.data()?.adminExists === true)
        ) {
          throw new Error('ADMIN_ALREADY_EXISTS');
        }

        if (isRecoveryState) {
          const expectedHash = String(bsData.recoveryTokenHash || '').trim().toLowerCase();
          if (!candidateHash || !expectedHash || candidateHash !== expectedHash) {
            throw new Error('ADMIN_DEVICE_LOCKED');
          }
        }

        if (existingUserSnap.exists()) {
          const exSt = String(existingUserSnap.data()?.status || '').toLowerCase();
          if (exSt === 'active') throw new Error('USER_ALREADY_ACTIVE');
          if (exSt === 'pending' || exSt === 'deactivated') throw new Error('USER_ALREADY_PENDING');
        }

        if (isRecoveryState) {
          tx.update(bootstrapRef, {
            adminExists: true,
            claimedByUid: uid,
            recoveryRequired: false,
            recoveryTokenHash: '',
            recoveryProof: recoveryToken,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(bootstrapRef, {
            adminExists: true,
            claimedByUid: uid,
            recoveryRequired: false,
            recoveryTokenHash: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(adminRef, {
          uid,
          email: capStr(authEmail, 200, authEmail),
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });

        tx.set(userRef, {
          uid,
          numericId,
          fullName,
          full_name: fullName,
          email: capStr(authEmail, 200, authEmail),
          department,
          gender,
          role: 'Admin',
          secondaryRole: '',
          status: 'active',
          avatarUrl,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      const msg = String(err?.message || '');
      const code = String(err?.code || '');
      if (msg === 'ADMIN_DEVICE_LOCKED') {
        await signOutFirebase();
        return {
          ok: false,
          adminDeviceLocked: true,
          recoveryRequired: true,
          error: 'Admin role creation is locked to the original device used when the previous Admin account was deleted.',
        };
      }
      if (msg === 'ADMIN_ALREADY_EXISTS' || code === 'permission-denied' || code === 'failed-precondition') {
        await signOutFirebase();
        return {
          ok: false,
          adminAlreadyExists: true,
          hasDatabaseAdmin: true,
          error: 'An Administrator account already exists. Registration with Primary Role = Admin is blocked.',
        };
      }
      if (msg === 'USER_ALREADY_ACTIVE') {
        const activeSnap = await getDocFresh(doc(db, 'users', uid)).catch(() => null);
        const directSignIn = await buildActiveGoogleSignInResult(
          fbUser,
          activeSnap && activeSnap.exists() ? activeSnap.data() || null : null
        );
        if (directSignIn) {
          return directSignIn;
        }
        await signOutFirebase();
        return {
          ok: false,
          error: `Unable to load your existing account for ${authEmail}. Please try signing in again.`,
        };
      }
      if (msg === 'USER_ALREADY_PENDING') {
        await signOutFirebase();
        return {
          ok: false,
          pendingApproval: true,
          email: authEmail,
          error: `An account with ${authEmail} is already registered and pending Administrator approval.`,
        };
      }
      handleFirestoreError(err, OperationType.WRITE, 'system/admin_bootstrap');
      return {
        ok: false,
        error: 'Unable to claim first-Admin bootstrap lock right now. Please refresh and try again.',
      };
    }

    // Sync legacy status marker & server DB record
    setDoc(doc(db, 'system_meta', 'admin_status'), {
      adminExists: true,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    const rawOptPassword = typeof profile.password === 'string' ? profile.password : '';
    if (rawOptPassword.length >= 6) {
      try {
        const emailCred = EmailAuthProvider.credential(authEmail, rawOptPassword);
        await linkWithCredential(fbUser, emailCred);
      } catch (linkErr) {
        const linkCode = String(linkErr?.code || '');
        if (linkCode !== 'auth/provider-already-linked' && linkCode !== 'auth/credential-already-in-use') {
          console.warn('Optional Firebase password linking skipped:', linkCode || linkErr?.message);
        }
      }
    }

    const adminAppUser = mapUserDocToAppUser({
      uid,
      numericId,
      fullName,
      email: authEmail,
      department,
      gender,
      role: 'Admin',
      secondaryRole: '',
      roles: ['Admin'],
      status: 'active',
      avatarUrl,
    });
    adminAppUser.provider = 'Google';
    adminAppUser.authSource = 'firebase';
    adminAppUser.loginEventRecorded = true;
    adminAppUser.loginGreetingMode = 'first_login';

    try {
      const idToken = await fbUser.getIdToken(true);
      if (idToken) {
        await fetch('/api/db/auth/google-pending-notify', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            idToken,
            numericId,
            full_name: fullName,
            fullName,
            department,
            gender,
            role: 'Admin',
            secondary_role: '',
            isBootstrapAdmin: true,
            admin_recreate_token: recoveryToken,
          }),
        }).catch(() => {});
        await fetch('/api/db/auth/firebase-session', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken }),
        }).catch(() => {});
      }
    } catch (_err) {
      // Non-fatal: Firestore atomic bootstrap already succeeded
    }

    recordLoginEvent({
      full_name: fullName,
      email: authEmail,
      role: 'Admin',
      department,
      method: 'Google Sign-Up',
      status: 'Success',
    }).catch(() => {});

    return {
      ok: true,
      adminCreated: true,
      activatedImmediately: true,
      consumeRecoveryToken: true,
      hasDatabaseAdmin: true,
      uid,
      user_id: numericId,
      user: adminAppUser,
      redirect: getRoleRedirect('Admin'),
      message: `First Administrator account created for ${fullName}. Entering Admin Dashboard...`,
    };
  }

  const safeRoles = normalizeUserRolesList({
    role: rawRole,
    secondaryRole: rawSecRole,
    roles: rawRolesArr,
    allowAdmin: false,
  });
  const safeRole = safeRoles[0] || 'Requestor';
  const safeSecRole = safeRoles[1] || '';

  let existingSnap = null;
  try {
    existingSnap = await getDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (existingSnap && existingSnap.exists()) {
    const existing = existingSnap.data() || {};
    const st = String(existing.status || '').toLowerCase();
    if (st === 'active') {
      const directSignIn = await buildActiveGoogleSignInResult(fbUser, existing);
      if (directSignIn) {
        return directSignIn;
      }
      await signOutFirebase();
      return {
        ok: false,
        error: `Unable to load your existing account for ${authEmail}. Please try signing in again.`,
      };
    }
    if (st === 'deactivated') {
      await signOutFirebase();
      return {
        ok: false,
        error: 'Your account has been deactivated. Please contact the Administrator.',
      };
    }
    try {
      await updateDoc(doc(db, 'users', uid), {
        fullName,
        full_name: fullName,
        department,
        gender,
        role: safeRole,
        secondaryRole: safeSecRole,
        secondary_role: safeSecRole,
        roles: safeRoles,
        status: 'active',
        avatarUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, userPath);
      return { ok: false, error: 'Unable to update your registration in Firebase. Please try again.' };
    }
  } else {
    const userDoc = {
      uid,
      numericId,
      fullName,
      full_name: fullName,
      email: capStr(authEmail, 200, authEmail),
      department,
      gender,
      role: safeRole,
      secondaryRole: safeSecRole,
      secondary_role: safeSecRole,
      roles: safeRoles,
      status: 'active',
      avatarUrl,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'users', uid), userDoc);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
      return { ok: false, error: 'Unable to save your registration to Firebase online. Please try again.' };
    }
  }

  // Active registrations are visible directly in the Admin Users list; no bell notification needed.

  const rawOptPassword = typeof profile.password === 'string' ? profile.password : '';
  if (rawOptPassword.length >= 6) {
    try {
      const emailCred = EmailAuthProvider.credential(authEmail, rawOptPassword);
      await linkWithCredential(fbUser, emailCred);
    } catch (linkErr) {
      const linkCode = String(linkErr?.code || '');
      if (linkCode !== 'auth/provider-already-linked' && linkCode !== 'auth/credential-already-in-use') {
        console.warn('Optional Firebase password linking skipped:', linkCode || linkErr?.message);
      }
    }
  }

  // Mirror active account to server DB and immediately issue server session cookie
  try {
    const idToken = await fbUser.getIdToken(true);
    if (idToken) {
      await fetch('/api/db/auth/google-pending-notify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
        body: JSON.stringify({
          idToken,
          numericId,
          full_name: fullName,
          fullName,
          department,
          gender,
          role: safeRole,
          secondary_role: safeSecRole,
          roles: safeRoles,
          autoActivate: true,
        }),
      }).catch(() => {});
      await fetch('/api/db/auth/firebase-session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
        body: JSON.stringify({ idToken }),
      }).catch(() => {});
    }
  } catch (_err) {
    // Non-fatal: Firestore registration already succeeded
  }

  const appUser = mapUserDocToAppUser({
    uid,
    numericId,
    fullName,
    email: authEmail,
    department,
    gender,
    role: safeRole,
    secondaryRole: safeSecRole,
    roles: safeRoles,
    status: 'active',
    avatarUrl,
  });
  appUser.provider = 'Google';
  appUser.authSource = 'firebase';
  appUser.loginEventRecorded = true;
  appUser.loginGreetingMode = 'first_login';

  await Promise.race([
    Promise.allSettled([
      recordLoginEvent({
        full_name: fullName,
        email: authEmail,
        role: safeRole,
        department,
        method: 'Google Sign-Up',
        status: 'Success',
      }),
      recordLoginNotifications(appUser, 'Google Sign-Up', 'first_login'),
    ]),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);

  return {
    ok: true,
    activatedImmediately: true,
    pendingApproval: false,
    uid,
    user_id: numericId,
    email: authEmail,
    fullName,
    department,
    role: safeRole,
    secondaryRole: safeSecRole,
    roles: safeRoles,
    status: 'active',
    user: appUser,
    redirect: getRoleRedirect(safeRole),
    message: `Account created for ${fullName} (${department} — ${safeRoles.join(' / ')}). Entering portal...`,
  };
}

async function signOutFirebase() {
  stopLiveSync();
  clearGoogleWorkspaceToken();
  clearCachedServerSession();
  currentServerActor = null;
  currentAuthUser = null;
  if (auth?.currentUser) {
    try {
      await signOut(auth);
    } catch (e) {
      // ignore signOut failure
    }
  }
}

async function fetchCurrentUserProfile() {
  await readyPromise;
  if (!isSignedInVerified()) return null;
  const uid = getEffectiveAuthUser()?.uid;
  if (!uid) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDocFresh(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return mapUserDocToAppUser(snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
  return null;
}

async function fetchAllUsers() {
  await readyPromise;
  if (!isSignedInVerified() || isQuotaExhaustedRecently()) return null;
  const colPath = 'users';
  try {
    const snap = await getDocs(query(collection(db, colPath), limit(60)));
    return snap.docs.map((d) => mapUserDocToAppUser(d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
  return null;
}

async function adminUpdateUser(uid, patch) {
  await readyPromise;
  if (!isSignedInVerified() || !uid) return false;
  const path = `users/${uid}`;
  const updatePayload = { updatedAt: serverTimestamp() };

  if (patch.full_name !== undefined || patch.fullName !== undefined) {
    const cleanPatchName = String(patch.full_name ?? patch.fullName ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    if (cleanPatchName.length >= 2) {
      updatePayload.fullName = cleanPatchName;
      updatePayload.full_name = cleanPatchName;
    }
  }
  if (patch.department !== undefined) {
    updatePayload.department = capStr(patch.department, 120, 'Administration');
  }
  if (patch.gender !== undefined) {
    updatePayload.gender = patch.gender === 'female' ? 'female' : 'male';
  }
  if (Array.isArray(patch.roles)) {
    const normalizedRoles = normalizeUserRolesList({
      roles: patch.roles,
      role: patch.role ?? '',
      secondaryRole: patch.secondary_role ?? patch.secondaryRole ?? '',
      allowAdmin: true,
    });
    if (normalizedRoles.length) {
      updatePayload.roles = normalizedRoles;
      updatePayload.role = normalizedRoles[0];
      updatePayload.secondaryRole =
        normalizedRoles[1] && VALID_SECONDARY_ROLES.has(normalizedRoles[1])
          ? normalizedRoles[1]
          : '';
    }
  } else {
    if (patch.role !== undefined) {
      const r = String(patch.role || '').trim();
      if (VALID_ROLES.has(r)) updatePayload.role = r;
    }
    const effectivePrimaryRole =
      updatePayload.role !== undefined
        ? updatePayload.role
        : String(patch.role || '').trim();
    if (patch.secondary_role !== undefined || patch.secondaryRole !== undefined) {
      let sr = String(patch.secondary_role ?? patch.secondaryRole ?? '').trim();
      const effPrimaryLower = effectivePrimaryRole.toLowerCase();
      if (
        sr.toLowerCase() === 'requestor' &&
        effectivePrimaryRole &&
        effPrimaryLower !== 'requestor' &&
        effPrimaryLower !== 'admin' &&
        effPrimaryLower !== 'super_admin'
      ) {
        sr = '';
      }
      if (VALID_SECONDARY_ROLES.has(sr)) updatePayload.secondaryRole = sr;
    }
    if (updatePayload.role !== undefined || updatePayload.secondaryRole !== undefined) {
      const syncedRoles = normalizeUserRolesList({
        role: updatePayload.role ?? '',
        secondaryRole: updatePayload.secondaryRole ?? '',
        allowAdmin: true,
      });
      if (syncedRoles.length) updatePayload.roles = syncedRoles;
    }
  }
  if (patch.status !== undefined) {
    const st = String(patch.status || '').trim();
    if (['pending', 'active', 'inactive', 'deactivated', 'rejected'].includes(st)) {
      updatePayload.status = st;
    }
  }
  if (patch.avatarUrl !== undefined || patch.avatar_url !== undefined) {
    updatePayload.avatarUrl = safeStr(patch.avatarUrl ?? patch.avatar_url ?? '', 150000);
  }

  try {
    await updateDoc(doc(db, 'users', uid), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  if (updatePayload.fullName) {
    try {
      const sigRef = doc(db, 'user_signatures', uid);
      const sigSnap = await getDoc(sigRef);
      if (sigSnap.exists()) {
        await updateDoc(sigRef, {
          fullName: updatePayload.fullName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (_sigErr) {
      // Non-fatal if signature profile does not exist yet
    }
  }

  // If promoting to Admin, register in /admins/{uid}; if demoting or deactivating another Admin, revoke /admins/{uid}
  const revokedStatus = ['deactivated', 'inactive', 'rejected'].includes(String(updatePayload.status || '').toLowerCase());
  const demotedRole = updatePayload.role !== undefined && updatePayload.role !== 'Admin';
  if (updatePayload.role === 'Admin' && !revokedStatus && patch.email) {
    const adminPath = `admins/${uid}`;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (!adminSnap.exists()) {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email: capStr(patch.email, 200),
          grantedBy: getEffectiveAuthUser()?.uid || '',
          createdAt: serverTimestamp(),
        });
      }
      await markCloudAdminExists(uid, patch.email);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, adminPath);
    }
  } else if ((demotedRole || revokedStatus) && uid !== getEffectiveAuthUser()?.uid) {
    try {
      await deleteDoc(doc(db, 'admins', uid));
    } catch (_err) {
      // Non-fatal if user was never in /admins
    }
  }

  return true;
}

async function updateOwnProfile(patch) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const uid = getEffectiveAuthUser()?.uid;
  if (!uid) return false;
  const path = `users/${uid}`;
  const updatePayload = { updatedAt: serverTimestamp() };
  if (patch.fullName !== undefined) {
    const cleanPatchName = String(patch.fullName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (cleanPatchName) {
      updatePayload.fullName = cleanPatchName;
      updatePayload.full_name = cleanPatchName;
      const actor = getEffectiveAuthUser();
      if (actor && !actor.isServerSession && actor.displayName !== cleanPatchName) {
        updateProfile(actor, { displayName: cleanPatchName }).catch(() => {});
      }
    }
  }
  if (patch.department !== undefined) updatePayload.department = capStr(patch.department, 120, 'Administration');
  if (patch.gender !== undefined) updatePayload.gender = patch.gender === 'female' ? 'female' : 'male';
  if (patch.avatarUrl !== undefined) updatePayload.avatarUrl = safeStr(patch.avatarUrl || '', 150000);

  try {
    await updateDoc(doc(db, 'users', uid), updatePayload);
    if (updatePayload.fullName) {
      try {
        const sigRef = doc(db, 'user_signatures', uid);
        const sigSnap = await getDoc(sigRef);
        if (sigSnap.exists()) {
          await updateDoc(sigRef, {
            fullName: updatePayload.fullName,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (_sigErr) {
        // Non-fatal if signature profile does not exist yet
      }
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function cascadeDeleteUserRecords(uid, opts = {}) {
  const isAdminAction = Boolean(opts.isAdminAction);
  let cleanEmail = String(opts.email || '').trim().toLowerCase();
  let cleanFullName = String(opts.fullName || '').trim().toLowerCase();

  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const data = userSnap.data() || {};
      if (!cleanEmail && data.email) cleanEmail = String(data.email).trim().toLowerCase();
      if (!cleanFullName && data.fullName) cleanFullName = String(data.fullName).trim().toLowerCase();
    }
  } catch (_e) {
    // Ignore if users/{uid} does not exist or cannot be read
  }

  if (isAdminAction && (!cleanEmail || !cleanFullName)) {
    try {
      const sigSnap = await getDoc(doc(db, 'user_signatures', uid));
      if (sigSnap.exists()) {
        const data = sigSnap.data() || {};
        if (!cleanEmail && data.email) cleanEmail = String(data.email).trim().toLowerCase();
        if (!cleanFullName && data.fullName) cleanFullName = String(data.fullName).trim().toLowerCase();
      }
    } catch (_e) {
      // Ignore if user_signatures/{uid} does not exist
    }
  }

  const deleteByQuery = async (buildQuery, filterFn = null) => {
    for (let round = 0; round < 10; round++) {
      try {
        const snap = await getDocs(buildQuery());
        if (snap.empty) break;
        const targets = filterFn ? snap.docs.filter(filterFn) : snap.docs;
        if (targets.length) {
          await Promise.allSettled(targets.map((d) => deleteDoc(d.ref)));
        }
        if (snap.size < 100 || !targets.length) break;
      } catch (_err) {
        break;
      }
    }
  };

  // 1. Saved requisition drafts
  await deleteByQuery(() =>
    query(collection(db, 'drafts'), where('ownerUid', '==', uid), limit(100))
  );

  // 1b. Per-user cloud BGM tracks & preferences
  await deleteByQuery(() =>
    query(collection(db, 'user_bgm_tracks'), where('ownerUid', '==', uid), limit(100))
  );
  try {
    await deleteDoc(doc(db, 'user_bgm_prefs', uid));
  } catch (_e) {
    // Ignore if user_bgm_prefs/{uid} does not exist
  }

  // 2. Direct & authored notifications
  await deleteByQuery(() =>
    query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(100))
  );
  await deleteByQuery(() =>
    query(collection(db, 'notifications'), where('createdByUid', '==', uid), limit(100))
  );
  if (isAdminAction && cleanEmail) {
    await deleteByQuery(() =>
      query(collection(db, 'notifications'), where('ref', '==', cleanEmail), limit(100))
    );
  }

  // 3. Signature change requests
  await deleteByQuery(() =>
    query(collection(db, 'signature_change_requests'), where('ownerUid', '==', uid), limit(100))
  );

  // 4. Signature history
  await deleteByQuery(() =>
    query(collection(db, 'signature_history'), where('ownerUid', '==', uid), limit(100))
  );
  if (isAdminAction && cleanFullName) {
    const actor = getEffectiveAuthUser();
    let adminOwnNameLower = String(actor?.displayName || '').trim().toLowerCase();
    if (actor?.uid) {
      try {
        const adminSnap = await getDoc(doc(db, 'users', actor.uid));
        if (adminSnap.exists() && adminSnap.data()?.fullName) {
          adminOwnNameLower = String(adminSnap.data().fullName).trim().toLowerCase();
        }
      } catch (_e) {
        // ignore
      }
    }
    const existingUsersCache = new Map();
    const checkUserExists = async (checkUid) => {
      if (!checkUid) return false;
      if (existingUsersCache.has(checkUid)) return existingUsersCache.get(checkUid);
      try {
        const s = await getDoc(doc(db, 'users', checkUid));
        const ex = s.exists();
        existingUsersCache.set(checkUid, ex);
        return ex;
      } catch (_e) {
        return true;
      }
    };
    try {
      const shSnap = await getDocs(
        query(collection(db, 'signature_history'), orderBy('numericId', 'desc'), limit(150))
      );
      const toDelete = [];
      for (const d of shSnap.docs) {
        const data = d.data() || {};
        const dOwnerUid = String(data.ownerUid || '').trim();
        const dName = String(data.approverName || '').trim().toLowerCase();
        if (dOwnerUid === uid) {
          toDelete.push(d.ref);
        } else if (dName && dName === cleanFullName) {
          const isOrphanedFromAdminFallback =
            !dOwnerUid ||
            (actor?.uid && dOwnerUid === actor.uid && cleanFullName !== adminOwnNameLower) ||
            !(await checkUserExists(dOwnerUid));
          if (isOrphanedFromAdminFallback) {
            toDelete.push(d.ref);
          }
        }
      }
      if (toDelete.length) {
        await Promise.allSettled(toDelete.map((ref) => deleteDoc(ref)));
      }
    } catch (_e) {
      // ignore
    }
  }

  // 5. Login history
  await deleteByQuery(() =>
    query(collection(db, 'login_history'), where('ownerUid', '==', uid), limit(100))
  );
  if (isAdminAction) {
    if (cleanEmail) {
      await deleteByQuery(() =>
        query(collection(db, 'login_history'), where('email', '==', cleanEmail), limit(100))
      );
    }
    try {
      const lhSnap = await getDocs(
        query(collection(db, 'login_history'), orderBy('numericId', 'desc'), limit(150))
      );
      const matchingLh = lhSnap.docs.filter((d) => {
        const data = d.data() || {};
        const dUid = String(data.ownerUid || '').trim();
        const dEmail = String(data.email || '').trim().toLowerCase();
        const dName = String(data.fullName || '').trim().toLowerCase();
        return (
          (dUid && dUid === uid) ||
          (cleanEmail && dEmail === cleanEmail) ||
          (!dUid && cleanFullName && dName === cleanFullName)
        );
      });
      if (matchingLh.length) {
        await Promise.allSettled(matchingLh.map((d) => deleteDoc(d.ref)));
      }
    } catch (_e) {
      // ignore
    }
  }

  // 6. Requisitions (collect deleted IDs/reqNos so linked POs/AOCs are also cleaned up)
  const deletedReqIds = new Set();
  const deletedReqNos = new Set();
  for (let round = 0; round < 10; round++) {
    try {
      const reqSnap = await getDocs(
        query(collection(db, 'requisitions'), where('ownerUid', '==', uid), limit(100))
      );
      if (reqSnap.empty) break;
      reqSnap.docs.forEach((d) => {
        const data = d.data() || {};
        if (data.numericId !== undefined && data.numericId !== null) deletedReqIds.add(String(data.numericId));
        if (data.reqNo) deletedReqNos.add(String(data.reqNo));
      });
      await Promise.allSettled(reqSnap.docs.map((d) => deleteDoc(d.ref)));
      if (reqSnap.size < 100) break;
    } catch (_e) {
      break;
    }
  }

  // 7. Purchase Orders & Canvassing tied to this user / their requisitions
  await deleteByQuery(() =>
    query(collection(db, 'purchase_orders'), where('reqOwnerUid', '==', uid), limit(100))
  );
  await deleteByQuery(
    () => query(collection(db, 'purchase_orders'), where('ownerUid', '==', uid), limit(100)),
    (d) => {
      const data = d.data() || {};
      const rUid = String(data.reqOwnerUid || '').trim();
      return (
        rUid === uid ||
        rUid === '' ||
        (isAdminAction &&
          (deletedReqIds.has(String(data.reqId || '')) || deletedReqNos.has(String(data.reqNo || ''))))
      );
    }
  );

  // 8. BAC Abstracts / AOC tied to this user / their requisitions
  await deleteByQuery(() =>
    query(collection(db, 'bac_abstracts'), where('reqOwnerUid', '==', uid), limit(100))
  );
  await deleteByQuery(
    () => query(collection(db, 'bac_abstracts'), where('ownerUid', '==', uid), limit(100)),
    (d) => {
      const data = d.data() || {};
      const rUid = String(data.reqOwnerUid || '').trim();
      return (
        rUid === uid ||
        rUid === '' ||
        (isAdminAction &&
          (deletedReqIds.has(String(data.reqId || '')) || deletedReqNos.has(String(data.reqNo || ''))))
      );
    }
  );

  // 9. Approver profile registry slot if held by this user
  if (cleanFullName) {
    try {
      const profSnap = await getDocs(
        query(collection(db, 'approver_profiles'), where('roleKey', 'in', APPROVER_ROLE_KEYS), limit(20))
      );
      const matchingProfs = profSnap.docs.filter(
        (d) => String(d.data()?.fullName || '').trim().toLowerCase() === cleanFullName
      );
      if (matchingProfs.length) {
        await Promise.allSettled(matchingProfs.map((d) => deleteDoc(d.ref)));
      }
    } catch (_e) {
      // ignore
    }
  }
}

async function deleteOwnUser(options = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !auth?.currentUser) {
    return { ok: false, deletedFirestore: false, deletedAuth: false };
  }
  const fbUser = auth.currentUser;
  const uid = fbUser.uid;
  const path = `users/${uid}`;
  let deletedFirestore = false;
  let deletedAuth = false;

  // 1. Cascade-delete all user-owned collections BEFORE removing users/{uid} (while isActiveStaff() holds)
  await cascadeDeleteUserRecords(uid, {
    isAdminAction: Boolean(options?.isAdmin),
    email: fbUser.email || '',
    fullName: fbUser.displayName || '',
  });

  // 1b. If an Admin deletes their own account, release bootstrap lock with this device's SHA-256 recovery hash
  const recoveryTokenHash = String(options?.recoveryTokenHash || '').trim().toLowerCase();
  if (options?.isAdmin && /^[0-9a-f]{64}$/.test(recoveryTokenHash)) {
    try {
      const bootstrapRef = doc(db, 'system', 'admin_bootstrap');
      const bsSnap = await getDocFromServer(bootstrapRef).catch(() => null);
      if (bsSnap && bsSnap.exists()) {
        await updateDoc(bootstrapRef, {
          adminExists: false,
          claimedByUid: 'released',
          recoveryRequired: true,
          recoveryTokenHash,
          recoveryProof: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(bootstrapRef, {
          adminExists: false,
          claimedByUid: 'released',
          recoveryRequired: true,
          recoveryTokenHash,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (bsErr) {
      console.warn('Unable to release system/admin_bootstrap for device recovery:', bsErr?.message || bsErr);
    }
    try {
      await setDoc(doc(db, 'system_meta', 'admin_status'), {
        adminExists: false,
        updatedAt: serverTimestamp(),
      });
    } catch (_err) {
      // Ignore if admin_status cannot be updated
    }
    try {
      await deleteDoc(doc(db, 'admins', uid));
    } catch (_err) {
      // Ignore if admins/{uid} already absent
    }
  }

  // 2. Delete primary user profile document in Firestore
  try {
    await deleteDoc(doc(db, 'users', uid));
    deletedFirestore = true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }

  // 3. Delete user's registered official signature document (now permitted once users/{uid} is deleted)
  try {
    await deleteDoc(doc(db, 'user_signatures', uid));
  } catch (err) {
    // Ignore if user never registered a personal signature document
  }

  // 4. Delete the Firebase Authentication account itself (re-authenticating if session is older)
  try {
    await deleteUser(fbUser);
    deletedAuth = true;
  } catch (err) {
    if (err && err.code === 'auth/requires-recent-login') {
      try {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const reauth = await reauthenticateWithPopup(fbUser, provider);
        if (reauth?.user) {
          await deleteUser(reauth.user);
          deletedAuth = true;
        }
      } catch (reauthErr) {
        console.warn('Firebase Auth re-authentication before account deletion was not completed:', reauthErr?.code || reauthErr?.message);
      }
    } else {
      console.warn('Firebase Auth user deletion failed:', err?.code || err?.message);
    }
  }

  if (!deletedAuth && auth?.currentUser) {
    await signOut(auth).catch(() => {});
  }

  return { ok: deletedFirestore || deletedAuth, deletedFirestore, deletedAuth };
}

async function upsertApproverProfile(roleKey, profile) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const canonicalRole = CANONICAL_ROLE_KEY[roleKey];
  const slug = ROLE_TO_PROFILE_SLUG[roleKey];
  if (!canonicalRole || !slug) return false;

  const path = `approver_profiles/${slug}`;
  let exists = false;
  try {
    const snap = await getDoc(doc(db, 'approver_profiles', slug));
    exists = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (exists) {
    const isAdminUser =
      getEffectiveAuthUser()?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
      String(profile?.__actorRole || '').toLowerCase() === 'admin';
    const patch = {
      specimenSignature: safeStr(profile.specimenSignature || '', 250000),
      registeredAt: safeStr(profile.registeredAt || '', 64),
      simulateFirstLogin: Boolean(profile.simulateFirstLogin),
      updatedAt: serverTimestamp(),
    };
    if (isAdminUser) {
      patch.fullName = capStr(profile.fullName, 120, canonicalRole);
      patch.role = capStr(profile.role || canonicalRole, 60, canonicalRole);
      patch.department = capStr(profile.department, 120, 'Administration');
      patch.gender = profile.gender === 'female' ? 'female' : 'male';
    }
    try {
      await updateDoc(doc(db, 'approver_profiles', slug), patch);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  } else {
    const docData = {
      profileId: slug,
      roleKey: canonicalRole,
      fullName: capStr(profile.fullName, 120, canonicalRole),
      role: capStr(profile.role || canonicalRole, 60, canonicalRole),
      department: capStr(profile.department, 120, 'Administration'),
      gender: profile.gender === 'female' ? 'female' : 'male',
      specimenSignature: safeStr(profile.specimenSignature || '', 250000),
      registeredAt: safeStr(profile.registeredAt || '', 64),
      simulateFirstLogin: Boolean(profile.simulateFirstLogin),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'approver_profiles', slug), docData);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
  return false;
}

function sanitizeItems(items) {
  return (Array.isArray(items) ? items : []).slice(0, 50).map((it) => {
    const rawQty = Number(it?.qty ?? 1);
    const rawCost = Number(it?.est_unit_cost ?? it?.cost ?? 0);
    return {
      qty: Number.isFinite(rawQty) && rawQty >= 0 ? rawQty : 1,
      unit: safeStr(it?.unit || '', 40),
      description: safeStr(it?.description || it?.desc || '', 300),
      est_unit_cost: Number.isFinite(rawCost) && rawCost >= 0 ? rawCost : 0,
      warehouse_inventory: safeStr(it?.warehouse_inventory || '', 120),
      balance_for_purchase: safeStr(it?.balance_for_purchase || '', 120),
      remarks: safeStr(it?.remarks || '', 250),
    };
  });
}

function sanitizeSignatories(sigs) {
  const out = {};
  const src = sigs && typeof sigs === 'object' ? sigs : {};
  Object.keys(src).forEach((k) => {
    const slot = src[k] || {};
    out[k] = {
      name: safeStr(slot.name || '', 120),
      signature_data_url: slot.signature_data_url ? safeStr(slot.signature_data_url, 220000) : null,
      signed_at: slot.signed_at ? safeStr(slot.signed_at, 64) : null,
      status: safeStr(slot.status || 'pending', 32),
    };
  });
  return out;
}

function sanitizeApprovalHistory(hist) {
  return (Array.isArray(hist) ? hist : []).slice(-30).map((h) => ({
    approverName: safeStr(h.approverName || '', 120),
    role: safeStr(h.role || '', 60),
    slotKey: h.slotKey ? safeStr(h.slotKey, 40) : null,
    action: safeStr(h.action || '', 80),
    remarks: safeStr(h.remarks || '', 400),
    timestamp: safeStr(h.timestamp || '', 64),
    signatureDataUrl: h.signatureDataUrl ? safeStr(h.signatureDataUrl, 220000) : null,
  }));
}

function resolveRequisitionDocId(req, numericId, allowRandomSuffix = false) {
  const explicit = String(req?.reqId || req?.docId || '').trim();
  if (explicit && /^req_[a-zA-Z0-9_-]{1,120}$/.test(explicit)) {
    return explicit;
  }
  if (allowRandomSuffix) {
    const randSuffix = Math.random().toString(36).slice(2, 8);
    return `req_${numericId}_${randSuffix}`;
  }
  return `req_${numericId}`;
}

function formatSequentialRfNo(year, seq) {
  const safeYear = Math.max(2024, Math.min(2100, Math.floor(Number(year) || new Date().getFullYear())));
  const safeSeq = Math.max(1, Math.min(999999, Math.floor(Number(seq) || 1)));
  return `RF-${safeYear}-${String(safeSeq).padStart(3, '0')}`;
}

function parseMaxRfSeqForYear(list, year) {
  const re = new RegExp(`^RF-${year}-(\\d+)$`, 'i');
  let maxSeq = 0;
  (Array.isArray(list) ? list : []).forEach((item) => {
    const raw = String(item?.rfControlNo ?? item?.rf_control_no ?? '').trim();
    const m = raw.match(re);
    if (!m) return;
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n > maxSeq && n <= 999999) {
      maxSeq = n;
    }
  });
  return maxSeq;
}

const seededRfCounterYears = new Set();

async function resolveCurrentMaxRfSeqFromCloud(year) {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'requisitions'),
        where('status', 'in', VALID_REQUISITION_STATUS_LIST),
        limit(200)
      )
    );
    const items = snap.docs.map((d) => d.data());
    return parseMaxRfSeqForYear(items, year);
  } catch (_err) {
    return 0;
  }
}

async function ensureRfCounterSeededForYear(year, knownReqs = null, canSeed = false) {
  if (!canSeed || !isSignedInVerified() || !db) return;
  const safeYear = Math.floor(Number(year) || new Date().getFullYear());
  if (seededRfCounterYears.has(safeYear)) return;
  seededRfCounterYears.add(safeYear);

  const counterId = `rf_${safeYear}`;
  const counterRef = doc(db, 'system_counters', counterId);
  try {
    const snap = await getDoc(counterRef);
    const maxSeq = Array.isArray(knownReqs)
      ? parseMaxRfSeqForYear(knownReqs, safeYear)
      : await resolveCurrentMaxRfSeqFromCloud(safeYear);
    if (snap.exists()) {
      const existingSeq = Math.floor(Number(snap.data()?.lastSeq) || 0);
      const actor = getEffectiveAuthUser();
      const isAdminEmail = actor?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      if (isAdminEmail && maxSeq > existingSeq) {
        await updateDoc(counterRef, {
          lastSeq: maxSeq,
          lastReqId: 'seed',
          lastRfControlNo: formatSequentialRfNo(safeYear, maxSeq),
          updatedByUid: actor?.uid || '',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return;
    }
    if (maxSeq >= 1) {
      await setDoc(counterRef, {
        counterId,
        year: safeYear,
        lastSeq: maxSeq,
        lastReqId: 'seed',
        lastRfControlNo: formatSequentialRfNo(safeYear, maxSeq),
        updatedByUid: getEffectiveAuthUser()?.uid || '',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (_err) {
    seededRfCounterYears.delete(safeYear);
  }
}

async function ensureUniqueRfControlNo(candidateRfNo, year = new Date().getFullYear()) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return candidateRfNo;
  const safeYear = Math.floor(Number(year) || new Date().getFullYear());
  try {
    const snap = await getDoc(doc(db, 'system_counters', `rf_${safeYear}`));
    if (snap.exists()) {
      const lastSeq = Math.floor(Number(snap.data()?.lastSeq) || 0);
      return formatSequentialRfNo(safeYear, lastSeq + 1);
    }
    return candidateRfNo;
  } catch (_err) {
    return candidateRfNo;
  }
}

function isRetryableTransactionContention(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code.includes('aborted') ||
    code.includes('failed-precondition') ||
    code.includes('resource-exhausted') ||
    code.includes('unavailable') ||
    msg.includes('too much contention') ||
    msg.includes('transaction failed') ||
    msg.includes('aborted')
  );
}

async function saveRequisition(req, mode = 'create', opts = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !req) return false;
  const numericId = Number(req.id) || (Date.now() * 1000 + Math.floor(Math.random() * 1000));
  const reqId = resolveRequisitionDocId(req, numericId, mode === 'create');
  const path = `requisitions/${reqId}`;

  if (mode === 'create') {
    const year = new Date().getFullYear();
    const counterId = `rf_${year}`;
    const counterRef = doc(db, 'system_counters', counterId);
    const reqRef = doc(db, 'requisitions', reqId);

    const actor = getEffectiveAuthUser();
    const roleHint = String(req.submitted_by_role || req.requestor_role || '').trim();
    const isAdminOrApproverHint =
      actor?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
      String(roleHint).toLowerCase() === 'admin' ||
      isApproverRoleName(roleHint);

    let seedBaseSeq = 0;
    if (isAdminOrApproverHint) {
      try {
        const preSnap = await getDoc(counterRef);
        if (!preSnap.exists()) {
          seedBaseSeq = await resolveCurrentMaxRfSeqFromCloud(year);
        }
      } catch (_preErr) {
        seedBaseSeq = 0;
      }
    }

    const maxAttempts = 10;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const txOutcome = await runTransaction(db, async (tx) => {
          const counterSnap = await tx.get(counterRef);
          const counterExists = counterSnap.exists();
          const prevSeq = counterExists
            ? Math.max(0, Math.floor(Number(counterSnap.data()?.lastSeq) || 0))
            : seedBaseSeq;
          const requestedSeq = Math.floor(Number(req.customRfSeq) || 0);
          const nextSeq =
            requestedSeq >= prevSeq + 1
              ? requestedSeq
              : prevSeq + 1;
          const sequentialRfNo = formatSequentialRfNo(year, nextSeq);

          const payload = {
            reqId,
            numericId,
            rfControlNo: sequentialRfNo,
            date: capStr(req.date, 40, displayNow().slice(0, 12)),
            department: capStr(req.department, 120, 'Engineering'),
            fundSource: safeStr(req.source_of_fund || req.fundSource || 'General Fund (OPEX)', 120),
            requestor: capStr(req.requestor, 120, 'Staff'),
            ownerUid: actor?.uid || '',
            purpose: capStr(req.purpose, 1000, 'Requisition request'),
            currentStage: normalizeStage(req.current_stage || 'Department Head'),
            status: normalizeStatus(req.status || 'Pending Approval'),
            submittedByRole: safeStr(req.submitted_by_role || '', 60),
            items: sanitizeItems(req.items),
            signatories: sanitizeSignatories(req.signatories),
            approvalHistory: sanitizeApprovalHistory(req.approval_history),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          if (counterExists) {
            tx.update(counterRef, {
              lastSeq: nextSeq,
              lastReqId: reqId,
              lastRfControlNo: sequentialRfNo,
              updatedByUid: actor?.uid || '',
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(counterRef, {
              counterId,
              year,
              lastSeq: nextSeq,
              lastReqId: reqId,
              lastRfControlNo: sequentialRfNo,
              updatedByUid: actor?.uid || '',
              updatedAt: serverTimestamp(),
            });
          }
          tx.set(reqRef, payload);

          return { ok: true, reqId, rfControlNo: sequentialRfNo, seq: nextSeq };
        });

        req.reqId = txOutcome.reqId;
        req.rf_control_no = txOutcome.rfControlNo;
        seededRfCounterYears.add(year);
        return txOutcome;
      } catch (err) {
        if (attempt < maxAttempts - 1 && isRetryableTransactionContention(err)) {
          const delayMs = 60 + Math.floor(Math.random() * 140) * Math.min(attempt + 1, 4);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }
    return false;
  } else if (mode === 'approve' || mode === 'disapprove') {
    const reqRef = doc(db, 'requisitions', reqId);
    const expectedStage = opts?.expectedStage ? normalizeStage(opts.expectedStage) : '';
    const slotKey = opts?.slotKey ? String(opts.slotKey).trim() : '';
    const updateItems = opts?.updateItems === true || expectedStage === 'Warehouse Section Head';

    let diagContext = { mode, expectedStage, slotKey };
    const allowedReqKeys = new Set([
      'reqId', 'numericId', 'rfControlNo', 'date', 'department', 'fundSource', 'requestor',
      'ownerUid', 'purpose', 'currentStage', 'status', 'submittedByRole',
      'items', 'signatories', 'approvalHistory',
      'ris_no', 'risNo', 'stock_result', 'issued_from_stock', 'stock_branch', 'partial_ris',
      'createdAt', 'updatedAt',
    ]);

    try {
      const txResult = await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(reqRef);
        if (!existingSnap.exists()) {
          const actor = getEffectiveAuthUser();
          const isBootstrap = actor?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
          if (!isBootstrap) return false;
          const createPayload = {
            reqId,
            numericId,
            rfControlNo: capStr(req.rf_control_no, 40, `RF-${numericId}`),
            date: capStr(req.date, 40, displayNow().slice(0, 12)),
            department: capStr(req.department, 120, 'Engineering'),
            fundSource: safeStr(req.source_of_fund || req.fundSource || 'General Fund (OPEX)', 120),
            requestor: capStr(req.requestor, 120, 'Staff'),
            ownerUid: req.ownerUid || actor?.uid || '',
            purpose: capStr(req.purpose, 1000, 'Requisition request'),
            currentStage: normalizeStage(req.current_stage),
            status: normalizeStatus(req.status),
            submittedByRole: safeStr(req.submitted_by_role || '', 60),
            items: sanitizeItems(req.items),
            signatories: sanitizeSignatories(req.signatories),
            approvalHistory: sanitizeApprovalHistory(req.approval_history),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          tx.set(reqRef, createPayload);
          return true;
        }

        const live = existingSnap.data() || {};
        const liveStatus = normalizeStatus(live.status);
        const liveStage = normalizeStage(live.currentStage);
        const liveRfNo = live.rfControlNo || req.rf_control_no || reqId;

        if (!PENDING_ACTIONABLE_REQUISITION_STATUSES.has(liveStatus)) {
          const conflictErr = new Error(
            `First-to-Sign Wins: ${liveRfNo} is already ${liveStatus} (${liveStage}). Refreshing your view.`
          );
          conflictErr.isStageConflict = true;
          conflictErr.latestReq = mapRequisitionDocToApp(live);
          throw conflictErr;
        }

        if (expectedStage && liveStage !== expectedStage) {
          const priorActorName = String(
            (slotKey && live.signatories?.[slotKey]?.name) || ''
          ).trim();
          const conflictMsg = priorActorName
            ? `First-to-Sign Wins: ${liveRfNo} was already acted on by ${priorActorName} and moved to ${liveStage}. Refreshing your view.`
            : `First-to-Sign Wins: ${liveRfNo} is already at ${liveStage}. Refreshing your view.`;
          const conflictErr = new Error(conflictMsg);
          conflictErr.isStageConflict = true;
          conflictErr.latestReq = mapRequisitionDocToApp(live);
          throw conflictErr;
        }

        const liveSlot = slotKey ? live.signatories?.[slotKey] : null;
        if (
          mode === 'approve' &&
          liveSlot &&
          liveSlot.status === 'signed' &&
          liveSlot.signature_data_url
        ) {
          const priorActorName = String(liveSlot.name || 'another approver').trim();
          const conflictErr = new Error(
            `First-to-Sign Wins: ${liveRfNo} was already signed by ${priorActorName}. Refreshing your view.`
          );
          conflictErr.isStageConflict = true;
          conflictErr.latestReq = mapRequisitionDocToApp(live);
          throw conflictErr;
        }

        const incomingSigs = sanitizeSignatories(req.signatories);
        const mergedSigs = sanitizeSignatories(live.signatories);
        if (slotKey && incomingSigs[slotKey]) {
          mergedSigs[slotKey] = incomingSigs[slotKey];
        } else if (!slotKey) {
          Object.assign(mergedSigs, incomingSigs);
        }
        if (mode === 'approve' && expectedStage === 'Warehouse Section Head') {
          ['budget_approved', 'checked_by', 'approved_by'].forEach((downKey) => {
            if (incomingSigs[downKey]) {
              mergedSigs[downKey] = incomingSigs[downKey];
            }
          });
        }

        const liveHistory = sanitizeApprovalHistory(live.approvalHistory);
        const newEntries = opts?.historyEntry
          ? sanitizeApprovalHistory([opts.historyEntry])
          : [];
        const mergedHistory = newEntries.length
          ? liveHistory.concat(newEntries).slice(-30)
          : sanitizeApprovalHistory(req.approval_history);

        const updatePayload = {
          items: updateItems ? sanitizeItems(req.items) : sanitizeItems(live.items),
          signatories: mergedSigs,
          approvalHistory: mergedHistory,
          currentStage: normalizeStage(req.current_stage),
          status: normalizeStatus(req.status),
          updatedAt: serverTimestamp(),
        };
        if (mode === 'approve' && expectedStage === 'Warehouse Section Head') {
          if (typeof req.ris_no === 'string' && req.ris_no.trim() && req.ris_no.trim() !== live.ris_no) {
            updatePayload.ris_no = safeStr(req.ris_no.trim(), 40);
          }
          if (typeof req.risNo === 'string' && req.risNo.trim() && req.risNo.trim() !== live.risNo) {
            updatePayload.risNo = safeStr(req.risNo.trim(), 40);
          }
          if (
            typeof req.stock_result === 'string' &&
            ['', 'in_stock', 'partial', 'out_of_stock'].includes(req.stock_result.trim()) &&
            req.stock_result.trim() !== live.stock_result
          ) {
            updatePayload.stock_result = req.stock_result.trim();
          }
          if (typeof req.issued_from_stock === 'boolean' && req.issued_from_stock !== live.issued_from_stock) {
            updatePayload.issued_from_stock = req.issued_from_stock;
          }
          if (typeof req.stock_branch === 'string' && req.stock_branch.trim() && req.stock_branch.trim() !== live.stock_branch) {
            updatePayload.stock_branch = safeStr(req.stock_branch.trim(), 64);
          }
          if (typeof req.partial_ris === 'boolean' && req.partial_ris !== live.partial_ris) {
            updatePayload.partial_ris = req.partial_ris;
          }
        }
        const mergedDoc = Object.assign({}, live, updatePayload);
        const failedChecks = [];
        if (mergedDoc.reqId !== reqId) failedChecks.push('reqIdMatch');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(String(mergedDoc.reqId || ''))) failedChecks.push('reqIdValid');
        if (!(typeof mergedDoc.numericId === 'number' && mergedDoc.numericId >= 1)) failedChecks.push('numericId');
        if (!(typeof mergedDoc.rfControlNo === 'string' && mergedDoc.rfControlNo.length >= 1 && mergedDoc.rfControlNo.length <= 40)) failedChecks.push('rfControlNo');
        if (!(typeof mergedDoc.date === 'string' && mergedDoc.date.length >= 1 && mergedDoc.date.length <= 40)) failedChecks.push('date');
        if (!(typeof mergedDoc.department === 'string' && mergedDoc.department.length >= 1 && mergedDoc.department.length <= 120)) failedChecks.push('dept');
        if (!(typeof mergedDoc.requestor === 'string' && mergedDoc.requestor.length >= 1 && mergedDoc.requestor.length <= 120)) failedChecks.push('requestor');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(String(mergedDoc.ownerUid || ''))) failedChecks.push('ownerUid');
        if (!(typeof mergedDoc.purpose === 'string' && mergedDoc.purpose.length >= 1 && mergedDoc.purpose.length <= 1000)) failedChecks.push('purpose');
        if (!(typeof mergedDoc.submittedByRole === 'string' && mergedDoc.submittedByRole.length <= 60)) failedChecks.push('submittedByRole');
        if (!(Array.isArray(mergedDoc.items) && mergedDoc.items.length <= 50)) failedChecks.push('items');
        if (!(typeof mergedDoc.signatories === 'object' && mergedDoc.signatories !== null && !Array.isArray(mergedDoc.signatories))) failedChecks.push('signatories');
        if (!(Array.isArray(mergedDoc.approvalHistory) && mergedDoc.approvalHistory.length <= 30)) failedChecks.push('approvalHistory');
        if (!(live.createdAt && typeof live.createdAt.toDate === 'function')) failedChecks.push('createdAt');
        if ('stock_result' in mergedDoc && !(typeof mergedDoc.stock_result === 'string' && ['', 'in_stock', 'partial', 'out_of_stock'].includes(mergedDoc.stock_result))) failedChecks.push('stock_result');
        if ('stock_branch' in mergedDoc && !(typeof mergedDoc.stock_branch === 'string' && mergedDoc.stock_branch.length <= 64)) failedChecks.push('stock_branch');
        if ('ris_no' in mergedDoc && !(typeof mergedDoc.ris_no === 'string' && mergedDoc.ris_no.length <= 40)) failedChecks.push('ris_no');
        if ('risNo' in mergedDoc && !(typeof mergedDoc.risNo === 'string' && mergedDoc.risNo.length <= 40)) failedChecks.push('risNo');
        if ('issued_from_stock' in mergedDoc && typeof mergedDoc.issued_from_stock !== 'boolean') failedChecks.push('issued_from_stock');
        if ('partial_ris' in mergedDoc && typeof mergedDoc.partial_ris !== 'boolean') failedChecks.push('partial_ris');
        const missingKeys = [
          'reqId', 'numericId', 'rfControlNo', 'date', 'department', 'requestor',
          'ownerUid', 'purpose', 'currentStage', 'status', 'submittedByRole',
          'items', 'signatories', 'approvalHistory', 'createdAt', 'updatedAt',
        ].filter((k) => !(k in mergedDoc));
        if (missingKeys.length) failedChecks.push(`missing:${missingKeys.join(',')}`);
        const extraKeys = Object.keys(live).filter((k) => !allowedReqKeys.has(k));
        if (extraKeys.length) failedChecks.push(`extra:${extraKeys.join(',')}`);

        diagContext = {
          failedChecks,
          createdAtCtor: live.createdAt?.constructor?.name || typeof live.createdAt,
          liveBytes: (() => { try { return JSON.stringify(mergedDoc).length; } catch { return -1; } })(),
          liveStatus: String(live.status || ''),
          liveStage: String(live.currentStage || ''),
          nextStatus: String(updatePayload.status || ''),
          nextStage: String(updatePayload.currentStage || ''),
          isOwner: Boolean(live.ownerUid && live.ownerUid === getEffectiveAuthUser()?.uid),
        };
        tx.update(reqRef, updatePayload);
        return true;
      });
      return txResult === true;
    } catch (err) {
      if (err?.isStageConflict) {
        throw err;
      }
      const actor = getEffectiveAuthUser();
      const shortErr = {
        errCode: String(err?.code || ''),
        dbId: String(firebaseConfig?.firestoreDatabaseId || '(default)'),
      };
      try {
        if (auth?.currentUser?.getIdTokenResult) {
          const tok = await auth.currentUser.getIdTokenResult(false);
          shortErr.tokVerified = Boolean(tok?.claims?.email_verified === true);
          shortErr.provider = String(tok?.signInProvider || '');
        } else if (actor?.isServerSession) {
          shortErr.tokVerified = true;
          shortErr.provider = 'password';
        }
      } catch (_tErr) {
        shortErr.tokVerified = 'err';
      }
      try {
        if (actor?.uid) {
          const uSnap = await getDoc(doc(db, 'users', actor.uid));
          shortErr.uExists = uSnap.exists();
          if (uSnap.exists()) {
            const ud = uSnap.data() || {};
            shortErr.uRole = ud.role;
            shortErr.uStatus = ud.status;
            shortErr.uRoles = Array.isArray(ud.roles) ? ud.roles : [];
          }
        }
      } catch (_uErr) {
        shortErr.uExists = 'err';
      }
      handleFirestoreError(err, OperationType.UPDATE, path, Object.assign(shortErr, diagContext));
    }
  } else {
    // Check if document exists in Firestore; if it was only local seed, skip remote update cleanly
    let existingSnap = null;
    try {
      existingSnap = await getDoc(doc(db, 'requisitions', reqId));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
    if (!existingSnap.exists()) {
      // Seed record not yet in Firestore — create it if user is Admin, otherwise return cleanly
      const actor = getEffectiveAuthUser();
      const isBootstrap = actor?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      if (!isBootstrap) return false;
      const createPayload = {
        reqId,
        numericId,
        rfControlNo: capStr(req.rf_control_no, 40, `RF-${numericId}`),
        date: capStr(req.date, 40, displayNow().slice(0, 12)),
        department: capStr(req.department, 120, 'Engineering'),
        fundSource: safeStr(req.source_of_fund || req.fundSource || 'General Fund (OPEX)', 120),
        requestor: capStr(req.requestor, 120, 'Staff'),
        ownerUid: req.ownerUid || actor?.uid || '',
        purpose: capStr(req.purpose, 1000, 'Requisition request'),
        currentStage: normalizeStage(req.current_stage),
        status: normalizeStatus(req.status),
        submittedByRole: safeStr(req.submitted_by_role || '', 60),
        items: sanitizeItems(req.items),
        signatories: sanitizeSignatories(req.signatories),
        approvalHistory: sanitizeApprovalHistory(req.approval_history),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'requisitions', reqId), createPayload);
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }

    let updatePayload;
    if (mode === 'cancel') {
      updatePayload = {
        status: 'Cancelled',
        currentStage: 'Cancelled',
        approvalHistory: sanitizeApprovalHistory(req.approval_history),
        updatedAt: serverTimestamp(),
      };
    } else if (mode === 'resubmit') {
      updatePayload = {
        requestor: capStr(req.requestor, 120, 'Staff'),
        department: capStr(req.department, 120, 'Engineering'),
        fundSource: safeStr(req.source_of_fund || req.fundSource || 'General Fund (OPEX)', 120),
        purpose: capStr(req.purpose, 1000, 'Requisition request'),
        items: sanitizeItems(req.items),
        signatories: sanitizeSignatories(req.signatories),
        approvalHistory: sanitizeApprovalHistory(req.approval_history),
        currentStage: normalizeStage(req.current_stage || 'Department Head'),
        status: normalizeStatus(req.status || 'Pending Approval'),
        updatedAt: serverTimestamp(),
      };
    } else {
      updatePayload = {
        items: sanitizeItems(req.items),
        signatories: sanitizeSignatories(req.signatories),
        approvalHistory: sanitizeApprovalHistory(req.approval_history),
        currentStage: normalizeStage(req.current_stage),
        status: normalizeStatus(req.status),
        updatedAt: serverTimestamp(),
      };
    }
    try {
      await updateDoc(doc(db, 'requisitions', reqId), updatePayload);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
  return false;
}

async function createSignatureChangeRequest(req) {
  await readyPromise;
  if (!isSignedInVerified() || !req) return false;
  const numericId = Number(req.id) || Date.now();
  const requestId = `sigreq_${numericId}`;
  const path = `signature_change_requests/${requestId}`;
  const payload = {
    requestId,
    numericId,
    ownerUid: getEffectiveAuthUser()?.uid || '',
    roleKey: capStr(req.roleKey, 60, 'Requestor'),
    approverName: capStr(req.approverName, 120, 'Staff'),
    role: capStr(req.role || req.roleKey, 60, 'Requestor'),
    department: capStr(req.department, 120, 'Administration'),
    currentSignature: safeStr(req.currentSignature || '', 250000),
    proposedName: safeStr(req.proposedName || '', 120),
    proposedSignature: capStr(req.proposedSignature, 250000, 'data:image/png;base64,'),
    reason: capStr(req.reason, 500, 'Signature update requested'),
    status: 'pending',
    submittedAt: capStr(req.submittedAt, 64, displayNow()),
    reviewedAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'signature_change_requests', requestId), payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return false;
}

async function reviewSignatureChangeRequest(numericId, status, reviewedAt) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const requestId = `sigreq_${Number(numericId)}`;
  const path = `signature_change_requests/${requestId}`;
  try {
    const snap = await getDoc(doc(db, 'signature_change_requests', requestId));
    if (!snap.exists()) return false;
    await updateDoc(doc(db, 'signature_change_requests', requestId), {
      status: status === 'approved' ? 'approved' : 'rejected',
      reviewedAt: capStr(reviewedAt, 64, displayNow()),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function createRoleRequest(req = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !req) return { ok: false, error: 'Please sign in first.' };
  const requestedRole = String(req.requestedRole || '').trim();
  if (!requestedRole || requestedRole === 'Admin' || !VALID_SECONDARY_ROLES.has(requestedRole)) {
    return { ok: false, error: 'Please select a valid role to request.' };
  }
  const numericId = Number(req.id) || Date.now();
  const randSuffix = Math.random().toString(36).slice(2, 6);
  const requestId = `rolereq_${numericId}_${randSuffix}`;
  const path = `role_requests/${requestId}`;
  const currentRoles = normalizeUserRolesList({
    roles: Array.isArray(req.currentRoles) ? req.currentRoles : null,
    role: req.currentRole || '',
    secondaryRole: req.currentSecondaryRole || '',
    allowAdmin: true,
  });
  const payload = {
    requestId,
    numericId,
    ownerUid: getEffectiveAuthUser()?.uid || '',
    userName: capStr(req.userName || getEffectiveAuthUser()?.displayName || getEffectiveAuthUser()?.email, 120, 'Staff'),
    userEmail: capStr(req.userEmail || getEffectiveAuthUser()?.email, 200, 'user@leyeco.org').toLowerCase(),
    department: safeStr(req.department || '', 120),
    currentRoles,
    requestedRole,
    reason: safeStr(req.reason || 'Requesting additional system role.', 500),
    status: 'pending',
    adminNote: '',
    submittedAt: capStr(req.submittedAt, 64, displayNow()),
    reviewedAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'role_requests', requestId), payload);
    return { ok: true, requestId, request: mapRoleRequestDocToApp(payload) };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    return { ok: false, error: 'Unable to submit role request right now.' };
  }
}

async function fetchRoleRequests({ isAdminView = false } = {}) {
  await readyPromise;
  if (!isSignedInVerified()) return [];
  const uid = getEffectiveAuthUser()?.uid || '';
  try {
    const q = isAdminView
      ? query(collection(db, 'role_requests'), limit(80))
      : query(collection(db, 'role_requests'), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapRoleRequestDocToApp(d.data()))
      .sort((a, b) => Number(b.id) - Number(a.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'role_requests');
    return [];
  }
}

async function reviewRoleRequest(requestId, status, adminNote = '') {
  await readyPromise;
  if (!isSignedInVerified() || !requestId) return { ok: false, error: 'Invalid request.' };
  const cleanId = String(requestId).trim();
  const nextStatus = status === 'approved' ? 'approved' : 'rejected';
  const reqPath = `role_requests/${cleanId}`;
  try {
    const reqRef = doc(db, 'role_requests', cleanId);
    const reqSnap = await getDoc(reqRef);
    if (!reqSnap.exists()) return { ok: false, error: 'Role request not found.' };
    const reqData = reqSnap.data() || {};
    if (String(reqData.status || '') !== 'pending') {
      return { ok: false, error: 'This role request has already been reviewed.' };
    }

    const reviewedAt = displayNow();
    await updateDoc(reqRef, {
      status: nextStatus,
      adminNote: safeStr(adminNote || '', 300),
      reviewedAt,
      updatedAt: serverTimestamp(),
    });

    if (nextStatus === 'approved' && reqData.ownerUid && reqData.requestedRole) {
      const userRef = doc(db, 'users', reqData.ownerUid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        const uData = userSnap.data() || {};
        const existingRoles = Array.isArray(uData.roles) && uData.roles.length
          ? uData.roles
          : [uData.role, uData.secondaryRole].filter(Boolean);
        const nextRoles = normalizeUserRolesList({
          roles: [...existingRoles, reqData.requestedRole],
          allowAdmin: true,
        });
        const nextPrimary = nextRoles[0] || uData.role || '';
        const nextSecondary =
          nextRoles[1] && VALID_SECONDARY_ROLES.has(nextRoles[1]) ? nextRoles[1] : '';
        await updateDoc(userRef, {
          role: nextPrimary,
          secondaryRole: nextSecondary,
          roles: nextRoles,
          updatedAt: serverTimestamp(),
        });
      }
    }
    return {
      ok: true,
      status: nextStatus,
      request: mapRoleRequestDocToApp({ ...reqData, status: nextStatus, adminNote, reviewedAt }),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, reqPath);
    return { ok: false, error: 'Unable to update role request in Firebase.' };
  }
}

async function deleteRoleRequest(requestId) {
  await readyPromise;
  if (!isSignedInVerified() || !requestId) return false;
  const cleanId = String(requestId).trim();
  const reqPath = `role_requests/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'role_requests', cleanId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, reqPath);
    return false;
  }
}

async function createSignatureHistory(entry) {
  await readyPromise;
  if (!isSignedInVerified() || !entry) return false;
  const numericId = Number(entry.id) || Date.now();
  const historyId = `sighist_${numericId}`;
  const path = `signature_history/${historyId}`;
  const docRef = doc(db, 'signature_history', historyId);
  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) return true;
  } catch (_err) {
    // Proceed to create when document does not exist
  }
  const rawSigUrl = String(entry.signatureDataUrl || '').trim();
  if (!rawSigUrl || rawSigUrl.length > 250000) {
    console.warn('[Signature History] Skipping invalid or oversized signatureDataUrl:', rawSigUrl.length);
    return false;
  }
  const explicitOwnerUid = sanitizeOptionalUid(entry.ownerUid);
  if (!explicitOwnerUid && entry.skipAdminUidFallback) {
    console.warn('[Signature History] Skipping cloud history write without resolved ownerUid for:', entry.approverName || entry.roleKey);
    return false;
  }
  const resolvedOwnerUid = explicitOwnerUid || getEffectiveAuthUser()?.uid || '';
  const payload = {
    historyId,
    numericId,
    ownerUid: resolvedOwnerUid,
    roleKey: capStr(entry.roleKey, 60, 'Requestor'),
    approverName: capStr(entry.approverName, 120, 'Staff'),
    role: capStr(entry.role || entry.roleKey, 60, 'Requestor'),
    department: capStr(entry.department, 120, 'Administration'),
    signatureDataUrl: rawSigUrl,
    status: entry.status === 'Archived' ? 'Archived' : 'Active',
    reason: capStr(entry.reason, 500, 'Registered Official Signature'),
    timestamp: capStr(entry.timestamp, 64, displayNow()),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(docRef, payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return false;
}

const inFlightSignatureArchiveIds = new Set();

async function archiveUserSignatureHistory({ ownerUid = '', roleKey = '', keepNumericId = 0 } = {}) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const cleanUid = sanitizeOptionalUid(ownerUid);
  const cleanRole = String(roleKey || '').trim().toLowerCase();
  if (!cleanUid && !cleanRole) return false;
  try {
    const shSnap = await getDocs(
      query(collection(db, 'signature_history'), orderBy('numericId', 'desc'), limit(150))
    );
    const updates = [];
    shSnap.docs.forEach((d) => {
      const data = d.data() || {};
      if (data.status !== 'Active') return;
      if (keepNumericId && Number(data.numericId) === Number(keepNumericId)) return;
      const matchesUid = Boolean(cleanUid && data.ownerUid && String(data.ownerUid) === cleanUid);
      const matchesRole = Boolean(!cleanUid && cleanRole && String(data.roleKey || '').trim().toLowerCase() === cleanRole);
      if (!matchesUid && !matchesRole) return;
      if (inFlightSignatureArchiveIds.has(d.id)) return;
      inFlightSignatureArchiveIds.add(d.id);
      updates.push(
        runTransaction(db, async (tx) => {
          const freshSnap = await tx.get(d.ref);
          if (!freshSnap.exists()) return false;
          const freshData = freshSnap.data() || {};
          if (freshData.status !== 'Active') return false;
          if (keepNumericId && Number(freshData.numericId) === Number(keepNumericId)) return false;
          tx.update(d.ref, {
            status: 'Archived',
            updatedAt: serverTimestamp(),
          });
          return true;
        })
          .catch(async (err) => {
            const errCode = String(err?.code || '').toLowerCase();
            if (errCode === 'not-found') return false;
            if (errCode === 'permission-denied') {
              try {
                const verifySnap = await getDocFromServer(d.ref);
                if (!verifySnap.exists() || verifySnap.data()?.status === 'Archived') {
                  return false;
                }
              } catch (_verifyErr) {
                // Fall through to structured error logger below
              }
            }
            handleFirestoreError(err, OperationType.UPDATE, `signature_history/${d.id}`);
          })
          .finally(() => {
            inFlightSignatureArchiveIds.delete(d.id);
          })
      );
    });
    if (updates.length) {
      await Promise.allSettled(updates);
    }
    return true;
  } catch (err) {
    const errCode = String(err?.code || '').toLowerCase();
    if (errCode === 'permission-denied') {
      console.warn('[Signature History] Skipping archive list: admin permission required.');
      return false;
    }
    handleFirestoreError(err, OperationType.LIST, 'signature_history');
  }
  return false;
}

const VALID_LOGIN_STATUSES = new Set(['Success', 'Verified', 'Pending']);

async function recordLoginEvent(evt = {}) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const actor = getEffectiveAuthUser();
  const uid = actor?.uid || '';
  const authEmail = String(actor?.email || '').trim().toLowerCase();
  const isBootstrap = authEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const targetEmail = isBootstrap
    ? String(evt.email || authEmail).trim().toLowerCase()
    : authEmail;
  if (!targetEmail || targetEmail.length < 3) return false;
  const numericId = Number(evt.id) || Date.now();
  const randSuffix = Math.floor(Math.random() * 10000);
  const eventId = `login_${numericId}_${randSuffix}`;
  const path = `login_history/${eventId}`;
  const rawStatus = String(evt.status || 'Success').trim();
  const statusVal = VALID_LOGIN_STATUSES.has(rawStatus) ? rawStatus : 'Success';
  const payload = {
    eventId,
    numericId,
    ownerUid: uid,
    fullName: capStr(evt.full_name || evt.fullName || actor?.displayName || targetEmail, 120, 'Staff User'),
    email: capStr(targetEmail, 200, targetEmail),
    role: safeStr(evt.role || '', 60),
    department: safeStr(evt.department || '', 120),
    method: capStr(evt.method || 'Google Sign-In', 80, 'Google Sign-In'),
    status: statusVal,
    timestamp: capStr(evt.timestamp || displayNow(), 64, displayNow()),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'login_history', eventId), payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return false;
}

async function fetchLoginHistory() {
  await readyPromise;
  if (!isSignedInVerified()) return [];
  try {
    const lhQuery = query(collection(db, 'login_history'), orderBy('numericId', 'desc'), limit(120));
    const snap = await getDocs(lhQuery);
    return snap.docs.map((d) => mapLoginHistoryDocToApp(d.data(), d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'login_history');
  }
  return [];
}

async function deleteLoginHistoryEvent(entry = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return false;
  const directIds = Array.from(
    new Set(
      [entry.docId, entry.eventId]
        .map((v) => String(v || '').trim())
        .filter((v) => v && /^[a-zA-Z0-9_-]{1,128}$/.test(v))
    )
  );
  const targetNumericId = Number(entry.id ?? entry.numericId);
  const targetEmail = String(entry.email || '').trim().toLowerCase();
  const targetTs = String(entry.timestamp || entry.created_at || '').trim();
  const targetMethod = String(entry.method || '').trim().toLowerCase();

  try {
    const refsToDelete = new Map();
    directIds.forEach((docId) => {
      refsToDelete.set(docId, doc(db, 'login_history', docId));
    });

    if (Number.isFinite(targetNumericId) && targetNumericId > 0) {
      const qByNum = query(
        collection(db, 'login_history'),
        where('numericId', '==', targetNumericId),
        limit(20)
      );
      const snapNum = await getDocs(qByNum).catch(() => null);
      if (snapNum && !snapNum.empty) {
        snapNum.docs.forEach((d) => {
          const data = d.data() || {};
          const dEmail = String(data.email || '').trim().toLowerCase();
          if (!targetEmail || !dEmail || dEmail === targetEmail) {
            refsToDelete.set(d.id, d.ref);
          }
        });
      }
    }

    if (!refsToDelete.size && targetEmail) {
      const qByEmail = query(
        collection(db, 'login_history'),
        where('email', '==', targetEmail),
        limit(50)
      );
      const snapEm = await getDocs(qByEmail).catch(() => null);
      if (snapEm && !snapEm.empty) {
        snapEm.docs.forEach((d) => {
          const data = d.data() || {};
          const dTs = String(data.timestamp || '').trim();
          const dMethod = String(data.method || '').trim().toLowerCase();
          if (targetTs && dTs === targetTs && (!targetMethod || dMethod === targetMethod)) {
            refsToDelete.set(d.id, d.ref);
          }
        });
      }
    }

    if (refsToDelete.size) {
      await Promise.all(Array.from(refsToDelete.values()).map((ref) => deleteDoc(ref)));
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `login_history/${directIds[0] || targetNumericId || 'event'}`);
    return false;
  }
}

async function deleteRequisitionByAdmin(entry = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return false;
  const targetNumericId = Number(entry.id ?? entry.numericId);
  const hasNumId = Number.isFinite(targetNumericId) && targetNumericId > 0;
  const targetRfNo = String(entry.rf_control_no || entry.rfControlNo || '').trim();
  const directIds = Array.from(
    new Set(
      [entry.docId, entry.reqId, hasNumId ? `req_${targetNumericId}` : '']
        .map((v) => String(v || '').trim())
        .filter((v) => v && /^[a-zA-Z0-9_-]{1,128}$/.test(v))
    )
  );
  if (!directIds.length && !hasNumId && !targetRfNo) return false;

  const targetPath = `requisitions/${directIds[0] || targetRfNo || 'unknown'}`;
  try {
    const reqRefs = new Map();
    directIds.forEach((docId) => {
      reqRefs.set(docId, doc(db, 'requisitions', docId));
    });

    if (hasNumId) {
      const qByNum = query(
        collection(db, 'requisitions'),
        where('numericId', '==', targetNumericId),
        limit(20)
      );
      const snapNum = await getDocs(qByNum).catch(() => null);
      snapNum?.docs?.forEach((d) => reqRefs.set(d.id, d.ref));
    }

    if (targetRfNo) {
      const qByRf = query(
        collection(db, 'requisitions'),
        where('rfControlNo', '==', targetRfNo),
        limit(20)
      );
      const snapRf = await getDocs(qByRf).catch(() => null);
      snapRf?.docs?.forEach((d) => reqRefs.set(d.id, d.ref));
    }

    if (reqRefs.size) {
      await Promise.all(Array.from(reqRefs.values()).map((ref) => deleteDoc(ref)));
    }

    // Cascade-clean linked POs, BAC Abstracts, and Notifications referencing this requisition
    const linkedDeletes = [];
    if (targetRfNo) {
      const poIdDirect = buildPoDocId(targetRfNo, hasNumId ? targetNumericId : Date.now());
      if (/^[a-zA-Z0-9_-]{1,128}$/.test(poIdDirect)) {
        linkedDeletes.push(deleteDoc(doc(db, 'purchase_orders', poIdDirect)).catch(() => {}));
      }
      const aocIdDirect = buildBacAbstractDocId(targetRfNo, hasNumId ? targetNumericId : Date.now());
      if (/^[a-zA-Z0-9_-]{1,128}$/.test(aocIdDirect)) {
        linkedDeletes.push(deleteDoc(doc(db, 'bac_abstracts', aocIdDirect)).catch(() => {}));
      }
      linkedDeletes.push(
        getDocs(query(collection(db, 'purchase_orders'), where('reqNo', '==', targetRfNo), limit(30)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
      linkedDeletes.push(
        getDocs(query(collection(db, 'bac_abstracts'), where('reqNo', '==', targetRfNo), limit(30)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
      linkedDeletes.push(
        getDocs(query(collection(db, 'notifications'), where('ref', '==', targetRfNo), limit(80)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
    }
    if (hasNumId) {
      linkedDeletes.push(
        getDocs(query(collection(db, 'purchase_orders'), where('reqId', '==', targetNumericId), limit(30)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
      linkedDeletes.push(
        getDocs(query(collection(db, 'bac_abstracts'), where('reqId', '==', targetNumericId), limit(30)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
      linkedDeletes.push(
        getDocs(query(collection(db, 'notifications'), where('ref', '==', String(targetNumericId)), limit(50)))
          .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
          .catch(() => {})
      );
    }
    if (linkedDeletes.length) {
      await Promise.allSettled(linkedDeletes);
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, targetPath);
    return false;
  }
}

async function deleteLoginHistoryBatch(entries = []) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return { ok: false, deleted: 0 };
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (!list.length) return { ok: true, deleted: 0 };
  let deleted = 0;
  for (let i = 0; i < list.length; i += 8) {
    const chunk = list.slice(i, i + 8);
    const results = await Promise.allSettled(chunk.map((item) => deleteLoginHistoryEvent(item)));
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) deleted += 1;
    });
  }
  return { ok: deleted > 0, deleted };
}

async function deleteRequisitionsByAdminBatch(entries = []) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return { ok: false, deleted: 0 };
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (!list.length) return { ok: true, deleted: 0 };
  let deleted = 0;
  for (let i = 0; i < list.length; i += 6) {
    const chunk = list.slice(i, i + 6);
    const results = await Promise.allSettled(chunk.map((item) => deleteRequisitionByAdmin(item)));
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) deleted += 1;
    });
  }
  return { ok: deleted > 0, deleted };
}

async function deleteSignatureChangeRequest(entry = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return false;
  const targetNumericId = Number(entry.id ?? entry.numericId);
  const hasNumId = Number.isFinite(targetNumericId) && targetNumericId > 0;
  const directIds = Array.from(
    new Set(
      [entry.requestId, entry.docId, hasNumId ? `sigreq_${targetNumericId}` : '']
        .map((v) => String(v || '').trim())
        .filter((v) => v && /^[a-zA-Z0-9_-]{1,128}$/.test(v))
    )
  );
  if (!directIds.length && !hasNumId) return false;
  const targetPath = `signature_change_requests/${directIds[0] || targetNumericId}`;

  try {
    const refs = new Map();
    directIds.forEach((idStr) => {
      refs.set(idStr, doc(db, 'signature_change_requests', idStr));
    });
    if (hasNumId) {
      const snapNum = await getDocs(
        query(collection(db, 'signature_change_requests'), where('numericId', '==', targetNumericId), limit(15))
      ).catch(() => null);
      snapNum?.docs?.forEach((d) => refs.set(d.id, d.ref));
    }
    if (refs.size) {
      await Promise.all(Array.from(refs.values()).map((ref) => deleteDoc(ref)));
    }
    if (hasNumId) {
      await getDocs(
        query(collection(db, 'notifications'), where('ref', '==', String(targetNumericId)), limit(40))
      )
        .then((snap) => Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref))))
        .catch(() => {});
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, targetPath);
    return false;
  }
}

async function deleteSignatureChangeRequestsBatch(entries = []) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return { ok: false, deleted: 0 };
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (!list.length) return { ok: true, deleted: 0 };
  let deleted = 0;
  for (let i = 0; i < list.length; i += 8) {
    const chunk = list.slice(i, i + 8);
    const results = await Promise.allSettled(chunk.map((item) => deleteSignatureChangeRequest(item)));
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) deleted += 1;
    });
  }
  return { ok: deleted > 0, deleted };
}

async function deleteSignatureHistoryRecord(entry = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return false;
  const targetNumericId = Number(entry.id ?? entry.numericId);
  const hasNumId = Number.isFinite(targetNumericId) && targetNumericId > 0;
  const ownerUid = sanitizeOptionalUid(entry.ownerUid || entry.uid);
  const roleKey = String(entry.roleKey || entry.role || '').trim();
  const sigUrl = String(entry.signatureDataUrl || '').trim();
  const approverNameLower = String(entry.approverName || entry.fullName || '').trim().toLowerCase();
  const clearActiveSignature = Boolean(entry.clearActiveSignature || entry.status === 'Active');

  const directIds = Array.from(
    new Set(
      [entry.historyId, entry.docId, hasNumId ? `sighist_${targetNumericId}` : '']
        .map((v) => String(v || '').trim())
        .filter((v) => v && /^[a-zA-Z0-9_-]{1,128}$/.test(v))
    )
  );
  const targetPath = `signature_history/${directIds[0] || targetNumericId || ownerUid || 'entry'}`;

  try {
    const refs = new Map();
    directIds.forEach((idStr) => {
      refs.set(idStr, doc(db, 'signature_history', idStr));
    });
    if (hasNumId) {
      const snapNum = await getDocs(
        query(collection(db, 'signature_history'), where('numericId', '==', targetNumericId), limit(15))
      ).catch(() => null);
      snapNum?.docs?.forEach((d) => refs.set(d.id, d.ref));
    }
    if (sigUrl && (ownerUid || approverNameLower)) {
      const snapRecent = await getDocs(
        query(collection(db, 'signature_history'), orderBy('numericId', 'desc'), limit(150))
      ).catch(() => null);
      snapRecent?.docs?.forEach((d) => {
        const data = d.data() || {};
        if (String(data.signatureDataUrl || '').trim() !== sigUrl) return;
        const dUid = String(data.ownerUid || '').trim();
        const dName = String(data.approverName || '').trim().toLowerCase();
        if ((ownerUid && dUid === ownerUid) || (approverNameLower && dName === approverNameLower)) {
          refs.set(d.id, d.ref);
        }
      });
    }

    if (refs.size) {
      await Promise.all(Array.from(refs.values()).map((ref) => deleteDoc(ref)));
    }

    if (clearActiveSignature) {
      if (ownerUid) {
        try {
          const userSigRef = doc(db, 'user_signatures', ownerUid);
          const userSigSnap = await getDoc(userSigRef);
          if (userSigSnap.exists()) {
            const uData = userSigSnap.data() || {};
            if (!sigUrl || String(uData.specimenSignature || '').trim() === sigUrl) {
              await deleteDoc(userSigRef);
            }
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `user_signatures/${ownerUid}`);
        }
      }

      const slug = ROLE_TO_PROFILE_SLUG[roleKey] || ROLE_TO_PROFILE_SLUG[CANONICAL_ROLE_KEY[roleKey] || ''] || '';
      if (slug) {
        try {
          const profRef = doc(db, 'approver_profiles', slug);
          const profSnap = await getDoc(profRef);
          if (profSnap.exists()) {
            const pData = profSnap.data() || {};
            const pSig = String(pData.specimenSignature || '').trim();
            const pName = String(pData.fullName || '').trim().toLowerCase();
            if ((sigUrl && pSig === sigUrl) || (!sigUrl && approverNameLower && pName === approverNameLower)) {
              await deleteDoc(profRef);
            }
          }
        } catch (_err) {
          // Non-fatal if approver profile cannot be cleared
        }
      }
    }

    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, targetPath);
    return false;
  }
}

async function deleteSignatureHistoryBatch(entries = []) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return { ok: false, deleted: 0 };
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (!list.length) return { ok: true, deleted: 0 };
  let deleted = 0;
  for (let i = 0; i < list.length; i += 6) {
    const chunk = list.slice(i, i + 6);
    const results = await Promise.allSettled(chunk.map((item) => deleteSignatureHistoryRecord(item)));
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) deleted += 1;
    });
  }
  return { ok: deleted > 0, deleted };
}

let lastGeneratedNotifId = 0;

function nextUniqueNotifNumericId(preferredId) {
  const pref = Number(preferredId);
  if (Number.isFinite(pref) && pref >= 1 && pref !== lastGeneratedNotifId) {
    lastGeneratedNotifId = Math.max(lastGeneratedNotifId, pref);
    return pref;
  }
  const nowBase = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  lastGeneratedNotifId = nowBase > lastGeneratedNotifId ? nowBase : lastGeneratedNotifId + 1;
  return lastGeneratedNotifId;
}

function resolveNewNotifDocId(item, numericId) {
  const explicit = String(item?.notifId || '').trim();
  if (explicit && /^notif_[a-zA-Z0-9_-]{1,120}$/.test(explicit)) {
    return explicit;
  }
  const uidTail = String(getEffectiveAuthUser()?.uid || 'u').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4) || 'u';
  const randTail = Math.random().toString(36).slice(2, 7);
  return `notif_${numericId}_${uidTail}_${randTail}`;
}

async function createNotification(item) {
  await readyPromise;
  if (!isSignedInVerified() || !item) return false;
  const numericId = nextUniqueNotifNumericId(item.id);
  const notifId = resolveNewNotifDocId(item, numericId);
  const path = `notifications/${notifId}`;
  const typeVal = VALID_NOTIF_TYPES.has(String(item.type || '')) ? String(item.type) : 'info';
  const payload = {
    notifId,
    numericId,
    targetRole: capStr(item.targetRole || 'All', 60, 'All'),
    targetUid: safeStr(item.targetUid || '', 128),
    createdByUid: getEffectiveAuthUser()?.uid || '',
    title: capStr(item.title, 160, 'Notification'),
    message: capStr(item.message, 600, 'System notification'),
    type: typeVal,
    ref: safeStr(item.ref || '', 120),
    timestamp: capStr(item.timestamp, 64, displayNow()),
    read: false,
    readAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'notifications', notifId), payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return false;
}

const ONE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;

async function determineCloudLoginGreetingMode(uid, fallbackLastLoginAt = null) {
  await readyPromise;
  let lastLoginMs = 0;
  if (isSignedInVerified() && uid) {
    try {
      const q = query(
        collection(db, 'login_history'),
        where('ownerUid', '==', uid),
        limit(50)
      );
      const snap = await getDocs(q);
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const fromCreated =
          typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0;
        const fromNum = Number(data.numericId) || 0;
        const ts = fromCreated || fromNum;
        if (ts > lastLoginMs) lastLoginMs = ts;
      });
    } catch (_err) {
      // Fall back to user last_login_at below
    }
  }
  if (!lastLoginMs && fallbackLastLoginAt) {
    const parsed = Date.parse(fallbackLastLoginAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      lastLoginMs = parsed;
    }
  }
  if (!lastLoginMs) return 'first_login';
  if (Date.now() - lastLoginMs >= ONE_MONTH_MS) return 'welcome_back';
  return 'none';
}

async function determineCloudSignatureActivationMode(uid, isFirstSetup = false) {
  await readyPromise;
  if (isFirstSetup) return 'first_activation';
  let lastSigMs = 0;
  if (isSignedInVerified() && uid) {
    try {
      const q = query(
        collection(db, 'login_history'),
        where('ownerUid', '==', uid),
        limit(50)
      );
      const snap = await getDocs(q);
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const methodLower = String(data.method || '').toLowerCase();
        const statusLower = String(data.status || '').toLowerCase();
        if (statusLower !== 'verified' && !methodLower.includes('signature')) return;
        const fromCreated =
          typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0;
        const fromNum = Number(data.numericId) || 0;
        const ts = fromCreated || fromNum;
        if (ts > lastSigMs) lastSigMs = ts;
      });
    } catch (_err) {
      // Fallback handled by server/local history
    }
  }
  if (!lastSigMs) return 'none';
  if (Date.now() - lastSigMs >= ONE_MONTH_MS) return 'welcome_back';
  return 'none';
}

async function recordLoginNotifications(appUser, method = 'Google Sign-In', greetingMode = 'none') {
  await readyPromise;
  if (!isSignedInVerified() || !appUser) return false;
  if (greetingMode !== 'first_login' && greetingMode !== 'welcome_back') {
    return true;
  }
  const actor = getEffectiveAuthUser();
  const uid = actor?.uid || '';
  const displayName = capStr(appUser.full_name || appUser.email || 'Staff User', 120, 'Staff User');
  const displayRole = capStr(appUser.role || 'Staff', 60, 'Staff');
  const email = safeStr(appUser.email || actor?.email || '', 120).toLowerCase();
  const isFirst = greetingMode === 'first_login';
  const title = isFirst
    ? 'Welcome to Requisition System!'
    : `Welcome back, ${displayName}!`;
  const message = isFirst
    ? `Welcome to the Requisition System, ${displayName} (${displayRole})! Your account is ready to use.`
    : `Welcome back to the Requisition System, ${displayName} (${displayRole})! It has been over a month since your last sign-in.`;

  await createNotification({
    targetRole: 'User',
    targetUid: uid,
    title,
    message,
    type: 'info',
    ref: email,
  }).catch(() => false);
  return true;
}

async function dismissRegistrationNotificationsForEmail(email) {
  await readyPromise;
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isSignedInVerified() || !cleanEmail) return false;
  try {
    const q = query(
      collection(db, 'notifications'),
      where('targetRole', '==', 'Admin'),
      limit(150)
    );
    const snap = await getDocs(q);
    const toRemove = snap.docs.filter((d) => {
      const data = d.data() || {};
      const titleLower = String(data.title || '').toLowerCase();
      const refLower = String(data.ref || '').trim().toLowerCase();
      return refLower === cleanEmail && (titleLower.includes('registration') || titleLower.includes('new account'));
    });
    if (toRemove.length) {
      await Promise.allSettled(toRemove.map((d) => deleteDoc(d.ref)));
    }
    return true;
  } catch (_err) {
    return false;
  }
}

async function dismissNotificationsByRef(ref, options = {}) {
  await readyPromise;
  const cleanRef = String(ref || '').trim().toLowerCase();
  if (!isSignedInVerified() || !cleanRef) return false;
  const uid = getEffectiveAuthUser()?.uid || '';
  const targetRoleList = Array.from(
    new Set(
      [
        ...(Array.isArray(options.targetRoles) ? options.targetRoles : []),
        ...(options.targetRole ? [options.targetRole] : []),
      ]
        .map((r) => String(r || '').trim())
        .filter(Boolean)
    )
  );
  const ownCreatedOnly = Boolean(options.ownCreatedOnly);
  const ownTargetOnly = Boolean(options.ownTargetOnly);
  const titleTerms = (Array.isArray(options.titleIncludes) ? options.titleIncludes : options.titleIncludes ? [options.titleIncludes] : [])
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);

  const queries = [];
  if (ownCreatedOnly) {
    queries.push(query(collection(db, 'notifications'), where('createdByUid', '==', uid), limit(150)));
  }
  if (ownTargetOnly) {
    queries.push(query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(150)));
  }
  targetRoleList.forEach((roleName) => {
    queries.push(query(collection(db, 'notifications'), where('targetRole', '==', roleName), limit(150)));
  });
  if (!queries.length) {
    queries.push(query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(150)));
  }

  try {
    const snaps = await Promise.allSettled(queries.map((q) => getDocs(q)));
    const refsToDelete = new Map();
    snaps.forEach((res) => {
      if (res.status !== 'fulfilled' || !res.value) return;
      res.value.docs.forEach((d) => {
        const data = d.data() || {};
        const docRef = String(data.ref || '').trim().toLowerCase();
        if (docRef !== cleanRef) return;
        if (titleTerms.length) {
          const titleLower = String(data.title || '').toLowerCase();
          if (!titleTerms.some((term) => titleLower.includes(term))) return;
        }
        refsToDelete.set(d.id, d.ref);
      });
    });
    if (refsToDelete.size) {
      await Promise.allSettled(Array.from(refsToDelete.values()).map((r) => deleteDoc(r)));
    }
    return true;
  } catch (_err) {
    return false;
  }
}

async function resolveNotificationDocRef(idOrNotifId) {
  const raw = String(idOrNotifId || '').trim();
  if (raw && /^notif_[a-zA-Z0-9_-]{1,120}$/.test(raw)) {
    const directRef = doc(db, 'notifications', raw);
    const snap = await getDoc(directRef);
    if (snap.exists()) return directRef;
    return null;
  }
  const num = Number(idOrNotifId);
  if (!Number.isFinite(num) || num <= 0) return null;
  const legacyRef = doc(db, 'notifications', `notif_${num}`);
  const legacySnap = await getDoc(legacyRef).catch(() => null);
  if (legacySnap && legacySnap.exists()) return legacyRef;
  const actor = getEffectiveAuthUser();
  const uid = actor?.uid || '';
  const isBootstrapAdmin = String(actor?.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  if (isBootstrapAdmin) {
    const q = query(collection(db, 'notifications'), where('numericId', '==', num), limit(1));
    const qSnap = await getDocs(q).catch(() => null);
    if (qSnap && !qSnap.empty) return qSnap.docs[0].ref;
  } else if (uid) {
    const q = query(
      collection(db, 'notifications'),
      where('targetUid', '==', uid),
      where('numericId', '==', num),
      limit(1)
    );
    const qSnap = await getDocs(q).catch(() => null);
    if (qSnap && !qSnap.empty) return qSnap.docs[0].ref;
  }
  return null;
}

async function markNotificationRead(numericIdOrNotifId, readAt) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const path = `notifications/${String(numericIdOrNotifId || 'unknown')}`;
  try {
    const targetRef = await resolveNotificationDocRef(numericIdOrNotifId);
    if (!targetRef) return false;
    await updateDoc(targetRef, {
      read: true,
      readAt: capStr(readAt, 64, displayNow()),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function deleteNotification(numericIdOrNotifId) {
  await readyPromise;
  if (!isSignedInVerified()) return false;
  const path = `notifications/${String(numericIdOrNotifId || 'unknown')}`;
  try {
    const targetRef = await resolveNotificationDocRef(numericIdOrNotifId);
    if (!targetRef) return false;
    await deleteDoc(targetRef);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
  return false;
}

/* ---------------------------------------------------------------------------
 * Purchase Orders (Canvasing Live PO Sync)
 * ------------------------------------------------------------------------ */
function buildPoDocId(reqNo, fallbackId = 0) {
  const cleaned = String(reqNo || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const raw = cleaned ? `po_${cleaned}` : `po_${Number(fallbackId) || Date.now()}`;
  return raw.slice(0, 128);
}

function normalizePoStatus(status) {
  const val = String(status || '').trim();
  return VALID_PO_STATUSES.has(val) ? val : 'Canvassing Draft';
}

function sanitizePoItemOverrides(overrides) {
  const out = {};
  if (!overrides || typeof overrides !== 'object') return out;
  const keys = Object.keys(overrides).slice(0, 50);
  keys.forEach((k) => {
    const cleanKey = safeStr(k, 16);
    const src = overrides[k];
    if (!cleanKey || !src || typeof src !== 'object') return;
    const entry = {};
    if (src.sourceOfFund !== undefined) entry.sourceOfFund = safeStr(src.sourceOfFund, 120);
    if (src.brand !== undefined) entry.brand = safeStr(src.brand, 120);
    if (src.unitPrice !== undefined) {
      if (src.unitPrice === '') {
        entry.unitPrice = '';
      } else {
        const n = Number(src.unitPrice);
        entry.unitPrice = Number.isFinite(n) ? n : 0;
      }
    }
    out[cleanKey] = entry;
  });
  return out;
}

function sanitizePoExtraItems(extraItems) {
  if (!Array.isArray(extraItems)) return [];
  return extraItems.slice(0, 50).map((ex) => {
    const src = ex && typeof ex === 'object' ? ex : {};
    const qtyVal = src.qty === '' || src.qty === undefined || src.qty === null
      ? ''
      : (Number.isFinite(Number(src.qty)) ? Number(src.qty) : '');
    const priceVal = src.unitPrice === '' || src.unitPrice === undefined || src.unitPrice === null
      ? ''
      : (Number.isFinite(Number(src.unitPrice)) ? Number(src.unitPrice) : '');
    return {
      qty: qtyVal,
      unit: safeStr(src.unit || '', 40),
      description: safeStr(src.description || '', 300),
      sourceOfFund: safeStr(src.sourceOfFund || '', 120),
      unitPrice: priceVal,
      brand: safeStr(src.brand || '', 120),
    };
  });
}

function sanitizeOptionalUid(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return /^[a-zA-Z0-9_-]{1,128}$/.test(s) ? s : '';
}

function mapPurchaseOrderDocToApp(d) {
  return {
    id: Number(d.numericId) || Date.now(),
    poId: d.poId || '',
    reqNo: d.reqNo || '',
    reqId: Number(d.reqId) || 0,
    ownerUid: d.ownerUid || '',
    reqOwnerUid: d.reqOwnerUid || '',
    poNo: d.poNo || '',
    poAutoAssigned: Boolean(d.poAutoAssigned),
    isCanvassDraft: d.isCanvassDraft !== false,
    supplier: d.supplier || '',
    date: d.date || '',
    sourceOfFund: d.sourceOfFund || '',
    conforme: String(d.conforme || '').toUpperCase(),
    deliveryPlace:
      !d.deliveryPlace || String(d.deliveryPlace).trim().toLowerCase() === 'main office'
        ? 'LEYECO III Office, Real St., Balire, Tunga, Leyte'
        : d.deliveryPlace,
    department: d.department || '',
    purpose: d.purpose || '',
    status: d.status || 'Canvassing Draft',
    itemOverrides: d.itemOverrides && typeof d.itemOverrides === 'object' ? d.itemOverrides : {},
    extraItems: Array.isArray(d.extraItems) ? d.extraItems : [],
    preparedByName: d.preparedByName || '',
    preparedBySignature: d.preparedBySignature || null,
    preparedBySignedAt: d.preparedBySignedAt || null,
    supplierEmail: d.supplierEmail || '',
    receivingRemarks: d.receivingRemarks || '',
    createdAt: d.createdAt?.toDate
      ? d.createdAt.toDate().toLocaleString('en-US', {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '',
  };
}

async function savePurchaseOrder(po) {
  await readyPromise;
  if (!isSignedInVerified() || !po || !po.reqNo) return false;

  const numericId = Math.max(1, Number(po.id) || Date.now());
  const poId = buildPoDocId(po.reqNo, numericId);
  const path = `purchase_orders/${poId}`;
  const docRef = doc(db, 'purchase_orders', poId);

  let existingSnap = null;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    // Non-admin or permission check on non-existent doc: proceed to create check cleanly
    existingSnap = null;
  }

  const cleanReqOwnerUid = sanitizeOptionalUid(po.reqOwnerUid);
  const cleanFields = {
    poNo: safeStr(po.poNo || '', 40),
    poAutoAssigned: Boolean(po.poAutoAssigned),
    isCanvassDraft: po.isCanvassDraft !== false,
    supplier: safeStr(po.supplier || '', 200),
    date: safeStr(po.date || '', 40),
    sourceOfFund: safeStr(po.sourceOfFund || '', 120),
    conforme: safeStr(po.conforme || '', 200).toUpperCase(),
    deliveryPlace: safeStr(
      !po.deliveryPlace || String(po.deliveryPlace).trim().toLowerCase() === 'main office'
        ? 'LEYECO III Office, Real St., Balire, Tunga, Leyte'
        : po.deliveryPlace,
      240
    ),
    department: safeStr(po.department || '', 120),
    purpose: safeStr(po.purpose || '', 1000),
    status: normalizePoStatus(po.status),
    itemOverrides: sanitizePoItemOverrides(po.itemOverrides),
    extraItems: sanitizePoExtraItems(po.extraItems),
    preparedByName: safeStr(po.preparedByName || '', 120),
    preparedBySignature: po.preparedBySignature ? safeStr(po.preparedBySignature, 250000) : '',
    preparedBySignedAt: po.preparedBySignedAt ? safeStr(po.preparedBySignedAt, 64) : '',
    supplierEmail: safeStr(po.supplierEmail || '', 200).trim().toLowerCase(),
    receivingRemarks: safeStr(po.receivingRemarks || '', 1000),
  };

  if (!existingSnap || !existingSnap.exists()) {
    const createPayload = {
      poId,
      numericId,
      reqNo: capStr(po.reqNo, 40, `RF-${numericId}`),
      reqId: Math.max(0, Number(po.reqId) || 0),
      ownerUid: getEffectiveAuthUser()?.uid || '',
      reqOwnerUid: cleanReqOwnerUid,
      ...cleanFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(docRef, createPayload);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return false;
  }

  const existingData = existingSnap.data() || {};
  const updatePayload = {
    ...cleanFields,
    updatedAt: serverTimestamp(),
  };
  if (!existingData.reqOwnerUid && cleanReqOwnerUid) {
    updatePayload.reqOwnerUid = cleanReqOwnerUid;
  }

  try {
    await updateDoc(docRef, updatePayload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function updatePurchaseOrderStatus(po, nextStatus, opts = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !po || !po.reqNo) return false;
  const numericId = Math.max(1, Number(po.id) || 0);
  if (!numericId) return false;
  const poId = buildPoDocId(po.reqNo, numericId);
  const path = `purchase_orders/${poId}`;
  const docRef = doc(db, 'purchase_orders', poId);
  const payload = {
    status: normalizePoStatus(nextStatus),
    updatedAt: serverTimestamp(),
  };
  const rawRemarks = opts && opts.receivingRemarks !== undefined ? opts.receivingRemarks : po.receivingRemarks;
  if (rawRemarks !== undefined && rawRemarks !== null) {
    payload.receivingRemarks = safeStr(rawRemarks, 1000);
  }
  if (opts && opts.inventorySynced !== undefined) {
    payload.inventorySynced = Boolean(opts.inventorySynced);
  } else if (po.inventorySynced !== undefined) {
    payload.inventorySynced = Boolean(po.inventorySynced);
  }
  if (opts && opts.inventorySyncedQtys && typeof opts.inventorySyncedQtys === 'object') {
    payload.inventorySyncedQtys = opts.inventorySyncedQtys;
  } else if (po.inventorySyncedQtys && typeof po.inventorySyncedQtys === 'object') {
    payload.inventorySyncedQtys = po.inventorySyncedQtys;
  }
  try {
    await updateDoc(docRef, payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function receivePoItemsToInventory(po, arrivedItems = []) {
  await readyPromise;
  const cleanItems = Array.isArray(arrivedItems)
    ? arrivedItems
        .map((it) => ({
          description: safeStr(it?.description || it?.desc || '', 240).trim(),
          unit: safeStr(it?.unit || '', 40).trim(),
          qty: Math.max(0, Math.floor(Number(it?.qty ?? it?.arrivedQty ?? it?.receivedQty ?? 0))),
        }))
        .filter((it) => it.description && it.qty > 0)
    : [];
  if (!cleanItems.length) {
    return { ok: true, updatedCount: 0, createdCount: 0, totalUnitsAdded: 0, details: [] };
  }
  const headers = { 'Content-Type': 'application/json' };
  try {
    const token =
      auth?.currentUser && typeof auth.currentUser.getIdToken === 'function'
        ? await auth.currentUser.getIdToken().catch(() => '')
        : '';
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch (_e) {
    // session cookie fallback still applies
  }
  const resp = await fetch('/api/pg/inventory/receive-po', {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({
      poNo: safeStr(po?.poNo || po?.reqNo || '', 80).trim(),
      items: cleanItems,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.error || 'Failed to add arrived PO items to inventory.');
  }
  return data;
}

async function updatePurchaseOrderSupplierEmail(po, supplierEmail) {
  await readyPromise;
  if (!isSignedInVerified() || !po || !po.reqNo) return false;
  const numericId = Math.max(1, Number(po.id) || 0);
  if (!numericId) return false;
  const poId = buildPoDocId(po.reqNo, numericId);
  const path = `purchase_orders/${poId}`;
  const docRef = doc(db, 'purchase_orders', poId);
  try {
    await updateDoc(docRef, {
      supplierEmail: safeStr(supplierEmail || '', 200).trim().toLowerCase(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

async function updateRequisitionStageStatus(req, { currentStage, status } = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !req) return false;
  const numericId = Number(req.id) || 0;
  if (!numericId && !req.reqId) return false;
  const reqId = resolveRequisitionDocId(req, numericId, false);
  const path = `requisitions/${reqId}`;
  const docRef = doc(db, 'requisitions', reqId);
  const isBootstrapAdmin =
    getEffectiveAuthUser()?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const payload = {
    updatedAt: serverTimestamp(),
  };
  let nextStage = null;
  if (currentStage !== undefined && currentStage !== null) {
    nextStage = normalizeStage(currentStage);
    payload.currentStage = nextStage;
  }
  if (status !== undefined && status !== null) {
    let nextStatus = normalizeStatus(status);
    if (nextStage === 'Completed & Archived') {
      nextStatus = 'Completed';
    } else if (
      (nextStage === 'Warehouse Receiving' || nextStage === 'Warehouse Partial Delivery (Backorder)') &&
      PENDING_ACTIONABLE_REQUISITION_STATUSES.has(nextStatus)
    ) {
      nextStatus = 'For BAC Canvassing';
    }
    payload.status = nextStatus;
  }
  let diagContext = { action: 'updateRequisitionStageStatus', requestedStage: currentStage ?? null, requestedStatus: status ?? null };
  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) return false;
    const live = existingSnap.data() || {};
    const liveStatus = String(live.status || '').trim();
    const liveStage = String(live.currentStage || '').trim();
    const isLegacyPostApproval =
      liveStatus === 'Pending Approval' &&
      ['BAC Canvassing', 'Warehouse Receiving', 'Warehouse Partial Delivery (Backorder)'].includes(liveStage);

    if (!isBootstrapAdmin) {
      if (['Completed', 'Completed - Issued from Stock', 'Cancelled'].includes(liveStatus)) {
        return false;
      }
      if (!['Approved', 'For BAC Canvassing'].includes(liveStatus) && !isLegacyPostApproval) {
        return false;
      }
    }

    if (isLegacyPostApproval && (payload.status === undefined || PENDING_ACTIONABLE_REQUISITION_STATUSES.has(payload.status))) {
      payload.status = nextStage === 'Completed & Archived' ? 'Completed' : 'For BAC Canvassing';
    }

    diagContext = {
      action: 'updateRequisitionStageStatus',
      liveStatus,
      liveStage,
      nextStatus: String(payload.status || liveStatus),
      nextStage: String(payload.currentStage || liveStage),
      updatedKeys: Object.keys(payload),
    };
    await updateDoc(docRef, payload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path, diagContext);
  }
  return false;
}

const VALID_BAC_ABSTRACT_STATUS_LIST = [
  'Abstract Draft',
  'In Canvassing',
  'Awarded',
  'Completed',
];

const VALID_BAC_SIGNATORY_KEYS = [
  'prepared_by',
  'bac_member_1',
  'bac_member_2',
  'bac_member_3',
  'bac_vice_chair',
  'bac_chair',
];

function buildBacAbstractDocId(reqNo, fallbackId = null) {
  const clean = String(reqNo || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  if (clean) return `aoc_${clean}`.slice(0, 120);
  return `aoc_${Math.max(1, Number(fallbackId) || Date.now())}`;
}

function normalizeBacAbstractStatus(status) {
  const raw = String(status || '').trim();
  if (VALID_BAC_ABSTRACT_STATUS_LIST.includes(raw)) return raw;
  return 'Abstract Draft';
}

function sanitizeBacSuppliers(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 6).map((s) => {
    const src = s && typeof s === 'object' ? s : {};
    return {
      name: safeStr(src.name || '', 160),
      address: safeStr(src.address || '', 240),
    };
  });
}

function sanitizeBacQuoteMatrix(matrix) {
  const out = {};
  if (!matrix || typeof matrix !== 'object') return out;
  Object.keys(matrix).slice(0, 60).forEach((itemKey) => {
    const cleanRowKey = String(itemKey).replace(/[^0-9a-zA-Z_-]/g, '').slice(0, 20);
    const rowSrc = matrix[itemKey];
    if (!cleanRowKey || !rowSrc || typeof rowSrc !== 'object') return;
    const rowOut = {};
    Object.keys(rowSrc).slice(0, 8).forEach((supKey) => {
      const cleanSupKey = String(supKey).replace(/[^0-9a-zA-Z_-]/g, '').slice(0, 12);
      const cell = rowSrc[supKey];
      if (!cleanSupKey || !cell || typeof cell !== 'object') return;
      const rawPrice = cell.unitPrice;
      let priceVal = '';
      if (rawPrice !== '' && rawPrice !== undefined && rawPrice !== null) {
        const n = Number(rawPrice);
        priceVal = Number.isFinite(n) ? n : '';
      }
      rowOut[cleanSupKey] = {
        unitPrice: priceVal,
        brand: safeStr(cell.brand || '', 120),
        isWinner: Boolean(cell.isWinner),
      };
    });
    out[cleanRowKey] = rowOut;
  });
  return out;
}

function sanitizeBacSignatories(sigs) {
  const out = {};
  if (!sigs || typeof sigs !== 'object') return out;
  VALID_BAC_SIGNATORY_KEYS.forEach((slotKey) => {
    const src = sigs[slotKey];
    if (!src || typeof src !== 'object') return;
    const sigUrl = src.signature_data_url ? safeStr(src.signature_data_url, 250000) : '';
    const name = safeStr(src.name || '', 120);
    const roleLabel = safeStr(src.roleLabel || '', 80);
    const signedAt = src.signed_at ? safeStr(src.signed_at, 64) : '';
    if (!sigUrl && !name && !roleLabel && !signedAt) return;
    out[slotKey] = {
      name,
      roleLabel,
      signature_data_url: sigUrl,
      signed_at: signedAt,
    };
  });
  return out;
}

function sanitizeBacQuotations(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).map((q) => {
    const src = q && typeof q === 'object' ? q : {};
    const total = Number(src.totalPrice ?? src.totalAmount);
    return {
      supplier: safeStr(src.supplier || '', 160),
      brand: safeStr(src.brand || '', 120),
      totalAmount: Number.isFinite(total) ? total : 0,
      isWinner: Boolean(src.isWinner),
    };
  });
}

function mapBacAbstractDocToApp(d) {
  const rawSigs = d.abstractSignatories && typeof d.abstractSignatories === 'object' ? d.abstractSignatories : {};
  const mappedSigs = {};
  VALID_BAC_SIGNATORY_KEYS.forEach((k) => {
    const s = rawSigs[k];
    if (!s || typeof s !== 'object') return;
    mappedSigs[k] = {
      name: s.name || '',
      roleLabel: s.roleLabel || '',
      signature_data_url: s.signature_data_url || null,
      signed_at: s.signed_at || null,
    };
  });
  return {
    id: Number(d.numericId) || Date.now(),
    abstractId: d.abstractId || '',
    reqNo: d.reqNo || '',
    reqId: Number(d.reqId) || 0,
    ownerUid: d.ownerUid || '',
    reqOwnerUid: d.reqOwnerUid || '',
    abstractNo: d.abstractNo || '',
    canvassProposalNo: d.canvassProposalNo || '',
    rfDate: d.rfDate || '',
    venue: d.venue || 'MAIN OFFICE',
    dateOpening: d.dateOpening || '',
    fundSource: d.fundSource || '',
    department: d.department || '',
    purpose: d.purpose || '',
    status: d.status || 'Abstract Draft',
    remarks: d.remarks || '',
    abstractSuppliers: Array.isArray(d.abstractSuppliers) ? d.abstractSuppliers : [],
    quoteMatrix: d.quoteMatrix && typeof d.quoteMatrix === 'object' ? d.quoteMatrix : {},
    abstractSignatories: mappedSigs,
    quotations: Array.isArray(d.quotations) ? d.quotations : [],
    updatedAt: d.updatedAt?.toDate
      ? d.updatedAt.toDate().toLocaleString('en-US', {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '',
  };
}

async function saveBacAbstract(aoc) {
  await readyPromise;
  if (!isSignedInVerified() || !aoc || !aoc.reqNo) return false;

  const numericId = Math.max(1, Number(aoc.id) || Date.now());
  const abstractId = buildBacAbstractDocId(aoc.reqNo, numericId);
  const path = `bac_abstracts/${abstractId}`;
  const docRef = doc(db, 'bac_abstracts', abstractId);

  let existingSnap = null;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    existingSnap = null;
  }

  const cleanReqOwnerUid = sanitizeOptionalUid(aoc.reqOwnerUid);
  const cleanFields = {
    abstractNo: safeStr(aoc.abstractNo || '', 40),
    canvassProposalNo: safeStr(aoc.canvassProposalNo || '', 40),
    rfDate: safeStr(aoc.rfDate || '', 40),
    venue: safeStr(aoc.venue || 'MAIN OFFICE', 200),
    dateOpening: safeStr(aoc.dateOpening || '', 40),
    fundSource: safeStr(aoc.fundSource || '', 120),
    department: safeStr(aoc.department || '', 120),
    purpose: safeStr(aoc.purpose || '', 1000),
    status: normalizeBacAbstractStatus(aoc.status),
    remarks: safeStr(aoc.remarks || '', 2000),
    abstractSuppliers: sanitizeBacSuppliers(aoc.abstractSuppliers),
    quoteMatrix: sanitizeBacQuoteMatrix(aoc.quoteMatrix),
    abstractSignatories: sanitizeBacSignatories(aoc.abstractSignatories),
    quotations: sanitizeBacQuotations(aoc.quotations),
  };

  if (!existingSnap || !existingSnap.exists()) {
    const createPayload = {
      abstractId,
      numericId,
      reqNo: capStr(aoc.reqNo, 40, `RF-${numericId}`),
      reqId: Math.max(0, Number(aoc.reqId) || 0),
      ownerUid: getEffectiveAuthUser()?.uid || '',
      reqOwnerUid: cleanReqOwnerUid,
      ...cleanFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(docRef, createPayload);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return false;
  }

  const existingData = existingSnap.data() || {};
  const updatePayload = {
    ...cleanFields,
    updatedAt: serverTimestamp(),
  };
  if (!existingData.reqOwnerUid && cleanReqOwnerUid) {
    updatePayload.reqOwnerUid = cleanReqOwnerUid;
  }

  try {
    await updateDoc(docRef, updatePayload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

function mapUserSignatureDocToApp(d) {
  const normEmail = String(d.email || '').trim().toLowerCase();
  return {
    uid: d.uid || '',
    email: normEmail,
    fullName: String(d.fullName || d.full_name || d.name || '').trim(),
    role: d.role || '',
    roleKey: d.roleKey || '',
    department: d.department || '',
    specimenSignature: d.specimenSignature || null,
    registeredAt: d.registeredAt || '',
  };
}

async function saveUserSignature(sigRecord, { targetUid = null } = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !sigRecord || !sigRecord.specimenSignature) return false;

  const actor = getEffectiveAuthUser();
  const uid = sanitizeOptionalUid(targetUid || sigRecord.uid) || actor?.uid || '';
  if (!uid) return false;
  const path = `user_signatures/${uid}`;
  const docRef = doc(db, 'user_signatures', uid);

  let existingSnap = null;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    existingSnap = null;
  }

  const rawEmail = String(sigRecord.email || actor?.email || '').trim().toLowerCase();
  const cleanFields = {
    email: capStr(rawEmail, 200, 'user@leyeco.com'),
    fullName: capStr(
      sigRecord.fullName || sigRecord.full_name || sigRecord.approverName || actor?.full_name || actor?.displayName || 'Staff',
      120,
      'Staff'
    ),
    role: capStr(sigRecord.role || sigRecord.roleKey || 'Requestor', 60, 'Requestor'),
    roleKey: safeStr(sigRecord.roleKey || sigRecord.role || '', 60),
    department: safeStr(sigRecord.department || '', 120),
    specimenSignature: safeStr(sigRecord.specimenSignature, 250000),
    registeredAt: safeStr(sigRecord.registeredAt || '', 64),
  };
  if (!cleanFields.specimenSignature) return false;

  if (!existingSnap || !existingSnap.exists()) {
    const createPayload = {
      uid,
      ...cleanFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(docRef, createPayload);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return false;
  }

  try {
    await updateDoc(docRef, {
      ...cleanFields,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return false;
}

function isNotificationOwnedOrAllowed(notif, uid, email, isAdmin) {
  if (!notif) return false;
  const nUid = String(notif.targetUid || '').trim();
  const nRef = String(notif.ref || '').trim().toLowerCase();
  const nRole = String(notif.targetRole || '').trim().toLowerCase();
  const nTitle = String(notif.title || '').trim().toLowerCase();
  const cleanEmail = String(email || '').trim().toLowerCase();

  // If addressed to a specific UID, ONLY that user sees it.
  if (nUid) {
    return Boolean(uid && nUid === uid);
  }

  // Account-level personal notifications must match the logged-in user's UID or email ref.
  if (nRole === 'user' || nTitle.includes('account activated') || nTitle.includes('account approved')) {
    return Boolean(cleanEmail && nRef && nRef === cleanEmail);
  }

  if (isAdmin) {
    return nRole === 'admin' || nRole === 'all' || !nRole;
  }
  return true;
}

async function adminDeleteUser(uid, opts = {}) {
  await readyPromise;
  if (!isSignedInVerified() || !uid) return false;
  if (getEffectiveAuthUser()?.uid === uid) return false;
  const optEmail = String(opts.email || '').trim().toLowerCase();
  if (optEmail && optEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) return false;
  try {
    const snapCheck = await getDoc(doc(db, 'users', uid));
    if (snapCheck.exists()) {
      const snapEmail = String(snapCheck.data()?.email || '').trim().toLowerCase();
      if (snapEmail && snapEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) return false;
    }
  } catch (_e) {
    // Ignore pre-check error and proceed to rule-enforced cascade
  }

  await cascadeDeleteUserRecords(uid, {
    isAdminAction: true,
    email: opts.email || '',
    fullName: opts.fullName || '',
  });

  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (_e) {
    // Non-fatal if user was not in admins collection
  }
  try {
    await deleteDoc(doc(db, 'user_signatures', uid));
  } catch (_e) {
    // Non-fatal if user never registered a personal specimen signature
  }
  return true;
}

async function adminDeleteUsersBatch(entries = []) {
  await readyPromise;
  if (!isSignedInVerified() || !db) return { ok: false, deleted: 0 };
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (!list.length) return { ok: true, deleted: 0 };
  let deleted = 0;
  for (let i = 0; i < list.length; i += 4) {
    const chunk = list.slice(i, i + 4);
    const results = await Promise.allSettled(
      chunk.map((item) => {
        const targetUid = String(item.uid || '').trim();
        if (!targetUid || targetUid === getEffectiveAuthUser()?.uid) return Promise.resolve(false);
        return adminDeleteUser(targetUid, {
          email: item.email || '',
          fullName: item.fullName || item.full_name || '',
          role: item.role || '',
        });
      })
    );
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) deleted += 1;
    });
  }
  return { ok: deleted > 0, deleted };
}

const BAC_NOTIFICATION_ROLES = new Set([
  'bac secretary',
  'bac_secretary',
  'bac member',
  'bac member 2',
  'bac vice-chairperson',
  'bac vice -chairperson',
  'bac chairperson',
  'bac canvassing',
  'bac abstract',
]);

function addRoleNotificationAliases(targetRoles, rawRole) {
  const r = String(rawRole || '').trim();
  if (!r) return;
  targetRoles.add(r);
  if (r === 'Warehouse Head') targetRoles.add('Warehouse Section Head');
  if (r === 'Warehouse Section Head') targetRoles.add('Warehouse Head');
  if (r === 'Internal Auditor') targetRoles.add('Auditor');
  if (r === 'Auditor') targetRoles.add('Internal Auditor');
  if (r === 'BAC Vice-Chairperson') targetRoles.add('BAC Vice -Chairperson');
  if (r === 'BAC Vice -Chairperson') targetRoles.add('BAC Vice-Chairperson');
  if (r === 'BAC Member 2') targetRoles.add('BAC Member');
  if (BAC_NOTIFICATION_ROLES.has(r.toLowerCase())) {
    targetRoles.add('BAC Canvassing');
    targetRoles.add('BAC Abstract');
    targetRoles.add('BAC Secretary');
  }
}

async function fetchRoleScopedNotifications(uid, role, secondaryRole, isAdmin, allRoles = []) {
  const colRef = collection(db, 'notifications');
  const email = String(getEffectiveAuthUser()?.email || '').trim().toLowerCase();
  if (isAdmin) {
    try {
      const snap = await getDocs(query(colRef, orderBy('numericId', 'desc'), limit(100)));
      return snap.docs
        .map((d) => mapNotificationDocToApp(d.data()))
        .filter((n) => isNotificationOwnedOrAllowed(n, uid, email, true));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'notifications');
    }
  }

  const targetRoles = new Set(['All']);
  const roleCandidates = [role, secondaryRole, ...(Array.isArray(allRoles) ? allRoles : [])];
  roleCandidates.forEach((r) => addRoleNotificationAliases(targetRoles, r));

  const merged = new Map();
  const queries = [query(colRef, where('targetUid', '==', uid), limit(30))];
  targetRoles.forEach((tr) => {
    queries.push(query(colRef, where('targetRole', '==', tr), limit(30)));
  });

  await Promise.all(
    queries.map(async (q) => {
      try {
        const snap = await getDocs(q);
        snap.docs.forEach((d) => {
          const mapped = mapNotificationDocToApp(d.data());
          if (isNotificationOwnedOrAllowed(mapped, uid, email, false)) {
            merged.set(mapped.id, mapped);
          }
        });
      } catch (err) {
        console.error('Notification bucket skipped:', err?.code || err?.message || err);
      }
    })
  );
  return Array.from(merged.values()).sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 50);
}

let lastCloudStateAt = 0;
let lastCloudStateUid = '';
let lastCloudStateData = null;

async function fetchCloudState(activeUser, { force = false } = {}) {
  await readyPromise;
  if (!isSignedInVerified() || isQuotaExhaustedRecently()) return null;

  const actor = getEffectiveAuthUser();
  const uid = actor?.uid || '';
  if (!uid) return null;
  if (
    !force &&
    lastCloudStateData &&
    lastCloudStateUid === uid &&
    Date.now() - lastCloudStateAt < 30000
  ) {
    return lastCloudStateData;
  }

  const email = String(actor?.email || '').toLowerCase();
  const role = activeUser?.role || actor?.role || '';
  const secondaryRole = activeUser?.secondary_role || activeUser?.secondaryRole || actor?.secondaryRole || '';
  const combinedRoles = [
    ...(Array.isArray(activeUser?.roles) ? activeUser.roles : []),
    ...(Array.isArray(actor?.roles) ? actor.roles : []),
  ];
  const allRoles = normalizeUserRolesList({
    role,
    secondaryRole,
    roles: combinedRoles.length ? combinedRoles : null,
    allowAdmin: true,
  });
  const isAdmin =
    email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
    allRoles.some((r) => String(r).toLowerCase() === 'admin');
  const isApprover = isAdmin || allRoles.some((r) => isApproverRoleName(r));

  const [
    profilesMap,
    requisitions,
    changeRequests,
    sigHistory,
    purchaseOrders,
    aocs,
    userSignatures,
    notifications,
    drafts,
  ] = await Promise.all([
    // 1. Approver Profiles
    (async () => {
      const map = {};
      try {
        const profSnap = await getDocs(
          query(collection(db, 'approver_profiles'), where('roleKey', 'in', APPROVER_ROLE_KEYS), limit(20))
        );
        profSnap.docs.forEach((d) => {
          const data = d.data();
          map[data.roleKey] = {
            key: data.roleKey,
            fullName: data.fullName,
            role: data.role,
            roleLabel: data.role,
            department: data.department,
            gender: data.gender || 'male',
            specimenSignature: data.specimenSignature || null,
            registeredAt: data.registeredAt || null,
            simulateFirstLogin: Boolean(data.simulateFirstLogin),
          };
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'approver_profiles');
      }
      return map;
    })(),

    // 2. Requisitions (Role-scoped QAP)
    (async () => {
      try {
        const reqQuery = isAdmin
          ? query(collection(db, 'requisitions'), orderBy('numericId', 'desc'), limit(60))
          : isApprover
            ? query(
                collection(db, 'requisitions'),
                where('status', 'in', VALID_REQUISITION_STATUS_LIST),
                limit(60)
              )
            : query(collection(db, 'requisitions'), where('ownerUid', '==', uid), limit(60));
        const reqSnap = await getDocs(reqQuery);
        const list = reqSnap.docs
          .map((d) => mapRequisitionDocToApp(d.data()))
          .sort((a, b) => Number(b.id) - Number(a.id));
        if (isAdmin || isApprover) {
          ensureRfCounterSeededForYear(new Date().getFullYear(), list, true).catch(() => {});
        }
        return list;
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'requisitions');
        return [];
      }
    })(),

    // 3. Signature Change Requests
    (async () => {
      try {
        const crQuery = isAdmin
          ? query(collection(db, 'signature_change_requests'), limit(35))
          : query(collection(db, 'signature_change_requests'), where('ownerUid', '==', uid), limit(25));
        const crSnap = await getDocs(crQuery);
        return crSnap.docs
          .map((d) => mapChangeRequestDocToApp(d.data()))
          .sort((a, b) => Number(b.id) - Number(a.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'signature_change_requests');
        return [];
      }
    })(),

    // 4. Signature History
    (async () => {
      try {
        const shQuery = isAdmin
          ? query(collection(db, 'signature_history'), orderBy('numericId', 'desc'), limit(60))
          : query(collection(db, 'signature_history'), where('ownerUid', '==', uid), limit(40));
        const shSnap = await getDocs(shQuery);
        return shSnap.docs
          .map((d) => mapSigHistoryDocToApp(d.data()))
          .sort((a, b) => Number(b.id) - Number(a.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'signature_history');
        return [];
      }
    })(),

    // 5. Purchase Orders (Role-scoped QAP)
    (async () => {
      try {
        const poQuery = isAdmin
          ? query(collection(db, 'purchase_orders'), limit(40))
          : isApprover
            ? query(collection(db, 'purchase_orders'), where('status', 'in', VALID_PO_STATUS_LIST), limit(40))
            : query(collection(db, 'purchase_orders'), where('reqOwnerUid', '==', uid), limit(40));
        const poSnap = await getDocs(poQuery);
        return poSnap.docs
          .map((d) => mapPurchaseOrderDocToApp(d.data()))
          .sort((a, b) => Number(b.id) - Number(a.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'purchase_orders');
        return [];
      }
    })(),

    // 6. BAC Abstracts / AOC (Role-scoped QAP)
    (async () => {
      try {
        const aocQuery = isAdmin
          ? query(collection(db, 'bac_abstracts'), limit(40))
          : isApprover
            ? query(collection(db, 'bac_abstracts'), where('status', 'in', VALID_BAC_ABSTRACT_STATUS_LIST), limit(40))
            : query(collection(db, 'bac_abstracts'), where('reqOwnerUid', '==', uid), limit(40));
        const aocSnap = await getDocs(aocQuery);
        return aocSnap.docs
          .map((d) => mapBacAbstractDocToApp(d.data()))
          .sort((a, b) => Number(b.id) - Number(a.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'bac_abstracts');
        return [];
      }
    })(),

    // 7. Per-User Registered Signatures
    (async () => {
      const map = {};
      try {
        const uSigQuery = isAdmin
          ? query(collection(db, 'user_signatures'), limit(60))
          : query(collection(db, 'user_signatures'), where('uid', '==', uid), limit(5));
        const uSigSnap = await getDocs(uSigQuery);
        uSigSnap.docs.forEach((d) => {
          const mapped = mapUserSignatureDocToApp(d.data());
          if (mapped.email) {
            map[mapped.email] = mapped;
          }
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'user_signatures');
      }
      return map;
    })(),

    // 8. Notifications
    fetchRoleScopedNotifications(uid, role, secondaryRole, isAdmin, allRoles),

    // 9. Saved Requisition Drafts (Owner-scoped)
    fetchUserDrafts(uid),
  ]);

  const result = {
    success: true,
    driver: 'firebase-cloud',
    profiles: profilesMap,
    replaceProfiles: true,
    userSignatures,
    replaceUserSignatures: true,
    requisitions,
    aocs,
    purchaseOrders,
    changeRequests,
    sigHistory,
    notifications,
    drafts,
  };
  lastCloudStateUid = uid;
  lastCloudStateAt = Date.now();
  lastCloudStateData = result;
  return result;
}

let latestLiveRoleRequests = null;
let latestLiveUsers = null;

function stopLiveSync() {
  activeUnsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch (e) {
      // ignore cleanup error
    }
  });
  activeUnsubscribers = [];
  latestLiveRoleRequests = null;
  latestLiveUsers = null;
}

function startLiveSync(activeUser, onUpdate) {
  stopLiveSync();
  if (!isSignedInVerified() || typeof onUpdate !== 'function') return stopLiveSync;

  const actor = getEffectiveAuthUser();
  const uid = actor?.uid || '';
  const email = String(actor?.email || '').toLowerCase();
  if (!uid) return stopLiveSync;
  const role = activeUser?.role || actor?.role || '';
  const secondaryRole = activeUser?.secondary_role || activeUser?.secondaryRole || actor?.secondaryRole || '';
  const combinedRoles = [
    ...(Array.isArray(activeUser?.roles) ? activeUser.roles : []),
    ...(Array.isArray(actor?.roles) ? actor.roles : []),
  ];
  const allRoles = normalizeUserRolesList({
    role,
    secondaryRole,
    roles: combinedRoles.length ? combinedRoles : null,
    allowAdmin: true,
  });
  const isAdmin =
    email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
    allRoles.some((r) => String(r).toLowerCase() === 'admin');
  const isApprover = isAdmin || allRoles.some((r) => isApproverRoleName(r));

  // If live sync started before the user profile role finished hydrating, self-heal from users/{uid}
  if (!isApprover && !activeUser?._roleHydratedFromDb) {
    getDoc(doc(db, 'users', uid))
      .then((snap) => {
        if (!snap?.exists?.()) return;
        const u = snap.data() || {};
        if (String(u.status || '').toLowerCase() !== 'active') return;
        const dbRoles = normalizeUserRolesList({
          role: u.role || '',
          secondaryRole: u.secondaryRole || u.secondary_role || '',
          roles: Array.isArray(u.roles) ? u.roles : null,
          allowAdmin: true,
        });
        const dbIsApprover =
          dbRoles.some((r) => String(r).toLowerCase() === 'admin') ||
          dbRoles.some((r) => isApproverRoleName(r));
        if (
          dbIsApprover &&
          activeUnsubscribers.length > 0 &&
          isSignedInVerified() &&
          getEffectiveAuthUser()?.uid === uid
        ) {
          startLiveSync(
            Object.assign({}, activeUser, {
              role: u.role || dbRoles[0] || '',
              secondaryRole: u.secondaryRole || u.secondary_role || '',
              secondary_role: u.secondaryRole || u.secondary_role || '',
              roles: dbRoles,
              _roleHydratedFromDb: true,
            }),
            onUpdate
          );
        }
      })
      .catch(() => {});
  }

  const reqQuery = isAdmin
    ? query(collection(db, 'requisitions'), orderBy('numericId', 'desc'), limit(60))
    : isApprover
      ? query(
          collection(db, 'requisitions'),
          where('status', 'in', VALID_REQUISITION_STATUS_LIST),
          limit(60)
        )
      : query(collection(db, 'requisitions'), where('ownerUid', '==', uid), limit(60));

  const unsubReqs = onSnapshot(
    reqQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapRequisitionDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      onUpdate({ requisitions: list });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'requisitions');
    }
  );
  activeUnsubscribers.push(unsubReqs);

  const poQuery = isAdmin
    ? query(collection(db, 'purchase_orders'), limit(40))
    : isApprover
      ? query(collection(db, 'purchase_orders'), where('status', 'in', VALID_PO_STATUS_LIST), limit(40))
      : query(collection(db, 'purchase_orders'), where('reqOwnerUid', '==', uid), limit(40));

  const unsubPos = onSnapshot(
    poQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapPurchaseOrderDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      onUpdate({ purchaseOrders: list });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'purchase_orders');
    }
  );
  activeUnsubscribers.push(unsubPos);

  const aocQuery = isAdmin
    ? query(collection(db, 'bac_abstracts'), limit(40))
    : isApprover
      ? query(collection(db, 'bac_abstracts'), where('status', 'in', VALID_BAC_ABSTRACT_STATUS_LIST), limit(40))
      : query(collection(db, 'bac_abstracts'), where('reqOwnerUid', '==', uid), limit(40));

  const unsubAocs = onSnapshot(
    aocQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapBacAbstractDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      onUpdate({ aocs: list });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'bac_abstracts');
    }
  );
  activeUnsubscribers.push(unsubAocs);

  const uSigQuery = isAdmin
    ? query(collection(db, 'user_signatures'), limit(60))
    : query(collection(db, 'user_signatures'), where('uid', '==', uid), limit(5));

  const unsubUserSigs = onSnapshot(
    uSigQuery,
    (snap) => {
      const sigMap = {};
      snap.docs.forEach((d) => {
        const mapped = mapUserSignatureDocToApp(d.data());
        if (mapped.email) sigMap[mapped.email] = mapped;
      });
      onUpdate({ userSignatures: sigMap, replaceUserSignatures: true });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'user_signatures');
    }
  );
  activeUnsubscribers.push(unsubUserSigs);

  const profQuery = query(
    collection(db, 'approver_profiles'),
    where('roleKey', 'in', APPROVER_ROLE_KEYS),
    limit(20)
  );
  const unsubProfiles = onSnapshot(
    profQuery,
    (snap) => {
      const profilesMap = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        profilesMap[data.roleKey] = {
          key: data.roleKey,
          fullName: data.fullName,
          role: data.role,
          roleLabel: data.role,
          department: data.department,
          gender: data.gender || 'male',
          specimenSignature: data.specimenSignature || null,
          registeredAt: data.registeredAt || null,
          simulateFirstLogin: Boolean(data.simulateFirstLogin),
        };
      });
      onUpdate({ profiles: profilesMap, replaceProfiles: true });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'approver_profiles');
    }
  );
  activeUnsubscribers.push(unsubProfiles);

  const crQuery = isAdmin
    ? query(collection(db, 'signature_change_requests'), limit(35))
    : query(collection(db, 'signature_change_requests'), where('ownerUid', '==', uid), limit(25));
  const unsubCr = onSnapshot(
    crQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapChangeRequestDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      onUpdate({ changeRequests: list });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'signature_change_requests');
    }
  );
  activeUnsubscribers.push(unsubCr);

  const rrQuery = isAdmin
    ? query(collection(db, 'role_requests'), limit(50))
    : query(collection(db, 'role_requests'), where('ownerUid', '==', uid), limit(30));
  const unsubRr = onSnapshot(
    rrQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapRoleRequestDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      latestLiveRoleRequests = list.slice();
      onUpdate({ roleRequests: list });
      try {
        window.dispatchEvent(
          new CustomEvent('leyeco:role-requests-live-changed', {
            detail: { source: 'firestore', requests: list, isAdmin },
          })
        );
      } catch (_e) {
        // ignore dispatch error
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'role_requests');
    }
  );
  activeUnsubscribers.push(unsubRr);

  const shQuery = isAdmin
    ? query(collection(db, 'signature_history'), orderBy('numericId', 'desc'), limit(60))
    : query(collection(db, 'signature_history'), where('ownerUid', '==', uid), limit(40));
  const unsubSh = onSnapshot(
    shQuery,
    (snap) => {
      const list = snap.docs
        .map((d) => mapSigHistoryDocToApp(d.data()))
        .sort((a, b) => Number(b.id) - Number(a.id));
      onUpdate({ sigHistory: list });
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'signature_history');
    }
  );
  activeUnsubscribers.push(unsubSh);

  if (isAdmin) {
    const usersQuery = query(collection(db, 'users'), limit(60));
    const unsubUsers = onSnapshot(
      usersQuery,
      (snap) => {
        const list = snap.docs.map((d) => mapUserDocToAppUser(d.data()));
        latestLiveUsers = list.slice();
        onUpdate({ users: list });
        try {
          window.dispatchEvent(
            new CustomEvent('leyeco:users-live-changed', {
              detail: { source: 'firestore', users: list },
            })
          );
        } catch (_e) {
          // ignore dispatch error
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'users');
      }
    );
    activeUnsubscribers.push(unsubUsers);

    const notifQuery = query(collection(db, 'notifications'), orderBy('numericId', 'desc'), limit(50));
    const unsubNotif = onSnapshot(
      notifQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => mapNotificationDocToApp(d.data()))
          .filter((n) => isNotificationOwnedOrAllowed(n, uid, email, true))
          .sort((a, b) => Number(b.id) - Number(a.id));
        onUpdate({ notifications: list });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'notifications');
      }
    );
    activeUnsubscribers.push(unsubNotif);

    const lhQuery = query(collection(db, 'login_history'), orderBy('numericId', 'desc'), limit(60));
    const unsubLoginHist = onSnapshot(
      lhQuery,
      (snap) => {
        const list = snap.docs.map((d) => mapLoginHistoryDocToApp(d.data(), d.id));
        try {
          window.dispatchEvent(
            new CustomEvent('leyeco:login-history-live-changed', {
              detail: { source: 'firestore', history: list },
            })
          );
        } catch (_e) {
          // ignore dispatch error
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'login_history');
      }
    );
    activeUnsubscribers.push(unsubLoginHist);
  } else {
    const colRef = collection(db, 'notifications');
    const targetRoles = new Set(['All']);
    [role, secondaryRole, ...allRoles].forEach((r) => addRoleNotificationAliases(targetRoles, r));

    const queryBuckets = new Map();
    const emitMergedNotifications = () => {
      const merged = new Map();
      queryBuckets.forEach((items) => {
        items.forEach((item) => {
          if (isNotificationOwnedOrAllowed(item, uid, email, false)) {
            merged.set(item.id, item);
          }
        });
      });
      const sorted = Array.from(merged.values())
        .sort((a, b) => Number(b.id) - Number(a.id))
        .slice(0, 50);
      onUpdate({ notifications: sorted });
    };

    const roleList = Array.from(targetRoles).filter(Boolean);
    const liveQueries = [
      { key: `uid:${uid}`, q: query(colRef, where('targetUid', '==', uid), limit(30)) },
    ];
    for (let i = 0; i < roleList.length; i += 30) {
      const chunk = roleList.slice(i, i + 30);
      if (chunk.length === 1) {
        liveQueries.push({
          key: `role:${chunk[0]}`,
          q: query(colRef, where('targetRole', '==', chunk[0]), limit(40)),
        });
      } else if (chunk.length > 1) {
        liveQueries.push({
          key: `roles:${i}`,
          q: query(colRef, where('targetRole', 'in', chunk), limit(50)),
        });
      }
    }

    liveQueries.forEach(({ key, q }) => {
      const unsub = onSnapshot(
        q,
        (snap) => {
          queryBuckets.set(
            key,
            snap.docs
              .map((d) => mapNotificationDocToApp(d.data()))
              .filter((item) => isNotificationOwnedOrAllowed(item, uid, email, false))
          );
          emitMergedNotifications();
        },
        (err) => {
          console.error(`Notification live listener skipped (${key}):`, err?.code || err?.message || err);
        }
      );
      activeUnsubscribers.push(unsub);
    });
  }

  // Load owner-scoped drafts once per live sync startup so initial fetchCloudState is not needed
  fetchUserDrafts(uid)
    .then((drafts) => {
      if (Array.isArray(drafts)) {
        onUpdate({ drafts });
      }
    })
    .catch(() => {});

  return stopLiveSync;
}

async function sha256HexBrowser(raw) {
  const clean = String(raw || '');
  if (!clean || !globalThis.crypto?.subtle) return '';
  try {
    const enc = new TextEncoder().encode(clean);
    const buf = await globalThis.crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (_e) {
    return '';
  }
}

async function getAdminBootstrapStatus(recoveryToken = '') {
  try {
    await readyPromise;
    if (!db) return { known: false, adminExists: false, recoveryRequired: false, recoveryTokenValid: false };

    let known = false;
    let adminExists = false;
    let recoveryRequired = false;
    let recoveryTokenValid = false;

    const [bootstrapRes, legacyRes] = await Promise.allSettled([
      getDocFresh(doc(db, 'system', 'admin_bootstrap')),
      getDocFresh(doc(db, 'system_meta', 'admin_status')),
    ]);

    if (bootstrapRes.status === 'fulfilled') {
      known = true;
      const snap = bootstrapRes.value;
      if (snap.exists()) {
        const data = snap.data() || {};
        if (data.adminExists === true) {
          adminExists = true;
        } else if (data.recoveryRequired === true) {
          recoveryRequired = true;
          const expectedHash = String(data.recoveryTokenHash || '').trim().toLowerCase();
          const cleanTok = String(recoveryToken || '').trim();
          if (expectedHash && /^[0-9a-f]{64}$/i.test(cleanTok)) {
            const actualHash = await sha256HexBrowser(cleanTok);
            recoveryTokenValid = Boolean(actualHash && actualHash === expectedHash);
          }
        } else if (Boolean(data.claimedByUid) && data.claimedByUid !== 'released') {
          adminExists = true;
        }
      }
    }

    if (legacyRes.status === 'fulfilled') {
      known = true;
      const snap = legacyRes.value;
      if (snap.exists()) {
        const data = snap.data();
        if (data && data.adminExists === true && !recoveryRequired) {
          adminExists = true;
        }
      }
    }

    return { known, adminExists, recoveryRequired, recoveryTokenValid };
  } catch (err) {
    return { known: false, adminExists: false, recoveryRequired: false, recoveryTokenValid: false };
  }
}

async function markCloudAdminExists(claimedUid = '', claimedEmail = '') {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified()) return false;
    const actor = getEffectiveAuthUser();
    const actorUid = String(claimedUid || actor?.uid || '').trim();
    const actorEmail = String(claimedEmail || actor?.email || '').trim().toLowerCase();

    // Atomically claim system/admin_bootstrap lock if not yet created
    if (actorUid) {
      const bootstrapRef = doc(db, 'system', 'admin_bootstrap');
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(bootstrapRef);
        if (!snap.exists()) {
          tx.set(bootstrapRef, {
            adminExists: true,
            claimedByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }).catch(() => {});
    }

    await setDoc(doc(db, 'system_meta', 'admin_status'), {
      adminExists: true,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    return false;
  }
}

function mapDraftDocToApp(data) {
  if (!data || typeof data !== 'object') return null;
  return {
    id: String(data.draftId || '').trim(),
    draftId: String(data.draftId || '').trim(),
    ownerUid: String(data.ownerUid || '').trim(),
    requestorName: String(data.requestorName || ''),
    requestorRole: String(data.requestorRole || ''),
    department: String(data.department || ''),
    purpose: String(data.purpose || ''),
    items: Array.isArray(data.items) ? data.items.slice(0, 50) : [],
    savedAtLabel: String(data.savedAtLabel || ''),
    updatedAtMs: data.updatedAt?.toMillis?.() || Date.now(),
  };
}

async function fetchUserDrafts(uidOverride = '') {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified()) return [];
    const uid = String(uidOverride || getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return [];
    const snap = await getDocs(
      query(collection(db, 'drafts'), where('ownerUid', '==', uid), limit(25))
    );
    return snap.docs
      .map((d) => mapDraftDocToApp(d.data()))
      .filter(Boolean)
      .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'drafts');
    return [];
  }
}

async function saveRequisitionDraft(draft) {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified() || !draft) return false;
    const uid = String(getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return false;
    const rawId = String(draft.draftId || draft.id || `draft_${Date.now()}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);
    if (!rawId) return false;

    const cleanItems = (Array.isArray(draft.items) ? draft.items : [])
      .slice(0, 50)
      .map((it) => ({
        qty: Number.isFinite(Number(it?.qty)) ? Number(it.qty) : 1,
        unit: String(it?.unit || '').slice(0, 40),
        description: String(it?.description || it?.desc || '').slice(0, 400),
        est_unit_cost: Number.isFinite(Number(it?.est_unit_cost ?? it?.cost))
          ? Number(it.est_unit_cost ?? it.cost)
          : 0,
        remarks: String(it?.remarks || '').slice(0, 300),
      }));

    const ref = doc(db, 'drafts', rawId);
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(ref, {
        requestorName: String(draft.requestorName || '').slice(0, 120),
        requestorRole: String(draft.requestorRole || '').slice(0, 80),
        department: String(draft.department || '').slice(0, 120),
        purpose: String(draft.purpose || '').slice(0, 1000),
        items: cleanItems,
        savedAtLabel: String(draft.savedAtLabel || new Date().toLocaleString()).slice(0, 64),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        draftId: rawId,
        ownerUid: uid,
        requestorName: String(draft.requestorName || '').slice(0, 120),
        requestorRole: String(draft.requestorRole || '').slice(0, 80),
        department: String(draft.department || '').slice(0, 120),
        purpose: String(draft.purpose || '').slice(0, 1000),
        items: cleanItems,
        savedAtLabel: String(draft.savedAtLabel || new Date().toLocaleString()).slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `drafts/${draft?.draftId || draft?.id || 'unknown'}`);
    return false;
  }
}

async function deleteRequisitionDraft(draftId) {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified() || !draftId) return false;
    const safeId = String(draftId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    if (!safeId) return false;
    await deleteDoc(doc(db, 'drafts', safeId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `drafts/${draftId || 'unknown'}`);
    return false;
  }
}

function mapUserBgmTrackDoc(data, docId = '') {
  if (!data || typeof data !== 'object') return null;
  const trackId = String(data.trackId || docId || '').trim();
  if (!trackId) return null;
  const sourceKind = data.sourceKind === 'video' ? 'video' : 'audio';
  const category = data.category === 'video' || sourceKind === 'video' ? 'video' : 'music';
  const sourceType = data.sourceType === 'youtube' ? 'youtube' : 'stream';
  const externalUrl = String(data.externalUrl || '').slice(0, 1000);
  const ytVideoId = String(data.ytVideoId || '').slice(0, 32);
  const ytPlaylistId = String(data.ytPlaylistId || '').slice(0, 128);
  if (!externalUrl && !ytVideoId && !ytPlaylistId) return null;
  const addedAtNum = Number(data.addedAt);
  return {
    id: trackId,
    trackId,
    ownerUid: String(data.ownerUid || '').trim(),
    category,
    name: String(data.name || 'Custom Music').trim().slice(0, 160) || 'Custom Music',
    sourceKind,
    sourceType,
    externalUrl,
    ytVideoId,
    ytPlaylistId,
    addedAt:
      Number.isFinite(addedAtNum) && addedAtNum >= 0
        ? addedAtNum
        : data.createdAt?.toMillis?.() || Date.now(),
    syncedToCloud: true,
  };
}

async function fetchUserBgmTracks(uidOverride = '') {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified()) return null;
    const uid = String(uidOverride || getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return null;
    const snap = await getDocs(
      query(collection(db, 'user_bgm_tracks'), where('ownerUid', '==', uid), limit(50))
    );
    return snap.docs
      .map((d) => mapUserBgmTrackDoc(d.data(), d.id))
      .filter(Boolean)
      .sort((a, b) => Number(a.addedAt || 0) - Number(b.addedAt || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'user_bgm_tracks');
    return null;
  }
}

async function saveUserBgmTrack(track) {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified() || !track) return false;
    const uid = String(getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return false;
    const sourceType = track.sourceType === 'youtube' ? 'youtube' : track.sourceType === 'stream' ? 'stream' : '';
    if (!sourceType) return false;

    const rawId = String(track.trackId || track.id || `bgm_link_${Date.now()}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);
    if (!rawId) return false;

    const sourceKind = track.sourceKind === 'video' || track.category === 'video' ? 'video' : 'audio';
    const category = track.category === 'video' || sourceKind === 'video' ? 'video' : 'music';
    const name = String(track.name || 'Custom Music').trim().slice(0, 160) || 'Custom Music';
    const externalUrl = String(track.externalUrl || '').trim().slice(0, 1000);
    const ytVideoId = String(track.ytVideoId || '').trim().slice(0, 32);
    const ytPlaylistId = String(track.ytPlaylistId || '').trim().slice(0, 128);
    if (!externalUrl && !ytVideoId && !ytPlaylistId) return false;

    const addedAtRaw = Number(track.addedAt);
    const addedAt = Number.isFinite(addedAtRaw) && addedAtRaw >= 0 ? addedAtRaw : Date.now();

    const ref = doc(db, 'user_bgm_tracks', rawId);
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(ref, {
        category,
        name,
        sourceKind,
        sourceType,
        externalUrl,
        ytVideoId,
        ytPlaylistId,
        addedAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        trackId: rawId,
        ownerUid: uid,
        category,
        name,
        sourceKind,
        sourceType,
        externalUrl,
        ytVideoId,
        ytPlaylistId,
        addedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `user_bgm_tracks/${track?.trackId || track?.id || 'unknown'}`);
    return false;
  }
}

async function deleteUserBgmTrack(trackId) {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified() || !trackId) return false;
    const safeId = String(trackId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    if (!safeId) return false;
    await deleteDoc(doc(db, 'user_bgm_tracks', safeId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `user_bgm_tracks/${trackId || 'unknown'}`);
    return false;
  }
}

function normalizeBgmPrefsPayload(prefs) {
  const validModes = ['normal', 'christmas', 'music', 'video'];
  const mode = validModes.includes(prefs?.mode) ? prefs.mode : 'normal';
  const volNum = Number(prefs?.volume);
  const volume = Number.isFinite(volNum) ? Math.min(1, Math.max(0, volNum)) : 0.45;
  const loopMode = prefs?.loopMode === 'one' ? 'one' : 'all';
  const shuffle = loopMode === 'one' ? false : Boolean(prefs?.shuffle);
  const sel = prefs?.selectedTrackIds && typeof prefs.selectedTrackIds === 'object' ? prefs.selectedTrackIds : {};
  return {
    enabled: Boolean(prefs?.enabled),
    mode,
    volume,
    loopMode,
    shuffle,
    selectedTrackIds: {
      normal: String(sel.normal || 'builtin_normal').slice(0, 128),
      christmas: String(sel.christmas || 'builtin_christmas').slice(0, 128),
      music: String(sel.music || '').slice(0, 128),
      video: String(sel.video || '').slice(0, 128),
    },
  };
}

async function fetchUserBgmPrefs(uidOverride = '') {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified()) return null;
    const uid = String(uidOverride || getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return null;
    const snap = await getDoc(doc(db, 'user_bgm_prefs', uid));
    if (!snap.exists()) return null;
    const data = snap.data() || {};
    return {
      ...normalizeBgmPrefsPayload(data),
      updatedAtMs: data.updatedAt?.toMillis?.() || 0,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `user_bgm_prefs/${uidOverride || getEffectiveAuthUser()?.uid || 'unknown'}`);
    return null;
  }
}

async function saveUserBgmPrefs(prefs) {
  try {
    await readyPromise;
    if (!db || !isSignedInVerified() || !prefs) return false;
    const uid = String(getEffectiveAuthUser()?.uid || '').trim();
    if (!uid) return false;
    const normalized = normalizeBgmPrefsPayload(prefs);
    const ref = doc(db, 'user_bgm_prefs', uid);
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(ref, {
        enabled: normalized.enabled,
        mode: normalized.mode,
        volume: normalized.volume,
        loopMode: normalized.loopMode,
        shuffle: normalized.shuffle,
        selectedTrackIds: normalized.selectedTrackIds,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid,
        enabled: normalized.enabled,
        mode: normalized.mode,
        volume: normalized.volume,
        loopMode: normalized.loopMode,
        shuffle: normalized.shuffle,
        selectedTrackIds: normalized.selectedTrackIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `user_bgm_prefs/${getEffectiveAuthUser()?.uid || 'unknown'}`);
    return false;
  }
}

const readyPromise = initFirebaseSdk().catch((err) => {
  console.error('Firebase SDK initialization error:', err);
  authReady = true;
  return false;
});

window.LeyecoFirebaseSDK = {
  OperationType,
  handleFirestoreError,
  ready: readyPromise,
  isReady: () => authReady,
  isSignedIn: isSignedInVerified,
  getAuthUser: () => getEffectiveAuthUser(),
  signInWithGoogle,
  connectGoogleWorkspace,
  getGoogleWorkspaceToken,
  clearGoogleWorkspaceToken,
  WORKSPACE_SCOPES: SCOPES,
  signInWithEmailPassword,
  sendFirebasePasswordReset,
  consumeGoogleRedirectResult,
  verifyGoogleForRegistration,
  registerCloudPendingUser,
  signOutFirebase,
  fetchCurrentUserProfile,
  fetchAllUsers,
  adminUpdateUser,
  adminDeleteUser,
  adminDeleteUsersBatch,
  updateOwnProfile,
  deleteOwnUser,
  upsertApproverProfile,
  saveUserSignature,
  ensureUniqueRfControlNo,
  saveRequisition,
  deleteRequisitionByAdmin,
  deleteRequisitionsByAdminBatch,
  updateRequisitionStageStatus,
  saveRequisitionDraft,
  deleteRequisitionDraft,
  fetchUserDrafts,
  fetchUserBgmTracks,
  saveUserBgmTrack,
  deleteUserBgmTrack,
  fetchUserBgmPrefs,
  saveUserBgmPrefs,
  saveBacAbstract,
  savePurchaseOrder,
  updatePurchaseOrderStatus,
  updatePurchaseOrderSupplierEmail,
  receivePoItemsToInventory,
  createSignatureChangeRequest,
  reviewSignatureChangeRequest,
  deleteSignatureChangeRequest,
  deleteSignatureChangeRequestsBatch,
  createRoleRequest,
  fetchRoleRequests,
  getLatestLiveRoleRequests: () => (Array.isArray(latestLiveRoleRequests) ? latestLiveRoleRequests.slice() : null),
  getLatestLiveUsers: () => (Array.isArray(latestLiveUsers) ? latestLiveUsers.slice() : null),
  reviewRoleRequest,
  deleteRoleRequest,
  normalizeUserRolesList,
  createSignatureHistory,
  archiveUserSignatureHistory,
  deleteSignatureHistoryRecord,
  deleteSignatureHistoryBatch,
  createNotification,
  recordLoginNotifications,
  determineCloudSignatureActivationMode,
  dismissRegistrationNotificationsForEmail,
  dismissNotificationsByRef,
  markNotificationRead,
  deleteNotification,
  recordLoginEvent,
  fetchLoginHistory,
  deleteLoginHistoryEvent,
  deleteLoginHistoryBatch,
  fetchCloudState,
  startLiveSync,
  stopLiveSync,
  isLiveSyncActive: () => activeUnsubscribers.length > 0,
  isQuotaExhaustedRecently,
  getAdminBootstrapStatus,
  markCloudAdminExists,
};

try {
  window.dispatchEvent(new CustomEvent('leyeco:firebase-sdk-ready'));
} catch (_e) {
  // ignore event dispatch errors
}

