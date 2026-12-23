(function () {
  "use strict";

  // 1. DARK / LIGHT MODE TOGGLE (Synced with index.html)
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

function syncCreateAccChristmasDecorations(enabled) {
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
  if (existingLights) existingLights.remove();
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
  syncCreateAccChristmasDecorations(isChristmas);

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

// 2. SHOW / HIDE PASSWORD BUTTONS (Eye SVG Icon)
const REG_EYE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
const REG_EYE_OFF_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

document.querySelectorAll(".toggle-pass").forEach((btn) => {
  if (btn.dataset.passBound) return;
  btn.dataset.passBound = "1";
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    btn.innerHTML = isHidden ? REG_EYE_OFF_ICON_SVG : REG_EYE_ICON_SVG;
    btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
  });
});

// 3. CREATE ACCOUNT FORM SUBMIT
const createAccForm = document.getElementById("createAccForm");
const authMessage = document.getElementById("regAuthMessage") || document.getElementById("authMessage");

function ensureRegHeadsUpHelper() {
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

function showMessage(text, isError = false) {
  if (authMessage) {
    authMessage.classList.add("hidden");
  }
  ensureRegHeadsUpHelper().show(text, isError, isError ? "Registration Notice" : "Account Registration");
}

const regRoleSelect = document.getElementById("regRole");
const regSecondaryRoleSelect = document.getElementById("regSecondaryRole");
const regAddRoleBtn = document.getElementById("regAddRoleBtn");
const regExtraRolePicker = document.getElementById("regExtraRolePicker");
const regConfirmAddRoleBtn = document.getElementById("regConfirmAddRoleBtn");
const regCancelAddRoleBtn = document.getElementById("regCancelAddRoleBtn");
const regSelectedRolesChips = document.getElementById("regSelectedRolesChips");
const cachedAdminOptionEl =
  regRoleSelect?.querySelector?.('option[data-admin-role-option], option[value="Admin"]') || null;
const cachedSecAdminOptionEl =
  regSecondaryRoleSelect?.querySelector?.('option[data-admin-role-option], option[value="Admin"]') || null;
let knownHasDatabaseAdmin = null;
let selectedExtraRoles = [];

const MULTI_ROLE_NON_ADMIN_OPTIONS = [
  "Requestor",
  "Department Head",
  "Warehouse Head",
  "Budget Officer",
  "Internal Auditor",
  "General Manager",
  "BAC Member",
  "BAC Vice-Chairperson",
  "BAC Chairperson",
  "BAC Secretary",
];

function canonRoleAlias(r) {
  const s = String(r || "").trim().toLowerCase();
  if (s === "warehouse head" || s === "warehouse section head") return "warehouse head";
  if (s === "auditor" || s === "internal auditor") return "internal auditor";
  if (s === "bac vice -chairperson" || s === "bac vice-chairperson") return "bac vice-chairperson";
  if (s === "bac secretary" || s === "bac_secretary") return "bac_secretary";
  if (s === "requester" || s === "requestor") return "requestor";
  return s;
}

function getAllSelectedRegRoles() {
  const primary = String(regRoleSelect?.value || "").trim();
  const seen = new Set();
  const list = [];
  const push = (r) => {
    const clean = String(r || "").trim();
    if (!clean) return;
    const key = canonRoleAlias(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push(clean);
  };
  if (primary) push(primary);
  if (primary !== "Admin") {
    selectedExtraRoles.forEach((r) => {
      if (String(r || "").trim() !== "Admin") push(r);
    });
  }
  return list;
}

function renderSelectedRegRolesChips() {
  if (!regSelectedRolesChips) return;
  const primary = String(regRoleSelect?.value || "").trim();
  const isAdminPrimary = primary === "Admin";
  if (regAddRoleBtn) {
    regAddRoleBtn.classList.toggle("hidden", isAdminPrimary);
  }
  if (isAdminPrimary) {
    selectedExtraRoles = [];
    regExtraRolePicker?.classList.add("hidden");
  }
  const allRoles = getAllSelectedRegRoles();
  if (!allRoles.length || (allRoles.length === 1 && !selectedExtraRoles.length)) {
    regSelectedRolesChips.innerHTML = "";
    regSelectedRolesChips.classList.add("hidden");
    return;
  }
  const extraChips = allRoles.filter((r) => canonRoleAlias(r) !== canonRoleAlias(primary));
  if (!extraChips.length) {
    regSelectedRolesChips.classList.add("hidden");
    regSelectedRolesChips.innerHTML = "";
    return;
  }
  regSelectedRolesChips.classList.remove("hidden");
  regSelectedRolesChips.innerHTML = extraChips
    .map((r) => {
      const safe = String(r).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
      return `<span class="reg-role-chip">
        <span>${safe}</span>
        <button type="button" class="reg-role-chip-remove" data-remove-role="${safe}" aria-label="Remove ${safe}" title="Remove ${safe}">&#10005;</button>
      </span>`;
    })
    .join("");
  regSelectedRolesChips.querySelectorAll("[data-remove-role]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-remove-role") || "";
      const targetKey = canonRoleAlias(target);
      selectedExtraRoles = selectedExtraRoles.filter((x) => canonRoleAlias(x) !== targetKey);
      renderSelectedRegRolesChips();
      refreshExtraRolePickerOptions();
      saveRegistrationDraft();
    });
  });
}

function refreshExtraRolePickerOptions() {
  if (!regSecondaryRoleSelect) return;
  const chosenKeys = new Set(getAllSelectedRegRoles().map(canonRoleAlias));
  const opts = ['<option value="">Select additional role...</option>'];
  MULTI_ROLE_NON_ADMIN_OPTIONS.forEach((roleName) => {
    if (!chosenKeys.has(canonRoleAlias(roleName))) {
      opts.push(`<option value="${roleName}">${roleName}</option>`);
    }
  });
  regSecondaryRoleSelect.innerHTML = opts.join("");
}

function bindMultiRolePicker() {
  if (!regAddRoleBtn || regAddRoleBtn.dataset.bound) return;
  regAddRoleBtn.dataset.bound = "1";
  regAddRoleBtn.addEventListener("click", () => {
    if (String(regRoleSelect?.value || "").trim() === "Admin") {
      showMessage("Admin role cannot be combined with other roles.", true);
      return;
    }
    refreshExtraRolePickerOptions();
    regExtraRolePicker?.classList.remove("hidden");
    regSecondaryRoleSelect?.focus?.();
  });
  regCancelAddRoleBtn?.addEventListener("click", () => {
    regExtraRolePicker?.classList.add("hidden");
    if (regSecondaryRoleSelect) regSecondaryRoleSelect.value = "";
  });
  const confirmAdd = () => {
    const picked = String(regSecondaryRoleSelect?.value || "").trim();
    if (!picked) {
      showMessage("Please choose a role from the dropdown first.", true);
      return;
    }
    if (picked === "Admin") {
      showMessage("Admin cannot be added in multi-role selection.", true);
      return;
    }
    const pickedKey = canonRoleAlias(picked);
    if (getAllSelectedRegRoles().some((x) => canonRoleAlias(x) === pickedKey)) {
      showMessage(`${picked} is already selected.`, true);
      return;
    }
    if (!String(regRoleSelect?.value || "").trim() || canonRoleAlias(regRoleSelect?.value) === "requestor") {
      // Promote first real approver/BAC role if primary was empty or redundant Requestor
      if (regRoleSelect) regRoleSelect.value = picked;
    } else {
      selectedExtraRoles.push(picked);
    }
    if (regSecondaryRoleSelect) regSecondaryRoleSelect.value = "";
    regExtraRolePicker?.classList.add("hidden");
    renderSelectedRegRolesChips();
    refreshExtraRolePickerOptions();
    saveRegistrationDraft();
  };
  regConfirmAddRoleBtn?.addEventListener("click", confirmAdd);
  regRoleSelect?.addEventListener("change", () => {
    const nextPrimaryKey = canonRoleAlias(regRoleSelect.value);
    if (nextPrimaryKey) {
      selectedExtraRoles = selectedExtraRoles.filter((x) => canonRoleAlias(x) !== nextPrimaryKey);
    }
    renderSelectedRegRolesChips();
    refreshExtraRolePickerOptions();
  });
}
bindMultiRolePicker();

function applyAdminRoleVisibility(hasDbAdmin) {
  knownHasDatabaseAdmin = Boolean(hasDbAdmin);
  if (regSecondaryRoleSelect) {
    const secAdminOpt = regSecondaryRoleSelect.querySelector?.('option[data-admin-role-option], option[value="Admin"]');
    if (regSecondaryRoleSelect.value === "Admin") {
      regSecondaryRoleSelect.value = "";
    }
    if (secAdminOpt) secAdminOpt.remove?.();
  }
  if (!regRoleSelect) return;
  const existingOpt = regRoleSelect.querySelector?.('option[data-admin-role-option], option[value="Admin"]');
  if (hasDbAdmin) {
    if (regRoleSelect.value === "Admin") {
      regRoleSelect.value = "";
    }
    if (existingOpt) existingOpt.remove?.();
  } else {
    if (!existingOpt && cachedAdminOptionEl) {
      regRoleSelect.appendChild?.(cachedAdminOptionEl);
    }
    if (regSecondaryRoleSelect && cachedSecAdminOptionEl && !hasDbAdmin) {
      // Admin cannot be assigned as a secondary role
      cachedSecAdminOptionEl.remove?.();
    }
  }
}

const ADMIN_RECREATE_TOKEN_KEY = "leyeco_admin_recreate_token_v1";

function readAdminRecreateToken() {
  try {
    return String(localStorage.getItem(ADMIN_RECREATE_TOKEN_KEY) || "").trim();
  } catch (_e) {
    return "";
  }
}

function clearAdminRecreateToken() {
  try {
    localStorage.removeItem(ADMIN_RECREATE_TOKEN_KEY);
  } catch (_e) {
    // ignore
  }
}

async function syncAdminRoleVisibility() {
  if (!regRoleSelect) return true;
  let blockAdmin = true;
  try {
    if (window.LeyecoData?.fetch) {
      const localToken = readAdminRecreateToken();
      const headers = localToken ? { "X-Admin-Recovery-Token": localToken } : undefined;
      const res = await window.LeyecoData.fetch("auth/admin_status", {
        method: "GET",
        cache: "no-store",
        headers,
      });
      const ct = res.headers?.get?.("content-type") || "";
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        const known = Boolean(data?.cloudKnown || data?.serverKnown);
        const canShow =
          typeof data?.canShowAdminRole === "boolean"
            ? data.canShowAdminRole
            : !Boolean(data?.hasDatabaseAdmin) && (!Boolean(data?.recoveryRequired) || Boolean(data?.recoveryTokenValid));
        blockAdmin = known ? !canShow : true;
        applyAdminRoleVisibility(blockAdmin);
        return blockAdmin;
      }
    }
  } catch (e) {
    // Fail-closed: keep Admin option hidden if Firebase/server status check fails
  }

  applyAdminRoleVisibility(blockAdmin);
  return blockAdmin;
}

if (regRoleSelect) {
  syncAdminRoleVisibility();
  window.addEventListener?.("leyeco:firebase-auth-changed", () => {
    syncAdminRoleVisibility();
  });
}

// 3B. REAL EMAIL VERIFICATION (GOOGLE ONLINE OR 6-DIGIT CODE SENT TO REAL INBOX)
const regEmailInput = document.getElementById("regEmail");
const regSendCodeBtn = document.getElementById("regSendCodeBtn");
const regGoogleVerifyBtn = document.getElementById("regGoogleVerifyBtn");
const regEmailVerifyBox = document.getElementById("regEmailVerifyBox");
const regEmailCodeInput = document.getElementById("regEmailCode");
const regVerifyCodeBtn = document.getElementById("regVerifyCodeBtn");
const regEmailVerifiedBadge = document.getElementById("regEmailVerifiedBadge");
const regEmailVerifyStatus = document.getElementById("regEmailVerifyStatus");
const regPasswordInput = document.getElementById("regPassword");
const regConfirmPasswordInput = document.getElementById("regConfirmPassword");

const BASIC_EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
let verifiedEmailAddress = "";
let emailVerificationToken = "";
let googleVerifiedProfile = null;
let codeRequestedForEmail = "";
let resendCooldownTimer = null;
let resendCooldownRemaining = 0;

function isGoogleVerifiedForEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  return Boolean(googleVerifiedProfile && clean && googleVerifiedProfile.email === clean);
}

const regPasswordOptTag = document.getElementById("regPasswordOptTag");
const regConfirmPassOptTag = document.getElementById("regConfirmPassOptTag");
const regPasswordOptionalHint = document.getElementById("regPasswordOptionalHint");

function showPendingApprovalNotice(info = {}) {
  if (window.LeyecoPendingApprovalScreen?.show) {
    return window.LeyecoPendingApprovalScreen.show(info);
  }
  const cardEl = document.querySelector(".auth-card");
  const panelEl = document.getElementById("pendingApprovalPanel");
  if (!cardEl || !panelEl) return false;
  const nameEl = document.getElementById("pendingDetailName");
  const emailEl = document.getElementById("pendingDetailEmail");
  const deptEl = document.getElementById("pendingDetailDept");
  const roleEl = document.getElementById("pendingDetailRole");
  const statusEl = document.getElementById("pendingDetailStatus");
  const subtitleEl = document.getElementById("pendingApprovalSubtitle");

  const rolesList = Array.isArray(info.roles) && info.roles.length
    ? info.roles.filter(Boolean)
    : [String(info.role || "").trim(), String(info.secondaryRole || info.secondary_role || "").trim()].filter(Boolean);
  if (nameEl) nameEl.textContent = String(info.fullName || info.full_name || "Registered User").trim() || "Registered User";
  if (emailEl) emailEl.textContent = String(info.email || "").trim() || "—";
  if (deptEl) deptEl.textContent = String(info.department || "").trim() || "Pending Assignment";
  if (roleEl) roleEl.textContent = rolesList.length ? rolesList.join(" / ") : "Pending Admin Assignment";
  if (statusEl) statusEl.textContent = String(info.status || "Pending Approval").trim() || "Pending Approval";
  if (subtitleEl && info.customSubtitle) subtitleEl.textContent = info.customSubtitle;

  cardEl.classList.add("show-pending-approval");
  panelEl.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
  return true;
}

function syncPasswordRequirementForVerification() {
  const isSupplier = String(regRoleSelect?.value || "").trim().toLowerCase() === "supplier";
  const deptSelect = document.getElementById("regDepartment");
  if (deptSelect) {
    deptSelect.required = !isSupplier;
    const deptGroup = deptSelect.closest(".input-group");
    if (deptGroup) deptGroup.style.display = isSupplier ? "none" : "";
    if (isSupplier && !deptSelect.value) {
      const opt = Array.from(deptSelect.options).find((o) => o.value === "External Supplier");
      if (!opt) {
        const extra = document.createElement("option");
        extra.value = "External Supplier";
        extra.textContent = "External Supplier";
        deptSelect.appendChild(extra);
      }
      deptSelect.value = "External Supplier";
    } else if (!isSupplier && deptSelect.value === "External Supplier") {
      deptSelect.value = "";
    }
  }
  const addRoleBtn = document.getElementById("regAddRoleBtn");
  if (addRoleBtn) addRoleBtn.style.display = isSupplier ? "none" : "";
  const currentEmail = String(regEmailInput?.value || "").trim().toLowerCase();
  const googleOk = isGoogleVerifiedForEmail(currentEmail);
  const regPasswordRow = document.getElementById("regPasswordRow");
  if (regPasswordRow) {
    regPasswordRow.classList.toggle("hidden", googleOk);
    regPasswordRow.style.display = googleOk ? "none" : "";
  }
  if (regPasswordInput) {
    regPasswordInput.required = !googleOk;
    if (googleOk) regPasswordInput.value = "";
    regPasswordInput.placeholder = "Create password";
    regPasswordInput.setCustomValidity?.("");
  }
  if (regConfirmPasswordInput) {
    regConfirmPasswordInput.required = !googleOk;
    if (googleOk) regConfirmPasswordInput.value = "";
    regConfirmPasswordInput.placeholder = "Confirm password";
    regConfirmPasswordInput.setCustomValidity?.("");
  }
  regPasswordOptTag?.classList.add("hidden");
  regConfirmPassOptTag?.classList.add("hidden");
  regPasswordOptionalHint?.classList.add("hidden");
}
regRoleSelect?.addEventListener("change", syncPasswordRequirementForVerification);

function setEmailVerifyStatus(text, tone = "info") {
  if (!regEmailVerifyStatus) return;
  if (!text) {
    regEmailVerifyStatus.textContent = "";
    regEmailVerifyStatus.className = "reg-verify-status hidden";
    return;
  }
  regEmailVerifyStatus.textContent = text;
  regEmailVerifyStatus.className = `reg-verify-status is-${tone}`;
}

function stopResendCooldown() {
  if (resendCooldownTimer) {
    clearInterval(resendCooldownTimer);
    resendCooldownTimer = null;
  }
  resendCooldownRemaining = 0;
}

function updateSendCodeButtonState() {
  const currentEmail = String(regEmailInput?.value || "").trim().toLowerCase();
  const googleOk = isGoogleVerifiedForEmail(currentEmail);

  if (regGoogleVerifyBtn) {
    const labelSpan = regGoogleVerifyBtn.querySelector("span") || regGoogleVerifyBtn;
    if (googleOk) {
      labelSpan.textContent = "Google Verified ✓";
      regGoogleVerifyBtn.classList.add("is-verified");
    } else {
      labelSpan.textContent = "Verify with Google";
      regGoogleVerifyBtn.classList.remove("is-verified");
    }
  }

  syncPasswordRequirementForVerification();

  if (!regSendCodeBtn) return;
  if ((verifiedEmailAddress && emailVerificationToken && currentEmail === verifiedEmailAddress) || googleOk) {
    regSendCodeBtn.textContent = "Verified ✓";
    regSendCodeBtn.disabled = true;
    regSendCodeBtn.classList.add("is-verified");
    return;
  }
  regSendCodeBtn.classList.remove("is-verified");
  if (resendCooldownRemaining > 0) {
    regSendCodeBtn.textContent = `Resend (${resendCooldownRemaining}s)`;
    regSendCodeBtn.disabled = true;
  } else {
    regSendCodeBtn.textContent = codeRequestedForEmail && codeRequestedForEmail === currentEmail ? "Resend Code" : "Send Code";
    regSendCodeBtn.disabled = false;
  }
}

function startResendCooldown(seconds = 45) {
  stopResendCooldown();
  resendCooldownRemaining = Math.max(1, Number(seconds) || 45);
  updateSendCodeButtonState();
  resendCooldownTimer = setInterval(() => {
    resendCooldownRemaining -= 1;
    if (resendCooldownRemaining <= 0) {
      stopResendCooldown();
    }
    updateSendCodeButtonState();
  }, 1000);
}

function resetEmailVerification({ keepStatus = false, resetCooldown = false } = {}) {
  verifiedEmailAddress = "";
  emailVerificationToken = "";
  googleVerifiedProfile = null;
  codeRequestedForEmail = "";
  if (resetCooldown) stopResendCooldown();
  if (regEmailVerifiedBadge) {
    regEmailVerifiedBadge.textContent = "✓ Verified";
    regEmailVerifiedBadge.classList.add("hidden");
  }
  if (regEmailVerifyBox) regEmailVerifyBox.classList.add("hidden");
  if (regEmailCodeInput) regEmailCodeInput.value = "";
  if (!keepStatus) setEmailVerifyStatus("");
  updateSendCodeButtonState();
}

function applyGoogleVerifiedRegistration(detail) {
  const email = String(detail?.email || "").trim().toLowerCase();
  if (!email) return;
  googleVerifiedProfile = {
    uid: String(detail.uid || "").trim(),
    email,
    displayName: String(detail.displayName || "").trim(),
    photoURL: String(detail.photoURL || "").trim(),
  };
  verifiedEmailAddress = email;
  emailVerificationToken = "";
  stopResendCooldown();
  const nameEl = document.getElementById("regName");
  if (nameEl && googleVerifiedProfile.displayName && !nameEl.value.trim()) {
    nameEl.value = googleVerifiedProfile.displayName;
  }
  if (regEmailInput) {
    regEmailInput.value = email;
  }
  if (regEmailVerifyBox) regEmailVerifyBox.classList.add("hidden");
  if (regEmailVerifiedBadge) {
    regEmailVerifiedBadge.textContent = "✓ Verified via Google";
    regEmailVerifiedBadge.classList.remove("hidden");
  }
  setEmailVerifyStatus(
    "Google verified! Your registration will save directly to Firebase online.",
    "success"
  );
  updateSendCodeButtonState();
}

window.addEventListener("leyeco:google-reg-verified", (ev) => {
  applyGoogleVerifiedRegistration(ev?.detail || {});
});

async function waitForCloudAuthSdk(timeoutMs = 15000) {
  if (window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.verifyGoogleForRegistration === "function") {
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
      if (window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.verifyGoogleForRegistration === "function") {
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

if (regGoogleVerifyBtn) {
  regGoogleVerifyBtn.addEventListener("click", async () => {
    if (regGoogleVerifyBtn.disabled) return;
    const labelSpan = regGoogleVerifyBtn.querySelector("span") || regGoogleVerifyBtn;
    regGoogleVerifyBtn.disabled = true;
    labelSpan.textContent = "Connecting to Google...";
    setEmailVerifyStatus("Opening Google verification popup...", "info");
    try {
      const readySdk =
        window.LeyecoFirebaseSDK && typeof window.LeyecoFirebaseSDK.verifyGoogleForRegistration === "function"
          ? window.LeyecoFirebaseSDK
          : null;
      let res;
      if (readySdk) {
        const verifyPromise = readySdk.verifyGoogleForRegistration();
        res = await verifyPromise;
      } else {
        const sdk = await waitForCloudAuthSdk(15000);
        if (!sdk || typeof sdk.verifyGoogleForRegistration !== "function") {
          const msg = "Google verification is unavailable right now. Please refresh or use Send Code.";
          setEmailVerifyStatus(msg, "error");
          showMessage(msg, true);
          return;
        }
        res = await sdk.verifyGoogleForRegistration();
      }
      if (!res?.ok) {
        if (res?.pendingApproval || res?.alreadyPending) {
          setEmailVerifyStatus("");
          const shown = showPendingApprovalNotice({
            fullName: res.fullName || "",
            email: res.email || "",
            department: res.department || "",
            role: res.role || "",
            secondaryRole: res.secondaryRole || "",
            status: res.status || "Pending Approval",
          });
          if (!shown) {
            showMessage(res.error || "Your account is already pending Administrator approval.", false);
          }
          return;
        }
        if (!res?.cancelled) {
          const msg = res?.error || "Unable to verify your Google account.";
          setEmailVerifyStatus(msg, "error");
          showMessage(msg, true);
        } else {
          setEmailVerifyStatus("");
        }
        return;
      }
      applyGoogleVerifiedRegistration(res);
      showMessage(`Google verified (${res.email})! Password is optional — complete your details and click Register.`, false);
      saveRegistrationDraft();
    } catch (err) {
      const msg = err?.message || "Unable to verify with Google right now.";
      setEmailVerifyStatus(msg, "error");
      showMessage(msg, true);
    } finally {
      regGoogleVerifyBtn.disabled = false;
      updateSendCodeButtonState();
    }
  });
}

async function callEmailVerificationRoute(route, serverFallbackPath, payload) {
  if (window.LeyecoData?.fetch) {
    try {
      const res = await window.LeyecoData.fetch(route, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "LeyecoApp" },
        body: JSON.stringify(payload),
      });
      const ct = res.headers?.get?.("content-type") || "";
      if (ct.includes("application/json")) {
        const data = await res.json();
        if (!(res.status === 503 && data?.fallbackRetry)) {
          return { ok: res.ok, status: res.status, data };
        }
      }
    } catch (_err) {
      // fall through to direct fetch
    }
  }
  const directRes = await fetch(serverFallbackPath, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Requested-With": "LeyecoApp" },
    body: JSON.stringify(payload),
  });
  const data = await directRes.json().catch(() => ({ success: false, error: "Unexpected server response." }));
  return { ok: directRes.ok, status: directRes.status, data };
}

if (regEmailInput) {
  regEmailInput.addEventListener("input", () => {
    const cur = regEmailInput.value.trim().toLowerCase();
    if (verifiedEmailAddress && cur !== verifiedEmailAddress) {
      resetEmailVerification({ keepStatus: true });
      setEmailVerifyStatus("Email changed. Please verify your new email address before registering.", "info");
    } else if (codeRequestedForEmail && cur !== codeRequestedForEmail) {
      resetEmailVerification({ keepStatus: false });
    }
  });
}

if (regEmailCodeInput) {
  regEmailCodeInput.addEventListener("input", () => {
    regEmailCodeInput.value = regEmailCodeInput.value.replace(/\D/g, "").slice(0, 6);
  });
  regEmailCodeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      regVerifyCodeBtn?.click?.();
    }
  });
}

if (regSendCodeBtn) {
  regSendCodeBtn.addEventListener("click", async () => {
    const email = String(regEmailInput?.value || "").trim().toLowerCase();
    if (!BASIC_EMAIL_RE.test(email)) {
      setEmailVerifyStatus("Please enter a valid real email address first (e.g. yourname@gmail.com).", "error");
      showMessage("Please enter a valid real email address first.", true);
      regEmailInput?.focus?.();
      return;
    }

    regSendCodeBtn.disabled = true;
    regSendCodeBtn.textContent = "Checking...";
    setEmailVerifyStatus("Validating email domain and sending 6-digit verification code...", "info");

    try {
      const { ok, data } = await callEmailVerificationRoute("auth/send_reg_code", "/api/db/auth/send-reg-code", { email });
      if (!ok || !data?.success) {
        const errMsg = data?.error || "Unable to send verification code to this email address.";
        setEmailVerifyStatus(errMsg, "error");
        showMessage(errMsg, true);
        if (Number(data?.retryAfterSec) > 0) {
          startResendCooldown(Number(data.retryAfterSec));
        } else {
          updateSendCodeButtonState();
        }
        return;
      }

      verifiedEmailAddress = "";
      emailVerificationToken = "";
      codeRequestedForEmail = email;
      if (regEmailVerifiedBadge) regEmailVerifiedBadge.classList.add("hidden");
      if (regEmailVerifyBox) regEmailVerifyBox.classList.remove("hidden");
      if (regEmailCodeInput) {
        regEmailCodeInput.value = "";
        regEmailCodeInput.focus();
      }
      const okMsg = data.message || `A 6-digit verification code was sent to ${email}.`;
      setEmailVerifyStatus(okMsg, "info");
      showMessage(okMsg, false);
      startResendCooldown(Number(data.cooldownSec) || 45);
    } catch (err) {
      const errMsg = "Unable to connect to the email verification service. Please try again.";
      setEmailVerifyStatus(errMsg, "error");
      showMessage(errMsg, true);
      updateSendCodeButtonState();
    }
  });
}

if (regVerifyCodeBtn) {
  regVerifyCodeBtn.addEventListener("click", async () => {
    const email = String(regEmailInput?.value || "").trim().toLowerCase();
    const code = String(regEmailCodeInput?.value || "").replace(/\D/g, "").trim();

    if (!BASIC_EMAIL_RE.test(email)) {
      setEmailVerifyStatus("Please enter a valid email address.", "error");
      regEmailInput?.focus?.();
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setEmailVerifyStatus("Please enter the exact 6-digit verification code from your email inbox.", "error");
      regEmailCodeInput?.focus?.();
      return;
    }

    regVerifyCodeBtn.disabled = true;
    regVerifyCodeBtn.textContent = "Verifying...";

    try {
      const { ok, data } = await callEmailVerificationRoute("auth/verify_reg_code", "/api/db/auth/verify-reg-code", {
        email,
        code,
      });
      if (!ok || !data?.success || !data?.verification_token) {
        const errMsg = data?.error || "Invalid or expired verification code.";
        setEmailVerifyStatus(errMsg, "error");
        showMessage(errMsg, true);
        return;
      }

      verifiedEmailAddress = email;
      emailVerificationToken = String(data.verification_token);
      stopResendCooldown();
      if (regEmailVerifyBox) regEmailVerifyBox.classList.add("hidden");
      if (regEmailVerifiedBadge) regEmailVerifiedBadge.classList.remove("hidden");
      updateSendCodeButtonState();
      const okMsg = data.message || "Email address verified! You can now complete your registration.";
      setEmailVerifyStatus(okMsg, "success");
      showMessage(okMsg, false);
    } catch (err) {
      const errMsg = "Unable to verify code right now. Please try again.";
      setEmailVerifyStatus(errMsg, "error");
      showMessage(errMsg, true);
    } finally {
      regVerifyCodeBtn.disabled = false;
      regVerifyCodeBtn.textContent = "Verify";
    }
  });
}

const REG_DRAFT_STORAGE_KEY = "leyeco_reg_draft_v1";
const regNameInputEl = document.getElementById("regName");
const regDepartmentSelectEl = document.getElementById("regDepartment");
const regGenderSelectEl = document.getElementById("regGender");

function saveRegistrationDraft() {
  if (!createAccForm) return;
  try {
    const draft = {
      full_name: String(regNameInputEl?.value || "").trim(),
      department: String(regDepartmentSelectEl?.value || ""),
      gender: String(regGenderSelectEl?.value || ""),
      role: String(regRoleSelect?.value || ""),
      secondary_role: String(selectedExtraRoles[0] || ""),
      extra_roles: selectedExtraRoles.slice(),
      email: String(regEmailInput?.value || "").trim(),
    };
    sessionStorage.setItem(REG_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch (e) {
    // ignore storage errors
  }
}

function clearRegistrationDraft() {
  try {
    sessionStorage.removeItem(REG_DRAFT_STORAGE_KEY);
  } catch (e) {
    // ignore
  }
}

function restoreRegistrationDraft() {
  if (!createAccForm) return;
  try {
    const raw = sessionStorage.getItem(REG_DRAFT_STORAGE_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== "object") return;
    if (regNameInputEl && !regNameInputEl.value && draft.full_name) {
      regNameInputEl.value = draft.full_name;
    }
    if (regDepartmentSelectEl && !regDepartmentSelectEl.value && draft.department) {
      const hasOpt = Array.from(regDepartmentSelectEl.options || []).some((o) => o.value === draft.department);
      if (hasOpt) regDepartmentSelectEl.value = draft.department;
    }
    if (regGenderSelectEl && !regGenderSelectEl.value && draft.gender) {
      const hasOpt = Array.from(regGenderSelectEl.options || []).some((o) => o.value === draft.gender);
      if (hasOpt) regGenderSelectEl.value = draft.gender;
    }
    if (regRoleSelect && !regRoleSelect.value && draft.role) {
      const hasOpt = Array.from(regRoleSelect.options || []).some((o) => o.value === draft.role);
      if (hasOpt) regRoleSelect.value = draft.role;
    }
    // Always start with zero pre-added extra role chips; user explicitly clicks + Add.
    selectedExtraRoles = [];
    renderSelectedRegRolesChips();
    refreshExtraRolePickerOptions();
    if (regEmailInput && !regEmailInput.value && draft.email) {
      regEmailInput.value = draft.email;
    }
  } catch (e) {
    // ignore invalid draft JSON
  }
}

function enterPortalAfterSignup(userObj, fallbackRedirect = "") {
  if (!userObj) return false;
  const loginSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sessionUser = Object.assign({}, userObj, { loginSessionId });
  try {
    sessionStorage.removeItem("leyeco_sig_gate_pending");
    sessionStorage.setItem("leyeco_login_session_id", loginSessionId);
  } catch (_e) {
    // ignore
  }
  try {
    localStorage.setItem("leyeco_current_user", JSON.stringify(sessionUser));
    localStorage.setItem("leyeco_firebase_session_v1", JSON.stringify(sessionUser));
  } catch (_e) {
    // ignore
  }
  let targetRedirect =
    fallbackRedirect ||
    sessionUser.redirect ||
    window.LeyecoData?.roleRedirect?.(sessionUser.role) ||
    "../requestor/dashboard.html";
  const primaryRoleNorm = String(sessionUser.role || "").trim().toLowerCase();
  const secondaryRoleRaw = String(sessionUser.secondary_role || sessionUser.secondaryRole || "").trim();
  const rolesList =
    Array.isArray(sessionUser.roles) && sessionUser.roles.length
      ? sessionUser.roles.map((r) => String(r || "").trim()).filter(Boolean)
      : [sessionUser.role, secondaryRoleRaw].map((r) => String(r || "").trim()).filter(Boolean);
  const firstNonReqRole = rolesList.find((r) => {
    const rl = r.toLowerCase();
    return rl !== "requestor" && rl !== "requester";
  });
  if ((primaryRoleNorm === "requestor" || primaryRoleNorm === "requester") && firstNonReqRole) {
    targetRedirect = window.LeyecoData?.roleRedirect?.(firstNonReqRole) || targetRedirect;
  }
  try {
    const displayName = sessionUser.full_name || sessionUser.name || sessionUser.email || "Staff User";
    const displayRole = sessionUser.role || "Staff";
    sessionStorage.setItem(
      "leyeco_pending_welcome_toast_v1",
      JSON.stringify({
        title: "Welcome to Requisition System!",
        message: `Welcome to the Requisition System, ${displayName} (${displayRole})! Your account is ready to use.`,
        type: "info",
        ref: String(sessionUser.email || "").trim().toLowerCase(),
        uid: String(sessionUser.uid || "").trim(),
        email: String(sessionUser.email || "").trim().toLowerCase(),
        greetingMode: "first_login",
        createdAt: Date.now(),
      })
    );
  } catch (_e) {
    // ignore storage errors
  }
  setTimeout(() => {
    window.location.href = targetRedirect;
  }, 150);
  return true;
}

if (createAccForm) {
  restoreRegistrationDraft();
  [regNameInputEl, regDepartmentSelectEl, regGenderSelectEl, regRoleSelect, regSecondaryRoleSelect, regEmailInput].forEach((el) => {
    el?.addEventListener("input", saveRegistrationDraft);
    el?.addEventListener("change", saveRegistrationDraft);
  });

  createAccForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const name = document.getElementById("regName").value.trim();
    const department = document.getElementById("regDepartment").value;
    const gender = document.getElementById("regGender")?.value || "";
    const roleEl = document.getElementById("regRole");
    const allSelectedRoles = getAllSelectedRegRoles();
    const role = allSelectedRoles[0] || (roleEl ? roleEl.value : "");
    const secondaryRole = allSelectedRoles[1] || "";
    const email = document.getElementById("regEmail").value.trim().toLowerCase();
    const password = document.getElementById("regPassword").value;
    const confirmPassword = document.getElementById("regConfirmPassword").value;

    if (!department || !gender || !role) {
      showMessage("Please select your Department, Gender, and at least one Role.", true);
      return;
    }

    if (!BASIC_EMAIL_RE.test(email)) {
      setEmailVerifyStatus("Please enter a valid real email address.", "error");
      showMessage("Please enter a valid real email address.", true);
      regEmailInput?.focus?.();
      return;
    }

    const isGoogleVerified = isGoogleVerifiedForEmail(email);
    const isCodeVerified = Boolean(emailVerificationToken && verifiedEmailAddress === email);

    if (!isGoogleVerified && !isCodeVerified) {
      const verifyRequiredMsg = "Please verify your email first — click 'Verify with Google' or 'Send Code'.";
      setEmailVerifyStatus(verifyRequiredMsg, "error");
      showMessage(verifyRequiredMsg, true);
      if (regEmailVerifyBox && !regEmailVerifyBox.classList.contains("hidden")) {
        regEmailCodeInput?.focus?.();
      } else {
        (regGoogleVerifyBtn || regSendCodeBtn)?.focus?.();
      }
      return;
    }

    if (isGoogleVerified) {
      if (password || confirmPassword) {
        if (password.length < 6) {
          showMessage("Password must be at least 6 characters (or leave blank to sign in with Google).", true);
          return;
        }
        if (password !== confirmPassword) {
          showMessage("Password and Confirm Password do not match.", true);
          return;
        }
      }
    } else {
      if (password.length < 6) {
        showMessage("Password must be at least 6 characters.", true);
        return;
      }
      if (password !== confirmPassword) {
        showMessage("Password and Confirm Password do not match.", true);
        return;
      }
    }

    if (role === "Admin" || secondaryRole === "Admin") {
      if (secondaryRole === "Admin") {
        showMessage("Admin cannot be assigned as a Secondary Role.", true);
        return;
      }
      const adminBlocked = await syncAdminRoleVisibility();
      if (adminBlocked) {
        showMessage("Admin account creation is locked — either an Administrator already exists or you are not on the original Admin device.", true);
        return;
      }
    }

    const submitBtn = createAccForm.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      (submitBtn.querySelector(".auth-btn-label") || submitBtn).textContent = "Creating Account...";
    }

    try {
      if (isGoogleVerified) {
        const sdk = await waitForCloudAuthSdk(15000);
        if (!sdk || typeof sdk.registerCloudPendingUser !== "function") {
          showMessage("Firebase registration service is unavailable right now. Please refresh and try again.", true);
          return;
        }
        const cloudRes = await sdk.registerCloudPendingUser({
          full_name: name,
          department,
          gender,
          role,
          secondary_role: secondaryRole,
          roles: allSelectedRoles,
          email,
          password,
          avatarUrl: googleVerifiedProfile?.photoURL || "",
          admin_recreate_token: role === "Admin" ? readAdminRecreateToken() : "",
        });
        if (!cloudRes?.ok) {
          if (cloudRes?.pendingApproval || cloudRes?.alreadyPending) {
            showPendingApprovalNotice({
              fullName: cloudRes.fullName || name,
              email: cloudRes.email || email,
              department: cloudRes.department || department,
              role: cloudRes.role || role,
              secondaryRole: cloudRes.secondaryRole || secondaryRole,
              roles: cloudRes.roles || allSelectedRoles,
              status: cloudRes.status || "Pending Approval",
            });
            return;
          }
          if (cloudRes?.googleVerifyRequired) {
            resetEmailVerification({ keepStatus: true, resetCooldown: true });
            setEmailVerifyStatus(cloudRes.error || "Please click Verify with Google again.", "error");
          }
          showMessage(cloudRes?.error || "Unable to save registration online.", true);
          await syncAdminRoleVisibility();
          return;
        }
        clearRegistrationDraft();
        selectedExtraRoles = [];
        createAccForm.reset();
        renderSelectedRegRolesChips();
        resetEmailVerification({ keepStatus: false, resetCooldown: true });
        if (cloudRes.adminCreated || cloudRes.consumeRecoveryToken) {
          clearAdminRecreateToken();
        }
        if (cloudRes.user) {
          enterPortalAfterSignup(cloudRes.user, cloudRes.redirect || "");
          return;
        }
        await syncAdminRoleVisibility();
        showMessage(cloudRes.message || "Account created! You may now sign in.", false);
        return;
      }

      const res = await window.LeyecoData.fetch("auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: name,
          department,
          gender,
          role,
          secondary_role: secondaryRole,
          roles: allSelectedRoles,
          email,
          password,
          email_verification_token: emailVerificationToken,
          admin_recreate_token: role === "Admin" ? readAdminRecreateToken() : "",
        }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        if (!res.ok || !data.success) {
          if (data?.emailVerificationRequired) {
            resetEmailVerification({ keepStatus: true, resetCooldown: true });
            setEmailVerifyStatus(data.error || "Email verification expired. Please request a new code.", "error");
          }
          showMessage(data?.error || "Registration failed.", true);
          await syncAdminRoleVisibility();
          return;
        }
        clearRegistrationDraft();
        selectedExtraRoles = [];
        createAccForm.reset();
        renderSelectedRegRolesChips();
        resetEmailVerification({ keepStatus: false, resetCooldown: true });
        if (data.adminCreated) {
          clearAdminRecreateToken();
        }
        if (data.user) {
          enterPortalAfterSignup(Object.assign({}, data.user, { authSource: "server" }), data.redirect || "");
          return;
        }
        await syncAdminRoleVisibility();
        showMessage(data.message || "Account created! You may now sign in.", false);
        return;
      }

      showMessage("Unable to complete registration. Email verification server did not respond properly.", true);
    } catch (err) {
      showMessage("Unable to complete registration right now. Please check your connection and try again.", true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        (submitBtn.querySelector(".auth-btn-label") || submitBtn).textContent = "Register";
      }
    }
  });
}
})();
