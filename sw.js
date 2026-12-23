/* Requisition System — Installable PWA & Notification Service Worker */

const CACHE_NAME = 'leyeco-pwa-shell-v191';
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/html/auth/index.html',
  '/html/auth/create_acc.html',
  '/html/auth/forgot_pass.html',
  '/css/theme.css',
  '/css/style.css',
  '/css/auth/index.css',
  '/js/shared/pwa_install.js',
  '/js/shared/doc_exporter.js',
  '/assets/requisition-logo.webp',
  '/assets/requisition-logo.png',
  '/assets/pwa-192x192.png',
  '/assets/pwa-512x512.png',
  '/assets/pwa-maskable-192x192.png',
  '/assets/pwa-maskable-512x512.png',
  '/assets/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept cross-origin requests (Firebase, Google Fonts, OAuth) or dynamic APIs
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/php/') ||
    url.pathname === '/firebase-applet-config.json' ||
    url.pathname.toLowerCase().endsWith('.pptx')
  ) {
    return;
  }

  // Network-first with cache fallback so updates load immediately online while supporting offline launch
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const shell = await caches.match('/html/auth/index.html', { ignoreSearch: true });
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification && event.notification.data && event.notification.data.url) || '/';
  let targetUrl = '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      targetUrl = parsed.href;
    }
  } catch (_err) {
    targetUrl = '/';
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
