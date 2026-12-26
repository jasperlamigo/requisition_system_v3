/**
 * Requisition System — Firebase (Firestore) Driver
 * ---------------------------------------------------------------------------
 * Used automatically by js/data-service.js when running in Google AI Studio or
 * any static preview host where PHP + MySQL is not available.
 *
 * Uses Firestore REST API when valid Firebase config is present (in
 * js/firebase-config.js or /firebase-applet-config.json), and maintains a
 * synchronized local collection mirror using identical field names so previewing
 * in AI Studio works immediately even before Firestore keys are entered.
 *
 * Exposes window.LeyecoFirebaseBridge for JSON export/import with
 * php/sync/firebase_mysql_sync.php.
 */
(function (global) {
  'use strict';

  const DRIVER_DB_KEY = 'leyeco_firebase_mirror_v1';
  const SESSION_KEY = 'leyeco_firebase_session_v1';
  const CURRENT_USER_KEY = 'leyeco_current_user';

  let resolvedConfig = null;
  let configChecked = false;
  let lastMergedAdminUsers = [];

  function nowIso() {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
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

  function displayDate() {
    return new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    });
  }

  function jsonRes(status, data) {
    return global.LeyecoData.makeResponse(status, data, 'application/json');
  }

  function parseBody(init) {
    if (!init || !init.body) return {};
    if (typeof init.body === 'object') return init.body;
    try {
      return JSON.parse(String(init.body));
    } catch (e) {
      return {};
    }
  }

  function generateSecureSixDigitCode() {
    const arr = new Uint32Array(1);
    if (global.crypto?.getRandomValues) {
      global.crypto.getRandomValues(arr);
    } else {
      arr[0] = Math.floor(Math.random() * 900000);
    }
    return String(100000 + (arr[0] % 900000));
  }

  function isSessionAdmin(u) {
    if (!u) return false;
    const email = String(u.email || '').trim().toLowerCase();
    if (email === 'jaspernarido75@gmail.com') return true;
    const roleCandidates = [
      u.role,
      u.secondary_role,
      u.secondaryRole,
      ...(Array.isArray(u.roles) ? u.roles : []),
    ];
    return roleCandidates.some((r) => {
      const clean = String(r || '').trim().toLowerCase();
      return clean === 'admin' || clean === 'administrator' || clean === 'super_admin' || clean === 'super admin';
    });
  }

  function getAdminEmails(db) {
    const emailRe = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    const set = new Set();
    const scan = (list) => {
      if (!Array.isArray(list)) return;
      list.forEach((u) => {
        if (!u || !u.email) return;
        const st = String(u.status || 'active').toLowerCase();
        const role = String(u.role || '').toLowerCase();
        const sec = String(u.secondary_role || '').toLowerCase();
        if (st === 'active' && (role === 'admin' || role === 'super_admin' || sec === 'admin')) {
          const cleaned = String(u.email).trim().toLowerCase();
          if (emailRe.test(cleaned)) set.add(cleaned);
        }
      });
    };
    scan(db?.users);
    scan(lastMergedAdminUsers);
    if (!set.size) {
      set.add('jaspernarido75@gmail.com');
    }
    return Array.from(set);
  }

  async function dispatchNotificationEmail({ to, title, message, ref = '', stage = '', actions = [] }) {
    const recipients = Array.from(
      new Set(
        (Array.isArray(to) ? to : to ? [to] : [])
          .map((e) => String(e || '').trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (!recipients.length || !message) return { sent: false, configured: false };
    try {
      const res = await global.fetch('/api/notifications/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LeyecoApp',
        },
        body: JSON.stringify({
          to: recipients,
          title: String(title || 'Requisition System Notification'),
          message: String(message),
          ref: String(ref || ''),
          stage: String(stage || ''),
          actions: Array.isArray(actions) ? actions : [],
        }),
      });
      const data = await res.json().catch(() => null);
      return {
        sent: Boolean(res.ok && data && data.success),
        configured: Boolean(data && data.configured),
      };
    } catch (e) {
      return { sent: false, configured: false };
    }
  }

  /* --------------------------------------------------------------------------
   * Firebase Modular SDK Bridge Helper
   * ----------------------------------------------------------------------- */
  function hasFirebaseBridgeScript() {
    try {
      if (typeof document === 'undefined') return false;
      if (document.readyState === 'loading') return true;
      return Boolean(document.querySelector('script[src*="firebase-sdk-bridge"]'));
    } catch (_e) {
      return false;
    }
  }

  async function waitForSdkAttachment(timeoutMs = 15000) {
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

  async function getCloudSdk(timeoutMs = 15000) {
    const sdk = global.LeyecoFirebaseSDK || (await waitForSdkAttachment(timeoutMs));
    if (!sdk) return null;
    try {
      await sdk.ready;
    } catch (e) {
      return null;
    }
    return sdk;
  }

  async function callServerDb(subPath, init) {
    if (typeof global.fetch !== 'function') {
      return { ok: false, network: true };
    }
    const candidates = [];
    if (global.LeyecoData?.rootUrl) {
      try {
        candidates.push(new URL(`api/db/${subPath}`, global.LeyecoData.rootUrl).href);
      } catch (_e) {
        // ignore URL construction error
      }
    }
    const relPath = `/api/db/${subPath}`;
    if (!candidates.includes(relPath)) {
      candidates.push(relPath);
    }

    for (const targetUrl of candidates) {
      try {
        const res = await global.fetch(
          targetUrl,
          Object.assign({ credentials: 'same-origin' }, init || {})
        );
        const ct = res.headers?.get?.('content-type') || '';
        if (!ct.includes('application/json')) {
          continue;
        }
        const data = await res.json();
        return { ok: true, res, status: res.status, data };
      } catch (_err) {
        // try next candidate
      }
    }
    return { ok: false, network: true };
  }

  let memoryDb = null;
  let memorySessionUser = null;
  let sessionHydrationPromise = null;

  function readStoredLoginSessionId() {
    try {
      return String(global.sessionStorage?.getItem('leyeco_login_session_id') || '').trim();
    } catch (_e) {
      return '';
    }
  }

  async function hydrateSessionUserFromCloud(db) {
    const existingLocalSess = getSessionUser(db);
    const preservedLoginSessionId = existingLocalSess?.loginSessionId || readStoredLoginSessionId() || undefined;
    const sdk = await getCloudSdk();
    if (sdk && sdk.isSignedIn()) {
      try {
        const cloudUser = await sdk.fetchCurrentUserProfile();
        const cloudStatus = String(cloudUser?.status || '').trim().toLowerCase();
        const cloudRole = String(cloudUser?.role || '').trim();
        if (cloudUser && cloudStatus === 'active' && cloudRole) {
          const srvSess = await callServerDb('auth/session', { method: 'GET', cache: 'no-store' });
          const srvUser = srvSess.ok && srvSess.data?.authenticated ? srvSess.data.user : null;
          const srvOutOfSync =
            !srvUser ||
            String(srvUser.role || '').trim() !== cloudRole ||
            String(srvUser.secondary_role || '').trim() !== String(cloudUser.secondary_role || '').trim() ||
            String(srvUser.email || '').trim().toLowerCase() !== String(cloudUser.email || '').trim().toLowerCase() ||
            String(srvUser.status || '').trim().toLowerCase() !== 'active';
          if (srvOutOfSync) {
            const idToken = await sdk.getAuthUser()?.getIdToken?.().catch(() => null);
            if (idToken) {
              await callServerDb('auth/firebase-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
                body: JSON.stringify({ idToken }),
              }).catch(() => {});
            }
          }
          if (preservedLoginSessionId && !cloudUser.loginSessionId) {
            cloudUser.loginSessionId = preservedLoginSessionId;
          }
          setSessionUser(cloudUser);
          return cloudUser;
        }
        // Signed in on Firebase Auth, but Firestore profile is missing/pending/inactive
        setSessionUser(null);
        return null;
      } catch (_e) {
        // Fall through to server session verification (or direct Firebase ID token exchange) on transient Firestore read errors
      }
      const idToken = await sdk.getAuthUser()?.getIdToken?.().catch(() => null);
      if (idToken) {
        const exchanged = await callServerDb('auth/firebase-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken }),
        });
        if (exchanged.ok && exchanged.res.ok && exchanged.data?.sessionIssued && exchanged.data.user) {
          const restoredUser = Object.assign({}, exchanged.data.user, {
            authSource: 'firebase',
            loginSessionId: preservedLoginSessionId,
          });
          setSessionUser(restoredUser);
          return restoredUser;
        }
      }
    }

    const srvSess = await callServerDb('auth/session', { method: 'GET', cache: 'no-store' });
    if (srvSess.ok && srvSess.res.ok && srvSess.data?.authenticated && srvSess.data.user) {
      const dbUser = Object.assign({}, srvSess.data.user, {
        loginSessionId: preservedLoginSessionId,
      });
      setSessionUser(dbUser);
      return dbUser;
    }

    setSessionUser(null);
    return null;
  }

  async function ensureActiveSessionUser(db, options = {}) {
    if (!options.forceRefresh) {
      const cached = getSessionUser(db);
      if (cached) return cached;
    }
    if (sessionHydrationPromise) {
      return await sessionHydrationPromise;
    }
    sessionHydrationPromise = hydrateSessionUserFromCloud(db).finally(() => {
      sessionHydrationPromise = null;
    });
    return await sessionHydrationPromise;
  }

  function purgeLegacyMirror() {
    try {
      localStorage.removeItem(DRIVER_DB_KEY);
    } catch (e) {
      // ignore storage errors
    }
  }
  purgeLegacyMirror();

  function createEmptyDb() {
    return {
      users: [],
      login_history: [],
      password_resets: [],
      specimen_signatures: {},
      signature_change_requests: [],
      audit_logs: [],
      requisitions: [],
      aocs: [],
      purchase_orders: [],
      warehouse_deliveries: [],
      notifications: [],
    };
  }

  async function syncDocToFirestore() {
    // Legacy REST sync replaced by authenticated Firebase Modular SDK (js/firebase-sdk-bridge.js)
    return false;
  }

  /* --------------------------------------------------------------------------
   * In-Memory Runtime Collection Cache (NO localStorage DB Persistence)
   * Authoritative source of truth is Firebase Auth + Cloud Firestore.
   * ----------------------------------------------------------------------- */
  function readDb() {
    purgeLegacyMirror();
    if (!memoryDb || typeof memoryDb !== 'object') {
      memoryDb = createEmptyDb();
    }
    const db = memoryDb;
    if (!Array.isArray(db.users)) db.users = [];
    if (!Array.isArray(db.login_history)) db.login_history = [];
    if (!Array.isArray(db.password_resets)) db.password_resets = [];
    if (!Array.isArray(db.notifications)) db.notifications = [];
    return db;
  }

  function saveDb(db) {
    if (db && typeof db === 'object') {
      memoryDb = db;
    }
    purgeLegacyMirror();
  }

  function getSessionUser(db) {
    try {
      const sess = memorySessionUser;
      if (!sess || !sess.email) return null;
      const fresh = db.users.find((u) => String(u.email).toLowerCase() === String(sess.email).toLowerCase());
      if (fresh) {
        if (fresh.status !== 'active' || !String(fresh.role || '').trim()) {
          return null;
        }
        const freshRoles = Array.isArray(fresh.roles) && fresh.roles.length
          ? fresh.roles.slice()
          : [fresh.role, fresh.secondary_role].filter((x) => x && String(x).trim());
        return {
          id: Number(fresh.id),
          uid: fresh.uid || sess.uid || null,
          full_name: fresh.full_name,
          email: fresh.email,
          department: fresh.department,
          gender: fresh.gender || 'male',
          role: fresh.role,
          secondary_role: fresh.secondary_role || '',
          roles: freshRoles,
          status: fresh.status,
          avatarDataUrl: fresh.avatar_url || sess.avatarDataUrl || null,
          loginSessionId: sess.loginSessionId || undefined,
        };
      }
      if (sess.status === 'active' && String(sess.role || '').trim()) {
        const sessRoles = Array.isArray(sess.roles) && sess.roles.length
          ? sess.roles.slice()
          : [sess.role, sess.secondary_role].filter((x) => x && String(x).trim());
        return {
          id: Number(sess.id) || Date.now(),
          uid: sess.uid || null,
          full_name: sess.full_name || sess.name || sess.email,
          email: sess.email,
          department: sess.department || 'Administration',
          gender: sess.gender || 'male',
          role: sess.role,
          secondary_role: sess.secondary_role || '',
          roles: sessRoles,
          status: sess.status,
          avatarDataUrl: sess.avatarDataUrl || null,
          loginSessionId: sess.loginSessionId || undefined,
        };
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  function setSessionUser(user) {
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(CURRENT_USER_KEY);
    } catch (_e) {
      // ignore
    }
    if (!user) {
      memorySessionUser = null;
      return;
    }
    let preservedSessionId = user.loginSessionId;
    if (!preservedSessionId) {
      try {
        preservedSessionId = sessionStorage.getItem('leyeco_login_session_id') || undefined;
      } catch (_e) {
        preservedSessionId = undefined;
      }
    }
    if (!preservedSessionId && memorySessionUser) {
      if (String(memorySessionUser.email || '').toLowerCase() === String(user.email || '').toLowerCase() && memorySessionUser.loginSessionId) {
        preservedSessionId = memorySessionUser.loginSessionId;
      }
    }
    memorySessionUser = Object.assign(
      {},
      user,
      { authSource: 'firebase' },
      preservedSessionId ? { loginSessionId: preservedSessionId } : {}
    );
  }

  function buildFullState(db, currentUser) {
    return {
      success: true,
      driver: 'firebase',
      user: currentUser,
      profiles: db.specimen_signatures || {},
      userSignatures: db.user_signatures || {},
      requisitions: db.requisitions || [],
      changeRequests: db.signature_change_requests || [],
      sigHistory: db.audit_logs || [],
      aocs: db.aocs || [],
      purchaseOrders: db.purchase_orders || [],
      archive: db.warehouse_deliveries || [],
      notifications: db.notifications || [],
    };
  }

  function addNotificationRecord(db, targetRole, title, message, type = 'info', ref = '', extra = {}) {
    const item = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      targetRole: targetRole || 'All',
      targetUid: String(extra?.targetUid || ''),
      targetEmail: String(extra?.targetEmail || '').trim().toLowerCase(),
      title,
      message,
      type,
      ref: ref || '',
      timestamp: displayNow(),
      read: false,
      readAt: null,
    };
    db.notifications.unshift(item);
    db.notifications = db.notifications.slice(0, 100);
    syncDocToFirestore('notifications', item.id, item);
    return item;
  }

  function isDriverNotifOwnedByUser(notif, user) {
    if (!notif || !user) return false;
    const uUid = String(user.uid || '').trim();
    const uEmail = String(user.email || '').trim().toLowerCase();
    const uRole = String(user.role || '').trim().toLowerCase();
    const uSec = String(user.secondary_role || '').trim().toLowerCase();
    const isAdmin = uRole === 'admin' || uRole === 'super_admin';

    const nUid = String(notif.targetUid || '').trim();
    const nEmail = String(notif.targetEmail || '').trim().toLowerCase();
    const nRef = String(notif.ref || '').trim().toLowerCase();
    const nRole = String(notif.targetRole || '').trim().toLowerCase();
    const nTitle = String(notif.title || '').trim().toLowerCase();

    if (nUid) {
      return Boolean(uUid && nUid === uUid) || Boolean(uEmail && (nEmail === uEmail || nRef === uEmail));
    }
    if (nEmail) {
      return Boolean(uEmail && nEmail === uEmail);
    }
    if (nRole === 'user' || nTitle.includes('account activated') || nTitle.includes('account approved')) {
      return Boolean(uEmail && nRef && nRef === uEmail);
    }
    if (isAdmin) {
      return nRole === 'admin' || nRole === 'all' || !nRole;
    }
    if (nRole === 'all') return true;
    const matchesRole = (r) => {
      if (!r) return false;
      if (nRole === r) return true;
      if (
        (r === 'bac secretary' || r === 'bac_secretary') &&
        (nRole === 'bac secretary' || nRole === 'bac_secretary')
      ) {
        return true;
      }
      if (r.includes('bac') && nRole.includes('bac')) return true;
      if ((r === 'warehouse section head' || r === 'warehouse head') && (nRole === 'warehouse section head' || nRole === 'warehouse head')) return true;
      if ((r === 'auditor' || r === 'internal auditor') && (nRole === 'auditor' || nRole === 'internal auditor')) return true;
      return false;
    };
    return matchesRole(uRole) || matchesRole(uSec);
  }

  /* --------------------------------------------------------------------------
   * Unified Route Dispatcher (Mirrors php/auth, php/admin, php/api)
   * ----------------------------------------------------------------------- */
  async function handleFetch(route, init) {
    const method = String((init && init.method) || 'GET').toUpperCase();
    const body = parseBody(init);
    const db = readDb();

    // ---- AUTH ROUTES --------------------------------------------------------
    if (route === 'auth/admin_status') {
      const ADMIN_RECREATE_TOKEN_KEY = 'leyeco_admin_recreate_token_v1';
      let localToken = '';
      try {
        localToken = String(
          init?.headers?.['X-Admin-Recovery-Token'] ||
            init?.headers?.['x-admin-recovery-token'] ||
            global.localStorage?.getItem?.(ADMIN_RECREATE_TOKEN_KEY) ||
            ''
        ).trim();
      } catch (_e) {
        localToken = '';
      }

      let cloudHasAdmin = false;
      let cloudKnown = false;
      let cloudRecoveryRequired = false;
      let cloudRecoveryTokenValid = false;
      const sdk = await getCloudSdk();
      if (sdk && typeof sdk.getAdminBootstrapStatus === 'function') {
        const st = await sdk
          .getAdminBootstrapStatus(localToken)
          .catch(() => ({ known: false, adminExists: false, recoveryRequired: false, recoveryTokenValid: false }));
        if (st?.known) {
          cloudKnown = true;
          cloudHasAdmin = Boolean(st.adminExists);
          cloudRecoveryRequired = Boolean(st.recoveryRequired);
          cloudRecoveryTokenValid = Boolean(st.recoveryTokenValid);
        }
      }

      let serverHasAdmin = false;
      let serverKnown = false;
      let serverRecoveryRequired = false;
      let serverRecoveryTokenValid = false;
      if (!cloudHasAdmin) {
        const hdrs = localToken ? { 'X-Admin-Recovery-Token': localToken } : undefined;
        const srv = await callServerDb('auth/admin-status', { method: 'GET', cache: 'no-store', headers: hdrs });
        if (srv.ok && srv.res.ok && srv.data?.success) {
          serverKnown = true;
          serverHasAdmin = Boolean(srv.data.hasDatabaseAdmin);
          serverRecoveryRequired = Boolean(srv.data.recoveryRequired);
          serverRecoveryTokenValid = Boolean(srv.data.recoveryTokenValid);
        }
      }

      // Fail-closed: if neither Firestore nor server confirmed admin status, keep Admin registration blocked
      const hasDatabaseAdmin = cloudKnown || serverKnown ? Boolean(cloudHasAdmin || serverHasAdmin) : true;
      const recoveryRequired = Boolean(!hasDatabaseAdmin && (cloudRecoveryRequired || serverRecoveryRequired));
      const recoveryTokenValid = Boolean(
        recoveryRequired &&
          ((cloudRecoveryRequired && cloudRecoveryTokenValid) ||
            (!cloudRecoveryRequired && serverRecoveryRequired && serverRecoveryTokenValid))
      );
      const canShowAdminRole = Boolean(!hasDatabaseAdmin && (!recoveryRequired || recoveryTokenValid));
      return jsonRes(200, {
        success: true,
        hasDatabaseAdmin,
        recoveryRequired,
        recoveryTokenValid,
        canShowAdminRole,
        serverKnown,
        cloudKnown,
      });
    }

    if (route === 'auth/session') {
      const activeUser = await ensureActiveSessionUser(db, { forceRefresh: true });
      if (activeUser && activeUser.status === 'active' && String(activeUser.role || '').trim()) {
        return jsonRes(200, {
          success: true,
          authenticated: true,
          user: activeUser,
          redirect: global.LeyecoData.roleRedirect(activeUser.role),
        });
      }
      setSessionUser(null);
      return jsonRes(200, { success: true, authenticated: false, user: null, redirect: '../auth/index.html' });
    }

    if (route === 'auth/login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const sdk = await getCloudSdk();
      if (sdk && typeof sdk.signInWithEmailPassword === 'function') {
        const fbRes = await sdk.signInWithEmailPassword(email, password);
        if (fbRes?.ok && fbRes.user) {
          const sessionUser = Object.assign({}, fbRes.user, {
            authSource: 'firebase',
            loginGreetingMode: fbRes.user.loginGreetingMode || 'none',
          });
          setSessionUser(sessionUser);
          return jsonRes(200, {
            success: true,
            message: 'Login successful.',
            loginGreetingMode: sessionUser.loginGreetingMode,
            user: sessionUser,
            redirect: fbRes.redirect || global.LeyecoData.roleRedirect(sessionUser.role),
          });
        }
        // Fallback to server DB login for accounts created via email + password
        if (true) {
          const srvLogin = await callServerDb('auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
            body: JSON.stringify({ email, password }),
          });
          if (srvLogin.ok && srvLogin.res.ok && srvLogin.data?.success && srvLogin.data?.user) {
            const srvUser = Object.assign({}, srvLogin.data.user, {
              authSource: 'server',
              loginGreetingMode: srvLogin.data.loginGreetingMode || 'none',
            });
            setSessionUser(srvUser);
            return jsonRes(200, {
              success: true,
              message: srvLogin.data.message || 'Login successful.',
              loginGreetingMode: srvUser.loginGreetingMode,
              user: srvUser,
              redirect: srvLogin.data.redirect || global.LeyecoData.roleRedirect(srvUser.role),
            });
          }
          if (srvLogin.ok && srvLogin.status === 403 && srvLogin.data?.error) {
            return jsonRes(403, srvLogin.data);
          }
        }
        if (fbRes?.providerDisabled) {
          return jsonRes(403, {
            success: false,
            providerDisabled: true,
            error: fbRes.error,
          });
        }
        if (fbRes?.emailUnverified || fbRes?.notRegistered) {
          return jsonRes(403, {
            success: false,
            error: fbRes.error,
          });
        }
        return jsonRes(401, {
          success: false,
          error: fbRes?.error || 'Invalid email or password.',
        });
      }

      const srvLoginDirect = await callServerDb('auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
        body: JSON.stringify({ email, password }),
      });
      if (srvLoginDirect.ok) {
        if (srvLoginDirect.res.ok && srvLoginDirect.data?.success && srvLoginDirect.data?.user) {
          setSessionUser(srvLoginDirect.data.user);
        }
        return jsonRes(srvLoginDirect.status, srvLoginDirect.data);
      }

      return jsonRes(503, {
        success: false,
        error: 'Firebase Authentication is unavailable right now. Please refresh and try again.',
      });
    }

    if (route === 'auth/send_reg_code') {
      const srvSend = await callServerDb('auth/send-reg-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(body.email || '').trim().toLowerCase() }),
      });
      if (srvSend.ok) {
        return jsonRes(srvSend.status, srvSend.data);
      }
      return jsonRes(503, {
        success: false,
        fallbackRetry: true,
        error: 'Unable to reach the email verification server. Please check that the server is running and try again.',
      });
    }

    if (route === 'auth/verify_reg_code') {
      const srvVerify = await callServerDb('auth/verify-reg-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: String(body.email || '').trim().toLowerCase(),
          code: String(body.code || '').trim(),
        }),
      });
      if (srvVerify.ok) {
        return jsonRes(srvVerify.status, srvVerify.data);
      }
      return jsonRes(503, {
        success: false,
        fallbackRetry: true,
        error: 'Unable to reach the email verification server. Please try again.',
      });
    }

    if (route === 'auth/register') {
      const srvReg = await callServerDb('auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (srvReg.ok) {
        if (srvReg.res.ok && srvReg.data?.success && srvReg.data?.user && srvReg.data.user.status === 'active') {
          setSessionUser(Object.assign({}, srvReg.data.user, { authSource: 'server' }));
        }
        return jsonRes(srvReg.status, srvReg.data);
      }
      return jsonRes(503, {
        success: false,
        fallbackRetry: true,
        error: 'Registration service is temporarily unavailable. Please try again.',
      });
    }

    if (route === 'auth/google_login') {
      const sdk = await getCloudSdk();
      if (!sdk || typeof sdk.signInWithGoogle !== 'function') {
        return jsonRes(503, { success: false, error: 'Firebase Google Sign-In is unavailable. Please refresh and try again.' });
      }
      const res = await sdk.signInWithGoogle();
      if (res?.ok && res.user) {
        setSessionUser(res.user);
        return jsonRes(200, {
          success: true,
          user: res.user,
          redirect: res.redirect || global.LeyecoData.roleRedirect(res.user.role),
        });
      }
      return jsonRes(401, {
        success: false,
        error: res?.error || 'Google Sign-In failed.',
      });
    }

    if (route === 'auth/social_login') {
      return jsonRes(400, {
        success: false,
        error: 'Please use Continue with Google or Create Account via Firebase.',
      });
    }

    if (route === 'auth/logout') {
      const skipFb = Boolean(body && body.skipFirebaseSignOut);
      const tasks = [callServerDb('auth/logout', { method: 'POST' }).catch(() => {})];
      if (!skipFb) {
        tasks.push(
          getCloudSdk()
            .then((sdk) => (sdk ? sdk.signOutFirebase().catch(() => {}) : undefined))
            .catch(() => {})
        );
      }
      await Promise.all(tasks);
      setSessionUser(null);
      purgeLegacyMirror();
      return jsonRes(200, { success: true });
    }

    if (route === 'auth/record_login_event') {
      const targetEmail = String(body.email || '').trim().toLowerCase();
      const reqMethod = String(body.method || 'Signature Verified');
      const reqStatus = String(body.status || 'Verified');
      const histItem = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        full_name: String(body.full_name || '').trim() || String(body.email || ''),
        email: targetEmail,
        role: String(body.role || '').trim(),
        department: String(body.department || '').trim(),
        method: reqMethod,
        status: reqStatus,
        timestamp: displayNow(),
      };
      const sdk = await getCloudSdk();
      if (!body.skipCloudWrite && sdk && sdk.isSignedIn() && typeof sdk.recordLoginEvent === 'function') {
        sdk.recordLoginEvent(histItem).catch(() => {});
      }
      const srvEvt = await callServerDb('auth/login-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (srvEvt.ok) {
        return jsonRes(srvEvt.status, srvEvt.data);
      }
      return jsonRes(200, {
        success: true,
        signatureActivationMode: reqMethod.toLowerCase().includes('initial signature') ? 'first_activation' : 'none',
      });
    }

    if (route === 'auth/login_history') {
      const sdk = await getCloudSdk();
      if (sdk && sdk.isSignedIn() && typeof sdk.fetchAllUsers === 'function' && typeof sdk.fetchLoginHistory === 'function') {
        const [users, history] = await Promise.all([
          sdk.fetchAllUsers().catch(() => []),
          sdk.fetchLoginHistory(200).catch(() => []),
        ]);
        const activeAccounts = (Array.isArray(users) ? users : [])
          .filter((u) => u && u.status === 'active' && String(u.role || '').trim() !== '')
          .map((u) => ({
            id: u.id,
            full_name: u.full_name,
            email: u.email,
            department: u.department,
            gender: u.gender || 'male',
            role: u.role,
            status: u.status,
            history: (Array.isArray(history) ? history : [])
              .filter((h) => String(h.email || '').toLowerCase() === String(u.email || '').toLowerCase())
              .slice(0, 4),
          }));
        return jsonRes(200, { success: true, accounts: activeAccounts });
      }
      return jsonRes(401, { success: false, accounts: [], error: 'Sign in with an authorized Firebase Admin account to view login history.' });
    }

    if (route === 'auth/check_email_status') {
      const email = String(body.email || '').trim().toLowerCase();
      const sdk = await getCloudSdk();
      if (sdk && sdk.isSignedIn()) {
        const fbEmail = String(sdk.getAuthUser()?.email || '').trim().toLowerCase();
        if (fbEmail && fbEmail === email) {
          const prof = await sdk.fetchCurrentUserProfile().catch(() => null);
          const active = Boolean(prof && prof.status === 'active' && String(prof.role || '').trim() !== '');
          return jsonRes(200, { success: true, active });
        }
      }
      const srvChk = await callServerDb('auth/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (srvChk.ok && srvChk.res.ok && srvChk.data?.inDb) {
        return jsonRes(200, { success: true, active: Boolean(srvChk.data.active) });
      }
      return jsonRes(200, { success: true, active: false });
    }

    if (route === 'auth/forgot_password') {
      const email = String(body.email || '').trim().toLowerCase();
      const sdk = await getCloudSdk();
      if (sdk && typeof sdk.sendFirebasePasswordReset === 'function') {
        const res = await sdk.sendFirebasePasswordReset(email);
        if (res?.ok) {
          return jsonRes(200, {
            success: true,
            firebaseResetLinkSent: true,
            mail_sent: true,
            message: res.message,
          });
        }
        return jsonRes(res?.providerDisabled ? 403 : 400, {
          success: false,
          providerDisabled: Boolean(res?.providerDisabled),
          error: res?.error || 'Unable to send Firebase password reset email.',
        });
      }
      return jsonRes(503, {
        success: false,
        error: 'Firebase Authentication is unavailable right now. Please refresh and try again.',
      });
    }

    if (route === 'auth/reset_password') {
      return jsonRes(400, {
        success: false,
        error: 'Password resets are handled directly via the Firebase password reset link sent to your email inbox.',
      });
    }

    // ---- AUTHENTICATED SESSION CHECK FOR ADMIN & WORKFLOW ROUTES -----------
    let currentUser = getSessionUser(db);
    if (!currentUser) {
      currentUser = await ensureActiveSessionUser(db);
    }
    if (!currentUser) {
      return jsonRes(401, {
        success: false,
        authenticated: false,
        error: 'Session expired or not signed in.',
        redirect: '../auth/index.html?auth=required',
      });
    }

    if (route === 'auth/profile') {
      const action = String(body.action || '');
      const sdk = await getCloudSdk();

      if (action === 'delete_account') {
        const targetEmail = String(currentUser.email || '').trim().toLowerCase();
        const targetId = Number(currentUser.id);
        const targetUid = String(currentUser.uid || '').trim();
        const deletedRoleLower = String(currentUser.role || '').trim().toLowerCase();
        const isSelfDeletingAdmin = deletedRoleLower === 'admin' || deletedRoleLower === 'super_admin';

        // If Admin deletes their own account, generate a one-time recovery token bound to THIS device only
        let recoveryTokenRaw = '';
        let recoveryTokenHash = '';
        if (isSelfDeletingAdmin && global.crypto?.getRandomValues && global.crypto?.subtle) {
          try {
            const bytes = new Uint8Array(32);
            global.crypto.getRandomValues(bytes);
            recoveryTokenRaw = Array.from(bytes)
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
            const enc = new TextEncoder().encode(recoveryTokenRaw);
            const digest = await global.crypto.subtle.digest('SHA-256', enc);
            recoveryTokenHash = Array.from(new Uint8Array(digest))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
            global.localStorage?.setItem?.('leyeco_admin_recreate_token_v1', recoveryTokenRaw);
          } catch (_e) {
            recoveryTokenRaw = '';
            recoveryTokenHash = '';
          }
        }

        // 1. Delete from Server Accounts DB (sessions, resets, login history, user record)
        await callServerDb('auth/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'delete_account',
            admin_recreate_token_hash: recoveryTokenHash || undefined,
          }),
        }).catch(() => {});

        // 2. Delete all matching records from local mirror DB (users, login history, resets, signatures)
        db.users = (db.users || []).filter((x) => {
          const sameId = Number.isFinite(targetId) && Number(x?.id) === targetId;
          const sameEmail = targetEmail && String(x?.email || '').trim().toLowerCase() === targetEmail;
          const sameUid = targetUid && String(x?.uid || '').trim() === targetUid;
          return !sameId && !sameEmail && !sameUid;
        });
        if (Array.isArray(db.login_history) && targetEmail) {
          db.login_history = db.login_history.filter(
            (h) => String(h?.email || '').trim().toLowerCase() !== targetEmail
          );
        }
        if (Array.isArray(db.password_resets) && targetEmail) {
          db.password_resets = db.password_resets.filter(
            (r) => String(r?.email || '').trim().toLowerCase() !== targetEmail
          );
        }
        if (db.user_signatures && typeof db.user_signatures === 'object') {
          Object.keys(db.user_signatures).forEach((k) => {
            const entry = db.user_signatures[k];
            const keyLower = String(k || '').trim().toLowerCase();
            const entryEmail = String(entry?.email || '').trim().toLowerCase();
            const entryUid = String(entry?.uid || '').trim();
            if (
              (targetEmail && (keyLower === targetEmail || entryEmail === targetEmail)) ||
              (targetUid && (k === targetUid || entryUid === targetUid))
            ) {
              delete db.user_signatures[k];
            }
          });
        }
        const targetNameLower = String(currentUser.full_name || '').trim().toLowerCase();
        if (Array.isArray(db.drafts)) {
          db.drafts = db.drafts.filter((d) => String(d?.ownerUid || '').trim() !== targetUid);
        }
        if (Array.isArray(db.notifications)) {
          db.notifications = db.notifications.filter((n) => {
            const nUid = String(n?.targetUid || '').trim();
            const cUid = String(n?.createdByUid || '').trim();
            const nRef = String(n?.ref || '').trim().toLowerCase();
            return (
              (!targetUid || (nUid !== targetUid && cUid !== targetUid)) &&
              (!targetEmail || nRef !== targetEmail)
            );
          });
        }
        if (Array.isArray(db.audit_logs)) {
          db.audit_logs = db.audit_logs.filter((h) => {
            const hUid = String(h?.ownerUid || '').trim();
            const hEm = String(h?.ownerEmail || h?.email || '').trim().toLowerCase();
            return (!targetUid || hUid !== targetUid) && (!targetEmail || hEm !== targetEmail);
          });
        }
        if (Array.isArray(db.signature_change_requests)) {
          db.signature_change_requests = db.signature_change_requests.filter((cr) => {
            const cUid = String(cr?.ownerUid || '').trim();
            const cEm = String(cr?.ownerEmail || cr?.email || '').trim().toLowerCase();
            return (!targetUid || cUid !== targetUid) && (!targetEmail || cEm !== targetEmail);
          });
        }
        if (Array.isArray(db.requisitions)) {
          db.requisitions = db.requisitions.filter(
            (r) => String(r?.ownerUid || '').trim() !== targetUid
          );
        }
        if (Array.isArray(db.purchase_orders)) {
          db.purchase_orders = db.purchase_orders.filter((p) => {
            const rUid = String(p?.reqOwnerUid || '').trim();
            const oUid = String(p?.ownerUid || '').trim();
            return rUid !== targetUid && !(oUid === targetUid && !rUid);
          });
        }
        if (Array.isArray(db.aocs)) {
          db.aocs = db.aocs.filter((a) => {
            const rUid = String(a?.reqOwnerUid || '').trim();
            const oUid = String(a?.ownerUid || '').trim();
            return rUid !== targetUid && !(oUid === targetUid && !rUid);
          });
        }
        if (db.specimen_signatures && typeof db.specimen_signatures === 'object' && targetNameLower) {
          Object.keys(db.specimen_signatures).forEach((k) => {
            if (String(db.specimen_signatures[k]?.fullName || '').trim().toLowerCase() === targetNameLower) {
              delete db.specimen_signatures[k];
            }
          });
        }
        saveDb(db);

        // 3. Delete from Cloud Firestore (users/{uid}, user_signatures/{uid}, direct notifications) AND Firebase Auth
        let cloudDeleteResult = null;
        if (sdk && sdk.isSignedIn()) {
          const fbAuthUser = sdk.getAuthUser?.();
          const fbEmail = String(fbAuthUser?.email || '').trim().toLowerCase();
          const fbUid = String(fbAuthUser?.uid || '').trim();
          const matchesSignedInFirebaseUser =
            (!targetEmail || fbEmail === targetEmail) || (targetUid && fbUid === targetUid);
          if (matchesSignedInFirebaseUser) {
            cloudDeleteResult = await sdk
              .deleteOwnUser({ isAdmin: isSelfDeletingAdmin, recoveryTokenHash })
              .catch(() => null);
          }
          await sdk.signOutFirebase().catch(() => {});
        }

        setSessionUser(null);
        return jsonRes(200, {
          success: true,
          deletedFirestore: Boolean(cloudDeleteResult?.deletedFirestore),
          deletedAuth: Boolean(cloudDeleteResult?.deletedAuth),
          redirect: '../auth/index.html',
          message: 'Account and all associated records permanently removed.',
        });
      }

      if (currentUser.dbBacked) {
        const srvProf = await callServerDb('auth/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (srvProf.ok) {
          if (srvProf.res.ok && srvProf.data?.success && srvProf.data.user) {
            setSessionUser(Object.assign({}, currentUser, srvProf.data.user));
          }
          return jsonRes(srvProf.status, srvProf.data);
        }
      }

      if (action === 'upload_avatar' || action === 'delete_avatar') {
        const nextAvatarUrl = action === 'delete_avatar' ? null : (body.avatar_data_url || null);
        if (!sdk || !sdk.isSignedIn() || typeof sdk.updateOwnProfile !== 'function') {
          return jsonRes(503, {
            success: false,
            error: 'Firebase session is required to update profile picture in Cloud Firestore.',
          });
        }
        try {
          await sdk.updateOwnProfile({ avatarUrl: nextAvatarUrl || '' });
        } catch (err) {
          return jsonRes(500, {
            success: false,
            error: err?.message || 'Failed to update profile picture in Cloud Firestore.',
          });
        }
        const u = db.users.find((x) => String(x.email).toLowerCase() === String(currentUser.email).toLowerCase());
        if (u) {
          u.avatar_url = nextAvatarUrl;
          saveDb(db);
        }
        currentUser.avatarDataUrl = nextAvatarUrl;
        setSessionUser(currentUser);
        return jsonRes(200, {
          success: true,
          user: currentUser,
          message: nextAvatarUrl ? 'Profile picture saved.' : 'Profile picture deleted.',
        });
      }
      return jsonRes(400, { success: false, error: 'Unsupported profile action.' });
    }

    // ---- ADMIN ROUTES (STRICTLY CLOUD FIRESTORE AUTHORITATIVE) --------------
    if (route === 'admin/get_users') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.fetchAllUsers !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to load the user directory from Cloud Firestore. Please sign in again.',
        });
      }
      try {
        const cloudUsers = await sdk.fetchAllUsers();
        if (!Array.isArray(cloudUsers)) {
          return jsonRes(500, {
            success: false,
            error: 'Unable to load users from Cloud Firestore. Please check your connection and Firestore permissions.',
          });
        }
        lastMergedAdminUsers = cloudUsers.slice();
        return jsonRes(200, { success: true, source: 'firestore', users: cloudUsers });
      } catch (err) {
        console.error('Firestore users fetch failed:', err);
        return jsonRes(500, {
          success: false,
          error: err?.message || 'Unable to load users from Cloud Firestore.',
        });
      }
    }

    async function resolveAdminTargetUser(payload, sdk) {
      const targetUid = String(payload?.uid || '').trim();
      const targetEmail = String(payload?.email || '').trim().toLowerCase();
      const targetId = payload?.user_id;
      const matches = (x) => {
        if (!x) return false;
        if (targetUid && x.uid && String(x.uid) === targetUid) return true;
        if (targetEmail && x.email && String(x.email).trim().toLowerCase() === targetEmail) return true;
        if (targetId !== undefined && targetId !== null && String(targetId) !== '') {
          if (String(x.id) === String(targetId) || Number(x.id) === Number(targetId)) return true;
        }
        return false;
      };

      if (sdk && sdk.isSignedIn() && typeof sdk.fetchAllUsers === 'function') {
        try {
          const freshCloud = await sdk.fetchAllUsers();
          if (Array.isArray(freshCloud)) {
            lastMergedAdminUsers = freshCloud.slice();
            return freshCloud.find(matches) || null;
          }
        } catch (_err) {
          // fall through to cached Firestore list from this tab
        }
      }
      return lastMergedAdminUsers.find(matches) || null;
    }

    if (route === 'admin/login_history') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.fetchLoginHistory !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to load login history from Cloud Firestore.',
        });
      }
      try {
        const cloudHist = await sdk.fetchLoginHistory();
        const deduped = [];
        const seen = new Set();
        (Array.isArray(cloudHist) ? cloudHist : []).forEach((lh) => {
          if (!lh || (!lh.email && !lh.full_name)) return;
          const k = `${String(lh.email || '').trim().toLowerCase()}|${String(lh.timestamp || '').trim()}|${String(lh.method || '').trim()}`;
          if (seen.has(k)) return;
          seen.add(k);
          deduped.push(lh);
        });
        deduped.sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
        return jsonRes(200, { success: true, source: 'firestore', history: deduped.slice(0, 300) });
      } catch (err) {
        console.error('Firestore login history fetch failed:', err);
        return jsonRes(500, {
          success: false,
          error: err?.message || 'Unable to load login history from Cloud Firestore.',
        });
      }
    }

    if (route === 'admin/delete_login_history') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteLoginHistoryEvent !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete login history from Cloud Firestore.',
        });
      }
      const targetId = Number(body.id ?? body.numericId);
      const targetDocId = String(body.docId || body.eventId || '').trim();
      const targetEmail = String(body.email || '').trim().toLowerCase();
      const targetTs = String(body.timestamp || '').trim();
      const targetMethod = String(body.method || '').trim().toLowerCase();

      const deletedCloud = await sdk.deleteLoginHistoryEvent({
        id: targetId,
        docId: targetDocId,
        eventId: String(body.eventId || '').trim(),
        email: targetEmail,
        timestamp: targetTs,
        method: body.method || '',
      });
      if (!deletedCloud) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete login history record from Cloud Firestore.',
        });
      }

      if (Array.isArray(db.login_history)) {
        db.login_history = db.login_history.filter((h) => {
          if (!h) return false;
          const hDocId = String(h.docId || h.eventId || '').trim();
          if (targetDocId && hDocId && hDocId === targetDocId) return false;
          if (Number.isFinite(targetId) && targetId > 0 && Number(h.id) === targetId) return false;
          const hEm = String(h.email || '').trim().toLowerCase();
          const hTs = String(h.timestamp || h.created_at || '').trim();
          const hMethod = String(h.method || '').trim().toLowerCase();
          if (targetEmail && targetTs && hEm === targetEmail && hTs === targetTs && (!targetMethod || hMethod === targetMethod)) {
            return false;
          }
          return true;
        });
        saveDb(db);
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-login-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            idToken: idToken || '',
            id: Number.isFinite(targetId) ? targetId : undefined,
            docId: targetDocId,
            eventId: String(body.eventId || '').trim(),
            email: targetEmail,
            timestamp: targetTs,
            method: body.method || '',
          }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, message: 'Login history entry deleted.' });
    }

    if (route === 'admin/delete_requisition') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteRequisitionByAdmin !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete requisitions from Cloud Firestore.',
        });
      }
      const targetId = Number(body.id ?? body.numericId);
      const targetDocId = String(body.docId || body.reqId || '').trim();
      const targetRfNo = String(body.rf_control_no || body.rfControlNo || '').trim();

      const deletedCloud = await sdk.deleteRequisitionByAdmin({
        id: targetId,
        docId: targetDocId,
        reqId: String(body.reqId || '').trim(),
        rf_control_no: targetRfNo,
      });
      if (!deletedCloud) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete requisition from Cloud Firestore.',
        });
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-requisition', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            idToken: idToken || '',
            id: Number.isFinite(targetId) ? targetId : undefined,
            docId: targetDocId,
            reqId: String(body.reqId || '').trim(),
            rf_control_no: targetRfNo,
          }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, message: 'Requisition deleted.' });
    }

    if (route === 'admin/delete_login_history_batch') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteLoginHistoryBatch !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete login history from Cloud Firestore.',
        });
      }
      const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
      if (!items.length) {
        return jsonRes(400, { success: false, error: 'No login history records selected.' });
      }
      const result = await sdk.deleteLoginHistoryBatch(items);
      if (!result?.ok) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete selected login history records from Cloud Firestore.',
        });
      }

      if (Array.isArray(db.login_history)) {
        const matchEntry = (h) => items.some((target) => {
          const targetId = Number(target.id ?? target.numericId);
          const targetDocId = String(target.docId || target.eventId || '').trim();
          const targetEmail = String(target.email || '').trim().toLowerCase();
          const targetTs = String(target.timestamp || '').trim();
          const targetMethod = String(target.method || '').trim().toLowerCase();
          const hDocId = String(h?.docId || h?.eventId || '').trim();
          if (targetDocId && hDocId && hDocId === targetDocId) return true;
          if (Number.isFinite(targetId) && targetId > 0 && Number(h?.id) === targetId) return true;
          const hEm = String(h?.email || '').trim().toLowerCase();
          const hTs = String(h?.timestamp || h?.created_at || '').trim();
          const hMethod = String(h?.method || '').trim().toLowerCase();
          return Boolean(targetEmail && targetTs && hEm === targetEmail && hTs === targetTs && (!targetMethod || hMethod === targetMethod));
        });
        db.login_history = db.login_history.filter((h) => h && !matchEntry(h));
        saveDb(db);
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-login-history-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken: idToken || '', items }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, deleted: result.deleted, message: `Deleted ${result.deleted} login record(s).` });
    }

    if (route === 'admin/delete_requisitions_batch') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteRequisitionsByAdminBatch !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete requisitions from Cloud Firestore.',
        });
      }
      const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
      if (!items.length) {
        return jsonRes(400, { success: false, error: 'No requisitions selected.' });
      }
      const result = await sdk.deleteRequisitionsByAdminBatch(items);
      if (!result?.ok) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete selected requisitions from Cloud Firestore.',
        });
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-requisitions-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken: idToken || '', items }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, deleted: result.deleted, message: `Deleted ${result.deleted} requisition(s).` });
    }

    if (route === 'admin/delete_users_batch') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.adminDeleteUsersBatch !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete accounts in Cloud Firestore.',
        });
      }
      const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
      if (!items.length) {
        return jsonRes(400, { success: false, error: 'No accounts selected.' });
      }

      const authUid = String(sdk.getAuthUser()?.uid || '').trim();
      const curEmail = String(currentUser.email || '').trim().toLowerCase();
      const BOOTSTRAP_ADMIN_EMAIL = 'jaspernarido75@gmail.com';
      let cloudList = [];
      try {
        cloudList = (await sdk.fetchAllUsers()) || [];
        if (cloudList.length) lastMergedAdminUsers = cloudList.slice();
      } catch (_e) {
        cloudList = lastMergedAdminUsers.slice();
      }

      const targets = [];
      let skippedProtected = 0;
      items.forEach((it) => {
        const rawUid = String(it.uid || '').trim();
        const rawEmail = String(it.email || '').trim().toLowerCase();
        const matched =
          cloudList.find(
            (u) =>
              (rawUid && u?.uid && String(u.uid) === rawUid) ||
              (rawEmail && u?.email && String(u.email).trim().toLowerCase() === rawEmail) ||
              (it.user_id !== undefined && String(u?.id) === String(it.user_id))
          ) || null;
        const resolvedUid = rawUid || String(matched?.uid || '').trim();
        const resolvedEmail = rawEmail || String(matched?.email || '').trim().toLowerCase();
        const resolvedName = String(it.full_name || matched?.full_name || resolvedEmail || 'User').trim();
        if (!resolvedUid) return;
        if (
          (authUid && resolvedUid === authUid) ||
          (resolvedEmail && resolvedEmail === curEmail) ||
          resolvedEmail === BOOTSTRAP_ADMIN_EMAIL
        ) {
          skippedProtected += 1;
          return;
        }
        targets.push({
          uid: resolvedUid,
          email: resolvedEmail,
          fullName: resolvedName,
          role: it.role || matched?.role || '',
        });
      });

      if (!targets.length) {
        return jsonRes(400, {
          success: false,
          error: skippedProtected
            ? 'Your own Admin account and the Bootstrap Admin account cannot be deleted.'
            : 'No matching accounts found in Cloud Firestore.',
        });
      }

      const result = await sdk.adminDeleteUsersBatch(targets);
      if (!result?.ok) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete selected accounts from Cloud Firestore.',
        });
      }

      const deletedUids = new Set(targets.map((t) => t.uid).filter(Boolean));
      const deletedEmails = new Set(targets.map((t) => t.email).filter(Boolean));
      const deletedNamesLower = new Set(targets.map((t) => String(t.fullName || '').trim().toLowerCase()).filter(Boolean));

      targets.forEach((t) => {
        if (t.email && typeof sdk.dismissRegistrationNotificationsForEmail === 'function') {
          sdk.dismissRegistrationNotificationsForEmail(t.email).catch(() => {});
        }
      });

      lastMergedAdminUsers = lastMergedAdminUsers.filter(
        (x) => !( (x?.uid && deletedUids.has(String(x.uid))) || (x?.email && deletedEmails.has(String(x.email).trim().toLowerCase())) )
      );
      db.users = (db.users || []).filter(
        (x) => !( (x?.uid && deletedUids.has(String(x.uid).trim())) || (x?.email && deletedEmails.has(String(x.email).trim().toLowerCase())) )
      );
      if (Array.isArray(db.login_history)) {
        db.login_history = db.login_history.filter((h) => {
          const hEmail = String(h?.email || '').trim().toLowerCase();
          const hUid = String(h?.ownerUid || '').trim();
          const hName = String(h?.full_name || '').trim().toLowerCase();
          return !deletedUids.has(hUid) && !deletedEmails.has(hEmail) && !deletedNamesLower.has(hName);
        });
      }
      if (db.user_signatures && typeof db.user_signatures === 'object') {
        Object.keys(db.user_signatures).forEach((k) => {
          const entry = db.user_signatures[k];
          const kLower = String(k || '').trim().toLowerCase();
          const eEmail = String(entry?.email || '').trim().toLowerCase();
          const eUid = String(entry?.uid || '').trim();
          const eName = String(entry?.fullName || '').trim().toLowerCase();
          if (deletedEmails.has(kLower) || deletedEmails.has(eEmail) || deletedUids.has(k) || deletedUids.has(eUid) || deletedNamesLower.has(eName)) {
            delete db.user_signatures[k];
          }
        });
      }
      if (db.specimen_signatures && typeof db.specimen_signatures === 'object') {
        Object.keys(db.specimen_signatures).forEach((k) => {
          const nm = String(db.specimen_signatures[k]?.fullName || '').trim().toLowerCase();
          if (deletedNamesLower.has(nm)) delete db.specimen_signatures[k];
        });
      }
      if (Array.isArray(db.audit_logs)) {
        db.audit_logs = db.audit_logs.filter((h) => {
          const hUid = String(h?.ownerUid || '').trim();
          const hEm = String(h?.ownerEmail || h?.email || '').trim().toLowerCase();
          const hNm = String(h?.approverName || '').trim().toLowerCase();
          return !deletedUids.has(hUid) && !deletedEmails.has(hEm) && !deletedNamesLower.has(hNm);
        });
      }
      if (Array.isArray(db.signature_change_requests)) {
        db.signature_change_requests = db.signature_change_requests.filter((cr) => {
          const cUid = String(cr?.ownerUid || '').trim();
          const cEm = String(cr?.ownerEmail || cr?.email || '').trim().toLowerCase();
          const cNm = String(cr?.approverName || '').trim().toLowerCase();
          return !deletedUids.has(cUid) && !deletedEmails.has(cEm) && !deletedNamesLower.has(cNm);
        });
      }
      saveDb(db);
      try {
        global.LeyecoRequisitionStore?.syncFromServer?.();
      } catch (_e) {
        // ignore store refresh error
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-users-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken: idToken || '', items: targets }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, {
        success: true,
        deleted: result.deleted,
        skippedProtected,
        message: `Deleted ${result.deleted} account(s) from Cloud Firestore.`,
      });
    }

    if (route === 'admin/delete_sig_request') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteSignatureChangeRequest !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete signature requests from Cloud Firestore.',
        });
      }
      const targetId = Number(body.id ?? body.numericId);
      const targetReqId = String(body.requestId || body.docId || '').trim();
      const deletedCloud = await sdk.deleteSignatureChangeRequest({
        id: targetId,
        requestId: targetReqId,
        docId: String(body.docId || '').trim(),
      });
      if (!deletedCloud) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete signature request from Cloud Firestore.',
        });
      }

      if (Array.isArray(db.signature_change_requests)) {
        db.signature_change_requests = db.signature_change_requests.filter((cr) => {
          if (!cr) return false;
          if (Number.isFinite(targetId) && targetId > 0 && Number(cr.id) === targetId) return false;
          if (targetReqId && String(cr.requestId || '').trim() === targetReqId) return false;
          return true;
        });
        saveDb(db);
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-sig-request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            idToken: idToken || '',
            id: Number.isFinite(targetId) ? targetId : undefined,
            requestId: targetReqId,
          }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, message: 'Signature change request deleted.' });
    }

    if (route === 'admin/delete_sig_requests_batch') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteSignatureChangeRequestsBatch !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete signature requests from Cloud Firestore.',
        });
      }
      const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
      if (!items.length) {
        return jsonRes(400, { success: false, error: 'No signature requests selected.' });
      }
      const result = await sdk.deleteSignatureChangeRequestsBatch(items);
      if (!result?.ok) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete selected signature requests from Cloud Firestore.',
        });
      }

      if (Array.isArray(db.signature_change_requests)) {
        const numIds = new Set(items.map((x) => Number(x.id ?? x.numericId)).filter((n) => Number.isFinite(n) && n > 0));
        const reqIds = new Set(items.map((x) => String(x.requestId || x.docId || '').trim()).filter(Boolean));
        db.signature_change_requests = db.signature_change_requests.filter((cr) => {
          if (!cr) return false;
          if (numIds.has(Number(cr.id))) return false;
          if (cr.requestId && reqIds.has(String(cr.requestId).trim())) return false;
          return true;
        });
        saveDb(db);
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-sig-requests-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken: idToken || '', items }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, deleted: result.deleted, message: `Deleted ${result.deleted} signature request(s).` });
    }

    if (route === 'admin/delete_sig_history') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteSignatureHistoryRecord !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete signature records from Cloud Firestore.',
        });
      }
      const deletedCloud = await sdk.deleteSignatureHistoryRecord({
        id: body.id ?? body.numericId,
        historyId: body.historyId || body.docId || '',
        docId: body.docId || '',
        ownerUid: body.ownerUid || body.uid || '',
        roleKey: body.roleKey || body.role || '',
        approverName: body.approverName || body.fullName || '',
        signatureDataUrl: body.signatureDataUrl || '',
        status: body.status || '',
        clearActiveSignature: Boolean(body.clearActiveSignature || body.status === 'Active'),
      });
      if (!deletedCloud) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete signature record from Cloud Firestore.',
        });
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-sig-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify(Object.assign({}, body, { idToken: idToken || '' })),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, message: 'Signature record deleted.' });
    }

    if (route === 'admin/delete_sig_history_batch') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.deleteSignatureHistoryBatch !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete signature records from Cloud Firestore.',
        });
      }
      const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
      if (!items.length) {
        return jsonRes(400, { success: false, error: 'No signature records selected.' });
      }
      const result = await sdk.deleteSignatureHistoryBatch(items);
      if (!result?.ok) {
        return jsonRes(500, {
          success: false,
          error: 'Unable to delete selected signature records from Cloud Firestore.',
        });
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/delete-sig-history-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({ idToken: idToken || '', items }),
        }).catch(() => {});
      }).catch(() => {});

      return jsonRes(200, { success: true, deleted: result.deleted, message: `Deleted ${result.deleted} signature record(s).` });
    }

    if (route === 'admin/approve_user') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.adminUpdateUser !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to update accounts in Cloud Firestore.',
        });
      }
      const resolvedTarget = await resolveAdminTargetUser(body, sdk);
      const targetUid = String(body.uid || resolvedTarget?.uid || '').trim();
      const targetEmail = String(body.email || resolvedTarget?.email || '').trim().toLowerCase();
      const targetName = String(body.full_name || resolvedTarget?.full_name || targetEmail || 'User').trim();
      if (!targetUid) {
        return jsonRes(404, { success: false, error: 'User account was not found in Cloud Firestore.' });
      }
      const nextStatus = String(body.status || resolvedTarget?.status || 'active').trim();
      const nextRole =
        body.role !== undefined && String(body.role).trim() !== ''
          ? String(body.role).trim()
          : String(resolvedTarget?.role || '').trim();
      const rawSecRole =
        body.secondary_role !== undefined
          ? String(body.secondary_role).trim()
          : String(resolvedTarget?.secondary_role || '').trim();
      const nextSecRole = rawSecRole === nextRole ? '' : rawSecRole;

      const rawRolesList = Array.isArray(body.roles)
        ? body.roles
        : Array.isArray(resolvedTarget?.roles)
          ? resolvedTarget.roles
          : [];
      const normFn = typeof sdk.normalizeUserRolesList === 'function' ? sdk.normalizeUserRolesList : null;
      const mergedRoles = normFn
        ? normFn({
            roles: Array.isArray(body.roles)
              ? [nextRole, nextSecRole, ...rawRolesList]
              : [nextRole, nextSecRole, ...rawRolesList.slice(2)],
            allowAdmin: true,
          })
        : [nextRole, nextSecRole, ...rawRolesList].filter((v, i, a) => {
            const s = String(v || '').trim();
            return s && a.findIndex((x) => String(x || '').trim().toLowerCase() === s.toLowerCase()) === i;
          });
      const finalRole = mergedRoles[0] || nextRole;
      const finalSecRole = mergedRoles[1] || (nextSecRole && nextSecRole !== finalRole ? nextSecRole : '');
      const roleSummaryLabel = mergedRoles.length ? mergedRoles.join(' + ') : `${finalRole}${finalSecRole ? ' + ' + finalSecRole : ''}`;
      const nextDept =
        body.department !== undefined && String(body.department).trim() !== ''
          ? String(body.department).trim().slice(0, 120)
          : String(resolvedTarget?.department || '').trim();

      const explicitFullName =
        body.full_name !== undefined || body.fullName !== undefined
          ? String(body.full_name ?? body.fullName ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
          : '';
      try {
        await sdk.adminUpdateUser(targetUid, {
          ...(explicitFullName.length >= 2 ? { full_name: explicitFullName } : {}),
          status: nextStatus,
          role: finalRole || undefined,
          secondary_role: finalSecRole,
          roles: mergedRoles.length ? mergedRoles : undefined,
          department: body.department !== undefined && nextDept ? nextDept : undefined,
          email: targetEmail,
        });
      } catch (err) {
        console.error('Firestore approve_user failed:', err);
        return jsonRes(500, {
          success: false,
          error: `Failed to save account update in Cloud Firestore: ${err?.message || 'Permission or network error.'}`,
        });
      }

      if (nextStatus === 'active' && finalRole) {
        sdk.createNotification({
          targetRole: 'User',
          targetUid,
          targetEmail,
          title: 'Account Activated',
          message: `Administrator activated your account and assigned role ${roleSummaryLabel}.`,
          type: 'info',
          ref: targetEmail,
        }).catch(() => {});
      }
      const lowerNext = nextStatus.toLowerCase();
      if (targetEmail && (lowerNext === 'active' || lowerNext === 'rejected')) {
        const cleanTargetEmail = targetEmail.toLowerCase();
        if (Array.isArray(db.notifications)) {
          db.notifications = db.notifications.filter((n) => {
            if (!n) return false;
            const refLower = String(n.ref || '').trim().toLowerCase();
            const titleLower = String(n.title || '').toLowerCase();
            return !(refLower === cleanTargetEmail && (titleLower.includes('registration') || titleLower.includes('new account')));
          });
          saveDb(db);
        }
        global.LeyecoRequisitionStore?.dismissRegistrationNotificationsLocally?.(cleanTargetEmail);
        if (typeof sdk.dismissRegistrationNotificationsForEmail === 'function') {
          sdk.dismissRegistrationNotificationsForEmail(targetEmail).catch(() => {});
        }
      }

      const updatedUser = Object.assign({}, resolvedTarget || {}, {
        uid: targetUid,
        email: targetEmail,
        full_name: targetName,
        department: nextDept || resolvedTarget?.department || '',
        status: nextStatus,
        role: finalRole,
        secondary_role: finalSecRole,
        roles: mergedRoles,
      });
      const existingIdx = lastMergedAdminUsers.findIndex((x) => x.uid && String(x.uid) === targetUid);
      if (existingIdx >= 0) {
        lastMergedAdminUsers[existingIdx] = Object.assign({}, lastMergedAdminUsers[existingIdx], updatedUser);
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/sync-firestore-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            action: 'upsert',
            idToken: idToken || '',
            uid: targetUid,
            email: targetEmail,
            full_name: targetName,
            department: nextDept || resolvedTarget?.department || '',
            gender: resolvedTarget?.gender || 'male',
            status: nextStatus,
            role: finalRole,
            secondary_role: finalSecRole,
            roles: mergedRoles,
          }),
        }).catch(() => {});
      }).catch(() => {});

      if (targetEmail) {
        const roleLabel = `${nextRole || 'Staff'}${nextSecRole ? ' + ' + nextSecRole : ''}`;
        const note = String(body.note || '').trim();
        if (nextStatus === 'active') {
          dispatchNotificationEmail({
            to: [targetEmail],
            title: 'Account Approved & Activated',
            message: `Hi ${targetName}, your Requisition System account has been approved and activated by the Administrator with the assigned role: ${roleLabel}. You may now sign in to your portal.`,
            ref: targetEmail,
            stage: 'Account Active',
            actions: [{ label: 'Sign In to Portal', url: '/html/auth/index.html', variant: 'approve' }],
          }).catch(() => {});
        } else if (nextStatus === 'rejected') {
          dispatchNotificationEmail({
            to: [targetEmail],
            title: 'Account Registration Update',
            message: `Hi ${targetName}, your account registration was not approved.${note ? ` Reason: ${note}` : ''} Please contact your Administrator if you need assistance.`,
            ref: targetEmail,
            stage: 'Registration Rejected',
            actions: [{ label: 'Open Login Page', url: '/html/auth/index.html', variant: 'neutral' }],
          }).catch(() => {});
        } else if (nextStatus === 'deactivated' || nextStatus === 'inactive') {
          dispatchNotificationEmail({
            to: [targetEmail],
            title: 'Account Status Changed to Deactivated',
            message: `Hi ${targetName}, your Requisition System account has been deactivated by the Administrator. Please contact your Administrator if this was unexpected.`,
            ref: targetEmail,
            stage: 'Account Deactivated',
            actions: [{ label: 'Open Login Page', url: '/html/auth/index.html', variant: 'neutral' }],
          }).catch(() => {});
        }
      }

      return jsonRes(200, {
        success: true,
        source: 'firestore',
        user: updatedUser,
        message: `Updated ${targetName} to '${nextStatus}'${nextRole ? ` (${nextRole})` : ''}.`,
      });
    }

    if (route === 'admin/update_role') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.adminUpdateUser !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to update roles in Cloud Firestore.',
        });
      }
      const resolvedTarget = await resolveAdminTargetUser(body, sdk);
      const targetUid = String(body.uid || resolvedTarget?.uid || '').trim();
      const targetEmail = String(body.email || resolvedTarget?.email || '').trim().toLowerCase();
      const targetName = String(body.full_name || resolvedTarget?.full_name || targetEmail || 'User').trim();
      if (!targetUid) {
        return jsonRes(404, { success: false, error: 'User account was not found in Cloud Firestore.' });
      }
      const nextRole = String(body.role || resolvedTarget?.role || '').trim();
      if (!nextRole) {
        return jsonRes(400, { success: false, error: 'Please select a primary role.' });
      }
      const rawSecRole =
        body.secondary_role !== undefined
          ? String(body.secondary_role).trim()
          : String(resolvedTarget?.secondary_role || '').trim();
      const nextSecRole = rawSecRole === nextRole ? '' : rawSecRole;

      const rawRolesList = Array.isArray(body.roles)
        ? body.roles
        : Array.isArray(resolvedTarget?.roles)
          ? resolvedTarget.roles
          : [];
      const normFn = typeof sdk.normalizeUserRolesList === 'function' ? sdk.normalizeUserRolesList : null;
      const mergedRoles = normFn
        ? normFn({
            roles: Array.isArray(body.roles)
              ? [nextRole, nextSecRole, ...rawRolesList]
              : [nextRole, nextSecRole, ...rawRolesList.slice(2)],
            allowAdmin: true,
          })
        : [nextRole, nextSecRole, ...rawRolesList].filter((v, i, a) => {
            const s = String(v || '').trim();
            return s && a.findIndex((x) => String(x || '').trim().toLowerCase() === s.toLowerCase()) === i;
          });
      const finalRole = mergedRoles[0] || nextRole;
      const finalSecRole = mergedRoles[1] || (nextSecRole && nextSecRole !== finalRole ? nextSecRole : '');
      const prevDept = String(resolvedTarget?.department || '').trim();
      const nextDept =
        body.department !== undefined && String(body.department).trim() !== ''
          ? String(body.department).trim().slice(0, 120)
          : prevDept;
      const deptChanged = Boolean(nextDept && nextDept !== prevDept);
      const prevRolesKey = (Array.isArray(resolvedTarget?.roles) && resolvedTarget.roles.length
        ? resolvedTarget.roles
        : [resolvedTarget?.role, resolvedTarget?.secondary_role].filter(Boolean)
      ).join('|');
      const roleChanged = mergedRoles.join('|') !== prevRolesKey;

      const explicitFullName =
        body.full_name !== undefined || body.fullName !== undefined
          ? String(body.full_name ?? body.fullName ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
          : '';
      try {
        await sdk.adminUpdateUser(targetUid, {
          ...(explicitFullName.length >= 2 ? { full_name: explicitFullName } : {}),
          role: finalRole,
          secondary_role: finalSecRole,
          roles: mergedRoles,
          department: body.department !== undefined && nextDept ? nextDept : undefined,
          email: targetEmail,
        });
      } catch (err) {
        console.error('Firestore update_role failed:', err);
        return jsonRes(500, {
          success: false,
          error: `Failed to save user update in Cloud Firestore: ${err?.message || 'Permission or network error.'}`,
        });
      }

      const roleLabel = mergedRoles.length ? mergedRoles.join(' + ') : `${finalRole}${finalSecRole ? ' + ' + finalSecRole : ''}`;
      const notifTitle = deptChanged && !roleChanged ? 'Department Updated' : 'System Role Updated';
      const notifMsg =
        deptChanged && !roleChanged
          ? `Administrator updated your department assignment to ${nextDept}.`
          : deptChanged
            ? `Administrator updated your assignment to ${roleLabel} (${nextDept}).`
            : `Administrator updated your system role assignment to ${roleLabel}.`;
      sdk.createNotification({
        targetRole: 'User',
        targetUid,
        targetEmail,
        title: notifTitle,
        message: notifMsg,
        type: 'info',
        ref: targetEmail,
      }).catch(() => {});

      const existingIdx = lastMergedAdminUsers.findIndex((x) => x.uid && String(x.uid) === targetUid);
      if (existingIdx >= 0) {
        lastMergedAdminUsers[existingIdx] = Object.assign({}, lastMergedAdminUsers[existingIdx], {
          role: finalRole,
          secondary_role: finalSecRole,
          roles: mergedRoles,
          department: nextDept || lastMergedAdminUsers[existingIdx].department || '',
        });
      }

      sdk.getAuthUser()?.getIdToken?.().then((idToken) => {
        callServerDb('admin/sync-firestore-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            action: 'upsert',
            idToken: idToken || '',
            uid: targetUid,
            email: targetEmail,
            full_name: targetName,
            department: nextDept || resolvedTarget?.department || '',
            status: resolvedTarget?.status || 'active',
            role: finalRole,
            secondary_role: finalSecRole,
            roles: mergedRoles,
          }),
        }).catch(() => {});
      }).catch(() => {});

      if (targetEmail) {
        dispatchNotificationEmail({
          to: [targetEmail],
          title: notifTitle,
          message: `Hi ${targetName}, ${notifMsg}`,
          ref: targetEmail,
          stage: deptChanged && !roleChanged ? 'Department Assignment' : 'Role Assignment',
          actions: [{ label: 'Sign In to Portal', url: '/html/auth/index.html', variant: 'primary' }],
        }).catch(() => {});
      }

      const resultMessage =
        deptChanged && !roleChanged
          ? `Updated ${targetName} department to ${nextDept}.`
          : deptChanged
            ? `Updated ${targetName} (${roleLabel} • ${nextDept}).`
            : `Updated ${targetName} role to ${roleLabel}.`;

      return jsonRes(200, {
        success: true,
        source: 'firestore',
        message: resultMessage,
      });
    }

    if (route === 'admin/delete_user') {
      if (!isSessionAdmin(currentUser)) {
        return jsonRes(403, { success: false, authorized: false, redirect: global.LeyecoData.roleRedirect(currentUser.role) });
      }
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn() || typeof sdk.adminDeleteUser !== 'function') {
        return jsonRes(503, {
          success: false,
          error: 'Firebase session is required to delete accounts in Cloud Firestore.',
        });
      }
      const resolvedTarget = await resolveAdminTargetUser(body, sdk);
      const targetUid = String(body.uid || resolvedTarget?.uid || '').trim();
      const targetEmail = String(body.email || resolvedTarget?.email || '').trim().toLowerCase();
      const targetName = String(body.full_name || resolvedTarget?.full_name || targetEmail || 'User').trim();
      const targetNameLower = String(body.full_name || resolvedTarget?.full_name || '').trim().toLowerCase();
      if (!targetUid) {
        return jsonRes(404, { success: false, error: 'User account was not found in Cloud Firestore.' });
      }
      const authUid = String(sdk.getAuthUser()?.uid || '').trim();
      if (
        (authUid && targetUid === authUid) ||
        (targetEmail && targetEmail === String(currentUser.email || '').trim().toLowerCase()) ||
        (targetEmail && targetEmail === 'jaspernarido75@gmail.com')
      ) {
        return jsonRes(400, { success: false, error: 'You cannot delete your own active Admin account or the Bootstrap Admin account.' });
      }

      try {
        const deleted = await sdk.adminDeleteUser(targetUid, {
          email: targetEmail,
          fullName: body.full_name || resolvedTarget?.full_name || '',
          role: resolvedTarget?.role || body.role || '',
        });
        if (!deleted) {
          return jsonRes(500, { success: false, error: 'Unable to delete account from Cloud Firestore.' });
        }
      } catch (err) {
        console.error('Firestore delete_user failed:', err);
        return jsonRes(500, {
          success: false,
          error: `Failed to delete account from Cloud Firestore: ${err?.message || 'Permission or network error.'}`,
        });
      }

      if (targetEmail && typeof sdk.dismissRegistrationNotificationsForEmail === 'function') {
        sdk.dismissRegistrationNotificationsForEmail(targetEmail).catch(() => {});
      }
      lastMergedAdminUsers = lastMergedAdminUsers.filter(
        (x) =>
          !(
            (targetUid && x.uid && String(x.uid) === targetUid) ||
            (targetEmail && String(x.email || '').toLowerCase() === targetEmail)
          )
      );

      db.users = (db.users || []).filter(
        (x) =>
          !(
            (targetUid && String(x?.uid || '').trim() === targetUid) ||
            (targetEmail && String(x?.email || '').trim().toLowerCase() === targetEmail)
          )
      );
      if (Array.isArray(db.login_history)) {
        db.login_history = db.login_history.filter((h) => {
          const hEmail = String(h?.email || '').trim().toLowerCase();
          const hUid = String(h?.ownerUid || '').trim();
          const hName = String(h?.full_name || '').trim().toLowerCase();
          return (
            (!targetUid || hUid !== targetUid) &&
            (!targetEmail || hEmail !== targetEmail) &&
            (!targetNameLower || hName !== targetNameLower)
          );
        });
      }
      if (db.user_signatures && typeof db.user_signatures === 'object') {
        Object.keys(db.user_signatures).forEach((k) => {
          const entry = db.user_signatures[k];
          const kLower = String(k || '').trim().toLowerCase();
          const eEmail = String(entry?.email || '').trim().toLowerCase();
          const eUid = String(entry?.uid || '').trim();
          const eName = String(entry?.fullName || '').trim().toLowerCase();
          if (
            (targetEmail && (kLower === targetEmail || eEmail === targetEmail)) ||
            (targetUid && (k === targetUid || eUid === targetUid)) ||
            (targetNameLower && eName === targetNameLower)
          ) {
            delete db.user_signatures[k];
          }
        });
      }
      if (db.specimen_signatures && typeof db.specimen_signatures === 'object' && targetNameLower) {
        Object.keys(db.specimen_signatures).forEach((k) => {
          if (String(db.specimen_signatures[k]?.fullName || '').trim().toLowerCase() === targetNameLower) {
            delete db.specimen_signatures[k];
          }
        });
      }
      if (Array.isArray(db.audit_logs)) {
        db.audit_logs = db.audit_logs.filter((h) => {
          const hUid = String(h?.ownerUid || '').trim();
          const hEm = String(h?.ownerEmail || h?.email || '').trim().toLowerCase();
          const hNm = String(h?.approverName || '').trim().toLowerCase();
          return (
            (!targetUid || hUid !== targetUid) &&
            (!targetEmail || hEm !== targetEmail) &&
            (!targetNameLower || hNm !== targetNameLower)
          );
        });
      }
      if (Array.isArray(db.signature_change_requests)) {
        db.signature_change_requests = db.signature_change_requests.filter((cr) => {
          const cUid = String(cr?.ownerUid || '').trim();
          const cEm = String(cr?.ownerEmail || cr?.email || '').trim().toLowerCase();
          const cNm = String(cr?.approverName || '').trim().toLowerCase();
          return (
            (!targetUid || cUid !== targetUid) &&
            (!targetEmail || cEm !== targetEmail) &&
            (!targetNameLower || cNm !== targetNameLower)
          );
        });
      }
      const deletedReqIds = new Set();
      const deletedReqNos = new Set();
      if (Array.isArray(db.requisitions)) {
        db.requisitions = db.requisitions.filter((r) => {
          const rUid = String(r?.ownerUid || '').trim();
          const rEm = String(r?.requestor_email || '').trim().toLowerCase();
          const match = (targetUid && rUid === targetUid) || (targetEmail && rEm === targetEmail);
          if (match) {
            if (r?.id !== undefined && r?.id !== null) deletedReqIds.add(String(r.id));
            if (r?.rf_control_no) deletedReqNos.add(String(r.rf_control_no));
          }
          return !match;
        });
      }
      if (Array.isArray(db.purchase_orders)) {
        db.purchase_orders = db.purchase_orders.filter((p) => {
          const rUid = String(p?.reqOwnerUid || '').trim();
          const oUid = String(p?.ownerUid || '').trim();
          return !(
            (targetUid && (rUid === targetUid || (oUid === targetUid && !rUid))) ||
            deletedReqIds.has(String(p?.reqId || '')) ||
            deletedReqNos.has(String(p?.reqNo || ''))
          );
        });
      }
      if (Array.isArray(db.aocs)) {
        db.aocs = db.aocs.filter((a) => {
          const rUid = String(a?.reqOwnerUid || '').trim();
          const oUid = String(a?.ownerUid || '').trim();
          return !(
            (targetUid && (rUid === targetUid || (oUid === targetUid && !rUid))) ||
            deletedReqIds.has(String(a?.reqId || '')) ||
            deletedReqNos.has(String(a?.reqNo || ''))
          );
        });
      }
      if (Array.isArray(db.notifications)) {
        db.notifications = db.notifications.filter((n) => {
          const nUid = String(n?.targetUid || '').trim();
          const cUid = String(n?.createdByUid || '').trim();
          const nRef = String(n?.ref || '').trim().toLowerCase();
          return (
            (!targetUid || (nUid !== targetUid && cUid !== targetUid)) &&
            (!targetEmail || nRef !== targetEmail)
          );
        });
      }
      saveDb(db);
      try {
        global.LeyecoRequisitionStore?.syncFromServer?.();
      } catch (_e) {
        // ignore store refresh error
      }

      try {
        const idToken = await sdk.getAuthUser()?.getIdToken?.();
        await callServerDb('admin/sync-firestore-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LeyecoApp' },
          body: JSON.stringify({
            action: 'delete',
            idToken: idToken || '',
            uid: targetUid,
            email: targetEmail,
            full_name: body.full_name || resolvedTarget?.full_name || '',
          }),
        });
      } catch (_e) {
        // Non-fatal if server mirror sync fails after Firestore deletion
      }

      return jsonRes(200, {
        success: true,
        source: 'firestore',
        deletedUser: resolvedTarget || { uid: targetUid, email: targetEmail, full_name: targetName },
        message: `Deleted account ${targetName} and all associated records from Cloud Firestore.`,
      });
    }

    // ---- WORKFLOW STATE & API ROUTES ----------------------------------------
    if (route === 'api/state' && method === 'GET') {
      const mergeRequisitions = (baseList, incomingList) => {
        const byKey = new Map();
        const put = (r) => {
          if (!r || typeof r !== 'object') return;
          const k = String(r.id || r.rf_control_no || '');
          if (!k) return;
          const prev = byKey.get(k);
          if (!prev) {
            byKey.set(k, r);
            return;
          }
          const prevHist = Array.isArray(prev.approval_history) ? prev.approval_history.length : 0;
          const nextHist = Array.isArray(r.approval_history) ? r.approval_history.length : 0;
          const prevTerm = ['Approved', 'Completed', 'Cancelled', 'Disapproved', 'Returned'].includes(prev.status) ? 1 : 0;
          const nextTerm = ['Approved', 'Completed', 'Cancelled', 'Disapproved', 'Returned'].includes(r.status) ? 1 : 0;
          if (nextHist > prevHist || (nextHist === prevHist && nextTerm >= prevTerm)) {
            byKey.set(k, Object.assign({}, prev, r));
          }
        };
        (Array.isArray(baseList) ? baseList : []).forEach(put);
        (Array.isArray(incomingList) ? incomingList : []).forEach(put);
        return Array.from(byKey.values()).sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
      };

      const mergePayloadIntoDb = (sourceState) => {
        if (!sourceState || typeof sourceState !== 'object') return;
        const isAuthoritativeCloud = sourceState.driver === 'firebase-cloud';
        if (sourceState.profiles && typeof sourceState.profiles === 'object') {
          db.specimen_signatures =
            sourceState.replaceProfiles || isAuthoritativeCloud
              ? sourceState.profiles
              : Object.assign({}, db.specimen_signatures, sourceState.profiles);
        }
        if (sourceState.userSignatures && typeof sourceState.userSignatures === 'object') {
          db.user_signatures =
            sourceState.replaceUserSignatures || isAuthoritativeCloud
              ? sourceState.userSignatures
              : Object.assign({}, db.user_signatures || {}, sourceState.userSignatures);
        }
        if (Array.isArray(sourceState.requisitions)) {
          db.requisitions = isAuthoritativeCloud
            ? sourceState.requisitions.slice().sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0))
            : mergeRequisitions(db.requisitions, sourceState.requisitions);
        }
        if (Array.isArray(sourceState.aocs)) {
          db.aocs = sourceState.aocs.slice();
        }
        if (Array.isArray(sourceState.purchaseOrders)) {
          db.purchase_orders = sourceState.purchaseOrders.map((cp) =>
            Object.assign({}, cp, { isCanvassDraft: cp?.isCanvassDraft !== false })
          );
        }
        if (Array.isArray(sourceState.changeRequests)) {
          db.signature_change_requests = sourceState.changeRequests
            .slice()
            .sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
        }
        if (Array.isArray(sourceState.sigHistory)) {
          db.audit_logs = sourceState.sigHistory
            .slice()
            .sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
        }
      };

      let cloudNotifications = null;
      const sdk = await getCloudSdk();
      if (sdk && sdk.isSignedIn()) {
        try {
          const cloudState = await sdk.fetchCloudState(currentUser);
          if (cloudState) {
            mergePayloadIntoDb(cloudState);
            if (Array.isArray(cloudState.notifications)) {
              cloudNotifications = cloudState.notifications;
            }
          }
        } catch (err) {
          console.error('Firestore state pull failed:', err);
        }
      }

      // Strictly Cloud Firestore-authoritative: do NOT merge legacy server JSON DB (/api/db/workflow/state or /api/db/notifications).
      try {
        const mergedMap = new Map();
        const addIfOwned = (item) => {
          if (!item || !isDriverNotifOwnedByUser(item, currentUser)) return;
          const titleLower = String(item.title || '').trim().toLowerCase();
          const refKey = String(item.targetEmail || item.ref || currentUser?.email || '').trim().toLowerCase();
          const dedupeKey = titleLower.includes('account activated')
            ? `acct_activated:${refKey}`
            : String(item.id || `${titleLower}|${refKey}|${item.timestamp || ''}`);
          const prev = mergedMap.get(dedupeKey);
          if (!prev || (item.read && !prev.read)) {
            mergedMap.set(dedupeKey, item);
          }
        };
        if (Array.isArray(cloudNotifications)) {
          cloudNotifications.forEach(addIfOwned);
        } else {
          (db.notifications || []).forEach(addIfOwned);
        }
        db.notifications = Array.from(mergedMap.values())
          .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
          .slice(0, 80);
        saveDb(db);
      } catch (_err) {
        db.notifications = (db.notifications || []).filter((n) => isDriverNotifOwnedByUser(n, currentUser));
      }
      return jsonRes(200, buildFullState(db, currentUser));
    }

    if (route === 'api/notifications' && method === 'POST') {
      const action = String(body.action || '').trim();
      if (action === 'mark_read') {
        callServerDb('notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: Number(body.id) }),
        }).catch(() => {});
      } else if (action === 'mark_all_read') {
        callServerDb('notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ all: true }),
        }).catch(() => {});
      } else if (action === 'clear_read') {
        callServerDb('notifications/clear-read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }).catch(() => {});
      }
    }

    if (route === 'api/procurement' && method === 'POST') {
      const action = String(body.action || '').trim();
      if (action === 'dispatch_po_email') {
        try {
          const emailRes = await global.fetch('/api/procurement/dispatch-po-email', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'LeyecoApp',
            },
            body: JSON.stringify({
              supplierEmail: body.supplierEmail || body.to || '',
              poNo: body.poNo || '',
              reqNo: body.reqNo || '',
              supplier: body.supplier || '',
              deliveryPlace: body.deliveryPlace || '',
              amount: Number(body.amount || 0),
            }),
          });
          const data = await emailRes.json().catch(() => null);
          return jsonRes(emailRes.status, data || { success: false, error: 'Failed to dispatch PO email.' });
        } catch (err) {
          return jsonRes(502, { success: false, error: err?.message || 'Unable to reach PO email server route.' });
        }
      }
      if (action === 'generate_po') {
        const sdk = await getCloudSdk();
        if (!sdk || !sdk.isSignedIn()) {
          return jsonRes(503, { success: false, error: 'Firebase session is required to issue a Purchase Order.' });
        }
        try {
          const Store = global.LeyecoRequisitionStore;
          const updatedPo = Store?.generatePurchaseOrderAsync
            ? await Store.generatePurchaseOrderAsync(body.poAwardId || body.poId, body.customDetails || {})
            : null;
          if (!updatedPo) {
            return jsonRes(404, { success: false, error: 'Purchase Order not found.' });
          }
          return jsonRes(200, { success: true, purchaseOrder: updatedPo, source: 'firestore' });
        } catch (err) {
          return jsonRes(500, { success: false, error: err?.message || 'Failed to issue Purchase Order in Cloud Firestore.' });
        }
      }
      return jsonRes(400, { success: false, error: 'Unsupported procurement action.' });
    }

    if (route === 'api/warehouse' && method === 'POST') {
      const action = String(body.action || '').trim();
      const sdk = await getCloudSdk();
      if (!sdk || !sdk.isSignedIn()) {
        return jsonRes(503, { success: false, error: 'Firebase session is required to update delivery status.' });
      }
      const Store = global.LeyecoRequisitionStore;
      try {
        if (action === 'complete_delivery') {
          const record = Store?.completeDeliveryAndArchiveAsync
            ? await Store.completeDeliveryAndArchiveAsync({
                poId: body.poId,
                receivedItems: body.receivedItems,
                remarks: body.remarks,
                receivedBy: body.receivedBy,
              })
            : null;
          if (!record) return jsonRes(404, { success: false, error: 'Purchase Order not found.' });
          return jsonRes(200, { success: true, record, source: 'firestore' });
        }
        if (action === 'partial_delivery') {
          const po = Store?.logPartialDeliveryAsync
            ? await Store.logPartialDeliveryAsync({
                poId: body.poId,
                receivedItems: body.receivedItems,
                remarks: body.remarks,
                receivedBy: body.receivedBy,
              })
            : null;
          if (!po) return jsonRes(404, { success: false, error: 'Purchase Order not found.' });
          return jsonRes(200, { success: true, purchaseOrder: po, source: 'firestore' });
        }
        return jsonRes(400, { success: false, error: 'Unsupported warehouse action.' });
      } catch (err) {
        return jsonRes(500, { success: false, error: err?.message || 'Failed to update delivery in Cloud Firestore.' });
      }
    }

    // For all api/* mutations, mirror the latest state updated by LeyecoRequisitionStore synchronously
    // before building the response so apiPost's applyServerPayload never overwrites localStorage with stale state.
    if (route.startsWith('api/')) {
      const Store = global.LeyecoRequisitionStore;
      if (Store) {
        db.specimen_signatures = Store.getProfiles ? Store.getProfiles() : {};
        db.user_signatures = Store.getUserSignatures ? Store.getUserSignatures() : {};
        db.requisitions = Store.getRequisitions ? Store.getRequisitions() : [];
        db.signature_change_requests = Store.getChangeRequests ? Store.getChangeRequests() : [];
        db.audit_logs = Store.getSigHistory ? Store.getSigHistory() : [];
        db.aocs = Store.getAocs ? Store.getAocs() : [];
        db.purchase_orders = Store.getPurchaseOrders ? Store.getPurchaseOrders() : [];
        db.warehouse_deliveries = Store.getArchiveRecords ? Store.getArchiveRecords() : [];
        db.notifications = (Store.getNotifications ? Store.getNotifications() : []).filter((n) =>
          isDriverNotifOwnedByUser(n, currentUser)
        );
        saveDb(db);
      }
      return jsonRes(200, Object.assign({ success: true, driver: 'firebase' }, buildFullState(db, currentUser)));
    }

    return jsonRes(404, { success: false, error: `Unknown route: ${route}` });
  }

  /* --------------------------------------------------------------------------
   * JSON Export / Import Bridge for php/sync/firebase_mysql_sync.php
   * ----------------------------------------------------------------------- */
  function exportSnapshotJson() {
    const db = readDb();
    const Store = global.LeyecoRequisitionStore;
    return {
      exported_at: nowIso(),
      source: 'firebase',
      users: db.users || [],
      specimen_signatures: Store?.getProfiles ? Store.getProfiles() : db.specimen_signatures || {},
      signature_change_requests: Store?.getChangeRequests ? Store.getChangeRequests() : db.signature_change_requests || [],
      audit_logs: Store?.getSigHistory ? Store.getSigHistory() : db.audit_logs || [],
      requisitions: Store?.getRequisitions ? Store.getRequisitions() : db.requisitions || [],
      aocs: Store?.getAocs ? Store.getAocs() : db.aocs || [],
      purchase_orders: Store?.getPurchaseOrders ? Store.getPurchaseOrders() : db.purchase_orders || [],
      warehouse_deliveries: Store?.getArchiveRecords ? Store.getArchiveRecords() : db.warehouse_deliveries || [],
      notifications: Store?.getNotifications ? Store.getNotifications() : db.notifications || [],
    };
  }

  function importSnapshotJson(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    const db = readDb();
    if (Array.isArray(snapshot.users)) db.users = snapshot.users;
    if (snapshot.specimen_signatures) db.specimen_signatures = snapshot.specimen_signatures;
    if (Array.isArray(snapshot.signature_change_requests)) db.signature_change_requests = snapshot.signature_change_requests;
    if (Array.isArray(snapshot.audit_logs)) db.audit_logs = snapshot.audit_logs;
    if (Array.isArray(snapshot.requisitions)) db.requisitions = snapshot.requisitions;
    if (Array.isArray(snapshot.aocs)) db.aocs = snapshot.aocs;
    if (Array.isArray(snapshot.purchase_orders)) db.purchase_orders = snapshot.purchase_orders;
    if (Array.isArray(snapshot.warehouse_deliveries)) db.warehouse_deliveries = snapshot.warehouse_deliveries;
    if (Array.isArray(snapshot.notifications)) db.notifications = snapshot.notifications;
    saveDb(db);
    return true;
  }

  if (global.LeyecoData && typeof global.LeyecoData.registerDriver === 'function') {
    global.LeyecoData.registerDriver('firebase', { fetch: handleFetch });
  }

  global.LeyecoFirebaseBridge = {
    exportSnapshotJson,
    importSnapshotJson,
    readDb,
  };
})(window);
