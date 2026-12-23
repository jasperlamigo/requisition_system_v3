const requestCodeForm = document.getElementById('requestCodeForm');
const resetPassForm = document.getElementById('resetPassForm');
const fpEmailInput = document.getElementById('fpEmail');
const fpCodeInput = document.getElementById('fpCode');
const newPassInput = document.getElementById('newPassword');
const confirmPassInput = document.getElementById('confirmNewPassword');
const sendCodeBtn = document.getElementById('sendCodeBtn');
const resetPassBtn = document.getElementById('resetPassBtn');
const fpMessage = document.getElementById('fpMessage');
const fpSubtitle = document.getElementById('fpSubtitle');
const backToEmailBtn = document.getElementById('backToEmailBtn');
const themeToggle = document.getElementById('themeToggle');

let activeEmail = '';

function ensureFpHeadsUpHelper() {
  if (window.LeyecoAuthHeadsUp) return window.LeyecoAuthHeadsUp;

  const esc = (v) =>
    String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');

  const iconSvg = () => '<img src="../../assets/requisition-logo.webp" alt="Requisition System" />';

  const getStack = () => {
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
  };

  window.LeyecoAuthHeadsUp = {
    clear() {
      const stack = document.getElementById('leyecoHeadsUpStack');
      if (stack) stack.innerHTML = '';
    },
    show(text, isError = false, title = '') {
      const cleanMsg = String(text || '').trim();
      if (!cleanMsg) return;
      const stack = getStack();
      while (stack.children.length >= 2) {
        stack.lastElementChild?.remove();
      }
      const type = isError ? 'error' : 'success';
      const resolvedTitle = title || (isError ? 'Action Required' : 'Requisition System Notification');
      const card = document.createElement('div');
      card.className = `leyeco-headsup-toast type-${type}`;
      card.setAttribute('role', isError ? 'alert' : 'status');
      card.innerHTML = `
        <div class="leyeco-headsup-icon">${iconSvg(isError)}</div>
        <div class="leyeco-headsup-body">
          <div class="leyeco-headsup-meta">
            <span>Requisition System</span>
            <span>now</span>
          </div>
          <div class="leyeco-headsup-title">${esc(resolvedTitle)}</div>
          <div class="leyeco-headsup-msg">${esc(cleanMsg)}</div>
        </div>
        <button type="button" class="leyeco-headsup-close" aria-label="Dismiss notification" title="Close">&#10005;</button>
      `;

      let timer = null;
      const dismiss = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (card.classList.contains('leaving')) return;
        card.classList.add('leaving');
        setTimeout(() => card.remove(), 220);
      };

      card.querySelector('.leyeco-headsup-close')?.addEventListener('click', (e) => {
        e.stopPropagation();
        dismiss();
      });
      card.addEventListener('click', dismiss);

      let touchStartY = 0;
      card.addEventListener('touchstart', (e) => {
        touchStartY = e.touches?.[0]?.clientY || 0;
      }, { passive: true });
      card.addEventListener('touchend', (e) => {
        const endY = e.changedTouches?.[0]?.clientY || 0;
        if (touchStartY && touchStartY - endY > 24) dismiss();
      }, { passive: true });

      stack.prepend(card);
      timer = setTimeout(dismiss, isError ? 6000 : 4500);
    },
  };
  return window.LeyecoAuthHeadsUp;
}

function showMessage(text, isError = false) {
  if (fpMessage) {
    fpMessage.classList.add('hidden');
  }
  ensureFpHeadsUpHelper().show(text, isError, isError ? 'Password Reset Notice' : 'Password Reset');
}

function hideMessage() {
  if (fpMessage) {
    fpMessage.classList.add('hidden');
  }
  ensureFpHeadsUpHelper().clear();
}

function setButtonLoading(btn, isLoading, loadingText, idleText) {
  if (!btn) return;
  btn.disabled = isLoading;
  (btn.querySelector('.auth-btn-label') || btn).textContent = isLoading ? loadingText : idleText;
}

const EYE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
const EYE_OFF_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

document.querySelectorAll('.toggle-pass').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    btn.innerHTML = isPassword ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
    btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
  });
});

function isChristmasSeason() {
  return new Date().getMonth() === 11; // December ONLY
}

function normalizeThemeChoice(theme) {
  if (theme === 'christmas') {
    return isChristmasSeason() ? 'christmas' : 'light';
  }
  return theme === 'dark' ? 'dark' : 'light';
}

function getNextTheme(currentTheme) {
  const cur = normalizeThemeChoice(currentTheme);
  if (cur === 'light') return 'dark';
  if (cur === 'dark') return isChristmasSeason() ? 'christmas' : 'light';
  return 'light';
}

function syncForgotChristmasDecorations(enabled) {
  const existingSnow = document.getElementById('leyecoChristmasSnow');
  const existingLights = document.getElementById('leyecoChristmasLights');
  if (!enabled) {
    existingSnow?.remove?.();
    existingLights?.remove?.();
    return;
  }
  if (!existingSnow && document.body) {
    const snowLayer = document.createElement('div');
    snowLayer.id = 'leyecoChristmasSnow';
    snowLayer.className = 'christmas-snow-layer no-print';
    snowLayer.setAttribute('aria-hidden', 'true');
    const glyphs = ['❄', '❅', '•', '❄', '•'];
    for (let i = 0; i < 20; i++) {
      const flake = document.createElement('span');
      flake.className = 'xmas-flake';
      flake.textContent = glyphs[i % glyphs.length];
      flake.style.left = `${((i * 4.9 + 1.5) % 97).toFixed(1)}%`;
      flake.style.fontSize = `${(0.58 + (i % 4) * 0.16).toFixed(2)}rem`;
      flake.style.opacity = `${(0.24 + (i % 5) * 0.08).toFixed(2)}`;
      flake.style.animationDuration = `${(10 + (i % 7) * 1.6).toFixed(1)}s`;
      flake.style.animationDelay = `-${((i * 1.35) % 14).toFixed(2)}s`;
      snowLayer.appendChild(flake);
    }
    document.body.appendChild(snowLayer);
  }
  if (existingLights) existingLights.remove();
}

function getSavedTheme() {
  const raw = localStorage.getItem('leyeco_theme') || localStorage.getItem('theme') || 'light';
  return normalizeThemeChoice(raw);
}

function applyTheme(theme) {
  const normalized = normalizeThemeChoice(theme);
  const isChristmas = normalized === 'christmas';
  const baseMode = isChristmas || normalized === 'dark' ? 'dark' : 'light';

  document.documentElement.setAttribute('data-theme', baseMode);
  document.body.setAttribute('data-theme', baseMode);
  if (isChristmas) {
    document.documentElement.setAttribute('data-seasonal-theme', 'christmas');
    document.body.setAttribute('data-seasonal-theme', 'christmas');
  } else {
    document.documentElement.removeAttribute?.('data-seasonal-theme');
    document.body.removeAttribute?.('data-seasonal-theme');
  }
  document.body.classList.toggle('light-mode', baseMode === 'light');
  document.body.classList.toggle('dark-mode', baseMode === 'dark');

  localStorage.setItem('leyeco_theme', normalized);
  localStorage.setItem('theme', normalized);
  syncForgotChristmasDecorations(isChristmas);

  if (themeToggle) {
    const nextTheme = getNextTheme(normalized);
    themeToggle.textContent = nextTheme === 'christmas' ? '🎄' : nextTheme === 'dark' ? '🌙' : '☀️';
    const label = nextTheme === 'christmas' ? 'Christmas Theme' : nextTheme === 'dark' ? 'Dark Mode' : 'Light Mode';
    themeToggle.setAttribute('aria-label', label);
    themeToggle.setAttribute('title', label);
  }
}

applyTheme(getSavedTheme());

if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const current =
      document.body.getAttribute('data-seasonal-theme') === 'christmas'
        ? 'christmas'
        : document.body.getAttribute('data-theme') || 'light';
    applyTheme(getNextTheme(current));
  });
}

function transitionToStep2(email, displayMessage) {
  activeEmail = email;
  requestCodeForm?.classList.add('hidden');
  resetPassForm?.classList.remove('hidden');
  if (fpSubtitle) {
    fpSubtitle.textContent = `Enter the 6-digit reset code for ${activeEmail} and set your new password.`;
  }
  showMessage(displayMessage);
  fpCodeInput?.focus();
}

// Step 1: Send Firebase Auth password reset link
if (requestCodeForm) {
  requestCodeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage();

    const email = fpEmailInput ? fpEmailInput.value.trim() : '';
    if (!email) {
      showMessage('Please enter your email address.', true);
      fpEmailInput?.focus();
      return;
    }

    setButtonLoading(sendCodeBtn, true, 'Sending...', 'Send Reset Link');

    try {
      const deadline = Date.now() + 4000;
      while (!window.LeyecoFirebaseSDK?.sendFirebasePasswordReset && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (window.LeyecoFirebaseSDK?.sendFirebasePasswordReset) {
        const fbRes = await window.LeyecoFirebaseSDK.sendFirebasePasswordReset(email);
        if (!fbRes?.ok) {
          showMessage(fbRes?.error || 'Unable to send password reset email.', true);
          return;
        }
        showMessage(
          fbRes.message || `If a Firebase account exists for ${email}, a password reset link has been sent to your inbox.`
        );
        if (fpSubtitle) {
          fpSubtitle.textContent = `Check your inbox (${email}) for the Firebase password reset link.`;
        }
        return;
      }

      const res = await window.LeyecoData.fetch('auth/forgot_password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json();

        if (!res.ok || !data.success) {
          showMessage(data.error || 'Unable to send password reset email.', true);
          return;
        }

        if (data.firebaseResetLinkSent) {
          showMessage(
            data.message || `If a Firebase account exists for ${email}, a password reset link has been sent to your inbox.`
          );
          if (fpSubtitle) {
            fpSubtitle.textContent = `Check your inbox (${email}) for the Firebase password reset link.`;
          }
          return;
        }

        transitionToStep2(
          email,
          data.message || `A password reset link has been sent to ${email}.`
        );
        return;
      }

      showMessage('Password recovery service is unavailable. Please try again.', true);
    } catch (err) {
      showMessage('Unable to connect to Firebase Authentication. Please try again.', true);
    } finally {
      setButtonLoading(sendCodeBtn, false, 'Sending...', 'Send Reset Link');
    }
  });
}

// Back to Step 1
if (backToEmailBtn) {
  backToEmailBtn.addEventListener('click', () => {
    hideMessage();
    resetPassForm?.classList.add('hidden');
    requestCodeForm?.classList.remove('hidden');
    if (fpSubtitle) {
      fpSubtitle.textContent = 'Enter your email to receive a password reset code.';
    }
    fpEmailInput?.focus();
  });
}

// Step 2: Verify code & update password
if (resetPassForm) {
  resetPassForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage();

    const code = fpCodeInput ? fpCodeInput.value.trim() : '';
    const newPassword = newPassInput ? newPassInput.value : '';
    const confirmPassword = confirmPassInput ? confirmPassInput.value : '';

    if (!code) {
      showMessage('Please enter your 6-digit reset code.', true);
      fpCodeInput?.focus();
      return;
    }

    if (newPassword.length < 6) {
      showMessage('New password must be at least 6 characters.', true);
      newPassInput?.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      showMessage('New Password and Confirm New Password do not match.', true);
      confirmPassInput?.focus();
      return;
    }

    setButtonLoading(resetPassBtn, true, 'Updating...', 'Update Password');

    try {
      const res = await window.LeyecoData.fetch('auth/reset_password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: activeEmail,
          code,
          password: newPassword,
        }),
      });

      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json();

        if (!res.ok || !data.success) {
          showMessage(data.error || 'Unable to update password.', true);
          return;
        }

        showMessage(data.message || 'Password updated successfully! Redirecting to Sign In...');
        resetPassForm.reset();
        setTimeout(() => {
          window.location.href = './index.html';
        }, 1300);
        return;
      }

      showMessage('Unable to reach password recovery server. Please try again.', true);
    } catch (err) {
      showMessage('Unable to connect to password recovery server. Please try again.', true);
    } finally {
      setButtonLoading(resetPassBtn, false, 'Updating...', 'Update Password');
    }
  });
}
