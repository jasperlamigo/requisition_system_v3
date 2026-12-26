(function (global) {
  'use strict';

  const STORAGE_KEYS = {
    REQUISITIONS: 'leyeco_requisitions',
    USERS_SIGNATURES: 'leyeco_users_signatures',
    CHANGE_REQUESTS: 'leyeco_sig_change_requests_v1',
    SIG_HISTORY: 'leyeco_sig_history_v1',
    CURRENT_USER: 'leyeco_current_user',
    USER_SIGNATURES: 'leyeco_user_signatures_v1',
    AOCS: 'leyeco_aocs_v1',
    PURCHASE_ORDERS: 'leyeco_pos_v1',
    ARCHIVE: 'leyeco_archive_v1',
    NOTIFICATIONS: 'leyeco_notifications_v1',
    DRAFTS: 'leyeco_req_drafts_v1',
  };

  (function ensureCleanRealStorage() {
    try {
      if (global.LeyecoAuthCrypto?.purgeLegacySeedLocalStorageOnce) {
        global.LeyecoAuthCrypto.purgeLegacySeedLocalStorageOnce();
        return;
      }
      if (!global.localStorage) return;
      global.localStorage.removeItem('leyeco_accounts_v1');
      global.localStorage.removeItem('leyeco_login_history_v1');
      global.localStorage.removeItem('leyeco_offline_reset_v1');
      if (global.localStorage.getItem('leyeco_real_mode_v2') !== '1') {
        [
          'leyeco_accounts_v1',
          'leyeco_firebase_mirror_v1',
          'leyeco_firebase_db_v1',
          'leyeco_requisitions',
          'leyeco_requisitions_v1',
          'leyeco_users_signatures',
          'leyeco_user_signatures_v1',
          'leyeco_sig_change_requests_v1',
          'leyeco_sig_history_v1',
          'leyeco_aocs_v1',
          'leyeco_pos_v1',
          'leyeco_archive_v1',
          'leyeco_notifications_v1',
          'leyeco_login_history_v1',
          'leyeco_offline_reset_v1',
          'leyeco_avatars_v1',
          'leyeco_current_user',
          'leyeco_current_user_v1',
          'leyeco_firebase_session_v1',
        ].forEach((k) => {
          try {
            global.localStorage.removeItem(k);
          } catch (e) {
            // ignore
          }
        });
        global.localStorage.setItem('leyeco_real_mode_v2', '1');
      }
    } catch (e) {
      // ignore storage access errors
    }
  })();

  /**
   * Official FM-PUR-05 6-slot signatory workflow order.
   */
  const SIGNATORY_SLOTS = [
    {
      slotKey: 'requested_by',
      stageName: 'Requestor',
      boxTitle: 'Requested by:',
      roleLabel: 'Name & Signature',
    },
    {
      slotKey: 'recommending_approval',
      stageName: 'Department Head',
      boxTitle: 'Recommending Approval:',
      roleLabel: 'Section Head/ Div. Head/Department Head',
    },
    {
      slotKey: 'inventory_checked',
      stageName: 'Warehouse Section Head',
      boxTitle: 'Inventory Checked:',
      roleLabel: 'Warehouse Head',
    },
    {
      slotKey: 'budget_approved',
      stageName: 'Budget Officer',
      boxTitle: 'Budget Approved:',
      roleLabel: 'Acctg. Div. Supervisor/Budget Officer',
    },
    {
      slotKey: 'checked_by',
      stageName: 'Auditor',
      boxTitle: 'Checked by:',
      roleLabel: 'Internal Auditor',
    },
    {
      slotKey: 'approved_by',
      stageName: 'General Manager',
      boxTitle: 'Approved By:',
      roleLabel: 'General Manager',
    },
  ];

  const STAGE_FLOW = [
    'Department Head',
    'Warehouse Section Head',
    'Budget Officer',
    'Auditor',
    'General Manager',
    'BAC Canvassing',
  ];

  // Stage 2: Exact canonical status mapping per sequential stage transition
  const STAGE_STATUS_MAP = {
    'Department Head': 'Pending Dept Head',
    'Warehouse Section Head': 'Pending Stock Check',
    'Budget Officer': 'Pending Funds Check',
    Auditor: 'Pending Pre-Audit',
    'General Manager': 'Pending GM Approval',
    'BAC Canvassing': 'For BAC Canvassing',
    'Completed - Issued from Stock': 'Completed - Issued from Stock',
  };

  // Stage 2: Default signatories (loaded from Firestore config/signatories when customized in Admin)
  const DEFAULT_STAGE_SIGNATORIES = {
    'Budget Officer': {
      fullName: 'Abraham Mendiola Abarca, Jr.',
      roleLabel: 'Accounting Div. Supervisor/Budget Officer',
    },
    Auditor: {
      fullName: 'Renee Aguirre Ong, CPA',
      roleLabel: 'Internal Audit Dept. Manager',
    },
    'General Manager': {
      fullName: 'Dr. Allan Lamparaz Laniba, OFS',
      roleLabel: 'General Manager',
    },
  };

  function generateRisControlNo() {
    const year = new Date().getFullYear();
    const rand = String(Math.floor(1000 + Math.random() * 9000));
    return `RIS-${year}-${rand}`;
  }

  function isValidStageTransition(currentStage, roleKey) {
    const canonicalRole = normalizeApproverRoleKey(roleKey);
    const canonicalStage = normalizeApproverRoleKey(currentStage);
    if (!canonicalRole || !canonicalStage) return false;
    return canonicalRole === canonicalStage;
  }

  const ROLE_TO_SLOT = {
    Requestor: 'requested_by',
    'Department Head': 'recommending_approval',
    'Warehouse Section Head': 'inventory_checked',
    'Budget Officer': 'budget_approved',
    Auditor: 'checked_by',
    'General Manager': 'approved_by',
  };

  const BAC_COMMITTEE_SLOTS = [
    { key: 'BAC Secretary', label: 'BAC Secretary / TWG', defaultName: '' },
    { key: 'BAC Member', label: 'BAC Committee Member 1', defaultName: '' },
    { key: 'BAC Member 2', label: 'BAC Committee Member 2', defaultName: '' },
    { key: 'BAC Chairperson', label: 'BAC Chairperson', defaultName: '' },
  ];

  function formatNow() {
    return new Date().toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatDateOnly(dateObj = new Date()) {
    return dateObj.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    });
  }

  function createEmptySignatories(overrides = {}) {
    const base = {
      requested_by: {
        name: '',
        role_label: 'Name & Signature',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
      recommending_approval: {
        name: '',
        role_label: 'Section Head/ Div. Head/Department Head',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
      inventory_checked: {
        name: '',
        role_label: 'Warehouse Head',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
      budget_approved: {
        name: '',
        role_label: 'Acctg. Div. Supervisor/Budget Officer',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
      checked_by: {
        name: '',
        role_label: 'Internal Auditor',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
      approved_by: {
        name: '',
        role_label: 'General Manager',
        signature_data_url: null,
        signed_at: null,
        status: 'pending',
      },
    };

    Object.keys(overrides).forEach((slotKey) => {
      if (base[slotKey]) {
        base[slotKey] = Object.assign({}, base[slotKey], overrides[slotKey]);
      }
    });

    return base;
  }

  function defaultUsersSignatures() {
    return {};
  }

  function defaultRequisitions() {
    return [];
  }

  function defaultChangeRequests() {
    return [];
  }

  function defaultSigHistory() {
    return [];
  }

  const IN_MEMORY_DB_KEYS = new Set([
    STORAGE_KEYS.REQUISITIONS,
    STORAGE_KEYS.USERS_SIGNATURES,
    STORAGE_KEYS.USER_SIGNATURES,
    STORAGE_KEYS.CHANGE_REQUESTS,
    STORAGE_KEYS.SIG_HISTORY,
    STORAGE_KEYS.AOCS,
    STORAGE_KEYS.PURCHASE_ORDERS,
    STORAGE_KEYS.ARCHIVE,
    STORAGE_KEYS.NOTIFICATIONS,
    STORAGE_KEYS.DRAFTS,
    'leyeco_requisitions_v1',
    'leyeco_profiles_v1',
    'leyeco_firebase_mirror_v1',
    'leyeco_notifications_owner_v1',
  ]);
  const cloudMemoryStore = new Map();
  let lastNotifCacheOwnerKey = '';

  function purgeInMemoryDbKeysFromLocalStorage() {
    try {
      if (!global.localStorage) return;
      IN_MEMORY_DB_KEYS.forEach((k) => global.localStorage.removeItem(k));
    } catch (_e) {
      // ignore storage errors
    }
  }
  purgeInMemoryDbKeysFromLocalStorage();

  function isWeakDisplayName(val, email = '') {
    const clean = String(val || '').trim();
    if (!clean || clean.length < 2) return true;
    if (clean.includes('@')) return true;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const localPart = cleanEmail.includes('@') ? cleanEmail.split('@')[0] : '';
    if (localPart && clean.toLowerCase() === localPart) return true;
    return new Set([
      'staff',
      'staff user',
      'staff requestor',
      'user',
      'requestor',
      'authorized signatory',
      'canvasing staff',
      'canvassing staff',
      'warehouse head',
      'warehouse section head',
      'budget officer',
      'auditor',
      'internal auditor',
      'general manager',
      'department head',
      'admin',
    ]).has(clean.toLowerCase());
  }

  function getAuthoritativeSessionUser() {
    const fbUser = global.LeyecoFirebaseSDK?.getAuthUser?.() || null;
    const popUser =
      typeof global.LeyecoUserPopover?.getCurrentUser === 'function'
        ? global.LeyecoUserPopover.getCurrentUser()
        : null;
    const dataset = global.document?.body?.dataset || {};
    const uid = String(fbUser?.uid || popUser?.uid || '').trim();
    const email = String(fbUser?.email || popUser?.email || '').trim().toLowerCase();
    const popFullName = String(popUser?.full_name || popUser?.fullName || popUser?.name || '').trim();
    const fbDisplay = String(fbUser?.displayName || '').trim();
    const dsName = String(dataset.userName || '').trim();
    const fullName =
      (!isWeakDisplayName(popFullName, email) && popFullName) ||
      (!isWeakDisplayName(fbDisplay, email) && fbDisplay) ||
      popFullName ||
      fbDisplay ||
      dsName ||
      '';
    const role = String(popUser?.role || popUser?.primaryRole || dataset.userRole || dataset.approverRole || '').trim();
    const secondaryRole = String(popUser?.secondary_role || popUser?.secondaryRole || '').trim();
    const rawRoles = Array.isArray(popUser?.roles) ? popUser.roles : [];
    const roles = Array.from(
      new Set(
        [...rawRoles, role, secondaryRole]
          .map((r) => String(r || '').trim())
          .filter(Boolean)
      )
    );
    const department = String(popUser?.department || dataset.userDept || '').trim();
    const gender = popUser?.gender === 'female' || popUser?.gender === 'male' ? popUser.gender : '';
    const id = popUser?.id ? Number(popUser.id) : null;
    if (!uid && !email && !fullName) return null;
    return {
      uid,
      id,
      email,
      full_name: fullName,
      fullName: fullName,
      name: fullName,
      role,
      primaryRole: role,
      secondary_role: secondaryRole,
      secondaryRole,
      roles,
      department,
      gender,
    };
  }

  function isAdminRoleString(val) {
    const r = String(val || '').trim().toLowerCase();
    return r === 'admin' || r === 'super_admin';
  }

  function isApproverOrAdminRole(user) {
    if (!user) return false;
    const rawRoles = Array.isArray(user.roles) ? user.roles : [];
    const roles = [...rawRoles, user.role, user.secondary_role, user.secondaryRole].map((r) =>
      String(r || '').trim().toLowerCase()
    );
    if (roles.some((r) => r === 'admin' || r === 'super_admin')) return true;
    return roles.some((r) =>
      [
        'department head',
        'warehouse head',
        'warehouse section head',
        'budget officer',
        'auditor',
        'internal auditor',
        'general manager',
        'bac member',
        'bac member 2',
        'bac vice-chairperson',
        'bac vice -chairperson',
        'bac chairperson',
        'bac secretary',
      ].includes(r)
    );
  }

  function isRequisitionOwnedByCaller(req, user = getAuthoritativeSessionUser()) {
    if (!req || !user) return false;
    const allRoles = Array.isArray(user.roles) ? user.roles : [];
    if (
      isAdminRoleString(user.role) ||
      isAdminRoleString(user.secondary_role) ||
      allRoles.some((r) => isAdminRoleString(r))
    ) {
      return true;
    }
    const uUid = String(user.uid || '').trim();
    const rUid = String(req.ownerUid || '').trim();
    if (uUid && rUid) return uUid === rUid;
    const uEmail = String(user.email || '').trim().toLowerCase();
    const rEmail = String(req.requestor_email || '').trim().toLowerCase();
    if (uEmail && rEmail) return uEmail === rEmail;
    return false;
  }

  function readJson(key, fallbackFactory) {
    if (!cloudMemoryStore.has(key)) {
      return fallbackFactory();
    }
    try {
      return JSON.parse(JSON.stringify(cloudMemoryStore.get(key)));
    } catch (_e) {
      return fallbackFactory();
    }
  }

  function writeJson(key, value) {
    try {
      cloudMemoryStore.set(key, JSON.parse(JSON.stringify(value)));
    } catch (_e) {
      cloudMemoryStore.set(key, value);
    }
    try {
      if (global.localStorage) {
        global.localStorage.removeItem(key);
      }
    } catch (_e) {
      // ignore storage errors
    }
  }

  /* --------------------------------------------------------------------------
   * MySQL + PHP Backend Sync Engine (`php/api/*.php`) with In-Tab Subscribers
   * ----------------------------------------------------------------------- */
  const inTabSubscribers = new Set();
  const quoteCellTimers = {};
  let serverHydrated = false;
  let initialSyncSettled = false;
  let syncPromise = null;
  let lastFocusSyncAt = 0;

  setTimeout(() => {
    if (!initialSyncSettled && !serverHydrated) {
      initialSyncSettled = true;
      notifyStoreListeners(null);
    }
  }, 3500);

  let batchedStoreNotifyTimer = null;

  function notifyStoreListeners(changedKey = null) {
    inTabSubscribers.forEach((cb) => {
      try {
        cb(changedKey);
      } catch (err) {
        // ignore listener error
      }
    });
    global.LeyecoUserPopover?.refreshNotifications?.();
    global.dispatchEvent(new CustomEvent('leyeco:store-synced', { detail: { key: changedKey } }));
  }

  function scheduleBatchedStoreNotify() {
    if (batchedStoreNotifyTimer) return;
    batchedStoreNotifyTimer = setTimeout(() => {
      batchedStoreNotifyTimer = null;
      notifyStoreListeners(null);
    }, 45);
  }

  function applyServerPayload(data) {
    if (!data || typeof data !== 'object') return;
    let touched = false;
    let sigDataTouched = false;
    const prevSigState = getCurrentUserSignatureState();
    const prevSig = prevSigState?.specimenSignature || '';

    if (data.profiles && typeof data.profiles === 'object') {
      writeJson(STORAGE_KEYS.USERS_SIGNATURES, data.profiles);
      touched = true;
      sigDataTouched = true;
    }
    if (data.userSignatures && typeof data.userSignatures === 'object') {
      const nextUserSigs =
        data.replaceUserSignatures || data.driver === 'firebase-cloud'
          ? data.userSignatures
          : Object.assign({}, getUserSignatures(), data.userSignatures);
      writeJson(STORAGE_KEYS.USER_SIGNATURES, nextUserSigs);
      touched = true;
      sigDataTouched = true;
    }
    if (Array.isArray(data.requisitions)) {
      writeJson(STORAGE_KEYS.REQUISITIONS, sortRequisitionsNewestFirst(data.requisitions));
      touched = true;
    }
    if (Array.isArray(data.changeRequests)) {
      writeJson(STORAGE_KEYS.CHANGE_REQUESTS, data.changeRequests);
      touched = true;
      sigDataTouched = true;
    }
    if (Array.isArray(data.sigHistory)) {
      writeJson(STORAGE_KEYS.SIG_HISTORY, data.sigHistory);
      touched = true;
      sigDataTouched = true;
    }
    if (Array.isArray(data.aocs)) {
      writeJson(STORAGE_KEYS.AOCS, data.aocs);
      touched = true;
    }
    if (Array.isArray(data.purchaseOrders)) {
      writeJson(STORAGE_KEYS.PURCHASE_ORDERS, data.purchaseOrders);
      touched = true;
    }
    if (Array.isArray(data.archive)) {
      writeJson(STORAGE_KEYS.ARCHIVE, data.archive);
      touched = true;
    }
    if (Array.isArray(data.notifications)) {
      const curOwner = readSessionNotifIdentity();
      if (curOwner.ownerKey) {
        try {
          global.localStorage?.setItem?.('leyeco_notifications_owner_v1', curOwner.ownerKey);
        } catch (_e) {
          // ignore
        }
      }
      const deduped = new Map();
      data.notifications.forEach((n) => {
        if (!n || !isNotificationOwnedBySession(n, curOwner)) return;
        const titleLower = String(n.title || '').trim().toLowerCase();
        const tRoleLower = String(n.targetRole || '').trim().toLowerCase();
        const refKey = String(n.targetEmail || n.ref || curOwner.email || '').trim().toLowerCase();
        const key = titleLower.includes('account activated')
          ? `acct_activated:${refKey}`
          : tRoleLower !== 'admin' && titleLower.includes('your account & signature are activated')
            ? `sig_first_act:${refKey}`
            : tRoleLower !== 'admin' && titleLower.includes('welcome back — signature active again')
              ? `sig_welcome_back:${refKey}`
              : tRoleLower !== 'admin' &&
                  (titleLower.startsWith('welcome to requisition system') ||
                    titleLower.startsWith('welcome to leyeco') ||
                    titleLower.startsWith('welcome back'))
                ? `welcome_login:${refKey}:${titleLower.startsWith('welcome back') ? 'back' : 'first'}`
                : String(n.id || `${titleLower}|${refKey}|${n.timestamp || ''}`);
        const prev = deduped.get(key);
        if (!prev) {
          deduped.set(key, n);
        } else if (key.startsWith('welcome_login:') && n.read && !prev.read) {
          prev.read = true;
          if (!prev.readAt && n.readAt) prev.readAt = n.readAt;
        }
      });
      writeJson(STORAGE_KEYS.NOTIFICATIONS, Array.from(deduped.values()));
      touched = true;
    }
    if (Array.isArray(data.drafts)) {
      const existingLocal = readJson(STORAGE_KEYS.DRAFTS, () => []);
      const cloudMap = new Map();
      data.drafts.forEach((d) => {
        if (!d) return;
        const id = String(d.draftId || d.id || '').trim();
        if (!id) return;
        cloudMap.set(id, Object.assign({}, d, { id, draftId: id, offlineOnly: false }));
      });
      if (Array.isArray(existingLocal)) {
        existingLocal.forEach((loc) => {
          if (!loc) return;
          const id = String(loc.draftId || loc.id || '').trim();
          if (!id) return;
          if (!cloudMap.has(id) && loc.offlineOnly) {
            cloudMap.set(id, loc);
          } else if (cloudMap.has(id)) {
            const c = cloudMap.get(id);
            if (Number(loc.updatedAtMs || 0) > Number(c.updatedAtMs || 0) && loc.offlineOnly) {
              cloudMap.set(id, loc);
            }
          }
        });
      }
      const mergedDrafts = Array.from(cloudMap.values()).sort(
        (a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0)
      );
      writeJson(STORAGE_KEYS.DRAFTS, mergedDrafts);
      touched = true;
    }

    if (sigDataTouched) {
      const nextSigState = getCurrentUserSignatureState();
      const nextSig = nextSigState?.specimenSignature || '';
      const curSession = resolveSessionUserObj();
      const curEmail = String(curSession?.email || '').trim().toLowerCase();
      const userRec = curEmail ? getUserSignatures()[curEmail] : null;

      if (nextSig && !isSamplePlaceholderSignature(nextSig)) {
        const curSessionSig = getSessionLoginSignature();
        const changedLive = Boolean(prevSig && nextSig !== prevSig);
        const curSessionSigArchived =
          Boolean(curSessionSig) &&
          curSessionSig !== nextSig &&
          getSigHistory().some(
            (h) =>
              h &&
              h.status === 'Archived' &&
              h.signatureDataUrl === curSessionSig &&
              (!curEmail || String(h.ownerEmail || h.email || '').trim().toLowerCase() === curEmail || !h.email)
          );
        if (changedLive || curSessionSigArchived) {
          setSessionLoginSignature(nextSig);
        }
      }

      if (
        curSession &&
        userRec?.fullName &&
        !isWeakDisplayName(userRec.fullName, curEmail) &&
        (!curSession.full_name || isWeakDisplayName(curSession.full_name, curEmail)) &&
        userRec.fullName !== curSession.full_name
      ) {
        try {
          const updatedSession = Object.assign({}, curSession, {
            full_name: userRec.fullName,
            fullName: userRec.fullName,
          });
          global.dispatchEvent(new CustomEvent('leyeco:user-updated', { detail: { user: updatedSession } }));
        } catch (_e) {
          // ignore
        }
      }

      try {
        global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
      } catch (_e) {
        // ignore
      }
    }

    if (touched) {
      serverHydrated = true;
      scheduleBatchedStoreNotify();
    }
  }

  function handleUnauthorizedResponse(status, data) {
    if (status === 401) {
      try {
        localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
        localStorage.removeItem('leyeco_firebase_session_v1');
      } catch (_e) {
        // ignore
      }
      window.location.replace((data && data.redirect) || '../auth/index.html?auth=expired');
    } else if (status === 403 && data && data.authorized === false && data.redirect) {
      window.location.replace(data.redirect);
    }
  }

  async function apiPost(endpoint, payload) {
    try {
      const route = `api/${String(endpoint || '').replace(/\.php$/i, '')}`;
      const res = await global.LeyecoData.fetch(route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return null;
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        handleUnauthorizedResponse(res.status, data);
        return null;
      }
      if (res.ok && data && data.success) {
        applyServerPayload(data);
        return data;
      }
    } catch (err) {
      // Offline localStorage mode continues cleanly
    }
    return null;
  }

  let lastSyncFromServerAt = 0;
  async function syncFromServer({ force = false } = {}) {
    if (syncPromise) return syncPromise;
    const sdk = global.LeyecoFirebaseSDK;
    if (sdk?.isQuotaExhaustedRecently?.()) return false;
    if (sdk?.isSignedIn?.()) {
      startCloudLiveSyncIfSignedIn();
    }
    if (!force && sdk?.isLiveSyncActive?.() && serverHydrated) {
      return true;
    }
    if (!force && Date.now() - lastSyncFromServerAt < 30000 && serverHydrated) {
      return true;
    }
    lastSyncFromServerAt = Date.now();
    syncPromise = (async () => {
      try {
        const res = await global.LeyecoData.fetch('api/state', {
          method: 'GET',
          cache: 'no-store',
        });
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return false;
        const data = await res.json();
        if (res.status === 401 || res.status === 403) {
          handleUnauthorizedResponse(res.status, data);
          return false;
        }
        if (res.ok && data && data.success) {
          applyServerPayload(data);
          return true;
        }
      } catch (err) {
        // Server offline
      } finally {
        syncPromise = null;
        if (!initialSyncSettled) {
          initialSyncSettled = true;
          if (!serverHydrated) {
            notifyStoreListeners(null);
          }
        }
      }
      return false;
    })();
    return syncPromise;
  }

  function applyCloudState(payload) {
    if (!payload || typeof payload !== 'object') return false;
    applyServerPayload(payload);
    return true;
  }

  async function refreshFromCloud() {
    const sdk = global.LeyecoFirebaseSDK;
    if (sdk && typeof sdk.fetchCloudState === 'function') {
      try {
        await sdk.ready;
        if (sdk.isSignedIn?.()) {
          const data = await sdk.fetchCloudState(getAuthoritativeSessionUser(), { force: true });
          if (data && data.success) {
            applyServerPayload(data);
            return true;
          }
        }
      } catch (_err) {
        // Fall through to syncFromServer fallback
      }
    }
    return syncFromServer({ force: true });
  }

  function pushServerWorkflow(payload) {
    if (!payload || typeof payload !== 'object' || typeof global.fetch !== 'function') return;
    let url = '/api/db/workflow/sync';
    try {
      if (global.LeyecoData?.rootUrl) {
        url = new URL('api/db/workflow/sync', global.LeyecoData.rootUrl).href;
      }
    } catch (_e) {
      url = '/api/db/workflow/sync';
    }
    try {
      global.fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LeyecoApp',
        },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch (_err) {
      // ignore network fallback error
    }
  }

  function hasFirebaseBridgeScript() {
    try {
      if (typeof document === 'undefined') return false;
      if (document.readyState === 'loading') return true;
      return Boolean(document.querySelector('script[src*="firebase-sdk-bridge"]'));
    } catch (_e) {
      return false;
    }
  }

  async function waitForCloudSdk(timeoutMs = 15000) {
    if (global.LeyecoFirebaseSDK) return global.LeyecoFirebaseSDK;
    if (!hasFirebaseBridgeScript()) return null;
    return await new Promise((resolve) => {
      let settled = false;
      let pollId = null;
      let timerId = null;
      const finish = (sdk) => {
        if (settled) return;
        settled = true;
        if (pollId) clearInterval(pollId);
        if (timerId) clearTimeout(timerId);
        try {
          global.removeEventListener?.('leyeco:firebase-sdk-ready', onReadyEvent);
        } catch (_e) {
          // ignore
        }
        resolve(sdk || null);
      };
      const onReadyEvent = () => {
        if (global.LeyecoFirebaseSDK) finish(global.LeyecoFirebaseSDK);
      };
      try {
        global.addEventListener?.('leyeco:firebase-sdk-ready', onReadyEvent, { once: true });
      } catch (_e) {
        // ignore
      }
      pollId = setInterval(() => {
        if (global.LeyecoFirebaseSDK) {
          finish(global.LeyecoFirebaseSDK);
        } else if (typeof document !== 'undefined' && document.readyState === 'complete' && !hasFirebaseBridgeScript()) {
          finish(null);
        }
      }, 50);
      timerId = setTimeout(() => finish(global.LeyecoFirebaseSDK || null), timeoutMs);
    });
  }

  function pushCloud(taskFn) {
    if (typeof taskFn !== 'function') return;
    waitForCloudSdk()
      .then((sdk) => {
        if (!sdk) return null;
        return Promise.resolve(sdk.ready).then(() => {
          if (!sdk.isSignedIn()) return null;
          return taskFn(sdk);
        });
      })
      .catch((err) => {
        console.error('Cloud sync error:', err);
      });
  }

  let activeCloudSyncUid = '';
  function startCloudLiveSyncIfSignedIn() {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk || !sdk.isSignedIn()) {
      activeCloudSyncUid = '';
      return;
    }
    const authUid = String(sdk.getAuthUser?.()?.uid || '').trim();
    const activeUser = getAuthoritativeSessionUser();
    const roleSig = [
      String(activeUser?.role || '').trim().toLowerCase(),
      String(activeUser?.secondary_role || activeUser?.secondaryRole || '').trim().toLowerCase(),
      ...(Array.isArray(activeUser?.roles)
        ? activeUser.roles.map((r) => String(r || '').trim().toLowerCase())
        : []),
    ]
      .filter(Boolean)
      .sort()
      .join(',');
    const syncKey = `${authUid || 'signed_in'}|${roleSig}`;
    if (authUid && activeCloudSyncUid === syncKey && sdk.isLiveSyncActive?.()) return;
    activeCloudSyncUid = syncKey;
    sdk.startLiveSync(activeUser, (partial) => {
      if (!partial) return;
      const merged = {};
      if (partial.profiles && typeof partial.profiles === 'object') {
        merged.profiles = partial.replaceProfiles
          ? partial.profiles
          : Object.assign({}, getProfiles(), partial.profiles);
      }
      if (partial.userSignatures && typeof partial.userSignatures === 'object') {
        merged.userSignatures = partial.userSignatures;
        merged.replaceUserSignatures = true;
      }
      if (Array.isArray(partial.requisitions)) {
        merged.requisitions = partial.requisitions;
      }
      if (Array.isArray(partial.aocs)) {
        merged.aocs = partial.aocs;
      }
      if (Array.isArray(partial.purchaseOrders)) {
        merged.purchaseOrders = partial.purchaseOrders;
      }
      if (Array.isArray(partial.changeRequests)) {
        merged.changeRequests = partial.changeRequests;
      }
      if (Array.isArray(partial.sigHistory)) {
        merged.sigHistory = partial.sigHistory.slice().sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
      }
      if (Array.isArray(partial.notifications)) {
        const curOwner = readSessionNotifIdentity();
        const existingLocal = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications).filter((n) =>
          isNotificationOwnedBySession(n, curOwner)
        );
        const mergedNotifMap = new Map();
        const pushNotif = (item) => {
          if (!item || !isNotificationOwnedBySession(item, curOwner)) return;
          const titleLower = String(item.title || '').trim().toLowerCase();
          const tRoleLower = String(item.targetRole || '').trim().toLowerCase();
          const refKey = String(item.targetEmail || item.ref || curOwner.email || '').trim().toLowerCase();
          const key = titleLower.includes('account activated')
            ? `acct_activated:${refKey}`
            : tRoleLower !== 'admin' && titleLower.includes('your account & signature are activated')
              ? `sig_first_act:${refKey}`
              : tRoleLower !== 'admin' && titleLower.includes('welcome back — signature active again')
                ? `sig_welcome_back:${refKey}`
                : tRoleLower !== 'admin' &&
                    (titleLower.startsWith('welcome to requisition system') ||
                      titleLower.startsWith('welcome to leyeco') ||
                      titleLower.startsWith('welcome back'))
                  ? `welcome_login:${refKey}:${titleLower.startsWith('welcome back') ? 'back' : 'first'}`
                  : String(item.id || `${titleLower}|${refKey}|${item.timestamp || ''}`);
          const prev = mergedNotifMap.get(key);
          if (!prev) {
            mergedNotifMap.set(key, item);
          } else if (key.startsWith('welcome_login:') && item.read && !prev.read) {
            prev.read = true;
            if (!prev.readAt && item.readAt) prev.readAt = item.readAt;
          }
        };
        partial.notifications.forEach(pushNotif);
        existingLocal.forEach((n) => {
          if (String(n.title || '').toLowerCase().includes('account activated')) {
            pushNotif(n);
          }
        });
        merged.notifications = Array.from(mergedNotifMap.values())
          .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
          .slice(0, 50);
      }
      if (Object.keys(merged).length) {
        applyServerPayload(merged);
      }
    });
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
    const baseQty = Number(item.qty ?? 0);
    return Number.isFinite(baseQty) && baseQty >= 0 ? baseQty : 0;
  }

  function computeRequestedRequisitionTotal(req) {
    return (req?.items || []).reduce((sum, item) => {
      const qty = Number(item.qty ?? 0);
      const cost = Number(item.est_unit_cost ?? item.cost ?? 0);
      return sum + (Number.isFinite(qty) ? qty : 0) * (Number.isFinite(cost) ? cost : 0);
    }, 0);
  }

  function computeRequisitionTotal(req) {
    return (req?.items || []).reduce((sum, item) => {
      const qty = parseEffectivePurchaseQty(item);
      const cost = Number(item.est_unit_cost ?? item.cost ?? 0);
      return sum + qty * (Number.isFinite(cost) ? cost : 0);
    }, 0);
  }

  function hasWarehouseBalanceAdjustment(req) {
    return (req?.items || []).some((item) => {
      const rawBal = String(item?.balance_for_purchase ?? '').trim();
      if (!rawBal) return false;
      const effQty = parseEffectivePurchaseQty(item);
      const reqQty = Number(item?.qty ?? 0);
      return Number.isFinite(reqQty) && Math.abs(effQty - reqQty) > 0.0001;
    });
  }

  function getUserRoles(userOverride = null) {
    const u = userOverride && typeof userOverride === 'object' ? userOverride : resolveSessionUserObj() || {};
    const primary = String(u.role || u.primaryRole || '').trim();
    const secondary = String(u.secondary_role || u.secondaryRole || '').trim();
    const roles = [];
    if (primary) roles.push(primary);
    if (secondary && secondary.toLowerCase() !== primary.toLowerCase()) roles.push(secondary);
    return roles;
  }

  function isUserAdmin(userOverride = null) {
    return getUserRoles(userOverride).some((r) => {
      const lower = r.toLowerCase();
      return lower === 'admin' || lower === 'super_admin';
    });
  }

  function isSelfApprovalBlocked(_req, _userOverride = null) {
    // Own-role stages auto-approve on submission and authorized approvers are allowed to sign their own role stage.
    return false;
  }

  /* --------------------------------------------------------------------------
   * Users & Signatures Registry (`leyeco_users_signatures`)
   * ----------------------------------------------------------------------- */
  function getProfiles() {
    const stored = readJson(STORAGE_KEYS.USERS_SIGNATURES, defaultUsersSignatures);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  }

  function buildDefaultUserSignatures() {
    return {};
  }

  function getUserSignatures() {
    const map = readJson(STORAGE_KEYS.USER_SIGNATURES, buildDefaultUserSignatures);
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      return {};
    }
    return map;
  }

  function saveUserSignatures(map) {
    writeJson(STORAGE_KEYS.USER_SIGNATURES, map || {});
    return map || {};
  }

  function resolveSessionUserObj() {
    return getAuthoritativeSessionUser();
  }

  function getCurrentUserSignatureState(roleKeyOverride = '') {
    const cur = resolveSessionUserObj();
    const email = String(cur?.email || '').trim().toLowerCase();
    const role = cur?.role || roleKeyOverride || '';
    const roleKey = roleKeyOverride || role || '';
    const profiles = getProfiles();
    const roleProfile = roleKey && profiles[roleKey] ? profiles[roleKey] : null;
    const userSigs = getUserSignatures();
    const userRec = email ? userSigs[email] : null;

    let specimenSignature = null;
    let registeredAt = null;

    if (email) {
      if (userRec && Object.prototype.hasOwnProperty.call(userRec, 'specimenSignature')) {
        specimenSignature = userRec.specimenSignature || null;
        registeredAt = userRec.registeredAt || null;
      } else if (
        roleProfile &&
        roleProfile.email &&
        String(roleProfile.email).trim().toLowerCase() === email &&
        !Object.prototype.hasOwnProperty.call(userSigs, email)
      ) {
        specimenSignature = roleProfile.specimenSignature || null;
        registeredAt = roleProfile.registeredAt || null;
      }
      if (
        roleProfile?.simulateFirstLogin &&
        (!roleProfile.email || String(roleProfile.email).trim().toLowerCase() === email)
      ) {
        specimenSignature = null;
      }
    } else if (roleProfile) {
      specimenSignature = !roleProfile.simulateFirstLogin ? roleProfile.specimenSignature || null : null;
      registeredAt = roleProfile.registeredAt || null;
    }

    const curSessionName = String(cur?.full_name || cur?.fullName || cur?.name || '').trim();
    const userRecName = String(userRec?.fullName || '').trim();
    const roleProfileName = String(roleProfile?.fullName || '').trim();
    const resolvedFullName =
      (!isWeakDisplayName(curSessionName, email) && curSessionName) ||
      (!isWeakDisplayName(userRecName, email) && userRecName) ||
      (!isWeakDisplayName(roleProfileName, email) && roleProfileName) ||
      curSessionName ||
      userRecName ||
      roleProfileName ||
      role ||
      'Staff User';

    return {
      email,
      fullName: resolvedFullName,
      role: cur?.role || userRec?.role || role || roleProfile?.role || 'Staff',
      department: cur?.department || userRec?.department || roleProfile?.department || 'Requisition System',
      roleKey,
      specimenSignature,
      hasSignature: Boolean(specimenSignature),
      registeredAt,
    };
  }

  function registerUserInitialSignature({
    email = '',
    fullName = '',
    role = '',
    department = '',
    roleKey = '',
    signatureDataUrl = '',
  } = {}) {
    if (!signatureDataUrl) return null;
    const normEmail = String(email || '').trim().toLowerCase();
    const resolvedRoleKey = roleKey || role || '';
    const curSession = resolveSessionUserObj();
    const targetEmail = normEmail || String(curSession?.email || '').trim().toLowerCase();
    const paramName = String(fullName || '').trim();
    const sessionName = String(curSession?.full_name || curSession?.fullName || curSession?.name || '').trim();
    const resolvedName =
      (!isWeakDisplayName(paramName, targetEmail) && paramName) ||
      (!isWeakDisplayName(sessionName, targetEmail) && sessionName) ||
      paramName ||
      sessionName ||
      resolvedRoleKey ||
      'Staff User';
    const resolvedRole = role || resolvedRoleKey || 'Staff';
    const resolvedDept = department || 'Requisition System';
    const nowLabel = formatNow();

    const userSigRecord = {
      uid: curSession?.uid || '',
      email: targetEmail,
      fullName: resolvedName,
      role: resolvedRole,
      roleKey: resolvedRoleKey || resolvedRole,
      department: resolvedDept,
      specimenSignature: signatureDataUrl,
      registeredAt: nowLabel,
      updatedAt: nowLabel,
    };
    if (normEmail) {
      const map = getUserSignatures();
      userSigRecord.registeredAt = map[normEmail]?.registeredAt || nowLabel;
      map[normEmail] = userSigRecord;
      saveUserSignatures(map);
    }

    const profiles = getProfiles();
    let updatedProfile = null;
    if (resolvedRoleKey && profiles[resolvedRoleKey]) {
      const rp = profiles[resolvedRoleKey];
      const rpEmail = String(rp.email || '').trim().toLowerCase();
      if (!rpEmail || !normEmail || rpEmail === normEmail || rp.simulateFirstLogin) {
        updatedProfile = saveProfile(
          resolvedRoleKey,
          {
            fullName: resolvedName,
            email: normEmail || rp.email || '',
            department: resolvedDept || rp.department,
            specimenSignature: signatureDataUrl,
            registeredAt: nowLabel,
            simulateFirstLogin: false,
          },
          { skipRemote: true }
        );
      }
    }

    const history = getSigHistory();
    history.forEach((item) => {
      const matchEmail = normEmail && item.email && String(item.email).toLowerCase() === normEmail;
      const matchRole = !normEmail && item.roleKey === resolvedRoleKey;
      if ((matchEmail || matchRole) && item.status === 'Active') {
        item.status = 'Archived';
      }
    });

    const newEntry = {
      id: Date.now(),
      ownerUid: curSession?.uid || undefined,
      roleKey: resolvedRoleKey || resolvedRole,
      email: normEmail,
      ownerEmail: normEmail || undefined,
      approverName: resolvedName,
      role: resolvedRole,
      department: resolvedDept,
      signatureDataUrl,
      status: 'Active',
      reason: 'Initial Account Security Signature Registration',
      timestamp: nowLabel,
    };
    history.unshift(newEntry);
    writeJson(STORAGE_KEYS.SIG_HISTORY, history);

    pushCloud((sdk) => {
      const isCurrentAdmin = String(curSession?.role || '').trim().toLowerCase() === 'admin';
      const archiveTask =
        isCurrentAdmin && typeof sdk.archiveUserSignatureHistory === 'function'
          ? sdk.archiveUserSignatureHistory({
              ownerUid: curSession?.uid || '',
              roleKey: resolvedRoleKey,
              keepNumericId: newEntry.id,
            })
          : Promise.resolve();
      const tasks = [
        sdk.saveUserSignature(userSigRecord),
        archiveTask.then(() => sdk.createSignatureHistory(newEntry)),
      ];
      if (updatedProfile) {
        tasks.push(sdk.upsertApproverProfile(resolvedRoleKey, updatedProfile));
      }
      return Promise.all(tasks);
    });

    try {
      global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
    } catch (e) {
      // ignore
    }

    return getCurrentUserSignatureState(resolvedRoleKey);
  }

  function getAllRegisteredUserSignatures() {
    const baseProfiles = Object.values(getProfiles());
    const userMap = getUserSignatures();
    const userList = Object.values(userMap).filter((u) => u && u.email);
    const seenEmails = new Set();

    const normRoleStr = (v) => String(v || '').trim().toLowerCase();
    const normNameStr = (v) => String(v || '').trim().toLowerCase();

    const merged = baseProfiles.map((p) => {
      const em = String(p?.email || '').trim().toLowerCase();
      let uRec = em ? userMap[em] : null;
      if (!uRec) {
        const pRole = normRoleStr(p?.key || p?.roleKey || p?.role);
        const pName = normNameStr(p?.fullName);
        uRec =
          userList.find((u) => {
            const uEmail = String(u.email || '').trim().toLowerCase();
            if (seenEmails.has(uEmail)) return false;
            const uRole = normRoleStr(u.roleKey || u.role);
            const uName = normNameStr(u.fullName);
            return (pRole && uRole === pRole && (!pName || !uName || pName === uName));
          }) || null;
      }
      const matchedEmail = String(uRec?.email || em || '').trim().toLowerCase();
      if (matchedEmail) seenEmails.add(matchedEmail);
      if (uRec && uRec.specimenSignature && !p.simulateFirstLogin) {
        return Object.assign({}, p, {
          uid: uRec.uid || p.uid || '',
          email: matchedEmail || p.email || '',
          fullName: uRec.fullName || p.fullName,
          department: uRec.department || p.department,
          specimenSignature: uRec.specimenSignature,
          registeredAt: uRec.updatedAt || uRec.registeredAt || p.registeredAt,
        });
      }
      return p;
    });

    userList.forEach((uRec) => {
      const em = String(uRec?.email || '').trim().toLowerCase();
      if (!em || seenEmails.has(em)) return;
      seenEmails.add(em);
      merged.push({
        key: em,
        uid: uRec.uid || '',
        fullName: uRec.fullName || em,
        role: uRec.role || 'Staff',
        roleLabel: uRec.role || 'Staff',
        roleKey: uRec.roleKey || uRec.role || 'Staff',
        department: uRec.department || 'Requisition System',
        email: em,
        specimenSignature: uRec.specimenSignature || null,
        registeredAt: uRec.updatedAt || uRec.registeredAt || 'Registered',
        simulateFirstLogin: false,
      });
    });

    return merged;
  }

  function getProfile(roleKey) {
    const profiles = getProfiles();
    if (!profiles[roleKey]) {
      profiles[roleKey] = {
        key: roleKey,
        fullName: roleKey,
        role: roleKey,
        roleLabel: roleKey,
        department: 'Administration',
        email: '',
        specimenSignature: null,
        registeredAt: null,
        simulateFirstLogin: false,
      };
      writeJson(STORAGE_KEYS.USERS_SIGNATURES, profiles);
    }

    const normalizeRoleAlias = (val) => {
      const r = String(val || '').trim().toLowerCase();
      if (r === 'warehouse head' || r === 'warehouse section head') return 'warehouse head';
      if (r === 'bac secretary' || r === 'bac_secretary') {
        return 'bac_secretary';
      }
      if (r === 'requester' || r === 'requestor') return 'requestor';
      return r;
    };

    const baseProfile = Object.assign({}, profiles[roleKey]);
    try {
      const current = getAuthoritativeSessionUser();
      const targetNorm = normalizeRoleAlias(roleKey);
      const matchesRole =
        current &&
        (normalizeRoleAlias(current.role) === targetNorm ||
          (current.secondary_role && normalizeRoleAlias(current.secondary_role) === targetNorm));
      if (matchesRole) {
        if (current.full_name && !baseProfile.nameOverridden) {
          baseProfile.fullName = current.full_name;
        }
        if (current.department) {
          baseProfile.department = current.department;
        }
        if (current.gender === 'female' || current.gender === 'male') {
          baseProfile.gender = current.gender;
        }
        if (current.email) {
          baseProfile.email = current.email;
        }
      }
    } catch (e) {
      // ignore
    }

    return baseProfile;
  }

  function saveProfile(roleKey, updates, options = {}) {
    const profiles = getProfiles();
    profiles[roleKey] = Object.assign({}, getProfile(roleKey), updates);
    writeJson(STORAGE_KEYS.USERS_SIGNATURES, profiles);
    if (!options.skipRemote) {
      pushCloud((sdk) => sdk.upsertApproverProfile(roleKey, profiles[roleKey]));
    }
    return profiles[roleKey];
  }

  async function saveProfileAsync(roleKey, updates) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account first.');
    }
    const profiles = getProfiles();
    const nextProfile = Object.assign({}, getProfile(roleKey), updates);
    const saved = await sdk.upsertApproverProfile(roleKey, nextProfile);
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm saving profile changes. Please try again.');
    }
    profiles[roleKey] = nextProfile;
    writeJson(STORAGE_KEYS.USERS_SIGNATURES, profiles);
    return nextProfile;
  }

  function registerInitialSignature(roleKey, signatureDataUrl) {
    const curSession = resolveSessionUserObj();
    const normEmail = String(curSession?.email || '').trim().toLowerCase();
    const nowLabel = formatNow();
    const profile = saveProfile(
      roleKey,
      {
        fullName: curSession?.full_name || undefined,
        department: curSession?.department || undefined,
        email: normEmail || undefined,
        specimenSignature: signatureDataUrl,
        registeredAt: nowLabel,
        simulateFirstLogin: false,
      },
      { skipRemote: true }
    );

    const resolvedName = curSession?.full_name || profile.fullName || roleKey;
    const resolvedRole = curSession?.role || profile.role || roleKey;
    const resolvedDept = curSession?.department || profile.department || 'Requisition System';

    let userSigRecord = null;
    if (normEmail || curSession?.uid) {
      const userMap = getUserSignatures();
      userSigRecord = {
        uid: curSession?.uid || '',
        email: normEmail,
        fullName: resolvedName,
        role: resolvedRole,
        roleKey: roleKey || resolvedRole,
        department: resolvedDept,
        specimenSignature: signatureDataUrl,
        registeredAt: (normEmail && userMap[normEmail]?.registeredAt) || nowLabel,
        updatedAt: nowLabel,
      };
      if (normEmail) {
        userMap[normEmail] = userSigRecord;
        saveUserSignatures(userMap);
      }
    }

    const history = getSigHistory();
    history.forEach((item) => {
      if (!item || item.status !== 'Active') return;
      const itemEmail = String(item.ownerEmail || item.email || '').trim().toLowerCase();
      const sameOwner =
        (curSession?.uid && item.ownerUid && String(item.ownerUid) === String(curSession.uid)) ||
        (normEmail && itemEmail && itemEmail === normEmail) ||
        (!itemEmail && item.roleKey === roleKey);
      if (sameOwner) {
        item.status = 'Archived';
      }
    });
    const newEntry = {
      id: Date.now(),
      ownerUid: curSession?.uid || undefined,
      email: normEmail || undefined,
      ownerEmail: normEmail || undefined,
      roleKey,
      approverName: resolvedName,
      role: resolvedRole,
      department: resolvedDept,
      signatureDataUrl,
      status: 'Active',
      reason: 'Initial First-Login Signature Registration',
      timestamp: nowLabel,
    };
    history.unshift(newEntry);
    writeJson(STORAGE_KEYS.SIG_HISTORY, history);

    pushCloud((sdk) => {
      const tasks = [
        sdk.upsertApproverProfile(roleKey, profile),
        sdk.createSignatureHistory(newEntry),
      ];
      if (userSigRecord) {
        tasks.push(sdk.saveUserSignature(userSigRecord));
      }
      return Promise.all(tasks);
    });
    try {
      global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
    } catch (_e) {
      // ignore
    }
    return profile;
  }

  /* --------------------------------------------------------------------------
   * Requisitions CRUD (`leyeco_requisitions`)
   * ----------------------------------------------------------------------- */
  function parseRfSortKey(req) {
    const raw = String(req?.rf_control_no || '').trim();
    const seqMatch = raw.match(/^RF-(\d{4})-(\d+)$/i);
    if (seqMatch) {
      return {
        year: Number(seqMatch[1]) || 0,
        seq: Number(seqMatch[2]) || 0,
        id: Number(req?.id) || 0,
        raw,
      };
    }
    const match = raw.match(/(\d{4})-(\d+)/);
    return {
      year: match ? Number(match[1]) || 0 : 0,
      seq: match ? Number(match[2]) || 0 : 0,
      id: Number(req?.id) || 0,
      raw,
    };
  }

  function sortRequisitionsNewestFirst(list) {
    if (!Array.isArray(list)) return [];
    return [...list].sort((a, b) => {
      const ka = parseRfSortKey(a);
      const kb = parseRfSortKey(b);
      if (kb.year !== ka.year) return kb.year - ka.year;
      if (kb.seq !== ka.seq) return kb.seq - ka.seq;
      if (kb.id !== ka.id) return kb.id - ka.id;
      return kb.raw.localeCompare(ka.raw);
    });
  }

  function getRequisitions() {
    const list = readJson(STORAGE_KEYS.REQUISITIONS, defaultRequisitions);
    const sorted = sortRequisitionsNewestFirst(list);
    if (
      sorted.length > 0 &&
      (sorted.length !== list.length ||
      sorted.some((item, idx) => item !== list[idx]))
    ) {
      writeJson(STORAGE_KEYS.REQUISITIONS, sorted);
    }
    return sorted;
  }

  function saveRequisitions(list) {
    writeJson(STORAGE_KEYS.REQUISITIONS, sortRequisitionsNewestFirst(list));
  }

  function getRequisitionById(id) {
    return getRequisitions().find((r) => Number(r.id) === Number(id)) || null;
  }

  let lastIssuedNumericId = 0;
  const SAFE_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

  function randomCryptoInt(maxExclusive) {
    const max = Math.max(1, Math.floor(Number(maxExclusive) || 1));
    try {
      const cryptoObj = global.crypto || (typeof crypto !== 'undefined' ? crypto : null);
      if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        cryptoObj.getRandomValues(buf);
        return buf[0] % max;
      }
    } catch (_e) {
      // Fallback below
    }
    return Math.floor(Math.random() * max);
  }

  function randomUnambiguousCode(length = 4) {
    let out = '';
    for (let i = 0; i < length; i += 1) {
      out += SAFE_ID_ALPHABET[randomCryptoInt(SAFE_ID_ALPHABET.length)];
    }
    return out;
  }

  function hashShortToken(seed, length = 2) {
    const raw = String(seed || '').trim();
    if (!raw) return randomUnambiguousCode(length);
    let h = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let out = '';
    let val = h >>> 0;
    for (let i = 0; i < length; i += 1) {
      out += SAFE_ID_ALPHABET[val % SAFE_ID_ALPHABET.length];
      val = (Math.floor(val / SAFE_ID_ALPHABET.length) ^ ((val << 5) >>> 0)) >>> 0;
    }
    return out;
  }

  function generateUniqueNumericId(existingList = null) {
    const existingIds = new Set(
      (Array.isArray(existingList) ? existingList : [])
        .map((r) => Number(r?.id))
        .filter((n) => Number.isFinite(n) && n > 0)
    );
    const nowMs = Date.now();
    let candidate = nowMs * 1000 + randomCryptoInt(1000);
    while (candidate <= lastIssuedNumericId || existingIds.has(candidate)) {
      candidate = Math.max(lastIssuedNumericId, nowMs * 1000) + 1 + randomCryptoInt(17);
    }
    lastIssuedNumericId = candidate;
    return candidate;
  }

  function generateUniqueRequisitionDocId(numericId, ownerSeed = '') {
    const userTag = hashShortToken(ownerSeed, 4).toLowerCase();
    const randTag = randomUnambiguousCode(6).toLowerCase();
    return `req_${numericId}_${userTag}_${randTag}`;
  }

  function generateUniqueNotifDocId(numericId, ownerSeed = '') {
    const userTag = hashShortToken(ownerSeed, 3).toLowerCase();
    const randTag = randomUnambiguousCode(5).toLowerCase();
    return `notif_${numericId}_${userTag}_${randTag}`;
  }

  function generateUniqueRfControlNo(list, numericId, currentUser) {
    const msStamp = numericId > 100000000000000 ? Math.floor(numericId / 1000) : numericId;
    const now = new Date(msStamp);
    const year = now.getFullYear();
    const existingSet = new Set(
      (Array.isArray(list) ? list : []).map((r) => String(r?.rf_control_no || '').trim().toUpperCase())
    );
    if (isApproverOrAdminRole(currentUser)) {
      const maxSeqForYear = (Array.isArray(list) ? list : []).reduce((maxSeq, r) => {
        const key = parseRfSortKey(r);
        return key.year === year ? Math.max(maxSeq, key.seq) : maxSeq;
      }, 0);
      let nextSeq = Math.max(Array.isArray(list) ? list.length : 0, maxSeqForYear) + 1;
      let candidate = `RF-${year}-${String(nextSeq).padStart(3, '0')}`;
      while (existingSet.has(candidate.toUpperCase())) {
        nextSeq += 1;
        candidate = `RF-${year}-${String(nextSeq).padStart(3, '0')}`;
      }
      return candidate;
    }
    // Requestors can only list their own requisitions per Firestore rules (QAP).
    // Use date + user hash + high-entropy crypto token (>1B combinations/day) so concurrent requestors never collide.
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const fbUid = global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || currentUser?.uid || currentUser?.email || '';
    const userPrefix = hashShortToken(fbUid, 2);
    let candidate = `RF-${year}-${mm}${dd}-${userPrefix}${randomUnambiguousCode(4)}`;
    while (existingSet.has(candidate.toUpperCase())) {
      candidate = `RF-${year}-${mm}${dd}-${userPrefix}${randomUnambiguousCode(4)}`;
    }
    return candidate;
  }

  function buildNewRequisitionRecord({
    requestorName,
    requestorRole = '',
    department,
    source_of_fund = '',
    fundSource = '',
    purpose,
    items,
    signatureDataUrl,
    submittedByRole = null,
    customRfSeq = 0,
  }) {
    const list = getRequisitions();
    const numericId = generateUniqueNumericId(list);
    const currentUser = getAuthoritativeSessionUser();
    const fbAuthUser = global.LeyecoFirebaseSDK?.getAuthUser?.() || null;
    const ownerUid = fbAuthUser?.uid || currentUser?.uid || '';
    const reqId = generateUniqueRequisitionDocId(numericId, ownerUid || fbAuthUser?.email || currentUser?.email || '');
    const rfControlNo = generateUniqueRfControlNo(list, numericId, currentUser);
    const nowText = formatNow();
    const resolvedFundSource = String(source_of_fund || fundSource || 'General Fund (OPEX)').trim() || 'General Fund (OPEX)';
    const cleanItems = (items || []).map((item) => ({
      qty: Number(item.qty || 1),
      unit: (item.unit || '').trim(),
      description: (item.description || item.desc || '').trim(),
      est_unit_cost: Number(item.est_unit_cost ?? item.cost ?? 0),
      warehouse_inventory: (item.warehouse_inventory || '').trim(),
      balance_for_purchase: (item.balance_for_purchase || '').trim(),
      remarks: (item.remarks || '').trim(),
    }));

    const newReq = {
      id: numericId,
      reqId,
      rf_control_no: rfControlNo,
      customRfSeq: Number.isInteger(Number(customRfSeq)) && Number(customRfSeq) > 0 ? Number(customRfSeq) : 0,
      date: formatDateOnly(),
      department,
      source_of_fund: resolvedFundSource,
      fundSource: resolvedFundSource,
      requestor: requestorName,
      requestor_email: fbAuthUser?.email || currentUser?.email || '',
      created_by_id: currentUser?.id || null,
      ownerUid,
      submitted_by_role: submittedByRole || null,
      requestor_role: String(requestorRole || submittedByRole || currentUser?.role || '').trim(),
      purpose,
      current_stage: 'Department Head',
      status: 'Pending Approval',
      items: cleanItems,
      signatories: createEmptySignatories({
        requested_by: {
          name: requestorName,
          signature_data_url: signatureDataUrl,
          signed_at: nowText,
          status: 'signed',
        },
        recommending_approval: { name: '' },
        inventory_checked: { name: '' },
        budget_approved: { name: '' },
        checked_by: { name: '' },
        approved_by: { name: '' },
      }),
      approval_history: [
        {
          approverName: requestorName,
          role: 'Requestor',
          slotKey: 'requested_by',
          action: 'Submitted & Signed',
          remarks: 'Requisition submitted via Requisition Form.',
          timestamp: nowText,
          signatureDataUrl,
        },
      ],
    };
    const autoApprovedRoles = applyOwnRoleAutoApprovals(newReq, {
      actorName: requestorName,
      signatureDataUrl,
      nowText,
      currentUser,
      submittedByRole,
      requestorRole,
    });
    if (autoApprovedRoles.length) {
      newReq._autoApprovedRoles = autoApprovedRoles;
    }
    return { newReq, list };
  }

  function finalizeCreatedRequisition(newReq, list, { skipMainReqSave = false } = {}) {
    const rfControlNo = newReq.rf_control_no;
    const requestorName = newReq.requestor;
    const department = newReq.department;
    const submittedByRole = newReq.submitted_by_role;

    const nextList = [newReq, ...list.filter((r) => Number(r.id) !== Number(newReq.id))];
    saveRequisitions(nextList);
    saveCanvassPoDraft(rfControlNo, {
      poNo: suggestNextPoNo(),
      poAutoAssigned: true,
      date: newReq.date,
      sourceOfFund: newReq.source_of_fund || newReq.fundSource || 'General Fund (OPEX)',
    });
    saveBacAbstractDraft(rfControlNo, {
      abstractNo: suggestNextAbstractNo(),
      canvassProposalNo: suggestNextCanvassProposalNo(),
      rfDate: newReq.date,
      fundSource: newReq.source_of_fund || newReq.fundSource || 'General Fund (OPEX)',
    });
    const nextStage = newReq.current_stage || 'Department Head';
    const isAutoFinal = newReq.status === 'Approved' || nextStage === 'BAC Canvassing';
    const displayNextStage = nextStage === 'Warehouse Section Head' ? 'Warehouse Head' : nextStage;
    const autoRoles = Array.isArray(newReq._autoApprovedRoles) && newReq._autoApprovedRoles.length
      ? newReq._autoApprovedRoles
      : getCurrentCycleAutoApprovedSlots(newReq).labels;
    const autoSummary = autoRoles.length
      ? ` Auto-approved own role(s): ${autoRoles.join(', ')}.`
      : '';
    if (newReq._autoApprovedRoles) delete newReq._autoApprovedRoles;

    const createdNotif = isAutoFinal
      ? null
      : addNotification(
          {
            targetRole: nextStage,
            title: `New Requisition ${rfControlNo}`,
            message: `${requestorName} (${department}) submitted a Requisition Form awaiting ${displayNextStage} signature.${autoSummary}`,
            type: 'requisition',
            ref: rfControlNo,
          },
          { skipRemote: true, stage: displayNextStage }
        );
    const submitActorNotif = addNotification(
      {
        targetRole: newReq.ownerUid ? 'User' : (submittedByRole || 'Requestor'),
        targetUid: newReq.ownerUid || '',
        targetEmail: newReq.requestor_email || '',
        title: `${rfControlNo} Submitted`,
        message: isAutoFinal
          ? `${rfControlNo} submitted on Requisition Form.${autoSummary} Ready for BAC Canvassing.`
          : `${rfControlNo} submitted on Requisition Form.${autoSummary} Forwarded to ${displayNextStage} for approval.`,
        type: 'signature',
        ref: rfControlNo,
      },
      {
        skipRemote: true,
        extraEmails: newReq.requestor_email ? [newReq.requestor_email] : [],
        stage: displayNextStage,
      }
    );
    const bacCanvassNotif = addNotification(
      {
        targetRole: 'BAC Canvassing',
        title: `New Requisition ${rfControlNo} (BAC Canvassing)`,
        message: isAutoFinal
          ? `${requestorName} (${department}) submitted ${rfControlNo}. All pre-approval signatures complete — ready for BAC Canvassing.`
          : `${requestorName} (${department}) submitted ${rfControlNo}. Ready for BAC Canvassing & signature anytime.`,
        type: 'requisition',
        ref: rfControlNo,
      },
      { skipRemote: true, stage: 'BAC Canvassing' }
    );
    const bacAbstractNotif = addNotification(
      {
        targetRole: 'BAC Abstract',
        title: `New Requisition ${rfControlNo} (BAC Abstract)`,
        message: isAutoFinal
          ? `${requestorName} (${department}) submitted ${rfControlNo}. All pre-approval signatures complete — ready for BAC Abstract.`
          : `${requestorName} (${department}) submitted ${rfControlNo}. Ready for BAC Abstract review & signature anytime.`,
        type: 'requisition',
        ref: rfControlNo,
      },
      { skipRemote: true, stage: 'BAC Abstract' }
    );
    pushCloud((sdk) => {
      const ops = [
        createdNotif ? sdk.createNotification(createdNotif) : null,
        sdk.createNotification(submitActorNotif),
        sdk.createNotification(bacCanvassNotif),
        sdk.createNotification(bacAbstractNotif),
      ].filter(Boolean);
      if (!skipMainReqSave) ops.unshift(sdk.saveRequisition(newReq, 'create'));
      return Promise.all(ops);
    });
    return newReq;
  }

  function createRequisition(params) {
    const { newReq, list } = buildNewRequisitionRecord(params);
    return finalizeCreatedRequisition(newReq, list, { skipMainReqSave: false });
  }

  async function createRequisitionAsync(params) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) {
      throw new Error('Firebase SDK is not loaded. Please reload the page.');
    }
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with an active verified account before submitting.');
    }
    const { newReq, list } = buildNewRequisitionRecord(params);
    // Atomically allocates the next sequential RF-YYYY-001, 002, 003... via Firestore transaction.
    const saved = await sdk.saveRequisition(newReq, 'create');
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm saving your requisition. Please try again.');
    }
    if (saved && typeof saved === 'object') {
      if (saved.rfControlNo) newReq.rf_control_no = saved.rfControlNo;
      if (saved.reqId) newReq.reqId = saved.reqId;
    }
    return finalizeCreatedRequisition(newReq, list, { skipMainReqSave: true });
  }

  function notifyRequestorBacSigned({ rfControlNo, signerName, signerRole, formLabel = 'BAC Form' }) {
    if (!rfControlNo) return null;
    const list = getRequisitions();
    const req = list.find((r) => String(r.rf_control_no) === String(rfControlNo));
    const displayRole = signerRole || 'BAC';
    const displayName = signerName || displayRole;
    const viewName = req && (req.status === 'Approved' || req.status === 'Completed') ? 'approved' : 'pending';
    const lowerForm = String(formLabel || '').toLowerCase();

    const dismissRoles = lowerForm.includes('abstract') || lowerForm.includes('bid')
      ? ['BAC Abstract', 'BAC Member', 'BAC Chair', 'BAC Chairman', 'BAC']
      : ['BAC Secretary', 'bac_secretary', 'BAC'];
    const dismissTerms = lowerForm.includes('abstract') || lowerForm.includes('bid')
      ? ['new requisition', 'resubmitted', 'approved by gm', 'ready for bac', 'signed (', 'aoc submitted']
      : ['approved by gm', 'ready for bac', 'new requisition', 'resubmitted', 'signed ('];
    dismissNotificationsLocallyByRef(rfControlNo, dismissTerms, dismissRoles);

    const adminDismissTerms = ['new requisition', 'resubmitted', 'signed ('];
    dismissNotificationsLocallyByRef(rfControlNo, adminDismissTerms, ['Admin']);

    const reqNotif = addNotification(
      {
        targetRole: req?.ownerUid ? 'User' : 'Requestor',
        targetUid: req?.ownerUid || '',
        targetEmail: req?.requestor_email || '',
        title: `${rfControlNo} Signed by ${displayRole}`,
        message: `${displayName} (${displayRole}) signed ${formLabel} for ${rfControlNo}.`,
        type: 'signature',
        ref: rfControlNo,
      },
      {
        skipRemote: true,
        extraEmails: req?.requestor_email ? [req.requestor_email] : [],
        stage: formLabel,
        actions: [
          {
            label: 'View Requisition & Tracker',
            url: `/html/requestor/dashboard.html?view=${viewName}&ref=${encodeURIComponent(rfControlNo)}`,
            variant: 'primary',
          },
        ],
      }
    );

    const callerIsAdmin = isUserAdmin();
    pushCloud((sdk) => {
      const ops = [
        sdk.dismissNotificationsByRef?.(rfControlNo, {
          targetRoles: dismissRoles,
          titleIncludes: dismissTerms,
        }),
        sdk.createNotification(reqNotif),
      ];
      if (callerIsAdmin && sdk.dismissNotificationsByRef) {
        ops.push(
          sdk.dismissNotificationsByRef(rfControlNo, {
            targetRoles: ['Admin'],
            titleIncludes: adminDismissTerms,
          })
        );
      }
      return Promise.all(ops);
    });
    return reqNotif;
  }

  function normalizeApproverRoleKey(role) {
    const clean = String(role || '').trim();
    if (/^warehouse(?:\s+section)?\s+head$/i.test(clean)) return 'Warehouse Section Head';
    if (/^(?:internal\s+)?auditor$/i.test(clean)) return 'Auditor';
    return clean;
  }

  const PRE_APPROVAL_STAGES = [
    'Department Head',
    'Warehouse Section Head',
    'Budget Officer',
    'Auditor',
    'General Manager',
  ];

  function formatDisplayStageLabel(stage) {
    return stage === 'Warehouse Section Head' ? 'Warehouse Head' : String(stage || '').trim();
  }

  function resolveCreatorOwnApproverRoles(currentUser, submittedByRole = '', requestorRole = '') {
    const extraRoles = Array.isArray(currentUser?.roles) ? currentUser.roles : [];
    const candidates = [
      ...extraRoles,
      currentUser?.role,
      currentUser?.secondary_role,
      currentUser?.secondaryRole,
      submittedByRole,
      requestorRole,
    ];
    const matched = new Set();
    candidates.forEach((raw) => {
      const canonical = normalizeApproverRoleKey(raw);
      if (PRE_APPROVAL_STAGES.includes(canonical)) {
        matched.add(canonical);
      }
    });
    return PRE_APPROVAL_STAGES.filter((stage) => matched.has(stage));
  }

  function getCurrentCycleAutoApprovedSlots(req) {
    const history = Array.isArray(req?.approval_history) ? req.approval_history : [];
    let cycleStart = 0;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const act = String(history[i]?.action || '').trim();
      if (act === 'Revised & Resubmitted' || act === 'Submitted & Signed') {
        cycleStart = i;
        break;
      }
    }
    const slotKeys = new Set();
    const labels = [];
    for (let i = cycleStart; i < history.length; i += 1) {
      const entry = history[i];
      if (entry && String(entry.action || '').trim() === 'Auto-Approved (Own Role)' && entry.slotKey) {
        const sk = String(entry.slotKey).trim();
        if (!slotKeys.has(sk)) {
          slotKeys.add(sk);
          labels.push(formatDisplayStageLabel(entry.role || sk));
        }
      }
    }
    return { slotKeys, labels };
  }

  function applyOwnRoleAutoApprovals(req, _opts) {
    if (!req) return [];
    // Own-role auto-signing is disabled: every office/stage must manually review and sign its own task.
    return [];
  }

  function getApproverRoleAliases(roleKey) {
    const canonical = normalizeApproverRoleKey(roleKey);
    if (canonical === 'Warehouse Section Head') return ['Warehouse Section Head', 'Warehouse Head'];
    if (canonical === 'Auditor') return ['Auditor', 'Internal Auditor'];
    return canonical ? [canonical] : [];
  }

  function resolveApproverActorName(roleKey, profile) {
    const canonical = normalizeApproverRoleKey(roleKey);
    const sigState = getCurrentUserSignatureState(canonical);
    const sessionUser = resolveSessionUserObj();
    const email = String(sessionUser?.email || sigState?.email || '').trim().toLowerCase();
    const sessionName = String(sessionUser?.full_name || sessionUser?.fullName || sessionUser?.name || '').trim();
    const sigName = String(sigState?.fullName || '').trim();
    const profileName = String(profile?.fullName || '').trim();
    return (
      (!isWeakDisplayName(sessionName, email) && sessionName) ||
      (!isWeakDisplayName(sigName, email) && sigName) ||
      sessionName ||
      sigName ||
      profileName ||
      canonical
    );
  }

  function isReturnedOrDisapprovedReq(req) {
    if (!req || typeof req !== 'object') return false;
    const st = String(req.status || '').trim().toLowerCase();
    const stage = String(req.current_stage || req.currentStage || '').trim().toLowerCase();
    if (
      st.includes('returned') ||
      st.includes('disapproved') ||
      st.includes('rejected') ||
      st === 'cancelled' ||
      st === 'canceled' ||
      stage.includes('returned') ||
      stage.includes('disapproved') ||
      stage.includes('rejected') ||
      stage === 'cancelled' ||
      stage === 'canceled'
    ) {
      return true;
    }
    const sigs = req.signatories && typeof req.signatories === 'object' ? req.signatories : null;
    if (sigs) {
      return Object.values(sigs).some(
        (slot) => slot && String(slot.status || '').trim().toLowerCase() === 'disapproved'
      );
    }
    return false;
  }

  function isPendingActionableStatus(status, req = null) {
    if (req && isReturnedOrDisapprovedReq(req)) return false;
    if (status && typeof status === 'object') {
      if (isReturnedOrDisapprovedReq(status)) return false;
      status = status.status;
    }
    const s = String(status || '').trim().toLowerCase();
    return (
      s === 'pending approval' ||
      s === 'pending dept head' ||
      s === 'pending stock check' ||
      s === 'pending funds check' ||
      s === 'pending pre-audit' ||
      s === 'pending gm approval'
    );
  }

  function buildApprovedRequisition(originalReq, { roleKey, signatureDataUrl, remarks, updatedItems, warehouseBranch }) {
    const req = JSON.parse(JSON.stringify(originalReq));
    if (warehouseBranch) req._warehouseBranch = warehouseBranch;
    const canonicalRole = normalizeApproverRoleKey(roleKey);
    const profile = getProfile(canonicalRole);
    const actorName = resolveApproverActorName(canonicalRole, profile);
    const roleAliases = getApproverRoleAliases(canonicalRole);
    const slotKey = ROLE_TO_SLOT[canonicalRole];
    const nowText = formatNow();
    const startNextIdx = STAGE_FLOW.indexOf(canonicalRole) + 1;
    let nextStage = STAGE_FLOW[startNextIdx] || 'BAC Canvassing';
    let isFinal = nextStage === 'BAC Canvassing';

    let warehouseReevalNote = '';
    if (Array.isArray(updatedItems) && updatedItems.length === req.items.length) {
      const beforeTotal = computeRequisitionTotal(req);
      let balanceOrQtyModified = false;
      const adjustedItemSummaries = [];

      req.items = req.items.map((item, idx) => {
        const nextInv = updatedItems[idx].warehouse_inventory ?? item.warehouse_inventory;
        const nextBal = updatedItems[idx].balance_for_purchase ?? item.balance_for_purchase;
        const nextRem = updatedItems[idx].remarks ?? item.remarks;
        const prevEffQty = parseEffectivePurchaseQty(item);
        const nextItem = Object.assign({}, item, {
          warehouse_inventory: nextInv,
          balance_for_purchase: nextBal,
          remarks: nextRem,
        });
        const nextEffQty = parseEffectivePurchaseQty(nextItem);
        const reqQty = Number(item.qty ?? 0);
        if (
          Math.abs(nextEffQty - prevEffQty) > 0.0001 ||
          Math.abs(nextEffQty - reqQty) > 0.0001 ||
          String(nextBal ?? '').trim() !== String(item.balance_for_purchase ?? '').trim()
        ) {
          balanceOrQtyModified = true;
          if (Math.abs(nextEffQty - reqQty) > 0.0001) {
            adjustedItemSummaries.push(
              `${item.description || `Item #${idx + 1}`}: ${reqQty} → ${nextEffQty} ${item.unit || ''}`.trim()
            );
          }
        }
        return nextItem;
      });

      const afterTotal = computeRequisitionTotal(req);
      const totalChanged = Math.abs(afterTotal - beforeTotal) > 0.005;

      if (balanceOrQtyModified || totalChanged) {
        const clearedDownstream = [];
        const { slotKeys: ownAutoSlots } = getCurrentCycleAutoApprovedSlots(req);
        if (req.signatories) {
          ['budget_approved', 'checked_by', 'approved_by'].forEach((downKey) => {
            if (ownAutoSlots.has(downKey)) return;
            const existingSlot = req.signatories[downKey];
            if (existingSlot && (existingSlot.signature_data_url || existingSlot.status === 'signed')) {
              clearedDownstream.push(existingSlot.role_label || downKey);
              req.signatories[downKey] = Object.assign({}, existingSlot, {
                name: '',
                signature_data_url: null,
                signed_at: null,
                status: 'pending',
              });
            }
          });
        }
        const fmtTotal = (n) =>
          `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        const parts = [];
        if (totalChanged) {
          parts.push(`Warehouse balance adjusted purchase total (${fmtTotal(beforeTotal)} → ${fmtTotal(afterTotal)})`);
        } else if (adjustedItemSummaries.length) {
          parts.push(`Warehouse balance updated (${adjustedItemSummaries.slice(0, 3).join('; ')})`);
        }
        if (clearedDownstream.length) {
          parts.push(`Cleared stale downstream signature(s): ${clearedDownstream.join(', ')}`);
        }
        if (parts.length) {
          parts.push('Downstream approvers flagged for fresh re-evaluation.');
          warehouseReevalNote = parts.join('. ');
        }
      }
    }

    if (!req.signatories) req.signatories = createEmptySignatories();
    if (slotKey && req.signatories[slotKey]) {
      req.signatories[slotKey] = Object.assign({}, req.signatories[slotKey], {
        name: actorName,
        signature_data_url: signatureDataUrl,
        signed_at: nowText,
        status: 'signed',
      });
    }

    let cursorIdx = startNextIdx >= 0 ? startNextIdx : STAGE_FLOW.length - 1;
    const skippedOwnRoles = [];
    while (cursorIdx < STAGE_FLOW.length - 1) {
      const candStage = STAGE_FLOW[cursorIdx];
      const candSlotKey = ROLE_TO_SLOT[candStage];
      const candSlot = candSlotKey ? req.signatories?.[candSlotKey] : null;
      if (candSlot && candSlot.status === 'signed' && candSlot.signature_data_url) {
        skippedOwnRoles.push(formatDisplayStageLabel(candStage));
        cursorIdx += 1;
      } else {
        break;
      }
    }
    nextStage = STAGE_FLOW[cursorIdx] || 'BAC Canvassing';
    isFinal = nextStage === 'BAC Canvassing';

    const baseRemark =
      (remarks || '').trim() ||
      (isFinal ? 'Final internal approval granted.' : `Signed and forwarded to ${formatDisplayStageLabel(nextStage)}.`);
    const skipNote = skippedOwnRoles.length
      ? `Skipped pre-signed own-role stage(s): ${skippedOwnRoles.join(', ')}.`
      : '';
    const combinedRemark = [baseRemark, warehouseReevalNote, skipNote].filter(Boolean).join(' — ');

    const historyEntry = {
      actorUid: String(resolveSessionUserObj()?.uid || global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || ''),
      approverName: actorName,
      role: canonicalRole,
      slotKey,
      action: isFinal ? 'Final Approved' : 'Approved',
      remarks: combinedRemark,
      timestamp: nowText,
      signatureRef: slotKey ? `${req.rf_control_no || req.id}/${slotKey}` : '',
      signatureDataUrl,
    };
    req.approval_history = Array.isArray(req.approval_history) ? req.approval_history : [];
    req.approval_history.push(historyEntry);

    const whBranch = String(req._warehouseBranch || '').trim().toLowerCase();
    delete req._warehouseBranch;
    if (canonicalRole === 'Warehouse Section Head' && whBranch === 'in_stock_full') {
      const risNo = req.ris_no || generateRisControlNo();
      req.ris_no = risNo;
      req.risNo = risNo;
      req.stock_result = 'in_stock';
      req.stock_branch = 'Branch A (In Stock)';
      req.issued_from_stock = true;
      req.current_stage = 'Completed - Issued from Stock';
      req.status = 'Completed - Issued from Stock';
      historyEntry.action = `RIS Issued (${risNo}) — Completed from Stock`;
      return { req, canonicalRole, actorName, roleAliases, isFinal: true, nextStage: req.current_stage, slotKey, historyEntry };
    }
    if (canonicalRole === 'Warehouse Section Head' && whBranch === 'in_stock_partial') {
      const risNo = req.ris_no || generateRisControlNo();
      req.ris_no = risNo;
      req.risNo = risNo;
      req.stock_result = 'partial';
      req.stock_branch = 'Branch A (Partial RIS)';
      req.partial_ris = true;
      historyEntry.action = `Partial RIS Issued (${risNo}) — Balance Routed to Funds Check`;
    } else if (canonicalRole === 'Warehouse Section Head' && whBranch === 'out_of_stock') {
      req.stock_result = 'out_of_stock';
      req.stock_branch = 'Branch B (Out of Stock)';
    }

    req.current_stage = nextStage;
    if (isFinal) {
      req.status = 'For BAC Canvassing';
    } else if (STAGE_STATUS_MAP[nextStage]) {
      req.status = STAGE_STATUS_MAP[nextStage];
    }
    return { req, canonicalRole, actorName, roleAliases, isFinal, nextStage, slotKey, historyEntry };
  }

  function finalizeApprovedRequisition(built, list, { skipMainReqSave = false } = {}) {
    const { req, canonicalRole, actorName, roleAliases, isFinal, nextStage } = built;
    const idx = list.findIndex((r) => Number(r.id) === Number(req.id));
    if (idx >= 0) list[idx] = req;
    saveRequisitions(list);
    const handledTitleTerms = ['new requisition', 'resubmitted', 'signed (', 'ready for', 'returned', 'disapproved'];
    dismissNotificationsLocallyByRef(req.rf_control_no, handledTitleTerms, roleAliases);
    const adminDismissTerms = ['new requisition', 'resubmitted', 'signed ('];
    dismissNotificationsLocallyByRef(req.rf_control_no, adminDismissTerms, ['Admin']);

    const displayNextStage = nextStage === 'Warehouse Section Head' ? 'Warehouse Head' : nextStage;
    const displayActorRole = canonicalRole === 'Warehouse Section Head' ? 'Warehouse Head' : canonicalRole;
    const isGmActor = canonicalRole === 'General Manager';
    const finalTitle = isGmActor ? `${req.rf_control_no} Approved by GM` : `${req.rf_control_no} Ready for BAC`;
    const finalMsg = isGmActor
      ? `${actorName} signed Final Approval for ${req.rf_control_no}. Ready for BAC Canvassing.`
      : `${actorName} (${displayActorRole}) completed approval for ${req.rf_control_no} (remaining stage(s) already signed). Ready for BAC Canvassing.`;
    const notifStage = addNotification(
      {
        targetRole: nextStage,
        title: isFinal ? finalTitle : `${req.rf_control_no} Signed (${displayActorRole})`,
        message: isFinal
          ? finalMsg
          : `${actorName} (${displayActorRole}) signed ${req.rf_control_no}. Forwarded to ${displayNextStage}.`,
        type: 'signature',
        ref: req.rf_control_no,
      },
      { skipRemote: true, stage: displayNextStage }
    );
    const notifReq = addNotification(
      {
        targetRole: req.ownerUid ? 'User' : 'Requestor',
        targetUid: req.ownerUid || '',
        targetEmail: req.requestor_email || '',
        title: isFinal ? `${req.rf_control_no} Ready for BAC` : `${req.rf_control_no} Signed by ${displayActorRole}`,
        message: isFinal
          ? (isGmActor
            ? `Your requisition ${req.rf_control_no} received General Manager final signature.`
            : `Your requisition ${req.rf_control_no} completed all required approvals and is ready for BAC Canvassing.`)
          : `Your requisition ${req.rf_control_no} was approved by ${actorName} (${displayActorRole}) and forwarded to ${displayNextStage}.`,
        type: 'signature',
        ref: req.rf_control_no,
      },
      {
        skipRemote: true,
        extraEmails: req.requestor_email ? [req.requestor_email] : [],
        stage: displayNextStage,
      }
    );
    const callerIsAdmin = isUserAdmin();
    pushCloud((sdk) => {
      const ops = [
        sdk.dismissNotificationsByRef?.(req.rf_control_no, {
          targetRoles: roleAliases,
          titleIncludes: handledTitleTerms,
        }),
        sdk.createNotification(notifStage),
        sdk.createNotification(notifReq),
      ];
      if (callerIsAdmin && sdk.dismissNotificationsByRef) {
        ops.push(
          sdk.dismissNotificationsByRef(req.rf_control_no, {
            targetRoles: ['Admin'],
            titleIncludes: adminDismissTerms,
          })
        );
      }
      if (!skipMainReqSave) ops.unshift(sdk.saveRequisition(req, 'approve'));
      return Promise.all(ops);
    });
    return req;
  }

  function approveAndSignRequisition(params) {
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) return null;
    const canonicalRole = normalizeApproverRoleKey(params?.roleKey);
    if (!isPendingActionableStatus(existing.status, existing)) return null;
    if (!isValidStageTransition(existing.current_stage, canonicalRole)) return null;
    if (isSelfApprovalBlocked(existing)) return null;
    const built = buildApprovedRequisition(existing, params);
    return finalizeApprovedRequisition(built, list, { skipMainReqSave: false });
  }

  async function approveAndSignRequisitionAsync(params) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before signing.');
    }
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) throw new Error('Requisition not found. Please refresh and try again.');
    const canonicalRole = normalizeApproverRoleKey(params?.roleKey);
    if (!isPendingActionableStatus(existing.status, existing)) {
      throw new Error(`Requisition ${existing.rf_control_no} is no longer Pending Approval.`);
    }
    if (!isValidStageTransition(existing.current_stage, canonicalRole)) {
      throw new Error(`Requisition ${existing.rf_control_no} is no longer at the ${canonicalRole} stage.`);
    }
    if (isSelfApprovalBlocked(existing)) {
      throw new Error('Self-approval is not allowed. Another authorized approver must sign your own requisition.');
    }
    const built = buildApprovedRequisition(existing, params);
    let saved = false;
    try {
      saved = await sdk.saveRequisition(built.req, 'approve', {
        expectedStage: canonicalRole,
        slotKey: built.slotKey || ROLE_TO_SLOT[canonicalRole] || '',
        updateItems: canonicalRole === 'Warehouse Section Head',
        historyEntry: built.historyEntry,
      });
    } catch (err) {
      if (err?.isStageConflict && err.latestReq) {
        const nextList = getRequisitions().map((r) =>
          Number(r.id) === Number(err.latestReq.id) ? err.latestReq : r
        );
        saveRequisitions(nextList);
      }
      throw err;
    }
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm saving your approval signature. Please try again.');
    }
    return finalizeApprovedRequisition(built, list, { skipMainReqSave: true });
  }

  function buildDisapprovedRequisition(originalReq, { roleKey, remarks }) {
    const req = JSON.parse(JSON.stringify(originalReq));
    const canonicalRole = normalizeApproverRoleKey(roleKey);
    const profile = getProfile(canonicalRole);
    const actorName = resolveApproverActorName(canonicalRole, profile);
    const roleAliases = getApproverRoleAliases(canonicalRole);
    const slotKey = ROLE_TO_SLOT[canonicalRole];
    const nowText = formatNow();

    if (!req.signatories) req.signatories = createEmptySignatories();
    if (slotKey && req.signatories[slotKey]) {
      req.signatories[slotKey] = Object.assign({}, req.signatories[slotKey], {
        name: actorName,
        signature_data_url: null,
        signed_at: nowText,
        status: 'disapproved',
      });
    }

    const historyEntry = {
      actorUid: String(resolveSessionUserObj()?.uid || global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || ''),
      approverName: actorName,
      role: canonicalRole,
      slotKey,
      action: 'Disapproved & Returned',
      remarks: (remarks || '').trim(),
      timestamp: nowText,
      signatureDataUrl: null,
    };
    req.approval_history = Array.isArray(req.approval_history) ? req.approval_history : [];
    req.approval_history.push(historyEntry);

    req.status = 'Returned';
    req.current_stage = 'Returned to Requestor';
    return { req, canonicalRole, actorName, roleAliases, remarks: (remarks || '').trim(), slotKey, historyEntry };
  }

  function finalizeDisapprovedRequisition(built, list, { skipMainReqSave = false } = {}) {
    const { req, canonicalRole, actorName, roleAliases, remarks } = built;
    const idx = list.findIndex((r) => Number(r.id) === Number(req.id));
    if (idx >= 0) list[idx] = req;
    saveRequisitions(list);
    const handledTitleTerms = ['new requisition', 'resubmitted', 'signed (', 'ready for', 'returned', 'disapproved'];
    dismissNotificationsLocallyByRef(req.rf_control_no, handledTitleTerms, roleAliases);
    const adminDismissTerms = ['new requisition', 'resubmitted', 'signed ('];
    dismissNotificationsLocallyByRef(req.rf_control_no, adminDismissTerms, ['Admin']);

    const displayActorRole = canonicalRole === 'Warehouse Section Head' ? 'Warehouse Head' : canonicalRole;
    const retNotif = addNotification(
      {
        targetRole: req.ownerUid ? 'User' : 'Requestor',
        targetUid: req.ownerUid || '',
        targetEmail: req.requestor_email || '',
        title: `${req.rf_control_no} Disapproved / Returned`,
        message: `${actorName} (${displayActorRole}) returned ${req.rf_control_no}${remarks ? `: ${remarks}` : '.'}`,
        type: 'warning',
        ref: req.rf_control_no,
      },
      {
        skipRemote: true,
        extraEmails: req.requestor_email ? [req.requestor_email] : [],
        stage: 'Returned to Requestor',
      }
    );
    const callerIsAdmin = isUserAdmin();
    pushCloud((sdk) => {
      const ops = [
        sdk.dismissNotificationsByRef?.(req.rf_control_no, {
          targetRoles: roleAliases,
          titleIncludes: handledTitleTerms,
        }),
        sdk.createNotification(retNotif),
      ];
      if (callerIsAdmin && sdk.dismissNotificationsByRef) {
        ops.push(
          sdk.dismissNotificationsByRef(req.rf_control_no, {
            targetRoles: ['Admin'],
            titleIncludes: adminDismissTerms,
          })
        );
      }
      if (!skipMainReqSave) ops.unshift(sdk.saveRequisition(req, 'disapprove'));
      return Promise.all(ops);
    });
    return req;
  }

  function disapproveRequisition(params) {
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) return null;
    const canonicalRole = normalizeApproverRoleKey(params?.roleKey);
    if (!isPendingActionableStatus(existing.status, existing)) return null;
    if (!isValidStageTransition(existing.current_stage, canonicalRole)) return null;
    if (isSelfApprovalBlocked(existing)) return null;
    const built = buildDisapprovedRequisition(existing, params);
    return finalizeDisapprovedRequisition(built, list, { skipMainReqSave: false });
  }

  async function disapproveRequisitionAsync(params) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before disapproving.');
    }
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) throw new Error('Requisition not found. Please refresh and try again.');
    const canonicalRole = normalizeApproverRoleKey(params?.roleKey);
    if (!isPendingActionableStatus(existing.status, existing)) {
      throw new Error(`Requisition ${existing.rf_control_no} is no longer Pending Approval.`);
    }
    if (!isValidStageTransition(existing.current_stage, canonicalRole)) {
      throw new Error(`Requisition ${existing.rf_control_no} is no longer at the ${canonicalRole} stage.`);
    }
    if (isSelfApprovalBlocked(existing)) {
      throw new Error('Self-disapproval is not allowed on your own requisition.');
    }
    const built = buildDisapprovedRequisition(existing, params);
    let saved = false;
    try {
      saved = await sdk.saveRequisition(built.req, 'disapprove', {
        expectedStage: canonicalRole,
        slotKey: built.slotKey || ROLE_TO_SLOT[canonicalRole] || '',
        updateItems: false,
        historyEntry: built.historyEntry,
      });
    } catch (err) {
      if (err?.isStageConflict && err.latestReq) {
        const nextList = getRequisitions().map((r) =>
          Number(r.id) === Number(err.latestReq.id) ? err.latestReq : r
        );
        saveRequisitions(nextList);
      }
      throw err;
    }
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm returning this requisition. Please try again.');
    }
    return finalizeDisapprovedRequisition(built, list, { skipMainReqSave: true });
  }

  function buildResubmittedRequisition(originalReq, { requestorName, requestorRole = '', department, source_of_fund = '', fundSource = '', purpose, items, signatureDataUrl }) {
    const req = JSON.parse(JSON.stringify(originalReq));
    const nowText = formatNow();
    const profiles = getProfiles();
    const cleanItems = (items || []).map((item) => ({
      qty: Number(item.qty || 1),
      unit: (item.unit || '').trim(),
      description: (item.description || item.desc || '').trim(),
      est_unit_cost: Number(item.est_unit_cost ?? item.cost ?? 0),
      warehouse_inventory: '',
      balance_for_purchase: '',
      remarks: (item.remarks || '').trim(),
    }));

    // Archive summary of any prior approval signatures before resetting signatories to Stage 1
    const priorSigners = [];
    const approvalSlotKeys = [
      'recommending_approval',
      'inventory_checked',
      'budget_approved',
      'checked_by',
      'approved_by',
    ];
    approvalSlotKeys.forEach((sKey) => {
      const slot = req.signatories?.[sKey];
      if (slot && (slot.signature_data_url || slot.status === 'signed')) {
        const label = slot.role_label || sKey;
        const signer = slot.name || label;
        const when = slot.signed_at ? ` @ ${slot.signed_at}` : '';
        priorSigners.push(`${label} (${signer}${when})`);
      }
    });

    req.date = formatDateOnly();
    req.requestor = requestorName || req.requestor;
    if (requestorRole) req.requestor_role = requestorRole;
    req.department = department || req.department;
    const resolvedFund = String(source_of_fund || fundSource || req.source_of_fund || req.fundSource || 'General Fund (OPEX)').trim() || 'General Fund (OPEX)';
    req.source_of_fund = resolvedFund;
    req.fundSource = resolvedFund;
    req.purpose = purpose;
    req.items = cleanItems;
    req.current_stage = 'Department Head';
    req.status = 'Pending Approval';
    req.signatories = createEmptySignatories({
      requested_by: {
        name: req.requestor,
        signature_data_url: signatureDataUrl,
        signed_at: nowText,
        status: 'signed',
      },
      recommending_approval: { name: '' },
      inventory_checked: { name: '' },
      budget_approved: { name: '' },
      checked_by: { name: '' },
      approved_by: { name: '' },
    });

    const archiveNotice = priorSigners.length
      ? ` Archived & cleared ${priorSigners.length} prior approval signature(s): ${priorSigners.join(', ')}. Reset to Stage 1 (Department Head).`
      : ' Cleared prior review state and reset to Stage 1 (Department Head).';

    req.approval_history = Array.isArray(req.approval_history) ? req.approval_history : [];
    req.approval_history.push({
      approverName: req.requestor,
      role: 'Requestor',
      slotKey: 'requested_by',
      action: 'Revised & Resubmitted',
      remarks: `Updated items/purpose and re-signed the Requisition Form for Department Head review.${archiveNotice}`,
      timestamp: nowText,
      signatureDataUrl,
    });
    const currentUser = getAuthoritativeSessionUser();
    const autoApprovedRoles = applyOwnRoleAutoApprovals(req, {
      actorName: req.requestor,
      signatureDataUrl,
      nowText,
      currentUser,
      submittedByRole: req.submitted_by_role || '',
      requestorRole: req.requestor_role || requestorRole || '',
    });
    if (autoApprovedRoles.length) {
      req._autoApprovedRoles = autoApprovedRoles;
    }
    return req;
  }

  function finalizeResubmittedRequisition(req, list, { skipMainReqSave = false } = {}) {
    const idx = list.findIndex((r) => Number(r.id) === Number(req.id));
    if (idx >= 0) list[idx] = req;
    else list.unshift(req);
    saveRequisitions(list);
    dismissNotificationsLocallyByRef(req.rf_control_no, ['returned', 'disapproved']);
    const adminDismissTerms = ['new requisition', 'resubmitted', 'signed (', 'returned', 'disapproved'];
    dismissNotificationsLocallyByRef(req.rf_control_no, adminDismissTerms, ['Admin']);
    const nextStage = req.current_stage || 'Department Head';
    const isAutoFinal = req.status === 'Approved' || nextStage === 'BAC Canvassing';
    const displayNextStage = formatDisplayStageLabel(nextStage);
    const autoRoles = Array.isArray(req._autoApprovedRoles) && req._autoApprovedRoles.length
      ? req._autoApprovedRoles
      : getCurrentCycleAutoApprovedSlots(req).labels;
    const autoSummary = autoRoles.length
      ? ` Auto-approved own role(s): ${autoRoles.join(', ')}.`
      : '';
    if (req._autoApprovedRoles) delete req._autoApprovedRoles;

    const resubNotif = addNotification(
      {
        targetRole: nextStage,
        title: `Resubmitted Requisition ${req.rf_control_no}`,
        message: isAutoFinal
          ? `${req.requestor} (${req.department}) revised and resubmitted ${req.rf_control_no}. All pre-approval roles auto-approved; ready for BAC Canvassing.${autoSummary}`
          : `${req.requestor} (${req.department}) revised and resubmitted ${req.rf_control_no} for ${displayNextStage} approval.${autoSummary}`,
        type: 'requisition',
        ref: req.rf_control_no,
      },
      { skipRemote: true, stage: displayNextStage }
    );
    const callerIsAdmin = isUserAdmin();
    pushCloud((sdk) => {
      const ops = [
        sdk.createNotification(resubNotif),
        typeof sdk.dismissNotificationsByRef === 'function'
          ? sdk.dismissNotificationsByRef(req.rf_control_no, {
              ownTargetOnly: true,
              targetRole: 'Requestor',
              titleIncludes: ['returned', 'disapproved'],
            })
          : Promise.resolve(),
      ];
      if (callerIsAdmin && typeof sdk.dismissNotificationsByRef === 'function') {
        ops.push(
          sdk.dismissNotificationsByRef(req.rf_control_no, {
            targetRoles: ['Admin'],
            titleIncludes: adminDismissTerms,
          })
        );
      }
      if (!skipMainReqSave) ops.unshift(sdk.saveRequisition(req, 'resubmit'));
      return Promise.all(ops);
    });
    return req;
  }

  function resubmitRequisition(params) {
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) return null;
    if (!['Returned', 'Disapproved'].includes(existing.status)) return null;
    if (!isRequisitionOwnedByCaller(existing)) return null;
    const updated = buildResubmittedRequisition(existing, params);
    return finalizeResubmittedRequisition(updated, list, { skipMainReqSave: false });
  }

  async function resubmitRequisitionAsync(params) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before resubmitting.');
    }
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(params?.reqId));
    if (!existing) throw new Error('Requisition not found. Please refresh and try again.');
    if (!['Returned', 'Disapproved'].includes(existing.status)) {
      throw new Error(`Requisition ${existing.rf_control_no} (${existing.status}) can no longer be resubmitted.`);
    }
    if (!isRequisitionOwnedByCaller(existing)) {
      throw new Error('You do not have permission to edit or resubmit this requisition.');
    }
    const updated = buildResubmittedRequisition(existing, params);
    const saved = await sdk.saveRequisition(updated, 'resubmit');
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm resubmitting your requisition. Please try again.');
    }
    return finalizeResubmittedRequisition(updated, list, { skipMainReqSave: true });
  }

  function buildCancelledRequisition(originalReq, remarks = 'Withdrawn / cancelled by requestor.') {
    const req = JSON.parse(JSON.stringify(originalReq));
    const nowText = formatNow();
    req.status = 'Cancelled';
    req.current_stage = 'Cancelled';
    req.approval_history = Array.isArray(req.approval_history) ? req.approval_history : [];
    req.approval_history.push({
      approverName: req.requestor,
      role: 'Requestor',
      slotKey: null,
      action: 'Cancelled / Withdrawn',
      remarks: (remarks || '').trim() || 'Withdrawn / cancelled by requestor.',
      timestamp: nowText,
      signatureDataUrl: null,
    });
    return req;
  }

  function finalizeCancelledRequisition(req, list, { skipMainReqSave = false } = {}) {
    const idx = list.findIndex((r) => Number(r.id) === Number(req.id));
    if (idx >= 0) list[idx] = req;
    saveRequisitions(list);
    dismissNotificationsLocallyByRef(req.rf_control_no, [
      'new requisition',
      'resubmitted requisition',
      'submitted',
      'returned',
      'disapproved',
    ]);
    pushCloud((sdk) => {
      const ops = [
        typeof sdk.dismissNotificationsByRef === 'function'
          ? sdk.dismissNotificationsByRef(req.rf_control_no, {
              ownCreatedOnly: true,
              ownTargetOnly: true,
              titleIncludes: ['new requisition', 'resubmitted requisition', 'submitted', 'returned', 'disapproved'],
            })
          : Promise.resolve(),
      ];
      if (!skipMainReqSave) ops.unshift(sdk.saveRequisition(req, 'cancel'));
      return Promise.all(ops);
    });
    return req;
  }

  function cancelRequisition({ reqId, remarks = 'Withdrawn / cancelled by requestor.' }) {
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(reqId));
    if (!existing) return null;
    if (['Cancelled', 'Completed', 'Approved'].includes(existing.status)) return null;
    if (!isRequisitionOwnedByCaller(existing)) return null;
    const cancelled = buildCancelledRequisition(existing, remarks);
    return finalizeCancelledRequisition(cancelled, list, { skipMainReqSave: false });
  }

  async function cancelRequisitionAsync({ reqId, remarks = 'Withdrawn / cancelled by requestor.' }) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before cancelling.');
    }
    const list = getRequisitions();
    const existing = list.find((r) => Number(r.id) === Number(reqId));
    if (!existing) throw new Error('Requisition not found. Please refresh and try again.');
    if (['Cancelled', 'Completed', 'Approved'].includes(existing.status)) {
      throw new Error(`Requisition ${existing.rf_control_no} (${existing.status}) cannot be cancelled.`);
    }
    if (!isRequisitionOwnedByCaller(existing)) {
      throw new Error('You do not have permission to cancel this requisition.');
    }
    const cancelled = buildCancelledRequisition(existing, remarks);
    const saved = await sdk.saveRequisition(cancelled, 'cancel');
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm cancelling your requisition. Please try again.');
    }
    return finalizeCancelledRequisition(cancelled, list, { skipMainReqSave: true });
  }

  function removeRequisitionLocallyByAdmin(entry = {}) {
    const targetId = Number(entry?.id ?? entry?.numericId);
    const hasNumId = Number.isFinite(targetId) && targetId > 0;
    const targetRfNo = String(entry?.rf_control_no || entry?.rfControlNo || '').trim();
    const targetRfLower = targetRfNo.toLowerCase();
    const targetReqId = String(entry?.reqId || entry?.docId || '').trim();

    const curReqs = getRequisitions();
    const matched = curReqs.find((r) => {
      if (!r) return false;
      if (hasNumId && Number(r.id) === targetId) return true;
      if (targetReqId && String(r.reqId || '').trim() === targetReqId) return true;
      if (targetRfLower && String(r.rf_control_no || '').trim().toLowerCase() === targetRfLower) return true;
      return false;
    });
    const resolvedRfLower = (matched?.rf_control_no || targetRfNo || '').trim().toLowerCase();
    const resolvedId = Number(matched?.id ?? targetId);

    const nextReqs = curReqs.filter((r) => {
      if (!r) return false;
      if (Number.isFinite(resolvedId) && resolvedId > 0 && Number(r.id) === resolvedId) return false;
      if (targetReqId && String(r.reqId || '').trim() === targetReqId) return false;
      if (resolvedRfLower && String(r.rf_control_no || '').trim().toLowerCase() === resolvedRfLower) return false;
      return true;
    });
    saveRequisitions(nextReqs);

    const aocs = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    const nextAocs = aocs.filter((a) => {
      if (!a) return false;
      if (Number.isFinite(resolvedId) && resolvedId > 0 && Number(a.reqId) === resolvedId) return false;
      if (resolvedRfLower && String(a.reqNo || '').trim().toLowerCase() === resolvedRfLower) return false;
      return true;
    });
    if (nextAocs.length !== aocs.length) {
      writeJson(STORAGE_KEYS.AOCS, nextAocs);
    }

    const pos = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const nextPos = pos.filter((p) => {
      if (!p) return false;
      if (Number.isFinite(resolvedId) && resolvedId > 0 && Number(p.reqId) === resolvedId) return false;
      if (resolvedRfLower && String(p.reqNo || '').trim().toLowerCase() === resolvedRfLower) return false;
      return true;
    });
    if (nextPos.length !== pos.length) {
      writeJson(STORAGE_KEYS.PURCHASE_ORDERS, nextPos);
    }

    const arch = readJson(STORAGE_KEYS.ARCHIVE, defaultArchiveRecords);
    const nextArch = arch.filter((ar) => {
      if (!ar) return false;
      if (Number.isFinite(resolvedId) && resolvedId > 0 && Number(ar.reqId) === resolvedId) return false;
      if (resolvedRfLower && String(ar.reqNo || '').trim().toLowerCase() === resolvedRfLower) return false;
      return true;
    });
    if (nextArch.length !== arch.length) {
      writeJson(STORAGE_KEYS.ARCHIVE, nextArch);
    }

    if (resolvedRfLower) {
      dismissNotificationsLocallyByRef(resolvedRfLower);
    }
    if (Number.isFinite(resolvedId) && resolvedId > 0) {
      dismissNotificationsLocallyByRef(String(resolvedId));
    }
    notifyStoreListeners(STORAGE_KEYS.REQUISITIONS);
    return true;
  }

  function removeRequisitionsLocallyByAdminBatch(entries = []) {
    const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
    if (!list.length) return false;
    list.forEach((entry) => removeRequisitionLocallyByAdmin(entry));
    return true;
  }

  /* --------------------------------------------------------------------------
   * Change Requests & Signature Audit History
   * ----------------------------------------------------------------------- */
  function getChangeRequests() {
    return readJson(STORAGE_KEYS.CHANGE_REQUESTS, defaultChangeRequests);
  }

  function submitChangeRequest({ roleKey, approverName, department, proposedName, reason, proposedSignature }) {
    const profile = getProfile(roleKey);
    const userState = getCurrentUserSignatureState(roleKey);
    const cur = resolveSessionUserObj();
    const ownerEmail = String(cur?.email || userState.email || profile.email || '').trim().toLowerCase();
    const isSharedRequestorSlot = ['requestor', 'requester'].includes(String(roleKey || '').trim().toLowerCase());
    const currentSignature =
      userState.specimenSignature ||
      (!isSharedRequestorSlot ? profile.specimenSignature : null) ||
      null;
    const list = getChangeRequests();
    const request = {
      id: Date.now(),
      ownerUid: cur?.uid || undefined,
      roleKey,
      email: ownerEmail,
      ownerEmail,
      approverName: approverName || userState.fullName || profile.fullName,
      role: userState.role || profile.role || roleKey,
      department: department || userState.department || profile.department,
      currentSignature,
      proposedName: (proposedName || '').trim(),
      proposedSignature,
      reason: reason.trim(),
      status: 'pending',
      submittedAt: formatNow(),
      reviewedAt: null,
    };
    list.unshift(request);
    writeJson(STORAGE_KEYS.CHANGE_REQUESTS, list);
    const sigNotif = addNotification(
      {
        targetRole: 'Admin',
        title: 'Signature Change Request',
        message: `${request.approverName} (${String(request.role || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head')}) requested a signature/name update.`,
        type: 'signature',
        ref: String(request.id),
      },
      { skipRemote: true, skipEmail: true }
    );
    pushCloud((sdk) =>
      Promise.all([
        sdk.createSignatureChangeRequest(request),
        sdk.createNotification(sigNotif),
      ])
    );
    try {
      global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
    } catch (_e) {
      // ignore
    }
    return request;
  }

  function reviewChangeRequest(requestId, decision) {
    const list = getChangeRequests();
    const idx = list.findIndex((r) => String(r.id) === String(requestId));
    if (idx === -1) return null;

    const req = list[idx];
    const profile = getProfile(req.roleKey);
    const userMap = getUserSignatures();
    const matchedByUid = req.ownerUid
      ? Object.values(userMap).find((u) => u && u.uid && String(u.uid) === String(req.ownerUid))
      : null;
    const reqEmail = String(req.ownerEmail || req.email || matchedByUid?.email || '').trim().toLowerCase();

    req.status = decision === 'approve' ? 'approved' : 'rejected';
    req.reviewedAt = formatNow();
    req.reviewedVia = 'dashboard';
    req.needsCloudSync = false;
    if (reqEmail) {
      req.email = reqEmail;
      req.ownerEmail = reqEmail;
    }
    const prevSig =
      req.currentSignature ||
      (reqEmail && userMap[reqEmail]?.specimenSignature) ||
      matchedByUid?.specimenSignature ||
      profile?.specimenSignature ||
      null;
    if (!req.currentSignature && prevSig) {
      req.currentSignature = prevSig;
    }
    writeJson(STORAGE_KEYS.CHANGE_REQUESTS, list);

    let updatedProfile = null;
    let updatedUserSigRecord = null;
    let newHistEntry = null;
    if (decision === 'approve') {
      const history = getSigHistory();

      history.forEach((h) => {
        if (!h || h.status !== 'Active') return;
        const hEmail = String(h.ownerEmail || h.email || '').trim().toLowerCase();
        const sameUid = Boolean(req.ownerUid && h.ownerUid && String(h.ownerUid) === String(req.ownerUid));
        const sameEmail = Boolean(reqEmail && hEmail && hEmail === reqEmail);
        const sameRole = Boolean(!sameUid && !hEmail && h.roleKey === req.roleKey);
        if (sameUid || sameEmail || sameRole) {
          h.status = 'Archived';
        }
      });

      const nextName = req.proposedName ? req.proposedName : (req.approverName || profile.fullName);
      if (reqEmail || req.ownerUid) {
        updatedUserSigRecord = {
          uid: req.ownerUid || (reqEmail && userMap[reqEmail]?.uid) || matchedByUid?.uid || '',
          email: reqEmail || matchedByUid?.email || '',
          fullName: nextName,
          role: req.role || profile.role,
          roleKey: req.roleKey || req.role || profile.role,
          department: req.department || profile.department,
          previousSignature: prevSig || null,
          specimenSignature: req.proposedSignature,
          registeredAt: (reqEmail && userMap[reqEmail]?.registeredAt) || matchedByUid?.registeredAt || formatNow(),
          updatedAt: formatNow(),
        };
        if (reqEmail) {
          userMap[reqEmail] = updatedUserSigRecord;
          saveUserSignatures(userMap);
        }
      }

      const roleKeyLower = String(req.roleKey || '').trim().toLowerCase();
      const isSharedRequestorSlot = roleKeyLower === 'requestor' || roleKeyLower === 'requester';
      const profEmail = String(profile.email || '').trim().toLowerCase();
      if (!isSharedRequestorSlot && (!profEmail || !reqEmail || profEmail === reqEmail || profile.simulateFirstLogin)) {
        updatedProfile = saveProfile(
          req.roleKey,
          {
            fullName: nextName,
            email: reqEmail || profile.email || '',
            nameOverridden: Boolean(req.proposedName),
            specimenSignature: req.proposedSignature,
            registeredAt: formatNow(),
            simulateFirstLogin: false,
          },
          { skipRemote: true }
        );
      }

      newHistEntry = {
        id: Date.now() + 1,
        ownerUid: req.ownerUid || undefined,
        email: reqEmail || undefined,
        ownerEmail: reqEmail || undefined,
        roleKey: req.roleKey,
        approverName: nextName,
        role: req.role || profile.role,
        department: req.department || profile.department,
        previousSignature: prevSig || null,
        signatureDataUrl: req.proposedSignature,
        status: 'Active',
        reason: `Admin Approved Change Request: ${req.reason}`,
        timestamp: formatNow(),
      };
      history.unshift(newHistEntry);
      writeJson(STORAGE_KEYS.SIG_HISTORY, history);
    }

    dismissNotificationsLocallyByRef(String(req.id), ['signature change']);

    const revNotif = addNotification(
      {
        targetRole: req.ownerUid ? 'User' : req.roleKey,
        targetUid: req.ownerUid || '',
        targetEmail: reqEmail || '',
        title: `Signature Request ${decision === 'approve' ? 'Approved' : 'Rejected'}`,
        message:
          decision === 'approve'
            ? `Administrator approved your signature change request. Your new signature is now active.`
            : `Administrator rejected your signature change request. Your previous signature remains active.`,
        type: decision === 'approve' ? 'signature' : 'warning',
        ref: String(req.id),
      },
      { skipRemote: true, skipEmail: true }
    );

    pushCloud((sdk) => {
      const tasks = [
        sdk.reviewSignatureChangeRequest(req.id, req.status, req.reviewedAt),
        sdk.createNotification(revNotif),
      ];
      if (typeof sdk.dismissNotificationsByRef === 'function') {
        tasks.push(
          sdk.dismissNotificationsByRef(String(req.id), {
            targetRole: 'Admin',
            titleIncludes: 'signature change',
          })
        );
      }
      if (updatedProfile) {
        tasks.push(sdk.upsertApproverProfile(req.roleKey, Object.assign({ __actorRole: 'Admin' }, updatedProfile)));
      }
      if (updatedUserSigRecord && (req.ownerUid || updatedUserSigRecord.uid)) {
        tasks.push(
          sdk.saveUserSignature(updatedUserSigRecord, {
            targetUid: req.ownerUid || updatedUserSigRecord.uid,
          })
        );
      }
      if (newHistEntry) {
        const archiveTask =
          typeof sdk.archiveUserSignatureHistory === 'function'
            ? sdk
                .archiveUserSignatureHistory({
                  ownerUid: req.ownerUid || updatedUserSigRecord?.uid || '',
                  roleKey: req.roleKey,
                  keepNumericId: newHistEntry.id,
                })
                .catch(() => false)
            : Promise.resolve();
        tasks.push(archiveTask.then(() => sdk.createSignatureHistory(newHistEntry)));
      }
      return Promise.all(tasks);
    });

    try {
      global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
    } catch (_e) {
      // ignore
    }

    return req;
  }

  function getSigHistory() {
    return readJson(STORAGE_KEYS.SIG_HISTORY, defaultSigHistory);
  }

  function removeSigRequestLocally(entry = {}) {
    const targetId = Number(entry?.id ?? entry?.numericId);
    const hasNumId = Number.isFinite(targetId) && targetId > 0;
    const targetReqId = String(entry?.requestId || entry?.docId || '').trim();
    const list = getChangeRequests();
    const next = list.filter((cr) => {
      if (!cr) return false;
      if (hasNumId && Number(cr.id) === targetId) return false;
      if (targetReqId && String(cr.requestId || '').trim() === targetReqId) return false;
      return true;
    });
    if (next.length !== list.length) {
      writeJson(STORAGE_KEYS.CHANGE_REQUESTS, next);
      if (hasNumId) dismissNotificationsLocallyByRef(String(targetId), ['signature change']);
      notifyStoreListeners(STORAGE_KEYS.CHANGE_REQUESTS);
    }
    return true;
  }

  function removeSigRequestsLocallyBatch(entries = []) {
    const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
    if (!list.length) return false;
    list.forEach((entry) => removeSigRequestLocally(entry));
    return true;
  }

  function removeSigHistoryLocally(entry = {}) {
    const targetId = Number(entry?.id ?? entry?.numericId);
    const hasNumId = Number.isFinite(targetId) && targetId > 0;
    const targetHistId = String(entry?.historyId || entry?.docId || '').trim();
    const targetSigUrl = String(entry?.signatureDataUrl || '').trim();
    const targetUid = String(entry?.ownerUid || entry?.uid || '').trim();
    const targetEmail = String(entry?.ownerEmail || entry?.email || '').trim().toLowerCase();
    const targetNameLower = String(entry?.approverName || entry?.fullName || '').trim().toLowerCase();
    const targetRoleKey = String(entry?.roleKey || entry?.role || '').trim();
    const clearActive = Boolean(entry?.clearActiveSignature || entry?.status === 'Active');

    const history = getSigHistory();
    const nextHistory = history.filter((h) => {
      if (!h) return false;
      if (hasNumId && Number(h.id) === targetId) return false;
      if (targetHistId && String(h.historyId || '').trim() === targetHistId) return false;
      if (targetSigUrl && String(h.signatureDataUrl || '').trim() === targetSigUrl) {
        const hUid = String(h.ownerUid || '').trim();
        const hEm = String(h.ownerEmail || h.email || '').trim().toLowerCase();
        const hNm = String(h.approverName || '').trim().toLowerCase();
        if (
          (targetUid && hUid === targetUid) ||
          (targetEmail && hEm === targetEmail) ||
          (targetNameLower && hNm === targetNameLower)
        ) {
          return false;
        }
      }
      return true;
    });
    if (nextHistory.length !== history.length) {
      writeJson(STORAGE_KEYS.SIG_HISTORY, nextHistory);
    }

    if (clearActive) {
      const userMap = getUserSignatures();
      let userMapChanged = false;
      Object.keys(userMap).forEach((k) => {
        const rec = userMap[k];
        if (!rec) return;
        const kLower = String(k || '').trim().toLowerCase();
        const rUid = String(rec.uid || '').trim();
        const rEm = String(rec.email || '').trim().toLowerCase();
        const rNm = String(rec.fullName || '').trim().toLowerCase();
        const rUrl = String(rec.specimenSignature || '').trim();
        const ownerMatches =
          (targetUid && rUid === targetUid) ||
          (targetEmail && (kLower === targetEmail || rEm === targetEmail)) ||
          (targetNameLower && rNm === targetNameLower);
        if (ownerMatches && (!targetSigUrl || rUrl === targetSigUrl)) {
          delete userMap[k];
          userMapChanged = true;
        }
      });
      if (userMapChanged) {
        saveUserSignatures(userMap);
      }

      const profiles = getProfiles();
      let profChanged = false;
      Object.keys(profiles).forEach((pKey) => {
        const p = profiles[pKey];
        if (!p) return;
        const pEm = String(p.email || '').trim().toLowerCase();
        const pNm = String(p.fullName || '').trim().toLowerCase();
        const pUrl = String(p.specimenSignature || '').trim();
        const roleMatch = Boolean(targetRoleKey && String(pKey).toLowerCase() === targetRoleKey.toLowerCase());
        const ownerMatches =
          (targetEmail && pEm === targetEmail) ||
          (targetNameLower && pNm === targetNameLower) ||
          roleMatch;
        if (ownerMatches && ((targetSigUrl && pUrl === targetSigUrl) || (!targetSigUrl && pUrl))) {
          profiles[pKey] = Object.assign({}, p, {
            specimenSignature: null,
            registeredAt: null,
            simulateFirstLogin: false,
          });
          profChanged = true;
        }
      });
      if (profChanged) {
        writeJson(STORAGE_KEYS.USERS_SIGNATURES, profiles);
      }
    }

    notifyStoreListeners(STORAGE_KEYS.SIG_HISTORY);
    try {
      global.dispatchEvent(new CustomEvent('leyeco:signature-updated'));
    } catch (_e) {
      // ignore
    }
    return true;
  }

  function removeSigHistoryLocallyBatch(entries = []) {
    const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
    if (!list.length) return false;
    list.forEach((entry) => removeSigHistoryLocally(entry));
    return true;
  }

  /* --------------------------------------------------------------------------
   * Notifications (`leyeco_notifications_v1`)
   * ----------------------------------------------------------------------- */
  function defaultNotifications() {
    return [];
  }

  function readSessionNotifIdentity() {
    const u = getAuthoritativeSessionUser();
    const uid = String(u?.uid || global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || '').trim();
    const email = String(u?.email || global.LeyecoFirebaseSDK?.getAuthUser?.()?.email || '').trim().toLowerCase();
    const role = String(u?.role || u?.primaryRole || '').trim().toLowerCase();
    const secondaryRole = String(u?.secondary_role || u?.secondaryRole || '').trim().toLowerCase();
    const ownerKey = email || uid || '';
    return { uid, email, role, secondaryRole, ownerKey };
  }

  function isNotificationOwnedBySession(notification, owner = readSessionNotifIdentity()) {
    if (!notification) return false;
    const nUid = String(notification.targetUid || '').trim();
    const nEmail = String(notification.targetEmail || '').trim().toLowerCase();
    const nRef = String(notification.ref || '').trim().toLowerCase();
    const nRole = String(notification.targetRole || 'All').trim().toLowerCase();
    const nTitle = String(notification.title || '').trim().toLowerCase();

    if (nUid) {
      if (owner.uid && nUid === owner.uid) return true;
      if (owner.email && (nEmail === owner.email || nRef === owner.email)) return true;
      return false;
    }
    if (nEmail) {
      return Boolean(owner.email && nEmail === owner.email);
    }
    if (nRole === 'user' || nTitle.includes('account activated') || nTitle.includes('account approved')) {
      return Boolean(owner.email && nRef && nRef === owner.email);
    }
    if (nRole === 'admin') {
      return owner.role === 'admin' || owner.role === 'super_admin' || owner.secondaryRole === 'admin';
    }
    return true;
  }

  let notifSeqCounter = 0;
  function nextMonotonicNotifId() {
    const nowBase = Date.now() * 1000 + randomCryptoInt(1000);
    notifSeqCounter = nowBase > notifSeqCounter ? nowBase : notifSeqCounter + 1 + randomCryptoInt(7);
    return notifSeqCounter;
  }

  function ensureScopedNotificationCache() {
    const owner = readSessionNotifIdentity();
    if (!owner.ownerKey) return owner;
    if (lastNotifCacheOwnerKey && lastNotifCacheOwnerKey !== owner.ownerKey) {
      cloudMemoryStore.delete(STORAGE_KEYS.NOTIFICATIONS);
    }
    lastNotifCacheOwnerKey = owner.ownerKey;
    return owner;
  }

  function addNotification(
    { targetRole = 'All', targetUid = '', targetEmail = '', title, message, type = 'info', ref = '' },
    options = {}
  ) {
    const owner = ensureScopedNotificationCache();
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const id = nextMonotonicNotifId();
    const notifId = generateUniqueNotifDocId(id, targetUid || owner?.uid || targetEmail || owner?.email || '');
    const entry = {
      id,
      notifId,
      targetRole,
      targetUid: String(targetUid || ''),
      targetEmail: String(targetEmail || '').trim().toLowerCase(),
      title,
      message,
      type,
      ref,
      timestamp: formatNow(),
      read: false,
    };
    list.unshift(entry);
    writeJson(STORAGE_KEYS.NOTIFICATIONS, list.slice(0, 50));
    global.LeyecoUserPopover?.refreshNotifications?.();
    if (!options.skipEmail && global.LeyecoUserPopover?.sendEmailNotification) {
      global.LeyecoUserPopover.sendEmailNotification({
        targetRoles: [targetRole],
        to: options.extraEmails || [],
        title,
        message,
        ref,
        stage: options.stage || targetRole,
        actions: options.actions || null,
      });
    }
    if (!options.skipRemote) {
      pushCloud((sdk) => sdk.createNotification(entry));
    }
    return entry;
  }

  function isProcurementWorkflowNotification(notification) {
    if (!notification) return false;
    const type = String(notification.type || '').trim().toLowerCase();
    const ref = String(notification.ref || '').trim().toUpperCase();
    const title = String(notification.title || '').trim().toLowerCase();
    const msg = String(notification.message || '').trim().toLowerCase();
    if (['requisition', 'delivery', 'po', 'rfq', 'aoc'].includes(type)) return true;
    if (/^(RF|PO|RFQ|AOC|RR|RIS)-\d/i.test(ref)) return true;
    if (
      title.includes('auto-stock branch') ||
      title.includes('new requisition') ||
      title.includes('resubmitted requisition') ||
      title.includes('approved by gm') ||
      title.includes('pending funds check') ||
      title.includes('disapproved / returned') ||
      title.includes('returned (') ||
      title.includes('signed (') ||
      msg.includes('submitted on requisition form') ||
      msg.includes('warehouse head applied') ||
      msg.includes('ready for bac canvassing') ||
      msg.includes('forwarded to department head') ||
      msg.includes('cancelled requisition')
    ) {
      return true;
    }
    return false;
  }

  function matchesRoleFilter(notification, roleFilter) {
    const owner = readSessionNotifIdentity();
    if (!isNotificationOwnedBySession(notification, owner)) return false;

    const t = String(notification.targetRole || 'All').toLowerCase();
    const nUid = String(notification.targetUid || '').trim();
    const nEmail = String(notification.targetEmail || '').trim().toLowerCase();
    const nRef = String(notification.ref || '').trim().toLowerCase();
    const norm = roleFilter ? String(roleFilter).toLowerCase() : '';

    // System Admin bell only shows account, role, signature, security & policy notifications — never procurement workflow traffic
    if (norm === 'admin' && isProcurementWorkflowNotification(notification)) {
      return false;
    }

    // Direct owner notifications always pass once ownership verified above
    if (
      (owner.uid && nUid && nUid === owner.uid) ||
      (owner.email && (nEmail === owner.email || (t === 'user' && nRef === owner.email)))
    ) {
      return true;
    }

    if (!roleFilter) return true;
    const matchesSingleRole = (rNorm) => {
      if (!rNorm) return false;
      if (t === 'all') return true;
      if (t === rNorm) return true;
      const isBacRoleStr = (s) => s.includes('bac') || s.includes('canvas');
      if (isBacRoleStr(rNorm) && isBacRoleStr(t)) return true;
      if (
        (rNorm === 'warehouse section head' || rNorm === 'warehouse head') &&
        (t === 'warehouse section head' || t === 'warehouse head')
      ) {
        return true;
      }
      if (
        (rNorm === 'auditor' || rNorm === 'internal auditor') &&
        (t === 'auditor' || t === 'internal auditor')
      ) {
        return true;
      }
      return false;
    };
    return (
      matchesSingleRole(norm) ||
      matchesSingleRole(owner.role) ||
      matchesSingleRole(owner.secondaryRole)
    );
  }

  function isNotificationResolvedForBell(notification, roleList, reqByRef, aocByRef, newestAdminNotifIdByRef) {
    if (!notification || notification.read) return false;
    const refKey = String(notification.ref || '').trim().toLowerCase();
    if (!refKey) return false;
    const tRoleRaw = String(notification.targetRole || '').trim();
    const tRoleLower = tRoleRaw.toLowerCase();
    const titleLower = String(notification.title || '').trim().toLowerCase();
    const isPendingStageTitle =
      titleLower.includes('new requisition') ||
      titleLower.includes('resubmitted') ||
      titleLower.includes('signed (');

    // 1. Sequential approver stage notifications vanish once moved past that stage or resolved
    const SEQUENTIAL_APPROVER_ROLES = [
      'Department Head',
      'Warehouse Section Head',
      'Budget Officer',
      'Auditor',
      'General Manager',
    ];
    const canonicalTarget = normalizeApproverRoleKey(tRoleRaw);
    if (SEQUENTIAL_APPROVER_ROLES.includes(canonicalTarget) && isPendingStageTitle) {
      const req = reqByRef.get(refKey);
      if (req) {
        const reqStatus = String(req.status || '').trim().toLowerCase();
        if (reqStatus && reqStatus !== 'pending approval') return true;
        if (req.current_stage && normalizeApproverRoleKey(req.current_stage) !== canonicalTarget) {
          return true;
        }
      }
    }

    // 2. Admin earlier intermediate requisition alerts vanish once superseded or resolved
    if (tRoleLower === 'admin' && isPendingStageTitle) {
      const req = reqByRef.get(refKey);
      const newestId = newestAdminNotifIdByRef.get(refKey) || 0;
      const myId = Number(notification.id || 0);
      if (newestId && myId && myId < newestId) return true;
      if (req) {
        const reqStatus = String(req.status || '').trim().toLowerCase();
        if (['approved', 'completed', 'cancelled', 'returned', 'disapproved'].includes(reqStatus)) {
          return true;
        }
      }
    }

    // 3. BAC AOC Submitted notifications vanish once AOC is finalized or returned
    if (titleLower.includes('aoc submitted') && (tRoleLower.includes('bac') || tRoleLower.includes('canvas'))) {
      const aoc = aocByRef.get(refKey);
      if (aoc) {
        const aocStatus = String(aoc.status || '').trim().toLowerCase();
        if (aocStatus.includes('finalized') || aocStatus.includes('returned')) return true;
      }
    }

    return false;
  }

  function isHiddenRegistrationNotification(notification) {
    if (!notification) return false;
    const titleLower = String(notification.title || '').trim().toLowerCase();
    return (
      titleLower === 'new account registered' ||
      titleLower.includes('new account registered') ||
      titleLower.includes('new staff account registered')
    );
  }

  function getNotificationEventGroupKey(notification) {
    if (!notification) return '';
    const titleLower = String(notification.title || '').trim().toLowerCase();
    const isWelcomeEvent =
      titleLower.startsWith('welcome to requisition system') ||
      titleLower.startsWith('welcome to leyeco') ||
      titleLower.startsWith('welcome back');
    const refKey = String(notification.targetEmail || notification.ref || notification.targetUid || '').trim().toLowerCase();
    if (isWelcomeEvent) {
      return `welcome|${refKey || 'user'}|${titleLower.startsWith('welcome back') ? 'back' : 'first'}`;
    }
    if (!refKey) return '';
    const isReturnEvent =
      titleLower.includes('disapproved / returned') ||
      titleLower.includes('returned (') ||
      (titleLower.includes('disapproved') && titleLower.includes('returned'));
    const isResubmitEvent = titleLower.includes('resubmitted requisition');
    const isNewReqEvent = titleLower.includes('new requisition');
    let eventKind = '';
    if (isReturnEvent) eventKind = 'return';
    else if (isResubmitEvent) eventKind = 'resubmit';
    else if (isNewReqEvent) eventKind = 'new';
    if (!eventKind) return '';

    const tsMs = parseFlexibleTimestampMs(notification.timestamp);
    const bucket = Number.isFinite(tsMs)
      ? String(Math.floor(tsMs / 120000))
      : String(notification.timestamp || '').trim().toLowerCase();
    return `${eventKind}|${refKey}|${bucket}`;
  }

  function notificationPriorityScore(notification) {
    const title = String(notification?.title || '').toLowerCase();
    // Prefer the clearer stage-labeled message, e.g. "RF-2026-011 Returned (Department Head)"
    if (title.includes('returned (')) return 3;
    if (title.includes('disapproved / returned')) return 2;
    return 1;
  }

  function deduplicateNotificationsForBell(items) {
    if (!Array.isArray(items) || items.length < 2) return items || [];
    const winnerByGroup = new Map();
    const readGroupKeys = new Set();

    items.forEach((n) => {
      const key = getNotificationEventGroupKey(n);
      if (!key) return;
      if (n.read) readGroupKeys.add(key);
      const prev = winnerByGroup.get(key);
      if (!prev) {
        winnerByGroup.set(key, n);
        return;
      }
      const prevScore = notificationPriorityScore(prev);
      const curScore = notificationPriorityScore(n);
      if (curScore > prevScore) {
        winnerByGroup.set(key, n);
      } else if (curScore === prevScore && Number(n.id || 0) > Number(prev.id || 0)) {
        winnerByGroup.set(key, n);
      }
    });

    const emittedGroups = new Set();
    const result = [];
    items.forEach((n) => {
      const key = getNotificationEventGroupKey(n);
      if (!key) {
        result.push(n);
        return;
      }
      if (emittedGroups.has(key)) return;
      const winner = winnerByGroup.get(key);
      if (winner === n) {
        emittedGroups.add(key);
        result.push(readGroupKeys.has(key) && !n.read ? Object.assign({}, n, { read: true }) : n);
      }
    });
    return result;
  }

  function getNotifications(roleFilter = null) {
    ensureScopedNotificationCache();
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const matching = list.filter(
      (n) => !isHiddenRegistrationNotification(n) && matchesRoleFilter(n, roleFilter)
    );
    if (!matching.some((n) => !n.read && n.ref)) {
      return deduplicateNotificationsForBell(matching);
    }

    const reqByRef = new Map();
    getRequisitions().forEach((r) => {
      if (r && r.rf_control_no) reqByRef.set(String(r.rf_control_no).trim().toLowerCase(), r);
    });
    const aocByRef = new Map();
    readJson(STORAGE_KEYS.AOCS, defaultAocs).forEach((a) => {
      if (a && a.reqNo) aocByRef.set(String(a.reqNo).trim().toLowerCase(), a);
    });
    const newestAdminNotifIdByRef = new Map();
    list.forEach((n) => {
      if (!n) return;
      if (String(n.targetRole || '').trim().toLowerCase() !== 'admin') return;
      const rKey = String(n.ref || '').trim().toLowerCase();
      if (!rKey) return;
      const nId = Number(n.id || 0);
      if (nId > (newestAdminNotifIdByRef.get(rKey) || 0)) {
        newestAdminNotifIdByRef.set(rKey, nId);
      }
    });

    const resolved = matching.filter(
      (n) => !isNotificationResolvedForBell(n, matching, reqByRef, aocByRef, newestAdminNotifIdByRef)
    );
    return deduplicateNotificationsForBell(resolved);
  }

  function markNotificationRead(id) {
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const hit = list.find((n) => Number(n.id) === Number(id) || (n.notifId && String(n.notifId) === String(id)));
    if (hit) {
      const nowText = hit.readAt || formatNow();
      const groupKey = getNotificationEventGroupKey(hit);
      const targets = groupKey
        ? list.filter((n) => n === hit || getNotificationEventGroupKey(n) === groupKey)
        : [hit];
      const cloudKeys = [];
      targets.forEach((t) => {
        if (!t.read) {
          t.read = true;
          if (!t.readAt) t.readAt = nowText;
          cloudKeys.push(t.notifId || Number(t.id));
        }
      });
      if (!cloudKeys.length) cloudKeys.push(hit.notifId || Number(id));
      writeJson(STORAGE_KEYS.NOTIFICATIONS, list);
      pushCloud((sdk) => Promise.all(cloudKeys.map((nid) => sdk.markNotificationRead(nid, nowText))));
    }
    return list;
  }

  function markAllNotificationsRead(roleFilter = null) {
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const nowText = formatNow();
    const updatedKeys = [];
    list.forEach((n) => {
      if (matchesRoleFilter(n, roleFilter) && !n.read) {
        n.read = true;
        n.readAt = nowText;
        updatedKeys.push(n.notifId || Number(n.id));
      }
    });
    writeJson(STORAGE_KEYS.NOTIFICATIONS, list);
    if (updatedKeys.length) {
      pushCloud((sdk) => Promise.all(updatedKeys.map((nid) => sdk.markNotificationRead(nid, nowText))));
    }
    return list;
  }

  function clearReadNotifications(roleFilter = null) {
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const removedKeys = [];
    const filtered = list.filter((n) => {
      if (!n.read) return true;
      const shouldRemove = matchesRoleFilter(n, roleFilter);
      if (shouldRemove) removedKeys.push(n.notifId || Number(n.id));
      return !shouldRemove;
    });
    writeJson(STORAGE_KEYS.NOTIFICATIONS, filtered);
    if (removedKeys.length) {
      pushCloud((sdk) => Promise.all(removedKeys.map((nid) => sdk.deleteNotification(nid))));
    }
    return filtered;
  }

  function deleteNotificationById(notifId) {
    const idNum = Number(notifId);
    const idStr = String(notifId || '').trim();
    if (!Number.isFinite(idNum) && !idStr) return [];
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const hit = list.find((n) => (Number.isFinite(idNum) && Number(n.id) === idNum) || (idStr && String(n.notifId || '') === idStr));
    const groupKey = hit ? getNotificationEventGroupKey(hit) : '';
    const toRemove = hit
      ? groupKey
        ? list.filter((n) => n === hit || getNotificationEventGroupKey(n) === groupKey)
        : [hit]
      : [];
    const removeSet = new Set(toRemove);
    const cloudKeys = toRemove
      .map((t) => t?.notifId || (Number.isFinite(Number(t?.id)) ? Number(t.id) : ''))
      .filter(Boolean);
    const filtered = list.filter((n) => !removeSet.has(n));
    writeJson(STORAGE_KEYS.NOTIFICATIONS, filtered);
    if (cloudKeys.length) {
      pushCloud((sdk) => Promise.all(cloudKeys.map((k) => sdk.deleteNotification(k))));
    }
    return filtered;
  }

  function dismissNotificationsLocallyByRef(ref, titleTerms = [], targetRoles = []) {
    const cleanRef = String(ref || '').trim().toLowerCase();
    if (!cleanRef) return;
    const terms = (Array.isArray(titleTerms) ? titleTerms : [titleTerms])
      .map((s) => String(s || '').trim().toLowerCase())
      .filter(Boolean);
    const roles = (Array.isArray(targetRoles) ? targetRoles : [targetRoles])
      .map((r) => String(r || '').trim().toLowerCase())
      .filter(Boolean);
    const list = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
    const filtered = list.filter((n) => {
      if (!n) return false;
      const nRef = String(n.ref || '').trim().toLowerCase();
      if (nRef !== cleanRef) return true;
      if (roles.length) {
        const nRole = String(n.targetRole || '').trim().toLowerCase();
        if (!roles.includes(nRole)) return true;
      }
      if (!terms.length) return false;
      const titleLower = String(n.title || '').toLowerCase();
      return !terms.some((term) => titleLower.includes(term));
    });
    if (filtered.length !== list.length) {
      writeJson(STORAGE_KEYS.NOTIFICATIONS, filtered);
      global.LeyecoUserPopover?.refreshNotifications?.();
    }
  }

  function dismissRegistrationNotificationsLocally(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return;
    dismissNotificationsLocallyByRef(cleanEmail, ['registration', 'new account'], ['Admin']);
  }

  /* --------------------------------------------------------------------------
   * BAC Canvassing & Abstract of Canvass (AOC) (`leyeco_aocs_v1`)
   * ----------------------------------------------------------------------- */
  function defaultAocs() {
    return [];
  }

  function normalizeAocRecord(aoc) {
    if (!aoc) return aoc;
    if (!Array.isArray(aoc.suppliers)) aoc.suppliers = [];
    const knownNames = new Set(aoc.suppliers.map((s) => (s.name || '').toLowerCase()));
    (aoc.quotations || []).forEach((q, idx) => {
      const sName = (q.supplier || '').trim();
      if (sName && !knownNames.has(sName.toLowerCase())) {
        knownNames.add(sName.toLowerCase());
        aoc.suppliers.push({
          id: 4100 + idx,
          name: sName,
          contact: q.contact || 'Verified Vendor',
          terms: q.terms || 'Net 30',
        });
      }
    });
    if (aoc.status === 'AOC Finalized (Ready for PO)') {
      aoc.status = 'Finalized / Ready for Procurement (PO)';
    }
    aoc.signatures = (aoc.signatures || []).map((sig, i) => {
      const slotDef = BAC_COMMITTEE_SLOTS[i] || {};
      return Object.assign(
        {
          roleKey: sig.roleKey || slotDef.key || sig.role || 'BAC Member',
          slotRole: sig.slotRole || slotDef.label || sig.role || 'BAC Member',
          signerName: sig.signerName || slotDef.defaultName || 'BAC Member',
          signatureDataUrl: sig.signatureDataUrl || null,
        },
        sig
      );
    });
    if (!Array.isArray(aoc.history)) aoc.history = [];
    return aoc;
  }

  function getAocs() {
    const raw = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    return raw.map(normalizeAocRecord);
  }

  function saveAocs(list) {
    writeJson(STORAGE_KEYS.AOCS, list);
  }

  function ensureAocForReq(reqNo) {
    const aocs = getAocs();
    let existing = aocs.find((a) => a.reqNo === reqNo);
    if (existing) return existing;

    const req = getRequisitions().find((r) => r.rf_control_no === reqNo);
    existing = {
      reqNo,
      reqId: req ? req.id : Date.now(),
      department: req ? req.department : 'Engineering',
      requestor: req ? req.requestor : 'Staff',
      purpose: req ? req.purpose : 'Approved requisition items',
      status: 'Drafting AOC',
      requiredSignatures: 4,
      signatures: [],
      quotations: [],
      updatedAt: formatNow(),
    };
    aocs.unshift(existing);
    saveAocs(aocs);
    scheduleBacAbstractCloudSync(existing, false);
    return existing;
  }

  function addAocQuotation({ reqNo, itemIndex, itemDesc, qty, unit, supplier, brand, unitPrice, terms }) {
    const aocs = getAocs();
    let aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) {
      aoc = ensureAocForReq(reqNo);
      return addAocQuotation({ reqNo, itemIndex, itemDesc, qty, unit, supplier, brand, unitPrice, terms });
    }
    const hasWinner = aoc.quotations.some((q) => Number(q.itemIndex) === Number(itemIndex) && q.isWinner);
    aoc.quotations.push({
      id: Date.now() + Math.floor(Math.random() * 500),
      itemIndex: Number(itemIndex),
      itemDesc,
      qty: Number(qty || 1),
      unit: unit || 'unit',
      supplier: supplier.trim(),
      brand: brand.trim(),
      unitPrice: Number(unitPrice || 0),
      terms: terms.trim(),
      isWinner: !hasWinner,
    });
    aoc.updatedAt = formatNow();
    saveAocs(aocs);
    scheduleBacAbstractCloudSync(aoc, false);
    return aoc;
  }

  function addAocSupplier({ reqNo, name, contact, terms }) {
    const aocs = getAocs();
    let aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) {
      aoc = ensureAocForReq(reqNo);
      return addAocSupplier({ reqNo, name, contact, terms });
    }
    const cleanName = (name || '').trim();
    if (!cleanName) return aoc;

    aoc.suppliers = aoc.suppliers || [];
    if (!aoc.suppliers.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
      aoc.suppliers.push({
        id: Date.now() + Math.floor(Math.random() * 400),
        name: cleanName,
        contact: (contact || '').trim() || 'On file',
        terms: (terms || '').trim() || '30 days validity • Net 30',
      });
    }
    aoc.updatedAt = formatNow();
    saveAocs(aocs);
    scheduleBacAbstractCloudSync(aoc, false);
    return aoc;
  }

  function removeAocSupplier({ reqNo, supplierName }) {
    const aocs = getAocs();
    const aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) return null;
    const norm = (supplierName || '').trim().toLowerCase();
    aoc.suppliers = (aoc.suppliers || []).filter((s) => s.name.toLowerCase() !== norm);
    aoc.quotations = (aoc.quotations || []).filter((q) => (q.supplier || '').trim().toLowerCase() !== norm);
    aoc.updatedAt = formatNow();
    saveAocs(aocs);
    scheduleBacAbstractCloudSync(aoc, false);
    return aoc;
  }

  function upsertAocQuoteCell({ reqNo, itemIndex, itemDesc, qty, unit, supplier, brand, unitPrice, terms }) {
    const aocs = getAocs();
    let aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) {
      aoc = ensureAocForReq(reqNo);
      return upsertAocQuoteCell({ reqNo, itemIndex, itemDesc, qty, unit, supplier, brand, unitPrice, terms });
    }
    const supName = (supplier || '').trim();
    if (!supName) return aoc;

    const existing = (aoc.quotations || []).find(
      (q) => Number(q.itemIndex) === Number(itemIndex) && (q.supplier || '').trim().toLowerCase() === supName.toLowerCase()
    );

    if (existing) {
      existing.brand = (brand !== undefined ? brand : existing.brand).trim();
      existing.unitPrice = Number(unitPrice !== undefined ? unitPrice : existing.unitPrice);
      existing.terms = (terms !== undefined ? terms : existing.terms).trim();
    } else {
      const hasWinner = (aoc.quotations || []).some((q) => Number(q.itemIndex) === Number(itemIndex) && q.isWinner);
      aoc.quotations.push({
        id: Date.now() + Math.floor(Math.random() * 500),
        itemIndex: Number(itemIndex),
        itemDesc,
        qty: Number(qty || 1),
        unit: unit || 'unit',
        supplier: supName,
        brand: (brand || '').trim() || 'Standard Spec',
        unitPrice: Number(unitPrice || 0),
        terms: (terms || '').trim() || 'Net 30',
        isWinner: !hasWinner && Number(unitPrice || 0) > 0,
      });
    }
    aoc.updatedAt = formatNow();
    saveAocs(aocs);

    const timerKey = `${reqNo}::${itemIndex}::${supName.toLowerCase()}`;
    if (quoteCellTimers[timerKey]) clearTimeout(quoteCellTimers[timerKey]);
    const snapshot = JSON.parse(JSON.stringify(aoc));
    quoteCellTimers[timerKey] = setTimeout(() => {
      delete quoteCellTimers[timerKey];
      scheduleBacAbstractCloudSync(snapshot, false);
    }, 260);

    return aoc;
  }

  function selectAocWinner({ reqNo, quoteId, itemIndex }) {
    const aocs = getAocs();
    const aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) return null;
    let winningSupplier = '';
    aoc.quotations = aoc.quotations.map((q) => {
      if (Number(q.itemIndex) === Number(itemIndex)) {
        const win = Number(q.id) === Number(quoteId);
        if (win) winningSupplier = q.supplier || '';
        return Object.assign({}, q, { isWinner: win });
      }
      return q;
    });
    aoc.updatedAt = formatNow();
    saveAocs(aocs);
    scheduleBacAbstractCloudSync(aoc, true);
    return aoc;
  }

  function submitAocForApproval(reqNo) {
    const aocs = getAocs();
    const aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) return null;
    aoc.status = 'For Committee Approval';
    aoc.returnRemarks = '';
    aoc.updatedAt = formatNow();
    aoc.history = aoc.history || [];
    aoc.history.unshift({
      action: 'Submitted for Committee Approval',
      actor: 'BAC Secretariat',
      remarks: 'Comparison matrix and winning suppliers submitted.',
      timestamp: formatNow(),
    });
    saveAocs(aocs);
    addNotification(
      {
        targetRole: 'BAC Member',
        title: `AOC Submitted: ${reqNo}`,
        message: `Abstract of Canvass for ${reqNo} (${aoc.department}) submitted to BAC Committee for review & signing.`,
        type: 'aoc',
        ref: reqNo,
      },
      { skipRemote: true }
    );
    scheduleBacAbstractCloudSync(aoc, true);
    return aoc;
  }

  function returnAocForRecanvass({ reqNo, signerName, roleKey, remarks }) {
    const aocs = getAocs();
    const aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) return null;
    const cleanRemarks = (remarks || '').trim() || 'Recanvass requested by BAC Committee.';
    aoc.status = 'Returned for Recanvass';
    aoc.returnRemarks = cleanRemarks;
    aoc.signatures = [];
    aoc.updatedAt = formatNow();
    aoc.history = aoc.history || [];
    aoc.history.unshift({
      action: 'Returned for Recanvass',
      actor: `${signerName || 'BAC Committee'} (${roleKey || 'BAC Member'})`,
      remarks: cleanRemarks,
      timestamp: formatNow(),
    });
    saveAocs(aocs);
    addNotification(
      {
        targetRole: 'BAC Secretary',
        title: `AOC Returned for Recanvass: ${reqNo}`,
        message: `${signerName || 'BAC Committee'} returned ${reqNo} AOC: ${cleanRemarks}`,
        type: 'warning',
        ref: reqNo,
      },
      { skipRemote: true }
    );
    scheduleBacAbstractCloudSync(aoc, true);
    return aoc;
  }

  function syncAocWinnersToPoQueue(aoc) {
    if (!aoc || !Array.isArray(aoc.quotations)) return [];
    const winners = aoc.quotations.filter((q) => q.isWinner);
    if (!winners.length) return [];

    const pos = getPurchaseOrders();
    const bySupplier = {};
    winners.forEach((w) => {
      const supKey = (w.supplier || 'Awarded Supplier').trim();
      if (!bySupplier[supKey]) {
        bySupplier[supKey] = {
          terms: w.terms || 'Net 30 days',
          items: [],
        };
      }
      bySupplier[supKey].items.push({
        desc: `${w.itemDesc}${w.brand ? ` (${w.brand})` : ''}`,
        unit: w.unit,
        qty: Number(w.qty || 1),
        unitPrice: Number(w.unitPrice || 0),
      });
    });

    Object.keys(bySupplier).forEach((supplier, idx) => {
      const exists = pos.some(
        (p) => p.reqNo === aoc.reqNo && p.supplier.toLowerCase() === supplier.toLowerCase()
      );
      if (!exists) {
        pos.unshift({
          id: Date.now() + idx + Math.floor(Math.random() * 200),
          reqNo: aoc.reqNo,
          poNo: '',
          supplier,
          terms: bySupplier[supplier].terms,
          department: aoc.department,
          purpose: aoc.purpose,
          status: 'Ready for PO',
          items: bySupplier[supplier].items,
          createdAt: formatNow(),
        });
      }
    });

    savePurchaseOrders(pos);
    return pos;
  }

  /* --------------------------------------------------------------------------
   * Official BAC Abstract of Bids / Quotations Helpers (`leyeco_aocs_v1`)
   * ----------------------------------------------------------------------- */
  const BAC_ABSTRACT_SIGNATORIES = [
    {
      key: 'prepared_by',
      caption: 'Prepared by:',
      defaultName: '',
      defaultRole: 'BAC Secretary',
    },
    {
      key: 'bac_member_1',
      caption: 'Certified Correct:',
      defaultName: '',
      defaultRole: 'BAC Member',
    },
    {
      key: 'bac_member_2',
      caption: '',
      defaultName: '',
      defaultRole: 'BAC Member',
    },
    {
      key: 'bac_member_3',
      caption: '',
      defaultName: '',
      defaultRole: 'BAC Member',
    },
    {
      key: 'bac_vice_chair',
      caption: '',
      defaultName: '',
      defaultRole: 'BAC Vice-Chairperson',
    },
    {
      key: 'bac_chair',
      caption: '',
      defaultName: '',
      defaultRole: 'BAC Chairperson',
    },
  ];

  function suggestNextAbstractNo(aocsList = null) {
    const list = Array.isArray(aocsList) ? aocsList : getAocs();
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    let maxSeq = 0;
    list.forEach((a) => {
      const m = String(a?.abstractNo || '').match(/(\d+)\s*$/);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    });
    const nextSeq = Math.max(list.length, maxSeq) + 1;
    return `${year}-${month}-${String(nextSeq).padStart(3, '0')}`;
  }

  function suggestNextCanvassProposalNo(aocsList = null) {
    const list = Array.isArray(aocsList) ? aocsList : getAocs();
    const year = new Date().getFullYear();
    let maxSeq = 0;
    list.forEach((a) => {
      const m = String(a?.canvassProposalNo || '').match(/^\d{4}-(\d+)/);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    });
    const nextSeq = Math.max(list.length, maxSeq) + 1;
    return `${year}-${String(nextSeq).padStart(3, '0')}`;
  }

  function defaultSupplierSlots(aoc = null) {
    const existing = Array.isArray(aoc?.abstractSuppliers) && aoc.abstractSuppliers.length
      ? aoc.abstractSuppliers
      : (Array.isArray(aoc?.suppliers) ? aoc.suppliers : []).map((s) => ({
          name: s.name || '',
          address: s.address || s.contact || '',
        }));
    const slots = existing.slice(0, 6);
    while (slots.length < 3) {
      slots.push({ name: '', address: '' });
    }
    return slots;
  }

  function ensureAllBacAbstractNumbers() {
    const reqs = getRequisitions()
      .slice()
      .sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
    if (!reqs.length) return;
    const rawList = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    let maxAbs = 0;
    let maxProp = 0;
    let changed = false;

    list.forEach((a) => {
      const ma = String(a?.abstractNo || '').match(/(\d+)\s*$/);
      if (ma) maxAbs = Math.max(maxAbs, Number.parseInt(ma[1], 10) || 0);
      const mp = String(a?.canvassProposalNo || '').match(/^\d{4}-(\d+)/);
      if (mp) maxProp = Math.max(maxProp, Number.parseInt(mp[1], 10) || 0);
    });

    let nextAbs = Math.max(list.filter((a) => a?.abstractNo).length, maxAbs) + 1;
    let nextProp = Math.max(list.filter((a) => a?.canvassProposalNo).length, maxProp) + 1;

    reqs.forEach((req) => {
      let existing = list.find((a) => String(a.reqNo) === String(req.rf_control_no));
      if (!existing) {
        existing = {
          reqNo: req.rf_control_no,
          reqId: req.id,
          department: req.department || 'Engineering',
          requestor: req.requestor || 'Staff',
          purpose: req.purpose || '',
          status: 'Drafting AOC',
          requiredSignatures: 4,
          signatures: [],
          quotations: [],
          suppliers: [],
          updatedAt: formatNow(),
        };
        list.unshift(existing);
        changed = true;
      }
      if (!existing.abstractNo) {
        existing.abstractNo = `${year}-${month}-${String(nextAbs).padStart(3, '0')}`;
        nextAbs += 1;
        changed = true;
      }
      if (!existing.canvassProposalNo) {
        existing.canvassProposalNo = `${year}-${String(nextProp).padStart(3, '0')}`;
        nextProp += 1;
        changed = true;
      }
      if (!existing.venue) {
        existing.venue = 'MAIN OFFICE';
        changed = true;
      }
      if (!existing.dateOpening) {
        existing.dateOpening = req.date || formatDateOnly();
        changed = true;
      }
      if (!existing.fundSource) {
        existing.fundSource = req.source_of_fund || req.fundSource || 'General Fund (OPEX)';
        changed = true;
      }
    });

    if (changed) {
      saveAocs(list);
    }
  }

  function syncAbstractMatrixToAocQuotations(entry, req) {
    const suppliers = defaultSupplierSlots(entry);
    const items = Array.isArray(req?.items) ? req.items : [];
    const matrix = entry.quoteMatrix && typeof entry.quoteMatrix === 'object' ? entry.quoteMatrix : {};
    const quotations = [];
    let qSeq = Date.now();

    entry.suppliers = suppliers
      .filter((s) => (s.name || '').trim())
      .map((s, idx) => ({
        id: 4100 + idx,
        name: s.name.trim(),
        contact: (s.address || '').trim() || 'Verified Vendor',
        address: (s.address || '').trim(),
        terms: '30 days validity • Net 30',
      }));

    items.forEach((it, itemIdx) => {
      const rowMap = matrix[itemIdx] || matrix[String(itemIdx)] || {};
      suppliers.forEach((sup, supIdx) => {
        const cell = rowMap[supIdx] || rowMap[String(supIdx)] || {};
        const supName = (sup.name || '').trim();
        const price = cell.unitPrice !== '' && cell.unitPrice !== undefined ? Number(cell.unitPrice) : 0;
        const brand = (cell.brand || '').trim();
        if (!supName && !price && !brand) return;
        quotations.push({
          id: qSeq++,
          itemIndex: itemIdx,
          itemDesc: it.description || it.desc || '',
          qty: Number(it.qty || 1),
          unit: it.unit || 'pc',
          supplier: supName || `Supplier ${supIdx + 1}`,
          brand,
          unitPrice: Number.isFinite(price) ? price : 0,
          terms: 'Net 30',
          isWinner: Boolean(cell.isWinner),
        });
      });
    });

    if (quotations.length || Object.keys(matrix).length) {
      entry.quotations = quotations;
    }
  }

  function saveBacAbstractDraft(reqNo, patch = {}) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const req = getRequisitions().find((r) => String(r.rf_control_no) === String(reqNo));
    let idx = list.findIndex((a) => String(a.reqNo) === String(reqNo));

    let entry =
      idx >= 0
        ? Object.assign({}, list[idx])
        : {
            reqNo,
            reqId: req?.id || Date.now(),
            department: req?.department || '',
            requestor: req?.requestor || '',
            purpose: req?.purpose || '',
            abstractNo: suggestNextAbstractNo(list),
            canvassProposalNo: suggestNextCanvassProposalNo(list),
            rfDate: req?.date || formatDateOnly(),
            venue: 'MAIN OFFICE',
            dateOpening: req?.date || formatDateOnly(),
            fundSource: req?.source_of_fund || req?.fundSource || 'General Fund (OPEX)',
            remarks: '',
            status: 'Drafting AOC',
            requiredSignatures: 4,
            signatures: [],
            abstractSignatories: {},
            abstractSuppliers: defaultSupplierSlots(null),
            quoteMatrix: {},
            suppliers: [],
            quotations: [],
            updatedAt: formatNow(),
          };

    const scalarKeys = [
      'abstractNo',
      'canvassProposalNo',
      'rfDate',
      'venue',
      'dateOpening',
      'fundSource',
      'remarks',
      'extraItems',
      'status',
    ];
    scalarKeys.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(patch, k)) {
        entry[k] = patch[k];
      }
    });

    if (Array.isArray(patch.abstractSuppliers)) {
      entry.abstractSuppliers = patch.abstractSuppliers.slice(0, 6).map((s) => ({
        name: String(s?.name || ''),
        address: String(s?.address || ''),
      }));
    } else if (!Array.isArray(entry.abstractSuppliers) || !entry.abstractSuppliers.length) {
      entry.abstractSuppliers = defaultSupplierSlots(entry);
    }

    if (patch.quoteMatrix && typeof patch.quoteMatrix === 'object') {
      const nextMatrix = Object.assign({}, entry.quoteMatrix || {});
      Object.keys(patch.quoteMatrix).forEach((itemIdx) => {
        const prevRow = Object.assign({}, nextMatrix[itemIdx] || {});
        const patchRow = patch.quoteMatrix[itemIdx] || {};
        Object.keys(patchRow).forEach((supIdx) => {
          prevRow[supIdx] = Object.assign({}, prevRow[supIdx] || {}, patchRow[supIdx] || {});
        });
        nextMatrix[itemIdx] = prevRow;
      });
      entry.quoteMatrix = nextMatrix;
    }

    if (patch.abstractSignatories && typeof patch.abstractSignatories === 'object') {
      entry.abstractSignatories = Object.assign({}, entry.abstractSignatories || {}, patch.abstractSignatories);
    }

    if (req) {
      entry.reqId = req.id;
      if (req.ownerUid && !entry.reqOwnerUid) {
        entry.reqOwnerUid = req.ownerUid;
      }
      entry.department = req.department || entry.department;
      entry.requestor = req.requestor || entry.requestor;
      entry.purpose = req.purpose || entry.purpose;
      if (!entry.rfDate) entry.rfDate = req.date || '';
    }

    syncAbstractMatrixToAocQuotations(entry, req);
    entry.updatedAt = formatNow();
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      list.unshift(entry);
    }
    saveAocs(list);
    const isImmediateAocCloudSync = Boolean(
      patch.abstractSignatories ||
      Array.isArray(patch.abstractSuppliers) ||
      patch.status
    );
    scheduleBacAbstractCloudSync(entry, isImmediateAocCloudSync);
    return buildMergedBacAbstract(req || reqNo);
  }

  async function saveBacAbstractDraftAsync(reqNo, patch = {}) {
    if (!reqNo) throw new Error('Missing requisition control number.');
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before saving Abstract of Bids.');
    }
    const rawList = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const req = getRequisitions().find((r) => String(r.rf_control_no) === String(reqNo));
    const idx = list.findIndex((a) => String(a.reqNo) === String(reqNo));

    const entry =
      idx >= 0
        ? JSON.parse(JSON.stringify(list[idx]))
        : {
            reqNo,
            reqId: req?.id || Date.now(),
            reqOwnerUid: req?.ownerUid || '',
            department: req?.department || '',
            requestor: req?.requestor || '',
            purpose: req?.purpose || '',
            abstractNo: suggestNextAbstractNo(list),
            canvassProposalNo: suggestNextCanvassProposalNo(list),
            rfDate: req?.date || formatDateOnly(),
            venue: 'MAIN OFFICE',
            dateOpening: req?.date || formatDateOnly(),
            fundSource: req?.source_of_fund || req?.fundSource || 'General Fund (OPEX)',
            remarks: '',
            status: 'Drafting AOC',
            requiredSignatures: 4,
            signatures: [],
            abstractSignatories: {},
            abstractSuppliers: defaultSupplierSlots(null),
            quoteMatrix: {},
            suppliers: [],
            quotations: [],
            updatedAt: formatNow(),
          };

    [
      'abstractNo',
      'canvassProposalNo',
      'rfDate',
      'venue',
      'dateOpening',
      'fundSource',
      'remarks',
      'extraItems',
      'status',
    ].forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(patch, k)) entry[k] = patch[k];
    });
    if (Array.isArray(patch.abstractSuppliers)) {
      entry.abstractSuppliers = patch.abstractSuppliers.slice(0, 6).map((s) => ({
        name: String(s?.name || ''),
        address: String(s?.address || ''),
      }));
    } else if (!Array.isArray(entry.abstractSuppliers) || !entry.abstractSuppliers.length) {
      entry.abstractSuppliers = defaultSupplierSlots(entry);
    }
    if (patch.quoteMatrix && typeof patch.quoteMatrix === 'object') {
      const mergedMatrix = Object.assign({}, entry.quoteMatrix || {});
      Object.keys(patch.quoteMatrix).forEach((itemIdx) => {
        mergedMatrix[itemIdx] = Object.assign({}, mergedMatrix[itemIdx] || {}, patch.quoteMatrix[itemIdx] || {});
      });
      entry.quoteMatrix = mergedMatrix;
    }
    if (patch.abstractSignatories && typeof patch.abstractSignatories === 'object') {
      entry.abstractSignatories = Object.assign({}, entry.abstractSignatories || {}, patch.abstractSignatories);
    }
    if (req) {
      entry.reqId = req.id;
      if (req.ownerUid && !entry.reqOwnerUid) entry.reqOwnerUid = req.ownerUid;
      entry.department = req.department || entry.department;
      entry.requestor = req.requestor || entry.requestor;
      entry.purpose = req.purpose || entry.purpose;
      if (!entry.rfDate) entry.rfDate = req.date || '';
    }
    syncAbstractMatrixToAocQuotations(entry, req);
    entry.updatedAt = formatNow();

    const saved = await sdk.saveBacAbstract(entry);
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm saving the Abstract of Bids. Please try again.');
    }
    if (idx >= 0) list[idx] = entry;
    else list.unshift(entry);
    saveAocs(list);
    return buildMergedBacAbstract(req || reqNo);
  }

  const aocCloudSyncTimers = new Map();

  function mergeAocsWithCloud(localList, cloudList) {
    const byReqNo = new Map();
    (Array.isArray(localList) ? localList : []).forEach((a) => {
      if (a && a.reqNo) byReqNo.set(String(a.reqNo), a);
    });
    (Array.isArray(cloudList) ? cloudList : []).forEach((ca) => {
      if (!ca || !ca.reqNo) return;
      const key = String(ca.reqNo);
      const prev = byReqNo.get(key) || {};
      byReqNo.set(key, Object.assign({}, prev, ca));
    });
    return Array.from(byReqNo.values());
  }

  function scheduleBacAbstractCloudSync(entry, immediate = false) {
    if (!entry || !entry.reqNo) return;
    const key = String(entry.reqNo);
    const snapshot = Object.assign({}, entry);
    const prevTimer = aocCloudSyncTimers.get(key);
    if (prevTimer) {
      clearTimeout(prevTimer);
      aocCloudSyncTimers.delete(key);
    }
    const runSave = () => {
      aocCloudSyncTimers.delete(key);
      const sdk = global.LeyecoFirebaseSDK;
      if (sdk && typeof sdk.saveBacAbstract === 'function' && sdk.isSignedIn()) {
        sdk.saveBacAbstract(snapshot).catch((err) => {
          console.error('Failed to sync BAC Abstract to Cloud Firestore:', err);
          global.LeyecoUserPopover?.notifyBanner?.(
            err?.message || 'Failed to sync Abstract of Bids to Cloud Firestore.',
            true
          );
        });
      }
    };
    if (immediate) {
      runSave();
    } else {
      aocCloudSyncTimers.set(key, setTimeout(runSave, 450));
    }
  }

  function addBacAbstractSupplier(reqNo) {
    if (!reqNo) return null;
    const merged = buildMergedBacAbstract(reqNo);
    if (!merged) return null;
    const nextSuppliers = merged.suppliers.slice();
    if (nextSuppliers.length >= 6) return merged;
    nextSuppliers.push({ name: '', address: '' });
    return saveBacAbstractDraft(reqNo, { abstractSuppliers: nextSuppliers });
  }

  function removeBacAbstractSupplier(reqNo, supIdx = null) {
    if (!reqNo) return null;
    const merged = buildMergedBacAbstract(reqNo);
    if (!merged || merged.suppliers.length <= 3) return merged;
    const idx =
      supIdx !== null && Number.isInteger(Number(supIdx))
        ? Number(supIdx)
        : merged.suppliers.length - 1;
    if (idx < 0 || idx >= merged.suppliers.length) return merged;

    const nextSuppliers = merged.suppliers.slice();
    nextSuppliers.splice(idx, 1);

    const nextMatrix = {};
    const rawList = readJson(STORAGE_KEYS.AOCS, defaultAocs);
    const aoc = (Array.isArray(rawList) ? rawList : []).find((a) => String(a.reqNo) === String(reqNo));
    const oldMatrix = aoc?.quoteMatrix || {};
    Object.keys(oldMatrix).forEach((itemIdx) => {
      const row = oldMatrix[itemIdx] || {};
      const rebuiltRow = {};
      Object.keys(row).forEach((sKey) => {
        const sNum = Number(sKey);
        if (!Number.isFinite(sNum) || sNum === idx) return;
        const targetIdx = sNum > idx ? sNum - 1 : sNum;
        rebuiltRow[targetIdx] = Object.assign({}, row[sKey]);
      });
      nextMatrix[itemIdx] = rebuiltRow;
    });

    const rawCopy = Array.isArray(rawList) ? rawList.slice() : [];
    const hitIdx = rawCopy.findIndex((a) => String(a.reqNo) === String(reqNo));
    if (hitIdx >= 0) {
      rawCopy[hitIdx] = Object.assign({}, rawCopy[hitIdx], {
        abstractSuppliers: nextSuppliers,
        quoteMatrix: nextMatrix,
      });
      saveAocs(rawCopy);
    }
    return saveBacAbstractDraft(reqNo, { abstractSuppliers: nextSuppliers });
  }

  function toggleBacAbstractWinner(reqNo, itemIdx, supIdx) {
    if (!reqNo) return null;
    const merged = buildMergedBacAbstract(reqNo);
    if (!merged) return null;
    const item = merged.items[Number(itemIdx)];
    if (!item) return merged;
    const currentlyWon = Boolean(item.quotes?.[Number(supIdx)]?.isWinner);
    const rowPatch = {};
    merged.suppliers.forEach((_, sIdx) => {
      rowPatch[sIdx] = { isWinner: sIdx === Number(supIdx) ? !currentlyWon : false };
    });
    return saveBacAbstractDraft(reqNo, {
      quoteMatrix: {
        [Number(itemIdx)]: rowPatch,
      },
    });
  }

  function autoSelectLowestBidsForAbstract(reqNo) {
    if (!reqNo) return null;
    const merged = buildMergedBacAbstract(reqNo);
    if (!merged) return null;
    const matrixPatch = {};
    const awardsBySupplier = new Map();

    merged.items.forEach((it, itemIdx) => {
      let bestSupIdx = -1;
      let bestPrice = Infinity;
      (it.quotes || []).forEach((q, sIdx) => {
        const p = Number(q?.unitPrice || 0);
        if (p > 0 && p < bestPrice) {
          bestPrice = p;
          bestSupIdx = sIdx;
        }
      });
      const rowPatch = {};
      merged.suppliers.forEach((sup, sIdx) => {
        const isWin = sIdx === bestSupIdx;
        rowPatch[sIdx] = {
          unitPrice: it.quotes?.[sIdx]?.unitPrice ?? '',
          brand: it.quotes?.[sIdx]?.brand ?? '',
          isWinner: isWin,
        };
        if (isWin) {
          const supLabel = (sup.name || `SUPPLIER ${sIdx + 1}`).trim().toUpperCase();
          if (!awardsBySupplier.has(supLabel)) awardsBySupplier.set(supLabel, []);
          awardsBySupplier.get(supLabel).push(it.itemNo);
        }
      });
      matrixPatch[itemIdx] = rowPatch;
    });

    let remarks = merged.remarks || '';
    if (awardsBySupplier.size === 1) {
      const [winnerName] = Array.from(awardsBySupplier.keys());
      remarks = `REMARKS:\nBASED ON THE EVALUATION OF THE SUBMITTED QUOTATIONS, ${winnerName} OFFERED THE LOWEST CALCULATED AND RESPONSIVE BID; THUS, THE AWARD IS RECOMMENDED TO THE SAID SUPPLIER.`;
    } else if (awardsBySupplier.size > 1) {
      const parts = Array.from(awardsBySupplier.entries()).map(
        ([supName, itemNos]) => `${supName} – ITEM NOS. ${itemNos.join(', ')}`
      );
      remarks = `REMARKS:\nUPON EVALUATION OF THE SUBMITTED QUOTATIONS, THE FOLLOWING SUPPLIERS ARE RECOMMENDED FOR AWARD BASED ON THE LOWEST OFFERED PRICES PER ITEM: ${parts.join('; ')}.`;
    }

    return saveBacAbstractDraft(reqNo, {
      quoteMatrix: matrixPatch,
      remarks,
    });
  }

  function buildMergedBacAbstract(reqOrControlNo) {
    const req =
      reqOrControlNo && typeof reqOrControlNo === 'object'
        ? reqOrControlNo
        : getRequisitions().find(
            (r) =>
              String(r.rf_control_no) === String(reqOrControlNo) ||
              Number(r.id) === Number(reqOrControlNo)
          );
    if (!req) return null;

    const aoc = getAocs().find((a) => String(a.reqNo) === String(req.rf_control_no)) || null;
    const poRec = getPurchaseOrders().find((p) => String(p.reqNo) === String(req.rf_control_no)) || null;
    const suppliers = defaultSupplierSlots(aoc);
    const matrix = aoc?.quoteMatrix && typeof aoc.quoteMatrix === 'object' ? aoc.quoteMatrix : {};
    const legacyQuotes = Array.isArray(aoc?.quotations) ? aoc.quotations : [];

    const items = (Array.isArray(req.items) ? req.items : []).map((it, itemIdx) => {
      const qty = Number(it.qty || 0);
      const rowMatrix = matrix[itemIdx] || matrix[String(itemIdx)] || {};
      const quotes = suppliers.map((sup, supIdx) => {
        const mCell = rowMatrix[supIdx] || rowMatrix[String(supIdx)];
        if (mCell) {
          const rawP = mCell.unitPrice !== '' && mCell.unitPrice !== undefined ? Number(mCell.unitPrice) : '';
          const pNum = Number.isFinite(rawP) ? rawP : 0;
          return {
            unitPrice: rawP,
            brand: String(mCell.brand || ''),
            amount: rawP !== '' && pNum > 0 ? qty * pNum : 0,
            isWinner: Boolean(mCell.isWinner),
          };
        }
        const legMatch = legacyQuotes.find(
          (q) =>
            Number(q.itemIndex) === Number(itemIdx) &&
            (q.supplier || '').trim().toLowerCase() === (sup.name || '').trim().toLowerCase() &&
            (sup.name || '').trim() !== ''
        );
        if (legMatch) {
          const pNum = Number(legMatch.unitPrice || 0);
          return {
            unitPrice: pNum > 0 ? pNum : '',
            brand: String(legMatch.brand || ''),
            amount: pNum > 0 ? qty * pNum : 0,
            isWinner: Boolean(legMatch.isWinner),
          };
        }
        return { unitPrice: '', brand: '', amount: 0, isWinner: false };
      });

      return {
        itemNo: itemIdx + 1,
        reqItemIdx: itemIdx,
        qty,
        unit: it.unit || '',
        description: it.description || it.desc || '',
        quotes,
      };
    });

    const grandTotals = suppliers.map((_, supIdx) =>
      items.reduce((sum, it) => sum + Number(it.quotes?.[supIdx]?.amount || 0), 0)
    );

    const storedSigs = aoc?.abstractSignatories && typeof aoc.abstractSignatories === 'object'
      ? aoc.abstractSignatories
      : {};
    const aocBacSec = (aoc?.signatures || []).find((s) => s.roleKey === 'BAC Secretary');

    const signatories = {};
    BAC_ABSTRACT_SIGNATORIES.forEach((def) => {
      const saved = storedSigs[def.key] || {};
      const fallbackSig =
        def.key === 'prepared_by'
          ? poRec?.preparedBySignature || aocBacSec?.signatureDataUrl || null
          : null;
      const sigUrl = saved.signature_data_url || fallbackSig;
      signatories[def.key] = {
        key: def.key,
        caption: def.caption,
        name:
          saved.name ||
          (def.key === 'prepared_by' && poRec?.preparedByName
            ? String(poRec.preparedByName).toUpperCase()
            : def.defaultName),
        roleLabel: saved.roleLabel || def.defaultRole,
        signature_data_url: sigUrl,
        signed_at:
          saved.signed_at ||
          (def.key === 'prepared_by' ? poRec?.preparedBySignedAt || aocBacSec?.signedAt || null : null),
      };
    });

    return {
      reqId: req.id,
      reqNo: req.rf_control_no,
      rfDate: aoc?.rfDate || req.date || '',
      abstractNo: aoc?.abstractNo || '',
      canvassProposalNo: aoc?.canvassProposalNo || '',
      venue: aoc?.venue || 'MAIN OFFICE',
      dateOpening: aoc?.dateOpening || req.date || formatDateOnly(),
      fundSource: aoc?.fundSource || poRec?.sourceOfFund || req.source_of_fund || req.fundSource || 'General Fund (OPEX)',
      department: req.department || '',
      requestor: req.requestor || '',
      purpose: req.purpose || '',
      reqStatus: req.status || 'Pending Approval',
      reqStage: req.current_stage || 'Department Head',
      suppliers,
      items,
      grandTotals,
      remarks: aoc?.remarks || '',
      signatories,
    };
  }

  function signAocCommittee({ reqNo, slotIndex = null, signerName, signerRole, signatureDataUrl = null }) {
    const aocs = getAocs();
    const aoc = aocs.find((a) => a.reqNo === reqNo);
    if (!aoc) return null;

    aoc.signatures = aoc.signatures || [];
    const totalReq = Number(aoc.requiredSignatures || BAC_COMMITTEE_SLOTS.length);

    let targetIdx =
      slotIndex !== null && slotIndex !== undefined
        ? Number(slotIndex)
        : BAC_COMMITTEE_SLOTS.findIndex((slot) => !aoc.signatures.some((s) => s.roleKey === slot.key));
    if (targetIdx < 0 || targetIdx >= totalReq) {
      targetIdx = Math.min(aoc.signatures.length, totalReq - 1);
    }

    const slotDef = BAC_COMMITTEE_SLOTS[targetIdx] || {
      key: signerRole || 'BAC Member',
      label: signerRole || 'BAC Committee Member',
      defaultName: signerName || 'BAC Committee Member',
    };

    const existingRoleKey = slotDef.key;
    const alreadySignedSlot = aoc.signatures.some((s) => s.roleKey === existingRoleKey);
    if (!alreadySignedSlot && aoc.signatures.length < totalReq) {
      const profile = getProfile(existingRoleKey);
      const sigImg = signatureDataUrl || profile?.specimenSignature || null;
      const finalName = signerName || profile?.fullName || slotDef.defaultName || slotDef.label;

      aoc.signatures.push({
        roleKey: existingRoleKey,
        slotRole: slotDef.label,
        signerName: finalName,
        signatureDataUrl: sigImg,
        signedAt: formatNow(),
      });

      aoc.history = aoc.history || [];
      aoc.history.unshift({
        action: `Signed by ${slotDef.label}`,
        actor: finalName,
        remarks: 'Committee member affixed e-signature on AOC.',
        timestamp: formatNow(),
      });
    }

    const hasChair = aoc.signatures.some((s) => s.roleKey === 'BAC Chairperson');
    const done = aoc.signatures.length >= totalReq && hasChair;
    aoc.status = done ? 'Finalized / Ready for Procurement (PO)' : 'Partial Committee Approval';
    aoc.updatedAt = formatNow();
    saveAocs(aocs);

    if (done) {
      const aocDismissRoles = ['BAC Member', 'BAC Abstract', 'BAC', 'BAC Chair', 'BAC Chairman'];
      dismissNotificationsLocallyByRef(reqNo, ['aoc submitted'], aocDismissRoles);
      pushCloud((sdk) =>
        sdk.dismissNotificationsByRef?.(reqNo, {
          targetRoles: aocDismissRoles,
          titleIncludes: ['aoc submitted'],
        })
      );
      syncAocWinnersToPoQueue(aoc);
      const reqs = getRequisitions();
      const hitReq = reqs.find((r) => r.rf_control_no === reqNo);
      if (hitReq) {
        hitReq.current_stage = 'Procurement PO';
        saveRequisitions(reqs);
      }
      addNotification(
        {
          targetRole: 'Purchaser',
          title: `AOC Finalized: ${reqNo}`,
          message: `All ${totalReq}/${totalReq} BAC Committee signatures complete for ${reqNo}. Generate Purchase Order(s) now.`,
          type: 'aoc',
          ref: reqNo,
        },
        { skipRemote: true }
      );
      addNotification(
        {
          targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
          targetUid: hitReq?.ownerUid || '',
          targetEmail: hitReq?.requestor_email || '',
          title: `AOC Approved for ${reqNo}`,
          message: `Winning suppliers finalized for ${reqNo}; forwarded to Procurement for PO issuance.`,
          type: 'signature',
          ref: reqNo,
        },
        { skipRemote: true }
      );
    }

    scheduleBacAbstractCloudSync(aoc, true);
    return aoc;
  }

  /* --------------------------------------------------------------------------
   * Purchase Orders (`leyeco_pos_v1`) & Warehouse Receiving / Archive (`leyeco_archive_v1`)
   * ----------------------------------------------------------------------- */
  function defaultPurchaseOrders() {
    return [];
  }

  function normalizePoRecord(po) {
    if (!po) return po;
    const purchaserProf = getProfile('Purchaser');
    const gmProf = getProfile('General Manager');
    if (!po.deliveryPlace || String(po.deliveryPlace).trim().toLowerCase() === 'main office') {
      po.deliveryPlace = 'LEYECO III Office, Real St., Balire, Tunga, Leyte';
    }
    if (!po.supplierContact) {
      const aocs = readJson(STORAGE_KEYS.AOCS, defaultAocs);
      const hitAoc = aocs.find((a) => a.reqNo === po.reqNo);
      const hitSup = hitAoc?.suppliers?.find(
        (s) => (s.name || '').trim().toLowerCase() === (po.supplier || '').trim().toLowerCase()
      );
      po.supplierContact = hitSup?.contact || '';
    }
    if (po.poNo && !po.isCanvassDraft) {
      if (!po.preparedByName && purchaserProf?.fullName) po.preparedByName = purchaserProf.fullName;
    }
    return po;
  }

  function suggestNextPoNo() {
    const pos = getPurchaseOrders();
    const year = new Date().getFullYear();
    const prefix = `PO-${year}-`;
    let maxSeq = 0;
    pos.forEach((p) => {
      const m = String(p?.poNo || '').match(/^PO-\d{4}-(\d+)/i);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    });
    const next = Math.max(pos.filter((p) => p?.poNo).length, maxSeq) + 1;
    return `${prefix}${String(next).padStart(3, '0')}`;
  }

  const poCloudSyncTimers = new Map();

  function mergePurchaseOrdersWithCloud(localList, cloudList) {
    const byReqNo = new Map();
    (Array.isArray(localList) ? localList : []).forEach((p) => {
      if (p && p.reqNo) byReqNo.set(String(p.reqNo), p);
    });
    (Array.isArray(cloudList) ? cloudList : []).forEach((cp) => {
      if (!cp || !cp.reqNo) return;
      const key = String(cp.reqNo);
      const prev = byReqNo.get(key) || {};
      byReqNo.set(key, Object.assign({}, prev, cp, { isCanvassDraft: cp.isCanvassDraft !== false }));
    });
    return Array.from(byReqNo.values());
  }

  function schedulePurchaseOrderCloudSync(entry, immediate = false) {
    if (!entry || !entry.reqNo) return;
    const key = String(entry.reqNo);
    const snapshot = Object.assign({}, entry);
    const prevTimer = poCloudSyncTimers.get(key);
    if (prevTimer) {
      clearTimeout(prevTimer);
      poCloudSyncTimers.delete(key);
    }
    const runSave = () => {
      poCloudSyncTimers.delete(key);
      const sdk = global.LeyecoFirebaseSDK;
      if (sdk && typeof sdk.savePurchaseOrder === 'function' && sdk.isSignedIn()) {
        sdk.savePurchaseOrder(snapshot).catch((err) => {
          console.error('Failed to sync Purchase Order to Cloud Firestore:', err);
          global.LeyecoUserPopover?.notifyBanner?.(
            err?.message || 'Failed to sync Purchase Order to Cloud Firestore.',
            true
          );
        });
      }
    };
    if (immediate) {
      runSave();
    } else {
      poCloudSyncTimers.set(key, setTimeout(runSave, 450));
    }
  }

  function saveCanvassPoDraft(reqNo, patch = {}) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const req = getRequisitions().find((r) => String(r.rf_control_no) === String(reqNo));
    let idx = list.findIndex((p) => String(p.reqNo) === String(reqNo));

    let entry =
      idx >= 0
        ? Object.assign({}, list[idx], { isCanvassDraft: true })
        : {
            id: Date.now() + Math.floor(Math.random() * 400),
            reqNo,
            reqId: req?.id || Date.now(),
            reqOwnerUid: req?.ownerUid || '',
            poNo: '',
            supplier: '',
            date: req?.date || formatDateOnly(),
            sourceOfFund: '',
            conforme: '',
            deliveryPlace: 'LEYECO III Office, Real St., Balire, Tunga, Leyte',
            department: req?.department || '',
            purpose: req?.purpose || '',
            status: 'Canvassing Draft',
            isCanvassDraft: true,
            itemOverrides: {},
            extraItems: [],
            items: [],
            preparedByName: '',
            preparedBySignature: null,
            preparedBySignedAt: null,
            createdAt: formatNow(),
          };

    const allowedKeys = [
      'poNo',
      'poAutoAssigned',
      'supplier',
      'supplierContact',
      'terms',
      'deliveryPlace',
      'date',
      'sourceOfFund',
      'conforme',
      'extraItems',
      'status',
      'preparedByName',
      'preparedBySignature',
      'preparedBySignedAt',
    ];
    allowedKeys.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(patch, k)) {
        entry[k] = k === 'conforme' ? String(patch[k] || '').toUpperCase() : patch[k];
      }
    });

    if (patch.itemOverrides && typeof patch.itemOverrides === 'object') {
      const mergedOverrides = Object.assign({}, entry.itemOverrides || {});
      Object.keys(patch.itemOverrides).forEach((itemIdx) => {
        mergedOverrides[itemIdx] = Object.assign(
          {},
          mergedOverrides[itemIdx] || {},
          patch.itemOverrides[itemIdx] || {}
        );
      });
      entry.itemOverrides = mergedOverrides;
    }

    if (req) {
      entry.reqId = req.id;
      if (req.ownerUid && !entry.reqOwnerUid) {
        entry.reqOwnerUid = req.ownerUid;
      }
      entry.department = req.department || entry.department;
      entry.purpose = req.purpose || entry.purpose;
      entry.items = (req.items || []).map((it, i) => {
        const ov = (entry.itemOverrides && entry.itemOverrides[i]) || {};
        const qty = Number(it.qty || 0);
        const unitPrice =
          ov.unitPrice !== undefined && ov.unitPrice !== ''
            ? Number(ov.unitPrice)
            : Number(it.est_unit_cost || 0);
        return {
          desc: it.description || it.desc || '',
          unit: it.unit || '',
          qty,
          unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
          sourceOfFund: ov.sourceOfFund !== undefined ? ov.sourceOfFund : entry.sourceOfFund || '',
          brand: ov.brand !== undefined ? ov.brand : '',
        };
      });
    }

    entry.updatedAt = formatNow();
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      list.unshift(entry);
    }

    savePurchaseOrders(list);
    if (patch.preparedBySignature) {
      saveBacAbstractDraft(reqNo, {
        abstractSignatories: {
          prepared_by: {
            name: String(entry.preparedByName || '').toUpperCase(),
            roleLabel: 'BAC Secretary',
            signature_data_url: entry.preparedBySignature,
            signed_at: entry.preparedBySignedAt || formatNow(),
          },
        },
      });
    }
    const isImmediateCloudSync = Boolean(
      patch.preparedBySignature ||
      patch.poAutoAssigned ||
      Object.prototype.hasOwnProperty.call(patch, 'extraItems')
    );
    schedulePurchaseOrderCloudSync(entry, isImmediateCloudSync);
    return buildMergedCanvassPo(req || reqNo);
  }

  async function saveCanvassPoDraftAsync(reqNo, patch = {}) {
    if (!reqNo) throw new Error('Missing requisition control number.');
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk) throw new Error('Firebase SDK is not loaded. Please reload the page.');
    await sdk.ready;
    if (!sdk.isSignedIn()) {
      throw new Error('Please sign in with your verified Firebase account before saving the Purchase Order.');
    }
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const req = getRequisitions().find((r) => String(r.rf_control_no) === String(reqNo));
    const idx = list.findIndex((p) => String(p.reqNo) === String(reqNo));

    const entry =
      idx >= 0
        ? Object.assign(JSON.parse(JSON.stringify(list[idx])), { isCanvassDraft: true })
        : {
            id: Date.now() + Math.floor(Math.random() * 400),
            reqNo,
            reqId: req?.id || Date.now(),
            reqOwnerUid: req?.ownerUid || '',
            poNo: '',
            supplier: '',
            date: req?.date || formatDateOnly(),
            sourceOfFund: '',
            conforme: '',
            deliveryPlace: 'LEYECO III Office, Real St., Balire, Tunga, Leyte',
            department: req?.department || '',
            purpose: req?.purpose || '',
            status: 'Canvassing Draft',
            isCanvassDraft: true,
            itemOverrides: {},
            extraItems: [],
            items: [],
            preparedByName: '',
            preparedBySignature: null,
            preparedBySignedAt: null,
            createdAt: formatNow(),
          };

    [
      'poNo',
      'poAutoAssigned',
      'supplier',
      'supplierContact',
      'terms',
      'deliveryPlace',
      'date',
      'sourceOfFund',
      'conforme',
      'extraItems',
      'status',
      'preparedByName',
      'preparedBySignature',
      'preparedBySignedAt',
    ].forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(patch, k)) {
        entry[k] = k === 'conforme' ? String(patch[k] || '').toUpperCase() : patch[k];
      }
    });
    if (patch.itemOverrides && typeof patch.itemOverrides === 'object') {
      const mergedOverrides = Object.assign({}, entry.itemOverrides || {});
      Object.keys(patch.itemOverrides).forEach((itemIdx) => {
        mergedOverrides[itemIdx] = Object.assign({}, mergedOverrides[itemIdx] || {}, patch.itemOverrides[itemIdx] || {});
      });
      entry.itemOverrides = mergedOverrides;
    }
    if (req) {
      entry.reqId = req.id;
      if (req.ownerUid && !entry.reqOwnerUid) entry.reqOwnerUid = req.ownerUid;
      entry.department = req.department || entry.department;
      entry.purpose = req.purpose || entry.purpose;
      entry.items = (req.items || []).map((it, i) => {
        const ov = (entry.itemOverrides && entry.itemOverrides[i]) || {};
        const qty = Number(it.qty || 0);
        const unitPrice =
          ov.unitPrice !== undefined && ov.unitPrice !== ''
            ? Number(ov.unitPrice)
            : Number(it.est_unit_cost || 0);
        return {
          desc: it.description || it.desc || '',
          unit: it.unit || '',
          qty,
          unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
          sourceOfFund: ov.sourceOfFund !== undefined ? ov.sourceOfFund : entry.sourceOfFund || '',
          brand: ov.brand !== undefined ? ov.brand : '',
        };
      });
    }
    entry.updatedAt = formatNow();

    const saved = await sdk.savePurchaseOrder(entry);
    if (!saved) {
      throw new Error('Cloud Firestore did not confirm saving the Purchase Order. Please try again.');
    }
    if (idx >= 0) list[idx] = entry;
    else list.unshift(entry);
    savePurchaseOrders(list);

    if (patch.preparedBySignature) {
      try {
        await saveBacAbstractDraftAsync(reqNo, {
          abstractSignatories: {
            prepared_by: {
              name: String(entry.preparedByName || '').toUpperCase(),
              roleLabel: 'BAC Secretary',
              signature_data_url: entry.preparedBySignature,
              signed_at: entry.preparedBySignedAt || formatNow(),
            },
          },
        });
      } catch (mirrorErr) {
        console.warn('Could not mirror prepared_by signature to Abstract of Bids:', mirrorErr);
      }
    }
    return buildMergedCanvassPo(req || reqNo);
  }

  function ensureAllCanvassPoNumbers() {
    const reqs = getRequisitions()
      .slice()
      .sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
    if (!reqs.length) return;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const year = new Date().getFullYear();
    const prefix = `PO-${year}-`;
    let maxSeq = 0;
    let changed = false;

    list.forEach((p) => {
      const m = String(p?.poNo || '').match(/^PO-\d{4}-(\d+)/i);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    });

    let nextSeq = Math.max(list.filter((p) => p?.poNo).length, maxSeq) + 1;
    reqs.forEach((req) => {
      const existing = list.find((p) => String(p.reqNo) === String(req.rf_control_no));
      if (existing && (existing.poNo || existing.poAutoAssigned)) return;
      const autoNo = `${prefix}${String(nextSeq).padStart(3, '0')}`;
      nextSeq += 1;
      changed = true;
      if (existing) {
        existing.poNo = autoNo;
        existing.poAutoAssigned = true;
        existing.isCanvassDraft = true;
      } else {
        list.unshift({
          id: Date.now() + nextSeq,
          reqNo: req.rf_control_no,
          reqId: req.id,
          poNo: autoNo,
          poAutoAssigned: true,
          supplier: '',
          date: req.date || formatDateOnly(),
          sourceOfFund: '',
          conforme: '',
          deliveryPlace: 'LEYECO III Office, Real St., Balire, Tunga, Leyte',
          department: req.department || '',
          purpose: req.purpose || '',
          status: 'Canvassing Draft',
          isCanvassDraft: true,
          itemOverrides: {},
          items: [],
          preparedByName: '',
          preparedBySignature: null,
          preparedBySignedAt: null,
          createdAt: formatNow(),
        });
      }
    });

    if (changed) {
      savePurchaseOrders(list);
    }
  }

  function addCanvassPoExtraItem(reqNo) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList : [];
    const poRec = list.find((p) => String(p.reqNo) === String(reqNo));
    const currentExtras = Array.isArray(poRec?.extraItems) ? poRec.extraItems.slice() : [];
    currentExtras.push({
      qty: '',
      unit: '',
      description: '',
      sourceOfFund: poRec?.sourceOfFund || '',
      unitPrice: '',
      brand: '',
    });
    return saveCanvassPoDraft(reqNo, { extraItems: currentExtras });
  }

  function updateCanvassPoExtraItem(reqNo, extraIdx, itemPatch = {}) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList : [];
    const poRec = list.find((p) => String(p.reqNo) === String(reqNo));
    const currentExtras = Array.isArray(poRec?.extraItems) ? poRec.extraItems.slice() : [];
    const idx = Number(extraIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= currentExtras.length) return null;
    currentExtras[idx] = Object.assign({}, currentExtras[idx], itemPatch);
    return saveCanvassPoDraft(reqNo, { extraItems: currentExtras });
  }

  function removeCanvassPoExtraItem(reqNo, extraIdx) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList : [];
    const poRec = list.find((p) => String(p.reqNo) === String(reqNo));
    const currentExtras = Array.isArray(poRec?.extraItems) ? poRec.extraItems.slice() : [];
    const idx = Number(extraIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= currentExtras.length) return null;
    currentExtras.splice(idx, 1);
    return saveCanvassPoDraft(reqNo, { extraItems: currentExtras });
  }

  function resyncCanvassPoFromAbstract(reqNo) {
    if (!reqNo) return null;
    const rawList = readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders);
    const list = Array.isArray(rawList) ? rawList.slice() : [];
    const idx = list.findIndex((p) => String(p.reqNo) === String(reqNo));
    const req = getRequisitions().find((r) => String(r.rf_control_no) === String(reqNo)) || null;
    const aoc = getAocs().find((a) => String(a.reqNo) === String(reqNo)) || null;

    let abstractWinnerSupplier = '';
    const aocSuppliers = Array.isArray(aoc?.abstractSuppliers) ? aoc.abstractSuppliers : [];
    const aocMatrix = Array.isArray(aoc?.quoteMatrix) ? aoc.quoteMatrix : [];
    for (let rIdx = 0; rIdx < aocMatrix.length; rIdx += 1) {
      const row = Array.isArray(aocMatrix[rIdx]) ? aocMatrix[rIdx] : [];
      const winSupIdx = row.findIndex((cell) => cell && cell.isWinner);
      if (winSupIdx >= 0) {
        const supName = String(aocSuppliers[winSupIdx]?.name || '').trim();
        if (supName) {
          abstractWinnerSupplier = supName;
          break;
        }
      }
    }
    if (!abstractWinnerSupplier) {
      const winnerQuote = (aoc?.quotations || []).find((q) => q && q.isWinner) || null;
      abstractWinnerSupplier = String(winnerQuote?.supplier || '').trim();
    }

    if (idx >= 0) {
      const entry = Object.assign({}, list[idx]);
      entry.supplier = abstractWinnerSupplier;
      const cleanedOverrides = {};
      Object.keys(entry.itemOverrides || {}).forEach((k) => {
        const ov = Object.assign({}, entry.itemOverrides[k] || {});
        delete ov.unitPrice;
        delete ov.brand;
        if (Object.keys(ov).length > 0) {
          cleanedOverrides[k] = ov;
        }
      });
      entry.itemOverrides = cleanedOverrides;
      entry.updatedAt = formatNow();
      list[idx] = entry;
      savePurchaseOrders(list);
      schedulePurchaseOrderCloudSync(entry, true);
    }
    return buildMergedCanvassPo(req || reqNo);
  }

  function buildMergedCanvassPo(reqOrControlNo) {
    const req =
      reqOrControlNo && typeof reqOrControlNo === 'object'
        ? reqOrControlNo
        : getRequisitions().find(
            (r) =>
              String(r.rf_control_no) === String(reqOrControlNo) ||
              Number(r.id) === Number(reqOrControlNo)
          );
    if (!req) return null;

    const poList = getPurchaseOrders();
    const poRec = poList.find((p) => String(p.reqNo) === String(req.rf_control_no)) || null;
    const aoc = getAocs().find((a) => String(a.reqNo) === String(req.rf_control_no)) || null;
    const aocSuppliers = Array.isArray(aoc?.abstractSuppliers) ? aoc.abstractSuppliers : [];
    const aocMatrix = Array.isArray(aoc?.quoteMatrix) ? aoc.quoteMatrix : [];
    const winnerQuote = (aoc?.quotations || []).find((q) => q && q.isWinner) || null;
    let matrixWinnerSupplier = '';
    for (let rIdx = 0; rIdx < aocMatrix.length; rIdx += 1) {
      const row = Array.isArray(aocMatrix[rIdx]) ? aocMatrix[rIdx] : [];
      const winSupIdx = row.findIndex((cell) => cell && cell.isWinner);
      if (winSupIdx >= 0) {
        const supName = String(aocSuppliers[winSupIdx]?.name || '').trim();
        if (supName) {
          matrixWinnerSupplier = supName;
          break;
        }
      }
    }
    const abstractWinnerSupplier = String(matrixWinnerSupplier || winnerQuote?.supplier || '').trim();
    const abstractSignatorySlots = Object.values(aoc?.abstractSignatories || {}).filter(
      (s) => s && s.signature_data_url
    );
    const legacyAocSigs = (aoc?.signatures || []).filter((s) => s && s.signatureDataUrl);
    const abstractSignedCount = Math.max(abstractSignatorySlots.length, legacyAocSigs.length);
    const hasSignedAbstract = Boolean(
      abstractSignedCount > 0 || aoc?.status === 'Awarded' || aoc?.status === 'Completed'
    );

    const overrides = poRec?.itemOverrides || {};
    const globalFund = poRec?.sourceOfFund || req.source_of_fund || req.fundSource || 'General Fund (OPEX)';
    const driftedFields = [];
    let abstractItemsTotal = 0;

    const baseItems = (Array.isArray(req.items) ? req.items : []).map((it, i) => {
      const ov = overrides[i] || overrides[String(i)] || {};
      const matrixRow = Array.isArray(aocMatrix[i]) ? aocMatrix[i] : [];
      const matrixWinnerCell = matrixRow.find((cell) => cell && cell.isWinner) || null;
      const itemAocWinner = (aoc?.quotations || []).find(
        (q) => Number(q.itemIndex) === Number(i) && q.isWinner
      );
      const qty = parseEffectivePurchaseQty(it);
      const matrixUnitPrice = Number(matrixWinnerCell?.unitPrice || 0);
      const abstractUnitPrice =
        Number.isFinite(matrixUnitPrice) && matrixUnitPrice > 0
          ? matrixUnitPrice
          : itemAocWinner && Number(itemAocWinner.unitPrice) > 0
            ? Number(itemAocWinner.unitPrice)
            : 0;
      const abstractBrand = String(matrixWinnerCell?.brand || itemAocWinner?.brand || '').trim();
      const rawPrice =
        ov.unitPrice !== undefined && ov.unitPrice !== ''
          ? Number(ov.unitPrice)
          : abstractUnitPrice > 0
            ? abstractUnitPrice
            : it.est_unit_cost !== undefined && it.est_unit_cost !== ''
              ? Number(it.est_unit_cost)
              : 0;
      const unitPrice = Number.isFinite(rawPrice) ? rawPrice : 0;
      const sourceOfFund =
        ov.sourceOfFund !== undefined && ov.sourceOfFund !== ''
          ? String(ov.sourceOfFund)
          : String(it.source_of_fund || globalFund || '');
      const brand =
        ov.brand !== undefined && ov.brand !== ''
          ? String(ov.brand)
          : String(it.brand || abstractBrand || '');

      const hasAbstractQuote = abstractUnitPrice > 0 || Boolean(abstractBrand);
      const fromAbstract = Boolean(hasAbstractQuote && (hasSignedAbstract || matrixWinnerCell || itemAocWinner));
      const priceModifiedFromAbstract = Boolean(
        abstractUnitPrice > 0 && Math.abs(unitPrice - abstractUnitPrice) > 0.005
      );
      const brandModifiedFromAbstract = Boolean(
        abstractBrand && brand.trim().toLowerCase() !== abstractBrand.toLowerCase()
      );
      if (priceModifiedFromAbstract) driftedFields.push(`Item #${i + 1} Unit Price`);
      if (brandModifiedFromAbstract) driftedFields.push(`Item #${i + 1} Brand`);
      abstractItemsTotal += qty * (abstractUnitPrice > 0 ? abstractUnitPrice : unitPrice);

      return {
        itemNo: i + 1,
        reqItemIdx: i,
        isExtra: false,
        qty,
        unit: it.unit || '',
        description: it.description || it.desc || '',
        sourceOfFund,
        unitPrice,
        brand,
        total: qty * unitPrice,
        fromAbstract,
        abstractUnitPrice,
        abstractBrand,
        priceModifiedFromAbstract,
        brandModifiedFromAbstract,
      };
    });

    const extraItems = (Array.isArray(poRec?.extraItems) ? poRec.extraItems : []).map((ex, j) => {
      const qtyRaw = ex.qty !== undefined && ex.qty !== '' ? Number(ex.qty) : '';
      const qtyNum = Number.isFinite(Number(qtyRaw)) ? Number(qtyRaw) : 0;
      const priceNum =
        ex.unitPrice !== undefined && ex.unitPrice !== '' && Number.isFinite(Number(ex.unitPrice))
          ? Number(ex.unitPrice)
          : 0;
      return {
        itemNo: baseItems.length + j + 1,
        extraIdx: j,
        isExtra: true,
        qty: qtyRaw,
        unit: ex.unit || '',
        description: ex.description || '',
        sourceOfFund: ex.sourceOfFund !== undefined ? String(ex.sourceOfFund) : '',
        unitPrice: priceNum,
        brand: ex.brand || '',
        total: qtyNum * priceNum,
        fromAbstract: false,
        abstractUnitPrice: 0,
        abstractBrand: '',
        priceModifiedFromAbstract: false,
        brandModifiedFromAbstract: false,
      };
    });

    const mergedItems = baseItems.concat(extraItems);
    const grandTotal = mergedItems.reduce((sum, it) => sum + Number(it.total || 0), 0);
    const effectiveSupplier = String(poRec?.supplier || abstractWinnerSupplier || '').trim();
    const supplierModifiedFromAbstract = Boolean(
      abstractWinnerSupplier &&
        effectiveSupplier.toLowerCase() !== abstractWinnerSupplier.toLowerCase()
    );
    if (supplierModifiedFromAbstract) {
      driftedFields.unshift('Winning Supplier');
    }
    const hasExtraItemsDrift = Boolean(
      (hasSignedAbstract || Boolean(abstractWinnerSupplier) || baseItems.some((b) => b.fromAbstract)) &&
        extraItems.some((ex) => Number(ex.total || 0) > 0)
    );
    if (hasExtraItemsDrift) {
      driftedFields.push('Added PO Line Item(s)');
    }
    const hasLinkedAbstractData = Boolean(
      hasSignedAbstract ||
        Boolean(abstractWinnerSupplier) ||
        baseItems.some((b) => b.fromAbstract)
    );
    const abstractSync = {
      hasAbstract: Boolean(aoc),
      hasLinkedAbstractData,
      hasSignedAbstract,
      abstractSignedCount,
      abstractNo: String(aoc?.abstractNo || '').trim(),
      abstractWinnerSupplier,
      supplierFromAbstract: Boolean(abstractWinnerSupplier),
      supplierModifiedFromAbstract,
      abstractTotal: Math.round(abstractItemsTotal * 100) / 100,
      poTotal: Math.round(grandTotal * 100) / 100,
      isDrifted: Boolean(driftedFields.length > 0),
      driftedFields,
      hasExtraItemsDrift,
      modifiedItemCount: baseItems.filter((b) => b.priceModifiedFromAbstract || b.brandModifiedFromAbstract).length,
    };

    const sigs = req.signatories || {};
    const poOwnSigs = poRec?.signatories && typeof poRec.signatories === 'object' ? poRec.signatories : {};
    const poNestedSigs = poRec?.poSignatories && typeof poRec.poSignatories === 'object' ? poRec.poSignatories : {};
    const readPoSlot = (key) => poOwnSigs[key] || poNestedSigs[key] || {};
    const readSlotSig = (slot, fallbackSig = null) =>
      slot?.signatureDataUrl || slot?.signature_data_url || fallbackSig || null;
    const readSlotTime = (slot, fallbackTime = null) =>
      slot?.signedAt || slot?.signed_at || fallbackTime || null;

    const poPrepSlot = readPoSlot('prepared_by');
    const preparedSig = readSlotSig(poPrepSlot, poRec?.preparedBySignature || null);
    const preparedName = poRec?.preparedByName || poPrepSlot?.name || '';
    const preparedSignedAt = readSlotTime(poPrepSlot, poRec?.preparedBySignedAt || null);

    const poBudgetSlot = readPoSlot('funds_availability');
    const budgetSig = readSlotSig(poBudgetSlot, poRec?.fundsBySignature || null);
    const budgetSigned = Boolean(budgetSig);
    const fundsName = budgetSigned ? poBudgetSlot?.name || poRec?.fundsByName || '' : poBudgetSlot?.name || '';
    const fundsSignedAt = readSlotTime(poBudgetSlot, poRec?.fundsBySignedAt || null);

    const poAuditorSlot = readPoSlot('pre_audited_by');
    const auditorSig = readSlotSig(poAuditorSlot, poRec?.preAuditedBySignature || null);
    const auditorSigned = Boolean(auditorSig);
    const preAuditedName = auditorSigned ? poAuditorSlot?.name || poRec?.preAuditedByName || '' : poAuditorSlot?.name || '';
    const preAuditedSignedAt = readSlotTime(poAuditorSlot, poRec?.preAuditedBySignedAt || null);

    const poGmSlot = readPoSlot('approved_by');
    const gmSig = readSlotSig(poGmSlot, poRec?.approvedBySignature || null);
    const gmSigned = Boolean(gmSig);
    const approvedName = gmSigned ? poGmSlot?.name || poRec?.approvedByName || '' : poGmSlot?.name || '';
    const gmSignedAt = readSlotTime(poGmSlot, poRec?.approvedBySignedAt || null);

    return {
      reqId: req.id,
      reqNo: req.rf_control_no,
      department: req.department || '',
      requestor: req.requestor || '',
      purpose: req.purpose || '',
      reqStatus: req.status || 'Pending Approval',
      reqApprovalHistory: Array.isArray(req.approval_history) ? req.approval_history : [],
      reqStage: req.current_stage || 'Department Head',
      poNo: poRec?.poNo || '',
      supplier: effectiveSupplier,
      date: poRec?.date || req.date || '',
      sourceOfFund: globalFund,
      conforme: String(poRec?.conforme || '').toUpperCase(),
      deliveryPlace:
        !poRec?.deliveryPlace || String(poRec.deliveryPlace).trim().toLowerCase() === 'main office'
          ? 'LEYECO III Office, Real St., Balire, Tunga, Leyte'
          : poRec.deliveryPlace,
      items: mergedItems,
      grandTotal,
      abstractSync,
      reqSignatories: sigs,
      poSignatories: {
        prepared_by: {
          title: 'Prepared by:',
          name: preparedName,
          roleLabel: 'BAC Secretary',
          signature_data_url: preparedSig,
          signed_at: preparedSignedAt,
          status: preparedSig ? 'signed' : 'pending',
        },
        funds_availability: {
          title: 'Funds Availability:',
          name: fundsName,
          roleLabel: 'Accounting Div. Supervisor/Budget Officer',
          signature_data_url: budgetSig,
          signed_at: fundsSignedAt,
          status: budgetSigned ? 'signed' : 'pending',
        },
        pre_audited_by: {
          title: 'Pre-Audited by:',
          name: preAuditedName,
          roleLabel: 'Internal Audit Dept. Manager',
          signature_data_url: auditorSig,
          signed_at: preAuditedSignedAt,
          status: auditorSigned ? 'signed' : 'pending',
        },
        approved_by: {
          title: 'Approved by:',
          name: approvedName,
          roleLabel: 'General Manager',
          signature_data_url: gmSig,
          signed_at: gmSignedAt,
          status: gmSigned ? 'signed' : 'pending',
        },
      },
    };
  }

  function getPurchaseOrders() {
    return readJson(STORAGE_KEYS.PURCHASE_ORDERS, defaultPurchaseOrders).map(normalizePoRecord);
  }

  function savePurchaseOrders(list) {
    writeJson(STORAGE_KEYS.PURCHASE_ORDERS, list);
  }

  function buildPoIssuedState(poAwardId, customDetails = {}) {
    const pos = getPurchaseOrders();
    const item = pos.find((p) => Number(p.id) === Number(poAwardId));
    if (!item) return null;

    if (customDetails.supplierContact) item.supplierContact = customDetails.supplierContact.trim();
    if (customDetails.supplierEmail) item.supplierEmail = String(customDetails.supplierEmail).trim().toLowerCase();
    if (customDetails.terms) item.terms = customDetails.terms.trim();
    if (customDetails.deliveryPlace) item.deliveryPlace = customDetails.deliveryPlace.trim();

    if (!item.poNo) {
      const issuedCount = pos.filter((p) => p.poNo).length + 1;
      item.poNo = `PO-${new Date().getFullYear()}-${String(issuedCount).padStart(3, '0')}`;
    }

    const purchaserProf = getProfile('Purchaser') || getProfile('BAC Secretary');

    item.preparedByName = customDetails.preparedByName || item.preparedByName || purchaserProf?.fullName || '';
    if (customDetails.preparedBySignature) {
      item.preparedBySignature = customDetails.preparedBySignature;
    }

    item.status = 'PO Issued';
    item.isCanvassDraft = false;
    item.issuedAt = formatNow();

    const reqs = getRequisitions();
    const hitReq = reqs.find((r) => r.rf_control_no === item.reqNo);
    let canSyncReqStage = false;
    if (hitReq) {
      const prevStatus = String(hitReq.status || '').trim();
      const isTerminal = ['Completed', 'Completed - Issued from Stock', 'Cancelled'].includes(prevStatus);
      canSyncReqStage = !isTerminal && !isSelfApprovalBlocked(hitReq);
      if (!isTerminal) {
        hitReq.current_stage = 'Warehouse Receiving';
        if (!hitReq.status || hitReq.status === 'Pending Approval') {
          hitReq.status = 'For BAC Canvassing';
        }
      }
      if (!item.reqOwnerUid && hitReq.ownerUid) item.reqOwnerUid = hitReq.ownerUid;
    }

    return { pos, item, reqs, hitReq, canSyncReqStage };
  }

  function generatePurchaseOrder(poAwardId, customDetails = {}) {
    const built = buildPoIssuedState(poAwardId, customDetails);
    if (!built) return null;
    const { pos, item, reqs, hitReq, canSyncReqStage } = built;
    savePurchaseOrders(pos);
    if (hitReq) saveRequisitions(reqs);

    const whNotif = addNotification(
      {
        targetRole: 'Warehouse Head',
        title: `Purchase Order Issued: ${item.poNo}`,
        message: `${item.poNo} (${item.reqNo}) issued to ${item.supplier}. Prepare for delivery logging.`,
        type: 'delivery',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    const reqNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `PO Issued: ${item.poNo}`,
        message: `Procurement issued ${item.poNo} for ${item.reqNo} (${item.supplier}).`,
        type: 'info',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    pushCloud((sdk) => {
      const ops = [sdk.savePurchaseOrder(item)];
      if (hitReq && canSyncReqStage) {
        ops.push(
          sdk.updateRequisitionStageStatus
            ? sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status })
            : sdk.saveRequisition(hitReq, 'update')
        );
      }
      if (whNotif) ops.push(sdk.createNotification(whNotif));
      if (reqNotif) ops.push(sdk.createNotification(reqNotif));
      return Promise.allSettled(ops);
    });
    return normalizePoRecord(item);
  }

  async function ensureCloudReady(timeoutMs = 15000) {
    const sdk = global.LeyecoFirebaseSDK || (await waitForCloudSdk(timeoutMs));
    if (!sdk) return null;
    try {
      await sdk.ready;
    } catch (_e) {
      return null;
    }
    if (!sdk.isSignedIn || !sdk.isSignedIn()) return null;
    return sdk;
  }

  async function generatePurchaseOrderAsync(poAwardId, customDetails = {}) {
    const sdk = await ensureCloudReady();
    if (!sdk) {
      throw new Error('Firebase session is required to issue a Purchase Order in Cloud Firestore.');
    }
    const built = buildPoIssuedState(poAwardId, customDetails);
    if (!built) {
      throw new Error('Purchase Order record was not found.');
    }
    const { pos, item, reqs, hitReq, canSyncReqStage } = built;

    const poSaved = await sdk.savePurchaseOrder(item);
    if (!poSaved) {
      throw new Error('Cloud Firestore rejected issuing this Purchase Order. Please verify your role and connection.');
    }
    if (hitReq && canSyncReqStage) {
      try {
        if (sdk.updateRequisitionStageStatus) {
          await sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status });
        } else {
          await sdk.saveRequisition(hitReq, 'update');
        }
      } catch (err) {
        console.warn('Requisition stage update after PO issue warning:', err);
      }
    }

    savePurchaseOrders(pos);
    if (hitReq) saveRequisitions(reqs);

    const whNotif = addNotification(
      {
        targetRole: 'Warehouse Head',
        title: `Purchase Order Issued: ${item.poNo}`,
        message: `${item.poNo} (${item.reqNo}) issued to ${item.supplier}. Prepare for delivery logging.`,
        type: 'delivery',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    const reqNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `PO Issued: ${item.poNo}`,
        message: `Procurement issued ${item.poNo} for ${item.reqNo} (${item.supplier}).`,
        type: 'info',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    await Promise.allSettled([
      whNotif ? sdk.createNotification(whNotif) : null,
      reqNotif ? sdk.createNotification(reqNotif) : null,
    ].filter(Boolean));
    notifyStoreListeners(STORAGE_KEYS.PURCHASE_ORDERS);
    return normalizePoRecord(item);
  }

  async function dispatchPurchaseOrderEmail(poId, options = {}) {
    const pos = getPurchaseOrders();
    const item = pos.find((p) => Number(p.id) === Number(poId)) || pos.find((p) => p.reqNo === String(options.reqNo || ''));
    const supplierEmail = String(options.supplierEmail || item?.supplierEmail || '').trim().toLowerCase();
    if (item && supplierEmail) {
      item.supplierEmail = supplierEmail;
      savePurchaseOrders(pos);
      try {
        const sdk = await ensureCloudReady();
        if (sdk?.updatePurchaseOrderSupplierEmail) {
          await sdk.updatePurchaseOrderSupplierEmail(item, supplierEmail);
        } else if (sdk?.savePurchaseOrder) {
          await sdk.savePurchaseOrder(item);
        }
      } catch (err) {
        console.warn('Could not persist supplierEmail to Cloud Firestore:', err);
      }
    }
    const amount = item
      ? (item.items || []).reduce((sum, it) => sum + Number(it.qty || it.orderedQty || 0) * Number(it.unitPrice || 0), 0)
      : Number(options.amount || 0);
    const res = await global.LeyecoData.fetch('api/procurement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'dispatch_po_email',
        poId: item ? item.id : Number(poId),
        poNo: options.poNo || (item ? item.poNo : ''),
        reqNo: options.reqNo || (item ? item.reqNo : ''),
        supplier: options.supplier || (item ? item.supplier : ''),
        supplierEmail,
        deliveryPlace: options.deliveryPlace || (item ? item.deliveryPlace : ''),
        amount,
      }),
    });
    const data = await res?.json?.().catch(() => null);
    if (!data) {
      return { success: false, error: 'Unable to reach PO email service.' };
    }
    return data;
  }

  function defaultArchiveRecords() {
    return [];
  }

  function normalizeArchiveRecord(rec) {
    if (!rec) return rec;
    const whProf = getProfile('Warehouse Head');
    if (!rec.warehouseByName) rec.warehouseByName = whProf?.fullName || '';
    if (!rec.warehouseBySignature) rec.warehouseBySignature = whProf?.specimenSignature || null;
    if (!Array.isArray(rec.receivedItems)) {
      rec.receivedItems = [];
    }
    return rec;
  }

  function getArchiveRecords() {
    return readJson(STORAGE_KEYS.ARCHIVE, defaultArchiveRecords).map(normalizeArchiveRecord);
  }

  function saveArchiveRecords(list) {
    writeJson(STORAGE_KEYS.ARCHIVE, list);
  }

  function buildCompletedDeliveryState({ poId, receivedItems, remarks, receivedBy }) {
    const pos = getPurchaseOrders();
    const item = pos.find((p) => Number(p.id) === Number(poId));
    if (!item) return null;

    const whProf = getProfile('Warehouse Head');
    const receiverName = receivedBy || whProf?.fullName || '';
    const receiverSig = whProf?.specimenSignature || null;

    const prevSyncedMap =
      item.inventorySyncedQtys && typeof item.inventorySyncedQtys === 'object'
        ? { ...item.inventorySyncedQtys }
        : {};
    const alreadyFullySynced = Boolean(item.inventorySynced);
    const itemsToSync = [];
    const baseItems = Array.isArray(receivedItems) && receivedItems.length
      ? receivedItems
      : Array.isArray(item.items)
        ? item.items
        : [];
    const nextSyncedMap = { ...prevSyncedMap };

    if (!alreadyFullySynced) {
      baseItems.forEach((it, idx) => {
        const desc = String(it?.description || it?.desc || '').trim();
        const unit = String(it?.unit || '').trim();
        const orderedQty = Math.max(0, Math.floor(Number(it?.receivedQty ?? it?.qty ?? it?.orderedQty ?? 0)));
        const prevSynced = Math.max(0, Math.floor(Number(prevSyncedMap[idx] || 0)));
        const delta = Math.max(0, orderedQty - prevSynced);
        if (desc && delta > 0) {
          itemsToSync.push({ description: desc, unit, qty: delta });
          nextSyncedMap[idx] = prevSynced + delta;
        }
      });
    }

    item.status = 'Completed';
    item.completedDate = formatDateOnly();
    item.receivingRemarks = (remarks || '').trim() || 'Verified complete against Purchase Order.';
    item.receivedItems = receivedItems || item.items;
    item.inventorySynced = true;
    item.inventorySyncedQtys = nextSyncedMap;

    const amount = (item.items || []).reduce(
      (sum, it) => sum + Number(it.qty || it.orderedQty || 0) * Number(it.unitPrice || 0),
      0
    );

    const archive = getArchiveRecords();
    const record = normalizeArchiveRecord({
      id: Date.now(),
      reqNo: item.reqNo,
      poNo: item.poNo || item.reqNo,
      department: item.department,
      requestor: item.requestor || 'Staff Requestor',
      purpose: item.purpose || '',
      supplier: item.supplier,
      supplierContact: item.supplierContact || '',
      terms: item.terms || 'Net 30',
      completedDate: formatDateOnly(),
      amount,
      remarks: item.receivingRemarks,
      warehouseByName: receiverName,
      warehouseBySignature: receiverSig,
      receivedItems: item.receivedItems,
      status: 'Completed',
    });
    archive.unshift(record);

    const reqs = getRequisitions();
    const hitReq = reqs.find((r) => r.rf_control_no === item.reqNo);
    let canSyncReqStage = false;
    if (hitReq) {
      const prevStatus = String(hitReq.status || '').trim();
      const isTerminal = ['Completed', 'Completed - Issued from Stock', 'Cancelled'].includes(prevStatus);
      canSyncReqStage = !isTerminal && !isSelfApprovalBlocked(hitReq);
      if (!isTerminal) {
        hitReq.status = 'Completed';
        hitReq.current_stage = 'Completed & Archived';
      }
      if (record.requestor === 'Staff Requestor' && hitReq.requestor) {
        record.requestor = hitReq.requestor;
      }
    }

    return { pos, item, archive, record, reqs, hitReq, canSyncReqStage, itemsToSync };
  }

  function completeDeliveryAndArchive({ poId, receivedItems, remarks, receivedBy }) {
    const built = buildCompletedDeliveryState({ poId, receivedItems, remarks, receivedBy });
    if (!built) return null;
    const { pos, item, archive, record, reqs, hitReq, canSyncReqStage, itemsToSync } = built;

    savePurchaseOrders(pos);
    saveArchiveRecords(archive);
    if (hitReq) saveRequisitions(reqs);

    const reqDoneNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `Delivery Completed: ${item.poNo}`,
        message: `${item.poNo} (${item.reqNo}) received cleanly at Warehouse and moved to Archive.`,
        type: 'delivery',
        ref: item.reqNo,
      },
      { skipRemote: true }
    );
    const purDoneNotif = addNotification(
      {
        targetRole: 'Purchaser',
        title: `PO Delivered & Closed: ${item.poNo}`,
        message: `${item.supplier} delivery for ${item.poNo} has been logged & archived by Warehouse.`,
        type: 'delivery',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    pushCloud((sdk) => {
      const ops = [
        sdk.updatePurchaseOrderStatus
          ? sdk.updatePurchaseOrderStatus(item, item.status, {
              receivingRemarks: item.receivingRemarks,
              inventorySynced: item.inventorySynced,
              inventorySyncedQtys: item.inventorySyncedQtys,
            })
          : sdk.savePurchaseOrder(item),
      ];
      if (itemsToSync.length && sdk.receivePoItemsToInventory) {
        ops.push(sdk.receivePoItemsToInventory(item, itemsToSync));
      }
      if (hitReq && canSyncReqStage) {
        ops.push(
          sdk.updateRequisitionStageStatus
            ? sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status })
            : sdk.saveRequisition(hitReq, 'update')
        );
      }
      if (reqDoneNotif) ops.push(sdk.createNotification(reqDoneNotif));
      if (purDoneNotif) ops.push(sdk.createNotification(purDoneNotif));
      return Promise.allSettled(ops);
    });
    return record;
  }

  async function completeDeliveryAndArchiveAsync({ poId, receivedItems, remarks, receivedBy }) {
    const sdk = await ensureCloudReady();
    if (!sdk) {
      throw new Error('Firebase session is required to complete delivery in Cloud Firestore.');
    }
    const built = buildCompletedDeliveryState({ poId, receivedItems, remarks, receivedBy });
    if (!built) {
      throw new Error('Purchase Order record was not found.');
    }
    const { pos, item, archive, record, reqs, hitReq, canSyncReqStage, itemsToSync } = built;

    let inventorySyncSummary = { updatedCount: 0, createdCount: 0, totalUnitsAdded: 0, details: [] };
    if (itemsToSync.length && sdk.receivePoItemsToInventory) {
      try {
        inventorySyncSummary = await sdk.receivePoItemsToInventory(item, itemsToSync);
      } catch (err) {
        console.warn('Auto inventory receive warning:', err);
        item.inventorySynced = false;
      }
    }

    const poSaved = sdk.updatePurchaseOrderStatus
      ? await sdk.updatePurchaseOrderStatus(item, item.status, {
          receivingRemarks: item.receivingRemarks,
          inventorySynced: item.inventorySynced,
          inventorySyncedQtys: item.inventorySyncedQtys,
        })
      : await sdk.savePurchaseOrder(item);
    if (!poSaved) {
      throw new Error('Cloud Firestore rejected completing this Purchase Order delivery.');
    }
    if (hitReq && canSyncReqStage) {
      try {
        if (sdk.updateRequisitionStageStatus) {
          await sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status });
        } else {
          await sdk.saveRequisition(hitReq, 'update');
        }
      } catch (err) {
        console.warn('Requisition completion update warning:', err);
      }
    }

    savePurchaseOrders(pos);
    saveArchiveRecords(archive);
    if (hitReq) saveRequisitions(reqs);

    const addedUnits = Number(inventorySyncSummary?.totalUnitsAdded || 0);
    const invSuffix = addedUnits > 0 ? ` (+${addedUnits} unit(s) auto-added to Inventory)` : '';
    const reqDoneNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `Delivery Completed: ${item.poNo}`,
        message: `${item.poNo} (${item.reqNo}) received cleanly at Warehouse and moved to Archive${invSuffix}.`,
        type: 'delivery',
        ref: item.reqNo,
      },
      { skipRemote: true }
    );
    const purDoneNotif = addNotification(
      {
        targetRole: 'Purchaser',
        title: `PO Delivered & Closed: ${item.poNo}`,
        message: `${item.supplier} delivery for ${item.poNo} has been logged & archived by Warehouse.`,
        type: 'delivery',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    await Promise.allSettled([
      reqDoneNotif ? sdk.createNotification(reqDoneNotif) : null,
      purDoneNotif ? sdk.createNotification(purDoneNotif) : null,
    ].filter(Boolean));
    notifyStoreListeners(STORAGE_KEYS.PURCHASE_ORDERS);
    return { ...record, inventorySyncSummary };
  }

  function buildPartialDeliveryState({ poId, receivedItems, remarks, receivedBy }) {
    const pos = getPurchaseOrders();
    const item = pos.find((p) => Number(p.id) === Number(poId));
    if (!item) return null;

    const whProf = getProfile('Warehouse Head');
    const receiverName = receivedBy || whProf?.fullName || '';
    const cleanRemarks = (remarks || '').trim() || 'Partial delivery logged; remaining items on backorder.';
    const nowText = formatNow();

    const prevSyncedMap =
      item.inventorySyncedQtys && typeof item.inventorySyncedQtys === 'object'
        ? { ...item.inventorySyncedQtys }
        : {};
    const nextSyncedMap = { ...prevSyncedMap };
    const itemsToSync = [];

    if (Array.isArray(receivedItems) && receivedItems.length) {
      receivedItems.forEach((ri, idx) => {
        const desc = String(ri?.description || ri?.desc || '').trim();
        const unit = String(ri?.unit || '').trim();
        const arrivedNow = Math.max(0, Math.floor(Number(ri?.arrivedNow ?? 0)));
        if (desc && arrivedNow > 0) {
          itemsToSync.push({ description: desc, unit, qty: arrivedNow });
          nextSyncedMap[idx] = Math.max(0, Math.floor(Number(prevSyncedMap[idx] || 0))) + arrivedNow;
        }
      });
    }

    item.status = 'Partially Delivered';
    item.receivedItems = receivedItems || item.items;
    item.inventorySyncedQtys = nextSyncedMap;
    item.receivingRemarks = item.receivingRemarks
      ? `${item.receivingRemarks} | [${nowText} • ${receiverName}] ${cleanRemarks}`
      : `[${nowText} • ${receiverName}] ${cleanRemarks}`;

    const reqs = getRequisitions();
    const hitReq = reqs.find((r) => r.rf_control_no === item.reqNo);
    const prevStatus = String(hitReq?.status || '').trim();
    const isTerminal = ['Completed', 'Completed - Issued from Stock', 'Cancelled'].includes(prevStatus);
    const canSyncReqStage = Boolean(hitReq && !isTerminal && !isSelfApprovalBlocked(hitReq));
    if (hitReq && !isTerminal) {
      hitReq.current_stage = 'Warehouse Partial Delivery (Backorder)';
      if (!hitReq.status || hitReq.status === 'Pending Approval') {
        hitReq.status = 'For BAC Canvassing';
      }
    }

    const backorderCount = (item.receivedItems || []).filter(
      (ri, idx) => Number(nextSyncedMap[idx] ?? ri.receivedQty ?? 0) < Number(ri.orderedQty ?? ri.qty ?? 0)
    ).length;

    return { pos, item, reqs, hitReq, receiverName, cleanRemarks, backorderCount, canSyncReqStage, itemsToSync };
  }

  function logPartialDelivery({ poId, receivedItems, remarks, receivedBy }) {
    const built = buildPartialDeliveryState({ poId, receivedItems, remarks, receivedBy });
    if (!built) return null;
    const { pos, item, reqs, hitReq, receiverName, backorderCount, canSyncReqStage, itemsToSync } = built;

    savePurchaseOrders(pos);
    if (hitReq && canSyncReqStage) saveRequisitions(reqs);

    const purPartialNotif = addNotification(
      {
        targetRole: 'Purchaser',
        title: `Partial Delivery Logged: ${item.poNo}`,
        message: `${item.poNo} (${item.supplier}): partial receipt recorded by ${receiverName} (${backorderCount} item(s) still on backorder).`,
        type: 'warning',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    const reqPartialNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `Partial Delivery: ${item.poNo}`,
        message: `Warehouse logged a partial delivery for ${item.poNo} (${item.reqNo}). Remaining balance stays open for supplier backorder.`,
        type: 'delivery',
        ref: item.reqNo,
      },
      { skipRemote: true }
    );

    pushCloud((sdk) => {
      const ops = [
        sdk.updatePurchaseOrderStatus
          ? sdk.updatePurchaseOrderStatus(item, item.status, {
              receivingRemarks: item.receivingRemarks,
              inventorySyncedQtys: item.inventorySyncedQtys,
            })
          : sdk.savePurchaseOrder(item),
      ];
      if (itemsToSync.length && sdk.receivePoItemsToInventory) {
        ops.push(sdk.receivePoItemsToInventory(item, itemsToSync));
      }
      if (hitReq && canSyncReqStage) {
        ops.push(
          sdk.updateRequisitionStageStatus
            ? sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status })
            : sdk.saveRequisition(hitReq, 'update')
        );
      }
      if (purPartialNotif) ops.push(sdk.createNotification(purPartialNotif));
      if (reqPartialNotif) ops.push(sdk.createNotification(reqPartialNotif));
      return Promise.allSettled(ops);
    });

    return normalizePoRecord(item);
  }

  async function logPartialDeliveryAsync({ poId, receivedItems, remarks, receivedBy }) {
    const sdk = await ensureCloudReady();
    if (!sdk) {
      throw new Error('Firebase session is required to log partial delivery in Cloud Firestore.');
    }
    const built = buildPartialDeliveryState({ poId, receivedItems, remarks, receivedBy });
    if (!built) {
      throw new Error('Purchase Order record was not found.');
    }
    const { pos, item, reqs, hitReq, receiverName, backorderCount, canSyncReqStage, itemsToSync } = built;

    let inventorySyncSummary = { updatedCount: 0, createdCount: 0, totalUnitsAdded: 0, details: [] };
    if (itemsToSync.length && sdk.receivePoItemsToInventory) {
      try {
        inventorySyncSummary = await sdk.receivePoItemsToInventory(item, itemsToSync);
      } catch (err) {
        console.warn('Partial delivery inventory sync warning:', err);
      }
    }

    const poSaved = sdk.updatePurchaseOrderStatus
      ? await sdk.updatePurchaseOrderStatus(item, item.status, {
          receivingRemarks: item.receivingRemarks,
          inventorySyncedQtys: item.inventorySyncedQtys,
        })
      : await sdk.savePurchaseOrder(item);
    if (!poSaved) {
      throw new Error('Cloud Firestore rejected updating this Purchase Order delivery.');
    }
    if (hitReq && canSyncReqStage) {
      try {
        if (sdk.updateRequisitionStageStatus) {
          await sdk.updateRequisitionStageStatus(hitReq, { currentStage: hitReq.current_stage, status: hitReq.status });
        } else {
          await sdk.saveRequisition(hitReq, 'update');
        }
      } catch (err) {
        console.warn('Requisition partial delivery stage update warning:', err);
      }
    }

    savePurchaseOrders(pos);
    if (hitReq && hitReq.status !== 'Completed') saveRequisitions(reqs);

    const purPartialNotif = addNotification(
      {
        targetRole: 'Purchaser',
        title: `Partial Delivery Logged: ${item.poNo}`,
        message: `${item.poNo} (${item.supplier}): partial receipt recorded by ${receiverName} (${backorderCount} item(s) still on backorder).`,
        type: 'warning',
        ref: item.poNo,
      },
      { skipRemote: true }
    );
    const reqPartialNotif = addNotification(
      {
        targetRole: hitReq?.ownerUid ? 'User' : 'Requestor',
        targetUid: hitReq?.ownerUid || '',
        targetEmail: hitReq?.requestor_email || '',
        title: `Partial Delivery: ${item.poNo}`,
        message: `Warehouse logged a partial delivery for ${item.poNo} (${item.reqNo}). Remaining balance stays open for supplier backorder.`,
        type: 'delivery',
        ref: item.reqNo,
      },
      { skipRemote: true }
    );

    await Promise.allSettled([
      purPartialNotif ? sdk.createNotification(purPartialNotif) : null,
      reqPartialNotif ? sdk.createNotification(reqPartialNotif) : null,
    ].filter(Boolean));
    notifyStoreListeners(STORAGE_KEYS.PURCHASE_ORDERS);
    return { ...normalizePoRecord(item), inventorySyncSummary };
  }

  /* --------------------------------------------------------------------------
   * Cross-Tab & Server Sync Subscription (`window` `storage` + MySQL sync)
   * ----------------------------------------------------------------------- */
  function subscribeToStorage(callback) {
    inTabSubscribers.add(callback);
    const watched = new Set(Object.values(STORAGE_KEYS));
    const handler = (event) => {
      if (!event.key || watched.has(event.key)) {
        callback(event.key);
      }
    };
    window.addEventListener('storage', handler);
    return () => {
      inTabSubscribers.delete(callback);
      window.removeEventListener('storage', handler);
    };
  }

  // Initial background pull from Firestore/server state + live SSE + focus refresh
  let liveWorkflowSse = null;
  let liveSseConnected = false;
  let liveSseRetryTimer = null;
  let liveSseSyncDebounce = null;

  function scheduleSseSyncFromServer(reason = '') {
    if (typeof document !== 'undefined' && document.hidden) return;
    const reasonStr = String(reason || '').toLowerCase();
    // When live PostgreSQL/Firestore snapshot listeners are already active, skip redundant full /api/db/workflow/sync pulls
    // unless a legacy server-side batch/delete endpoint fired outside /api/pg.
    if (
      global.LeyecoFirebaseSDK?.isLiveSyncActive?.() &&
      !reasonStr.includes('deleted')
    ) {
      return;
    }
    clearTimeout(liveSseSyncDebounce);
    liveSseSyncDebounce = setTimeout(() => {
      syncFromServer();
    }, 260);
  }

  function connectLiveWorkflowEvents() {
    if (typeof window.EventSource !== 'function') return;
    const pathLower = String(window.location?.pathname || '').toLowerCase();
    if (pathLower.includes('/auth/')) return;
    const sess = resolveSessionUserObj();
    if (!sess || !sess.email) return;
    if (liveWorkflowSse && liveWorkflowSse.readyState !== window.EventSource.CLOSED) return;

    clearTimeout(liveSseRetryTimer);
    let sseUrl = '/api/db/events';
    try {
      if (global.LeyecoData?.rootUrl) {
        sseUrl = new URL('api/db/events', global.LeyecoData.rootUrl).href;
      }
    } catch (_e) {
      sseUrl = '/api/db/events';
    }

    try {
      const es = new window.EventSource(sseUrl, { withCredentials: true });
      liveWorkflowSse = es;
      es.addEventListener('connected', () => {
        liveSseConnected = true;
        try {
          window.dispatchEvent(new CustomEvent('leyeco:sse-connected', { detail: { connected: true } }));
        } catch (_e) {
          // ignore
        }
      });
      es.addEventListener('workflow_changed', (ev) => {
        let detail = {};
        try {
          detail = JSON.parse(ev.data || '{}');
        } catch (_e) {
          detail = {};
        }
        scheduleSseSyncFromServer(detail?.reason || '');
        try {
          window.dispatchEvent(new CustomEvent('leyeco:sse-workflow-changed', { detail }));
        } catch (_e) {
          // ignore
        }
      });
      es.addEventListener('users_changed', (ev) => {
        let detail = {};
        try {
          detail = JSON.parse(ev.data || '{}');
        } catch (_e) {
          detail = {};
        }
        try {
          window.dispatchEvent(new CustomEvent('leyeco:sse-users-changed', { detail }));
        } catch (_e) {
          // ignore
        }
        scheduleSseSyncFromServer(detail?.reason || 'users_changed');
      });
      es.onerror = () => {
        liveSseConnected = false;
        if (es.readyState === window.EventSource.CLOSED) {
          liveWorkflowSse = null;
          clearTimeout(liveSseRetryTimer);
          liveSseRetryTimer = setTimeout(connectLiveWorkflowEvents, 4000);
        }
      };
    } catch (_err) {
      liveSseConnected = false;
    }
  }

  connectLiveWorkflowEvents();

  waitForCloudSdk()
    .then((sdk) => {
      if (!sdk?.ready) {
        syncFromServer();
        return;
      }
      return Promise.resolve(sdk.ready).then(() => {
        if (sdk.isSignedIn?.()) {
          startCloudLiveSyncIfSignedIn();
          if (!sdk.isLiveSyncActive?.()) {
            syncFromServer();
          }
        }
        connectLiveWorkflowEvents();
      });
    })
    .catch(() => {
      syncFromServer();
    });

  window.addEventListener('leyeco:firebase-auth-changed', (ev) => {
    if (ev?.detail?.user) {
      startCloudLiveSyncIfSignedIn();
      if (!global.LeyecoFirebaseSDK?.isLiveSyncActive?.()) {
        syncFromServer();
      }
      connectLiveWorkflowEvents();
    } else {
      activeCloudSyncUid = '';
    }
  });
  window.addEventListener('leyeco:user-updated', () => {
    if (global.LeyecoFirebaseSDK?.isSignedIn?.()) {
      startCloudLiveSyncIfSignedIn();
      connectLiveWorkflowEvents();
    }
  });
  window.addEventListener('focus', () => {
    const now = Date.now();
    if (now - lastFocusSyncAt > 15000) {
      lastFocusSyncAt = now;
      if (!global.LeyecoFirebaseSDK?.isLiveSyncActive?.()) {
        syncFromServer();
      }
      connectLiveWorkflowEvents();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (!global.LeyecoFirebaseSDK?.isLiveSyncActive?.()) {
        syncFromServer();
      }
      connectLiveWorkflowEvents();
    }
  });
  setInterval(() => {
    if (
      !document.hidden &&
      !liveSseConnected &&
      !global.LeyecoFirebaseSDK?.isLiveSyncActive?.() &&
      !global.LeyecoFirebaseSDK?.isQuotaExhaustedRecently?.()
    ) {
      syncFromServer();
    }
  }, 60000);

  /* --------------------------------------------------------------------------
   * HTML5 <canvas> Signature Pad (Mouse, Touch & Stylus — Transparent PNG Export)
   * ----------------------------------------------------------------------- */
  function createSignaturePad(canvas, onChange) {
    if (!canvas) return null;
    if (typeof canvas.setAttribute === 'function') {
      if (!canvas.hasAttribute('role')) canvas.setAttribute('role', 'img');
      if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', 'Signature drawing pad');
    }
    const ctx = canvas.getContext('2d');
    let isDrawing = false;
    let hasStrokes = false;
    let lastPoint = null;

    function prepareSurface() {
      const rect = canvas.getBoundingClientRect();
      const width = rect.width || canvas.width || 460;
      const height = rect.height || canvas.height || 165;
      const dpr = Math.max(window.devicePixelRatio || 1, 1);

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }

    function getPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    }

    function handlePointerDown(e) {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      canvas.setPointerCapture?.(e.pointerId);
      isDrawing = true;
      lastPoint = getPoint(e);

      ctx.beginPath();
      ctx.arc(lastPoint.x, lastPoint.y, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      hasStrokes = true;
      onChange?.(true);
    }

    function handlePointerMove(e) {
      if (!isDrawing) return;
      e.preventDefault();
      const current = getPoint(e);
      ctx.beginPath();
      ctx.moveTo(lastPoint.x, lastPoint.y);
      ctx.lineTo(current.x, current.y);
      ctx.stroke();
      lastPoint = current;
      hasStrokes = true;
    }

    function handlePointerUp(e) {
      if (!isDrawing) return;
      e.preventDefault();
      isDrawing = false;
      lastPoint = null;
    }

    if (canvas.style) {
      canvas.style.touchAction = 'none';
      canvas.style.webkitUserSelect = 'none';
      canvas.style.userSelect = 'none';
      canvas.style.webkitTouchCallout = 'none';
    }

    function preventTouchScroll(e) {
      if (e.cancelable) e.preventDefault();
    }

    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerUp);
    canvas.addEventListener('pointerleave', handlePointerUp);
    canvas.addEventListener('touchstart', preventTouchScroll, { passive: false });
    canvas.addEventListener('touchmove', preventTouchScroll, { passive: false });
    canvas.addEventListener('gesturestart', preventTouchScroll, { passive: false });

    prepareSurface();

    return {
      clear() {
        hasStrokes = false;
        prepareSurface();
        onChange?.(false);
      },
      resize() {
        if (!hasStrokes) {
          prepareSurface();
        }
      },
      isEmpty() {
        return !hasStrokes;
      },
      toDataURL() {
        return canvas.toDataURL('image/png');
      },
    };
  }

  /**
   * Shared auto-append & dynamic `required` handler for Requisition Item tables.
   */
  function attachAutoAddItemRows(tbodyEl, createRowFn, onRecalc) {
    if (!tbodyEl || typeof createRowFn !== 'function') return null;

    function syncRowRequiredAttrs() {
      const rows = Array.from(tbodyEl.querySelectorAll('.item-row'));
      rows.forEach((row, idx) => {
        const descEl = row.querySelector('.item-desc');
        const unitEl = row.querySelector('.item-unit');
        const qtyEl = row.querySelector('.item-qty');
        const costEl = row.querySelector('.item-cost');
        const hasAny = Boolean((descEl?.value || '').trim() || (unitEl?.value || '').trim());
        const isReq = idx === 0 || hasAny;
        [descEl, unitEl, qtyEl, costEl].forEach((el) => {
          if (!el) return;
          if (isReq) el.setAttribute('required', '');
          else el.removeAttribute('required');
        });
      });
    }

    function maybeAppendRow(triggerTarget) {
      const rows = Array.from(tbodyEl.querySelectorAll('.item-row'));
      if (!rows.length) return;
      const lastRow = rows[rows.length - 1];
      if (triggerTarget && !lastRow.contains(triggerTarget)) {
        syncRowRequiredAttrs();
        return;
      }
      const descVal = (lastRow.querySelector('.item-desc')?.value || '').trim();
      const unitVal = (lastRow.querySelector('.item-unit')?.value || '').trim();
      if (descVal && unitVal) {
        const nextRow = createRowFn();
        tbodyEl.appendChild(nextRow);
        syncRowRequiredAttrs();
        onRecalc?.();
      } else {
        syncRowRequiredAttrs();
      }
    }

    tbodyEl.addEventListener('input', (e) => {
      syncRowRequiredAttrs();
      const lastRow = tbodyEl.querySelector('.item-row:last-child');
      if (!lastRow || !lastRow.contains(e.target)) return;
      if (e.target.classList.contains('item-cost') || e.target.classList.contains('item-remarks')) {
        const costVal = Number(lastRow.querySelector('.item-cost')?.value || 0);
        if (e.target.classList.contains('item-remarks') || costVal > 0) {
          maybeAppendRow(e.target);
        }
      }
    });

    tbodyEl.addEventListener('change', (e) => {
      maybeAppendRow(e.target);
    });

    syncRowRequiredAttrs();
    return { syncRowRequiredAttrs, maybeAppendRow };
  }

  /* --------------------------------------------------------------------------
   * Date Helper (Today check for Smart Pending Action Cards)
   * ----------------------------------------------------------------------- */
  function isTimestampToday(ts) {
    if (!ts) return false;
    const now = new Date();
    const todayDateOnly = formatDateOnly(now).toLowerCase();
    const raw = String(ts).trim();
    if (!raw) return false;
    if (raw.toLowerCase().includes(todayDateOnly)) return true;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return (
        parsed.getFullYear() === now.getFullYear() &&
        parsed.getMonth() === now.getMonth() &&
        parsed.getDate() === now.getDate()
      );
    }
    const isoToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    return raw.startsWith(isoToday);
  }

  /* --------------------------------------------------------------------------
   * Save as Draft (Create Requisition / FM-PUR-05 — Firestore + Local Fallback)
   * ----------------------------------------------------------------------- */
  function resolveCurrentDraftOwner() {
    const authUid = String(global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || '').trim();
    const sess = resolveSessionUserObj() || {};
    const ownerUid = authUid || String(sess.uid || '').trim();
    const ownerEmail = String(sess.email || '').trim().toLowerCase();
    return { ownerUid, ownerEmail };
  }

  function getRequisitionDrafts() {
    const raw = readJson(STORAGE_KEYS.DRAFTS, () => []);
    if (!Array.isArray(raw)) return [];
    const { ownerUid, ownerEmail } = resolveCurrentDraftOwner();
    return raw
      .filter((d) => {
        if (!d || typeof d !== 'object') return false;
        const dUid = String(d.ownerUid || '').trim();
        const dEmail = String(d.ownerEmail || '').trim().toLowerCase();
        if (ownerUid && dUid) return dUid === ownerUid;
        if (ownerEmail && dEmail) return dEmail === ownerEmail;
        return !dUid && !dEmail;
      })
      .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
  }

  function saveRequisitionDraft(draftInput = {}) {
    const { ownerUid, ownerEmail } = resolveCurrentDraftOwner();
    const safeId = String(
      draftInput.draftId ||
        draftInput.id ||
        `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);

    const cleanItems = (Array.isArray(draftInput.items) ? draftInput.items : [])
      .slice(0, 50)
      .map((it) => ({
        qty: Number.isFinite(Number(it?.qty)) && Number(it.qty) > 0 ? Number(it.qty) : 1,
        unit: String(it?.unit || '').trim().slice(0, 40),
        description: String(it?.description || it?.desc || '').trim().slice(0, 400),
        est_unit_cost: Number.isFinite(Number(it?.est_unit_cost ?? it?.cost))
          ? Math.max(0, Number(it.est_unit_cost ?? it.cost))
          : 0,
        remarks: String(it?.remarks || '').trim().slice(0, 300),
      }))
      .filter((it) => it.description || it.unit || it.est_unit_cost > 0 || it.remarks);

    const canSyncCloud = Boolean(
      global.LeyecoFirebaseSDK?.saveRequisitionDraft &&
        global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
    );

    const record = {
      id: safeId,
      draftId: safeId,
      ownerUid: ownerUid || '',
      ownerEmail: ownerEmail || '',
      requestorName: String(draftInput.requestorName || '').trim().slice(0, 120),
      requestorRole: String(draftInput.requestorRole || '').trim().slice(0, 80),
      department: String(draftInput.department || '').trim().slice(0, 120),
      purpose: String(draftInput.purpose || '').trim().slice(0, 1000),
      items: cleanItems,
      savedAtLabel: formatNow(),
      updatedAtMs: Date.now(),
      offlineOnly: !canSyncCloud,
    };

    const all = readJson(STORAGE_KEYS.DRAFTS, () => []);
    const list = Array.isArray(all) ? all.filter((d) => d && String(d.draftId || d.id) !== safeId) : [];
    list.unshift(record);
    writeJson(STORAGE_KEYS.DRAFTS, list.slice(0, 40));
    notifyStoreListeners(STORAGE_KEYS.DRAFTS);

    if (canSyncCloud) {
      pushCloud((sdk) =>
        sdk.saveRequisitionDraft?.(record).then((ok) => {
          if (!ok) {
            const cur = readJson(STORAGE_KEYS.DRAFTS, () => []);
            if (Array.isArray(cur)) {
              const target = cur.find((d) => d && String(d.draftId || d.id) === safeId);
              if (target) {
                target.offlineOnly = true;
                writeJson(STORAGE_KEYS.DRAFTS, cur);
              }
            }
          }
          return ok;
        })
      );
    }

    return { draft: record, syncedToCloud: canSyncCloud };
  }

  async function deleteRequisitionPermanentlyAsync(req) {
    if (!req) return false;
    const sdk = global.LeyecoFirebaseSDK;
    if (sdk?.ready) await sdk.ready;
    if (sdk && typeof sdk.deleteRequisitionByAdmin === 'function' && sdk.isSignedIn?.()) {
      await sdk.deleteRequisitionByAdmin(req);
    }
    const list = getRequisitions();
    const targetId = Number(req.id);
    const targetRf = String(req.rf_control_no || '').trim();
    const filtered = list.filter(
      (r) => !(Number(r.id) === targetId || (targetRf && String(r.rf_control_no || '').trim() === targetRf))
    );
    saveRequisitions(filtered);
    try {
      const notifs = readJson(STORAGE_KEYS.NOTIFICATIONS, defaultNotifications);
      const keepNotifs = notifs.filter((n) => !targetRf || String(n.ref || '').trim() !== targetRf);
      writeJson(STORAGE_KEYS.NOTIFICATIONS, keepNotifs);
    } catch (_e) {
      // ignore
    }
    try {
      global.dispatchEvent(new CustomEvent('leyeco:requisitions-updated'));
    } catch (_e) {
      // ignore
    }
    return true;
  }

  function deleteRequisitionDraft(draftId) {
    const safeId = String(draftId || '').trim();
    if (!safeId) return false;
    const all = readJson(STORAGE_KEYS.DRAFTS, () => []);
    const next = Array.isArray(all) ? all.filter((d) => d && String(d.draftId || d.id) !== safeId) : [];
    writeJson(STORAGE_KEYS.DRAFTS, next);
    notifyStoreListeners(STORAGE_KEYS.DRAFTS);
    pushCloud((sdk) => sdk.deleteRequisitionDraft?.(safeId));
    return true;
  }

  function escapeDraftHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mountRequisitionDraftControls({ formEl, getDraftData, applyDraftData, onStatus } = {}) {
    if (!formEl) {
      return {
        refresh: () => {},
        getActiveDraftId: () => '',
        clearActiveDraft: () => {},
        clearActiveDraftOnSubmit: () => {},
      };
    }

    let activeDraftId = '';

    // 1. Mount Drafts Panel at the top of the form
    let panelEl = formEl.querySelector('.req-drafts-panel');
    if (!panelEl) {
      panelEl = document.createElement('div');
      panelEl.className = 'req-drafts-panel no-print';
      panelEl.style.display = 'none';
      formEl.insertBefore(panelEl, formEl.firstChild);
    }

    // 2. Mount "Save Draft" button inside .form-actions
    const actionsRow = formEl.querySelector('.form-actions');
    let saveDraftBtn = formEl.querySelector('.btn-save-draft');
    if (actionsRow && !saveDraftBtn) {
      saveDraftBtn = document.createElement('button');
      saveDraftBtn.type = 'button';
      saveDraftBtn.className = 'btn-save-draft';
      saveDraftBtn.setAttribute('aria-label', 'Save Draft');
      saveDraftBtn.setAttribute('title', 'Save Draft');
      saveDraftBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>';
      const submitBtn = actionsRow.querySelector('button[type="submit"]');
      if (submitBtn) {
        actionsRow.insertBefore(saveDraftBtn, submitBtn);
      } else {
        actionsRow.appendChild(saveDraftBtn);
      }
    }

    function renderDraftsPanel() {
      const drafts = getRequisitionDrafts();
      if (!drafts.length) {
        panelEl.style.display = 'none';
        panelEl.innerHTML = '';
        return;
      }
      panelEl.style.display = 'block';
      const cardsHtml = drafts
        .slice(0, 6)
        .map((d) => {
          const itemCount = Array.isArray(d.items) ? d.items.length : 0;
          const total = (Array.isArray(d.items) ? d.items : []).reduce(
            (sum, it) => sum + Number(it?.qty || 0) * Number(it?.est_unit_cost || 0),
            0
          );
          const isActive = activeDraftId && activeDraftId === String(d.draftId || d.id);
          const title = d.purpose
            ? d.purpose.slice(0, 68) + (d.purpose.length > 68 ? '…' : '')
            : 'Untitled Requisition Draft';
          const deptLabel = d.department || 'No Department';
          const totalFmt = `₱${total.toLocaleString('en-PH', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
          const syncNote = d.offlineOnly ? ' · Saved locally (offline)' : '';
          return `
            <div class="req-draft-card${isActive ? ' is-active' : ''}" data-draft-id="${escapeDraftHtml(d.draftId || d.id)}">
              <div>
                <div class="req-draft-title" title="${escapeDraftHtml(d.purpose || 'Untitled Requisition Draft')}">${escapeDraftHtml(title)}</div>
                <div class="req-draft-meta">${escapeDraftHtml(deptLabel)} · ${itemCount} item${itemCount === 1 ? '' : 's'} · ${totalFmt}</div>
                <div class="req-draft-meta">Saved ${escapeDraftHtml(d.savedAtLabel || 'recently')}${syncNote}</div>
              </div>
              <div class="req-draft-actions">
                <button type="button" class="req-draft-resume-btn" data-resume-draft="${escapeDraftHtml(d.draftId || d.id)}">${isActive ? 'Loaded' : 'Resume Draft'}</button>
                <button type="button" class="req-draft-delete-btn" data-delete-draft="${escapeDraftHtml(d.draftId || d.id)}">Delete</button>
              </div>
            </div>
          `;
        })
        .join('');

      panelEl.innerHTML = `
        <div class="req-drafts-head">
          <strong>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
            Saved Requisition Drafts (${drafts.length})
          </strong>
          <span style="font-size:0.74rem; color:var(--text-muted);">Resume anytime before signing & submitting</span>
        </div>
        <div class="req-drafts-list">${cardsHtml}</div>
      `;

      panelEl.querySelectorAll('[data-resume-draft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-resume-draft') || '';
          const match = getRequisitionDrafts().find((x) => String(x.draftId || x.id) === id);
          if (!match) return;
          activeDraftId = id;
          if (typeof applyDraftData === 'function') {
            applyDraftData(match);
          }
          renderDraftsPanel();
          if (typeof onStatus === 'function') {
            onStatus('Draft loaded into form. Review items and affix your signature when ready to submit.', 'info');
          }
        });
      });

      panelEl.querySelectorAll('[data-delete-draft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-delete-draft') || '';
          if (!id) return;
          if (activeDraftId === id) activeDraftId = '';
          deleteRequisitionDraft(id);
          renderDraftsPanel();
          if (typeof onStatus === 'function') {
            onStatus('Saved draft deleted.', 'info');
          }
        });
      });
    }

    if (saveDraftBtn) {
      saveDraftBtn.addEventListener('click', () => {
        if (typeof getDraftData !== 'function') return;
        const payload = getDraftData() || {};
        const hasAnyContent = Boolean(
          String(payload.purpose || '').trim() ||
            (Array.isArray(payload.items) &&
              payload.items.some(
                (it) =>
                  String(it?.description || '').trim() ||
                  String(it?.unit || '').trim() ||
                  Number(it?.est_unit_cost || 0) > 0
              ))
        );
        if (!hasAnyContent) {
          if (typeof onStatus === 'function') {
            onStatus('Enter a purpose or at least one item before saving a draft.', 'error');
          }
          return;
        }
        const { draft, syncedToCloud } = saveRequisitionDraft(
          Object.assign({}, payload, activeDraftId ? { draftId: activeDraftId } : {})
        );
        activeDraftId = draft.draftId;
        renderDraftsPanel();
        if (typeof onStatus === 'function') {
          onStatus(
            syncedToCloud
              ? 'Draft saved to cloud! You can pause and resume this requisition anytime.'
              : 'Draft saved locally (offline fallback). You can resume it anytime on this device.',
            'success'
          );
        }
      });
    }

    renderDraftsPanel();

    return {
      refresh: renderDraftsPanel,
      getActiveDraftId: () => activeDraftId,
      clearActiveDraft: () => {
        activeDraftId = '';
        renderDraftsPanel();
      },
      clearActiveDraftOnSubmit: () => {
        if (activeDraftId) {
          deleteRequisitionDraft(activeDraftId);
          activeDraftId = '';
        }
        renderDraftsPanel();
      },
    };
  }

  /* --------------------------------------------------------------------------
   * Currency Formatting & Philippine Peso Amount in Words (Print Views)
   * ----------------------------------------------------------------------- */
  function formatPesoCurrency(amount) {
    const n = Number(amount || 0);
    const safe = Number.isFinite(n) ? n : 0;
    return `₱${safe.toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function numberBelowThousandToWords(num) {
    const ones = [
      '', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
      'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN',
      'SEVENTEEN', 'EIGHTEEN', 'NINETEEN',
    ];
    const tens = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
    const parts = [];
    const hundreds = Math.floor(num / 100);
    const rem = num % 100;
    if (hundreds > 0) parts.push(`${ones[hundreds]} HUNDRED`);
    if (rem >= 20) {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o > 0 ? `${tens[t]}-${ones[o]}` : tens[t]);
    } else if (rem > 0) {
      parts.push(ones[rem]);
    }
    return parts.join(' ');
  }

  function amountToPhilippinePesoWords(amount) {
    const raw = Number(amount || 0);
    if (!Number.isFinite(raw) || raw <= 0) return 'ZERO PESOS ONLY';
    const rounded = Math.round(Math.abs(raw) * 100);
    let pesos = Math.floor(rounded / 100);
    const centavos = rounded % 100;

    const scales = ['', 'THOUSAND', 'MILLION', 'BILLION', 'TRILLION'];
    let words = '';
    if (pesos === 0) {
      words = 'ZERO';
    } else {
      const chunks = [];
      let scaleIdx = 0;
      while (pesos > 0 && scaleIdx < scales.length) {
        const chunk = pesos % 1000;
        if (chunk > 0) {
          const chunkWords = numberBelowThousandToWords(chunk);
          chunks.unshift(scales[scaleIdx] ? `${chunkWords} ${scales[scaleIdx]}` : chunkWords);
        }
        pesos = Math.floor(pesos / 1000);
        scaleIdx += 1;
      }
      words = chunks.join(' ');
    }

    const pesoUnit = Math.floor(rounded / 100) === 1 ? 'PESO' : 'PESOS';
    if (centavos > 0) {
      const cenStr = String(centavos).padStart(2, '0');
      return `${words} ${pesoUnit} AND ${cenStr}/100 ONLY`;
    }
    return `${words} ${pesoUnit} ONLY`;
  }

  /* --------------------------------------------------------------------------
   * Print Margin Guard & Floating Paper-Size Preview Bar (Letter / A4 / Legal)
   * ----------------------------------------------------------------------- */
  const PRINT_PAPER_KEY = 'leyeco_print_paper_size_v1';

  function getPreferredPrintPaperSize() {
    try {
      const saved = String(localStorage.getItem(PRINT_PAPER_KEY) || '').toLowerCase();
      if (['letter', 'a4', 'legal'].includes(saved)) return saved;
    } catch (_e) {
      // ignore
    }
    return 'letter';
  }

  function applyPrintPaperSize(paperSize, orientation = 'portrait') {
    const size = ['letter', 'a4', 'legal'].includes(String(paperSize || '').toLowerCase())
      ? String(paperSize).toLowerCase()
      : 'letter';
    const orient = orientation === 'landscape' ? 'landscape' : 'portrait';
    try {
      localStorage.setItem(PRINT_PAPER_KEY, size);
    } catch (_e) {
      // ignore
    }
    if (typeof document === 'undefined') return size;

    document.documentElement.dataset.printPaperSize = size;
    document.documentElement.dataset.printOrientation = orient;

    let styleEl = document.getElementById('leyecoDynamicPageStyle');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'leyecoDynamicPageStyle';
      document.head.appendChild(styleEl);
    }

    const cssSize = size === 'a4' ? 'A4' : size === 'legal' ? 'legal' : 'letter';
    const marginSpec = orient === 'landscape' ? '0.2in 0.24in' : '0.24in 0.28in';
    const sheetMaxW =
      orient === 'landscape'
        ? size === 'legal'
          ? '13.4in'
          : size === 'a4'
            ? '11.1in'
            : '10.45in'
        : size === 'a4'
          ? '7.65in'
          : '7.85in';

    styleEl.textContent = `
      @page {
        size: ${cssSize} ${orient};
        margin: ${marginSpec};
      }
      @media print {
        .bac-form-sheet,
        .fm-pur-05-sheet,
        .po-form-sheet {
          max-width: ${sheetMaxW} !important;
        }
      }
    `;
    return size;
  }

  const vendorScriptPromises = new Map();
  function loadVendorScript(src) {
    if (vendorScriptPromises.has(src)) return vendorScriptPromises.get(src);
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === '1') return resolve();
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.addEventListener('load', () => {
        s.dataset.loaded = '1';
        resolve();
      }, { once: true });
      s.addEventListener('error', () => {
        vendorScriptPromises.delete(src);
        reject(new Error(`Failed to load ${src}`));
      }, { once: true });
      document.head.appendChild(s);
    });
    vendorScriptPromises.set(src, p);
    return p;
  }

  async function ensurePdfLibrariesLoaded() {
    if (!global.html2canvas) {
      await loadVendorScript('/js/vendor/html2canvas.min.js');
    }
    if (!global.jspdf?.jsPDF && !global.jsPDF) {
      await loadVendorScript('/js/vendor/jspdf.umd.min.js');
    }
    const JsPdfCtor = global.jspdf?.jsPDF || global.jsPDF;
    if (!global.html2canvas || !JsPdfCtor) {
      throw new Error('Print PDF generator could not initialize.');
    }
    return { html2canvas: global.html2canvas, JsPdfCtor };
  }

  function resolvePrintableTargetElement(targetSelector) {
    if (typeof document === 'undefined') return null;
    const isVisibleEl = (el) => {
      if (!el || el.classList?.contains('hidden')) return false;
      const modalAncestor = el.closest('.fm-modal-backdrop, .sig-modal-backdrop');
      if (modalAncestor && modalAncestor.classList.contains('hidden')) return false;
      const viewAncestor = el.closest('.view-section, .panel-card, .tab-section');
      if (viewAncestor && viewAncestor.classList.contains('hidden')) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 40 && rect.height > 40;
    };

    if (targetSelector) {
      if (typeof targetSelector === 'object' && targetSelector.nodeType === 1) {
        return targetSelector;
      }
      const direct = document.querySelector(String(targetSelector));
      if (direct && isVisibleEl(direct)) return direct;
    }

    const activeModal = Array.from(
      document.querySelectorAll('.fm-modal-backdrop:not(.hidden), .sig-modal-backdrop:not(.hidden)')
    ).pop();
    if (activeModal) {
      const modalSheet = activeModal.querySelector(
        '.fm-pur-05-sheet, .po-form-sheet, .bac-form-sheet, .aoc-print-sheet, .wh-print-paper, .fm-pur-sheet'
      );
      if (modalSheet) return modalSheet;
    }

    const prioritySelectors = [
      '#poFormPreviewContainer .po-form-sheet',
      '#bacFormPreviewContainer .bac-form-sheet',
      '#fmReviewContainer .fm-pur-05-sheet',
      '#submittedFormContainer .fm-pur-05-sheet',
      '#aocWorkspaceCard:not(.hidden)',
      '.po-form-sheet',
      '.bac-form-sheet',
      '.fm-pur-05-sheet',
      '.wh-print-paper',
      '#viewAuditReports:not(.hidden)',
      '#auditReportPrintArea',
    ];
    for (const sel of prioritySelectors) {
      const candidates = Array.from(document.querySelectorAll(sel));
      const hit = candidates.find(isVisibleEl);
      if (hit) return hit;
    }
    return null;
  }

  function sanitizePrintableClone(cloneRoot, orient) {
    cloneRoot
      .querySelectorAll(
        '.no-print, .tl4d-shell, .stamp4d-overlay, .aging4d-meta, .po-abstract-sync-bar, .po-field-src-tag, .aoc-actions-bar, .aoc-award-radio, .aoc-no-print, .fm-modal-toolbar, .smart-review-head, .fm-mobile-zoom-bar, .print-guard-bar'
      )
      .forEach((el) => el.remove());

    cloneRoot.querySelectorAll('.po-print-field-wrap').forEach((wrap) => {
      const inp = wrap.querySelector('input');
      const mirror = wrap.querySelector('.po-print-val');
      if (mirror) {
        if (inp) mirror.textContent = inp.value || '';
        mirror.style.display = 'inline-block';
        mirror.style.color = '#0f172a';
      }
      if (inp) inp.remove();
    });

    cloneRoot.querySelectorAll('input, textarea, select').forEach((ctrl) => {
      const tag = ctrl.tagName.toLowerCase();
      let displayVal = '';
      if (tag === 'select') {
        displayVal = ctrl.options?.[ctrl.selectedIndex]?.text || ctrl.value || '';
      } else if (ctrl.type === 'checkbox' || ctrl.type === 'radio') {
        displayVal = ctrl.checked ? '✓' : '';
      } else {
        displayVal = ctrl.value || '';
      }
      const span = document.createElement('span');
      span.textContent = displayVal || '\u00A0';
      const cs = ctrl.className || '';
      span.className = cs;
      span.style.display = 'inline-block';
      span.style.width = ctrl.classList.contains('po-inline-conforme') ? 'auto' : '100%';
      span.style.minHeight = '1.15em';
      span.style.background = 'transparent';
      span.style.border = 'none';
      span.style.color = '#0f172a';
      span.style.fontWeight = cs.includes('pono') || cs.includes('conforme') ? '700' : '600';
      span.style.whiteSpace = tag === 'textarea' ? 'pre-wrap' : 'normal';
      ctrl.replaceWith(span);
    });

    cloneRoot.style.position = 'static';
    cloneRoot.style.width = orient === 'landscape' ? '1060px' : '790px';
    cloneRoot.style.minWidth = orient === 'landscape' ? '1060px' : '790px';
    cloneRoot.style.maxWidth = orient === 'landscape' ? '1060px' : '790px';
    cloneRoot.style.margin = '0';
    cloneRoot.style.boxShadow = 'none';
    cloneRoot.style.transform = 'none';
    cloneRoot.style.background = '#ffffff';
    cloneRoot.style.color = '#0f172a';
  }

  let smartPrintBlobUrl = null;
  function showSmartPrintPdfModal({ blobUrl, fileName }) {
    if (typeof document === 'undefined' || !blobUrl) return;
    if (smartPrintBlobUrl && smartPrintBlobUrl !== blobUrl) {
      try {
        URL.revokeObjectURL(smartPrintBlobUrl);
      } catch (_e) {
        // ignore
      }
    }
    smartPrintBlobUrl = blobUrl;

    let modal = document.getElementById('leyecoSmartPrintModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'leyecoSmartPrintModal';
      modal.className = 'fm-modal-backdrop hidden no-print';
      modal.innerHTML = `
        <div class="fm-modal-dialog smart-print-dialog">
          <div class="fm-modal-toolbar smart-print-head">
            <div class="smart-print-title-wrap">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
              <strong class="smart-print-title">Print-Ready PDF</strong>
            </div>
            <div class="fm-modal-actions smart-print-actions">
              <a id="leyecoSmartPrintDownloadLink" class="primary-3d-btn smart-print-link-btn" download="document.pdf">Download PDF</a>
              <a id="leyecoSmartPrintTabLink" class="ghost-3d-btn smart-print-link-btn" target="_blank" rel="noopener noreferrer">Open Tab to Print</a>
              <button type="button" id="leyecoSmartPrintCloseBtn" class="btn-modal-close-corner" aria-label="Close" title="Close">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
          <p class="smart-print-note">Direct browser print is restricted inside this embedded preview frame. A print-ready PDF was automatically generated — open it in a new tab or print the downloaded file.</p>
          <iframe id="leyecoSmartPrintFrame" class="smart-print-frame" title="Print-Ready PDF Preview"></iframe>
        </div>`;
      document.body.appendChild(modal);
      const closeModal = () => modal.classList.add('hidden');
      modal.querySelector('#leyecoSmartPrintCloseBtn')?.addEventListener('click', closeModal);
      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });
    }

    const dl = modal.querySelector('#leyecoSmartPrintDownloadLink');
    const tab = modal.querySelector('#leyecoSmartPrintTabLink');
    const frame = modal.querySelector('#leyecoSmartPrintFrame');
    if (dl) {
      dl.href = blobUrl;
      dl.download = fileName;
    }
    if (tab) {
      tab.href = blobUrl;
    }
    if (frame) {
      frame.src = blobUrl;
    }
    modal.classList.remove('hidden');
  }

  async function generatePdfFallbackFromElement(sourceEl, opts = {}) {
    const safeName =
      String(opts.fileName || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'LEYECO-III-Form';
    const fileName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
    const paperSize = ['letter', 'a4', 'legal'].includes(String(opts.paperSize || '').toLowerCase())
      ? String(opts.paperSize).toLowerCase()
      : getPreferredPrintPaperSize();
    const orient =
      opts.orientation === 'landscape' || sourceEl?.classList?.contains('bac-form-sheet')
        ? 'landscape'
        : 'portrait';

    const { html2canvas, JsPdfCtor } = await ensurePdfLibrariesLoaded();

    const host = document.createElement('div');
    host.style.cssText =
      'position:fixed;left:-12000px;top:0;z-index:-1;background:#ffffff;color:#0f172a;padding:14px;pointer-events:none;';
    const clone = sourceEl.cloneNode(true);
    const srcCtrls = sourceEl.querySelectorAll('input, textarea, select');
    const cloneCtrls = clone.querySelectorAll('input, textarea, select');
    srcCtrls.forEach((srcCtrl, idx) => {
      const targetCtrl = cloneCtrls[idx];
      if (!targetCtrl) return;
      if (srcCtrl.tagName.toLowerCase() === 'select') {
        targetCtrl.selectedIndex = srcCtrl.selectedIndex;
      } else if (srcCtrl.type === 'checkbox' || srcCtrl.type === 'radio') {
        targetCtrl.checked = srcCtrl.checked;
      } else {
        targetCtrl.value = srcCtrl.value;
      }
    });
    sanitizePrintableClone(clone, orient);
    host.appendChild(clone);
    document.body.appendChild(host);

    try {
      const imgs = Array.from(clone.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {
                img.addEventListener('load', res, { once: true });
                img.addEventListener('error', res, { once: true });
                setTimeout(res, 1500);
              })
        )
      );

      const canvas = await html2canvas(clone, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
      });

      const pdf = new JsPdfCtor({
        orientation: orient,
        unit: 'mm',
        format: paperSize,
        compress: true,
      });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 7;
      const printableW = pageW - margin * 2;
      const printableH = pageH - margin * 2;

      const imgW = printableW;
      const imgH = (canvas.height * imgW) / canvas.width;

      if (imgH <= printableH) {
        const dataUrl = canvas.toDataURL('image/png');
        pdf.addImage(dataUrl, 'PNG', margin, margin, imgW, imgH, undefined, 'FAST');
      } else {
        const pageCanvasH = Math.floor((canvas.width * printableH) / printableW);
        let offsetY = 0;
        let pageIdx = 0;
        while (offsetY < canvas.height) {
          const sliceH = Math.min(pageCanvasH, canvas.height - offsetY);
          const sliceCanvas = document.createElement('canvas');
          sliceCanvas.width = canvas.width;
          sliceCanvas.height = sliceH;
          const ctx = sliceCanvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
          ctx.drawImage(canvas, 0, offsetY, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
          const sliceUrl = sliceCanvas.toDataURL('image/png');
          const sliceMmH = (sliceH * imgW) / canvas.width;
          if (pageIdx > 0) pdf.addPage();
          pdf.addImage(sliceUrl, 'PNG', margin, margin, imgW, sliceMmH, undefined, 'FAST');
          offsetY += sliceH;
          pageIdx += 1;
        }
      }

      const blob = pdf.output('blob');
      const blobUrl = URL.createObjectURL(blob);

      const autoDl = document.createElement('a');
      autoDl.href = blobUrl;
      autoDl.download = fileName;
      autoDl.style.display = 'none';
      document.body.appendChild(autoDl);
      autoDl.click();
      setTimeout(() => autoDl.remove(), 250);

      showSmartPrintPdfModal({ blobUrl, fileName });
    } finally {
      host.remove();
    }
  }

  async function generatePdfFallbackFromHtml(htmlString, opts = {}) {
    const tempWrap = document.createElement('div');
    tempWrap.style.cssText =
      'position:fixed;left:-12000px;top:0;z-index:-1;width:790px;background:#ffffff;color:#0f172a;padding:24px;box-sizing:border-box;font-family:sans-serif;';
    const bodyMatch = String(htmlString || '').match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const styleMatches = Array.from(String(htmlString || '').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)).map(
      (m) => m[1]
    );
    const cleanBody = (bodyMatch ? bodyMatch[1] : String(htmlString || '')).replace(
      /<script[\s\S]*?<\/script>/gi,
      ''
    );
    tempWrap.innerHTML = `${styleMatches.length ? `<style>${styleMatches.join('\n')}</style>` : ''}${cleanBody}`;
    document.body.appendChild(tempWrap);
    try {
      await generatePdfFallbackFromElement(tempWrap, opts);
    } finally {
      tempWrap.remove();
    }
  }

  function triggerSmartPrint(opts = {}) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const modalMode = opts.modalMode;
    const targetEl = !opts.customHtml ? resolvePrintableTargetElement(opts.targetSelector) : null;
    const orient =
      opts.orientation ||
      (targetEl?.classList?.contains('bac-form-sheet') ? 'landscape' : 'portrait');
    const paperSize = opts.paperSize || getPreferredPrintPaperSize();

    try {
      applyPrintPaperSize(paperSize, orient);
    } catch (_e) {
      // ignore
    }

    if (opts.customHtml) {
      let frame = document.getElementById('leyecoCustomPrintFrame');
      if (frame) frame.remove();
      frame = document.createElement('iframe');
      frame.id = 'leyecoCustomPrintFrame';
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText =
        'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
      document.body.appendChild(frame);

      frame.addEventListener(
        'load',
        () => {
          let framePrinted = false;
          try {
            frame.contentWindow?.addEventListener(
              'beforeprint',
              () => {
                framePrinted = true;
              },
              { once: true }
            );
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch (_err) {
            framePrinted = false;
          }
          setTimeout(() => {
            frame.remove();
            if (!framePrinted) {
              generatePdfFallbackFromHtml(opts.customHtml, { ...opts, orientation: orient, paperSize }).catch(
                (err) => {
                  console.error('[SmartPrint] HTML PDF fallback failed:', err);
                }
              );
            }
          }, 280);
        },
        { once: true }
      );
      frame.srcdoc = String(opts.customHtml);
      return;
    }

    if (modalMode === true) {
      document.body.classList.add('printing-fm-modal');
    } else if (modalMode === false) {
      document.body.classList.remove('printing-fm-modal');
    }

    let beforePrintFired = false;
    const markBeforePrint = () => {
      beforePrintFired = true;
    };
    const cleanupModalClass = () => {
      if (modalMode === true) {
        document.body.classList.remove('printing-fm-modal');
      }
      if (typeof opts.onCleanup === 'function') {
        try {
          opts.onCleanup();
        } catch (_e) {
          // ignore
        }
      }
    };

    window.addEventListener('beforeprint', markBeforePrint, { once: true });
    window.addEventListener('afterprint', cleanupModalClass, { once: true });

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let printThrew = false;
    try {
      window.print();
    } catch (_err) {
      printThrew = true;
    }
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    setTimeout(() => {
      window.removeEventListener('beforeprint', markBeforePrint);
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch (_e) {
          return true;
        }
      })();
      const blockedByEnv = printThrew || (!beforePrintFired && (inIframe || elapsed < 35));
      if (!blockedByEnv) return;

      window.removeEventListener('afterprint', cleanupModalClass);
      cleanupModalClass();

      if (!targetEl) {
        global.LeyecoUserPopover?.notifyBanner?.(
          'No printable document is currently open on screen.',
          true
        );
        return;
      }

      global.LeyecoUserPopover?.notifyBanner?.(
        'Direct print is blocked by this preview frame — preparing print-ready PDF...',
        false
      );
      generatePdfFallbackFromElement(targetEl, {
        ...opts,
        orientation: orient,
        paperSize,
      }).catch((err) => {
        console.error('[SmartPrint] PDF fallback failed:', err);
        global.LeyecoUserPopover?.notifyBanner?.(
          err?.message || 'Unable to generate print PDF. Please open the app in a standalone browser tab to print.',
          true
        );
      });
    }, 260);
  }

  let docExporterLoadPromise = null;
  function ensureDocExporterLoaded() {
    if (global.LeyecoDocExporter) return Promise.resolve(global.LeyecoDocExporter);
    if (docExporterLoadPromise) return docExporterLoadPromise;
    docExporterLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src^="/js/shared/doc_exporter.js"]');
      if (existing) {
        if (global.LeyecoDocExporter) return resolve(global.LeyecoDocExporter);
        existing.addEventListener('load', () => {
          if (global.LeyecoDocExporter) resolve(global.LeyecoDocExporter);
          else reject(new Error('Document exporter failed to initialize.'));
        }, { once: true });
        existing.addEventListener('error', () => {
          docExporterLoadPromise = null;
          reject(new Error('Failed to load document exporter script.'));
        }, { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = '/js/shared/doc_exporter.js?v=307';
      s.async = true;
      s.addEventListener('load', () => {
        if (global.LeyecoDocExporter) resolve(global.LeyecoDocExporter);
        else reject(new Error('Document exporter failed to initialize.'));
      }, { once: true });
      s.addEventListener('error', () => {
        docExporterLoadPromise = null;
        reject(new Error('Failed to load document exporter script.'));
      }, { once: true });
      document.head.appendChild(s);
    });
    return docExporterLoadPromise;
  }

  function buildPrintGuardBarHtml() {
    // Print Guard bar removed per user request; export icons now live beside the top Print icon.
    return '';
  }

  function createHeaderExportIconBtn(kind) {
    const isWord = kind === 'docx';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn-header-export-icon no-print ${isWord ? 'btn-export-word-icon' : 'btn-export-excel-icon'}`;
    btn.setAttribute('data-header-export', kind);
    btn.setAttribute('aria-label', isWord ? 'Open in Google Docs / Export Word' : 'Open in Google Sheets / Export Excel');
    btn.setAttribute('title', isWord ? 'Open in Google Docs / Export Word' : 'Open in Google Sheets / Export Excel');
    btn.innerHTML = isWord
      ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <path d="M8.2 12.2l1.2 4.8 1.5-3.4 1.5 3.4 1.2-4.8" stroke-width="1.9"></path>
        </svg>`
      : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="9.3" y1="12.2" x2="14.7" y2="17.2" stroke-width="2"></line>
          <line x1="14.7" y1="12.2" x2="9.3" y2="17.2" stroke-width="2"></line>
        </svg>`;
    return btn;
  }

  function findOwningPrintIconButton(containerEl) {
    if (!containerEl) return null;
    const scope =
      containerEl.closest('.fm-modal-dialog') ||
      containerEl.closest('.panel-card') ||
      containerEl.closest('.view-section') ||
      containerEl.closest('section');
    if (!scope) return null;
    const candidates = Array.from(scope.querySelectorAll('button.btn-print-icon'));
    if (!candidates.length) return null;
    // Prefer a print button in the same direct scope (not nested inside another modal)
    const ownScopeBtn = candidates.find(
      (btn) => btn.closest('.fm-modal-dialog, .panel-card') === scope
    );
    return ownScopeBtn || candidates[0];
  }

  function syncHeaderExportIcons(containerEl, exportHandlers) {
    const printBtn = findOwningPrintIconButton(containerEl);
    if (!printBtn || !printBtn.parentElement) return;
    const actionsWrap = printBtn.parentElement;
    const needsDecisionClass = printBtn.classList.contains('decision-icon-btn');

    const upsertBtn = (kind, handlerKey, formatLabel) => {
      const handler =
        exportHandlers && typeof exportHandlers[handlerKey] === 'function'
          ? exportHandlers[handlerKey]
          : null;
      let btn = actionsWrap.querySelector(`button[data-header-export="${kind}"]`);
      if (!handler) {
        if (btn) btn.style.display = 'none';
        return;
      }
      if (!btn) {
        btn = createHeaderExportIconBtn(kind);
        if (needsDecisionClass) btn.classList.add('decision-icon-btn');
        actionsWrap.insertBefore(btn, printBtn);
      } else {
        btn.style.display = '';
        if (needsDecisionClass && !btn.classList.contains('decision-icon-btn')) {
          btn.classList.add('decision-icon-btn');
        }
      }

      btn.__leyecoExportHandler = handler;
      btn.__leyecoExportFormat = formatLabel;

      if (btn.dataset.exportBound !== '1') {
        btn.dataset.exportBound = '1';
        const defaultTitle =
          kind === 'docx' ? 'Open in Google Docs / Export Word' : 'Open in Google Sheets / Export Excel';
        btn.addEventListener('click', async () => {
          const activeHandler = btn.__leyecoExportHandler;
          const activeLabel = btn.__leyecoExportFormat || defaultTitle;
          if (!activeHandler || btn.disabled) return;
          btn.disabled = true;
          btn.classList.add('is-exporting');
          btn.setAttribute('title', `Exporting ${activeLabel}...`);
          try {
            const exporter = await ensureDocExporterLoaded();
            await activeHandler(exporter);
          } catch (err) {
            console.error(`[Document Export] ${activeLabel} export failed:`, err);
            if (global.LeyecoUserPopover?.showHeadsUpNotification) {
              global.LeyecoUserPopover.showHeadsUpNotification({
                title: `${activeLabel} Export Failed`,
                message:
                  err?.message ||
                  `Unable to generate ${activeLabel} file. Please try again.`,
                type: 'error',
                notifyDevice: false,
              });
            }
          } finally {
            btn.disabled = false;
            btn.classList.remove('is-exporting');
            btn.setAttribute('title', defaultTitle);
          }
        });
      }
    };

    if (printBtn.dataset.printGuardPrepBound !== '1') {
      printBtn.dataset.printGuardPrepBound = '1';
      printBtn.addEventListener(
        'click',
        () => {
          const orient = printBtn.__leyecoPrintOrientation || 'portrait';
          try {
            applyPrintPaperSize(getPreferredPrintPaperSize(), orient);
          } catch (_e) {
            // keep native print flow moving
          }
        },
        true
      );
    }

    const detectedOrientation = containerEl.querySelector('.bac-form-sheet')
      ? 'landscape'
      : 'portrait';
    printBtn.__leyecoPrintOrientation = detectedOrientation;

    // Keep visual order right next to Print: [Word] [Excel] [Print]
    upsertBtn('docx', 'onExportDocx', 'Word (.docx)');
    upsertBtn('xlsx', 'onExportXlsx', 'Excel (.xlsx)');
    const wordBtn = actionsWrap.querySelector('button[data-header-export="docx"]');
    const excelBtn = actionsWrap.querySelector('button[data-header-export="xlsx"]');
    if (wordBtn && excelBtn) {
      actionsWrap.insertBefore(wordBtn, excelBtn);
      actionsWrap.insertBefore(excelBtn, printBtn);
    }
  }

  const mobileZoomControllers = new Set();
  let mobileZoomGlobalBound = false;
  let activeGlobalPinchCtrl = null;

  function findZoomControllerForEvent(e) {
    if (!mobileZoomControllers.size) return null;
    const targets = [];
    if (e.target) targets.push(e.target);
    if (e.touches) {
      for (let i = 0; i < e.touches.length; i += 1) {
        if (e.touches[i]?.target) targets.push(e.touches[i].target);
      }
    }
    const list = Array.from(mobileZoomControllers);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const ctrl = list[i];
      if (!ctrl || ctrl.isDestroyed() || !ctrl.isVisible()) continue;
      if (targets.some((t) => t && t.nodeType === 1 && ctrl.containsNode(t))) {
        return ctrl;
      }
    }
    return null;
  }

  function hasAnyVisibleZoomForm() {
    for (const ctrl of mobileZoomControllers) {
      if (ctrl && !ctrl.isDestroyed() && ctrl.isVisible()) return true;
    }
    return false;
  }

  function ensureGlobalMobileZoomGuard() {
    if (mobileZoomGlobalBound || typeof document === 'undefined') return;
    mobileZoomGlobalBound = true;

    const isSigCanvas = (el) =>
      Boolean(
        el &&
          el.closest &&
          el.closest('canvas.sig-canvas, canvas.req-sig-canvas, canvas.global-sig-canvas')
      );

    document.addEventListener(
      'touchstart',
      (e) => {
        if (!e.touches || e.touches.length < 2) return;
        if (!hasAnyVisibleZoomForm()) return;
        if (isSigCanvas(e.target)) return;
        const ctrl = findZoomControllerForEvent(e);
        if (e.cancelable) e.preventDefault();
        if (ctrl && e.touches.length === 2) {
          activeGlobalPinchCtrl = ctrl;
          ctrl.startPinch(e);
        }
      },
      { passive: false, capture: true }
    );

    document.addEventListener(
      'touchmove',
      (e) => {
        if (!hasAnyVisibleZoomForm()) return;
        if (!e.touches || e.touches.length < 2) return;
        if (isSigCanvas(e.target)) return;
        if (e.cancelable) e.preventDefault();
        const ctrl = activeGlobalPinchCtrl || findZoomControllerForEvent(e);
        if (ctrl && !ctrl.isDestroyed()) {
          activeGlobalPinchCtrl = ctrl;
          ctrl.movePinch(e);
        }
      },
      { passive: false, capture: true }
    );

    const onGlobalEnd = (e) => {
      if (!e.touches || e.touches.length < 2) {
        if (activeGlobalPinchCtrl && !activeGlobalPinchCtrl.isDestroyed()) {
          activeGlobalPinchCtrl.endPinch(e);
        }
        activeGlobalPinchCtrl = null;
      }
    };
    document.addEventListener('touchend', onGlobalEnd, { passive: true, capture: true });
    document.addEventListener('touchcancel', onGlobalEnd, { passive: true, capture: true });

    const blockGesture = (e) => {
      if (!hasAnyVisibleZoomForm()) return;
      if (e.cancelable) e.preventDefault();
    };
    document.addEventListener('gesturestart', blockGesture, { passive: false, capture: true });
    document.addEventListener('gesturechange', blockGesture, { passive: false, capture: true });
    document.addEventListener('gestureend', blockGesture, { passive: false, capture: true });
  }

  function attachMobileFormZoom(containerEl) {
    if (!containerEl || typeof window === 'undefined') return;
    if (typeof containerEl.__fmZoomCleanup === 'function') {
      try {
        containerEl.__fmZoomCleanup();
      } catch (_e) {
        // ignore cleanup error
      }
      containerEl.__fmZoomCleanup = null;
    }

    const oldBar = containerEl.querySelector('.fm-mobile-zoom-bar');
    if (oldBar) oldBar.remove();

    const isMobileLike =
      window.matchMedia &&
      window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
    if (!isMobileLike) return;

    ensureGlobalMobileZoomGuard();

    const scrollEl = containerEl.querySelector(
      '.fm-pur-05-scroll, .bac-form-scroll, .po-form-scroll'
    );
    if (!scrollEl) return;
    const sheetEl = scrollEl.querySelector(
      '.fm-pur-05-sheet, .bac-form-sheet, .po-form-sheet'
    );
    if (!sheetEl) return;

    // Wrap sheet in stage + inner transform layer so scrollbars match visual size
    let stageEl = scrollEl.querySelector('.fm-zoom-stage');
    let innerEl = scrollEl.querySelector('.fm-zoom-inner');
    if (!stageEl || !innerEl) {
      stageEl = document.createElement('div');
      stageEl.className = 'fm-zoom-stage';
      innerEl = document.createElement('div');
      innerEl.className = 'fm-zoom-inner';
      sheetEl.parentNode.insertBefore(stageEl, sheetEl);
      innerEl.appendChild(sheetEl);
      stageEl.appendChild(innerEl);
    }

    scrollEl.classList.add('fm-zoom-active');

    // Compact mobile-only zoom bar (hidden on desktop and in print)
    const zoomBar = document.createElement('div');
    zoomBar.className = 'fm-mobile-zoom-bar no-print';
    zoomBar.setAttribute('role', 'group');
    zoomBar.setAttribute('aria-label', 'Form zoom controls');
    zoomBar.innerHTML = `
      <span class="fm-mobile-zoom-hint">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          <line x1="11" y1="8" x2="11" y2="14"></line>
          <line x1="8" y1="11" x2="14" y2="11"></line>
        </svg>
        <span class="fm-mobile-zoom-hint-text">Pinch with 2 fingers to zoom</span>
      </span>
      <div class="fm-mobile-zoom-controls">
        <button type="button" class="fm-zoom-btn" data-zoom-act="out" aria-label="Zoom out" title="Zoom out">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>
        <button type="button" class="fm-zoom-pct-btn is-fit" data-zoom-act="toggle" aria-label="Toggle fit to screen" title="Toggle Fit / 100%">Fit</button>
        <button type="button" class="fm-zoom-btn" data-zoom-act="in" aria-label="Zoom in" title="Zoom in">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>
      </div>
    `;
    scrollEl.parentNode.insertBefore(zoomBar, scrollEl);

    const outBtn = zoomBar.querySelector('[data-zoom-act="out"]');
    const inBtn = zoomBar.querySelector('[data-zoom-act="in"]');
    const pctBtn = zoomBar.querySelector('[data-zoom-act="toggle"]');

    const MAX_SCALE = 2.6;
    const MIN_HARD = 0.25;
    let natW = 0;
    let natH = 0;
    let fitScale = 1;
    let minScale = MIN_HARD;
    let scale = 1;
    let isFitMode = true;
    let rafId = 0;
    let pinchState = null;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let isDestroyed = false;

    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    function updateControls() {
      const pct = Math.round(scale * 100);
      const nearFit = Math.abs(scale - fitScale) < 0.025 && fitScale < 0.99;
      if (pctBtn) {
        pctBtn.textContent = nearFit ? `Fit ${pct}%` : `${pct}%`;
        pctBtn.classList.toggle('is-fit', nearFit);
        pctBtn.setAttribute(
          'title',
          nearFit ? 'Tap to zoom to 100%' : 'Tap to fit whole form'
        );
      }
      if (outBtn) outBtn.disabled = scale <= minScale + 0.005;
      if (inBtn) inBtn.disabled = scale >= MAX_SCALE - 0.005;
    }

    function applyScale(nextScale, { snapFit = false } = {}) {
      if (isDestroyed || natW <= 0 || natH <= 0) return;
      let clamped = clamp(nextScale, minScale, MAX_SCALE);
      if (snapFit && Math.abs(clamped - fitScale) < 0.035) {
        clamped = fitScale;
        isFitMode = true;
      }
      scale = clamped;
      const nextInnerW = `${natW}px`;
      const nextTransform =
        Math.abs(scale - 1) < 0.002 ? 'none' : `scale(${scale.toFixed(4)})`;
      const nextStageW = `${Math.ceil(natW * scale)}px`;
      const nextStageH = `${Math.ceil(natH * scale)}px`;
      if (innerEl.style.width !== nextInnerW) innerEl.style.width = nextInnerW;
      if (innerEl.style.transform !== nextTransform) innerEl.style.transform = nextTransform;
      if (stageEl.style.width !== nextStageW) stageEl.style.width = nextStageW;
      if (stageEl.style.height !== nextStageH) stageEl.style.height = nextStageH;
      updateControls();
    }

    let isMeasuring = false;
    function measureAndSync({ initial = false } = {}) {
      if (isDestroyed || isMeasuring) return;
      const availW = scrollEl.clientWidth;
      if (availW <= 0) return;

      isMeasuring = true;
      let measuredW = 0;
      let measuredH = 0;
      try {
        const prevTransform = innerEl.style.transform;
        const prevWidth = innerEl.style.width;
        innerEl.style.transform = 'none';
        innerEl.style.width = 'max-content';

        measuredW = Math.max(sheetEl.offsetWidth || 0, sheetEl.scrollWidth || 0);
        measuredH = Math.max(sheetEl.offsetHeight || 0, sheetEl.scrollHeight || 0);

        innerEl.style.transform = prevTransform;
        innerEl.style.width = prevWidth;
      } finally {
        isMeasuring = false;
      }

      if (measuredW <= 0 || measuredH <= 0) return;
      natW = measuredW;
      natH = measuredH;

      const rawFit = (availW - 4) / natW;
      fitScale = clamp(Math.min(1, rawFit), MIN_HARD, 1);
      minScale = Math.min(fitScale, 0.3);

      if (initial) {
        if (natW > availW + 6) {
          isFitMode = true;
          scale = fitScale;
        } else {
          isFitMode = true;
          scale = 1;
        }
        scrollEl.scrollLeft = 0;
      } else if (isFitMode) {
        scale = fitScale;
      } else {
        scale = clamp(scale, minScale, MAX_SCALE);
      }
      applyScale(scale);
    }

    function getTouchDist(t0, t1) {
      return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    }

    function getVerticalScrollTarget() {
      const backdrop = scrollEl.closest('.fm-modal-backdrop');
      if (backdrop && backdrop.scrollHeight > backdrop.clientHeight + 2) {
        return backdrop;
      }
      return window;
    }

    function readScrollTop(target) {
      return target === window
        ? window.scrollY || document.documentElement.scrollTop || 0
        : target.scrollTop;
    }

    function writeScrollTop(target, top) {
      const next = Math.max(0, top);
      if (target === window) {
        window.scrollTo({ top: next, behavior: 'auto' });
      } else {
        target.scrollTop = next;
      }
    }

    function zoomAroundViewportPoint(nextScale, clientX, clientY) {
      if (natW <= 0 || natH <= 0) return;
      const oldScale = scale;
      const clamped = clamp(nextScale, minScale, MAX_SCALE);
      if (Math.abs(clamped - oldScale) < 0.001) return;

      const rect = scrollEl.getBoundingClientRect();
      const stageRect = stageEl.getBoundingClientRect();
      const contentX = (clientX - stageRect.left) / oldScale;
      const contentY = (clientY - stageRect.top) / oldScale;
      const vTarget = getVerticalScrollTarget();
      const prevVTop = readScrollTop(vTarget);
      const vOffsetInViewport = clientY - rect.top;

      isFitMode = Math.abs(clamped - fitScale) < 0.015;
      applyScale(clamped);

      const newStageRect = stageEl.getBoundingClientRect();
      const targetScrollLeft =
        scrollEl.scrollLeft + (newStageRect.left + contentX * clamped - clientX);
      scrollEl.scrollLeft = Math.max(0, targetScrollLeft);

      if (vOffsetInViewport >= 0 && vOffsetInViewport <= rect.height + 120) {
        const deltaY = newStageRect.top + contentY * clamped - clientY;
        if (Math.abs(deltaY) > 1) {
          writeScrollTop(vTarget, prevVTop + deltaY);
        }
      }
    }

    function onTouchStart(e) {
      if (
        e.target &&
        e.target.closest &&
        e.target.closest('canvas.sig-canvas, canvas.req-sig-canvas, canvas.global-sig-canvas')
      ) {
        pinchState = null;
        return;
      }

      if (e.touches.length >= 2) {
        if (e.__fmPinchStartHandled) return;
        e.__fmPinchStartHandled = true;
        if (e.cancelable) e.preventDefault();
        if (e.touches.length === 2) {
          const d = getTouchDist(e.touches[0], e.touches[1]);
          if (d > 8) {
            const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
            pinchState = {
              startDist: d,
              startScale: scale,
              lastMidX: midX,
              lastMidY: midY,
            };
          }
        }
        return;
      }

      if (e.touches.length === 1) {
        pinchState = null;
        const interactive =
          e.target &&
          e.target.closest &&
          e.target.closest('button, a, input, select, textarea, canvas, label');
        if (interactive) {
          lastTapTime = 0;
          return;
        }
        const now = Date.now();
        const tx = e.touches[0].clientX;
        const ty = e.touches[0].clientY;
        if (now - lastTapTime <= 280 && Math.hypot(tx - lastTapX, ty - lastTapY) <= 28) {
          lastTapTime = 0;
          const nearFit = Math.abs(scale - fitScale) < 0.05 && fitScale < 0.99;
          const target = nearFit ? 1 : fitScale;
          isFitMode = !nearFit;
          zoomAroundViewportPoint(target, tx, ty);
          if (isFitMode) scrollEl.scrollLeft = 0;
        } else {
          lastTapTime = now;
          lastTapX = tx;
          lastTapY = ty;
        }
      }
    }

    function onTouchMove(e) {
      if (e.touches.length !== 2 || !pinchState) return;
      if (e.__fmPinchMoveHandled) return;
      e.__fmPinchMoveHandled = true;
      if (e.cancelable) e.preventDefault();
      const d = getTouchDist(e.touches[0], e.touches[1]);
      if (d <= 8) return;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const nextScale = pinchState.startScale * (d / pinchState.startDist);
      pinchState.lastMidX = midX;
      pinchState.lastMidY = midY;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!pinchState) return;
        zoomAroundViewportPoint(nextScale, midX, midY);
      });
    }

    function onTouchEnd(e) {
      if (e.touches.length < 2 && pinchState) {
        pinchState = null;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (Math.abs(scale - fitScale) < 0.04) {
          isFitMode = true;
          applyScale(fitScale);
          scrollEl.scrollLeft = 0;
        }
      }
    }

    function onGestureBlock(e) {
      if (e.cancelable) e.preventDefault();
    }

    function onWheelPinch(e) {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.cancelable) e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      zoomAroundViewportPoint(scale * factor, e.clientX, e.clientY);
    }

    const onOutClick = () => {
      const next = scale - 0.16;
      isFitMode = next <= fitScale + 0.03;
      applyScale(isFitMode ? fitScale : next, { snapFit: true });
      if (isFitMode) scrollEl.scrollLeft = 0;
    };

    const onInClick = () => {
      isFitMode = false;
      const rect = scrollEl.getBoundingClientRect();
      zoomAroundViewportPoint(scale + 0.18, rect.left + rect.width / 2, rect.top + 120);
    };

    const onPctClick = () => {
      const nearFit = Math.abs(scale - fitScale) < 0.04 && fitScale < 0.99;
      if (nearFit) {
        isFitMode = false;
        applyScale(1);
      } else {
        isFitMode = true;
        applyScale(fitScale);
        scrollEl.scrollLeft = 0;
      }
    };

    outBtn?.addEventListener('click', onOutClick);
    inBtn?.addEventListener('click', onInClick);
    pctBtn?.addEventListener('click', onPctClick);
    scrollEl.addEventListener('touchstart', onTouchStart, { passive: false });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true });
    scrollEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
    scrollEl.addEventListener('gesturestart', onGestureBlock, { passive: false });
    scrollEl.addEventListener('gesturechange', onGestureBlock, { passive: false });
    scrollEl.addEventListener('gestureend', onGestureBlock, { passive: false });
    scrollEl.addEventListener('wheel', onWheelPinch, { passive: false });

    const imgLoadHandlers = [];
    sheetEl.querySelectorAll('img').forEach((img) => {
      if (!img.complete) {
        const h = () => measureAndSync({ initial: false });
        img.addEventListener('load', h, { once: true });
        imgLoadHandlers.push([img, h]);
      }
    });

    let resizeObserver = null;
    let roRafId = 0;
    let firstMeasured = false;
    let lastClientW = scrollEl.clientWidth;
    let lastSheetW = 0;
    let lastSheetH = 0;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (isDestroyed || roRafId) return;
        roRafId = requestAnimationFrame(() => {
          roRafId = 0;
          if (isDestroyed) return;
          const cw = scrollEl.clientWidth;
          if (cw <= 0) return;
          const sw = sheetEl.offsetWidth || 0;
          const sh = sheetEl.offsetHeight || 0;
          if (!firstMeasured || lastClientW === 0) {
            firstMeasured = true;
            lastClientW = cw;
            lastSheetW = sw;
            lastSheetH = sh;
            measureAndSync({ initial: true });
          } else if (
            Math.abs(cw - lastClientW) > 2 ||
            Math.abs(sw - lastSheetW) > 1 ||
            Math.abs(sh - lastSheetH) > 1
          ) {
            lastClientW = cw;
            lastSheetW = sw;
            lastSheetH = sh;
            measureAndSync({ initial: false });
          }
        });
      });
      resizeObserver.observe(scrollEl);
      resizeObserver.observe(sheetEl);
    }

    if (scrollEl.clientWidth > 0) {
      firstMeasured = true;
      lastClientW = scrollEl.clientWidth;
      lastSheetW = sheetEl.offsetWidth || 0;
      lastSheetH = sheetEl.offsetHeight || 0;
      measureAndSync({ initial: true });
    } else {
      roRafId = requestAnimationFrame(() => {
        roRafId = 0;
        if (!isDestroyed && scrollEl.clientWidth > 0 && !firstMeasured) {
          firstMeasured = true;
          lastClientW = scrollEl.clientWidth;
          lastSheetW = sheetEl.offsetWidth || 0;
          lastSheetH = sheetEl.offsetHeight || 0;
          measureAndSync({ initial: true });
        }
      });
    }

    const cardHostEl =
      scrollEl.closest('.fm-modal-dialog, #reviewCard, #submittedFormSection, .panel-card') ||
      scrollEl;

    const zoomController = {
      isDestroyed: () => isDestroyed,
      isVisible: () => {
        if (isDestroyed) return false;
        const hiddenAncestor = scrollEl.closest('.hidden');
        if (hiddenAncestor) return false;
        return scrollEl.getClientRects().length > 0;
      },
      containsNode: (node) => {
        if (!node) return false;
        return scrollEl.contains(node) || cardHostEl.contains(node);
      },
      startPinch: (e) => onTouchStart(e),
      movePinch: (e) => onTouchMove(e),
      endPinch: (e) => onTouchEnd(e),
    };
    mobileZoomControllers.add(zoomController);

    containerEl.__fmZoomCleanup = () => {
      isDestroyed = true;
      mobileZoomControllers.delete(zoomController);
      if (activeGlobalPinchCtrl === zoomController) activeGlobalPinchCtrl = null;
      if (rafId) cancelAnimationFrame(rafId);
      if (roRafId) cancelAnimationFrame(roRafId);
      resizeObserver?.disconnect();
      outBtn?.removeEventListener('click', onOutClick);
      inBtn?.removeEventListener('click', onInClick);
      pctBtn?.removeEventListener('click', onPctClick);
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', onTouchEnd);
      scrollEl.removeEventListener('touchcancel', onTouchEnd);
      scrollEl.removeEventListener('gesturestart', onGestureBlock);
      scrollEl.removeEventListener('gesturechange', onGestureBlock);
      scrollEl.removeEventListener('gestureend', onGestureBlock);
      scrollEl.removeEventListener('wheel', onWheelPinch);
      imgLoadHandlers.forEach(([img, h]) => img.removeEventListener('load', h));
    };
  }

  function attachTableZoom(scrollEl) {
    if (!scrollEl || typeof window === 'undefined') return;
    if (scrollEl.__tableZoomAttached) return;
    if (
      scrollEl.closest(
        '.fm-pur-05-sheet, .bac-form-sheet, .po-form-sheet, .aoc-print-sheet, .wh-print-paper, .fm-zoom-stage'
      )
    ) {
      return;
    }

    const tableEl = Array.from(scrollEl.children || []).find(
      (el) => el && el.tagName === 'TABLE'
    );
    if (!tableEl) return;

    scrollEl.__tableZoomAttached = true;
    ensureGlobalMobileZoomGuard();

    let stageEl = scrollEl.querySelector(':scope > .fm-zoom-stage');
    let innerEl = stageEl?.querySelector(':scope > .fm-zoom-inner') || null;
    if (!stageEl || !innerEl) {
      stageEl = document.createElement('div');
      stageEl.className = 'fm-zoom-stage';
      innerEl = document.createElement('div');
      innerEl.className = 'fm-zoom-inner';
      tableEl.parentNode.insertBefore(stageEl, tableEl);
      innerEl.appendChild(tableEl);
      stageEl.appendChild(innerEl);
    }

    scrollEl.classList.add('fm-table-zoom-active');

    let zoomBar = scrollEl.previousElementSibling;
    if (!zoomBar || !zoomBar.classList?.contains('fm-table-zoom-bar')) {
      zoomBar = document.createElement('div');
      zoomBar.className = 'fm-mobile-zoom-bar fm-table-zoom-bar no-print';
      zoomBar.setAttribute('role', 'group');
      zoomBar.setAttribute('aria-label', 'Table zoom controls');
      zoomBar.innerHTML = `
        <span class="fm-mobile-zoom-hint">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            <line x1="11" y1="8" x2="11" y2="14"></line>
            <line x1="8" y1="11" x2="14" y2="11"></line>
          </svg>
          <span class="fm-mobile-zoom-hint-text">Zoom to fit full table</span>
        </span>
        <div class="fm-mobile-zoom-controls">
          <button type="button" class="fm-zoom-btn" data-zoom-act="out" aria-label="Zoom out" title="Zoom out">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <button type="button" class="fm-zoom-pct-btn is-fit" data-zoom-act="toggle" aria-label="Toggle fit to width" title="Toggle Fit / 100%">Fit</button>
          <button type="button" class="fm-zoom-btn" data-zoom-act="in" aria-label="Zoom in" title="Zoom in">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
        </div>
      `;
      scrollEl.parentNode.insertBefore(zoomBar, scrollEl);
    }

    const outBtn = zoomBar.querySelector('[data-zoom-act="out"]');
    const inBtn = zoomBar.querySelector('[data-zoom-act="in"]');
    const pctBtn = zoomBar.querySelector('[data-zoom-act="toggle"]');

    const MAX_SCALE = 2.2;
    const MIN_HARD = 0.28;
    let natW = 0;
    let natH = 0;
    let fitScale = 1;
    let minScale = MIN_HARD;
    let scale = 1;
    let isFitMode = true;
    let hasAutoFitted = false;
    let tableNeedsZoom = false;
    let rafId = 0;
    let pinchState = null;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let isDestroyed = false;

    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    function updateControls() {
      const pct = Math.round(scale * 100);
      const nearFit = Math.abs(scale - fitScale) < 0.025 && fitScale < 0.99;
      if (pctBtn) {
        pctBtn.textContent = nearFit ? `Fit ${pct}%` : `${pct}%`;
        pctBtn.classList.toggle('is-fit', nearFit);
        pctBtn.setAttribute(
          'title',
          nearFit ? 'Tap to zoom to 100%' : 'Tap to fit full table'
        );
      }
      if (outBtn) outBtn.disabled = scale <= minScale + 0.005;
      if (inBtn) inBtn.disabled = scale >= MAX_SCALE - 0.005;
    }

    function applyScale(nextScale, { snapFit = false } = {}) {
      if (isDestroyed || !tableNeedsZoom || natW <= 0 || natH <= 0) return;
      let clamped = clamp(nextScale, minScale, MAX_SCALE);
      if (snapFit && Math.abs(clamped - fitScale) < 0.035) {
        clamped = fitScale;
        isFitMode = true;
      }
      scale = clamped;
      const isIdentity = Math.abs(scale - 1) < 0.002;
      innerEl.style.width = `${natW}px`;
      innerEl.style.willChange = isIdentity ? 'auto' : 'transform';
      innerEl.style.transform = isIdentity ? 'none' : `scale(${scale.toFixed(4)})`;
      stageEl.style.width = `${Math.ceil(natW * scale)}px`;
      stageEl.style.height = `${Math.ceil(natH * scale)}px`;
      updateControls();
    }

    let isMeasuring = false;
    function measureAndSync() {
      if (isDestroyed || isMeasuring) return;
      if (!scrollEl.isConnected) {
        cleanup();
        return;
      }
      if (scrollEl.closest('.hidden')) return;
      const availW = scrollEl.clientWidth;
      if (availW <= 0) return;

      const isEmptyState = Boolean(
        tableEl.querySelector(
          ':scope > tbody > tr > td.empty-cell, :scope > tbody > tr.friendly-empty-row'
        ) || (tableEl.tBodies[0] && tableEl.tBodies[0].children.length === 0)
      );

      isMeasuring = true;
      let measuredW = 0;
      let measuredH = 0;
      try {
        const prevTransform = innerEl.style.transform;
        const prevWidth = innerEl.style.width;
        innerEl.style.transform = 'none';
        innerEl.style.width = 'max-content';
        measuredW = Math.max(tableEl.offsetWidth || 0, tableEl.scrollWidth || 0);
        measuredH = Math.max(tableEl.offsetHeight || 0, tableEl.scrollHeight || 0);
        innerEl.style.transform = prevTransform;
        innerEl.style.width = prevWidth;
      } finally {
        isMeasuring = false;
      }

      if (measuredW <= 0 || measuredH <= 0) return;

      const overflows = !isEmptyState && measuredW > availW + 4;
      if (!overflows && scale <= 1.02) {
        tableNeedsZoom = false;
        hasAutoFitted = false;
        isFitMode = true;
        scale = 1;
        natW = measuredW;
        natH = measuredH;
        fitScale = 1;
        minScale = MIN_HARD;
        innerEl.style.width = '100%';
        innerEl.style.transform = 'none';
        innerEl.style.willChange = 'auto';
        stageEl.style.width = '100%';
        stageEl.style.height = 'auto';
        zoomBar.classList.remove('is-overflowing');
        return;
      }

      tableNeedsZoom = true;
      natW = Math.max(measuredW, availW);
      natH = measuredH;
      fitScale = clamp((availW - 2) / natW, MIN_HARD, 1);
      minScale = Math.min(fitScale, 0.25);
      zoomBar.classList.toggle('is-overflowing', fitScale < 0.995 || scale !== 1);

      if (!hasAutoFitted || isFitMode) {
        hasAutoFitted = true;
        isFitMode = true;
        scale = fitScale;
        scrollEl.scrollLeft = 0;
      } else {
        scale = clamp(scale, minScale, MAX_SCALE);
      }
      applyScale(scale);
    }

    function getTouchDist(t0, t1) {
      return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    }

    function zoomAroundViewportPoint(nextScale, clientX, clientY) {
      if (!tableNeedsZoom || natW <= 0 || natH <= 0) return;
      const oldScale = scale;
      const clamped = clamp(nextScale, minScale, MAX_SCALE);
      if (Math.abs(clamped - oldScale) < 0.001) return;

      const stageRect = stageEl.getBoundingClientRect();
      const contentX = (clientX - stageRect.left) / oldScale;

      isFitMode = Math.abs(clamped - fitScale) < 0.015;
      applyScale(clamped);

      const newStageRect = stageEl.getBoundingClientRect();
      const targetScrollLeft =
        scrollEl.scrollLeft + (newStageRect.left + contentX * clamped - clientX);
      scrollEl.scrollLeft = Math.max(0, targetScrollLeft);
    }

    function onTouchStart(e) {
      if (!tableNeedsZoom) return;
      if (e.touches.length >= 2) {
        if (e.__fmPinchStartHandled) return;
        e.__fmPinchStartHandled = true;
        if (e.cancelable) e.preventDefault();
        if (e.touches.length === 2) {
          const d = getTouchDist(e.touches[0], e.touches[1]);
          if (d > 8) {
            pinchState = {
              startDist: d,
              startScale: scale,
            };
          }
        }
        return;
      }

      if (e.touches.length === 1) {
        pinchState = null;
        const interactive =
          e.target &&
          e.target.closest &&
          e.target.closest('button, a, input, select, textarea, canvas, label');
        if (interactive) {
          lastTapTime = 0;
          return;
        }
        const now = Date.now();
        const tx = e.touches[0].clientX;
        const ty = e.touches[0].clientY;
        if (now - lastTapTime <= 280 && Math.hypot(tx - lastTapX, ty - lastTapY) <= 28) {
          lastTapTime = 0;
          const nearFit = Math.abs(scale - fitScale) < 0.05 && fitScale < 0.99;
          const target = nearFit ? 1 : fitScale;
          isFitMode = !nearFit;
          zoomAroundViewportPoint(target, tx, ty);
          if (isFitMode) scrollEl.scrollLeft = 0;
        } else {
          lastTapTime = now;
          lastTapX = tx;
          lastTapY = ty;
        }
      }
    }

    function onTouchMove(e) {
      if (!tableNeedsZoom || e.touches.length !== 2 || !pinchState) return;
      if (e.__fmPinchMoveHandled) return;
      e.__fmPinchMoveHandled = true;
      if (e.cancelable) e.preventDefault();
      const d = getTouchDist(e.touches[0], e.touches[1]);
      if (d <= 8) return;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const nextScale = pinchState.startScale * (d / pinchState.startDist);
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!pinchState) return;
        zoomAroundViewportPoint(nextScale, midX, midY);
      });
    }

    function onTouchEnd(e) {
      if (e.touches.length < 2 && pinchState) {
        pinchState = null;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (Math.abs(scale - fitScale) < 0.04) {
          isFitMode = true;
          applyScale(fitScale);
          scrollEl.scrollLeft = 0;
        }
      }
    }

    function onOutClick() {
      const next = scale - 0.14;
      isFitMode = next <= fitScale + 0.03;
      applyScale(isFitMode ? fitScale : next, { snapFit: true });
      if (isFitMode) scrollEl.scrollLeft = 0;
    }

    function onInClick() {
      isFitMode = false;
      const rect = scrollEl.getBoundingClientRect();
      zoomAroundViewportPoint(scale + 0.16, rect.left + rect.width / 2, rect.top + 80);
    }

    function onPctClick() {
      const nearFit = Math.abs(scale - fitScale) < 0.04 && fitScale < 0.99;
      if (nearFit) {
        isFitMode = false;
        applyScale(1);
      } else {
        isFitMode = true;
        applyScale(fitScale);
        scrollEl.scrollLeft = 0;
      }
    }

    outBtn?.addEventListener('click', onOutClick);
    inBtn?.addEventListener('click', onInClick);
    pctBtn?.addEventListener('click', onPctClick);
    scrollEl.addEventListener('touchstart', onTouchStart, { passive: false });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true });
    scrollEl.addEventListener('touchcancel', onTouchEnd, { passive: true });

    let resizeObserver = null;
    let roRafId = 0;
    const scheduleMeasure = () => {
      if (isDestroyed || roRafId) return;
      roRafId = requestAnimationFrame(() => {
        roRafId = 0;
        measureAndSync();
      });
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(scrollEl);
      resizeObserver.observe(tableEl);
    }

    const zoomController = {
      isDestroyed: () => isDestroyed,
      isVisible: () => {
        if (isDestroyed || !tableNeedsZoom) return false;
        if (scrollEl.closest('.hidden')) return false;
        return scrollEl.getClientRects().length > 0;
      },
      containsNode: (node) => Boolean(node && scrollEl.contains(node)),
      startPinch: (e) => onTouchStart(e),
      movePinch: (e) => onTouchMove(e),
      endPinch: (e) => onTouchEnd(e),
    };
    mobileZoomControllers.add(zoomController);

    function cleanup() {
      if (isDestroyed) return;
      isDestroyed = true;
      mobileZoomControllers.delete(zoomController);
      if (activeGlobalPinchCtrl === zoomController) activeGlobalPinchCtrl = null;
      if (rafId) cancelAnimationFrame(rafId);
      if (roRafId) cancelAnimationFrame(roRafId);
      resizeObserver?.disconnect();
      outBtn?.removeEventListener('click', onOutClick);
      inBtn?.removeEventListener('click', onInClick);
      pctBtn?.removeEventListener('click', onPctClick);
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', onTouchEnd);
      scrollEl.removeEventListener('touchcancel', onTouchEnd);
      scrollEl.__tableZoomAttached = false;
    }

    scrollEl.__tableZoomMeasure = scheduleMeasure;
    scrollEl.__tableZoomCleanup = cleanup;
    scheduleMeasure();
  }

  let tableZoomObserverInit = false;
  function initAutoTableZooms() {
    if (typeof document === 'undefined' || !document.body) return;
    const scanAll = () => {
      document.querySelectorAll('.table-wrap').forEach((wrap) => {
        if (!wrap.__tableZoomAttached) {
          attachTableZoom(wrap);
        } else if (typeof wrap.__tableZoomMeasure === 'function') {
          wrap.__tableZoomMeasure();
        }
      });
    };

    scanAll();
    if (tableZoomObserverInit) return;
    tableZoomObserverInit = true;

    let scanRaf = 0;
    const mo = new MutationObserver(() => {
      if (scanRaf) return;
      scanRaf = requestAnimationFrame(() => {
        scanRaf = 0;
        scanAll();
      });
    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initAutoTableZooms);
    } else {
      initAutoTableZooms();
    }
  }

  function bindPrintGuardBar(containerEl, exportHandlers = null) {
    if (!containerEl) return;
    // Ensure any legacy Print Guard bar is removed if present
    const legacyBar = containerEl.querySelector('[data-print-guard-bar]');
    if (legacyBar) legacyBar.remove();

    const orientation = containerEl.querySelector('.bac-form-sheet')
      ? 'landscape'
      : 'portrait';
    const paperSize = getPreferredPrintPaperSize();
    containerEl.setAttribute('data-paper-size', paperSize);
    try {
      applyPrintPaperSize(paperSize, orientation);
    } catch (_e) {
      // ignore
    }
    syncHeaderExportIcons(containerEl, exportHandlers);
    try {
      attachMobileFormZoom(containerEl);
    } catch (_e) {
      // keep form rendering resilient
    }
  }

  /* --------------------------------------------------------------------------
   * Skeleton Loaders & Friendly Empty States
   * ----------------------------------------------------------------------- */
  function isLoadingInitialData() {
    if (serverHydrated || initialSyncSettled) return false;
    try {
      const existingReqs = readJson(STORAGE_KEYS.REQUISITIONS, () => []);
      if (Array.isArray(existingReqs) && existingReqs.length > 0) return false;
    } catch (_e) {
      // ignore
    }
    return true;
  }

  function buildSkeletonRowsHtml(colSpan = 6, rowCount = 4) {
    const safeCols = Math.max(1, Number(colSpan) || 6);
    const safeRows = Math.max(1, Math.min(8, Number(rowCount) || 4));
    const widths = ['68%', '82%', '58%', '76%'];
    let html = '';
    for (let r = 0; r < safeRows; r += 1) {
      const cells = [];
      for (let c = 0; c < safeCols; c += 1) {
        const w = widths[(r + c) % widths.length];
        cells.push(`<td><div class="skeleton-shimmer" style="width:${w};"></div></td>`);
      }
      html += `<tr class="skeleton-row" aria-hidden="true">${cells.join('')}</tr>`;
    }
    return html;
  }

  function getFriendlyEmptyIconSvg(icon = 'inbox') {
    if (icon === 'check') {
      return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
    }
    if (icon === 'search') {
      return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';
    }
    if (icon === 'document') {
      return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>';
    }
    return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"></polyline><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path></svg>';
  }

  function buildFriendlyEmptyCardHtml({
    title = 'Nothing here yet',
    subtitle = '',
    icon = 'inbox',
  } = {}) {
    return `
      <div class="friendly-empty-state" role="status">
        <div class="friendly-empty-icon" aria-hidden="true">${getFriendlyEmptyIconSvg(icon)}</div>
        <div class="friendly-empty-title">${escapeDraftHtml(title)}</div>
        ${subtitle ? `<div class="friendly-empty-sub">${escapeDraftHtml(subtitle)}</div>` : ''}
      </div>
    `;
  }

  function buildFriendlyEmptyRowHtml({
    colSpan = 6,
    title = 'All caught up!',
    subtitle = '',
    icon = 'check',
  } = {}) {
    const safeCols = Math.max(1, Number(colSpan) || 6);
    return `<tr class="friendly-empty-row"><td colspan="${safeCols}" class="empty-cell">${buildFriendlyEmptyCardHtml({ title, subtitle, icon })}</td></tr>`;
  }

  const StoreAPI = {
    STORAGE_KEYS,
    SIGNATORY_SLOTS,
    BAC_COMMITTEE_SLOTS,
    BAC_ABSTRACT_SIGNATORIES,
    STAGE_FLOW,
    STAGE_STATUS_MAP,
    DEFAULT_STAGE_SIGNATORIES,
    generateRisControlNo,
    isValidStageTransition,
    ROLE_TO_SLOT,
    formatNow,
    formatDateOnly,
    isTimestampToday,
    formatPesoCurrency,
    amountToPhilippinePesoWords,
    getPreferredPrintPaperSize,
    applyPrintPaperSize,
    triggerSmartPrint,
    buildPrintGuardBarHtml,
    bindPrintGuardBar,
    syncHeaderExportIcons,
    isLoadingInitialData,
    buildSkeletonRowsHtml,
    buildFriendlyEmptyRowHtml,
    buildFriendlyEmptyCardHtml,
    getRequisitionDrafts,
    saveRequisitionDraft,
    deleteRequisitionDraft,
    deleteRequisitionPermanentlyAsync,
    mountRequisitionDraftControls,
    parseEffectivePurchaseQty,
    computeRequestedRequisitionTotal,
    computeRequisitionTotal,
    hasWarehouseBalanceAdjustment,
    getUserRoles,
    isUserAdmin,
    isSelfApprovalBlocked,
    getProfiles,
    getProfile,
    saveProfile,
    saveProfileAsync,
    registerInitialSignature,
    getUserSignatures,
    getCurrentUserSignatureState,
    registerUserInitialSignature,
    getAllRegisteredUserSignatures,
    getRequisitions,
    saveRequisitions,
    getRequisitionById,
    createRequisition,
    createRequisitionAsync,
    notifyRequestorBacSigned,
    approveAndSignRequisition,
    approveAndSignRequisitionAsync,
    disapproveRequisition,
    disapproveRequisitionAsync,
    resubmitRequisition,
    resubmitRequisitionAsync,
    cancelRequisition,
    cancelRequisitionAsync,
    removeRequisitionLocallyByAdmin,
    removeRequisitionsLocallyByAdminBatch,
    getChangeRequests,
    submitChangeRequest,
    reviewChangeRequest,
    removeSigRequestLocally,
    removeSigRequestsLocallyBatch,
    getSigHistory,
    getSignatureHistory: getSigHistory,
    removeSigHistoryLocally,
    removeSigHistoryLocallyBatch,
    getNotifications,
    addNotification,
    isServerHydrated: () => Boolean(serverHydrated),
    markNotificationRead,
    markAllNotificationsRead,
    clearReadNotifications,
    deleteNotificationById,
    dismissNotificationsLocallyByRef,
    dismissRegistrationNotificationsLocally,
    getAocs,
    saveAocs,
    ensureAocForReq,
    addAocSupplier,
    removeAocSupplier,
    upsertAocQuoteCell,
    addAocQuotation,
    selectAocWinner,
    submitAocForApproval,
    returnAocForRecanvass,
    signAocCommittee,
    suggestNextAbstractNo,
    suggestNextCanvassProposalNo,
    ensureAllBacAbstractNumbers,
    saveBacAbstractDraft,
    saveBacAbstractDraftAsync,
    addBacAbstractSupplier,
    removeBacAbstractSupplier,
    toggleBacAbstractWinner,
    autoSelectLowestBidsForAbstract,
    buildMergedBacAbstract,
    getPurchaseOrders,
    savePurchaseOrders,
    generatePurchaseOrder,
    generatePurchaseOrderAsync,
    dispatchPurchaseOrderEmail,
    suggestNextPoNo,
    ensureAllCanvassPoNumbers,
    addCanvassPoExtraItem,
    updateCanvassPoExtraItem,
    removeCanvassPoExtraItem,
    saveCanvassPoDraft,
    saveCanvassPoDraftAsync,
    resyncCanvassPoFromAbstract,
    buildMergedCanvassPo,
    attachAutoAddItemRows,
    getArchiveRecords,
    getArchive: getArchiveRecords,
    saveArchiveRecords,
    completeDeliveryAndArchive,
    completeDeliveryAndArchiveAsync,
    logPartialDelivery,
    logPartialDeliveryAsync,
    subscribeToStorage,
    syncFromServer,
    applyCloudState,
    refreshFromCloud,
    createSignaturePad,
    hasLiveSseSupport: true,
    isLiveSseConnected: () => liveSseConnected,
  };

  // --- Automatic Live Signature Shape Matching ---
  const SESSION_LOGIN_SIG_KEY = 'leyeco_session_login_sig_v1';
  const SIG_GRID_W = 64;
  const SIG_GRID_H = 32;
  const SIGNATURE_MATCH_THRESHOLD = 0.68;
  let _testSignatureRasterizer = null;
  const _activeVerifyLocks = new Set();
  let _actionSigFailCount = 0;

  function isSamplePlaceholderSignature(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return true;
    const trimmed = dataUrl.trim().toLowerCase();
    return !trimmed || trimmed.startsWith('data:image/svg+xml');
  }

  function getSessionLoginSignature() {
    try {
      const val = global.sessionStorage ? global.sessionStorage.getItem(SESSION_LOGIN_SIG_KEY) : '';
      return val && !isSamplePlaceholderSignature(val) ? val : '';
    } catch (e) {
      return '';
    }
  }

  function setSessionLoginSignature(signatureDataUrl) {
    try {
      if (!global.sessionStorage) return;
      if (signatureDataUrl && !isSamplePlaceholderSignature(signatureDataUrl)) {
        global.sessionStorage.setItem(SESSION_LOGIN_SIG_KEY, String(signatureDataUrl));
      } else {
        global.sessionStorage.removeItem(SESSION_LOGIN_SIG_KEY);
      }
    } catch (e) {
      // ignore storage errors
    }
  }

  function clearSessionLoginSignature() {
    try {
      if (global.sessionStorage) {
        global.sessionStorage.removeItem(SESSION_LOGIN_SIG_KEY);
      }
    } catch (e) {
      // ignore
    }
  }

  function setSignatureRasterizerForTest(fn) {
    _testSignatureRasterizer = typeof fn === 'function' ? fn : null;
  }

  function rasterizeSignatureDataUrl(dataUrl) {
    if (_testSignatureRasterizer) {
      return Promise.resolve(_testSignatureRasterizer(dataUrl));
    }
    return new Promise((resolve, reject) => {
      if (typeof Image !== 'function' || typeof document === 'undefined' || typeof document.createElement !== 'function') {
        reject(new Error('Canvas rasterizer unavailable'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const natW = Math.max(1, img.naturalWidth || img.width || 420);
          const natH = Math.max(1, img.naturalHeight || img.height || 130);
          // Preserve aspect ratio uniformly across mobile high-DPI & desktop canvases
          const scale = Math.min(1, 560 / Math.max(natW, natH));
          const w = Math.max(4, Math.round(natW * scale));
          const h = Math.max(4, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            reject(new Error('2D context unavailable'));
            return;
          }
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          resolve({ data: imgData.data, width: w, height: h });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('Failed to decode signature image'));
      img.src = dataUrl;
    });
  }

  function buildGridMetrics(grid, dilateRadius = 2) {
    const dilated = new Uint8Array(SIG_GRID_W * SIG_GRID_H);
    const zones = new Float64Array(16); // 8 cols x 2 rows
    const projX = new Float64Array(SIG_GRID_W);
    const projY = new Float64Array(SIG_GRID_H);
    let activeCells = 0;

    for (let gy = 0; gy < SIG_GRID_H; gy++) {
      for (let gx = 0; gx < SIG_GRID_W; gx++) {
        if (!grid[gy * SIG_GRID_W + gx]) continue;
        activeCells++;
        projX[gx]++;
        projY[gy]++;
        const zx = Math.min(7, Math.floor((gx * 8) / SIG_GRID_W));
        const zy = Math.min(1, Math.floor((gy * 2) / SIG_GRID_H));
        zones[zy * 8 + zx]++;

        for (let dy = -dilateRadius; dy <= dilateRadius; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= SIG_GRID_H) continue;
          for (let dx = -dilateRadius; dx <= dilateRadius; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= SIG_GRID_W) continue;
            if (dx * dx + dy * dy <= dilateRadius * dilateRadius + 1) {
              dilated[ny * SIG_GRID_W + nx] = 1;
            }
          }
        }
      }
    }

    return {
      grid,
      dilated,
      zones,
      projX,
      projY,
      fillRatio: activeCells / (SIG_GRID_W * SIG_GRID_H),
      activeCells,
    };
  }

  function extractSignatureFeatures(buf, w, h) {
    if (!buf || w < 4 || h < 4) return null;
    const totalPixels = w * h;
    const isRgba = buf.length >= totalPixels * 4;
    let hasWhiteBg = false;
    if (isRgba) {
      const corners = [
        0,
        (w - 1) * 4,
        (h - 1) * w * 4,
        ((h - 1) * w + (w - 1)) * 4,
      ];
      let whiteCorners = 0;
      for (let c = 0; c < corners.length; c++) {
        const idx = corners[c];
        if (buf[idx + 3] > 200 && buf[idx] > 240 && buf[idx + 1] > 240 && buf[idx + 2] > 240) {
          whiteCorners++;
        }
      }
      hasWhiteBg = whiteCorners >= 3;
    }

    const isInkAt = (x, y) => {
      const pos = y * w + x;
      if (!isRgba) return buf[pos] > 0;
      const idx = pos * 4;
      const a = buf[idx + 3];
      if (a <= 20) return false;
      if (!hasWhiteBg) return true;
      return (buf[idx] + buf[idx + 1] + buf[idx + 2]) / 3 < 235;
    };

    const colCounts = new Uint32Array(w);
    const rowCounts = new Uint32Array(h);
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    let inkCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (isInkAt(x, y)) {
          inkCount++;
          colCounts[x]++;
          rowCounts[y]++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (inkCount < 8 || (maxX - minX < 3 && maxY - minY < 3)) {
      return null;
    }

    // Trim isolated 1% stray edge dust (e.g., accidental palm touch on mobile) for tighter bounding box
    if (inkCount >= 80) {
      const trimBudget = Math.max(1, Math.floor(inkCount * 0.008));
      let acc = 0;
      for (let x = minX; x <= maxX; x++) {
        acc += colCounts[x];
        if (acc > trimBudget) {
          minX = x;
          break;
        }
      }
      acc = 0;
      for (let x = maxX; x >= minX; x--) {
        acc += colCounts[x];
        if (acc > trimBudget) {
          maxX = x;
          break;
        }
      }
      acc = 0;
      for (let y = minY; y <= maxY; y++) {
        acc += rowCounts[y];
        if (acc > trimBudget) {
          minY = y;
          break;
        }
      }
      acc = 0;
      for (let y = maxY; y >= minY; y--) {
        acc += rowCounts[y];
        if (acc > trimBudget) {
          maxY = y;
          break;
        }
      }
    }

    const bw = Math.max(1, maxX - minX + 1);
    const bh = Math.max(1, maxY - minY + 1);
    const aspect = Math.max(4, bw) / Math.max(4, bh);

    // Canonical padded comparison target (2-cell uniform margin on all sides)
    const padX = 2;
    const padY = 2;
    const innerW = SIG_GRID_W - padX * 2;
    const innerH = SIG_GRID_H - padY * 2;

    // 1) Aspect-ratio-preserving centered canonical bitmap (eliminates mobile vs desktop canvas distortion)
    const gridFit = new Uint8Array(SIG_GRID_W * SIG_GRID_H);
    const fitScale = Math.min(innerW / bw, innerH / bh);
    const drawnW = Math.max(1, bw * fitScale);
    const drawnH = Math.max(1, bh * fitScale);
    const offsetX = padX + (innerW - drawnW) / 2;
    const offsetY = padY + (innerH - drawnH) / 2;

    // 2) Gently aspect-normalized bounding-box bitmap (compensates narrow portrait mobile screens)
    const gridStretch = new Uint8Array(SIG_GRID_W * SIG_GRID_H);
    const splatX = bw < innerW ? Math.min(2, Math.floor(innerW / bw)) : 0;
    const splatY = bh < innerH ? Math.min(2, Math.floor(innerH / bh)) : 0;

    for (let y = minY; y <= maxY; y++) {
      const fy = Math.min(SIG_GRID_H - 1, Math.max(0, Math.floor(offsetY + (y - minY) * fitScale)));
      const syBase = Math.min(SIG_GRID_H - 1, padY + Math.floor(((y - minY) / bh) * innerH));
      for (let x = minX; x <= maxX; x++) {
        if (!isInkAt(x, y)) continue;
        const fx = Math.min(SIG_GRID_W - 1, Math.max(0, Math.floor(offsetX + (x - minX) * fitScale)));
        gridFit[fy * SIG_GRID_W + fx] = 1;

        const sxBase = Math.min(SIG_GRID_W - 1, padX + Math.floor(((x - minX) / bw) * innerW));
        for (let dy = 0; dy <= splatY; dy++) {
          const gy = Math.min(SIG_GRID_H - 1, syBase + dy);
          for (let dx = 0; dx <= splatX; dx++) {
            const gx = Math.min(SIG_GRID_W - 1, sxBase + dx);
            gridStretch[gy * SIG_GRID_W + gx] = 1;
          }
        }
      }
    }

    const fitMetrics = buildGridMetrics(gridFit, 2);
    const stretchMetrics = buildGridMetrics(gridStretch, 2);

    return {
      grid: stretchMetrics.grid,
      dilated: stretchMetrics.dilated,
      zones: stretchMetrics.zones,
      projX: stretchMetrics.projX,
      projY: stretchMetrics.projY,
      fit: fitMetrics,
      stretch: stretchMetrics,
      aspect,
      fillRatio: stretchMetrics.fillRatio,
      activeCells: stretchMetrics.activeCells,
      inkCount,
    };
  }

  function cosineSim(vecA, vecB) {
    let dot = 0;
    let magA = 0;
    let magB = 0;
    for (let i = 0; i < vecA.length; i++) {
      dot += vecA[i] * vecB[i];
      magA += vecA[i] * vecA[i];
      magB += vecB[i] * vecB[i];
    }
    if (magA === 0 || magB === 0) return 0;
    return dot / (Math.sqrt(magA) * Math.sqrt(magB));
  }

  function scoreNormalizedGridPair(mA, mB) {
    let hitAinB = 0;
    let hitBinA = 0;
    let exactHits = 0;
    const total = SIG_GRID_W * SIG_GRID_H;
    for (let i = 0; i < total; i++) {
      const a = mA.grid[i];
      const b = mB.grid[i];
      if (a && b) exactHits++;
      if (a && mB.dilated[i]) hitAinB++;
      if (b && mA.dilated[i]) hitBinA++;
    }

    const recallA = mA.activeCells ? hitAinB / mA.activeCells : 0;
    const recallB = mB.activeCells ? hitBinA / mB.activeCells : 0;
    const f1Soft = recallA + recallB > 0 ? (2 * recallA * recallB) / (recallA + recallB) : 0;
    const exactOverlap = (2 * exactHits) / Math.max(1, mA.activeCells + mB.activeCells);
    const shapeScore = 0.86 * f1Soft + 0.14 * exactOverlap;
    const zoneScore = cosineSim(mA.zones, mB.zones);
    const projScore = 0.5 * (cosineSim(mA.projX, mB.projX) + cosineSim(mA.projY, mB.projY));
    const maxFill = Math.max(0.1, mA.fillRatio, mB.fillRatio);
    const fillScore = 1 - Math.min(1, Math.abs(mA.fillRatio - mB.fillRatio) / maxFill);

    return {
      shapeScore,
      zoneScore,
      projScore,
      fillScore,
      structural: 0.44 * shapeScore + 0.28 * zoneScore + 0.2 * projScore + 0.08 * fillScore,
    };
  }

  function compareSignatureBitmaps(bufA, wA, hA, bufB, wB, hB) {
    const featA = extractSignatureFeatures(bufA, wA, hA);
    const featB = extractSignatureFeatures(bufB, wB, hB);
    if (!featA || !featB) {
      return { matched: false, score: 0, reason: 'incomplete' };
    }

    const fitEval = scoreNormalizedGridPair(featA.fit, featB.fit);
    const stretchEval = scoreNormalizedGridPair(featA.stretch, featB.stretch);
    // Prefer aspect-preserving canonical match; allow bounded width normalization for narrow mobile screens
    const bestEval = fitEval.structural >= stretchEval.structural ? fitEval : stretchEval;
    const blendedStructural = 0.65 * Math.max(fitEval.structural, stretchEval.structural) + 0.35 * Math.min(fitEval.structural, stretchEval.structural);

    const aspectRatio = Math.min(featA.aspect, featB.aspect) / Math.max(featA.aspect, featB.aspect);
    const aspectScore = Math.pow(aspectRatio, 0.4);

    const score = 0.9 * blendedStructural + 0.1 * aspectScore;
    const rounded = Math.round(score * 1000) / 1000;
    const isMatched = score >= SIGNATURE_MATCH_THRESHOLD && bestEval.shapeScore >= 0.55;
    return {
      matched: isMatched,
      score: rounded,
      reason: isMatched ? 'matched' : 'mismatch',
      details: {
        shapeScore: Math.round(bestEval.shapeScore * 1000) / 1000,
        zoneScore: Math.round(bestEval.zoneScore * 1000) / 1000,
        projScore: Math.round(bestEval.projScore * 1000) / 1000,
        aspectScore: Math.round(aspectScore * 1000) / 1000,
        fillScore: Math.round(bestEval.fillScore * 1000) / 1000,
      },
    };
  }

  function resolveReferenceSignatureForCurrentUser({ phase = 'action', roleKey = '' } = {}) {
    const state = getCurrentUserSignatureState(roleKey);
    const officialSig =
      state && state.specimenSignature && !isSamplePlaceholderSignature(state.specimenSignature)
        ? state.specimenSignature
        : '';

    if (phase === 'login') {
      return officialSig;
    }

    const sessionSig = getSessionLoginSignature();
    return sessionSig || officialSig || '';
  }

  function canRunSignatureMatchNow({ phase = 'action', roleKey = '' } = {}) {
    const refSig = resolveReferenceSignatureForCurrentUser({ phase, roleKey });
    if (!refSig) return false;
    if (_testSignatureRasterizer) return true;
    return (
      typeof Image === 'function' &&
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
    );
  }

  async function verifySignatureMatch(drawnDataUrl, referenceDataUrl) {
    if (!drawnDataUrl || typeof drawnDataUrl !== 'string') {
      return { matched: false, score: 0, reason: 'empty', message: 'Please draw your signature first.' };
    }
    if (!referenceDataUrl || isSamplePlaceholderSignature(referenceDataUrl)) {
      return { matched: true, score: 1, reason: 'no_reference', message: '' };
    }
    if (drawnDataUrl === referenceDataUrl) {
      return { matched: true, score: 1, reason: 'identical', message: '' };
    }

    const [bmpDrawn, bmpRef] = await Promise.all([
      rasterizeSignatureDataUrl(drawnDataUrl),
      rasterizeSignatureDataUrl(referenceDataUrl),
    ]);

    const res = compareSignatureBitmaps(
      bmpDrawn.data,
      bmpDrawn.width,
      bmpDrawn.height,
      bmpRef.data,
      bmpRef.width,
      bmpRef.height
    );

    if (res.reason === 'incomplete') {
      return {
        ...res,
        message: 'Drawn signature is too faint or incomplete to verify. Please sign clearly and try again.',
      };
    }

    return {
      ...res,
      message: res.matched
        ? ''
        : 'Signature does not match your official/login signature. Please affix your matching signature.',
    };
  }

  async function verifyCurrentUserSignatureMatch(drawnDataUrl, { phase = 'action', roleKey = '' } = {}) {
    const refSig = resolveReferenceSignatureForCurrentUser({ phase, roleKey });
    if (!refSig) {
      _actionSigFailCount = 0;
      return { matched: true, score: 1, reason: 'no_reference', message: '' };
    }
    const result = await verifySignatureMatch(drawnDataUrl, refSig);
    if (result.matched) {
      _actionSigFailCount = 0;
      return result;
    }
    if (result.reason === 'mismatch') {
      _actionSigFailCount += 1;
      const fallbackTip =
        _actionSigFailCount >= 2
          ? ' Signing on another device (mobile vs. desktop)? Open Profile → Settings to submit a Signature Change Request or contact your System Administrator.'
          : '';
      return {
        ...result,
        failedAttempts: _actionSigFailCount,
        message:
          (phase === 'login'
            ? 'Signature does not match your official registered signature. Access denied — please draw your matching signature.'
            : 'Signature does not match your login/official signature. Submission blocked — please affix your matching signature.') +
          fallbackTip,
      };
    }
    return result;
  }

  async function verifyCurrentUserSignatureMatchGuarded(
    lockKey,
    drawnDataUrl,
    { phase = 'action', roleKey = '', buttonEl = null } = {}
  ) {
    const key = `${phase}:${roleKey || 'default'}:${lockKey || 'action'}`;
    if (_activeVerifyLocks.has(key)) {
      return { matched: false, busy: true, score: 0, reason: 'busy', message: '' };
    }
    _activeVerifyLocks.add(key);
    const prevDisabled = buttonEl ? Boolean(buttonEl.disabled) : false;
    if (buttonEl) buttonEl.disabled = true;
    try {
      return await verifyCurrentUserSignatureMatch(drawnDataUrl, { phase, roleKey });
    } catch (e) {
      return {
        matched: false,
        score: 0,
        reason: 'decode_error',
        message: 'Unable to verify signature image. Please clear and draw your signature again.',
      };
    } finally {
      _activeVerifyLocks.delete(key);
      if (buttonEl) buttonEl.disabled = prevDisabled;
    }
  }

  function runWithSignatureMatchCheck({
    drawnDataUrl,
    phase = 'action',
    roleKey = '',
    buttonEl = null,
    onMismatch,
    onVerified,
  }) {
    if (!canRunSignatureMatchNow({ phase, roleKey })) {
      if (typeof onVerified === 'function') {
        onVerified(drawnDataUrl, { matched: true, score: 1, reason: 'skipped' });
      }
      return;
    }

    const lockKey = (buttonEl && buttonEl.id) || 'action';
    verifyCurrentUserSignatureMatchGuarded(lockKey, drawnDataUrl, {
      phase,
      roleKey,
      buttonEl,
    }).then((result) => {
      if (!result || result.busy) return;
      if (!result.matched) {
        if (typeof onMismatch === 'function') onMismatch(result);
        return;
      }
      if (typeof onVerified === 'function') onVerified(drawnDataUrl, result);
    });
  }

  async function verifyPadSignatureMatch(
    pad,
    { lockKey = 'action', phase = 'action', roleKey = '', buttonEl = null, onMismatch = null } = {}
  ) {
    if (!pad || typeof pad.toDataURL !== 'function') return true;
    const res = await verifyCurrentUserSignatureMatchGuarded(lockKey, pad.toDataURL(), {
      phase,
      roleKey,
      buttonEl,
    });
    if (!res || !res.matched) {
      if (res && !res.busy && typeof onMismatch === 'function') {
        onMismatch(
          res.message ||
            'Signature does not match your login/official signature. Submission blocked — please affix your matching signature.'
        );
      }
      return false;
    }
    return true;
  }

  Object.assign(StoreAPI, {
    SIGNATURE_MATCH_THRESHOLD,
    isSamplePlaceholderSignature,
    getSessionLoginSignature,
    setSessionLoginSignature,
    clearSessionLoginSignature,
    setSignatureRasterizerForTest,
    compareSignatureBitmaps,
    resolveReferenceSignatureForCurrentUser,
    canRunSignatureMatchNow,
    verifySignatureMatch,
    verifyCurrentUserSignatureMatch,
    verifyCurrentUserSignatureMatchGuarded,
    verifyPadSignatureMatch,
    runWithSignatureMatchCheck,
  });

  /* --------------------------------------------------------------------------
   * 4D UI/UX Engine: Time-Aware Lead Times, Aging Alerts, Rubber-Stamp & Haptics
   * ----------------------------------------------------------------------- */
  const PENDING_AGING_STATUS_SET = new Set([
    'pending approval',
    'pending dept head',
    'pending stock check',
    'pending funds check',
    'pending pre-audit',
    'pending gm approval',
    'for bac canvassing',
    'bac canvassing',
    'drafting aoc',
    'pending aoc approval',
    'awaiting aoc approval',
    'pending po',
  ]);

  function parseFlexibleTimestampMs(val) {
    if (val == null || val === '') return NaN;
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val <= 0) return NaN;
      return val < 1e12 ? val * 1000 : val;
    }
    if (val instanceof Date) {
      const t = val.getTime();
      return Number.isFinite(t) ? t : NaN;
    }
    if (typeof val === 'object') {
      if (typeof val.toMillis === 'function') {
        const t = val.toMillis();
        return Number.isFinite(t) ? t : NaN;
      }
      if (typeof val.seconds === 'number') {
        return val.seconds * 1000;
      }
      return NaN;
    }
    const raw = String(val).trim();
    if (!raw) return NaN;
    // Date-only ISO string (YYYY-MM-DD) -> interpret at 08:00 local work-day start
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const parsedDateOnly = Date.parse(`${raw}T08:00:00`);
      return Number.isFinite(parsedDateOnly) ? parsedDateOnly : NaN;
    }
    const direct = Date.parse(raw);
    if (Number.isFinite(direct)) return direct;
    // Handle "Dec 23, 2026 • 5:12 PM" or "Dec 23, 2026 at 5:12 PM"
    const normalized = raw.replace(/\s*[•·|]\s*/g, ' ').replace(/\bat\b/i, ' ');
    const retry = Date.parse(normalized);
    return Number.isFinite(retry) ? retry : NaN;
  }

  function formatLeadDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    const totalMinutes = Math.floor(ms / 60000);
    if (totalMinutes < 1) return '< 1m';
    if (totalMinutes < 60) return `${totalMinutes}m`;
    const totalHours = Math.floor(totalMinutes / 60);
    const remMins = totalMinutes % 60;
    if (totalHours < 24) {
      return remMins > 0 ? `${totalHours}h ${remMins}m` : `${totalHours}h`;
    }
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  }

  function getLastActivityTimestampMs(req) {
    if (!req) return NaN;
    let latestMs = NaN;
    const consider = (candidate) => {
      const ms = parseFlexibleTimestampMs(candidate);
      if (Number.isFinite(ms) && (!Number.isFinite(latestMs) || ms > latestMs)) {
        latestMs = ms;
      }
    };
    const history = Array.isArray(req.approval_history) ? req.approval_history : [];
    for (let i = history.length - 1; i >= 0; i -= 1) {
      consider(history[i]?.timestamp);
      if (Number.isFinite(latestMs)) break;
    }
    if (!Number.isFinite(latestMs) && req.signatories && typeof req.signatories === 'object') {
      Object.values(req.signatories).forEach((slot) => {
        if (slot && slot.signed_at) consider(slot.signed_at);
      });
    }
    if (!Number.isFinite(latestMs)) {
      consider(req.updatedAt || req.updated_at || req.createdAt || req.created_at || req.date);
    }
    return latestMs;
  }

  function computePendingAging(req, nowMs = Date.now()) {
    if (isReturnedOrDisapprovedReq(req)) {
      return {
        isPending: false,
        elapsedMs: 0,
        elapsedHours: 0,
        durationLabel: '',
        alertText: '',
        tier: 'none',
        rowClass: '',
      };
    }
    const statusLower = String(req?.status || '').trim().toLowerCase();
    const isPending =
      PENDING_AGING_STATUS_SET.has(statusLower) ||
      statusLower.startsWith('pending');
    if (!isPending) {
      return {
        isPending: false,
        elapsedMs: 0,
        elapsedHours: 0,
        durationLabel: '',
        alertText: '',
        tier: 'none',
        rowClass: '',
      };
    }

    const enteredMs = getLastActivityTimestampMs(req);
    if (!Number.isFinite(enteredMs)) {
      return {
        isPending: true,
        elapsedMs: 0,
        elapsedHours: 0,
        durationLabel: '',
        alertText: '',
        tier: 'fresh',
        rowClass: '',
      };
    }

    const elapsedMs = Math.max(0, nowMs - enteredMs);
    const elapsedHours = elapsedMs / 3600000;
    const durationLabel = formatLeadDuration(elapsedMs);
    const tier =
      elapsedHours >= 24 ? 'overdue' : elapsedHours >= 12 ? 'warning' : 'fresh';
    const rowClass =
      tier === 'overdue'
        ? 'is-aging-overdue'
        : tier === 'warning'
          ? 'is-aging-warning'
          : '';
    const alertText =
      tier === 'overdue'
        ? `Waiting ${durationLabel} · Overdue (>24h)`
        : tier === 'warning'
          ? `Waiting ${durationLabel} · Aging (>12h)`
          : `Waiting ${durationLabel}`;

    return {
      isPending: true,
      elapsedMs,
      elapsedHours,
      durationLabel,
      alertText,
      tier,
      rowClass,
    };
  }

  function buildAgingMetaHtml(req) {
    const aging = computePendingAging(req);
    if (!aging.isPending || !aging.alertText) return '';
    const toneClass =
      aging.tier === 'overdue'
        ? ' is-overdue'
        : aging.tier === 'warning'
          ? ' is-warning'
          : '';
    const iconSvg =
      aging.tier === 'overdue'
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`
        : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
    return `<div class="aging4d-meta${toneClass}">${iconSvg}<span>${escapeHtmlSafe(aging.alertText)}</span></div>`;
  }

  function escapeHtmlSafe(val) {
    return String(val ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function triggerRubberStampEffect(targetEl, options = {}) {
    if (typeof document === 'undefined') return;
    const tone = options.tone === 'returned' ? 'returned' : 'approved';
    const label = String(
      options.label || (tone === 'returned' ? 'RETURNED' : 'APPROVED & SIGNED')
    ).trim();
    const signerName = String(options.signerName || '').trim();
    const role = String(options.role || '').trim();
    const timestamp = String(options.timestamp || formatNow()).trim();
    const subLine = [role || signerName, timestamp].filter(Boolean).join(' · ');

    // Tactile mobile haptic pulse (safe no-op on unsupported browsers/desktop)
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(tone === 'returned' ? [40, 30] : [30, 20, 50]);
      }
    } catch (_err) {
      // ignore haptic permission errors
    }

    const useHost =
      targetEl &&
      targetEl.nodeType === 1 &&
      targetEl.isConnected &&
      targetEl.offsetParent !== null;

    const overlay = document.createElement('div');
    overlay.className = `stamp4d-overlay${useHost ? '' : ' is-fixed'}`;
    overlay.setAttribute('aria-hidden', 'true');

    const mark = document.createElement('div');
    mark.className = `stamp4d-mark${tone === 'returned' ? ' is-returned' : ''}`;

    const labelEl = document.createElement('div');
    labelEl.className = 'stamp4d-label';
    labelEl.textContent = label;
    mark.appendChild(labelEl);

    if (subLine) {
      const subEl = document.createElement('div');
      subEl.className = 'stamp4d-sub';
      subEl.textContent = subLine;
      mark.appendChild(subEl);
    }

    overlay.appendChild(mark);

    if (useHost) {
      targetEl.classList.add('stamp4d-host');
      targetEl.querySelectorAll(':scope > .stamp4d-overlay').forEach((n) => n.remove());
      targetEl.appendChild(overlay);
      targetEl.classList.remove('stamp4d-recoil');
      void targetEl.offsetWidth;
      targetEl.classList.add('stamp4d-recoil');
      setTimeout(() => {
        targetEl.classList.remove('stamp4d-recoil');
      }, 320);
    } else if (document.body) {
      document.querySelectorAll('body > .stamp4d-overlay.is-fixed').forEach((n) => n.remove());
      document.body.appendChild(overlay);
    }

    setTimeout(() => {
      overlay.classList.add('is-fading');
      setTimeout(() => {
        overlay.remove();
      }, 380);
    }, 1350);
  }

  function initDesktopHoverTilt() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (
      !window.matchMedia ||
      !window.matchMedia('(hover: hover) and (pointer: fine)').matches ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    let activeCard = null;
    const resetCard = (card) => {
      if (!card) return;
      card.style.removeProperty('--tilt-x');
      card.style.removeProperty('--tilt-y');
    };

    document.addEventListener(
      'pointermove',
      (e) => {
        const card = e.target && e.target.closest ? e.target.closest('.smart-action-card') : null;
        if (activeCard && activeCard !== card) {
          resetCard(activeCard);
          activeCard = null;
        }
        if (!card) return;
        activeCard = card;
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = (e.clientX - rect.left) / rect.width - 0.5;
        const ny = (e.clientY - rect.top) / rect.height - 0.5;
        const maxDeg = 2.4;
        const tiltX = (-ny * maxDeg * 2).toFixed(2);
        const tiltY = (nx * maxDeg * 2).toFixed(2);
        card.style.setProperty('--tilt-x', `${tiltX}deg`);
        card.style.setProperty('--tilt-y', `${tiltY}deg`);
      },
      { passive: true }
    );

    document.addEventListener(
      'pointerout',
      (e) => {
        if (!activeCard) return;
        const related = e.relatedTarget;
        if (!related || !activeCard.contains(related)) {
          resetCard(activeCard);
          activeCard = null;
        }
      },
      { passive: true }
    );
  }

  initDesktopHoverTilt();

  Object.assign(StoreAPI, {
    isReturnedOrDisapprovedReq,
    isPendingActionableStatus,
    parseFlexibleTimestampMs,
    formatLeadDuration,
    computePendingAging,
    buildAgingMetaHtml,
    triggerRubberStampEffect,
  });

  global.LeyecoRequisitionStore = StoreAPI;
  // Backward-compatible alias for Admin Dashboard & existing modules
  global.LeyecoSignatureStore = StoreAPI;
})(window);
