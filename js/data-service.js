/**
 * Requisition System — Unified Data Service Adapter
 * ---------------------------------------------------------------------------
 * Every UI script talks to the backend ONLY through this file:
 *
 *     const res = await LeyecoData.fetch('auth/login', { method: 'POST', body: JSON.stringify({...}) });
 *
 * `route` is the PHP endpoint path without the ".php" extension
 * (e.g. "auth/login", "admin/get_users", "api/requisitions", "api/state").
 * The adapter returns a fetch-Response compatible object, whichever driver runs:
 *
 *   php       -> PHP + MySQL PDO endpoints in /php (localhost, XAMPP, LAN, own hosting)
 *   firebase  -> Firestore through js/firebase-driver.js (Google AI Studio / hosted previews)
 *   local     -> no backend; returns "unavailable" so each page uses its built-in offline mode
 *
 * Driver selection (first match wins):
 *   1. ?driver=php|firebase|local in the page URL (remembered for the browser tab)
 *   2. file:// pages, known AI Studio / hosted-preview domains, or an iframe on a non-local host -> firebase
 *   3. everything else (localhost, 127.0.0.1, LAN IP, own domain) -> php
 *      (non-local hosts are probed once; if php/auth/session.php does not answer JSON -> firebase)
 */
(function (global) {
  'use strict';

  const DRIVER_STORAGE_KEY = 'leyeco_data_driver';
  const KNOWN_DRIVERS = ['php', 'firebase', 'local'];
  const HOSTED_PREVIEW_HINTS = [
    'aistudio',
    'ai.studio',
    'googleusercontent',
    'usercontent.goog',
    'run.app',
    'web.app',
    'firebaseapp.com',
    'stackblitz',
    'webcontainer',
    'codesandbox',
    'github.dev',
  ];

  const scriptEl = document.currentScript;
  let rootUrl;
  try {
    rootUrl = new URL('../', scriptEl.src); // js/data-service.js -> project root
  } catch (err) {
    rootUrl = new URL('../../', global.location.href);
  }

  const drivers = {};

  /* --------------------------------------------------------------------------
   * Helpers
   * ----------------------------------------------------------------------- */
  function isLocalHost(host) {
    const h = String(host || '').toLowerCase();
    return (
      h === 'localhost' ||
      h === '::1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  }

  function makeResponse(status, data, contentType) {
    const type = contentType || 'application/json';
    const isJson = type.includes('json');
    const text = isJson ? JSON.stringify(data ?? {}) : String(data ?? '');
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get(name) {
          return String(name).toLowerCase() === 'content-type' ? `${type}; charset=utf-8` : null;
        },
      },
      json: async () => JSON.parse(text),
      text: async () => text,
    };
  }

  function unavailableResponse() {
    // Non-JSON on purpose: every page already treats this as "no backend -> use offline mode".
    return makeResponse(503, 'Data backend unavailable.', 'text/plain');
  }

  function pickInitialDriver() {
    try {
      const forced = (new URLSearchParams(global.location.search).get('driver') || '').toLowerCase();
      if (KNOWN_DRIVERS.includes(forced)) {
        sessionStorage.setItem(DRIVER_STORAGE_KEY, forced);
        return { name: forced, probe: false };
      }
      const saved = sessionStorage.getItem(DRIVER_STORAGE_KEY);
      if (KNOWN_DRIVERS.includes(saved)) return { name: saved, probe: false };
    } catch (err) {
      // storage blocked -> continue with auto-detection
    }

    if (global.location.protocol === 'file:') return { name: 'firebase', probe: false };

    const host = global.location.hostname.toLowerCase();
    if (HOSTED_PREVIEW_HINTS.some((hint) => host.includes(hint))) {
      return { name: 'firebase', probe: false };
    }

    let inIframe = false;
    try {
      inIframe = global.self !== global.top;
    } catch (err) {
      inIframe = true; // cross-origin parent => embedded preview
    }
    if (inIframe && !isLocalHost(host)) return { name: 'firebase', probe: false };

    return { name: 'php', probe: true };
  }

  /* --------------------------------------------------------------------------
   * PHP + MySQL driver (built in)
   * ----------------------------------------------------------------------- */
  const phpDriver = {
    name: 'php',
    fetch(route, init) {
      const url = new URL(`php/${route}.php`, rootUrl).href;
      return global.fetch(url, Object.assign({ credentials: 'same-origin' }, init || {}));
    },
  };

  async function probeFirebaseAppletConfig() {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2000) : null;
    try {
      const url = new URL('firebase-applet-config.json', rootUrl).href;
      const res = await global.fetch(url, {
        method: 'HEAD',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
      return res.ok;
    } catch (err) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function probePhp() {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
    try {
      const res = await phpDriver.fetch('auth/session', {
        method: 'GET',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
      return (res.headers.get('content-type') || '').includes('json');
    } catch (err) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* --------------------------------------------------------------------------
   * Role -> portal map (same table as php/config/session.php roleRedirectPath)
   * ----------------------------------------------------------------------- */
  function roleRedirect(role) {
    const r = String(role || '').trim().toLowerCase();
    switch (r) {
      case 'admin':
      case 'super_admin':
        return '../admin/dashboard.html';
      case 'department head':
      case 'depthead':
      case 'approver':
        return '../approvals/dept_head.html';
      case 'warehouse head':
      case 'warehouse section head':
      case 'warehousecheck':
        return '../approvals/warehouse_check.html';
      case 'budget officer':
      case 'budget':
        return '../approvals/budget_officer.html';
      case 'internal auditor':
      case 'auditor':
        return '../approvals/auditor.html';
      case 'general manager':
      case 'gm':
        return '../approvals/general_manager.html';
      case 'bac':
      case 'bac member':
      case 'bac member 2':
      case 'bac vice-chairperson':
      case 'bac vice -chairperson':
      case 'bac chairperson':
        return '../bac/abstract.html';
      case 'supplier':
        return '../supplier/dashboard.html';
      case 'bac secretary':
        return '../bac/canvassing.html';
      default:
        return '../requestor/dashboard.html';
    }
  }

  /* --------------------------------------------------------------------------
   * Public API
   * ----------------------------------------------------------------------- */
  const initial = pickInitialDriver();
  let activeName = initial.name;

  const ready = (async () => {
    if (activeName === 'php' && initial.probe) {
      const hasAppletConfig = await probeFirebaseAppletConfig();
      if (hasAppletConfig) {
        activeName = 'firebase';
        return activeName;
      }
      const phpAlive = await probePhp();
      if (!phpAlive) activeName = 'firebase';
    }
    return activeName;
  })();

  async function request(route, init) {
    await ready;
    const name = activeName;
    const driver = name === 'php' ? phpDriver : drivers[name];
    if (!driver) return unavailableResponse();

    if (name === 'php') {
      return driver.fetch(route, init); // network errors propagate -> pages use their offline fallback
    }
    try {
      return await driver.fetch(route, init || {});
    } catch (err) {
      console.warn(`[LeyecoData] ${name} driver failed for "${route}":`, err && err.message ? err.message : err);
      return unavailableResponse();
    }
  }

  const LeyecoData = {
    version: '1.0.0',
    rootUrl,
    ready,
    fetch: request,

    get driver() {
      return activeName;
    },
    isPhp() {
      return activeName === 'php';
    },
    isFirebase() {
      return activeName === 'firebase';
    },

    /** Switch driver for this browser tab (useful for testing). */
    setDriver(name) {
      if (!KNOWN_DRIVERS.includes(name)) throw new Error(`Unknown driver "${name}"`);
      activeName = name;
      try {
        sessionStorage.setItem(DRIVER_STORAGE_KEY, name);
      } catch (err) {
        // ignore
      }
    },

    /** Called by driver scripts (js/firebase-driver.js). */
    registerDriver(name, impl) {
      drivers[name] = Object.assign({ name }, impl);
    },

    /** Convenience wrapper that resolves to { ok, status, data }. */
    async json(route, init) {
      const res = await request(route, init);
      let data = null;
      try {
        if ((res.headers.get('content-type') || '').includes('json')) data = await res.json();
      } catch (err) {
        data = null;
      }
      return { ok: res.ok, status: res.status, data };
    },

    DEPARTMENTS: [
      'FSD (FINANCE SERVICES DEPARTMENT)',
      'TSD (TECHNICAL SERVICES DEPARTMENT)',
      'ISD (INSTITUTIONAL SERVICES DEPARTMENT)',
      'OGM (OFFICE OF THE GENERAL MANAGER)',
    ],
    roleRedirect,
    makeResponse,
  };

  global.LeyecoData = LeyecoData;
})(window);
