(function (global) {
  'use strict';

  const DISMISS_SESSION_KEY = 'leyeco_pwa_popup_dismissed_v1';
  let deferredPrompt = null;
  let popupTimer = null;

  function detectStandalone() {
    return Boolean(
      (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) ||
        (global.matchMedia && global.matchMedia('(display-mode: minimal-ui)').matches) ||
        global.navigator.standalone === true ||
        (document.referrer && document.referrer.startsWith('android-app://'))
    );
  }

  function detectIOS() {
    const ua = String(global.navigator.userAgent || '').toLowerCase();
    return /iphone|ipad|ipod/.test(ua) || (global.navigator.platform === 'MacIntel' && global.navigator.maxTouchPoints > 1);
  }

  function detectInAppBrowser() {
    const ua = String(global.navigator.userAgent || '');
    return /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line|TikTok|BytedanceWebview|\bwv\b/i.test(ua);
  }

  function isDismissedThisSession() {
    try {
      return global.sessionStorage.getItem(DISMISS_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  }

  function markDismissedThisSession() {
    try {
      global.sessionStorage.setItem(DISMISS_SESSION_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in global.navigator)) return Promise.resolve(null);
    return global.navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        try {
          reg?.update?.();
        } catch {
          // ignore
        }
        return reg;
      })
      .catch(() => null);
  }

  function notifyTop(title, message, isError = false) {
    if (global.LeyecoUserPopover?.showHeadsUpNotification) {
      global.LeyecoUserPopover.showHeadsUpNotification({
        title,
        message,
        type: isError ? 'error' : 'success',
        notifyDevice: false,
      });
      return;
    }
    if (global.LeyecoAuthHeadsUp?.show) {
      global.LeyecoAuthHeadsUp.show(message, isError, title);
    }
  }

  function ensureHeadsUpStack() {
    let stack = document.getElementById('leyecoHeadsUpStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'leyecoHeadsUpStack';
      stack.className = 'leyeco-headsup-stack no-print';
      stack.setAttribute('aria-live', 'polite');
      stack.setAttribute('aria-atomic', 'false');
      document.body.appendChild(stack);
    }
    return stack;
  }

  function removeInstallPopup() {
    const existing = document.getElementById('leyecoInstallHeadsUp');
    if (!existing) return;
    if (existing.classList.contains('leaving')) return;
    existing.classList.add('leaving');
    setTimeout(() => existing.remove(), 220);
  }

  function ensureInstallGuideModal() {
    let modal = document.getElementById('leyecoPwaGuideModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'leyecoPwaGuideModal';
    modal.className = 'global-settings-backdrop leyeco-pwa-guide-backdrop hidden no-print';
    modal.innerHTML = `
      <div class="global-settings-dialog leyeco-pwa-guide-dialog" role="dialog" aria-modal="true" aria-labelledby="leyecoPwaGuideTitle">
        <div class="leyeco-pwa-guide-head">
          <img src="/assets/pwa-192x192.png" alt="Requisition System App Icon" class="leyeco-pwa-guide-icon" />
          <div>
            <h3 id="leyecoPwaGuideTitle">Install Requisition System App</h3>
            <p class="leyeco-pwa-guide-sub">Add to Home Screen — opens fullscreen like Messenger.</p>
          </div>
          <button type="button" id="leyecoPwaGuideCloseBtn" class="leyeco-headsup-close" aria-label="Close" title="Close">&#10005;</button>
        </div>

        <ol id="leyecoPwaGuideSteps" class="leyeco-pwa-guide-steps"></ol>

        <div class="leyeco-pwa-guide-actions">
          <button type="button" id="leyecoPwaShareBtn" class="ghost-3d-btn hidden">Share</button>
          <button type="button" id="leyecoPwaCopyLinkBtn" class="ghost-3d-btn">Copy Link</button>
          <button type="button" id="leyecoPwaDoneBtn" class="primary-3d-btn">Got it</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => modal.classList.add('hidden');
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    modal.querySelector('#leyecoPwaGuideCloseBtn')?.addEventListener('click', closeModal);
    modal.querySelector('#leyecoPwaDoneBtn')?.addEventListener('click', closeModal);

    const shareBtn = modal.querySelector('#leyecoPwaShareBtn');
    if (shareBtn && typeof global.navigator.share === 'function') {
      shareBtn.classList.remove('hidden');
      shareBtn.addEventListener('click', async () => {
        const appUrl = `${global.location.origin}/`;
        try {
          await global.navigator.share({
            title: 'Requisition System',
            text: 'Open or install the Requisition System on your phone.',
            url: appUrl,
          });
        } catch (err) {
          if (err && err.name !== 'AbortError') {
            notifyTop('Share Unavailable', 'Use Copy Link to send the app link.', true);
          }
        }
      });
    }

    modal.querySelector('#leyecoPwaCopyLinkBtn')?.addEventListener('click', async () => {
      const appUrl = `${global.location.origin}/`;
      try {
        await global.navigator.clipboard.writeText(appUrl);
        notifyTop('App Link Copied', 'Paste this link in Chrome or Safari to install the Requisition System app.');
      } catch {
        notifyTop('App Link Ready', appUrl);
      }
    });

    return modal;
  }

  function detectIOSNonSafariBrowser() {
    if (!detectIOS() || detectInAppBrowser()) return false;
    const ua = String(global.navigator.userAgent || '');
    return /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  }

  function openGuideModal() {
    const modal = ensureInstallGuideModal();
    const stepsEl = modal.querySelector('#leyecoPwaGuideSteps');
    const isIOS = detectIOS();
    const inApp = detectInAppBrowser();
    const iosOtherBrowser = detectIOSNonSafariBrowser();

    if (stepsEl) {
      if (inApp) {
        stepsEl.innerHTML = isIOS
          ? `
            <li>Tap the <strong>⋯</strong> or <strong>Safari</strong> icon at the corner of this in-app browser.</li>
            <li>Choose <strong>Open in Safari</strong> (iPhone/iPad requires Safari to install apps).</li>
            <li>In Safari, tap <strong>Share (↑)</strong> then tap <strong>Add to Home Screen</strong>.</li>
          `
          : `
            <li>Tap the <strong>⋮</strong> menu in the top corner of Messenger / in-app browser.</li>
            <li>Tap <strong>Open in Chrome</strong> (or external browser).</li>
            <li>Tap <strong>Install App</strong> or Chrome menu <strong>⋮ → Install app / Add to Home screen</strong>.</li>
          `;
      } else if (iosOtherBrowser) {
        stepsEl.innerHTML = `
          <li>Tap <strong>Share (↑)</strong> in this browser or tap <strong>Copy Link</strong> below.</li>
          <li>Open the link in <strong>Safari</strong> (Apple requires Safari for Home Screen Web Apps).</li>
          <li>In Safari, tap <strong>Share (↑)</strong> → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
        `;
      } else if (isIOS) {
        stepsEl.innerHTML = `
          <li>Tap the <strong>Share (↑)</strong> button in Safari's toolbar.</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong> — Requisition System will appear on your Home Screen like a native app.</li>
        `;
      } else {
        stepsEl.innerHTML = `
          <li>Open your browser menu (<strong>⋮</strong> on Android/Chrome or <strong>Install icon</strong> in the address bar).</li>
          <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
          <li>Confirm <strong>Install</strong> to launch Requisition System as a standalone app.</li>
        `;
      }
    }

    modal.classList.remove('hidden');
  }

  async function promptInstall() {
    if (detectStandalone()) {
      removeInstallPopup();
      return false;
    }
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          deferredPrompt = null;
          removeInstallPopup();
          notifyTop('Installing Requisition System App', 'The app is being added to your Home Screen.');
          return true;
        }
        return false;
      } catch {
        removeInstallPopup();
        openGuideModal();
        return false;
      }
    }
    removeInstallPopup();
    openGuideModal();
    return false;
  }

  function detectIOSSafari() {
    if (!detectIOS()) return false;
    if (detectInAppBrowser()) return false;
    const ua = String(global.navigator.userAgent || '');
    // Exclude non-Safari iOS browsers (Chrome, Firefox, Edge, Opera)
    if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua)) return false;
    return /Safari/i.test(ua);
  }

  function removeIosBanner() {
    const existing = document.getElementById('leyecoIosInstallBanner');
    if (!existing) return;
    if (existing.classList.contains('leaving')) return;
    existing.classList.add('leaving');
    setTimeout(() => existing.remove(), 220);
  }

  function showIosInstallBanner(force = false) {
    if (detectStandalone()) return;
    if (!detectIOS()) return;
    if (!force && !detectIOSSafari()) return;
    if (!force && isDismissedThisSession()) return;
    if (document.getElementById('leyecoIosInstallBanner')) return;

    const banner = document.createElement('div');
    banner.id = 'leyecoIosInstallBanner';
    banner.className = 'leyeco-ios-banner no-print';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Install on iPhone');
    banner.innerHTML = `
      <img src="/assets/apple-touch-icon.png" alt="Requisition System" class="leyeco-ios-banner-icon" />
      <div class="leyeco-ios-banner-body">
        <div class="leyeco-ios-banner-title">Install on iPhone</div>
        <div class="leyeco-ios-banner-sub">
          Tap
          <span class="leyeco-ios-share-chip" aria-label="Share">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12"/>
              <path d="m7 8 5-5 5 5"/>
              <path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>
            </svg>
            Share
          </span>
          then <strong>Add to Home Screen</strong>
        </div>
      </div>
      <button type="button" class="leyeco-ios-banner-btn" id="leyecoIosHowToBtn">Steps</button>
      <button type="button" class="leyeco-ios-banner-close" id="leyecoIosCloseBtn" aria-label="Dismiss Install on iPhone banner" title="Close">&#10005;</button>
    `;

    const dismiss = (e) => {
      if (e) e.stopPropagation();
      markDismissedThisSession();
      removeIosBanner();
    };

    banner.querySelector('#leyecoIosCloseBtn')?.addEventListener('click', dismiss);
    banner.querySelector('#leyecoIosHowToBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openGuideModal();
    });
    banner.addEventListener('click', () => openGuideModal());

    document.body.appendChild(banner);
  }

  function isCreateAccountView() {
    if (document.body?.classList.contains('auth-register-view')) return true;
    if (document.getElementById('authDualCard')?.classList.contains('mobile-show-register')) return true;
    const p = String(global.location.pathname || '').toLowerCase();
    return p.endsWith('/create_acc.html');
  }

  function showInstallPopup(force = false) {
    if (detectStandalone()) return;
    if (!force && isCreateAccountView()) return;
    if (!force && isDismissedThisSession()) return;

    // On iOS Safari (where beforeinstallprompt is unsupported), show the dedicated non-intrusive bottom banner
    if (detectIOSSafari()) {
      removeInstallPopup();
      showIosInstallBanner(force);
      return;
    }

    if (document.getElementById('leyecoInstallHeadsUp')) return;

    const stack = ensureHeadsUpStack();
    const card = document.createElement('div');
    card.id = 'leyecoInstallHeadsUp';
    card.className = 'leyeco-headsup-toast leyeco-install-popup';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Install Requisition System App');

    const subtitle = detectIOS()
      ? 'Open in Safari, then tap Share → Add to Home Screen'
      : deferredPrompt
        ? 'Install directly for fullscreen native-like access'
        : 'Tap to add to your Home Screen as an app';

    card.innerHTML = `
      <div class="leyeco-headsup-icon leyeco-install-popup-icon">
        <img src="/assets/pwa-192x192.png" alt="Requisition System" />
      </div>
      <div class="leyeco-headsup-body">
        <div class="leyeco-headsup-meta">
          <span>Requisition System · APP</span>
          <span>${deferredPrompt ? 'Ready' : 'Install'}</span>
        </div>
        <div class="leyeco-headsup-title">Install Requisition System App</div>
        <div class="leyeco-headsup-msg">${subtitle}</div>
      </div>
      <button type="button" id="leyecoInstallActionBtn" class="leyeco-install-popup-pill">Install App</button>
      <button type="button" class="leyeco-headsup-close" aria-label="Dismiss install prompt" title="Close">&#10005;</button>
    `;

    const dismiss = (e) => {
      if (e) e.stopPropagation();
      markDismissedThisSession();
      removeInstallPopup();
    };

    card.querySelector('.leyeco-headsup-close')?.addEventListener('click', dismiss);
    card.querySelector('#leyecoInstallActionBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      promptInstall();
    });
    card.addEventListener('click', () => {
      promptInstall();
    });

    // Swipe-up to dismiss like mobile heads-up notification
    let touchStartY = 0;
    card.addEventListener(
      'touchstart',
      (e) => {
        touchStartY = e.touches?.[0]?.clientY || 0;
      },
      { passive: true }
    );
    card.addEventListener(
      'touchend',
      (e) => {
        const endY = e.changedTouches?.[0]?.clientY || 0;
        if (touchStartY && touchStartY - endY > 24) {
          dismiss();
        }
      },
      { passive: true }
    );

    stack.appendChild(card);
  }

  function syncOfflineIndicator(showBackOnlineToast = false) {
    const offline = global.navigator && global.navigator.onLine === false;
    let pill = document.getElementById('leyecoOfflinePill');
    if (offline) {
      if (!pill) {
        pill = document.createElement('div');
        pill.id = 'leyecoOfflinePill';
        pill.className = 'leyeco-offline-pill no-print';
        pill.setAttribute('role', 'status');
        pill.innerHTML = `<span class="leyeco-offline-dot" aria-hidden="true"></span><span>Offline Mode — Waiting for connection</span>`;
        document.body.appendChild(pill);
      }
      pill.classList.remove('hidden');
    } else {
      if (pill) pill.classList.add('hidden');
      if (showBackOnlineToast) {
        notifyTop('Back Online', 'Connection restored.');
      }
    }
  }

  function syncInstallTriggers() {
    const installed = detectStandalone();
    document.querySelectorAll('[data-pwa-install-btn]').forEach((el) => {
      el.classList.toggle('hidden', installed);
      if (!el.__leyecoPwaBound) {
        el.__leyecoPwaBound = true;
        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          promptInstall();
        });
      }
    });
  }

  function initPWA() {
    registerServiceWorker();
    syncOfflineIndicator(false);
    syncInstallTriggers();

    if (detectStandalone()) return;

    const params = new URLSearchParams(global.location.search || '');
    const forcePopup = params.get('install') === '1' || params.get('download') === '1';

    clearTimeout(popupTimer);
    popupTimer = setTimeout(() => {
      showInstallPopup(forcePopup);
    }, forcePopup ? 250 : 900);
  }

  global.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    syncInstallTriggers();
    if (!detectStandalone()) {
      clearTimeout(popupTimer);
      const existingCard = document.getElementById('leyecoInstallHeadsUp');
      if (existingCard) {
        const metaRight = existingCard.querySelector('.leyeco-headsup-meta span:last-child');
        const msgEl = existingCard.querySelector('.leyeco-headsup-msg');
        if (metaRight) metaRight.textContent = 'Ready';
        if (msgEl) msgEl.textContent = 'Install directly for fullscreen native-like access';
      } else {
        showInstallPopup(false);
      }
    }
  });

  global.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    removeInstallPopup();
    removeIosBanner();
    syncInstallTriggers();
    notifyTop('Requisition System Installed', 'App added to your device! Open it anytime from your Home Screen.');
  });

  global.addEventListener('online', () => syncOfflineIndicator(true));
  global.addEventListener('offline', () => syncOfflineIndicator(false));

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPWA);
  } else {
    initPWA();
  }

  global.LeyecoPWA = {
    isStandalone: detectStandalone,
    isInstallable: () => Boolean(deferredPrompt),
    isIOS: detectIOS,
    isIOSSafari: detectIOSSafari,
    isInAppBrowser: detectInAppBrowser,
    syncInstallTriggers,
    promptInstall,
    showInstallPopup,
    showIosInstallBanner,
    openGuideModal,
  };
})(window);
