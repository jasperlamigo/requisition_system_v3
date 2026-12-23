(function () {
  "use strict";

  const htmlEl = document.documentElement;
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const themeIcon = document.getElementById("themeIcon");
  const themeLabel = document.getElementById("themeLabel");

function isChristmasSeason() {
  return new Date().getMonth() === 11; // December ONLY
}

function normalizeThemeChoice(theme) {
  if (theme === "christmas") {
    return isChristmasSeason() ? "christmas" : "light";
  }
  return theme === "dark" ? "dark" : "light";
}

function getNextTheme(currentTheme) {
  const cur = normalizeThemeChoice(currentTheme);
  if (cur === "light") return "dark";
  if (cur === "dark") return isChristmasSeason() ? "christmas" : "light";
  return "light";
}

function syncAuthChristmasDecorations(enabled) {
  const existingSnow = document.getElementById("leyecoChristmasSnow");
  const existingLights = document.getElementById("leyecoChristmasLights");
  if (!enabled) {
    existingSnow?.remove?.();
    existingLights?.remove?.();
    return;
  }
  if (!existingSnow && document.body) {
    const snowLayer = document.createElement("div");
    snowLayer.id = "leyecoChristmasSnow";
    snowLayer.className = "christmas-snow-layer no-print";
    snowLayer.setAttribute("aria-hidden", "true");
    const glyphs = ["❄", "❅", "•", "❄", "•"];
    for (let i = 0; i < 20; i++) {
      const flake = document.createElement("span");
      flake.className = "xmas-flake";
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
  const topbar = document.querySelector("header.topbar");
  if (!existingLights && topbar) {
    const lightsBar = document.createElement("div");
    lightsBar.id = "leyecoChristmasLights";
    lightsBar.className = "christmas-lights-bar no-print";
    lightsBar.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 18; i++) {
      const bulb = document.createElement("span");
      bulb.className = "xmas-bulb";
      lightsBar.appendChild(bulb);
    }
    topbar.appendChild(lightsBar);
  }
}

function applyTheme(theme) {
  const normalized = normalizeThemeChoice(theme);
  const isChristmas = normalized === "christmas";
  const baseMode = isChristmas || normalized === "dark" ? "dark" : "light";

  htmlEl.setAttribute("data-theme", baseMode);
  document.body?.setAttribute("data-theme", baseMode);
  if (isChristmas) {
    htmlEl.setAttribute("data-seasonal-theme", "christmas");
    document.body?.setAttribute("data-seasonal-theme", "christmas");
  } else {
    htmlEl.removeAttribute?.("data-seasonal-theme");
    document.body?.removeAttribute?.("data-seasonal-theme");
  }
  localStorage.setItem("leyeco_theme", normalized);
  localStorage.setItem("theme", normalized);
  syncAuthChristmasDecorations(isChristmas);

  const nextTheme = getNextTheme(normalized);
  if (themeIcon) {
    themeIcon.textContent = nextTheme === "christmas" ? "🎄" : nextTheme === "dark" ? "🌙" : "☀️";
  }
  if (themeToggleBtn) {
    const label = nextTheme === "christmas" ? "Christmas Theme" : nextTheme === "dark" ? "Dark Mode" : "Light Mode";
    themeToggleBtn.setAttribute("aria-label", label);
    themeToggleBtn.setAttribute("title", label);
  }
}

applyTheme(localStorage.getItem("leyeco_theme") || localStorage.getItem("theme") || "light");

if (themeToggleBtn && !themeToggleBtn.dataset.bound) {
  themeToggleBtn.dataset.bound = "1";
  themeToggleBtn.addEventListener("click", () => {
    const current =
      htmlEl.getAttribute("data-seasonal-theme") === "christmas"
        ? "christmas"
        : htmlEl.getAttribute("data-theme") || "light";
    applyTheme(getNextTheme(current));
  });
}

const EYE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
const EYE_OFF_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

document.querySelectorAll(".toggle-pass").forEach((btn) => {
  if (btn.dataset.passBound) return;
  btn.dataset.passBound = "1";
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.target || "loginPassword";
    const input = document.getElementById(targetId);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    btn.innerHTML = isHidden ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
    btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
  });
});

// Mobile Sign In <-> Create Account switcher
const authDualCard = document.getElementById("authDualCard");
document.getElementById("mobileShowRegisterBtn")?.addEventListener("click", () => {
  window.LeyecoPendingApprovalScreen?.hide?.();
  authDualCard?.classList.add("mobile-show-register");
  document.body?.classList.add("auth-register-view");
  document.getElementById("leyecoInstallHeadsUp")?.remove?.();
  document.getElementById("leyecoIosInstallBanner")?.remove?.();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
document.getElementById("mobileBackToLoginBtn")?.addEventListener("click", () => {
  window.LeyecoPendingApprovalScreen?.hide?.();
  authDualCard?.classList.remove("mobile-show-register");
  document.body?.classList.remove("auth-register-view");
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// Dedicated Pending Admin Approval Notice Screen Controller
(function initPendingApprovalScreen() {
  const cardEl = document.getElementById("authDualCard") || document.querySelector(".auth-card");
  const panelEl = document.getElementById("pendingApprovalPanel");
  const nameEl = document.getElementById("pendingDetailName");
  const emailEl = document.getElementById("pendingDetailEmail");
  const deptEl = document.getElementById("pendingDetailDept");
  const roleEl = document.getElementById("pendingDetailRole");
  const statusEl = document.getElementById("pendingDetailStatus");
  const subtitleEl = document.getElementById("pendingApprovalSubtitle");
  const backBtn = document.getElementById("pendingBackToLoginBtn");
  const recheckBtn = document.getElementById("pendingRecheckGoogleBtn");

  function show(info = {}) {
    if (!panelEl || !cardEl) return false;
    const fullName = String(info.fullName || info.full_name || "Registered User").trim() || "Registered User";
    const email = String(info.email || "").trim() || "—";
    const dept = String(info.department || "").trim() || "Pending Assignment";
    const rolesList = Array.isArray(info.roles) && info.roles.length
      ? info.roles.map((r) => String(r || "").trim()).filter(Boolean)
      : [String(info.role || "").trim(), String(info.secondaryRole || info.secondary_role || "").trim()].filter(Boolean);
    const roleText = rolesList.length ? rolesList.join(" / ") : "Pending Admin Assignment";
    const statusText = String(info.status || "Pending Approval").trim() || "Pending Approval";

    if (nameEl) nameEl.textContent = fullName;
    if (emailEl) emailEl.textContent = email;
    if (deptEl) deptEl.textContent = dept;
    if (roleEl) roleEl.textContent = roleText;
    if (statusEl) statusEl.textContent = statusText;
    if (subtitleEl) {
      subtitleEl.textContent = info.customSubtitle ||
        "Your account is registered and currently waiting for the System Administrator to review and activate your access.";
    }

    cardEl.classList.remove("mobile-show-register");
    document.body?.classList.remove("auth-register-view");
    cardEl.classList.add("show-pending-approval");
    panelEl.classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }

  function hide() {
    if (!panelEl || !cardEl) return;
    cardEl.classList.remove("show-pending-approval");
    panelEl.classList.add("hidden");
  }

  if (backBtn && backBtn.tagName === "BUTTON") {
    backBtn.addEventListener("click", () => {
      hide();
      cardEl?.classList.remove("mobile-show-register");
      document.body?.classList.remove("auth-register-view");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  if (recheckBtn) {
    recheckBtn.addEventListener("click", () => {
      const gBtn = document.getElementById("googleSignInBtn");
      if (gBtn) gBtn.click();
    });
  }

  window.LeyecoPendingApprovalScreen = { show, hide };
})();

const authMessage = document.getElementById("authMessage");

function ensureAuthHeadsUpHelper() {
  if (window.LeyecoAuthHeadsUp) return window.LeyecoAuthHeadsUp;

  const esc = (v) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const iconSvg = () => '<img src="../../assets/requisition-logo.webp" alt="Requisition System" />';

  const getStack = () => {
    let stack = document.getElementById("leyecoHeadsUpStack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "leyecoHeadsUpStack";
      stack.className = "leyeco-headsup-stack no-print";
      stack.setAttribute("aria-live", "polite");
      stack.setAttribute("aria-atomic", "false");
      document.body.appendChild(stack);
    }
    return stack;
  };

  window.LeyecoAuthHeadsUp = {
    clear() {
      const stack = document.getElementById("leyecoHeadsUpStack");
      if (stack) stack.innerHTML = "";
    },
    show(text, isError = false, title = "") {
      const cleanMsg = String(text || "").trim();
      if (!cleanMsg) return;
      const stack = getStack();
      while (stack.children.length >= 2) {
        stack.lastElementChild?.remove();
      }
      const type = isError ? "error" : "success";
      const resolvedTitle = title || (isError ? "Action Required" : "Requisition System Notification");
      const card = document.createElement("div");
      card.className = `leyeco-headsup-toast type-${type}`;
      card.setAttribute("role", isError ? "alert" : "status");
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
        if (card.classList.contains("leaving")) return;
        card.classList.add("leaving");
        setTimeout(() => card.remove(), 220);
      };

      card.querySelector(".leyeco-headsup-close")?.addEventListener("click", (e) => {
        e.stopPropagation();
        dismiss();
      });
      card.addEventListener("click", dismiss);

      let touchStartY = 0;
      card.addEventListener("touchstart", (e) => {
        touchStartY = e.touches?.[0]?.clientY || 0;
      }, { passive: true });
      card.addEventListener("touchend", (e) => {
        const endY = e.changedTouches?.[0]?.clientY || 0;
        if (touchStartY && touchStartY - endY > 24) dismiss();
      }, { passive: true });

      stack.prepend(card);
      timer = setTimeout(dismiss, isError ? 6000 : 4500);
    },
  };
  return window.LeyecoAuthHeadsUp;
}

function hideAuthMessage() {
  if (authMessage) {
    authMessage.classList.add("hidden");
    authMessage.classList.remove("error", "success");
    authMessage.textContent = "";
  }
  ensureAuthHeadsUpHelper().clear();
}

function showAuthMessage(text, isError = false) {
  if (authMessage) {
    authMessage.classList.add("hidden");
  }
  ensureAuthHeadsUpHelper().show(text, isError, isError ? "Sign In Notice" : "Sign In");
}

function getRedirectForRole(role) {
  const normalized = (role || "").toLowerCase();
  if (normalized === "admin" || normalized === "super_admin") {
    return "../admin/dashboard.html";
  }
  if (normalized === "department head" || normalized === "depthead" || normalized === "approver") {
    return "../approvals/dept_head.html";
  }
  if (normalized === "warehouse head" || normalized === "warehouse section head" || normalized === "warehousecheck") {
    return "../approvals/warehouse_check.html";
  }
  if (normalized === "budget officer" || normalized === "budget") {
    return "../approvals/budget_officer.html";
  }
  if (normalized === "internal auditor" || normalized === "auditor") {
    return "../approvals/auditor.html";
  }
  if (normalized === "general manager" || normalized === "gm") {
    return "../approvals/general_manager.html";
  }
  if (
    normalized === "bac" ||
    normalized === "bac member" ||
    normalized === "bac member 2" ||
    normalized === "bac vice-chairperson" ||
    normalized === "bac vice -chairperson" ||
    normalized === "bac chairperson"
  ) {
    return "../bac/abstract.html";
  }
  if (normalized === "supplier") {
    return "../supplier/dashboard.html";
  }
  if (
    normalized === "bac secretary" ||
    normalized === "bac_secretary"
  ) {
    return "../bac/canvassing.html";
  }
  return "../requestor/dashboard.html";
}

function completeLogin(user) {
  if (user && (user.provider === "Google" || !user.dbBacked)) {
    const alreadyCloudLogged = Boolean(user.loginEventRecorded);
    window.LeyecoData?.fetch?.("auth/record_login_event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: user.full_name || user.name || "",
        email: user.email || "",
        role: user.role || "",
        department: user.department || "",
        method: user.provider === "Google" ? "Google Sign-In" : (user.provider || "Credentials"),
        status: "Success",
        skipCloudWrite: alreadyCloudLogged,
        skipServerNotif: alreadyCloudLogged,
      }),
    }).catch(() => {});
  }
  const loginSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sessionUser = Object.assign({}, user, { loginSessionId });
  try {
    sessionStorage.removeItem("leyeco_sig_verified_session");
    sessionStorage.removeItem("leyeco_session_login_sig_v1");
    sessionStorage.removeItem("leyeco_sig_gate_pending");
    sessionStorage.setItem("leyeco_login_session_id", loginSessionId);
  } catch (e) {
    // ignore
  }
  try {
    localStorage.removeItem("leyeco_avatars_v1");
    localStorage.removeItem("leyeco_current_user");
    localStorage.removeItem("leyeco_firebase_session_v1");
  } catch (e) {
    // ignore
  }
  const greetingMode = sessionUser.loginGreetingMode || "none";
  const displayName = sessionUser.full_name || sessionUser.name || sessionUser.email;
  let targetRedirect = sessionUser.redirect || getRedirectForRole(sessionUser.role);
  const primaryRoleNorm = String(sessionUser.role || "").trim().toLowerCase();
  const secondaryRoleRaw = String(sessionUser.secondary_role || sessionUser.secondaryRole || "").trim();
  const rolesList = Array.isArray(sessionUser.roles) && sessionUser.roles.length
    ? sessionUser.roles.map((r) => String(r || "").trim()).filter(Boolean)
    : [sessionUser.role, secondaryRoleRaw].map((r) => String(r || "").trim()).filter(Boolean);
  const firstNonReqRole = rolesList.find((r) => {
    const rl = r.toLowerCase();
    return rl !== "requestor" && rl !== "requester";
  });
  if (
    (primaryRoleNorm === "requestor" || primaryRoleNorm === "requester") &&
    firstNonReqRole
  ) {
    targetRedirect = getRedirectForRole(firstNonReqRole);
  }
  try {
    const nextRaw = new URLSearchParams(window.location.search || "").get("next") || "";
    const roleLower = String(sessionUser.role || "").trim().toLowerCase();
    const isAdmin = roleLower === "admin" || roleLower === "super_admin";
    if (
      nextRaw &&
      nextRaw.startsWith("/html/") &&
      !nextRaw.startsWith("//") &&
      !/[\r\n]/.test(nextRaw) &&
      (!nextRaw.toLowerCase().includes("/admin/") || isAdmin)
    ) {
      targetRedirect = nextRaw;
    }
  } catch (e) {
    // ignore invalid query params
  }
  const emailPortalUrl = targetRedirect.startsWith("/html/")
    ? targetRedirect
    : `/html/${String(targetRedirect || "").replace(/^\.\.\//, "")}`;
  hideAuthMessage();

  let welcomeEmailPromise = Promise.resolve();
  if (greetingMode === "first_login" || greetingMode === "welcome_back") {
    const isFirstLogin = greetingMode === "first_login";
    const emailTitle = isFirstLogin
      ? "Welcome to Requisition System!"
      : `Welcome back, ${displayName}!`;
    const emailMessage = isFirstLogin
      ? `Welcome to the Requisition System, ${displayName} (${sessionUser.role})! Your account is ready to use.`
      : `Welcome back to the Requisition System, ${displayName} (${sessionUser.role})! It has been over a month since your last sign-in.`;

    try {
      sessionStorage.setItem(
        "leyeco_pending_welcome_toast_v1",
        JSON.stringify({
          title: emailTitle,
          message: emailMessage,
          type: "info",
          ref: String(sessionUser.email || "").trim().toLowerCase(),
          uid: String(sessionUser.uid || "").trim(),
          email: String(sessionUser.email || "").trim().toLowerCase(),
          greetingMode,
          createdAt: Date.now(),
        })
      );
    } catch (_e) {
      // ignore storage errors
    }

    if (sessionUser.email && typeof fetch === "function") {
      try {
        welcomeEmailPromise = fetch("/api/notifications/email", {
          method: "POST",
          credentials: "same-origin",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "LeyecoApp",
          },
          body: JSON.stringify({
            to: [sessionUser.email],
            title: emailTitle,
            message: emailMessage,
            ref: sessionUser.email,
            stage: `${sessionUser.role} Portal`,
            actions: [
              {
                label: "Open Portal",
                url: emailPortalUrl,
                variant: "primary",
              },
            ],
          }),
        }).catch(() => {});
      } catch (e) {
        // ignore offline email dispatch errors
      }
    }
  }

  Promise.race([
    welcomeEmailPromise,
    new Promise((resolve) => setTimeout(resolve, greetingMode === "first_login" || greetingMode === "welcome_back" ? 1200 : 150)),
  ]).finally(() => {
    window.location.href = targetRedirect;
  });
}

// Show redirect prompt if redirected by Session Guard
(function checkAuthGuardNotice() {
  try {
    const params = new URLSearchParams(window.location.search);
    const authReason = params.get("auth");
    if (authReason === "required") {
      showAuthMessage("Please sign in with an authorized account to access that portal.", true);
    } else if (authReason === "sig_required") {
      showAuthMessage("Signature required. Please sign in and draw your signature to enter your portal.", true);
    } else if (authReason === "expired") {
      showAuthMessage("Your session expired or ended. Please sign in again.", true);
    }
  } catch (e) {
    // ignore
  }
})();

const loginForm = document.getElementById("loginForm");
const forgotPasswordLink = document.getElementById("forgotPasswordLink");
if (forgotPasswordLink) {
  forgotPasswordLink.classList.remove("hidden");
}

if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAuthMessage();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const submitBtn = loginForm.querySelector('button[type="submit"]');

    if (submitBtn) {
      submitBtn.disabled = true;
      (submitBtn.querySelector(".auth-btn-label") || submitBtn).textContent = "Signing in...";
    }

    try {
      const res = await window.LeyecoData.fetch("auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        if (res.ok && data.success && data.user) {
          completeLogin(
            Object.assign({}, data.user, {
              authSource: "server",
              redirect: data.redirect,
              loginGreetingMode: data.user.loginGreetingMode || data.loginGreetingMode || "none",
            })
          );
          return;
        }
        if (data?.pendingApproval) {
          const shown = window.LeyecoPendingApprovalScreen?.show?.(
            Object.assign({ email }, data.pendingUser || {}, { status: "Pending Approval" })
          );
          if (!shown) {
            showAuthMessage(data.error || "Account status: Pending Approval.", true);
          }
          return;
        }
        showAuthMessage(data.error || "Invalid email or password.", true);
        return;
      }

      showAuthMessage("Authentication server is unavailable. Please try again.", true);
    } catch (err) {
      showAuthMessage("Unable to connect to authentication server. Please try again.", true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        (submitBtn.querySelector(".auth-btn-label") || submitBtn).textContent = "Sign In";
      }
    }
  });
}

if (window.location.protocol === "file:") {
  showAuthMessage(
    "This app cannot run directly from a local file. Please open the live web link in Chrome/Edge or run the server (http://localhost:3000).",
    true
  );
}

let googleTokenClient = null;
let activeGoogleBtn = null;

function setGoogleButtonBusy(btn, busy) {
  if (!btn) return;
  const labelSpan = btn.querySelector("span");
  btn.disabled = busy;
  if (labelSpan) {
    labelSpan.textContent = busy ? "Connecting to Google..." : "Continue with Google";
  }
}

async function waitForFirebaseSdk(timeoutMs = 15000) {
  if (window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.signInWithGoogle === "function") {
    return window.LeyecoFirebaseSDK;
  }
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
        window.removeEventListener("leyeco:firebase-sdk-ready", onReady);
      } catch (_e) {
        // ignore
      }
      resolve(sdk || window.LeyecoFirebaseSDK || null);
    };
    const onReady = () => {
      if (window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.signInWithGoogle === "function") {
        finish(window.LeyecoFirebaseSDK);
      }
    };
    try {
      window.addEventListener("leyeco:firebase-sdk-ready", onReady, { once: true });
    } catch (_e) {
      // ignore
    }
    pollId = setInterval(onReady, 80);
    timerId = setTimeout(() => finish(window.LeyecoFirebaseSDK || null), timeoutMs);
  });
}

function handleGoogleSignInOutcome(res) {
  if (res && res.ok && res.user) {
    completeLogin(
      Object.assign({}, res.user, {
        provider: "Google",
        authSource: "firebase",
        redirect: res.redirect,
      })
    );
    return;
  }
  if (res?.redirecting) {
    return;
  }
  if (res?.pendingApproval || res?.alreadyPending) {
    hideAuthMessage();
    const shown = window.LeyecoPendingApprovalScreen?.show?.({
      fullName: res.fullName || res.displayName || "",
      email: res.email || "",
      department: res.department || "",
      role: res.role || "",
      secondaryRole: res.secondaryRole || "",
      roles: Array.isArray(res.roles) ? res.roles : undefined,
      status: res.status || "Pending Approval",
    });
    if (!shown) {
      showAuthMessage(
        res.error || "Account status: Pending Approval. Please wait for the Administrator to activate your account.",
        false
      );
    }
    return;
  }
  if (res?.notRegistered) {
    window.LeyecoPendingApprovalScreen?.hide?.();
    showAuthMessage(
      res.error || "Complete your Department, Gender, and Role in Create Account, then click Register.",
      !res.googleVerified
    );
    const regNameEl = document.getElementById("regName");
    const regEmailEl = document.getElementById("regEmail");
    if (regNameEl && res.displayName && !regNameEl.value.trim()) {
      regNameEl.value = res.displayName;
      regNameEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (regEmailEl && res.email) {
      regEmailEl.value = res.email;
      regEmailEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (res.googleVerified && res.email) {
      window.dispatchEvent(
        new CustomEvent("leyeco:google-reg-verified", {
          detail: {
            uid: res.uid || "",
            email: res.email,
            displayName: res.displayName || "",
            photoURL: res.photoURL || "",
          },
        })
      );
    }
    if (authDualCard) {
      authDualCard.classList.add("mobile-show-register");
      document.body?.classList.add("auth-register-view");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    setTimeout(() => {
      const focusEl =
        regNameEl && !regNameEl.value.trim()
          ? regNameEl
          : document.getElementById("regDepartment") || regEmailEl;
      focusEl?.focus?.();
    }, 120);
    return;
  }
  if (res?.isNewPending && res?.error) {
    showAuthMessage(res.error, false);
    return;
  }
  if (res?.cancelled) {
    hideAuthMessage();
    return;
  }
  if (res?.error) {
    showAuthMessage(res.error, true);
    return;
  }
  hideAuthMessage();
}

const googleSignInBtn = document.getElementById("googleSignInBtn");
if (googleSignInBtn) {
  googleSignInBtn.addEventListener("click", async () => {
    if (googleSignInBtn.disabled) return;
    hideAuthMessage();
    setGoogleButtonBusy(googleSignInBtn, true);
    try {
      // Call signInWithGoogle synchronously before any await when SDK is already loaded
      // so browsers preserve user activation and never block the Google popup.
      const readySdk =
        window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.signInWithGoogle === "function"
          ? window.LeyecoFirebaseSDK
          : null;
      let res;
      if (readySdk) {
        const signInPromise = readySdk.signInWithGoogle();
        res = await signInPromise;
      } else {
        const sdk = await waitForFirebaseSdk(15000);
        if (!sdk || typeof sdk.signInWithGoogle !== "function") {
          showAuthMessage(
            window.location.protocol === "file:"
              ? "Google Sign-In requires opening the app through its web link (not a local HTML file)."
              : "Google Sign-In service is still loading or blocked by your browser. Please check your internet connection, disable strict tracker blockers, or sign in with your email and password.",
            true
          );
          return;
        }
        res = await sdk.signInWithGoogle();
      }
      handleGoogleSignInOutcome(res);
    } catch (err) {
      showAuthMessage(
        err?.message || "Unable to complete Google Sign-In. Please allow popups or sign in with your email and password.",
        true
      );
    } finally {
      setGoogleButtonBusy(googleSignInBtn, false);
    }
  });

  // Only consume redirect result when this tab explicitly initiated a Google redirect fallback
  (async () => {
    let hasPendingRedirect = false;
    try {
      hasPendingRedirect = sessionStorage.getItem("leyeco_google_redirect_pending") === "1";
    } catch (_e) {
      hasPendingRedirect = false;
    }
    if (!hasPendingRedirect) return;
    try {
      const sdk = await waitForFirebaseSdk(15000);
      if (!sdk || typeof sdk.consumeGoogleRedirectResult !== "function") return;
      const redirectRes = await sdk.consumeGoogleRedirectResult();
      if (redirectRes) {
        handleGoogleSignInOutcome(redirectRes);
      }
    } catch (err) {
      // Ignore redirect probe errors on normal loads
    }
  })();
}

document.querySelectorAll('.social-btn[data-provider="Google"]').forEach((btn) => {
  btn.addEventListener("click", () => {
    googleSignInBtn?.click();
  });
});
})();
