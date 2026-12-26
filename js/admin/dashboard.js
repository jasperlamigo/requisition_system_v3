const ROLES = [
  'Requestor',
  'Department Head',
  'Warehouse Head',
  'Budget Officer',
  'Internal Auditor',
  'General Manager',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Chairperson',
  'BAC Secretary',
  'Admin'
];

const SECONDARY_ROLES = [
  'Department Head',
  'Warehouse Head',
  'Budget Officer',
  'Internal Auditor',
  'General Manager',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Chairperson',
  'BAC Secretary'
];

function sanitizeSecondaryRoleForPrimary(primaryRole, secondaryRole) {
  const p = String(primaryRole || '').trim();
  const s = String(secondaryRole || '').trim();
  if (!s) return '';
  if (p && s.toLowerCase() === p.toLowerCase()) return '';
  const pLower = p.toLowerCase();
  if (s.toLowerCase() === 'requestor' && p && pLower !== 'requestor' && pLower !== 'admin' && pLower !== 'super_admin') return '';
  return s;
}

function getUserAllRoles(u) {
  if (!u) return [];
  const raw = [];
  if (Array.isArray(u.roles) && u.roles.length) {
    raw.push(...u.roles);
  }
  if (u.role) raw.push(u.role);
  if (u.secondary_role) raw.push(u.secondary_role);
  if (u.secondaryRole) raw.push(u.secondaryRole);
  const seen = new Set();
  const deduped = [];
  raw.forEach((r) => {
    const clean = String(r || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(clean);
  });
  return deduped.slice(0, 12);
}

const adminExtraRolesDraft = new Map();
const openAddRolePickerUserIds = new Set();

function getUserExtraRolesDraft(u) {
  if (!u) return [];
  const key = String(u.id);
  if (adminExtraRolesDraft.has(key)) {
    return adminExtraRolesDraft.get(key).slice();
  }
  return getUserAllRoles(u).slice(2);
}

function collectUserRolesFromRow(userId, fallbackUser = null, overrides = null) {
  const select = document.querySelector(`[data-role-select="${userId}"]`);
  const secSelect = document.querySelector(`[data-secondary-role-select="${userId}"]`);
  const primary = String(overrides?.role ?? (select ? select.value : fallbackUser?.role ?? '')).trim();
  const rawSec = String(overrides?.secondaryRole ?? (secSelect ? secSelect.value : fallbackUser?.secondary_role ?? '')).trim();
  const secondary = sanitizeSecondaryRoleForPrimary(primary, rawSec);
  const extras = Array.isArray(overrides?.extraRoles)
    ? overrides.extraRoles
    : getUserExtraRolesDraft(fallbackUser || { id: userId });

  const combined = [];
  const seen = new Set();
  [primary, secondary, ...extras].forEach((r) => {
    const clean = String(r || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    combined.push(clean);
  });
  const finalRoles = combined.slice(0, 12);
  return {
    role: finalRoles[0] || '',
    secondaryRole: finalRoles[1] || '',
    roles: finalRoles,
  };
}

function buildAdminExtraRolesHtml(u) {
  const userId = String(u.id);
  const allRoles = getUserAllRoles(u);
  const primaryVal = String(u.role || allRoles[0] || '').trim();
  const secondaryVal = sanitizeSecondaryRoleForPrimary(primaryVal, u.secondary_role || allRoles[1] || '');
  const extras = getUserExtraRolesDraft(u).filter(
    (r) => r.toLowerCase() !== primaryVal.toLowerCase() && r.toLowerCase() !== secondaryVal.toLowerCase()
  );
  const usedLower = new Set([primaryVal, secondaryVal, ...extras].filter(Boolean).map((x) => x.toLowerCase()));
  const availableOptions = SECONDARY_ROLES.filter((r) => !usedLower.has(r.toLowerCase()));
  const isPickerOpen = openAddRolePickerUserIds.has(userId);

  const chipsHtml = extras
    .map(
      (r) =>
        `<span class="role-chip-mini">${escapeHtml(r)}<button type="button" class="role-chip-mini-remove" data-remove-extra-role="${escapeHtml(userId)}" data-role-name="${escapeHtml(r)}" title="Remove ${escapeHtml(r)}" aria-label="Remove ${escapeHtml(r)}">&times;</button></span>`
    )
    .join('');

  const addBtnHtml =
    !isPickerOpen && availableOptions.length
      ? `<button type="button" class="btn-add-role-mini" data-open-extra-role-picker="${escapeHtml(userId)}" title="Add another role">+ Role</button>`
      : '';

  const pickerHtml =
    isPickerOpen && availableOptions.length
      ? `<div class="admin-add-role-inline" data-extra-role-picker-box="${escapeHtml(userId)}">
          <select class="role-select" data-extra-role-select="${escapeHtml(userId)}" title="Select additional role">
            <option value="">Select role...</option>
            ${availableOptions.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('')}
          </select>
          <button type="button" class="admin-add-role-confirm" data-confirm-extra-role="${escapeHtml(userId)}" title="Add role" aria-label="Add role">✓</button>
          <button type="button" class="admin-add-role-cancel" data-cancel-extra-role="${escapeHtml(userId)}" title="Cancel" aria-label="Cancel">&times;</button>
        </div>`
      : '';

  return `<div class="admin-extra-roles-wrap">${chipsHtml}${addBtnHtml}</div>${pickerHtml}`;
}

const adminBurgerBtn = document.getElementById('adminBurgerBtn');
const refreshAdminViewBtn = document.getElementById('refreshAdminViewBtn');
const adminHeaderEyebrow = document.getElementById('adminHeaderEyebrow');
const adminHeaderTitle = document.getElementById('adminHeaderTitle');
const adminHeaderSub = document.getElementById('adminHeaderSub');

const pendingUsersBody = document.getElementById('pendingUsersBody');
const managedUsersBody = document.getElementById('managedUsersBody');
const pendingUserSearch = document.getElementById('pendingUserSearch');
const managedUserSearch = document.getElementById('managedUserSearch');
const adminMessage = document.getElementById('adminMessage');
const themeToggle = document.getElementById('themeToggle');

const ADMIN_DEPARTMENTS = [
  { code: 'FSD', label: 'Finance Services', full: 'FSD (FINANCE SERVICES DEPARTMENT)' },
  { code: 'TSD', label: 'Technical Services', full: 'TSD (TECHNICAL SERVICES DEPARTMENT)' },
  { code: 'ISD', label: 'Institutional Services', full: 'ISD (INSTITUTIONAL SERVICES DEPARTMENT)' },
  { code: 'OGM', label: 'Office of the GM', full: 'OGM (OFFICE OF THE GENERAL MANAGER)' },
];

const ADMIN_ROLE_FILTERS = [
  { key: '', label: 'All Roles' },
  { key: 'Requestor', label: 'Requestor' },
  { key: 'Department Head', label: 'Dept Head' },
  { key: 'Warehouse Head', label: 'Warehouse' },
  { key: 'Budget Officer', label: 'Budget' },
  { key: 'Internal Auditor', label: 'Auditor' },
  { key: 'General Manager', label: 'General Manager' },
  { key: 'BAC Secretary', label: 'BAC Secretary' },
  { key: 'BAC', label: 'BAC' },
  { key: 'Admin', label: 'Admin' },
];

const orgFilterState = {
  pending: { dept: '', role: '' },
  managed: { dept: '', role: '' },
  pipeline: { dept: '', role: '' },
  sigRequests: { dept: '', role: '' },
  loginHistory: { dept: '', role: '' },
  sigHistory: { dept: '', role: '' },
  roleRequests: { dept: '', role: '' },
};

function resolveDepartmentCode(deptText) {
  const raw = String(deptText || '').trim().toUpperCase();
  if (!raw) return '';
  if (raw.startsWith('FSD') || raw.includes('FINANCE')) return 'FSD';
  if (raw.startsWith('TSD') || raw.includes('TECHNICAL')) return 'TSD';
  if (raw.startsWith('ISD') || raw.includes('INSTITUTIONAL')) return 'ISD';
  if (raw.startsWith('OGM') || raw.includes('GENERAL MANAGER') || raw.includes('GENERAL SERVICES')) return 'OGM';
  return '';
}

function resolveCanonicalDepartmentValue(deptText) {
  const raw = String(deptText || '').trim();
  if (!raw) return '';
  const code = resolveDepartmentCode(raw);
  if (code) {
    const matched = ADMIN_DEPARTMENTS.find((d) => d.code === code);
    if (matched) return matched.full;
  }
  return raw;
}

function departmentOptionsHtml(currentDept) {
  const raw = String(currentDept || '').trim();
  const canonical = resolveCanonicalDepartmentValue(raw);
  const standardValues = ADMIN_DEPARTMENTS.map((d) => d.full);
  const isCustom = Boolean(canonical && !standardValues.includes(canonical));
  let html = '';
  if (!canonical) {
    html += '<option value="" selected>-- Select Department --</option>';
  } else if (isCustom) {
    html += `<option value="${escapeHtml(canonical)}" selected>${escapeHtml(canonical)}</option>`;
  }
  html += ADMIN_DEPARTMENTS.map(
    (d) => `<option value="${escapeHtml(d.full)}"${d.full === canonical ? ' selected' : ''}>${escapeHtml(d.full)}</option>`
  ).join('');
  return html;
}

function resolveCanonicalRoleBucket(roleText) {
  const r = String(roleText || '').trim().toLowerCase();
  if (!r) return 'Unassigned';
  if (r === 'admin' || r === 'super_admin' || r.includes('administrator')) return 'Admin';
  if (r.includes('requestor') || r.includes('requester')) return 'Requestor';
  if (r.includes('department head') || r.includes('dept head') || r === 'depthead' || r.includes('dept. head')) return 'Department Head';
  if (r.includes('warehouse')) return 'Warehouse Head';
  if (r.includes('budget')) return 'Budget Officer';
  if (r.includes('auditor') || r.includes('audit')) return 'Internal Auditor';
  if (r.includes('general manager') || r === 'gm') return 'General Manager';
  if (r.includes('canvass') || r.includes('canvas') || r.includes('purchaser') || r.includes('procurement po') || r.includes('bac secretary')) return 'BAC Secretary';
  if (r.includes('bac') || r.includes('abstract')) return 'BAC';
  return '';
}

function itemMatchesDept(deptText, selectedDeptCode) {
  if (!selectedDeptCode) return true;
  return resolveDepartmentCode(deptText) === selectedDeptCode;
}

function itemMatchesRole(roleList, selectedRoleKey) {
  if (!selectedRoleKey) return true;
  const arr = Array.isArray(roleList) ? roleList : [roleList];
  if (selectedRoleKey === 'Unassigned') {
    return arr.every((r) => !String(r || '').trim());
  }
  return arr.some((r) => resolveCanonicalRoleBucket(r) === selectedRoleKey);
}

function renderOrgFilterBar(filterKey, items, getDeptFn, getRolesFn, opts = {}) {
  const host = document.querySelector(`[data-org-filter="${filterKey}"]`);
  if (!host) return;
  const state = orgFilterState[filterKey] || { dept: '', role: '' };
  const list = Array.isArray(items) ? items : [];

  // Count per department (across full list for this card)
  const deptCounts = { FSD: 0, TSD: 0, ISD: 0, OGM: 0 };
  list.forEach((item) => {
    const code = resolveDepartmentCode(getDeptFn(item));
    if (code && Object.prototype.hasOwnProperty.call(deptCounts, code)) {
      deptCounts[code] += 1;
    }
  });

  // Items matching the currently selected department (used to compute Role counts)
  const deptScoped = state.dept
    ? list.filter((item) => itemMatchesDept(getDeptFn(item), state.dept))
    : list;

  const roleDefs = ADMIN_ROLE_FILTERS.slice();
  if (opts.includeUnassigned) {
    const unassignedCount = deptScoped.filter((item) => itemMatchesRole(getRolesFn(item), 'Unassigned')).length;
    if (unassignedCount > 0 || state.role === 'Unassigned') {
      roleDefs.splice(1, 0, { key: 'Unassigned', label: 'Unassigned' });
    }
  }

  const deptButtonsHtml = ADMIN_DEPARTMENTS.map((d) => {
    const count = deptCounts[d.code] || 0;
    const isActive = state.dept === d.code;
    return `
      <button
        type="button"
        class="org-dept-btn${isActive ? ' active' : ''}${count === 0 ? ' is-empty' : ''}"
        data-org-key="${filterKey}"
        data-org-dept="${d.code}"
        aria-pressed="${isActive ? 'true' : 'false'}"
        title="${escapeHtml(d.full)}"
      >
        <span class="org-dept-meta">
          <span class="org-dept-code">${d.code}</span>
          <span class="org-dept-name">${escapeHtml(d.label)}</span>
        </span>
        <span class="org-count">${count}</span>
      </button>`;
  }).join('');

  const roleButtonsHtml = roleDefs
    .map((r) => {
      const count = r.key
        ? deptScoped.filter((item) => itemMatchesRole(getRolesFn(item), r.key)).length
        : deptScoped.length;
      const isActive = state.role === r.key;
      return `
        <button
          type="button"
          class="org-role-btn${isActive ? ' active' : ''}${count === 0 ? ' is-empty' : ''}"
          data-org-key="${filterKey}"
          data-org-role="${escapeHtml(r.key)}"
          aria-pressed="${isActive ? 'true' : 'false'}"
        >
          <span>${escapeHtml(r.label)}</span>
          <span class="org-role-count">${count}</span>
        </button>`;
    })
    .join('');

  const resetDeptBtnHtml = state.dept
    ? `<button type="button" class="org-reset-dept-btn" data-org-key="${filterKey}" data-org-reset-dept="1" title="Show All Departments">All Depts &times;</button>`
    : '';

  host.innerHTML = `
    <div class="org-dept-grid" role="group" aria-label="Departments">${deptButtonsHtml}</div>
    <div class="org-role-strip" role="group" aria-label="Roles">${roleButtonsHtml}${resetDeptBtnHtml}</div>
  `;
}

function triggerOrgFilterRender(filterKey) {
  if (filterKey === 'pending' || filterKey === 'managed') {
    renderTables();
  } else if (filterKey === 'pipeline') {
    renderAdminPipeline();
  } else if (filterKey === 'loginHistory') {
    renderLoginHistory();
  } else if (filterKey === 'sigHistory' || filterKey === 'sigRequests') {
    renderSignatureRegistry();
  } else if (filterKey === 'roleRequests') {
    renderRoleRequests();
  }
}

document.addEventListener('click', (e) => {
  const deptBtn = e.target.closest('.org-dept-btn[data-org-key]');
  if (deptBtn) {
    const key = deptBtn.getAttribute('data-org-key');
    const dept = deptBtn.getAttribute('data-org-dept') || '';
    if (key && orgFilterState[key]) {
      orgFilterState[key].dept = orgFilterState[key].dept === dept ? '' : dept;
      triggerOrgFilterRender(key);
    }
    return;
  }

  const resetBtn = e.target.closest('.org-reset-dept-btn[data-org-key]');
  if (resetBtn) {
    const key = resetBtn.getAttribute('data-org-key');
    if (key && orgFilterState[key]) {
      orgFilterState[key].dept = '';
      triggerOrgFilterRender(key);
    }
    return;
  }

  const roleBtn = e.target.closest('.org-role-btn[data-org-key]');
  if (roleBtn) {
    const key = roleBtn.getAttribute('data-org-key');
    const role = roleBtn.getAttribute('data-org-role') || '';
    if (key && orgFilterState[key]) {
      orgFilterState[key].role = orgFilterState[key].role === role && role !== '' ? '' : role;
      triggerOrgFilterRender(key);
    }
  }
});

let allUsers = [];
let lastUsersSnapshot = '';
let adminSseConnected = false;
let adminSseInstance = null;
let adminSseRetryTimer = null;
let liveReloadDebounceTimer = null;

function showBanner(msg, isError = false, opts = {}) {
  if (adminMessage) adminMessage.classList.add('hidden');
  if (window.LeyecoUserPopover?.notifyBanner) {
    window.LeyecoUserPopover.notifyBanner(msg, isError, opts);
  } else if (adminMessage) {
    adminMessage.textContent = msg;
    adminMessage.classList.remove('hidden', 'error');
    if (isError) adminMessage.classList.add('error');
  }
}

function getSavedTheme() {
  return localStorage.getItem('leyeco_theme') || localStorage.getItem('theme') || 'light';
}

function applyTheme(theme) {
  const normalized = theme === 'dark' || theme === 'christmas' ? theme : 'light';
  document.documentElement.setAttribute('data-theme', normalized);
  document.body.setAttribute('data-theme', normalized);
  localStorage.setItem('leyeco_theme', normalized);
  localStorage.setItem('theme', normalized);
  if (themeToggle) {
    themeToggle.textContent = normalized === 'light' ? '🌞 Light Mode' : normalized === 'christmas' ? '🎄 Christmas' : '🌙 Dark Mode';
  }
}

applyTheme(getSavedTheme());
if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const current = document.body.getAttribute('data-theme') || 'light';
    applyTheme(current === 'light' ? 'dark' : 'light');
  });
}

function roleOptionsHtml(selectedRole = '', allowNone = false) {
  const placeholder = allowNone
    ? `<option value="">None</option>`
    : `<option value="">Select Role</option>`;
  const list = allowNone ? [...SECONDARY_ROLES] : [...ROLES];
  const hideRedundantRequestor = allowNone && String(selectedRole || '').trim().toLowerCase() === 'requestor';
  if (selectedRole && !hideRedundantRequestor && !list.includes(selectedRole)) {
    list.push(selectedRole);
  }
  const options = list.map((role) => {
    const sel = role === selectedRole ? 'selected' : '';
    return `<option value="${escapeHtml(role)}" ${sel}>${escapeHtml(role)}</option>`;
  }).join('');
  return placeholder + options;
}

function isAdminUserEntry(u) {
  if (!u) return false;
  return getUserAllRoles(u).some((roleVal) => {
    const r = String(roleVal || '').trim().toLowerCase();
    return r === 'admin' || r === 'administrator' || r === 'super admin' || r === 'super_admin';
  });
}

function renderStats(users) {
  const pendingCount = users.filter((u) => u.status === 'pending' || u.status === 'deactivated').length;
  const activeCount = users.filter(
    (u) => u.status === 'active' && (!hideAdminUsers || !isAdminUserEntry(u))
  ).length;

  const menuPendingEl = document.getElementById('menuPendingUsersCount');
  const menuActiveEl = document.getElementById('menuActiveUsersCount');
  if (menuPendingEl) menuPendingEl.textContent = pendingCount;
  if (menuActiveEl) menuActiveEl.textContent = activeCount;
}

function filterUsers(users, queryText, deptCode, roleKey) {
  const q = (queryText || '').trim().toLowerCase();

  return users.filter((u) => {
    const rolesList = getUserAllRoles(u);
    const matchesDept = itemMatchesDept(u.department, deptCode);
    const matchesRole = itemMatchesRole(rolesList, roleKey);
    const matchesText =
      !q ||
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      rolesList.some((r) => r.toLowerCase().includes(q)) ||
      (u.department || '').toLowerCase().includes(q);
    return matchesDept && matchesRole && matchesText;
  });
}

const pendingBulkBar = document.getElementById('pendingBulkBar');
const managedBulkBar = document.getElementById('managedBulkBar');
const sigReqBulkBar = document.getElementById('sigReqBulkBar');
const sigHistBulkBar = document.getElementById('sigHistBulkBar');

const SELECT_ALL_ICON_SVG =
  '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 7 17l-5-5"></path><path d="m22 10-7.5 7.5L13 16"></path></svg>';
const SELECT_OTHERS_ICON_SVG =
  '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"></rect><path d="m14 6 2 2 4-4"></path><rect x="13" y="13" width="8" height="8" rx="2"></rect><path d="m4 17 2 2 4-4"></path></svg>';
const CHECKMARK_MINI_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

let renderedPendingUsers = [];
let pendingSelectMode = false;
const selectedPendingKeys = new Set();
const pendingSuppressClick = { val: false };

let renderedManagedUsers = [];
let managedSelectMode = false;
const selectedManagedKeys = new Set();
const managedSuppressClick = { val: false };

let renderedSigRequests = [];
let sigReqSelectMode = false;
const selectedSigReqKeys = new Set();
const sigReqSuppressClick = { val: false };

let renderedSigHistoryEntries = [];
let sigHistSelectMode = false;
const selectedSigHistKeys = new Set();
const sigHistSuppressClick = { val: false };

function isProtectedAdminAccount(u) {
  if (!u) return false;
  const email = String(u.email || '').trim().toLowerCase();
  if (email === 'jaspernarido75@gmail.com') return true;
  const fbUser = window.LeyecoFirebaseSDK?.getAuthUser?.() || null;
  const popUser = typeof window.LeyecoUserPopover?.getCurrentUser === 'function'
    ? window.LeyecoUserPopover.getCurrentUser()
    : null;
  const curUid = String(fbUser?.uid || popUser?.uid || '').trim();
  const curEmail = String(fbUser?.email || popUser?.email || '').trim().toLowerCase();
  if (curUid && u.uid && String(u.uid).trim() === curUid) return true;
  if (curEmail && email && email === curEmail) return true;
  return false;
}

function getPendingUserRowKey(u) {
  if (!u) return '';
  return String(u.uid || u.id || u.email || '').trim();
}

function getManagedUserRowKey(u) {
  if (!u) return '';
  return String(u.uid || u.id || u.email || '').trim();
}

function getSigRequestKey(req) {
  if (!req) return '';
  return String(req.requestId || req.id || '').trim();
}

function getSigHistRowKey(entry) {
  if (!entry) return '';
  const idPart = String(entry.historyId || entry.id || 'sig').trim();
  const stPart = String(entry.status || '').trim();
  const ownerPart = String(entry.ownerUid || entry.uid || entry.email || entry.ownerEmail || entry.approverName || '').trim().toLowerCase();
  const sigTail = String(entry.signatureDataUrl || '').slice(-16);
  return `${idPart}|${stPart}|${ownerPart}|${sigTail}`;
}

function openAdminHoldActionModal({
  backdropId = 'adminHoldActionModalBackdrop',
  eyebrow = 'Record Options',
  title = '',
  subtitle = '',
  onViewInfo,
  onDelete,
  onSelectAll,
  onSelectOthers,
  onApprove = null,
  approveLabel = 'Approve',
  onApproveAll = null,
  approveAllLabel = 'Approve All',
}) {
  document.getElementById(backdropId)?.remove();

  const backdrop = document.createElement('div');
  backdrop.id = backdropId;
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', `${eyebrow} Actions`);
  card.className = 'admin-decision-card tone-primary lh-hold-modal-card';

  const approveTileHtml = typeof onApprove === 'function'
    ? `
      <button type="button" data-hold-action="approve" class="lh-hold-action-tile tone-approve" aria-label="${escapeHtml(approveLabel)}" title="${escapeHtml(approveLabel)}">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </span>
        <span class="lh-hold-tile-label">${escapeHtml(approveLabel)}</span>
      </button>`
    : '';

  const approveAllTileHtml = typeof onApproveAll === 'function'
    ? `
      <button type="button" data-hold-action="approve-all" class="lh-hold-action-tile tone-approve${typeof onApprove === 'function' ? '' : ' lh-hold-tile-span-2'}" aria-label="${escapeHtml(approveAllLabel)}" title="${escapeHtml(approveAllLabel)}">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 7 17l-5-5"></path><path d="m22 10-7.5 7.5L13 16"></path></svg>
        </span>
        <span class="lh-hold-tile-label">${escapeHtml(approveAllLabel)}</span>
      </button>`
    : '';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">${escapeHtml(eyebrow)}</span>
        <h3>${escapeHtml(title)}</h3>
        ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
      </div>
      <button type="button" data-hold-close="1" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
    <div class="lh-hold-actions-row">
      ${approveTileHtml}
      ${approveAllTileHtml}
      <button type="button" data-hold-action="view" class="lh-hold-action-tile tone-primary" aria-label="View all information" title="View all information">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
        </span>
        <span class="lh-hold-tile-label">View Info</span>
      </button>
      <button type="button" data-hold-action="delete" class="lh-hold-action-tile tone-danger" aria-label="Delete" title="Delete">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
        </span>
        <span class="lh-hold-tile-label">Delete</span>
      </button>
      <button type="button" data-hold-action="select-all" class="lh-hold-action-tile tone-select" aria-label="Select All" title="Select All">
        <span class="lh-hold-icon-circle">
          ${SELECT_ALL_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select All</span>
      </button>
      <button type="button" data-hold-action="select-others" class="lh-hold-action-tile tone-multi" aria-label="Select Others" title="Select Others">
        <span class="lh-hold-icon-circle">
          ${SELECT_OTHERS_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select Others</span>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('[data-hold-close]')?.addEventListener('click', closeModal);
  card.querySelector('[data-hold-action="approve"]')?.addEventListener('click', () => {
    closeModal();
    onApprove?.();
  });
  card.querySelector('[data-hold-action="approve-all"]')?.addEventListener('click', () => {
    closeModal();
    onApproveAll?.();
  });
  card.querySelector('[data-hold-action="view"]')?.addEventListener('click', () => {
    closeModal();
    onViewInfo?.();
  });
  card.querySelector('[data-hold-action="delete"]')?.addEventListener('click', () => {
    closeModal();
    onDelete?.();
  });
  card.querySelector('[data-hold-action="select-all"]')?.addEventListener('click', () => {
    closeModal();
    onSelectAll?.();
  });
  card.querySelector('[data-hold-action="select-others"]')?.addEventListener('click', () => {
    closeModal();
    onSelectOthers?.();
  });
}

function renderBulkSelectBar(barEl, {
  selectMode,
  visibleItems,
  getKey,
  selectedKeys,
  hint = 'Tap rows to select or unselect',
  onSelectAll,
  onSelectOthers,
  onApproveSelected = null,
  approveTitle = 'Approve Selected',
  onDeleteSelected,
  onCancel,
}) {
  if (!barEl) return;
  if (!selectMode) {
    barEl.classList.add('hidden');
    barEl.innerHTML = '';
    return;
  }
  const list = Array.isArray(visibleItems) ? visibleItems : [];
  const selectedVisibleCount = list.filter((it) => selectedKeys.has(getKey(it))).length;
  const approveBtnHtml = typeof onApproveSelected === 'function'
    ? `
      <button type="button" data-bulk-act="approve" class="admin-modal-icon-btn tone-approve" aria-label="${escapeHtml(approveTitle)}" title="${escapeHtml(approveTitle)}"${selectedVisibleCount === 0 ? ' disabled' : ''}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
      </button>`
    : '';
  barEl.classList.remove('hidden');
  barEl.innerHTML = `
    <div class="bulk-select-info">
      <span class="bulk-select-count">${selectedVisibleCount} selected</span>
      <span class="bulk-select-hint">${escapeHtml(hint)}</span>
    </div>
    <div class="bulk-select-actions">
      <button type="button" data-bulk-act="select-all" class="admin-modal-icon-btn tone-select" aria-label="Select All" title="Select All">
        ${SELECT_ALL_ICON_SVG}
      </button>
      <button type="button" data-bulk-act="select-others" class="admin-modal-icon-btn tone-multi" aria-label="Select Others" title="Select Others (Invert)">
        ${SELECT_OTHERS_ICON_SVG}
      </button>
      ${approveBtnHtml}
      <button type="button" data-bulk-act="delete" class="admin-modal-icon-btn tone-danger" aria-label="Delete Selected" title="Delete Selected"${selectedVisibleCount === 0 ? ' disabled' : ''}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" data-bulk-act="cancel" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel Selection" title="Cancel Selection">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  barEl.querySelector('[data-bulk-act="select-all"]')?.addEventListener('click', () => {
    list.forEach((it) => {
      const k = getKey(it);
      if (k) selectedKeys.add(k);
    });
    onSelectAll?.();
  });
  barEl.querySelector('[data-bulk-act="select-others"]')?.addEventListener('click', () => {
    list.forEach((it) => {
      const k = getKey(it);
      if (!k) return;
      if (selectedKeys.has(k)) selectedKeys.delete(k);
      else selectedKeys.add(k);
    });
    onSelectOthers?.();
  });
  barEl.querySelector('[data-bulk-act="approve"]')?.addEventListener('click', () => {
    onApproveSelected?.();
  });
  barEl.querySelector('[data-bulk-act="delete"]')?.addEventListener('click', () => {
    onDeleteSelected?.();
  });
  barEl.querySelector('[data-bulk-act="cancel"]')?.addEventListener('click', () => {
    onCancel?.();
  });
}

function bindHoldAndSelectGestures(containerEl, {
  itemSelector,
  indexAttr,
  ignoreSelector = 'button, a, input, select',
  getItems,
  getKey,
  isSelectMode,
  selectedKeys,
  onHoldTrigger,
  onTap = null,
  onSelectionChange,
  suppressClickRef,
}) {
  if (!containerEl || containerEl.dataset.holdBound === '1') return;
  containerEl.dataset.holdBound = '1';

  let holdTimer = null;
  let activeEl = null;
  let startX = 0;
  let startY = 0;
  let triggeredByHold = false;

  const clearHold = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (activeEl) {
      activeEl.classList.remove('is-holding');
      activeEl = null;
    }
  };

  containerEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    const itemEl = e.target.closest(itemSelector);
    if (!itemEl) return;
    clearHold();
    triggeredByHold = false;
    activeEl = itemEl;
    startX = e.clientX || 0;
    startY = e.clientY || 0;
    itemEl.classList.add('is-holding');

    holdTimer = setTimeout(() => {
      holdTimer = null;
      const idx = Number(itemEl.getAttribute(indexAttr));
      const items = getItems() || [];
      const item = Number.isInteger(idx) ? items[idx] : null;
      itemEl.classList.remove('is-holding');
      activeEl = null;
      if (!item) return;
      triggeredByHold = true;
      if (suppressClickRef) {
        suppressClickRef.val = true;
        setTimeout(() => {
          suppressClickRef.val = false;
        }, 500);
      }
      try {
        navigator.vibrate?.(18);
      } catch (_v) {
        // ignore vibration unsupported
      }
      onHoldTrigger(item);
    }, 420);
  });

  containerEl.addEventListener('pointermove', (e) => {
    if (!holdTimer) return;
    const dx = Math.abs((e.clientX || 0) - startX);
    const dy = Math.abs((e.clientY || 0) - startY);
    if (dx > 10 || dy > 10) {
      clearHold();
    }
  });

  containerEl.addEventListener('pointerup', clearHold);
  containerEl.addEventListener('pointercancel', clearHold);
  containerEl.addEventListener('pointerleave', clearHold);

  containerEl.addEventListener('click', (e) => {
    if (suppressClickRef?.val) {
      suppressClickRef.val = false;
      return;
    }
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    const itemEl = e.target.closest(itemSelector);
    if (!itemEl) return;
    const idx = Number(itemEl.getAttribute(indexAttr));
    const items = getItems() || [];
    const item = Number.isInteger(idx) ? items[idx] : null;
    if (!item) return;
    if (!isSelectMode()) {
      if (typeof onTap === 'function') onTap(item);
      return;
    }
    const key = getKey(item);
    if (!key) return;
    if (selectedKeys.has(key)) selectedKeys.delete(key);
    else selectedKeys.add(key);
    const nowSel = selectedKeys.has(key);
    itemEl.classList.toggle('is-selected', nowSel);
    const box = itemEl.querySelector('.row-select-check');
    if (box) box.innerHTML = nowSel ? CHECKMARK_MINI_SVG : '';
    onSelectionChange?.();
  });

  containerEl.addEventListener('contextmenu', (e) => {
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    const itemEl = e.target.closest(itemSelector);
    if (!itemEl) return;
    e.preventDefault();
    if (triggeredByHold) {
      triggeredByHold = false;
      return;
    }
    clearHold();
    const idx = Number(itemEl.getAttribute(indexAttr));
    const items = getItems() || [];
    const item = Number.isInteger(idx) ? items[idx] : null;
    if (item) onHoldTrigger(item);
  });
}

function exitPendingSelectMode() {
  pendingSelectMode = false;
  selectedPendingKeys.clear();
  if (pendingBulkBar) {
    pendingBulkBar.classList.add('hidden');
    pendingBulkBar.innerHTML = '';
  }
  renderTables();
}

function updatePendingBulkBar() {
  renderBulkSelectBar(pendingBulkBar, {
    selectMode: pendingSelectMode,
    visibleItems: renderedPendingUsers,
    getKey: getPendingUserRowKey,
    selectedKeys: selectedPendingKeys,
    hint: 'Tap rows to select or unselect',
    onSelectAll: renderTables,
    onSelectOthers: renderTables,
    onApproveSelected: () => approveSelectedPendingUsers(),
    approveTitle: 'Approve Selected Accounts',
    onDeleteSelected: deleteSelectedPendingUsers,
    onCancel: exitPendingSelectMode,
  });
}

function exitManagedSelectMode() {
  managedSelectMode = false;
  selectedManagedKeys.clear();
  if (managedBulkBar) {
    managedBulkBar.classList.add('hidden');
    managedBulkBar.innerHTML = '';
  }
  renderTables();
}

function updateManagedBulkBar() {
  renderBulkSelectBar(managedBulkBar, {
    selectMode: managedSelectMode,
    visibleItems: renderedManagedUsers,
    getKey: getManagedUserRowKey,
    selectedKeys: selectedManagedKeys,
    hint: 'Tap rows to select or unselect',
    onSelectAll: renderTables,
    onSelectOthers: renderTables,
    onDeleteSelected: deleteSelectedManagedUsers,
    onCancel: exitManagedSelectMode,
  });
}

function exitSigReqSelectMode() {
  sigReqSelectMode = false;
  selectedSigReqKeys.clear();
  if (sigReqBulkBar) {
    sigReqBulkBar.classList.add('hidden');
    sigReqBulkBar.innerHTML = '';
  }
  renderSignatureRegistry();
}

function updateSigReqBulkBar() {
  renderBulkSelectBar(sigReqBulkBar, {
    selectMode: sigReqSelectMode,
    visibleItems: renderedSigRequests,
    getKey: getSigRequestKey,
    selectedKeys: selectedSigReqKeys,
    hint: 'Tap cards to select or unselect',
    onSelectAll: renderSignatureRegistry,
    onSelectOthers: renderSignatureRegistry,
    onDeleteSelected: deleteSelectedSigRequests,
    onCancel: exitSigReqSelectMode,
  });
}

function exitSigHistSelectMode() {
  sigHistSelectMode = false;
  selectedSigHistKeys.clear();
  if (sigHistBulkBar) {
    sigHistBulkBar.classList.add('hidden');
    sigHistBulkBar.innerHTML = '';
  }
  renderSignatureRegistry();
}

function updateSigHistBulkBar() {
  renderBulkSelectBar(sigHistBulkBar, {
    selectMode: sigHistSelectMode,
    visibleItems: renderedSigHistoryEntries,
    getKey: getSigHistRowKey,
    selectedKeys: selectedSigHistKeys,
    hint: 'Tap rows to select or unselect',
    onSelectAll: renderSignatureRegistry,
    onSelectOthers: renderSignatureRegistry,
    onDeleteSelected: deleteSelectedSigHistEntries,
    onCancel: exitSigHistSelectMode,
  });
}

function getUserStatusMeta(rawStatus) {
  const key = String(rawStatus || '').trim().toLowerCase();
  if (key === 'active') {
    return {
      key: 'active',
      label: 'Active',
      eyebrow: 'Staff Registered',
      badgeCls: 'status-active',
      isActive: true,
    };
  }
  if (key === 'inactive') {
    return {
      key: 'inactive',
      label: 'Inactive',
      eyebrow: 'Staff Account',
      badgeCls: 'status-deactivated',
      isActive: false,
    };
  }
  if (key === 'deactivated') {
    return {
      key: 'deactivated',
      label: 'Deactivated',
      eyebrow: 'Staff Account',
      badgeCls: 'status-deactivated',
      isActive: false,
    };
  }
  if (key === 'rejected') {
    return {
      key: 'rejected',
      label: 'Rejected',
      eyebrow: 'Rejected Registration',
      badgeCls: 'status-rejected',
      isActive: false,
    };
  }
  if (key === 'pending' || !key) {
    return {
      key: 'pending',
      label: 'Pending Approval',
      eyebrow: 'Pending Staff Registration',
      badgeCls: 'status-pending-warn',
      isActive: false,
    };
  }
  return {
    key,
    label: key.charAt(0).toUpperCase() + key.slice(1),
    eyebrow: 'Staff Account',
    badgeCls: 'status-deactivated',
    isActive: false,
  };
}

function findLiveUserFromDataset(el) {
  if (!el) return null;
  const uid = String(el.getAttribute('data-user-uid') || '').trim();
  const email = String(el.getAttribute('data-user-email') || '').trim().toLowerCase();
  const id = String(el.getAttribute('data-user-id') || '').trim();
  return (
    allUsers.find((u) => {
      if (!u) return false;
      if (uid && u.uid && String(u.uid) === uid) return true;
      if (email && u.email && String(u.email).trim().toLowerCase() === email) return true;
      if (id && u.id !== undefined && String(u.id) === id) return true;
      return false;
    }) || null
  );
}

function getTogglePowerIconSvg() {
  return '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line></svg>';
}

function findUserOfficialSignature(u) {
  if (!u) return '';
  const Store = window.LeyecoSignatureStore;
  if (!Store) return '';
  const uUid = String(u.uid || '').trim();
  const uEmail = String(u.email || '').trim().toLowerCase();
  const uName = String(u.full_name || '').trim().toLowerCase();
  const matchesEntry = (entry) => {
    if (!entry) return false;
    const eUid = String(entry.ownerUid || entry.uid || '').trim();
    const eEmail = String(entry.ownerEmail || entry.email || '').trim().toLowerCase();
    const eName = String(entry.approverName || entry.fullName || '').trim().toLowerCase();
    return (
      (uUid && eUid && eUid === uUid) ||
      (uEmail && eEmail && eEmail === uEmail) ||
      (uName && eName && eName === uName)
    );
  };
  const isSafeSigUrl = (val) => {
    const s = String(val || '').trim();
    return (
      s.startsWith('data:image/') ||
      s.startsWith('https://') ||
      s.startsWith('http://') ||
      s.startsWith('/')
    );
  };

  const history = Store.getSigHistory ? Store.getSigHistory() : [];
  const activeHist = history.find(
    (h) => h && h.status === 'Active' && isSafeSigUrl(h.signatureImage) && matchesEntry(h)
  );
  if (activeHist?.signatureImage) return String(activeHist.signatureImage).trim();

  const allSigs = Store.getAllRegisteredUserSignatures
    ? Store.getAllRegisteredUserSignatures()
    : Object.values(Store.getProfiles ? Store.getProfiles() : {});
  const matchedProfile = allSigs.find((s) => s && isSafeSigUrl(s.specimenSignature) && matchesEntry(s));
  return matchedProfile?.specimenSignature ? String(matchedProfile.specimenSignature).trim() : '';
}

function buildModalSignatureHtml(sigUrl, fullName) {
  if (!sigUrl) {
    return '<strong class="lh-detail-val">Not registered yet</strong>';
  }
  return `<div class="sig-info-preview-box"><img src="${escapeHtml(sigUrl)}" alt="Signature of ${escapeHtml(fullName)}" /></div>`;
}

function syncOpenUserInfoModals() {
  const pendingBackdrop = document.getElementById('pendingInfoModalBackdrop');
  if (pendingBackdrop) {
    const liveUser = findLiveUserFromDataset(pendingBackdrop);
    if (liveUser) {
      const stMeta = getUserStatusMeta(liveUser.status);
      const eyebrowEl = pendingBackdrop.querySelector('.lh-modal-eyebrow');
      const badgeEl = pendingBackdrop.querySelector('.lh-modal-head .status-badge');
      const toggleBtn = pendingBackdrop.querySelector('#pendingInfoToggleStatusBtn');
      const saveBtn = pendingBackdrop.querySelector('#pendingInfoSaveBtn');
      const approveBtn = pendingBackdrop.querySelector('#pendingInfoApproveBtn');
      const rejectBtn = pendingBackdrop.querySelector('#pendingInfoRejectBtn');
      const sigWrap = pendingBackdrop.querySelector('#pendingModalSignatureWrap');
      const deptSel = pendingBackdrop.querySelector('#pendingModalDepartment');
      if (eyebrowEl) eyebrowEl.textContent = stMeta.eyebrow;
      if (badgeEl) {
        badgeEl.className = `status-badge ${stMeta.badgeCls}`;
        badgeEl.textContent = stMeta.label;
      }
      if (deptSel && document.activeElement !== deptSel && deptSel.dataset.dirty !== '1') {
        const nextCanonicalDept = resolveCanonicalDepartmentValue(liveUser.department || '');
        if (deptSel.value !== nextCanonicalDept) {
          deptSel.innerHTML = departmentOptionsHtml(liveUser.department || '');
        }
      }
      if (sigWrap) {
        const sigUrl = findUserOfficialSignature(liveUser);
        if (sigWrap.getAttribute('data-sig-hash') !== sigUrl) {
          sigWrap.setAttribute('data-sig-hash', sigUrl);
          sigWrap.innerHTML = buildModalSignatureHtml(sigUrl, liveUser.full_name || liveUser.email || 'Staff User');
        }
      }
      const isRegisteredState = stMeta.key === 'active' || stMeta.key === 'inactive';
      if (saveBtn) {
        saveBtn.classList.toggle('hidden', !isRegisteredState);
      }
      if (toggleBtn) {
        toggleBtn.classList.toggle('hidden', !isRegisteredState);
        toggleBtn.classList.toggle('tone-danger', stMeta.isActive);
        toggleBtn.classList.toggle('tone-approve', !stMeta.isActive);
        const toggleLabel = stMeta.isActive ? 'Deactivate Account' : 'Activate Account';
        toggleBtn.setAttribute('aria-label', toggleLabel);
        toggleBtn.setAttribute('title', toggleLabel);
      }
      if (approveBtn) approveBtn.classList.toggle('hidden', isRegisteredState);
      if (rejectBtn) rejectBtn.classList.toggle('hidden', isRegisteredState);
    }
  }

  const managedBackdrop = document.getElementById('managedInfoModalBackdrop');
  if (managedBackdrop) {
    const liveUser = findLiveUserFromDataset(managedBackdrop);
    if (liveUser) {
      const stMeta = getUserStatusMeta(liveUser.status);
      const eyebrowEl = managedBackdrop.querySelector('.lh-modal-eyebrow');
      const badgeEl = managedBackdrop.querySelector('.lh-modal-head .status-badge');
      const toggleBtn = managedBackdrop.querySelector('#managedInfoToggleStatusBtn');
      const sigWrap = managedBackdrop.querySelector('#managedModalSignatureWrap');
      const deptSel = managedBackdrop.querySelector('#managedModalDepartment');
      if (eyebrowEl) eyebrowEl.textContent = stMeta.eyebrow;
      if (badgeEl) {
        badgeEl.className = `status-badge ${stMeta.badgeCls}`;
        badgeEl.textContent = stMeta.label;
      }
      if (deptSel && document.activeElement !== deptSel && deptSel.dataset.dirty !== '1') {
        const nextCanonicalDept = resolveCanonicalDepartmentValue(liveUser.department || '');
        if (deptSel.value !== nextCanonicalDept) {
          deptSel.innerHTML = departmentOptionsHtml(liveUser.department || '');
        }
      }
      if (sigWrap) {
        const sigUrl = findUserOfficialSignature(liveUser);
        if (sigWrap.getAttribute('data-sig-hash') !== sigUrl) {
          sigWrap.setAttribute('data-sig-hash', sigUrl);
          sigWrap.innerHTML = buildModalSignatureHtml(sigUrl, liveUser.full_name || liveUser.email || 'Staff User');
        }
      }
      if (toggleBtn) {
        toggleBtn.classList.toggle('tone-danger', stMeta.isActive);
        toggleBtn.classList.toggle('tone-approve', !stMeta.isActive);
        const toggleLabel = stMeta.isActive ? 'Deactivate Account' : 'Activate Account';
        toggleBtn.setAttribute('aria-label', toggleLabel);
        toggleBtn.setAttribute('title', toggleLabel);
      }
    }
  }
}

function openPendingUserInfoModal(u) {
  if (!u) return;
  document.getElementById('pendingHoldModalBackdrop')?.remove();
  document.getElementById('pendingInfoModalBackdrop')?.remove();

  const liveUser =
    allUsers.find(
      (item) =>
        (u.uid && item.uid && String(item.uid) === String(u.uid)) ||
        (u.email && item.email && String(item.email).trim().toLowerCase() === String(u.email).trim().toLowerCase()) ||
        (u.id !== undefined && String(item.id) === String(u.id))
    ) || u;

  const fullName = liveUser.full_name || liveUser.email || 'Staff User';
  const email = liveUser.email || '-';
  const deptSel = document.querySelector(`[data-dept-select="${liveUser.id}"]`);
  const currentDept = String(deptSel?.value ?? liveUser.department ?? '').trim();
  const regDate = liveUser.created_at || '-';
  const roleSel = document.querySelector(`[data-role-select="${liveUser.id}"]`);
  const secRoleSel = document.querySelector(`[data-secondary-role-select="${liveUser.id}"]`);
  const currentRole = String(roleSel?.value ?? liveUser.role ?? '').trim();
  const currentSecRole = sanitizeSecondaryRoleForPrimary(
    currentRole,
    secRoleSel?.value ?? liveUser.secondary_role ?? ''
  );
  const stMeta = getUserStatusMeta(liveUser.status);
  const isRegisteredState = stMeta.key === 'active' || stMeta.key === 'inactive';
  const protectedAccount = isProtectedAdminAccount(liveUser);

  const backdrop = document.createElement('div');
  backdrop.id = 'pendingInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';
  backdrop.setAttribute('data-user-id', String(liveUser.id ?? ''));
  backdrop.setAttribute('data-user-uid', String(liveUser.uid || ''));
  backdrop.setAttribute('data-user-email', String(liveUser.email || ''));

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Staff Account Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">${escapeHtml(stMeta.eyebrow)}</span>
        <h3>${escapeHtml(fullName)}</h3>
        <p>${escapeHtml(email)}</p>
      </div>
      <span class="status-badge ${stMeta.badgeCls}">${escapeHtml(stMeta.label)}</span>
    </div>
    <div class="lh-detail-grid">
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Registered</span>
        <strong class="lh-detail-val">${escapeHtml(regDate)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <label class="lh-detail-label" for="pendingModalFullName">Full Name</label>
        <input id="pendingModalFullName" type="text" class="admin-decision-input" maxlength="120" value="${escapeHtml(liveUser.full_name || '')}" placeholder="Enter staff full name" />
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Department</span>
        <select id="pendingModalDepartment" class="role-select pending-modal-role-select" title="Department">
          ${departmentOptionsHtml(currentDept)}
        </select>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Primary Role</span>
        <select id="pendingModalPrimaryRole" class="role-select pending-modal-role-select" title="Primary Role">
          ${roleOptionsHtml(currentRole)}
        </select>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Secondary Role (Optional)</span>
        <select id="pendingModalSecondaryRole" class="role-select pending-modal-role-select" title="Secondary Role (Optional)">
          ${roleOptionsHtml(currentSecRole, true)}
        </select>
      </div>
      ${getUserExtraRolesDraft(liveUser).length ? `
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Additional Requested Roles</span>
        <div class="role-req-roles-cell">
          ${getUserExtraRolesDraft(liveUser).map((r) => `<span class="role-chip-mini">${escapeHtml(formatAdminDisplayRole(r))}</span>`).join('')}
        </div>
      </div>` : ''}
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Official Signature</span>
        <div id="pendingModalSignatureWrap" data-sig-hash="${escapeHtml(findUserOfficialSignature(liveUser))}">
          ${buildModalSignatureHtml(findUserOfficialSignature(liveUser), fullName)}
        </div>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <div style="display:flex;align-items:center;gap:12px;">
        <button type="button" id="pendingInfoApproveBtn" class="admin-modal-icon-btn tone-approve${isRegisteredState ? ' hidden' : ''}" aria-label="Approve & Activate" title="Approve & Activate">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </button>
        <button type="button" id="pendingInfoRejectBtn" class="admin-modal-icon-btn tone-danger${isRegisteredState ? ' hidden' : ''}" aria-label="Reject Registration" title="Reject Registration">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
        </button>
        <button type="button" id="pendingInfoSaveBtn" class="admin-modal-icon-btn tone-primary${!isRegisteredState ? ' hidden' : ''}" aria-label="Save / Update Account" title="Save / Update Account">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
        </button>
        <button type="button" id="pendingInfoToggleStatusBtn" class="admin-modal-icon-btn ${stMeta.isActive ? 'tone-danger' : 'tone-approve'}${!isRegisteredState ? ' hidden' : ''}" aria-label="${stMeta.isActive ? 'Deactivate Account' : 'Activate Account'}" title="${stMeta.isActive ? 'Deactivate Account' : 'Activate Account'}">
          ${getTogglePowerIconSvg()}
        </button>
        ${
          protectedAccount
            ? ''
            : `<button type="button" id="pendingInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Account" title="Delete Account">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
              </button>`
        }
      </div>
      <button type="button" id="pendingInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel / Close" title="Cancel / Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const modalNameEl = card.querySelector('#pendingModalFullName');
  const modalDeptEl = card.querySelector('#pendingModalDepartment');
  const modalRoleEl = card.querySelector('#pendingModalPrimaryRole');
  const modalSecRoleEl = card.querySelector('#pendingModalSecondaryRole');
  modalDeptEl?.addEventListener('change', () => {
    modalDeptEl.dataset.dirty = '1';
    const nextDept = String(modalDeptEl.value || '').trim();
    if (deptSel && nextDept) deptSel.value = nextDept;
  });
  modalRoleEl?.addEventListener('change', () => {
    const nextPrimary = String(modalRoleEl.value || '').trim();
    if (roleSel) roleSel.value = nextPrimary;
    if (modalSecRoleEl) {
      const cleanedSec = sanitizeSecondaryRoleForPrimary(nextPrimary, modalSecRoleEl.value || '');
      if (cleanedSec !== modalSecRoleEl.value) {
        modalSecRoleEl.value = cleanedSec;
        if (secRoleSel) secRoleSel.value = cleanedSec;
      }
    }
  });
  modalSecRoleEl?.addEventListener('change', () => {
    if (secRoleSel) secRoleSel.value = modalSecRoleEl.value;
  });

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#pendingInfoCloseBtn')?.addEventListener('click', closeModal);
  const saveInfoBtn = card.querySelector('#pendingInfoSaveBtn');
  saveInfoBtn?.addEventListener('click', async () => {
    const chosenName = String(modalNameEl?.value || '').replace(/\s+/g, ' ').trim();
    const chosenRole = String(modalRoleEl?.value || '').trim();
    const chosenSec = sanitizeSecondaryRoleForPrimary(chosenRole, modalSecRoleEl?.value || '');
    const chosenDept = String(modalDeptEl?.value || '').trim();
    if (chosenName.length < 2) {
      showBanner('Please enter a valid full name (at least 2 characters).', true);
      modalNameEl?.focus();
      return;
    }
    if (!chosenRole) {
      showBanner('Please select a system role before saving.', true);
      modalRoleEl?.focus();
      return;
    }
    if (roleSel) roleSel.value = chosenRole;
    if (secRoleSel) secRoleSel.value = chosenSec;
    if (deptSel && chosenDept) deptSel.value = chosenDept;
    const latest = findLiveUserFromDataset(backdrop) || liveUser;
    saveInfoBtn.disabled = true;
    saveInfoBtn.style.opacity = '0.5';
    try {
      const ok = await updateUserRole(latest.id, {
        full_name: chosenName,
        role: chosenRole,
        secondaryRole: chosenSec,
        department: chosenDept || undefined,
      });
      if (ok) {
        if (modalDeptEl) modalDeptEl.dataset.dirty = '0';
        closeModal();
      }
    } finally {
      saveInfoBtn.disabled = false;
      saveInfoBtn.style.opacity = '';
    }
  });
  card.querySelector('#pendingInfoApproveBtn')?.addEventListener('click', () => {
    const chosenName = String(modalNameEl?.value || '').replace(/\s+/g, ' ').trim();
    const chosenRole = String(modalRoleEl?.value || '').trim();
    const chosenSec = sanitizeSecondaryRoleForPrimary(chosenRole, modalSecRoleEl?.value || '');
    const chosenDept = String(modalDeptEl?.value || '').trim();
    if (roleSel) roleSel.value = chosenRole;
    if (secRoleSel) secRoleSel.value = chosenSec;
    if (deptSel && chosenDept) deptSel.value = chosenDept;
    if (chosenName.length < 2) {
      showBanner('Please enter a valid full name (at least 2 characters).', true);
      modalNameEl?.focus();
      return;
    }
    if (!chosenRole) {
      showBanner('Please select a system role before approving and activating this account.', true);
      modalRoleEl?.focus();
      return;
    }
    closeModal();
    approveUser(liveUser.id, {
      full_name: chosenName,
      role: chosenRole,
      secondaryRole: chosenSec,
      department: chosenDept || undefined,
    });
  });
  card.querySelector('#pendingInfoToggleStatusBtn')?.addEventListener('click', () => {
    const latest = findLiveUserFromDataset(backdrop) || liveUser;
    const latestActive = getUserStatusMeta(latest.status).isActive;
    toggleUserStatus(latest.id, latestActive ? 'inactive' : 'active');
  });
  card.querySelector('#pendingInfoRejectBtn')?.addEventListener('click', () => {
    closeModal();
    rejectUser(liveUser.id);
  });
  card.querySelector('#pendingInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteUserAccount(liveUser.id);
  });
}

function openPendingUserHoldModal(u) {
  if (!u) return;
  openAdminHoldActionModal({
    backdropId: 'pendingHoldModalBackdrop',
    eyebrow: 'Pending Registration',
    title: u.full_name || u.email || 'Staff User',
    subtitle: `${u.email || ''}${u.department ? ` • ${formatAdminDisplayDepartment(u.department)}` : ''}`,
    approveLabel: 'Approve',
    onApprove: () => approveUser(u.id),
    approveAllLabel: renderedPendingUsers.length > 1 ? `Accept All (${renderedPendingUsers.length})` : 'Accept All',
    onApproveAll: () => approveSelectedPendingUsers(renderedPendingUsers.slice()),
    onViewInfo: () => openPendingUserInfoModal(u),
    onDelete: () => deleteUserAccount(u.id),
    onSelectAll: () => {
      pendingSelectMode = true;
      selectedPendingKeys.clear();
      renderedPendingUsers.forEach((it) => {
        const k = getPendingUserRowKey(it);
        if (k) selectedPendingKeys.add(k);
      });
      renderTables();
    },
    onSelectOthers: () => {
      pendingSelectMode = true;
      const heldKey = getPendingUserRowKey(u);
      if (heldKey) selectedPendingKeys.add(heldKey);
      renderTables();
    },
  });
}

function openManagedUserInfoModal(u) {
  if (!u) return;
  document.getElementById('managedHoldModalBackdrop')?.remove();
  document.getElementById('managedInfoModalBackdrop')?.remove();

  const liveUser =
    allUsers.find(
      (item) =>
        (u.uid && item.uid && String(item.uid) === String(u.uid)) ||
        (u.email && item.email && String(item.email).trim().toLowerCase() === String(u.email).trim().toLowerCase()) ||
        (u.id !== undefined && String(item.id) === String(u.id))
    ) || u;

  const fullName = liveUser.full_name || liveUser.email || 'Staff User';
  const email = liveUser.email || '-';
  const deptSel = document.querySelector(`[data-dept-select="${liveUser.id}"]`);
  const currentDept = String(deptSel?.value ?? liveUser.department ?? '').trim();
  const roleText = formatAdminDisplayRole(liveUser.role || 'Staff') || 'Staff';
  const cleanSecRole = sanitizeSecondaryRoleForPrimary(liveUser.role, liveUser.secondary_role);
  const secRoleText = cleanSecRole ? formatAdminDisplayRole(cleanSecRole) : 'None';
  const stMeta = getUserStatusMeta(liveUser.status);
  const isActive = stMeta.isActive;
  const protectedAccount = isProtectedAdminAccount(liveUser);

  const sigUrl = findUserOfficialSignature(liveUser);

  const backdrop = document.createElement('div');
  backdrop.id = 'managedInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';
  backdrop.setAttribute('data-user-id', String(liveUser.id ?? ''));
  backdrop.setAttribute('data-user-uid', String(liveUser.uid || ''));
  backdrop.setAttribute('data-user-email', String(liveUser.email || ''));

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Staff Account Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">${escapeHtml(stMeta.eyebrow)}</span>
        <h3>${escapeHtml(fullName)}</h3>
        <p>${escapeHtml(email)}</p>
      </div>
      <span class="status-badge ${stMeta.badgeCls}">${escapeHtml(stMeta.label)}</span>
    </div>
    <div class="lh-detail-grid">
      <div class="lh-detail-item">
        <span class="lh-detail-label">Primary Role</span>
        <strong class="lh-detail-val">${escapeHtml(roleText)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Secondary Role</span>
        <strong class="lh-detail-val">${escapeHtml(secRoleText)}</strong>
      </div>
      ${getUserAllRoles(liveUser).slice(2).length ? `
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Additional Assigned Roles</span>
        <div class="role-req-roles-cell">
          ${getUserAllRoles(liveUser).slice(2).map((r) => `<span class="role-chip-mini">${escapeHtml(formatAdminDisplayRole(r))}</span>`).join('')}
        </div>
      </div>` : ''}
      <div class="lh-detail-item lh-detail-span-2">
        <label class="lh-detail-label" for="managedModalFullName">Full Name</label>
        <input id="managedModalFullName" type="text" class="admin-decision-input" maxlength="120" value="${escapeHtml(liveUser.full_name || '')}" placeholder="Enter staff full name" />
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Department</span>
        <select id="managedModalDepartment" class="role-select pending-modal-role-select" title="Department">
          ${departmentOptionsHtml(currentDept)}
        </select>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Official Signature</span>
        <div id="managedModalSignatureWrap" data-sig-hash="${escapeHtml(sigUrl)}">
          ${buildModalSignatureHtml(sigUrl, fullName)}
        </div>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <div style="display:flex;align-items:center;gap:12px;">
        <button type="button" id="managedInfoSaveBtn" class="admin-modal-icon-btn tone-primary" aria-label="Save / Update Department" title="Save / Update Department">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
        </button>
        <button type="button" id="managedInfoToggleStatusBtn" class="admin-modal-icon-btn ${isActive ? 'tone-danger' : 'tone-approve'}" aria-label="${isActive ? 'Deactivate Account' : 'Activate Account'}" title="${isActive ? 'Deactivate Account' : 'Activate Account'}">
          ${getTogglePowerIconSvg()}
        </button>
        ${
          protectedAccount
            ? ''
            : `<button type="button" id="managedInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Account" title="Delete Account">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
              </button>`
        }
      </div>
      <button type="button" id="managedInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const managedNameEl = card.querySelector('#managedModalFullName');
  const managedDeptEl = card.querySelector('#managedModalDepartment');
  managedDeptEl?.addEventListener('change', () => {
    managedDeptEl.dataset.dirty = '1';
    const nextDept = String(managedDeptEl.value || '').trim();
    if (deptSel && nextDept) deptSel.value = nextDept;
  });

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#managedInfoCloseBtn')?.addEventListener('click', closeModal);
  const managedSaveBtn = card.querySelector('#managedInfoSaveBtn');
  managedSaveBtn?.addEventListener('click', async () => {
    const nextName = String(managedNameEl?.value || '').replace(/\s+/g, ' ').trim();
    const nextDept = String(managedDeptEl?.value || '').trim();
    if (nextName.length < 2) {
      showBanner('Please enter a valid full name (at least 2 characters).', true);
      managedNameEl?.focus();
      return;
    }
    if (!nextDept) {
      showBanner('Please select a department before saving.', true);
      managedDeptEl?.focus();
      return;
    }
    if (deptSel) deptSel.value = nextDept;
    const latest = findLiveUserFromDataset(backdrop) || liveUser;
    managedSaveBtn.disabled = true;
    managedSaveBtn.style.opacity = '0.5';
    try {
      const ok = await updateUserRole(latest.id, { full_name: nextName, department: nextDept });
      if (ok) {
        if (managedDeptEl) managedDeptEl.dataset.dirty = '0';
        closeModal();
      }
    } finally {
      managedSaveBtn.disabled = false;
      managedSaveBtn.style.opacity = '';
    }
  });
  card.querySelector('#managedInfoToggleStatusBtn')?.addEventListener('click', () => {
    const latest = findLiveUserFromDataset(backdrop) || liveUser;
    const latestActive = getUserStatusMeta(latest.status).isActive;
    toggleUserStatus(latest.id, latestActive ? 'inactive' : 'active');
  });
  card.querySelector('#managedInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteUserAccount(liveUser.id);
  });
}

function openManagedUserHoldModal(u) {
  if (!u) return;
  openAdminHoldActionModal({
    backdropId: 'managedHoldModalBackdrop',
    eyebrow: 'User Account',
    title: u.full_name || u.email || 'Staff User',
    subtitle: `${formatAdminDisplayRole(u.role || 'Staff')}${u.department ? ` • ${formatAdminDisplayDepartment(u.department)}` : ''}`,
    onViewInfo: () => openManagedUserInfoModal(u),
    onDelete: () => deleteUserAccount(u.id),
    onSelectAll: () => {
      managedSelectMode = true;
      selectedManagedKeys.clear();
      renderedManagedUsers.forEach((it) => {
        const k = getManagedUserRowKey(it);
        if (k) selectedManagedKeys.add(k);
      });
      renderTables();
    },
    onSelectOthers: () => {
      managedSelectMode = true;
      const heldKey = getManagedUserRowKey(u);
      if (heldKey) selectedManagedKeys.add(heldKey);
      renderTables();
    },
  });
}

async function deleteUsersBatchCommon(targets, modeType) {
  const cleanTargets = (Array.isArray(targets) ? targets : []).filter((u) => !isProtectedAdminAccount(u));
  if (!cleanTargets.length) {
    showBanner('Your own Admin account and the Bootstrap Admin account cannot be deleted.', true);
    return;
  }

  const skippedCount = (targets?.length || 0) - cleanTargets.length;
  const skippedNote = skippedCount > 0 ? ` (${skippedCount} protected Admin account skipped)` : '';
  const confirmed = await openInPageActionModal({
    title: `Delete Selected Account${cleanTargets.length > 1 ? 's' : ''}?`,
    subtitle: `Permanently delete ${cleanTargets.length} selected account(s) and their associated records${skippedNote}? This cannot be undone.`,
    confirmLabel: `Delete (${cleanTargets.length})`,
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payloadItems = cleanTargets.map((u) => ({
      user_id: u.id,
      uid: u.uid || '',
      email: u.email || '',
      full_name: u.full_name || '',
      role: u.role || '',
    }));
    const res = await window.LeyecoData.fetch('admin/delete_users_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: payloadItems }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete selected accounts.', true);
      return;
    }

    const delUids = new Set(cleanTargets.map((u) => String(u.uid || '').trim()).filter(Boolean));
    const delEmails = new Set(cleanTargets.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean));
    const delIds = new Set(cleanTargets.map((u) => Number(u.id)).filter((n) => Number.isFinite(n) && n > 0));
    const delNames = new Set(cleanTargets.map((u) => String(u.full_name || '').trim().toLowerCase()).filter(Boolean));

    allUsers = allUsers.filter(
      (u) =>
        !delIds.has(Number(u.id)) &&
        !(u.email && delEmails.has(String(u.email).trim().toLowerCase())) &&
        !(u.uid && delUids.has(String(u.uid).trim()))
    );
    if (Array.isArray(allLoginHistory)) {
      allLoginHistory = allLoginHistory.filter((entry) => {
        const eEmail = String(entry?.email || '').trim().toLowerCase();
        const eUid = String(entry?.ownerUid || '').trim();
        const eName = String(entry?.full_name || '').trim().toLowerCase();
        return !delUids.has(eUid) && !delEmails.has(eEmail) && !delNames.has(eName);
      });
    }

    if (modeType === 'pending') {
      pendingSelectMode = false;
      selectedPendingKeys.clear();
    } else {
      managedSelectMode = false;
      selectedManagedKeys.clear();
    }
    renderTables();
    renderLoginHistory();
    renderSignatureRegistry();
    renderAdminPipeline();
    loadLoginHistory();
    showBanner(`Deleted ${data.deleted || cleanTargets.length} account(s).`);
  } catch (_err) {
    showBanner('Server connection error while deleting selected accounts.', true);
  }
}

function openBatchApproveUsersModal(targets) {
  return new Promise((resolve) => {
    document.getElementById('pendingBatchApproveBackdrop')?.remove();
    const list = Array.isArray(targets) ? targets : [];
    const missingRoleCount = list.filter((u) => {
      const sel = document.querySelector(`[data-role-select="${u.id}"]`);
      return !String(sel?.value ?? u.role ?? '').trim();
    }).length;

    const previewNames = list
      .slice(0, 4)
      .map((u) => escapeHtml(u.full_name || u.email || 'Staff'))
      .join(', ');
    const moreLabel = list.length > 4 ? ` +${list.length - 4} more` : '';

    const backdrop = document.createElement('div');
    backdrop.id = 'pendingBatchApproveBackdrop';
    backdrop.className = 'admin-decision-backdrop';

    const card = document.createElement('div');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Approve Selected Accounts');
    card.className = 'admin-decision-card tone-approve lh-info-modal-card';

    card.innerHTML = `
      <div class="lh-modal-head">
        <div class="lh-modal-title-wrap">
          <span class="lh-modal-eyebrow">Bulk Approval</span>
          <h3>Approve ${list.length} Account${list.length > 1 ? 's' : ''}?</h3>
          <p>${previewNames}${moreLabel}</p>
        </div>
        <span class="status-badge status-active">${list.length} Selected</span>
      </div>
      <div class="lh-detail-grid">
        <div class="lh-detail-item lh-detail-span-2">
          <span class="lh-detail-label">${missingRoleCount > 0 ? `Default Role (for ${missingRoleCount} without role)` : 'Default Role (optional override)'}</span>
          <select id="batchApproveRoleSelect" class="role-select pending-modal-role-select" title="Default Role">
            ${roleOptionsHtml('Requestor')}
          </select>
        </div>
        <label class="lh-detail-item lh-detail-span-2 batch-approve-check-row">
          <input type="checkbox" id="batchApproveOverrideAll" />
          <span>Apply this role to all ${list.length} selected account${list.length > 1 ? 's' : ''}</span>
        </label>
      </div>
      <div class="admin-decision-actions">
        <button type="button" id="batchApproveCancelBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel" title="Cancel">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
        <button type="button" id="batchApproveConfirmBtn" class="admin-modal-icon-btn tone-approve" aria-label="Confirm Approve" title="Confirm Approve">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </button>
      </div>
    `;

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    const cleanup = (val) => {
      backdrop.remove();
      resolve(val);
    };
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(null);
    });
    card.querySelector('#batchApproveCancelBtn')?.addEventListener('click', () => cleanup(null));
    card.querySelector('#batchApproveConfirmBtn')?.addEventListener('click', () => {
      const defaultRole = String(card.querySelector('#batchApproveRoleSelect')?.value || '').trim();
      const applyToAll = Boolean(card.querySelector('#batchApproveOverrideAll')?.checked);
      if ((missingRoleCount > 0 || applyToAll) && !defaultRole) {
        showBanner('Please choose a role before confirming bulk approval.', true);
        card.querySelector('#batchApproveRoleSelect')?.focus();
        return;
      }
      cleanup({ defaultRole, applyToAll });
    });
  });
}

async function approveSelectedPendingUsers(overrideTargets = null) {
  const targets = Array.isArray(overrideTargets)
    ? overrideTargets
    : renderedPendingUsers.filter((u) => selectedPendingKeys.has(getPendingUserRowKey(u)));
  if (!targets.length) return;

  const choice = await openBatchApproveUsersModal(targets);
  if (!choice) return;

  let succeeded = 0;
  let failed = 0;
  const approveOne = async (u) => {
    const collected = collectUserRolesFromRow(u.id, u);
    const role = choice.applyToAll ? choice.defaultRole : (collected.role || choice.defaultRole);
    const secondaryRole = sanitizeSecondaryRoleForPrimary(role, collected.secondaryRole);
    const extras = collected.roles.slice(2).filter((r) => r.toLowerCase() !== role.toLowerCase() && r.toLowerCase() !== secondaryRole.toLowerCase());
    const finalRoles = [role, secondaryRole, ...extras].filter(Boolean);
    if (!role) return false;

    const res = await window.LeyecoData.fetch('admin/approve_user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: u.id,
        email: u.email || '',
        uid: u.uid || '',
        role,
        secondary_role: secondaryRole,
        roles: finalRoles,
        status: 'active',
      }),
    });
    const data = await res.json().catch(() => ({}));
    return Boolean(res.ok && data?.success);
  };

  for (let i = 0; i < targets.length; i += 4) {
    const chunk = targets.slice(i, i + 4);
    const results = await Promise.allSettled(chunk.map(approveOne));
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value) succeeded += 1;
      else failed += 1;
    });
  }

  pendingSelectMode = false;
  selectedPendingKeys.clear();
  await loadUsers();
  window.LeyecoRequisitionStore?.syncFromServer?.();

  if (failed === 0) {
    showBanner(`Approved and activated ${succeeded} account${succeeded > 1 ? 's' : ''}.`);
  } else {
    showBanner(`Approved ${succeeded} account(s), ${failed} failed. Please check and retry failed accounts.`, true);
  }
}

async function deleteSelectedPendingUsers() {
  const targets = renderedPendingUsers.filter((u) => selectedPendingKeys.has(getPendingUserRowKey(u)));
  if (!targets.length) return;
  await deleteUsersBatchCommon(targets, 'pending');
}

async function deleteSelectedManagedUsers() {
  const targets = renderedManagedUsers.filter((u) => selectedManagedKeys.has(getManagedUserRowKey(u)));
  if (!targets.length) return;
  await deleteUsersBatchCommon(targets, 'managed');
}

bindHoldAndSelectGestures(pendingUsersBody, {
  itemSelector: 'tr[data-pending-row-index]',
  indexAttr: 'data-pending-row-index',
  ignoreSelector: 'button, a, input, select',
  getItems: () => renderedPendingUsers,
  getKey: getPendingUserRowKey,
  isSelectMode: () => pendingSelectMode,
  selectedKeys: selectedPendingKeys,
  onHoldTrigger: openPendingUserHoldModal,
  onTap: (u) => openPendingUserInfoModal(u),
  onSelectionChange: updatePendingBulkBar,
  suppressClickRef: pendingSuppressClick,
});

bindHoldAndSelectGestures(managedUsersBody, {
  itemSelector: 'tr[data-managed-row-index]',
  indexAttr: 'data-managed-row-index',
  ignoreSelector: 'button, a, input, select',
  getItems: () => renderedManagedUsers,
  getKey: getManagedUserRowKey,
  isSelectMode: () => managedSelectMode,
  selectedKeys: selectedManagedKeys,
  onHoldTrigger: openManagedUserHoldModal,
  onTap: (u) => openPendingUserInfoModal(u),
  onSelectionChange: updateManagedBulkBar,
  suppressClickRef: managedSuppressClick,
});

function renderTables() {
  syncAdminUserVisibilityBtn();
  renderStats(allUsers);

  const pendingBase = allUsers.filter((u) => u.status === 'pending' || u.status === 'deactivated');
  const managedAll = allUsers.filter((u) => u.status !== 'pending' && u.status !== 'deactivated');
  const managedBase = hideAdminUsers ? managedAll.filter((u) => !isAdminUserEntry(u)) : managedAll;
  const hiddenAdminUsersCount = managedAll.length - managedBase.length;

  renderOrgFilterBar(
    'pending',
    pendingBase,
    (u) => u.department,
    (u) => getUserAllRoles(u),
    { includeUnassigned: true }
  );
  renderOrgFilterBar(
    'managed',
    managedBase,
    (u) => u.department,
    (u) => getUserAllRoles(u)
  );

  const pending = filterUsers(
    pendingBase,
    pendingUserSearch?.value,
    orgFilterState.pending.dept,
    orgFilterState.pending.role
  );
  const managed = filterUsers(
    managedBase,
    managedUserSearch?.value,
    orgFilterState.managed.dept,
    orgFilterState.managed.role
  );

  const StoreHelper = window.LeyecoRequisitionStore;
  if (!pending.length) {
    renderedPendingUsers = [];
    updatePendingBulkBar();
    pendingUsersBody.innerHTML = StoreHelper?.buildFriendlyEmptyRowHtml
      ? StoreHelper.buildFriendlyEmptyRowHtml({
          colSpan: 6,
          title: 'All caught up!',
          subtitle: 'No pending account registrations awaiting Admin approval right now.',
          icon: 'check',
        })
      : `<tr><td colspan="6" class="empty-cell">No pending accounts awaiting approval.</td></tr>`;
  } else {
    renderedPendingUsers = pending;
    pendingUsersBody.innerHTML = pending
      .map((u, idx) => {
        const rowKey = getPendingUserRowKey(u);
        const isSelected = pendingSelectMode && rowKey && selectedPendingKeys.has(rowKey);
        const staffInner = `<div><strong>${escapeHtml(u.full_name)}</strong><br><small>${escapeHtml(u.email)}</small></div>`;
        const firstCellHtml = pendingSelectMode
          ? `<div class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${isSelected ? CHECKMARK_MINI_SVG : ''}</span>${staffInner}</div>`
          : `<strong>${escapeHtml(u.full_name)}</strong><small>${escapeHtml(u.email)}</small>`;
        const stMeta = getUserStatusMeta(u.status);
        return `
        <tr class="login-history-hold-row pending-tap-row${isSelected ? ' is-selected' : ''}" data-pending-row-index="${idx}" data-id="${u.id}" title="${pendingSelectMode ? 'Tap to select or unselect' : 'Tap to approve or reject • Hold for more options'}">
          <td class="user-meta">${firstCellHtml}</td>
          <td>${escapeHtml(u.department || 'N/A')}</td>
          <td>${escapeHtml(u.created_at || '-')}</td>
          <td>
            <span class="status-badge ${stMeta.badgeCls}">${escapeHtml(stMeta.label)}</span>
          </td>
          <td>
            <div style="display:flex;flex-direction:column;gap:0.35rem;min-width:175px;">
              <select class="role-select" data-role-select="${u.id}" title="Primary Role">
                ${roleOptionsHtml(u.role)}
              </select>
              <select class="role-select" data-secondary-role-select="${u.id}" title="Secondary Role (Optional)">
                ${roleOptionsHtml(sanitizeSecondaryRoleForPrimary(u.role, u.secondary_role || ''), true)}
              </select>
              ${buildAdminExtraRolesHtml(u)}
            </div>
          </td>
            <td>
              <div class="action-group">
                <button type="button" class="btn-approve" onclick="approveUser(${u.id})" aria-label="Approve" title="Approve"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg></button>
                <button type="button" class="btn-reject" onclick="rejectUser(${u.id})" aria-label="Reject" title="Reject"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
              </div>
            </td>
        </tr>`;
      })
      .join('');
    updatePendingBulkBar();
  }

  if (!managed.length) {
    renderedManagedUsers = [];
    updateManagedBulkBar();
    const emptyUsersSub =
      hiddenAdminUsersCount > 0 && hideAdminUsers && !(managedUserSearch?.value || '').trim()
        ? `Admin account${hiddenAdminUsersCount > 1 ? 's' : ''} (${hiddenAdminUsersCount}) ${hiddenAdminUsersCount > 1 ? 'are' : 'is'} hidden. Click the eye icon above to view.`
        : 'Try clearing your department/role filter or search query.';
    managedUsersBody.innerHTML = StoreHelper?.buildFriendlyEmptyRowHtml
      ? StoreHelper.buildFriendlyEmptyRowHtml({
          colSpan: 5,
          title: hiddenAdminUsersCount > 0 && hideAdminUsers && !(managedUserSearch?.value || '').trim()
            ? 'No staff accounts found'
            : 'No matching accounts',
          subtitle: emptyUsersSub,
          icon: hiddenAdminUsersCount > 0 && hideAdminUsers ? 'inbox' : 'search',
        })
      : `<tr><td colspan="5" class="empty-cell">${escapeHtml(emptyUsersSub)}</td></tr>`;
  } else {
    renderedManagedUsers = managed;
    managedUsersBody.innerHTML = managed
      .map((u, idx) => {
        const stMeta = getUserStatusMeta(u.status);
        const protectedAccount = isProtectedAdminAccount(u);
        const rowKey = getManagedUserRowKey(u);
        const isSelected = managedSelectMode && rowKey && selectedManagedKeys.has(rowKey);
        const staffInner = `<div><strong>${escapeHtml(u.full_name)}</strong><br><small>${escapeHtml(u.email)}</small></div>`;
        const firstCellHtml = managedSelectMode
          ? `<div class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${isSelected ? CHECKMARK_MINI_SVG : ''}</span>${staffInner}</div>`
          : `<strong>${escapeHtml(u.full_name)}</strong><small>${escapeHtml(u.email)}</small>`;
        return `
          <tr class="login-history-hold-row${isSelected ? ' is-selected' : ''}" data-row-detail-custom="1" data-managed-row-index="${idx}" data-id="${u.id}" title="${managedSelectMode ? 'Tap to select or unselect' : 'Tap to view details, signature & department • Hold for more options'}">
            <td class="user-meta">${firstCellHtml}</td>
            <td>
              <select class="role-select dept-select" data-dept-select="${u.id}" title="Department">
                ${departmentOptionsHtml(u.department)}
              </select>
            </td>
            <td>
              <div style="display:flex;flex-direction:column;gap:0.35rem;min-width:175px;">
                <select class="role-select" data-role-select="${u.id}" title="Primary Role">
                  ${roleOptionsHtml(u.role)}
                </select>
                <select class="role-select" data-secondary-role-select="${u.id}" title="Secondary Role (Optional)">
                  ${roleOptionsHtml(sanitizeSecondaryRoleForPrimary(u.role, u.secondary_role || ''), true)}
                </select>
                ${buildAdminExtraRolesHtml(u)}
              </div>
            </td>
            <td>
              <span class="status-badge ${stMeta.badgeCls}">
                ${escapeHtml(stMeta.label)}
              </span>
            </td>
            <td>
              <div class="action-group managed-action-group">
                <button type="button" class="btn-save" onclick="updateUserRole(${u.id})" aria-label="Save Role &amp; Department" title="Save Role &amp; Department">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
                </button>
                <button type="button" class="${stMeta.isActive ? 'btn-reject' : 'btn-approve'}" onclick="toggleUserStatus(${u.id}, '${stMeta.isActive ? 'inactive' : 'active'}')" aria-label="${stMeta.isActive ? 'Deactivate Account' : 'Activate Account'}" title="${stMeta.isActive ? 'Deactivate Account' : 'Activate Account'}">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line></svg>
                </button>
                ${
                  protectedAccount
                    ? ''
                    : `<button type="button" class="btn-reject" onclick="deleteUserAccount(${u.id})" aria-label="Delete Account" title="Delete Account">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
                      </button>`
                }
              </div>
            </td>
          </tr>`;
      })
      .join('');
    updateManagedBulkBar();
  }
  syncOpenUserInfoModals();
}

managedUsersBody?.addEventListener('change', (e) => {
  const roleSel = e.target.closest('select[data-role-select]');
  if (!roleSel) return;
  const userId = roleSel.getAttribute('data-role-select');
  if (!userId) return;
  const secSel = managedUsersBody.querySelector(`select[data-secondary-role-select="${userId}"]`);
  if (secSel) {
    secSel.value = sanitizeSecondaryRoleForPrimary(roleSel.value || '', secSel.value || '');
  }
});

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const syncedCloudUserKeys = new Set();

function syncPendingCloudUsers(users) {
  const sdk = window.LeyecoFirebaseSDK;
  if (!sdk || !sdk.isSignedIn?.() || typeof sdk.adminUpdateUser !== 'function') return;
  (Array.isArray(users) ? users : []).forEach((u) => {
    if (!u?.needsCloudSync || !u.uid) return;
    const uRoles = getUserAllRoles(u);
    const syncKey = `${u.uid}|${u.status}|${uRoles.join(',')}`;
    if (syncedCloudUserKeys.has(syncKey)) return;
    syncedCloudUserKeys.add(syncKey);
    sdk.adminUpdateUser(u.uid, {
      status: u.status,
      role: u.role,
      secondary_role: u.secondary_role || '',
      roles: uRoles.length ? uRoles : undefined,
      email: u.email || '',
    }).catch(() => {
      syncedCloudUserKeys.delete(syncKey);
    });
  });
}

async function loadUsers({ force = false } = {}) {
  const sdk = window.LeyecoFirebaseSDK;
  const cachedLive = sdk?.getLatestLiveUsers?.();
  if (Array.isArray(cachedLive) && cachedLive.length) {
    allUsers = cachedLive;
    lastUsersSnapshot = JSON.stringify(allUsers);
    renderTables();
    window.LeyecoAdminGovernance?.refreshDeptCounts?.();
    syncPendingCloudUsers(allUsers);
    if (!force && sdk?.isLiveSyncActive?.()) {
      return;
    }
  }
  if (sdk?.isQuotaExhaustedRecently?.()) {
    if (!allUsers.length) renderTables();
    return;
  }
  if (!allUsers.length && window.LeyecoRequisitionStore?.buildSkeletonRowsHtml) {
    if (pendingUsersBody) pendingUsersBody.innerHTML = window.LeyecoRequisitionStore.buildSkeletonRowsHtml(6, 3);
    if (managedUsersBody) managedUsersBody.innerHTML = window.LeyecoRequisitionStore.buildSkeletonRowsHtml(5, 4);
  }
  try {
    const res = await window.LeyecoData.fetch('admin/get_users', {
      method: 'GET',
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        const nextParam = `&next=${encodeURIComponent(window.location.pathname + (window.location.search || ''))}`;
        window.location.replace(data.redirect || `../auth/index.html?auth=required${nextParam}`);
        return;
      }
      if (!res.ok || !data.success) {
        if (!allUsers.length) {
          renderTables();
          if (res.status !== 503) {
            showBanner(data.error || 'Unable to load user directory.', true);
          }
        }
        return;
      }
      allUsers = data.users || [];
      lastUsersSnapshot = JSON.stringify(allUsers);
      renderTables();
      window.LeyecoAdminGovernance?.refreshDeptCounts?.();
      syncPendingCloudUsers(allUsers);
      syncPendingCloudSigReviews();
      return;
    }
    if (!allUsers.length) {
      renderTables();
      showBanner('Unable to load user directory from database.', true);
    }
  } catch (err) {
    if (!allUsers.length) {
      renderTables();
      showBanner('Unable to connect to user directory.', true);
    }
  }
}

async function postAccountAction(route, payload, _localPatch, successMessage, failMessage) {
  try {
    const res = await window.LeyecoData.fetch(route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        const nextParam = `&next=${encodeURIComponent(window.location.pathname + (window.location.search || ''))}`;
        window.location.replace(data.redirect || `../auth/index.html?auth=required${nextParam}`);
        return false;
      }
      if (!res.ok || !data.success) {
        showBanner(data.error || failMessage, true);
        return false;
      }
      showBanner(data.message || successMessage);
      await loadUsers();
      window.LeyecoRequisitionStore?.syncFromServer?.();
      return true;
    }
    showBanner(failMessage, true);
    return false;
  } catch (err) {
    showBanner(failMessage, true);
    return false;
  }
}

function findManagedUserById(userId) {
  return allUsers.find((u) => String(u.id) === String(userId)) || null;
}

async function approveUser(userId, overrides = null) {
  const targetUser = findManagedUserById(userId);
  const { role, secondaryRole, roles } = collectUserRolesFromRow(userId, targetUser, overrides);
  const deptSel = document.querySelector(`[data-dept-select="${userId}"]`);
  const department = String(overrides?.department ?? deptSel?.value ?? targetUser?.department ?? '').trim();
  const nextFullName = String(overrides?.full_name ?? overrides?.fullName ?? '').replace(/\s+/g, ' ').trim();
  if (!role) {
    showBanner('Please select a system role before approving and activating this account.', true);
    return;
  }
  await postAccountAction(
    'admin/approve_user',
    {
      user_id: userId,
      email: targetUser?.email || '',
      uid: targetUser?.uid || '',
      ...(nextFullName.length >= 2 ? { full_name: nextFullName } : {}),
      role,
      secondary_role: secondaryRole,
      roles,
      department: department || undefined,
      status: 'active',
    },
    {
      ...(nextFullName.length >= 2 ? { full_name: nextFullName, fullName: nextFullName } : {}),
      role,
      secondary_role: secondaryRole,
      roles,
      department,
      status: 'active',
    },
    `Account activated and assigned role: ${roles.join(' + ')}.`,
    'Unable to approve account.'
  );
  adminExtraRolesDraft.delete(String(userId));
  openAddRolePickerUserIds.delete(String(userId));
}

function openInPageActionModal({ title, subtitle, confirmLabel, confirmStyle = '', showReasonInput = false, defaultReason = '' }) {
  return new Promise((resolve) => {
    const existing = document.getElementById('adminDecisionModalBackdrop');
    if (existing) existing.remove();

    const lowerMeta = `${String(title || '')} ${String(confirmLabel || '')} ${String(confirmStyle || '')}`.toLowerCase();
    const isDelete = lowerMeta.includes('delete');
    const isReject = !isDelete && (lowerMeta.includes('reject') || lowerMeta.includes('#dc2626'));
    const tone = isDelete || isReject ? 'danger' : lowerMeta.includes('approve') || lowerMeta.includes('#16a34a') ? 'approve' : 'primary';

    const badgeIconSvg = isDelete
      ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>'
      : isReject
        ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>'
        : '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';

    const confirmIconSvg = isDelete
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>'
      : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    const cancelIconSvg =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

    const backdrop = document.createElement('div');
    backdrop.id = 'adminDecisionModalBackdrop';
    backdrop.className = 'admin-decision-backdrop';

    const card = document.createElement('div');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.className = `admin-decision-card tone-${tone}`;

    card.innerHTML = `
      <div class="admin-decision-header">
        <div class="admin-decision-copy">
          <h3>${escapeHtml(title)}</h3>
          <p>${escapeHtml(subtitle)}</p>
        </div>
      </div>
      ${showReasonInput ? `<input type="text" id="adminDecisionReasonInput" class="admin-decision-input" maxlength="300" placeholder="Reason for rejection (optional)..." value="${escapeHtml(defaultReason)}" />` : ''}
      <div class="admin-decision-actions">
        <button type="button" id="adminDecisionCancelBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel" title="Cancel">${cancelIconSvg}</button>
        <button type="button" id="adminDecisionConfirmBtn" class="admin-modal-icon-btn tone-${tone}" aria-label="${escapeHtml(confirmLabel || 'Confirm')}" title="${escapeHtml(confirmLabel || 'Confirm')}">${confirmIconSvg}</button>
      </div>
    `;
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    const inputEl = card.querySelector('#adminDecisionReasonInput');
    if (inputEl) setTimeout(() => inputEl.focus(), 40);

    const cleanup = (val) => {
      backdrop.remove();
      resolve(val);
    };

    card.querySelector('#adminDecisionCancelBtn')?.addEventListener('click', () => cleanup(null));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(null);
    });
    card.querySelector('#adminDecisionConfirmBtn')?.addEventListener('click', () => {
      cleanup(showReasonInput ? String(inputEl?.value || '') : true);
    });
  });
}

async function rejectUser(userId) {
  const targetUser = findManagedUserById(userId);
  if (!targetUser) return;
  const note = await openInPageActionModal({
    title: 'Reject Registration?',
    subtitle: `Reject ${targetUser.full_name || targetUser.email} (${targetUser.email})? They will receive an email update.`,
    confirmLabel: 'Confirm Reject',
    confirmStyle: 'padding:0.52rem 1rem;border:none;border-radius:999px;background:#dc2626;color:#fff;font-weight:700;font-size:0.82rem;cursor:pointer;',
    showReasonInput: true,
  });
  if (note === null) return;
  await postAccountAction(
    'admin/approve_user',
    {
      user_id: userId,
      email: targetUser?.email || '',
      uid: targetUser?.uid || '',
      full_name: targetUser?.full_name || '',
      department: targetUser?.department || '',
      gender: targetUser?.gender || 'male',
      status: 'rejected',
      note: String(note || '').trim(),
    },
    { status: 'rejected' },
    'Account status updated to rejected.',
    'Unable to reject account.'
  );
}

async function updateUserRole(userId, overrides = null) {
  const targetUser = findManagedUserById(userId);
  const { role, secondaryRole, roles } = collectUserRolesFromRow(userId, targetUser, overrides);
  const deptSel = document.querySelector(`[data-dept-select="${userId}"]`);
  const department = String(overrides?.department ?? deptSel?.value ?? targetUser?.department ?? '').trim();
  const nextFullName = String(overrides?.full_name ?? overrides?.fullName ?? '').replace(/\s+/g, ' ').trim();
  if (!role) {
    showBanner('Please select a role before saving.', true);
    return false;
  }
  const ok = await postAccountAction(
    'admin/update_role',
    {
      user_id: userId,
      email: targetUser?.email || '',
      uid: targetUser?.uid || '',
      ...(nextFullName.length >= 2 ? { full_name: nextFullName } : {}),
      role,
      secondary_role: secondaryRole,
      roles,
      department: department || undefined,
    },
    {
      ...(nextFullName.length >= 2 ? { full_name: nextFullName, fullName: nextFullName } : {}),
      role,
      secondary_role: secondaryRole,
      roles,
      department,
    },
    `Updated ${nextFullName || targetUser?.full_name || 'user'} (${roles.join(' + ')}${department ? ` • ${department}` : ''}).`,
    'Unable to save user update.'
  );
  if (ok) {
    adminExtraRolesDraft.delete(String(userId));
    openAddRolePickerUserIds.delete(String(userId));
  }
  return Boolean(ok);
}

async function toggleUserStatus(userId, nextStatus) {
  const targetUser = findManagedUserById(userId);
  const prevStatus = targetUser?.status;
  if (targetUser) {
    targetUser.status = nextStatus;
    renderTables();
  }
  const ok = await postAccountAction(
    'admin/approve_user',
    {
      user_id: userId,
      email: targetUser?.email || '',
      uid: targetUser?.uid || '',
      status: nextStatus,
    },
    { status: nextStatus },
    `Account status set to ${getUserStatusMeta(nextStatus).label}.`,
    'Unable to change account status.'
  );
  if (!ok && targetUser && prevStatus !== undefined) {
    targetUser.status = prevStatus;
    renderTables();
  }
}

async function deleteUserAccount(userId) {
  const targetUser = findManagedUserById(userId);
  if (!targetUser) return;
  if (isProtectedAdminAccount(targetUser)) {
    showBanner('You cannot delete your own active Admin account or the Bootstrap Admin account.', true);
    return;
  }
  const roleDisplay = formatAdminDisplayRole(targetUser.role || 'Staff');
  const confirmed = await openInPageActionModal({
    title: 'Delete User Account?',
    subtitle: `Permanently delete ${targetUser.full_name || targetUser.email} (${targetUser.email}) with role "${roleDisplay}"? This cannot be undone.`,
    confirmLabel: 'Confirm Delete',
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const res = await window.LeyecoData.fetch('admin/delete_user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: userId,
        email: targetUser.email || '',
        uid: targetUser.uid || '',
        full_name: targetUser.full_name || '',
        role: targetUser.role || '',
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showBanner(data.error || 'Unable to delete account.', true);
      return;
    }
    const delEmail = String(targetUser.email || '').trim().toLowerCase();
    const delUid = String(targetUser.uid || '').trim();
    const delName = String(targetUser.full_name || '').trim().toLowerCase();
    allUsers = allUsers.filter(
      (u) =>
        Number(u.id) !== Number(userId) &&
        !(delEmail && String(u.email || '').toLowerCase() === delEmail) &&
        !(delUid && u.uid && String(u.uid) === delUid)
    );
    if (Array.isArray(allLoginHistory)) {
      allLoginHistory = allLoginHistory.filter((entry) => {
        const eEmail = String(entry?.email || '').trim().toLowerCase();
        const eUid = String(entry?.ownerUid || '').trim();
        const eName = String(entry?.full_name || '').trim().toLowerCase();
        return (
          (!delUid || eUid !== delUid) &&
          (!delEmail || eEmail !== delEmail) &&
          (!delName || eName !== delName)
        );
      });
    }
    renderTables();
    renderLoginHistory();
    renderSignatureRegistry();
    renderAdminPipeline();
    loadLoginHistory();
    showBanner(data.message || `Deleted account ${targetUser.full_name || targetUser.email} (${roleDisplay}).`);
  } catch (err) {
    showBanner('Server connection error while deleting account.', true);
  }
}

pendingUserSearch?.addEventListener('input', renderTables);
managedUserSearch?.addEventListener('input', renderTables);

/* --------------------------------------------------------------------------
 * Signature Registry & Audit History + Single-View Navigation
 * ----------------------------------------------------------------------- */
const adminMenuSection = document.getElementById('adminMenuSection');
const pendingUsersView = document.getElementById('pendingUsersView');
const activeUsersView = document.getElementById('activeUsersView');
const requisitionPipelineSection = document.getElementById('requisitionPipelineSection');
const sigRequestsView = document.getElementById('sigRequestsView');
const roleRequestsView = document.getElementById('roleRequestsView');
const roleRequestsBody = document.getElementById('roleRequestsBody');
const roleReqSearch = document.getElementById('roleReqSearch');
const refreshRoleRequestsBtn = document.getElementById('refreshRoleRequestsBtn');
const menuRoleReqPendingCount = document.getElementById('menuRoleReqPendingCount');
const historyView = document.getElementById('historyView');
const historyLoginPane = document.getElementById('historyLoginPane');
const historySignaturePane = document.getElementById('historySignaturePane');
const historyTabLoginBtn = document.getElementById('historyTabLoginBtn');
const historyTabSigBtn = document.getElementById('historyTabSigBtn');
const loginHistoryBody = document.getElementById('loginHistoryBody');
const loginHistorySearch = document.getElementById('loginHistorySearch');
const menuLoginHistoryCount = document.getElementById('menuLoginHistoryCount');
const menuHistoryTotalCount = document.getElementById('menuHistoryTotalCount');

const pendingSigRequestsContainer = document.getElementById('pendingSigRequestsContainer');
const activeRegistryBody = document.getElementById('activeRegistryBody');
const sigHistoryBody = document.getElementById('sigHistoryBody');
const sigHistorySearch = document.getElementById('sigHistorySearch');
const sigHistoryLogCount = document.getElementById('sigHistoryLogCount');
const pipelineSearch = document.getElementById('pipelineSearch');
const adminPipelineBody = document.getElementById('adminPipelineBody');

const menuPipelineCount = document.getElementById('menuPipelineCount');
const menuSigPendingCount = document.getElementById('menuSigPendingCount');
const menuSigActiveCount = document.getElementById('menuSigActiveCount');
const menuSigHistoryCount = document.getElementById('menuSigHistoryCount');

let currentHistorySubTab = 'login';

const toggleAdminLoginVisibilityBtn = document.getElementById('toggleAdminLoginVisibilityBtn');
const HIDE_ADMIN_LOGINS_KEY = 'leyeco_admin_hide_own_logins_v1';
let hideAdminOwnLogins = (() => {
  try {
    const saved = localStorage.getItem(HIDE_ADMIN_LOGINS_KEY);
    return saved === null ? true : saved === '1';
  } catch (_e) {
    return true;
  }
})();

const EYE_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
const EYE_OFF_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

function isAdminOwnLoginEntry(item) {
  if (!item) return false;
  const fbUser = window.LeyecoFirebaseSDK?.getAuthUser?.() || null;
  const popUser = typeof window.LeyecoUserPopover?.getCurrentUser === 'function'
    ? window.LeyecoUserPopover.getCurrentUser()
    : null;
  const curEmail = String(fbUser?.email || popUser?.email || '').trim().toLowerCase();
  const curName = String(fbUser?.displayName || popUser?.full_name || popUser?.fullName || popUser?.name || '').trim().toLowerCase();
  const itemEmail = String(item.email || '').trim().toLowerCase();
  const itemName = String(item.full_name || '').trim().toLowerCase();
  const itemRole = String(item.role || '').trim().toLowerCase();
  if (curEmail && itemEmail && itemEmail === curEmail) return true;
  if (itemRole === 'admin' || itemRole === 'administrator' || itemRole === 'super admin') return true;
  if (!itemEmail && curName && itemName && itemName === curName) return true;
  return false;
}

function getVisibleLoginHistoryList() {
  const list = Array.isArray(allLoginHistory) ? allLoginHistory : [];
  if (!hideAdminOwnLogins) return list;
  return list.filter((item) => !isAdminOwnLoginEntry(item));
}

function syncAdminLoginVisibilityBtn() {
  if (!toggleAdminLoginVisibilityBtn) return;
  const showing = !hideAdminOwnLogins;
  toggleAdminLoginVisibilityBtn.classList.toggle('is-showing', showing);
  toggleAdminLoginVisibilityBtn.setAttribute('aria-pressed', showing ? 'true' : 'false');
  const label = showing ? 'Hide my Admin login history' : 'Show my Admin login history';
  toggleAdminLoginVisibilityBtn.setAttribute('title', label);
  toggleAdminLoginVisibilityBtn.setAttribute('aria-label', label);
  toggleAdminLoginVisibilityBtn.innerHTML = showing ? EYE_ICON_SVG : EYE_OFF_ICON_SVG;
}

syncAdminLoginVisibilityBtn();

toggleAdminLoginVisibilityBtn?.addEventListener('click', () => {
  hideAdminOwnLogins = !hideAdminOwnLogins;
  try {
    localStorage.setItem(HIDE_ADMIN_LOGINS_KEY, hideAdminOwnLogins ? '1' : '0');
  } catch (_e) {
    // ignore storage errors
  }
  syncAdminLoginVisibilityBtn();
  renderLoginHistory();
});

const toggleAdminUserVisibilityBtn = document.getElementById('toggleAdminUserVisibilityBtn');
const HIDE_ADMIN_USERS_KEY = 'leyeco_admin_hide_admin_users_v1';
let hideAdminUsers = (() => {
  try {
    const saved = localStorage.getItem(HIDE_ADMIN_USERS_KEY);
    return saved === null ? true : saved === '1';
  } catch (_e) {
    return true;
  }
})();

function syncAdminUserVisibilityBtn() {
  if (!toggleAdminUserVisibilityBtn) return;
  const showing = !hideAdminUsers;
  toggleAdminUserVisibilityBtn.classList.toggle('is-showing', showing);
  toggleAdminUserVisibilityBtn.setAttribute('aria-pressed', showing ? 'true' : 'false');
  const label = showing ? 'Hide Admin account' : 'Show Admin account';
  toggleAdminUserVisibilityBtn.setAttribute('title', label);
  toggleAdminUserVisibilityBtn.setAttribute('aria-label', label);
  toggleAdminUserVisibilityBtn.innerHTML = showing ? EYE_ICON_SVG : EYE_OFF_ICON_SVG;
}

syncAdminUserVisibilityBtn();

toggleAdminUserVisibilityBtn?.addEventListener('click', () => {
  hideAdminUsers = !hideAdminUsers;
  try {
    localStorage.setItem(HIDE_ADMIN_USERS_KEY, hideAdminUsers ? '1' : '0');
  } catch (_e) {
    // ignore storage errors
  }
  syncAdminUserVisibilityBtn();
  renderTables();
});

function updateHistoryTopBadgeCount() {
  if (!menuHistoryTotalCount) return;
  const loginCount = getVisibleLoginHistoryList().length;
  const sigCount = Number(menuSigHistoryCount?.textContent || 0) || 0;
  menuHistoryTotalCount.textContent = loginCount + sigCount;
}

function switchHistorySubTab(tabKey = 'login') {
  const nextTab = tabKey === 'signature' ? 'signature' : 'login';
  currentHistorySubTab = nextTab;
  const isLogin = nextTab === 'login';
  if (isLogin && sigHistSelectMode) {
    sigHistSelectMode = false;
    selectedSigHistKeys.clear();
    if (sigHistBulkBar) {
      sigHistBulkBar.classList.add('hidden');
      sigHistBulkBar.innerHTML = '';
    }
  } else if (!isLogin && lhSelectMode) {
    lhSelectMode = false;
    selectedLhKeys.clear();
    if (lhBulkBar) {
      lhBulkBar.classList.add('hidden');
      lhBulkBar.innerHTML = '';
    }
  }
  if (historyTabLoginBtn) {
    historyTabLoginBtn.classList.toggle('active', isLogin);
    historyTabLoginBtn.setAttribute('aria-selected', isLogin ? 'true' : 'false');
  }
  if (historyTabSigBtn) {
    historyTabSigBtn.classList.toggle('active', !isLogin);
    historyTabSigBtn.setAttribute('aria-selected', !isLogin ? 'true' : 'false');
  }
  historyLoginPane?.classList.toggle('hidden', !isLogin);
  historySignaturePane?.classList.toggle('hidden', isLogin);
  if (isLogin) {
    loadLoginHistory();
  } else {
    renderSignatureRegistry();
  }
}

historyTabLoginBtn?.addEventListener('click', () => switchHistorySubTab('login'));
historyTabSigBtn?.addEventListener('click', () => switchHistorySubTab('signature'));

function showRegistryBanner(msg, isError = false) {
  showBanner(msg, isError);
}

function buildGroupedSignatureRows(profiles, history) {
  const uidToCanon = new Map();
  const emailToCanon = new Map();
  const nameToCanon = new Map();
  const uidToEmail = new Map();
  const nameToEmail = new Map();

  const registerIdentity = ({ uid, email, name }) => {
    const cleanUid = String(uid || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim().toLowerCase();
    if (cleanUid && cleanEmail && !uidToEmail.has(cleanUid)) uidToEmail.set(cleanUid, cleanEmail);
    if (cleanName && cleanEmail && !nameToEmail.has(cleanName)) nameToEmail.set(cleanName, cleanEmail);
    const canon =
      (cleanEmail && emailToCanon.get(cleanEmail)) ||
      (cleanUid && uidToCanon.get(cleanUid)) ||
      (cleanName && nameToCanon.get(cleanName)) ||
      cleanEmail ||
      cleanUid ||
      cleanName;
    if (!canon) return '';
    if (cleanEmail) emailToCanon.set(cleanEmail, canon);
    if (cleanUid) uidToCanon.set(cleanUid, canon);
    if (cleanName) nameToCanon.set(cleanName, canon);
    return canon;
  };

  (Array.isArray(allUsers) ? allUsers : []).forEach((u) => {
    registerIdentity({ uid: u?.uid, email: u?.email, name: u?.full_name });
  });
  (Array.isArray(profiles) ? profiles : []).forEach((p) => {
    registerIdentity({ uid: p?.uid, email: p?.email, name: p?.fullName });
  });

  const resolveUserKey = (item) => {
    const cleanEmail = String(item?.ownerEmail || item?.email || '').trim().toLowerCase();
    const cleanUid = String(item?.ownerUid || item?.uid || '').trim();
    const cleanName = String(item?.approverName || item?.fullName || '').trim().toLowerCase();
    const cleanRole = String(item?.roleKey || item?.role || '').trim().toLowerCase();
    return (
      (cleanEmail && emailToCanon.get(cleanEmail)) ||
      (cleanUid && uidToCanon.get(cleanUid)) ||
      (cleanName && nameToCanon.get(cleanName)) ||
      cleanEmail ||
      cleanUid ||
      cleanName ||
      cleanRole ||
      'staff'
    );
  };

  const groupsMap = new Map();
  const ensureGroup = (userKey) => {
    let g = groupsMap.get(userKey);
    if (!g) {
      g = { userKey, sigsByUrl: new Map() };
      groupsMap.set(userKey, g);
    }
    return g;
  };

  const upsertSig = (item, dataUrl, forceActive = false) => {
    const cleanUrl = String(dataUrl || '').trim();
    if (!cleanUrl) return;
    const userKey = resolveUserKey(item);
    const group = ensureGroup(userKey);
    const existing = group.sigsByUrl.get(cleanUrl);
    const itemReason = String(item?.reason || '').trim();
    const isItemAuto = itemReason.toLowerCase() === 'active registered official signature';
    const itemIsActive = forceActive || item?.status === 'Active';
    const itemUid = String(item?.ownerUid || item?.uid || '').trim();
    const itemNameLower = String(item?.approverName || item?.fullName || '').trim().toLowerCase();
    const itemEmail =
      String(item?.ownerEmail || item?.email || '').trim().toLowerCase() ||
      (itemUid && uidToEmail.get(itemUid)) ||
      (itemNameLower && nameToEmail.get(itemNameLower)) ||
      '';
    const defaultReason = itemIsActive
      ? 'Registered Official Signature'
      : 'Previous Official Signature';

    if (!existing) {
      group.sigsByUrl.set(cleanUrl, {
        ...item,
        id: Number(item?.id) || Date.now(),
        approverName: item?.approverName || item?.fullName || itemEmail || 'Staff User',
        email: itemEmail,
        role: item?.role || item?.roleKey || 'Staff',
        department: item?.department || '',
        signatureDataUrl: cleanUrl,
        status: itemIsActive ? 'Active' : 'Archived',
        reason: itemReason || defaultReason,
        timestamp: item?.timestamp || item?.registeredAt || '',
      });
    } else {
      const existingAuto = String(existing.reason || '').trim().toLowerCase() === 'active registered official signature';
      const nextReason =
        !isItemAuto && itemReason && (existingAuto || !existing.reason)
          ? itemReason
          : (existing.reason || itemReason || defaultReason);
      group.sigsByUrl.set(cleanUrl, {
        ...existing,
        id: Math.max(Number(existing.id) || 0, Number(item?.id) || 0),
        email: existing.email || itemEmail,
        approverName: existing.approverName || item?.approverName || item?.fullName || 'Staff User',
        role: existing.role || item?.role || item?.roleKey || 'Staff',
        department: existing.department || item?.department || '',
        status: existing.status === 'Active' || itemIsActive ? 'Active' : 'Archived',
        reason: nextReason,
        timestamp: existing.timestamp || item?.timestamp || item?.registeredAt || '',
      });
    }
  };

  // 1. Ingest history entries (deduplicated per user by exact signatureDataUrl)
  (Array.isArray(history) ? history : []).forEach((h) => {
    if (!h || !h.signatureDataUrl) return;
    upsertSig(h, h.signatureDataUrl, false);
  });

  // 2. Ensure every currently registered active user specimen is marked Active
  (Array.isArray(profiles) ? profiles : []).forEach((p) => {
    if (!p || !p.specimenSignature || p.simulateFirstLogin) return;
    const userKey = resolveUserKey(p);
    const group = ensureGroup(userKey);
    const activeUrl = String(p.specimenSignature).trim();
    // Any other genuinely different signature for this same user becomes Archived
    group.sigsByUrl.forEach((entry, urlKey) => {
      if (urlKey !== activeUrl) entry.status = 'Archived';
    });
    upsertSig(
      {
        id: Number(p.id) || Date.now(),
        ownerUid: p.uid || '',
        email: p.email || '',
        approverName: p.fullName || p.email || 'Staff User',
        role: p.role || p.roleKey || 'Staff',
        department: p.department || '',
        reason: 'Registered Official Signature',
        timestamp: p.registeredAt || '',
      },
      activeUrl,
      true
    );
  });

  const unifiedRows = [];
  const groups = [];
  groupsMap.forEach((g) => {
    const entries = Array.from(g.sigsByUrl.values());
    entries.sort((a, b) => {
      const aAct = a.status === 'Active' ? 1 : 0;
      const bAct = b.status === 'Active' ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
    const active = entries.find((e) => e.status === 'Active') || null;
    const archived = entries
      .filter((e) => e !== active)
      .map((e) => ({ ...e, status: 'Archived' }));
    if (active) unifiedRows.push(active);
    archived.forEach((a) => unifiedRows.push(a));
    groups.push({ userKey: g.userKey, active, archived });
  });

  groups.sort((a, b) => {
    const aHasActive = a.active ? 1 : 0;
    const bHasActive = b.active ? 1 : 0;
    if (aHasActive !== bHasActive) return bHasActive - aHasActive;
    const aId = Number(a.active?.id || a.archived[0]?.id || 0);
    const bId = Number(b.active?.id || b.archived[0]?.id || 0);
    return bId - aId;
  });

  return { unifiedRows, groups };
}

const expandedArchivedSigUsers = new Set();

function updateSignatureRegistryStats() {
  const Store = window.LeyecoSignatureStore;
  if (!Store) return { pendingReqs: [], profiles: [], history: [], unifiedRows: [], groups: [] };

  const requests = Store.getChangeRequests();
  const pendingReqs = requests.filter((r) => r.status === 'pending');
  const rawProfiles = Store.getAllRegisteredUserSignatures
    ? Store.getAllRegisteredUserSignatures()
    : Object.values(Store.getProfiles());
  const rawHistory = Store.getSigHistory();
  const hasLoadedUsers = Array.isArray(allUsers) && allUsers.length > 0;
  const userMatchesExisting = (item) => {
    if (!hasLoadedUsers) return true;
    const itemUid = String(item?.ownerUid || item?.uid || '').trim();
    const itemEmail = String(item?.ownerEmail || item?.email || '').trim().toLowerCase();
    const itemName = String(item?.approverName || item?.fullName || '').trim().toLowerCase();
    return allUsers.some(
      (u) =>
        (itemUid && u?.uid && String(u.uid) === itemUid) ||
        (itemEmail && String(u?.email || '').trim().toLowerCase() === itemEmail) ||
        (itemName && String(u?.full_name || '').trim().toLowerCase() === itemName)
    );
  };
  const profiles = rawProfiles.filter(userMatchesExisting);
  const history = rawHistory.filter(userMatchesExisting);
  const { unifiedRows, groups } = buildGroupedSignatureRows(profiles, history);

  if (menuSigPendingCount) menuSigPendingCount.textContent = pendingReqs.length;
  const sigReqTabBtn = document.querySelector('.req-top-tab[data-view="sig-requests"]');
  if (sigReqTabBtn) {
    sigReqTabBtn.classList.remove('hidden');
  }
  if (menuSigHistoryCount) menuSigHistoryCount.textContent = groups.length;
  updateHistoryTopBadgeCount();

  return { pendingReqs, profiles, history, unifiedRows, groups };
}

function formatAdminDisplayRole(roleText) {
  return String(roleText || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head');
}

function formatAdminDisplayDepartment(deptText) {
  return String(deptText || '').replace(/\s*\/\s*Internal Audit\b/gi, '').trim();
}

async function deleteSigRequestEntry(req) {
  if (!req) return;
  const name = req.approverName || 'Staff User';
  const confirmed = await openInPageActionModal({
    title: 'Delete Signature Request?',
    subtitle: `Permanently delete the signature change request from ${name} (${formatAdminDisplayRole(req.role || '')})?`,
    confirmLabel: 'Confirm Delete',
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const res = await window.LeyecoData.fetch('admin/delete_sig_request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: req.id,
        requestId: req.requestId || (req.id ? `sigreq_${req.id}` : ''),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete signature request.', true);
      return;
    }
    window.LeyecoSignatureStore?.removeSigRequestLocally?.(req);
    renderSignatureRegistry();
    window.LeyecoUserPopover?.refreshNotifications?.();
    showBanner(`Deleted signature request from ${name}.`);
  } catch (_err) {
    showBanner('Server connection error while deleting signature request.', true);
  }
}

async function deleteSelectedSigRequests() {
  const targets = renderedSigRequests.filter((r) => selectedSigReqKeys.has(getSigRequestKey(r)));
  if (!targets.length) return;
  const confirmed = await openInPageActionModal({
    title: 'Delete Selected Signature Requests?',
    subtitle: `Permanently delete ${targets.length} selected signature request(s)? This cannot be undone.`,
    confirmLabel: `Delete (${targets.length})`,
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payloadItems = targets.map((r) => ({
      id: r.id,
      requestId: r.requestId || (r.id ? `sigreq_${r.id}` : ''),
    }));
    const res = await window.LeyecoData.fetch('admin/delete_sig_requests_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: payloadItems }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete selected signature requests.', true);
      return;
    }
    window.LeyecoSignatureStore?.removeSigRequestsLocallyBatch?.(targets);
    sigReqSelectMode = false;
    selectedSigReqKeys.clear();
    renderSignatureRegistry();
    window.LeyecoUserPopover?.refreshNotifications?.();
    showBanner(`Deleted ${targets.length} signature request(s).`);
  } catch (_err) {
    showBanner('Server connection error while deleting selected signature requests.', true);
  }
}

function handleSigRequestDecisionFromModal(reqId, decision) {
  const updated = window.LeyecoSignatureStore?.reviewChangeRequest?.(reqId, decision);
  if (!updated) return;
  const isApproved = decision === 'approve';
  const decisionMsg = isApproved
    ? `Approved signature change for ${updated.approverName}. Old signature archived to history.`
    : `Rejected signature change request from ${updated.approverName}. Current signature remains unchanged.`;
  showRegistryBanner(decisionMsg);

  const reqEmail = String(updated.ownerEmail || updated.email || updated.approverEmail || '').trim().toLowerCase();
  const matchedUser = (Array.isArray(allUsers) ? allUsers : []).find(
    (u) =>
      (updated.ownerUid && u.uid && String(u.uid) === String(updated.ownerUid)) ||
      (reqEmail && String(u.email || '').trim().toLowerCase() === reqEmail) ||
      (updated.approverName && String(u.full_name || '').trim().toLowerCase() === String(updated.approverName).trim().toLowerCase())
  );
  const recipientEmails = Array.from(
    new Set(
      [matchedUser?.email, reqEmail]
        .map((em) => String(em || '').trim().toLowerCase())
        .filter((em) => em && em.includes('@'))
    )
  );
  const targetPortalRaw = window.LeyecoData?.roleRedirect?.(matchedUser?.role || updated.role || updated.roleKey) || '../requestor/dashboard.html';
  const targetPortalPath = '/' + String(targetPortalRaw).replace(/^\.\.\//, 'html/');

  window.LeyecoUserPopover?.sendEmailNotification?.({
    to: recipientEmails,
    targetRoles: recipientEmails.length ? [] : (updated.role ? [updated.role] : []),
    title: isApproved ? 'Signature Change Request Approved' : 'Signature Change Request Rejected',
    message: isApproved
      ? `Hi ${updated.approverName || 'Staff User'}, your signature change request has been approved by the Administrator. Your new signature is now active, and both your old and updated signatures are visible in your Change Signature panel.`
      : `Hi ${updated.approverName || 'Staff User'}, your signature change request was not approved by the Administrator. Your current official signature remains active.`,
    ref: `SIG-REQ-${reqId}`,
    stage: isApproved ? 'Signature Updated' : 'Request Rejected',
    actions: [
      {
        label: 'Open Change Signature in App',
        url: targetPortalPath,
        variant: isApproved ? 'approve' : 'neutral',
      },
    ],
  });

  renderSignatureRegistry();
}

function openSigRequestInfoModal(req) {
  if (!req) return;
  document.getElementById('sigReqHoldModalBackdrop')?.remove();
  document.getElementById('sigReqInfoModalBackdrop')?.remove();

  const name = req.approverName || 'Staff User';
  const roleText = formatAdminDisplayRole(req.role || req.roleKey || 'Staff');
  const deptText = formatAdminDisplayDepartment(req.department || '') || 'Not specified';
  const email = req.ownerEmail || req.email || '';
  const submitted = req.submittedAt || '-';
  const proposedName = (req.proposedName || '').trim();

  const backdrop = document.createElement('div');
  backdrop.id = 'sigReqInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Signature Request Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Signature Change Request</span>
        <h3>${escapeHtml(name)}</h3>
        <p>${escapeHtml(roleText)}${deptText ? ` • ${escapeHtml(deptText)}` : ''}</p>
      </div>
      <span class="status-badge status-pending">Pending</span>
    </div>
    <div class="lh-detail-grid">
      ${
        email
          ? `<div class="lh-detail-item lh-detail-span-2"><span class="lh-detail-label">Email</span><strong class="lh-detail-val">${escapeHtml(email)}</strong></div>`
          : ''
      }
      <div class="lh-detail-item">
        <span class="lh-detail-label">Submitted</span>
        <strong class="lh-detail-val">${escapeHtml(submitted)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Proposed Name</span>
        <strong class="lh-detail-val">${escapeHtml(proposedName || 'Same as current')}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Reason</span>
        <strong class="lh-detail-val">${escapeHtml(req.reason || '-')}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Signature Comparison</span>
        <div class="sig-info-pair">
          <div class="sig-info-pair-slot">
            <small>Current Signature</small>
            <div class="sig-info-preview-box">
              ${
                req.currentSignature
                  ? `<img src="${req.currentSignature}" alt="Current signature" />`
                  : `<span style="font-size:0.76rem;color:var(--text-muted);">No prior signature</span>`
              }
            </div>
          </div>
          <div class="sig-info-pair-slot">
            <small>New Signature</small>
            <div class="sig-info-preview-box">
              <img src="${req.proposedSignature}" alt="New signature" />
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <div style="display:flex;align-items:center;gap:12px;">
        <button type="button" id="sigReqInfoApproveBtn" class="admin-modal-icon-btn tone-approve" aria-label="Approve Change" title="Approve Change">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </button>
        <button type="button" id="sigReqInfoRejectBtn" class="admin-modal-icon-btn tone-danger" aria-label="Reject Change" title="Reject Change">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
        </button>
        <button type="button" id="sigReqInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Request" title="Delete Request">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
        </button>
      </div>
      <button type="button" id="sigReqInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#sigReqInfoCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#sigReqInfoApproveBtn')?.addEventListener('click', () => {
    closeModal();
    handleSigRequestDecisionFromModal(req.id, 'approve');
  });
  card.querySelector('#sigReqInfoRejectBtn')?.addEventListener('click', () => {
    closeModal();
    handleSigRequestDecisionFromModal(req.id, 'reject');
  });
  card.querySelector('#sigReqInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteSigRequestEntry(req);
  });
}

function openSigRequestHoldModal(req) {
  if (!req) return;
  openAdminHoldActionModal({
    backdropId: 'sigReqHoldModalBackdrop',
    eyebrow: 'Signature Change Request',
    title: req.approverName || 'Staff User',
    subtitle: `${formatAdminDisplayRole(req.role || '')}${req.submittedAt ? ` • ${req.submittedAt}` : ''}`,
    onViewInfo: () => openSigRequestInfoModal(req),
    onDelete: () => deleteSigRequestEntry(req),
    onSelectAll: () => {
      sigReqSelectMode = true;
      selectedSigReqKeys.clear();
      renderedSigRequests.forEach((it) => {
        const k = getSigRequestKey(it);
        if (k) selectedSigReqKeys.add(k);
      });
      renderSignatureRegistry();
    },
    onSelectOthers: () => {
      sigReqSelectMode = true;
      const heldKey = getSigRequestKey(req);
      if (heldKey) selectedSigReqKeys.add(heldKey);
      renderSignatureRegistry();
    },
  });
}

function resolveSigEntryOwnerPayload(entry) {
  const cleanEmail = String(entry.email || entry.ownerEmail || '').trim().toLowerCase();
  const cleanName = String(entry.approverName || entry.fullName || '').trim().toLowerCase();
  let resolvedUid = String(entry.ownerUid || entry.uid || '').trim();
  let resolvedEmail = cleanEmail;
  if ((!resolvedUid || !resolvedEmail) && Array.isArray(allUsers)) {
    const matched = allUsers.find(
      (u) =>
        (resolvedUid && u.uid && String(u.uid) === resolvedUid) ||
        (cleanEmail && String(u.email || '').trim().toLowerCase() === cleanEmail) ||
        (cleanName && String(u.full_name || '').trim().toLowerCase() === cleanName)
    );
    if (matched) {
      if (!resolvedUid && matched.uid) resolvedUid = String(matched.uid).trim();
      if (!resolvedEmail && matched.email) resolvedEmail = String(matched.email).trim().toLowerCase();
    }
  }
  return {
    id: entry.id,
    historyId: entry.historyId || (entry.id ? `sighist_${entry.id}` : ''),
    ownerUid: resolvedUid,
    email: resolvedEmail,
    roleKey: entry.roleKey || entry.role || '',
    role: entry.role || '',
    approverName: entry.approverName || '',
    signatureDataUrl: entry.signatureDataUrl || '',
    status: entry.status || '',
    clearActiveSignature: entry.status === 'Active',
  };
}

async function deleteSigHistEntry(entry) {
  if (!entry) return;
  const name = entry.approverName || entry.email || 'Staff User';
  const isActive = entry.status === 'Active';
  const confirmed = await openInPageActionModal({
    title: isActive ? 'Delete Active Signature?' : 'Delete Signature Record?',
    subtitle: isActive
      ? `Permanently delete ${name}'s Active official signature? They will need to register or draw a new official signature.`
      : `Permanently delete this Archived signature record for ${name}? This cannot be undone.`,
    confirmLabel: 'Confirm Delete',
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payload = resolveSigEntryOwnerPayload(entry);
    const res = await window.LeyecoData.fetch('admin/delete_sig_history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete signature record.', true);
      return;
    }
    window.LeyecoSignatureStore?.removeSigHistoryLocally?.(payload);
    renderSignatureRegistry();
    showBanner(`Deleted signature record for ${name}.`);
  } catch (_err) {
    showBanner('Server connection error while deleting signature record.', true);
  }
}

async function deleteSelectedSigHistEntries() {
  const targets = renderedSigHistoryEntries.filter((e) => selectedSigHistKeys.has(getSigHistRowKey(e)));
  if (!targets.length) return;
  const activeCount = targets.filter((e) => e.status === 'Active').length;
  const extraNote = activeCount > 0
    ? ` (${activeCount} active official signature${activeCount > 1 ? 's' : ''} will also be cleared from the user profile${activeCount > 1 ? 's' : ''})`
    : '';
  const confirmed = await openInPageActionModal({
    title: 'Delete Selected Signatures?',
    subtitle: `Permanently delete ${targets.length} selected signature record(s)${extraNote}? This cannot be undone.`,
    confirmLabel: `Delete (${targets.length})`,
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payloadItems = targets.map(resolveSigEntryOwnerPayload);
    const res = await window.LeyecoData.fetch('admin/delete_sig_history_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: payloadItems }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete selected signature records.', true);
      return;
    }
    window.LeyecoSignatureStore?.removeSigHistoryLocallyBatch?.(payloadItems);
    sigHistSelectMode = false;
    selectedSigHistKeys.clear();
    renderSignatureRegistry();
    showBanner(`Deleted ${targets.length} signature record(s).`);
  } catch (_err) {
    showBanner('Server connection error while deleting selected signature records.', true);
  }
}

function openSigHistInfoModal(entry) {
  if (!entry) return;
  document.getElementById('sigHistHoldModalBackdrop')?.remove();
  document.getElementById('sigHistInfoModalBackdrop')?.remove();

  const resolved = resolveSigEntryOwnerPayload(entry);
  const fullName = entry.approverName || resolved.email || 'Staff User';
  const roleText = formatAdminDisplayRole(entry.role || entry.roleKey || 'Staff');
  const deptText = formatAdminDisplayDepartment(entry.department || '') || 'Not specified';
  const statusText = entry.status === 'Active' ? 'Active' : 'Archived';
  const badgeCls = statusText === 'Active' ? 'status-active' : 'status-archived';
  const reasonText = String(entry.reason || '-')
    .replace(/\bSpecimen\b/g, 'Signature')
    .replace(/\bspecimen\b/gi, 'signature');

  const backdrop = document.createElement('div');
  backdrop.id = 'sigHistInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Signature Record Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Signature Record Information</span>
        <h3>${escapeHtml(fullName)}</h3>
        <p>${escapeHtml(resolved.email || roleText)}</p>
      </div>
      <span class="status-badge ${badgeCls}">${escapeHtml(statusText)}</span>
    </div>
    <div class="lh-detail-grid">
      <div class="lh-detail-item">
        <span class="lh-detail-label">Date &amp; Time</span>
        <strong class="lh-detail-val">${escapeHtml(entry.timestamp || '-')}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Role</span>
        <strong class="lh-detail-val">${escapeHtml(roleText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Department</span>
        <strong class="lh-detail-val">${escapeHtml(deptText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Reason / Note</span>
        <strong class="lh-detail-val">${escapeHtml(reasonText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Signature Preview</span>
        <div class="sig-info-preview-box">
          <img src="${entry.signatureDataUrl}" alt="Signature of ${escapeHtml(fullName)}" />
        </div>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <button type="button" id="sigHistInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Signature" title="Delete Signature">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" id="sigHistInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#sigHistInfoCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#sigHistInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteSigHistEntry(entry);
  });
}

function openSigHistHoldModal(entry) {
  if (!entry) return;
  openAdminHoldActionModal({
    backdropId: 'sigHistHoldModalBackdrop',
    eyebrow: entry.status === 'Active' ? 'Active Signature Record' : 'Archived Signature Record',
    title: entry.approverName || entry.email || 'Staff User',
    subtitle: `${formatAdminDisplayRole(entry.role || '')}${entry.timestamp ? ` • ${entry.timestamp}` : ''}`,
    onViewInfo: () => openSigHistInfoModal(entry),
    onDelete: () => deleteSigHistEntry(entry),
    onSelectAll: () => {
      sigHistSelectMode = true;
      selectedSigHistKeys.clear();
      renderedSigHistoryEntries.forEach((it) => {
        const k = getSigHistRowKey(it);
        if (k) selectedSigHistKeys.add(k);
      });
      renderSignatureRegistry();
    },
    onSelectOthers: () => {
      sigHistSelectMode = true;
      const heldKey = getSigHistRowKey(entry);
      if (heldKey) selectedSigHistKeys.add(heldKey);
      renderSignatureRegistry();
    },
  });
}

bindHoldAndSelectGestures(pendingSigRequestsContainer, {
  itemSelector: '.sig-compare-card[data-sigreq-index]',
  indexAttr: 'data-sigreq-index',
  ignoreSelector: '[data-sig-decision], button, a, input, select',
  getItems: () => renderedSigRequests,
  getKey: getSigRequestKey,
  isSelectMode: () => sigReqSelectMode,
  selectedKeys: selectedSigReqKeys,
  onHoldTrigger: openSigRequestHoldModal,
  onSelectionChange: updateSigReqBulkBar,
  suppressClickRef: sigReqSuppressClick,
});

bindHoldAndSelectGestures(sigHistoryBody, {
  itemSelector: 'tr[data-sighist-row-index]',
  indexAttr: 'data-sighist-row-index',
  ignoreSelector: '[data-toggle-sig-archive], button, a, input, select',
  getItems: () => renderedSigHistoryEntries,
  getKey: getSigHistRowKey,
  isSelectMode: () => sigHistSelectMode,
  selectedKeys: selectedSigHistKeys,
  onHoldTrigger: openSigHistHoldModal,
  onSelectionChange: updateSigHistBulkBar,
  suppressClickRef: sigHistSuppressClick,
});

function renderSignatureRegistry() {
  const Store = window.LeyecoSignatureStore;
  if (!Store) return;

  const { pendingReqs, groups } = updateSignatureRegistryStats();

  // 1. Pending Signature / Name Change Requests (Side-by-Side)
  renderOrgFilterBar(
    'sigRequests',
    pendingReqs,
    (req) => req.department,
    (req) => [req.role, req.roleKey]
  );
  if (pendingSigRequestsContainer) {
    const filteredPendingReqs = pendingReqs.filter(
      (req) =>
        itemMatchesDept(req.department, orgFilterState.sigRequests.dept) &&
        itemMatchesRole([req.role, req.roleKey], orgFilterState.sigRequests.role)
    );
    if (!filteredPendingReqs.length) {
      renderedSigRequests = [];
      updateSigReqBulkBar();
      pendingSigRequestsContainer.innerHTML = `<div class="empty-cell">${
        pendingReqs.length ? 'No signature change requests match your filter.' : 'No pending signature or name change requests.'
      }</div>`;
    } else {
      renderedSigRequests = filteredPendingReqs;
      pendingSigRequestsContainer.innerHTML = filteredPendingReqs
        .map((req, idx) => {
          const cardKey = getSigRequestKey(req);
          const isSelected = sigReqSelectMode && cardKey && selectedSigReqKeys.has(cardKey);
          const titleMeta = `
            <div>
              <strong>${escapeHtml(req.approverName)} &bull; ${escapeHtml(formatAdminDisplayRole(req.role))}</strong>
              <small>${escapeHtml(formatAdminDisplayDepartment(req.department))} &bull; Submitted ${escapeHtml(req.submittedAt)}</small>
            </div>`;
          const headLeftHtml = sigReqSelectMode
            ? `<div class="card-select-wrap"><span class="row-select-check" aria-hidden="true">${isSelected ? CHECKMARK_MINI_SVG : ''}</span>${titleMeta}</div>`
            : titleMeta;
          return `
          <div class="sig-compare-card login-history-hold-row${isSelected ? ' is-selected' : ''}" data-sigreq-index="${idx}" title="${sigReqSelectMode ? 'Tap to select or unselect' : 'Hold to view details, select, or delete'}">
            <div class="sig-compare-head">
              ${headLeftHtml}
              <div class="action-group">
                <button type="button" class="btn-approve" data-sig-decision="approve" data-sig-id="${req.id}" aria-label="Approve Change" title="Approve Change"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg></button>
                <button type="button" class="btn-reject" data-sig-decision="reject" data-sig-id="${req.id}" aria-label="Reject" title="Reject"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
              </div>
            </div>

            <div class="sig-reason-box">
              <strong>Reason:</strong> ${escapeHtml(req.reason)}
            </div>

            <div class="sig-pair">
              <div class="sig-slot">
                <span class="sig-slot-label">Current Signature</span>
                <div class="sig-frame-box">
                  ${
                    req.currentSignature
                      ? `<img src="${req.currentSignature}" alt="Current signature" />`
                      : `<span class="sig-empty-note">No prior signature registered</span>`
                  }
                </div>
              </div>
              <div class="sig-slot">
                <span class="sig-slot-label">New Signature</span>
                <div class="sig-frame-box">
                  <img src="${req.proposedSignature}" alt="New signature" />
                </div>
              </div>
            </div>
          </div>`;
        })
        .join('');
      updateSigReqBulkBar();
    }
  }

  // 2. Unified Signatures Table (Active row on top; Archived separated under a show icon button below Active)
  renderOrgFilterBar(
    'sigHistory',
    groups,
    (g) => (g.active || g.archived[0])?.department || '',
    (g) => [(g.active || g.archived[0])?.role || '', (g.active || g.archived[0])?.roleKey || '']
  );
  if (sigHistoryBody) {
    const q = (sigHistorySearch?.value || '').trim().toLowerCase();
    const loginList = Array.isArray(allLoginHistory) ? allLoginHistory : [];
    const latestLoginByEmail = new Map();
    const latestLoginByName = new Map();
    loginList.forEach((entry) => {
      const ts = entry?.timestamp || entry?.created_at || '';
      if (!ts) return;
      const em = String(entry.email || '').trim().toLowerCase();
      const nm = String(entry.full_name || '').trim().toLowerCase();
      if (em && !latestLoginByEmail.has(em)) latestLoginByEmail.set(em, ts);
      if (nm && !latestLoginByName.has(nm)) latestLoginByName.set(nm, ts);
    });

    const matchesEntry = (h) =>
      !q ||
      (h.approverName || '').toLowerCase().includes(q) ||
      (h.email || '').toLowerCase().includes(q) ||
      formatAdminDisplayRole(h.role).toLowerCase().includes(q) ||
      formatAdminDisplayDepartment(h.department).toLowerCase().includes(q) ||
      (h.status || '').toLowerCase().includes(q) ||
      (h.reason || '').toLowerCase().includes(q);

    const filteredGroups = groups.filter((g) => {
      const primary = g.active || g.archived[0];
      if (!primary) return false;
      if (!itemMatchesDept(primary.department, orgFilterState.sigHistory.dept)) return false;
      if (!itemMatchesRole([primary.role, primary.roleKey], orgFilterState.sigHistory.role)) return false;
      if (!q) return true;
      const activeMatch = g.active ? matchesEntry(g.active) : false;
      const archivedMatch = g.archived.some(matchesEntry);
      return activeMatch || archivedMatch;
    });

    const cleanReasonText = (text) =>
      String(text || '')
        .replace(/\bSpecimen\b/g, 'Signature')
        .replace(/\bspecimen\b/gi, 'signature');

    if (!filteredGroups.length) {
      renderedSigHistoryEntries = [];
      updateSigHistBulkBar();
      sigHistoryBody.innerHTML = `<tr><td colspan="5" class="empty-cell">${
        groups.length ? 'No signatures match your filter.' : 'No registered signatures yet.'
      }</td></tr>`;
    } else {
      renderedSigHistoryEntries = [];
      sigHistoryBody.innerHTML = filteredGroups
        .map((group) => {
          const primary = group.active || group.archived[0];
          const archivedList = group.active ? group.archived : group.archived.slice(1);
          const hasArchived = archivedList.length > 0;
          const searchMatchedArchived = Boolean(q) && archivedList.some(matchesEntry);
          const isExpanded = hasArchived && (expandedArchivedSigUsers.has(group.userKey) || searchMatchedArchived);

          const isActive = primary.status === 'Active';
          const badgeClass = isActive ? 'status-active' : 'status-archived';
          const emKey = String(primary.email || primary.ownerEmail || '').trim().toLowerCase();
          const nmKey = String(primary.approverName || '').trim().toLowerCase();
          const lastActiveTs = isActive ? (latestLoginByEmail.get(emKey) || latestLoginByName.get(nmKey) || '') : '';

          const toggleBtnHtml = hasArchived
            ? `
              <button
                type="button"
                class="sig-archive-toggle-btn ${isExpanded ? 'is-open' : ''}"
                data-toggle-sig-archive="${escapeHtml(group.userKey)}"
                aria-expanded="${isExpanded ? 'true' : 'false'}"
                aria-label="${isExpanded ? 'Hide' : 'Show'} Archived Signatures (${archivedList.length})"
                title="${isExpanded ? 'Hide' : 'Show'} Archived Signatures (${archivedList.length})"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"></polyline><rect x="1" y="3" width="22" height="5"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>
                <span class="sig-archive-count">${archivedList.length}</span>
                <svg class="sig-archive-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
              </button>`
            : '';

          const pIdx = renderedSigHistoryEntries.length;
          renderedSigHistoryEntries.push(primary);
          const pKey = getSigHistRowKey(primary);
          const pSelected = sigHistSelectMode && pKey && selectedSigHistKeys.has(pKey);
          const pTsInner = `<div><small>${escapeHtml(primary.timestamp || '-')}</small>${lastActiveTs && lastActiveTs !== primary.timestamp ? `<br><small style="color: var(--text-muted);">Last active: ${escapeHtml(lastActiveTs)}</small>` : ''}</div>`;
          const pFirstCell = sigHistSelectMode
            ? `<div class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${pSelected ? CHECKMARK_MINI_SVG : ''}</span>${pTsInner}</div>`
            : `<small>${escapeHtml(primary.timestamp || '-')}</small>${lastActiveTs && lastActiveTs !== primary.timestamp ? `<br><small style="color: var(--text-muted);">Last active: ${escapeHtml(lastActiveTs)}</small>` : ''}`;

          const primaryRowHtml = `
            <tr class="login-history-hold-row${pSelected ? ' is-selected' : ''}" data-sighist-row-index="${pIdx}" title="${sigHistSelectMode ? 'Tap to select or unselect' : 'Hold to view details, select, or delete'}">
              <td>${pFirstCell}</td>
              <td class="user-meta">
                <strong>${escapeHtml(primary.approverName)}</strong>
                <small>${escapeHtml(formatAdminDisplayRole(primary.role))}${primary.department ? ` &bull; ${escapeHtml(formatAdminDisplayDepartment(primary.department))}` : ''}</small>
              </td>
              <td>
                <div class="sig-frame-box compact">
                  <img src="${primary.signatureDataUrl}" alt="Signature of ${escapeHtml(primary.approverName)}" />
                </div>
              </td>
              <td>
                <div class="sig-status-stack">
                  <span class="status-badge ${badgeClass}">${escapeHtml(primary.status)}</span>
                  ${toggleBtnHtml}
                </div>
              </td>
              <td><small>${escapeHtml(cleanReasonText(primary.reason))}</small></td>
            </tr>`;

          if (!isExpanded) return primaryRowHtml;

          const archivedRowsHtml = archivedList
            .map((arch) => {
              const aIdx = renderedSigHistoryEntries.length;
              renderedSigHistoryEntries.push(arch);
              const aKey = getSigHistRowKey(arch);
              const aSelected = sigHistSelectMode && aKey && selectedSigHistKeys.has(aKey);
              const aFirstCell = sigHistSelectMode
                ? `<div class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${aSelected ? CHECKMARK_MINI_SVG : ''}</span><small>${escapeHtml(arch.timestamp || '-')}</small></div>`
                : `<small>${escapeHtml(arch.timestamp || '-')}</small>`;
              return `
              <tr class="sig-archived-child-row login-history-hold-row${aSelected ? ' is-selected' : ''}" data-sighist-row-index="${aIdx}" title="${sigHistSelectMode ? 'Tap to select or unselect' : 'Hold to view details, select, or delete'}">
                <td>${aFirstCell}</td>
                <td class="user-meta">
                  <strong>${escapeHtml(arch.approverName)}</strong>
                  <small>${escapeHtml(formatAdminDisplayRole(arch.role))}${arch.department ? ` &bull; ${escapeHtml(formatAdminDisplayDepartment(arch.department))}` : ''}</small>
                </td>
                <td>
                  <div class="sig-frame-box compact">
                    <img src="${arch.signatureDataUrl}" alt="Archived signature of ${escapeHtml(arch.approverName)}" />
                  </div>
                </td>
                <td><span class="status-badge status-archived">Archived</span></td>
                <td><small>${escapeHtml(cleanReasonText(arch.reason))}</small></td>
              </tr>`;
            })
            .join('');

          return primaryRowHtml + archivedRowsHtml;
        })
        .join('');
      updateSigHistBulkBar();
    }
  }
}

sigHistoryBody?.addEventListener('click', (e) => {
  const toggleBtn = e.target.closest('[data-toggle-sig-archive]');
  if (!toggleBtn) return;
  const userKey = toggleBtn.getAttribute('data-toggle-sig-archive') || '';
  if (!userKey) return;
  if (expandedArchivedSigUsers.has(userKey)) {
    expandedArchivedSigUsers.delete(userKey);
  } else {
    expandedArchivedSigUsers.add(userKey);
  }
  renderSignatureRegistry();
});

pendingSigRequestsContainer?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sig-decision]');
  if (!btn || !window.LeyecoSignatureStore) return;

  const decision = btn.dataset.sigDecision;
  const reqId = Number(btn.dataset.sigId);
  const updated = window.LeyecoSignatureStore.reviewChangeRequest(reqId, decision);

  if (updated) {
    const isApproved = decision === 'approve';
    const decisionMsg = isApproved
      ? `Approved signature change for ${updated.approverName}. Old signature archived to history.`
      : `Rejected signature change request from ${updated.approverName}. Current signature remains unchanged.`;
    showRegistryBanner(decisionMsg);

    const reqEmail = String(updated.ownerEmail || updated.email || updated.approverEmail || '').trim().toLowerCase();
    const matchedUser = (Array.isArray(allUsers) ? allUsers : []).find(
      (u) =>
        (updated.ownerUid && u.uid && String(u.uid) === String(updated.ownerUid)) ||
        (reqEmail && String(u.email || '').trim().toLowerCase() === reqEmail) ||
        (updated.approverName && String(u.full_name || '').trim().toLowerCase() === String(updated.approverName).trim().toLowerCase())
    );
    const recipientEmails = Array.from(
      new Set(
        [matchedUser?.email, reqEmail]
          .map((em) => String(em || '').trim().toLowerCase())
          .filter((em) => em && em.includes('@'))
      )
    );
    const targetPortalRaw = window.LeyecoData?.roleRedirect?.(matchedUser?.role || updated.role || updated.roleKey) || '../requestor/dashboard.html';
    const targetPortalPath = '/' + String(targetPortalRaw).replace(/^\.\.\//, 'html/');

    window.LeyecoUserPopover?.sendEmailNotification?.({
      to: recipientEmails,
      targetRoles: recipientEmails.length ? [] : (updated.role ? [updated.role] : []),
      title: isApproved ? 'Signature Change Request Approved' : 'Signature Change Request Rejected',
      message: isApproved
        ? `Hi ${updated.approverName || 'Staff User'}, your signature change request has been approved by the Administrator. Your new signature is now active, and both your old and updated signatures are visible in your Change Signature panel.`
        : `Hi ${updated.approverName || 'Staff User'}, your signature change request was not approved by the Administrator. Your current official signature remains active.`,
      ref: `SIG-REQ-${reqId}`,
      stage: isApproved ? 'Signature Updated' : 'Request Rejected',
      actions: [
        {
          label: 'Open Change Signature in App',
          url: targetPortalPath,
          variant: isApproved ? 'approve' : 'neutral',
        },
      ],
    });

    renderSignatureRegistry();
  }
});

sigHistorySearch?.addEventListener('input', renderSignatureRegistry);
pipelineSearch?.addEventListener('input', renderAdminPipeline);

const ADMIN_VIEW_META = {
  menu: {
    eyebrow: 'Administration • Control Menu',
    title: 'Admin Control Menu',
    sub: 'Select any workspace view below. Only one panel displays at a time.',
  },
  approvals: {
    eyebrow: 'Administrator Access • Registrations',
    title: 'Approvals',
    sub: 'Review newly registered staff accounts and assign initial system roles.',
  },
  'active-users': {
    eyebrow: 'Administrator Access • Directory',
    title: 'Users',
    sub: 'Update staff role assignments and activate or deactivate portal accounts.',
  },
  requisitions: {
    eyebrow: 'Administrator Access • Live Pipeline',
    title: 'Requisition',
    sub: 'Monitor live requisitions across every internal stage.',
  },
  'sig-requests': {
    eyebrow: 'Administrator Access • E-Signature Governance',
    title: 'Signatures Request',
    sub: 'Review pending signature change requests side-by-side.',
  },
  'role-requests': {
    eyebrow: 'Administrator Access • Multi-Role Requests',
    title: 'Role Requests',
    sub: 'Approve or disapprove requests from active staff to add extra roles.',
  },
  'departments-rules': {
    eyebrow: 'Administrator Access • Office Policy',
    title: 'Departments & Rules',
    sub: 'Manage office directories, approval thresholds, and internal control settings.',
  },
  'security-logs': {
    eyebrow: 'Administrator Access • Security Audit',
    title: 'Security & Activity Logs',
    sub: 'Read-only record of logins, role edits, signatures, and policy changes.',
  },
  history: {
    eyebrow: 'Administrator Access • History',
    title: 'History',
    sub: 'Review login activity and active/archived signature records.',
  },
};

const ADMIN_VIEWS = {
  approvals: pendingUsersView,
  'active-users': activeUsersView,
  requisitions: requisitionPipelineSection,
  'sig-requests': sigRequestsView,
  'role-requests': roleRequestsView,
  'departments-rules': document.getElementById('departmentsRulesView'),
  'security-logs': document.getElementById('securityLogsView'),
  history: historyView,
};

let allLoginHistory = [];

function getFallbackLoginHistory() {
  return [];
}

let renderedLoginHistoryItems = [];
let lhSelectMode = false;
const selectedLhKeys = new Set();
let suppressNextLhClick = false;
const lhBulkBar = document.getElementById('lhBulkBar');
const reqBulkBar = document.getElementById('reqBulkBar');

function getLoginHistoryRowKey(item) {
  if (!item) return '';
  const direct = String(item.docId || item.eventId || '').trim();
  if (direct) return direct;
  const numId = Number(item.id);
  if (Number.isFinite(numId) && numId > 0) return `id_${numId}`;
  return `${String(item.email || '').trim().toLowerCase()}|${String(item.timestamp || item.created_at || '').trim()}|${String(item.method || '').trim().toLowerCase()}`;
}

function exitLhSelectMode() {
  lhSelectMode = false;
  selectedLhKeys.clear();
  if (lhBulkBar) {
    lhBulkBar.classList.add('hidden');
    lhBulkBar.innerHTML = '';
  }
  renderLoginHistory();
}

function updateLoginHistoryBulkBar() {
  if (!lhBulkBar) return;
  if (!lhSelectMode) {
    lhBulkBar.classList.add('hidden');
    lhBulkBar.innerHTML = '';
    return;
  }
  const visibleItems = Array.isArray(renderedLoginHistoryItems) ? renderedLoginHistoryItems : [];
  const selectedVisibleCount = visibleItems.filter((it) => selectedLhKeys.has(getLoginHistoryRowKey(it))).length;
  lhBulkBar.classList.remove('hidden');
  lhBulkBar.innerHTML = `
    <div class="bulk-select-info">
      <span class="bulk-select-count">${selectedVisibleCount} selected</span>
      <span class="bulk-select-hint">Tap rows to select or unselect</span>
    </div>
    <div class="bulk-select-actions">
      <button type="button" id="lhBulkSelectAllBtn" class="admin-modal-icon-btn tone-select" aria-label="Select All" title="Select All">
        ${SELECT_ALL_ICON_SVG}
      </button>
      <button type="button" id="lhBulkSelectOthersBtn" class="admin-modal-icon-btn tone-multi" aria-label="Select Others" title="Select Others (Invert)">
        ${SELECT_OTHERS_ICON_SVG}
      </button>
      <button type="button" id="lhBulkDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Selected" title="Delete Selected"${selectedVisibleCount === 0 ? ' disabled' : ''}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" id="lhBulkCancelBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel Selection" title="Cancel Selection">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  lhBulkBar.querySelector('#lhBulkSelectAllBtn')?.addEventListener('click', () => {
    visibleItems.forEach((it) => {
      const k = getLoginHistoryRowKey(it);
      if (k) selectedLhKeys.add(k);
    });
    renderLoginHistory();
  });
  lhBulkBar.querySelector('#lhBulkSelectOthersBtn')?.addEventListener('click', () => {
    visibleItems.forEach((it) => {
      const k = getLoginHistoryRowKey(it);
      if (!k) return;
      if (selectedLhKeys.has(k)) selectedLhKeys.delete(k);
      else selectedLhKeys.add(k);
    });
    renderLoginHistory();
  });
  lhBulkBar.querySelector('#lhBulkDeleteBtn')?.addEventListener('click', () => {
    deleteSelectedLoginHistoryEntries();
  });
  lhBulkBar.querySelector('#lhBulkCancelBtn')?.addEventListener('click', () => {
    exitLhSelectMode();
  });
}

async function deleteSelectedLoginHistoryEntries() {
  const visibleItems = Array.isArray(renderedLoginHistoryItems) ? renderedLoginHistoryItems : [];
  const targets = visibleItems.filter((it) => selectedLhKeys.has(getLoginHistoryRowKey(it)));
  if (!targets.length) return;

  const confirmed = await openInPageActionModal({
    title: 'Delete Selected Login History?',
    subtitle: `Permanently delete ${targets.length} selected login history record(s)? This cannot be undone.`,
    confirmLabel: `Delete (${targets.length})`,
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payloadItems = targets.map((item) => ({
      id: item.id,
      docId: item.docId || '',
      eventId: item.eventId || '',
      email: item.email || '',
      timestamp: item.timestamp || item.created_at || '',
      method: item.method || '',
    }));
    const res = await window.LeyecoData.fetch('admin/delete_login_history_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: payloadItems }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete selected login history records.', true);
      return;
    }
    targets.forEach((item) => removeLoginHistoryItemLocally(item));
    lhSelectMode = false;
    selectedLhKeys.clear();
    renderLoginHistory();
    renderSignatureRegistry();
    showBanner(`Deleted ${targets.length} login history record(s).`);
  } catch (_err) {
    showBanner('Server connection error while deleting selected login history.', true);
  }
}

function findMatchedUserForLoginItem(item) {
  if (!item || !Array.isArray(allUsers)) return null;
  const uid = String(item.uid || item.ownerUid || '').trim();
  const email = String(item.email || '').trim().toLowerCase();
  return (
    allUsers.find(
      (u) =>
        (uid && u.uid && String(u.uid).trim() === uid) ||
        (email && String(u.email || '').trim().toLowerCase() === email)
    ) || null
  );
}

function removeLoginHistoryItemLocally(target) {
  if (!target || !Array.isArray(allLoginHistory)) return;
  const targetDocId = String(target.docId || target.eventId || '').trim();
  const targetId = Number(target.id);
  const targetEmail = String(target.email || '').trim().toLowerCase();
  const targetTs = String(target.timestamp || target.created_at || '').trim();
  const targetMethod = String(target.method || '').trim().toLowerCase();

  allLoginHistory = allLoginHistory.filter((h) => {
    if (!h) return false;
    const hDocId = String(h.docId || h.eventId || '').trim();
    if (targetDocId && hDocId && hDocId === targetDocId) return false;
    if (Number.isFinite(targetId) && targetId > 0 && Number(h.id) === targetId) return false;
    const hEm = String(h.email || '').trim().toLowerCase();
    const hTs = String(h.timestamp || h.created_at || '').trim();
    const hMethod = String(h.method || '').trim().toLowerCase();
    if (
      targetEmail &&
      targetTs &&
      hEm === targetEmail &&
      hTs === targetTs &&
      (!targetMethod || hMethod === targetMethod)
    ) {
      return false;
    }
    return true;
  });
}

async function deleteLoginHistoryEntry(item) {
  if (!item) return;
  const displayName = item.full_name || item.email || 'Staff User';
  const displayTime = item.timestamp || item.created_at || '-';
  const confirmed = await openInPageActionModal({
    title: 'Delete Login History?',
    subtitle: `Permanently delete login record for ${displayName} (${item.email || 'No email'}) on ${displayTime}?`,
    confirmLabel: 'Confirm Delete',
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const res = await window.LeyecoData.fetch('admin/delete_login_history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: item.id,
        docId: item.docId || '',
        eventId: item.eventId || '',
        email: item.email || '',
        timestamp: item.timestamp || item.created_at || '',
        method: item.method || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete login history record.', true);
      return;
    }
    removeLoginHistoryItemLocally(item);
    renderLoginHistory();
    renderSignatureRegistry();
    showBanner(`Deleted login history for ${displayName}.`);
  } catch (_err) {
    showBanner('Server connection error while deleting login history.', true);
  }
}

function openLoginHistoryInfoModal(item) {
  if (!item) return;
  document.getElementById('loginHistoryHoldModalBackdrop')?.remove();
  document.getElementById('loginHistoryInfoModalBackdrop')?.remove();

  const matchedUser = findMatchedUserForLoginItem(item);
  const fullName = item.full_name || matchedUser?.full_name || item.email || 'Staff User';
  const email = item.email || matchedUser?.email || '-';
  const rawRole = item.role || matchedUser?.role || 'Staff';
  const roleText = formatAdminDisplayRole(rawRole);
  const rawSecRole = matchedUser?.secondary_role || '';
  const secRoleText = rawSecRole ? formatAdminDisplayRole(rawSecRole) : 'None';
  const rawDept = item.department || matchedUser?.department || '';
  const deptText = rawDept ? formatAdminDisplayDepartment(rawDept) : 'Not specified';
  const methodText = item.method || 'Credentials';
  const statusText = item.status || 'Success';
  const tsText = item.timestamp || item.created_at || '-';
  const rawAccStatus = String(matchedUser?.status || '').trim();
  const accStatusText = rawAccStatus
    ? rawAccStatus.charAt(0).toUpperCase() + rawAccStatus.slice(1).toLowerCase()
    : 'Not in active directory';
  const stLower = statusText.toLowerCase();
  const badgeCls = stLower === 'verified' || stLower === 'success' ? 'status-active' : 'status-pending';

  const backdrop = document.createElement('div');
  backdrop.id = 'loginHistoryInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Login & User Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Login &amp; User Information</span>
        <h3>${escapeHtml(fullName)}</h3>
        <p>${escapeHtml(email)}</p>
      </div>
      <span class="status-badge ${badgeCls}">${escapeHtml(statusText)}</span>
    </div>
    <div class="lh-detail-grid">
      <div class="lh-detail-item">
        <span class="lh-detail-label">Date &amp; Time</span>
        <strong class="lh-detail-val">${escapeHtml(tsText)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Login Method</span>
        <strong class="lh-detail-val">${escapeHtml(methodText)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Primary Role</span>
        <strong class="lh-detail-val">${escapeHtml(roleText)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Secondary Role</span>
        <strong class="lh-detail-val">${escapeHtml(secRoleText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Department</span>
        <strong class="lh-detail-val">${escapeHtml(deptText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Account Status</span>
        <strong class="lh-detail-val">${escapeHtml(accStatusText)}</strong>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <button type="button" id="lhInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Login History" title="Delete Login History">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" id="lhInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#lhInfoCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#lhInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteLoginHistoryEntry(item);
  });
}

function openLoginHistoryHoldModal(item) {
  if (!item) return;
  document.getElementById('loginHistoryHoldModalBackdrop')?.remove();

  const fullName = item.full_name || item.email || 'Staff User';
  const email = item.email || '';
  const tsText = item.timestamp || item.created_at || '-';

  const backdrop = document.createElement('div');
  backdrop.id = 'loginHistoryHoldModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Login Record Actions');
  card.className = 'admin-decision-card tone-primary lh-hold-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Login History Record</span>
        <h3>${escapeHtml(fullName)}</h3>
        <p>${escapeHtml(email)}${email && tsText ? ' • ' : ''}${escapeHtml(tsText)}</p>
      </div>
      <button type="button" id="lhHoldCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
    <div class="lh-hold-actions-row">
      <button type="button" id="lhHoldViewBtn" class="lh-hold-action-tile tone-primary" aria-label="View all information" title="View all information">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
        </span>
        <span class="lh-hold-tile-label">View Info</span>
      </button>
      <button type="button" id="lhHoldDeleteBtn" class="lh-hold-action-tile tone-danger" aria-label="Delete login history" title="Delete login history">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
        </span>
        <span class="lh-hold-tile-label">Delete</span>
      </button>
      <button type="button" id="lhHoldSelectAllBtn" class="lh-hold-action-tile tone-select" aria-label="Select All" title="Select All">
        <span class="lh-hold-icon-circle">
          ${SELECT_ALL_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select All</span>
      </button>
      <button type="button" id="lhHoldSelectOthersBtn" class="lh-hold-action-tile tone-multi" aria-label="Select Others" title="Select Others">
        <span class="lh-hold-icon-circle">
          ${SELECT_OTHERS_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select Others</span>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#lhHoldCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#lhHoldViewBtn')?.addEventListener('click', () => {
    closeModal();
    openLoginHistoryInfoModal(item);
  });
  card.querySelector('#lhHoldDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deleteLoginHistoryEntry(item);
  });
  card.querySelector('#lhHoldSelectAllBtn')?.addEventListener('click', () => {
    closeModal();
    lhSelectMode = true;
    selectedLhKeys.clear();
    (Array.isArray(renderedLoginHistoryItems) ? renderedLoginHistoryItems : []).forEach((it) => {
      const k = getLoginHistoryRowKey(it);
      if (k) selectedLhKeys.add(k);
    });
    renderLoginHistory();
  });
  card.querySelector('#lhHoldSelectOthersBtn')?.addEventListener('click', () => {
    closeModal();
    lhSelectMode = true;
    const heldKey = getLoginHistoryRowKey(item);
    if (heldKey) selectedLhKeys.add(heldKey);
    renderLoginHistory();
  });
}

function bindLoginHistoryHoldGestures() {
  if (!loginHistoryBody || loginHistoryBody.dataset.holdBound === '1') return;
  loginHistoryBody.dataset.holdBound = '1';

  let holdTimer = null;
  let activeRow = null;
  let startX = 0;
  let startY = 0;
  let triggeredByHold = false;

  const clearHold = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (activeRow) {
      activeRow.classList.remove('is-holding');
      activeRow = null;
    }
  };

  loginHistoryBody.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const row = e.target.closest('tr[data-lh-row-index]');
    if (!row) return;
    clearHold();
    triggeredByHold = false;
    activeRow = row;
    startX = e.clientX || 0;
    startY = e.clientY || 0;
    row.classList.add('is-holding');

    holdTimer = setTimeout(() => {
      holdTimer = null;
      const idx = Number(row.getAttribute('data-lh-row-index'));
      const item = Number.isInteger(idx) ? renderedLoginHistoryItems[idx] : null;
      row.classList.remove('is-holding');
      activeRow = null;
      if (!item) return;
      triggeredByHold = true;
      suppressNextLhClick = true;
      setTimeout(() => {
        suppressNextLhClick = false;
      }, 500);
      try {
        navigator.vibrate?.(18);
      } catch (_v) {
        // ignore vibration unsupported
      }
      openLoginHistoryHoldModal(item);
    }, 420);
  });

  loginHistoryBody.addEventListener('pointermove', (e) => {
    if (!holdTimer) return;
    const dx = Math.abs((e.clientX || 0) - startX);
    const dy = Math.abs((e.clientY || 0) - startY);
    if (dx > 10 || dy > 10) {
      clearHold();
    }
  });

  loginHistoryBody.addEventListener('pointerup', clearHold);
  loginHistoryBody.addEventListener('pointercancel', clearHold);
  loginHistoryBody.addEventListener('pointerleave', clearHold);

  loginHistoryBody.addEventListener('click', (e) => {
    if (suppressNextLhClick) {
      suppressNextLhClick = false;
      return;
    }
    if (!lhSelectMode) return;
    const row = e.target.closest('tr[data-lh-row-index]');
    if (!row) return;
    const idx = Number(row.getAttribute('data-lh-row-index'));
    const item = Number.isInteger(idx) ? renderedLoginHistoryItems[idx] : null;
    const key = getLoginHistoryRowKey(item);
    if (!key) return;
    if (selectedLhKeys.has(key)) selectedLhKeys.delete(key);
    else selectedLhKeys.add(key);
    row.classList.toggle('is-selected', selectedLhKeys.has(key));
    const box = row.querySelector('.row-select-check');
    if (box) box.innerHTML = selectedLhKeys.has(key) ? CHECKMARK_MINI_SVG : '';
    updateLoginHistoryBulkBar();
  });

  loginHistoryBody.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('tr[data-lh-row-index]');
    if (!row) return;
    e.preventDefault();
    if (triggeredByHold) {
      triggeredByHold = false;
      return;
    }
    clearHold();
    const idx = Number(row.getAttribute('data-lh-row-index'));
    const item = Number.isInteger(idx) ? renderedLoginHistoryItems[idx] : null;
    if (item) openLoginHistoryHoldModal(item);
  });
}

bindLoginHistoryHoldGestures();

function renderLoginHistory() {
  syncAdminLoginVisibilityBtn();
  const fullList = Array.isArray(allLoginHistory) ? allLoginHistory : [];
  const list = getVisibleLoginHistoryList();
  const hiddenAdminCount = fullList.length - list.length;
  if (menuLoginHistoryCount) menuLoginHistoryCount.textContent = list.length;
  updateHistoryTopBadgeCount();
  renderOrgFilterBar(
    'loginHistory',
    list,
    (item) => item.department || '',
    (item) => [item.role || '']
  );
  if (!loginHistoryBody) return;

  const q = (loginHistorySearch?.value || '').trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (!itemMatchesDept(item.department, orgFilterState.loginHistory.dept)) return false;
    if (!itemMatchesRole([item.role], orgFilterState.loginHistory.role)) return false;
    return (
      !q ||
      (item.full_name || '').toLowerCase().includes(q) ||
      (item.email || '').toLowerCase().includes(q) ||
      (item.role || '').toLowerCase().includes(q) ||
      (item.department || '').toLowerCase().includes(q) ||
      (item.method || '').toLowerCase().includes(q) ||
      (item.status || '').toLowerCase().includes(q)
    );
  });

  if (!filtered.length) {
    renderedLoginHistoryItems = [];
    updateLoginHistoryBulkBar();
    const emptySub =
      hiddenAdminCount > 0 && hideAdminOwnLogins && !q
        ? `Your own Admin logins (${hiddenAdminCount}) are hidden. Click the eye icon above to view them.`
        : 'Staff sign-ins and signature verification logs will appear here.';
    loginHistoryBody.innerHTML = window.LeyecoRequisitionStore?.buildFriendlyEmptyRowHtml
      ? window.LeyecoRequisitionStore.buildFriendlyEmptyRowHtml({
          colSpan: 5,
          title: 'No login records found',
          subtitle: emptySub,
          icon: 'inbox',
        })
      : `<tr><td colspan="5" class="empty-cell">${escapeHtml(emptySub)}</td></tr>`;
    return;
  }

  renderedLoginHistoryItems = filtered;
  loginHistoryBody.innerHTML = filtered
    .map((item, idx) => {
      const stLower = String(item.status || 'Success').toLowerCase();
      const badgeCls = stLower === 'verified' || stLower === 'success' ? 'status-active' : 'status-pending';
      const rowKey = getLoginHistoryRowKey(item);
      const isSelected = lhSelectMode && rowKey && selectedLhKeys.has(rowKey);
      const tsHtml = escapeHtml(item.timestamp || item.created_at || '-');
      const firstCellHtml = lhSelectMode
        ? `<span class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${isSelected ? CHECKMARK_MINI_SVG : ''}</span><span>${tsHtml}</span></span>`
        : tsHtml;
      return `
        <tr class="login-history-hold-row${isSelected ? ' is-selected' : ''}" data-lh-row-index="${idx}" title="${lhSelectMode ? 'Tap to select or unselect' : 'Hold to view details, select, or delete'}">
          <td>${firstCellHtml}</td>
          <td class="user-meta">
            <strong>${escapeHtml(item.full_name || item.email || 'Staff User')}</strong>
            <small>${escapeHtml(item.email || '')}</small>
          </td>
          <td>${escapeHtml(formatAdminDisplayRole(item.role || 'Staff'))}${item.department ? ` • ${escapeHtml(formatAdminDisplayDepartment(item.department))}` : ''}</td>
          <td>${escapeHtml(item.method || 'Credentials')}</td>
          <td><span class="status-badge ${badgeCls}">${escapeHtml(item.status || 'Success')}</span></td>
        </tr>`;
    })
    .join('');
  updateLoginHistoryBulkBar();
}

async function loadLoginHistory() {
  try {
    const res = await window.LeyecoData.fetch('admin/login_history', {
      method: 'GET',
      cache: 'no-store',
    });
    const ct = res.headers?.get?.('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const data = await res.json();
      if (data?.success && Array.isArray(data.history)) {
        allLoginHistory = data.history;
        renderLoginHistory();
        renderSignatureRegistry();
        return;
      }
    }
  } catch (err) {
    // fallback below
  }
  allLoginHistory = getFallbackLoginHistory();
  renderLoginHistory();
  renderSignatureRegistry();
}

loginHistorySearch?.addEventListener('input', () => {
  renderLoginHistory();
  renderSignatureRegistry();
});

let currentAdminView = 'active-users';
let lastAdminWorkspaceView = 'active-users';

const adminFmFormModal = document.getElementById('adminFmFormModal');
const adminFmModalFormContainer = document.getElementById('adminFmModalFormContainer');
const adminCloseFmModalBtn = document.getElementById('adminCloseFmModalBtn');
const adminPrintFmBtn = document.getElementById('adminPrintFmBtn');
let adminActiveFmReqId = null;

let renderedPipelineRequisitions = [];
let suppressNextPipelineClick = false;
let reqSelectMode = false;
const selectedReqKeys = new Set();

function getPipelineRowKey(reqItem) {
  if (!reqItem) return '';
  return String(reqItem.reqId || reqItem.id || reqItem.rf_control_no || '').trim();
}

function exitReqSelectMode() {
  reqSelectMode = false;
  selectedReqKeys.clear();
  if (reqBulkBar) {
    reqBulkBar.classList.add('hidden');
    reqBulkBar.innerHTML = '';
  }
  renderAdminPipeline();
}

function updatePipelineBulkBar() {
  if (!reqBulkBar) return;
  if (!reqSelectMode) {
    reqBulkBar.classList.add('hidden');
    reqBulkBar.innerHTML = '';
    return;
  }
  const visibleItems = Array.isArray(renderedPipelineRequisitions) ? renderedPipelineRequisitions : [];
  const selectedVisibleCount = visibleItems.filter((it) => selectedReqKeys.has(getPipelineRowKey(it))).length;
  reqBulkBar.classList.remove('hidden');
  reqBulkBar.innerHTML = `
    <div class="bulk-select-info">
      <span class="bulk-select-count">${selectedVisibleCount} selected</span>
      <span class="bulk-select-hint">Tap rows to select or unselect</span>
    </div>
    <div class="bulk-select-actions">
      <button type="button" id="reqBulkSelectAllBtn" class="admin-modal-icon-btn tone-select" aria-label="Select All" title="Select All">
        ${SELECT_ALL_ICON_SVG}
      </button>
      <button type="button" id="reqBulkSelectOthersBtn" class="admin-modal-icon-btn tone-multi" aria-label="Select Others" title="Select Others (Invert)">
        ${SELECT_OTHERS_ICON_SVG}
      </button>
      <button type="button" id="reqBulkDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Selected" title="Delete Selected"${selectedVisibleCount === 0 ? ' disabled' : ''}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" id="reqBulkCancelBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel Selection" title="Cancel Selection">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  reqBulkBar.querySelector('#reqBulkSelectAllBtn')?.addEventListener('click', () => {
    visibleItems.forEach((it) => {
      const k = getPipelineRowKey(it);
      if (k) selectedReqKeys.add(k);
    });
    renderAdminPipeline();
  });
  reqBulkBar.querySelector('#reqBulkSelectOthersBtn')?.addEventListener('click', () => {
    visibleItems.forEach((it) => {
      const k = getPipelineRowKey(it);
      if (!k) return;
      if (selectedReqKeys.has(k)) selectedReqKeys.delete(k);
      else selectedReqKeys.add(k);
    });
    renderAdminPipeline();
  });
  reqBulkBar.querySelector('#reqBulkDeleteBtn')?.addEventListener('click', () => {
    deleteSelectedPipelineRequisitions();
  });
  reqBulkBar.querySelector('#reqBulkCancelBtn')?.addEventListener('click', () => {
    exitReqSelectMode();
  });
}

async function deleteSelectedPipelineRequisitions() {
  const visibleItems = Array.isArray(renderedPipelineRequisitions) ? renderedPipelineRequisitions : [];
  const targets = visibleItems.filter((it) => selectedReqKeys.has(getPipelineRowKey(it)));
  if (!targets.length) return;

  const confirmed = await openInPageActionModal({
    title: 'Delete Selected Requisitions?',
    subtitle: `Permanently delete ${targets.length} selected requisition(s)? Linked canvassing, PO, and notification records for these requisitions will also be removed.`,
    confirmLabel: `Delete (${targets.length})`,
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const payloadItems = targets.map((reqItem) => ({
      id: reqItem.id,
      docId: reqItem.reqId || (reqItem.id ? `req_${reqItem.id}` : ''),
      reqId: reqItem.reqId || '',
      rf_control_no: reqItem.rf_control_no || '',
    }));
    const res = await window.LeyecoData.fetch('admin/delete_requisitions_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: payloadItems }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete selected requisitions.', true);
      return;
    }
    window.LeyecoRequisitionStore?.removeRequisitionsLocallyByAdminBatch?.(targets);
    reqSelectMode = false;
    selectedReqKeys.clear();
    renderAdminPipeline();
    updateSignatureRegistryStats();
    window.LeyecoUserPopover?.refreshNotifications?.();
    showBanner(`Deleted ${targets.length} requisition(s).`);
  } catch (_err) {
    showBanner('Server connection error while deleting selected requisitions.', true);
  }
}

async function deletePipelineRequisition(reqItem) {
  if (!reqItem) return;
  const rfNo = reqItem.rf_control_no || `RF-${reqItem.id || ''}`;
  const reqName = reqItem.requestor || 'Requestor';
  const confirmed = await openInPageActionModal({
    title: 'Delete Requisition?',
    subtitle: `Permanently delete ${rfNo} by ${reqName} (${formatAdminDisplayDepartment(reqItem.department || '')})? Linked canvassing, PO, and notification records for this requisition will also be removed.`,
    confirmLabel: 'Confirm Delete',
    confirmStyle: 'padding:9px 16px;border:none;border-radius:10px;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;',
  });
  if (!confirmed) return;

  try {
    const res = await window.LeyecoData.fetch('admin/delete_requisition', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: reqItem.id,
        docId: reqItem.reqId || (reqItem.id ? `req_${reqItem.id}` : ''),
        reqId: reqItem.reqId || '',
        rf_control_no: reqItem.rf_control_no || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      showBanner(data?.error || 'Unable to delete requisition.', true);
      return;
    }
    window.LeyecoRequisitionStore?.removeRequisitionLocallyByAdmin?.(reqItem);
    renderAdminPipeline();
    updateSignatureRegistryStats();
    window.LeyecoUserPopover?.refreshNotifications?.();
    showBanner(`Deleted requisition ${rfNo}.`);
  } catch (_err) {
    showBanner('Server connection error while deleting requisition.', true);
  }
}

function openPipelineInfoModal(reqItem) {
  if (!reqItem) return;
  document.getElementById('pipelineHoldModalBackdrop')?.remove();
  document.getElementById('pipelineInfoModalBackdrop')?.remove();

  const Store = window.LeyecoRequisitionStore;
  const rfNo = reqItem.rf_control_no || `RF-${reqItem.id || ''}`;
  const reqName = reqItem.requestor || 'Requestor';
  const reqDate = reqItem.date || '-';
  const deptText = formatAdminDisplayDepartment(reqItem.department || '') || 'Not specified';
  const stageText = formatAdminDisplayRole(reqItem.current_stage || '') || '-';
  const statusText = reqItem.status || 'Pending Approval';
  const purposeText = reqItem.purpose || 'No purpose specified.';
  const items = Array.isArray(reqItem.items) ? reqItem.items : [];
  const totalAmount = Store?.computeRequisitionTotal
    ? Number(Store.computeRequisitionTotal(reqItem) || 0)
    : 0;
  const totalFormatted = totalAmount > 0
    ? `₱${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '';
  const historyList = Array.isArray(reqItem.approval_history) ? reqItem.approval_history : [];
  const latestAction = historyList.length ? historyList[historyList.length - 1] : null;
  const latestTrailText = latestAction
    ? `${latestAction.action || 'Updated'} by ${latestAction.approverName || latestAction.role || 'Staff'}${latestAction.timestamp ? ` (${latestAction.timestamp})` : ''}${latestAction.remarks ? ` — ${latestAction.remarks}` : ''}`
    : 'Submitted via Requisition Form';

  const badgeCls =
    statusText === 'Approved' || statusText === 'Completed'
      ? 'status-active'
      : Store?.isReturnedOrDisapprovedReq?.(reqItem) ||
          statusText === 'Returned' ||
          statusText === 'Disapproved' ||
          statusText === 'Cancelled'
        ? 'status-deactivated'
        : 'status-pending';

  const itemsHtml = items.length
    ? `<div class="req-info-items-list">${items
        .map((it) => {
          const qty = it?.qty !== undefined && it?.qty !== null ? it.qty : 1;
          const unit = it?.unit ? ` ${it.unit}` : '';
          const desc = it?.description || it?.desc || 'Item';
          const unitCost = Number(it?.est_unit_cost ?? it?.cost ?? 0);
          const lineTotal = unitCost > 0 ? unitCost * (Number(qty) || 1) : 0;
          const costText = lineTotal > 0
            ? `₱${lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            : '';
          return `<div class="req-info-item-row"><span class="req-info-item-main"><strong>${escapeHtml(`${qty}${unit}`)}</strong> — ${escapeHtml(desc)}</span>${costText ? `<span class="req-info-item-cost">${escapeHtml(costText)}</span>` : ''}</div>`;
        })
        .join('')}</div>`
    : '<strong class="lh-detail-val">No items listed</strong>';

  const backdrop = document.createElement('div');
  backdrop.id = 'pipelineInfoModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Requisition Information');
  card.className = 'admin-decision-card tone-primary lh-info-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Requisition Information</span>
        <h3>${escapeHtml(rfNo)}</h3>
        <p>${escapeHtml(reqName)}${reqDate ? ` • ${escapeHtml(reqDate)}` : ''}</p>
      </div>
      <span class="status-badge ${badgeCls}">${escapeHtml(statusText)}</span>
    </div>
    <div class="lh-detail-grid">
      <div class="lh-detail-item">
        <span class="lh-detail-label">Requestor</span>
        <strong class="lh-detail-val">${escapeHtml(reqName)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Date Submitted</span>
        <strong class="lh-detail-val">${escapeHtml(reqDate)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Department</span>
        <strong class="lh-detail-val">${escapeHtml(deptText)}</strong>
      </div>
      <div class="lh-detail-item">
        <span class="lh-detail-label">Current Stage</span>
        <strong class="lh-detail-val">${escapeHtml(stageText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Purpose</span>
        <strong class="lh-detail-val">${escapeHtml(purposeText)}</strong>
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Requested Items (${items.length})${totalFormatted ? ` • Est. Total ${escapeHtml(totalFormatted)}` : ''}</span>
        ${itemsHtml}
      </div>
      <div class="lh-detail-item lh-detail-span-2">
        <span class="lh-detail-label">Latest Activity</span>
        <strong class="lh-detail-val">${escapeHtml(latestTrailText)}</strong>
      </div>
    </div>
    <div class="admin-decision-actions lh-info-actions">
      <button type="button" id="reqInfoFmBtn" class="admin-modal-icon-btn tone-primary" aria-label="View Requisition Form" title="View Requisition Form">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
      </button>
      <button type="button" id="reqInfoDeleteBtn" class="admin-modal-icon-btn tone-danger" aria-label="Delete Requisition" title="Delete Requisition">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
      </button>
      <button type="button" id="reqInfoCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#reqInfoCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#reqInfoFmBtn')?.addEventListener('click', () => {
    closeModal();
    openAdminFmModal(reqItem.id);
  });
  card.querySelector('#reqInfoDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deletePipelineRequisition(reqItem);
  });
}

function openPipelineHoldModal(reqItem) {
  if (!reqItem) return;
  document.getElementById('pipelineHoldModalBackdrop')?.remove();

  const rfNo = reqItem.rf_control_no || `RF-${reqItem.id || ''}`;
  const reqName = reqItem.requestor || 'Requestor';
  const reqDate = reqItem.date || '';

  const backdrop = document.createElement('div');
  backdrop.id = 'pipelineHoldModalBackdrop';
  backdrop.className = 'admin-decision-backdrop';

  const card = document.createElement('div');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Requisition Record Actions');
  card.className = 'admin-decision-card tone-primary lh-hold-modal-card';

  card.innerHTML = `
    <div class="lh-modal-head">
      <div class="lh-modal-title-wrap">
        <span class="lh-modal-eyebrow">Requisition Record</span>
        <h3>${escapeHtml(rfNo)}</h3>
        <p>${escapeHtml(reqName)}${reqDate ? ` • ${escapeHtml(reqDate)}` : ''}</p>
      </div>
      <button type="button" id="reqHoldCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
    <div class="lh-hold-actions-row">
      <button type="button" id="reqHoldViewBtn" class="lh-hold-action-tile tone-primary" aria-label="View all information" title="View all information">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
        </span>
        <span class="lh-hold-tile-label">View Info</span>
      </button>
      <button type="button" id="reqHoldDeleteBtn" class="lh-hold-action-tile tone-danger" aria-label="Delete requisition" title="Delete requisition">
        <span class="lh-hold-icon-circle">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
        </span>
        <span class="lh-hold-tile-label">Delete</span>
      </button>
      <button type="button" id="reqHoldSelectAllBtn" class="lh-hold-action-tile tone-select" aria-label="Select All" title="Select All">
        <span class="lh-hold-icon-circle">
          ${SELECT_ALL_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select All</span>
      </button>
      <button type="button" id="reqHoldSelectOthersBtn" class="lh-hold-action-tile tone-multi" aria-label="Select Others" title="Select Others">
        <span class="lh-hold-icon-circle">
          ${SELECT_OTHERS_ICON_SVG}
        </span>
        <span class="lh-hold-tile-label">Select Others</span>
      </button>
    </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  card.querySelector('#reqHoldCloseBtn')?.addEventListener('click', closeModal);
  card.querySelector('#reqHoldViewBtn')?.addEventListener('click', () => {
    closeModal();
    openPipelineInfoModal(reqItem);
  });
  card.querySelector('#reqHoldDeleteBtn')?.addEventListener('click', () => {
    closeModal();
    deletePipelineRequisition(reqItem);
  });
  card.querySelector('#reqHoldSelectAllBtn')?.addEventListener('click', () => {
    closeModal();
    reqSelectMode = true;
    selectedReqKeys.clear();
    (Array.isArray(renderedPipelineRequisitions) ? renderedPipelineRequisitions : []).forEach((it) => {
      const k = getPipelineRowKey(it);
      if (k) selectedReqKeys.add(k);
    });
    renderAdminPipeline();
  });
  card.querySelector('#reqHoldSelectOthersBtn')?.addEventListener('click', () => {
    closeModal();
    reqSelectMode = true;
    const heldKey = getPipelineRowKey(reqItem);
    if (heldKey) selectedReqKeys.add(heldKey);
    renderAdminPipeline();
  });
}

function bindPipelineHoldGestures() {
  if (!adminPipelineBody || adminPipelineBody.dataset.holdBound === '1') return;
  adminPipelineBody.dataset.holdBound = '1';

  let holdTimer = null;
  let activeRow = null;
  let startX = 0;
  let startY = 0;
  let triggeredByHold = false;

  const clearHold = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (activeRow) {
      activeRow.classList.remove('is-holding');
      activeRow = null;
    }
  };

  adminPipelineBody.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, a, input, select, [data-admin-open-fm-id]')) return;
    const row = e.target.closest('tr[data-req-row-index]');
    if (!row) return;
    clearHold();
    triggeredByHold = false;
    activeRow = row;
    startX = e.clientX || 0;
    startY = e.clientY || 0;
    row.classList.add('is-holding');

    holdTimer = setTimeout(() => {
      holdTimer = null;
      const idx = Number(row.getAttribute('data-req-row-index'));
      const item = Number.isInteger(idx) ? renderedPipelineRequisitions[idx] : null;
      row.classList.remove('is-holding');
      activeRow = null;
      if (!item) return;
      triggeredByHold = true;
      suppressNextPipelineClick = true;
      setTimeout(() => {
        suppressNextPipelineClick = false;
      }, 500);
      try {
        navigator.vibrate?.(18);
      } catch (_v) {
        // ignore vibration unsupported
      }
      openPipelineHoldModal(item);
    }, 420);
  });

  adminPipelineBody.addEventListener('pointermove', (e) => {
    if (!holdTimer) return;
    const dx = Math.abs((e.clientX || 0) - startX);
    const dy = Math.abs((e.clientY || 0) - startY);
    if (dx > 10 || dy > 10) {
      clearHold();
    }
  });

  adminPipelineBody.addEventListener('pointerup', clearHold);
  adminPipelineBody.addEventListener('pointercancel', clearHold);
  adminPipelineBody.addEventListener('pointerleave', clearHold);

  adminPipelineBody.addEventListener('contextmenu', (e) => {
    if (e.target.closest('button, a, input, select, [data-admin-open-fm-id]')) return;
    const row = e.target.closest('tr[data-req-row-index]');
    if (!row) return;
    e.preventDefault();
    if (triggeredByHold) {
      triggeredByHold = false;
      return;
    }
    clearHold();
    const idx = Number(row.getAttribute('data-req-row-index'));
    const item = Number.isInteger(idx) ? renderedPipelineRequisitions[idx] : null;
    if (item) openPipelineHoldModal(item);
  });
}

bindPipelineHoldGestures();

function getRequisitionRoleSignals(r) {
  const signals = [r.current_stage || ''];
  if (r.requestor_role) signals.push(r.requestor_role);
  const reqName = String(r.requestor || '').trim().toLowerCase();
  if (reqName && Array.isArray(allUsers)) {
    const matched = allUsers.find((u) => String(u.full_name || '').trim().toLowerCase() === reqName);
    if (matched?.role) signals.push(matched.role);
  }
  return signals;
}

function renderAdminPipeline() {
  const Store = window.LeyecoRequisitionStore;
  if (!Store) return;
  const reqs = Store.getRequisitions();
  if (menuPipelineCount) menuPipelineCount.textContent = reqs.length;

  renderOrgFilterBar(
    'pipeline',
    reqs,
    (r) => r.department || '',
    (r) => getRequisitionRoleSignals(r)
  );

  if (!adminPipelineBody) return;
  const q = (pipelineSearch?.value || '').trim().toLowerCase();
  const filteredReqs = reqs.filter((r) => {
    if (!itemMatchesDept(r.department, orgFilterState.pipeline.dept)) return false;
    if (!itemMatchesRole(getRequisitionRoleSignals(r), orgFilterState.pipeline.role)) return false;
    return (
      !q ||
      (r.rf_control_no || '').toLowerCase().includes(q) ||
      (r.requestor || '').toLowerCase().includes(q) ||
      (r.department || '').toLowerCase().includes(q) ||
      (r.purpose || '').toLowerCase().includes(q) ||
      (r.current_stage || '').toLowerCase().includes(q) ||
      (r.status || '').toLowerCase().includes(q)
    );
  });

  if (Store.isLoadingInitialData?.() && !q && Store.buildSkeletonRowsHtml) {
    renderedPipelineRequisitions = [];
    updatePipelineBulkBar();
    adminPipelineBody.innerHTML = Store.buildSkeletonRowsHtml(5, 4);
    return;
  }

  if (!filteredReqs.length) {
    renderedPipelineRequisitions = [];
    updatePipelineBulkBar();
    adminPipelineBody.innerHTML = Store.buildFriendlyEmptyRowHtml
      ? Store.buildFriendlyEmptyRowHtml({
          colSpan: 5,
          title: q ? 'No matching requisitions' : 'Requisition pipeline is clear',
          subtitle: q
            ? 'No requisitions in the pipeline match your search or department/role filter.'
            : 'Submitted requisitions across all departments will appear here live.',
          icon: q ? 'search' : 'check',
        })
      : `<tr><td colspan="5" class="empty-cell">No requisitions in the pipeline match your filter.</td></tr>`;
    return;
  }

  renderedPipelineRequisitions = filteredReqs;
  adminPipelineBody.innerHTML = filteredReqs
    .map((r, idx) => {
      const badgeClass =
        r.status === 'Approved' || r.status === 'Completed'
          ? 'status-active'
          : Store?.isReturnedOrDisapprovedReq?.(r) ||
              r.status === 'Returned' ||
              r.status === 'Disapproved' ||
              r.status === 'Cancelled'
            ? 'status-deactivated'
            : 'status-pending';
      const rowKey = getPipelineRowKey(r);
      const isSelected = reqSelectMode && rowKey && selectedReqKeys.has(rowKey);
      const aging = Store.computePendingAging ? Store.computePendingAging(r) : { rowClass: '' };
      const agingMetaHtml = Store.buildAgingMetaHtml ? Store.buildAgingMetaHtml(r) : '';
      const ctrlHtml = `<div><strong>${escapeHtml(r.rf_control_no)}</strong><br><small style="color:var(--text-muted);">${escapeHtml(r.date)}</small></div>`;
      const firstCellHtml = reqSelectMode
        ? `<div class="row-select-wrap"><span class="row-select-check" aria-hidden="true">${isSelected ? CHECKMARK_MINI_SVG : ''}</span>${ctrlHtml}</div>`
        : `<strong>${escapeHtml(r.rf_control_no)}</strong><br><small style="color:var(--text-muted);">${escapeHtml(r.date)}</small>`;
      return `
        <tr class="login-history-hold-row${isSelected ? ' is-selected' : ''}${aging.rowClass ? ` ${aging.rowClass}` : ''}" data-req-row-index="${idx}" title="${reqSelectMode ? 'Tap to select or unselect' : 'Hold to view details, select, or delete'}">
          <td>${firstCellHtml}</td>
          <td class="user-meta"><strong>${escapeHtml(r.requestor)}</strong><small>${escapeHtml(formatAdminDisplayDepartment(r.department))}</small></td>
          <td>${escapeHtml(r.purpose)}</td>
          <td>
            <div>${escapeHtml(formatAdminDisplayRole(r.current_stage))}</div>
            ${agingMetaHtml}
          </td>
          <td>
            <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:nowrap;">
              <span class="status-badge ${badgeClass}">${escapeHtml(r.status)}</span>
              <button type="button" class="ghost-3d-btn btn-view-icon" data-admin-open-fm-id="${escapeHtml(r.id)}" title="View Requisition Form" aria-label="View Requisition Form"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg></button>
            </div>
          </td>
        </tr>`;
    })
    .join('');
  updatePipelineBulkBar();

  if (adminActiveFmReqId && adminFmFormModal && !adminFmFormModal.classList.contains('hidden')) {
    openAdminFmModal(adminActiveFmReqId);
  }
}

function openAdminFmModal(reqId) {
  const Store = window.LeyecoRequisitionStore;
  const renderForm = window.renderFmPur05Form || window.FmPur05Component?.render;
  if (!Store || !renderForm || !adminFmFormModal || !adminFmModalFormContainer) return;
  let req = Store.getRequisitionById(reqId);
  if (!req && typeof Store.getRequisitions === 'function') {
    req = Store.getRequisitions().find((r) => String(r?.id) === String(reqId)) || null;
  }
  if (!req) return;
  adminActiveFmReqId = req.id;
  renderForm(adminFmModalFormContainer, req);
  adminFmFormModal.classList.remove('hidden');
}

adminPipelineBody?.addEventListener('click', (e) => {
  if (suppressNextPipelineClick) {
    suppressNextPipelineClick = false;
    return;
  }
  const btn = e.target.closest('[data-admin-open-fm-id]');
  if (btn) {
    const rawId = btn.dataset.adminOpenFmId;
    const numId = Number(rawId);
    openAdminFmModal(Number.isFinite(numId) && String(numId) === String(rawId) ? numId : rawId);
    return;
  }
  if (!reqSelectMode) return;
  const row = e.target.closest('tr[data-req-row-index]');
  if (!row) return;
  const idx = Number(row.getAttribute('data-req-row-index'));
  const item = Number.isInteger(idx) ? renderedPipelineRequisitions[idx] : null;
  const key = getPipelineRowKey(item);
  if (!key) return;
  if (selectedReqKeys.has(key)) selectedReqKeys.delete(key);
  else selectedReqKeys.add(key);
  row.classList.toggle('is-selected', selectedReqKeys.has(key));
  const box = row.querySelector('.row-select-check');
  if (box) box.innerHTML = selectedReqKeys.has(key) ? CHECKMARK_MINI_SVG : '';
  updatePipelineBulkBar();
});

adminCloseFmModalBtn?.addEventListener('click', () => {
  document.body.classList.remove('printing-fm-modal');
  adminFmFormModal?.classList.add('hidden');
  adminActiveFmReqId = null;
});

adminFmFormModal?.addEventListener('click', (e) => {
  if (e.target === adminFmFormModal) {
    document.body.classList.remove('printing-fm-modal');
    adminFmFormModal.classList.add('hidden');
    adminActiveFmReqId = null;
  }
});

adminPrintFmBtn?.addEventListener('click', () => {
  const StoreHelper = window.LeyecoRequisitionStore;
  const req = adminActiveFmReqId && StoreHelper?.getRequisitionById ? StoreHelper.getRequisitionById(adminActiveFmReqId) : null;
  const ctrl = req?.rf_control_no || 'RF';
  if (typeof StoreHelper?.triggerSmartPrint === 'function') {
    StoreHelper.triggerSmartPrint({
      modalMode: true,
      targetSelector: '#adminFmModalFormContainer .fm-pur-05-sheet',
      fileName: `Requisition-${ctrl}`,
    });
    return;
  }
  document.body.classList.add('printing-fm-modal');
  window.addEventListener(
    'afterprint',
    () => {
      document.body.classList.remove('printing-fm-modal');
    },
    { once: true }
  );
  window.print();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && adminFmFormModal && !adminFmFormModal.classList.contains('hidden')) {
    document.body.classList.remove('printing-fm-modal');
    adminFmFormModal.classList.add('hidden');
    adminActiveFmReqId = null;
  }
});

function switchAdminView(viewKey) {
  let targetHistoryTab = null;
  let normalizedKey = viewKey;
  if (viewKey === 'login-history') {
    normalizedKey = 'history';
    targetHistoryTab = 'login';
  } else if (viewKey === 'sig-history' || viewKey === 'sig-specimens') {
    normalizedKey = 'history';
    targetHistoryTab = 'signature';
  } else if (viewKey === 'history') {
    targetHistoryTab = 'login';
  } else if (viewKey === 'approvals') {
    normalizedKey = 'active-users';
  }

  const resolvedView = ADMIN_VIEWS[normalizedKey] ? normalizedKey : lastAdminWorkspaceView || 'active-users';
  lastAdminWorkspaceView = resolvedView;
  currentAdminView = resolvedView;

  const meta = ADMIN_VIEW_META[resolvedView] || ADMIN_VIEW_META['active-users'];
  if (adminHeaderEyebrow) adminHeaderEyebrow.textContent = meta.eyebrow;
  if (adminHeaderTitle) adminHeaderTitle.textContent = meta.title;
  if (adminHeaderSub) adminHeaderSub.textContent = meta.sub;

  document.querySelectorAll('.menu-option-card[data-view]').forEach((card) => {
    card.classList.toggle('active', card.dataset.view === resolvedView);
  });

  Object.entries(ADMIN_VIEWS).forEach(([key, section]) => {
    section?.classList.toggle('hidden', key !== resolvedView);
  });

  if (resolvedView !== 'approvals' && pendingSelectMode) {
    pendingSelectMode = false;
    selectedPendingKeys.clear();
  }
  if (resolvedView !== 'active-users' && managedSelectMode) {
    managedSelectMode = false;
    selectedManagedKeys.clear();
  }
  if (resolvedView !== 'sig-requests' && sigReqSelectMode) {
    sigReqSelectMode = false;
    selectedSigReqKeys.clear();
  }
  if (resolvedView !== 'requisitions' && reqSelectMode) {
    reqSelectMode = false;
    selectedReqKeys.clear();
  }
  if (resolvedView !== 'history') {
    if (lhSelectMode) {
      lhSelectMode = false;
      selectedLhKeys.clear();
    }
    if (sigHistSelectMode) {
      sigHistSelectMode = false;
      selectedSigHistKeys.clear();
    }
  }

  if (resolvedView === 'requisitions') {
    renderAdminPipeline();
  } else if (resolvedView === 'history') {
    switchHistorySubTab(targetHistoryTab || currentHistorySubTab || 'login');
    renderSignatureRegistry();
    loadLoginHistory();
  } else if (resolvedView === 'sig-requests') {
    renderSignatureRegistry();
  } else if (resolvedView === 'role-requests') {
    loadRoleRequests();
  } else if (resolvedView === 'departments-rules') {
    window.LeyecoAdminGovernance?.loadDepartmentsAndRules?.();
  } else if (resolvedView === 'security-logs') {
    window.LeyecoAdminGovernance?.loadSecurityLogs?.();
  } else {
    renderTables();
  }
}

refreshAdminViewBtn?.addEventListener('click', async () => {
  await loadUsers();
  await loadLoginHistory();
  await loadRoleRequests();
  renderSignatureRegistry();
  renderAdminPipeline();
  showBanner('Admin workspace data refreshed.');
});

let allRoleRequests = [];

function renderRoleRequests() {
  if (!roleRequestsBody) return;
  const pendingRoleRequests = allRoleRequests.filter(
    (r) => String(r.status || '').toLowerCase() === 'pending'
  );
  const pendingCount = pendingRoleRequests.length;
  if (menuRoleReqPendingCount) {
    menuRoleReqPendingCount.textContent = String(pendingCount);
  }

  renderOrgFilterBar(
    'roleRequests',
    pendingRoleRequests,
    (r) => r.department,
    (r) => [r.requestedRole, ...(Array.isArray(r.currentRoles) ? r.currentRoles : [])]
  );

  const q = String(roleReqSearch?.value || '').trim().toLowerCase();
  const filtered = pendingRoleRequests.filter((r) => {
    if (!itemMatchesDept(r.department, orgFilterState.roleRequests?.dept)) return false;
    const allRolesForFilter = [r.requestedRole, ...(Array.isArray(r.currentRoles) ? r.currentRoles : [])];
    if (!itemMatchesRole(allRolesForFilter, orgFilterState.roleRequests?.role)) return false;
    if (!q) return true;
    const rolesJoined = (Array.isArray(r.currentRoles) ? r.currentRoles : []).join(' ').toLowerCase();
    return (
      String(r.userName || '').toLowerCase().includes(q) ||
      String(r.userEmail || '').toLowerCase().includes(q) ||
      String(r.department || '').toLowerCase().includes(q) ||
      String(r.requestedRole || '').toLowerCase().includes(q) ||
      String(r.status || '').toLowerCase().includes(q) ||
      rolesJoined.includes(q)
    );
  });

  const roleRequestsHead =
    document.getElementById('roleRequestsHead') ||
    roleRequestsBody.closest('table')?.querySelector('thead');

  const StoreHelper = window.LeyecoRequisitionStore;
  if (!filtered.length) {
    if (roleRequestsHead) roleRequestsHead.classList.add('hidden');
    const isFiltered = Boolean(q || orgFilterState.roleRequests?.dept || orgFilterState.roleRequests?.role);
    roleRequestsBody.innerHTML = StoreHelper?.buildFriendlyEmptyRowHtml
      ? StoreHelper.buildFriendlyEmptyRowHtml({
          colSpan: 8,
          title: isFiltered ? 'No matching pending role requests' : 'No pending role requests',
          subtitle: isFiltered
            ? 'Try clearing your search query or department/role filters.'
            : '',
          icon: isFiltered ? 'search' : 'check',
        })
      : '<tr><td colspan="8" class="empty-cell">No pending role requests.</td></tr>';
    return;
  }

  if (roleRequestsHead) roleRequestsHead.classList.remove('hidden');

  roleRequestsBody.innerHTML = filtered
    .map((req) => {
      const st = String(req.status || 'pending').toLowerCase();
      const isPending = st === 'pending';
      const statusBadgeCls =
        st === 'approved' ? 'status-active' : st === 'rejected' ? 'status-rejected' : 'status-pending-warn';
      const statusLabel = st === 'approved' ? 'Approved' : st === 'rejected' ? 'Disapproved' : 'Pending';
      const currentRolesHtml = (Array.isArray(req.currentRoles) && req.currentRoles.length ? req.currentRoles : ['—'])
        .map((r) => `<span class="role-chip-mini">${escapeHtml(formatAdminDisplayRole(r))}</span>`)
        .join('');
      const reasonHtml = req.reason
        ? escapeHtml(req.reason)
        : '<span style="opacity:0.6;">No reason provided</span>';
      const noteHtml = req.adminNote
        ? `<span class="role-req-note-sub">Admin note: ${escapeHtml(req.adminNote)}</span>`
        : '';
      const actionsHtml = isPending
        ? `<div class="action-group">
            <button type="button" class="btn-approve" data-approve-role-req="${escapeHtml(req.requestId)}" aria-label="Approve Role Request" title="Approve Role Request"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg></button>
            <button type="button" class="btn-reject" data-reject-role-req="${escapeHtml(req.requestId)}" aria-label="Disapprove Role Request" title="Disapprove Role Request"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
          </div>`
        : `<small style="opacity:0.7;">${escapeHtml(req.reviewedAt || 'Reviewed')}</small>`;

      return `
        <tr>
          <td class="user-meta"><strong>${escapeHtml(req.userName || req.userEmail || 'Staff User')}</strong><small>${escapeHtml(req.userEmail || '')}</small></td>
          <td>${escapeHtml(formatAdminDisplayDepartment(req.department || 'N/A'))}</td>
          <td><div class="role-req-roles-cell">${currentRolesHtml}</div></td>
          <td><span class="role-req-badge-target">+ ${escapeHtml(formatAdminDisplayRole(req.requestedRole || ''))}</span></td>
          <td class="role-req-reason-cell">${reasonHtml}${noteHtml}</td>
          <td>${escapeHtml(req.submittedAt || '-')}</td>
          <td><span class="status-badge ${statusBadgeCls}">${escapeHtml(statusLabel)}</span></td>
          <td>${actionsHtml}</td>
        </tr>`;
    })
    .join('');
}

let hasLoadedRoleRequestsOnce = false;
let knownPendingRoleRequestIds = new Set();

function applyRoleRequestsList(list, { announceNew = false } = {}) {
  const normalized = (Array.isArray(list) ? list : [])
    .slice()
    .sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
  const nextPendingIds = new Set(
    normalized
      .filter((r) => String(r?.status || '').toLowerCase() === 'pending')
      .map((r) => String(r?.requestId || r?.id || ''))
      .filter(Boolean)
  );
  if (announceNew && hasLoadedRoleRequestsOnce) {
    const newlyArrived = normalized.filter((r) => {
      const key = String(r?.requestId || r?.id || '');
      return key && String(r?.status || '').toLowerCase() === 'pending' && !knownPendingRoleRequestIds.has(key);
    });
    if (newlyArrived.length) {
      const first = newlyArrived[0];
      const who = first.userName || first.userEmail || 'A staff member';
      showBanner(`New role request from ${who} (+ ${formatAdminDisplayRole(first.requestedRole || '')}) — ready for review.`);
    }
  }
  knownPendingRoleRequestIds = nextPendingIds;
  hasLoadedRoleRequestsOnce = true;
  allRoleRequests = normalized;
  renderRoleRequests();
}

async function loadRoleRequests() {
  const sdk = window.LeyecoFirebaseSDK;
  if (!sdk || typeof sdk.fetchRoleRequests !== 'function') {
    if (roleRequestsBody && !allRoleRequests.length) {
      roleRequestsBody.innerHTML = '<tr><td colspan="8" class="empty-cell">Connecting to Firebase...</td></tr>';
    }
    return;
  }
  const cachedLive = typeof sdk.getLatestLiveRoleRequests === 'function' ? sdk.getLatestLiveRoleRequests() : null;
  if (Array.isArray(cachedLive)) {
    applyRoleRequestsList(cachedLive, { announceNew: false });
  }
  try {
    if (typeof sdk.waitForReady === 'function') {
      await sdk.waitForReady();
    }
    const list = await sdk.fetchRoleRequests({ isAdminView: true });
    applyRoleRequestsList(list, { announceNew: false });
  } catch (_err) {
    renderRoleRequests();
  }
}

async function handleReviewRoleRequest(requestId, nextStatus) {
  const req = allRoleRequests.find((r) => String(r.requestId) === String(requestId));
  if (!req) return;
  const sdk = window.LeyecoFirebaseSDK;
  if (!sdk || typeof sdk.reviewRoleRequest !== 'function') {
    showBanner('Firebase connection is required to review role requests.', true);
    return;
  }

  let adminNote = '';
  if (nextStatus === 'rejected') {
    const entered = await openInPageActionModal({
      title: 'Disapprove Role Request?',
      subtitle: `Disapprove "${req.requestedRole}" request from ${req.userName || req.userEmail}?`,
      confirmLabel: 'Confirm Disapprove',
      confirmStyle: 'padding:0.52rem 1rem;border:none;border-radius:999px;background:#dc2626;color:#fff;font-weight:700;font-size:0.82rem;cursor:pointer;',
      showReasonInput: true,
    });
    if (entered === null) return;
    adminNote = String(entered || '').trim();
  }

  const res = await sdk.reviewRoleRequest(requestId, nextStatus, adminNote);
  if (!res || !res.ok) {
    showBanner(res?.error || 'Unable to update role request.', true);
    return;
  }

  if (typeof sdk.createNotification === 'function') {
    const isApproved = nextStatus === 'approved';
    sdk.createNotification({
      targetRole: 'User',
      targetUid: req.ownerUid || '',
      targetEmail: req.userEmail || '',
      title: isApproved ? 'Additional Role Approved' : 'Additional Role Disapproved',
      message: isApproved
        ? `Administrator approved your request to add the role "${req.requestedRole}". Refresh or reopen your profile to switch into it.`
        : `Administrator disapproved your request to add the role "${req.requestedRole}".${adminNote ? ` Reason: ${adminNote}` : ''}`,
      type: isApproved ? 'info' : 'warning',
      ref: req.userEmail || req.requestId,
    }).catch(() => {});
  }

  req.status = nextStatus;
  renderRoleRequests();

  showBanner(
    nextStatus === 'approved'
      ? `Approved "${req.requestedRole}" for ${req.userName || req.userEmail}.`
      : `Disapproved "${req.requestedRole}" request from ${req.userName || req.userEmail}.`
  );
  await Promise.all([loadRoleRequests(), loadUsers()]);
  window.LeyecoRequisitionStore?.syncFromServer?.();
}

roleReqSearch?.addEventListener('input', renderRoleRequests);
refreshRoleRequestsBtn?.addEventListener('click', () => {
  loadRoleRequests();
  showBanner('Role requests refreshed.');
});

document.addEventListener('click', (e) => {
  const viewCard = e.target.closest('.menu-option-card[data-view]');
  if (viewCard) {
    switchAdminView(viewCard.dataset.view);
    return;
  }
  const openExtraBtn = e.target.closest('[data-open-extra-role-picker]');
  if (openExtraBtn) {
    e.stopPropagation();
    const uidKey = String(openExtraBtn.dataset.openExtraRolePicker || '');
    if (uidKey) {
      openAddRolePickerUserIds.add(uidKey);
      renderTables();
    }
    return;
  }
  const cancelExtraBtn = e.target.closest('[data-cancel-extra-role]');
  if (cancelExtraBtn) {
    e.stopPropagation();
    const uidKey = String(cancelExtraBtn.dataset.cancelExtraRole || '');
    if (uidKey) {
      openAddRolePickerUserIds.delete(uidKey);
      renderTables();
    }
    return;
  }
  const confirmExtraBtn = e.target.closest('[data-confirm-extra-role]');
  if (confirmExtraBtn) {
    e.stopPropagation();
    const uidKey = String(confirmExtraBtn.dataset.confirmExtraRole || '');
    const sel = document.querySelector(`[data-extra-role-select="${uidKey}"]`);
    const pickedRole = String(sel?.value || '').trim();
    const userObj = findManagedUserById(uidKey);
    if (!pickedRole || !userObj) {
      showBanner('Please pick a role to add.', true);
      return;
    }
    const existingExtras = getUserExtraRolesDraft(userObj);
    if (!existingExtras.some((r) => r.toLowerCase() === pickedRole.toLowerCase())) {
      existingExtras.push(pickedRole);
      adminExtraRolesDraft.set(uidKey, existingExtras);
    }
    openAddRolePickerUserIds.delete(uidKey);
    renderTables();
    showBanner(`Added "${pickedRole}" — click ${userObj.status === 'pending' || userObj.status === 'deactivated' ? 'Approve' : 'Save'} to apply.`);
    return;
  }
  const removeExtraBtn = e.target.closest('[data-remove-extra-role]');
  if (removeExtraBtn) {
    e.stopPropagation();
    const uidKey = String(removeExtraBtn.dataset.removeExtraRole || '');
    const roleName = String(removeExtraBtn.dataset.roleName || '').trim();
    const userObj = findManagedUserById(uidKey);
    if (!uidKey || !roleName || !userObj) return;
    const nextExtras = getUserExtraRolesDraft(userObj).filter((r) => r.toLowerCase() !== roleName.toLowerCase());
    adminExtraRolesDraft.set(uidKey, nextExtras);
    renderTables();
    showBanner(`Removed "${roleName}" — click ${userObj.status === 'pending' || userObj.status === 'deactivated' ? 'Approve' : 'Save'} to apply.`);
    return;
  }
  const approveReqBtn = e.target.closest('[data-approve-role-req]');
  if (approveReqBtn) {
    e.stopPropagation();
    handleReviewRoleRequest(approveReqBtn.dataset.approveRoleReq, 'approved');
    return;
  }
  const rejectReqBtn = e.target.closest('[data-reject-role-req]');
  if (rejectReqBtn) {
    e.stopPropagation();
    handleReviewRoleRequest(rejectReqBtn.dataset.rejectRoleReq, 'rejected');
  }
});

function applyAdminNotificationRoute(route) {
  if (!route || !route.view) return;
  if (route.view === 'login-history' || route.view === 'sig-history' || route.view === 'sig-specimens' || ADMIN_VIEWS[route.view]) {
    switchAdminView(route.view);
  }
}

window.addEventListener('leyeco:navigate', (e) => applyAdminNotificationRoute(e.detail));

loadUsers().then(() => {
  connectAdminLiveEvents();
  handleAdminEmailActionDeepLink();
  loadRoleRequests();
});
loadLoginHistory();

async function handleAdminEmailActionDeepLink() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const viewParam = (params.get('view') || '').trim();
    const refParam = (params.get('ref') || '').trim();
    const emailAction = (params.get('emailAction') || '').trim().toLowerCase();
    if (!viewParam && !refParam && !emailAction) return;

    if (viewParam && ADMIN_VIEWS[viewParam]) {
      switchAdminView(viewParam);
    }

    if (refParam && (!viewParam || viewParam === 'approvals')) {
      if (pendingUserSearch) {
        pendingUserSearch.value = refParam;
        renderTables();
      }
      const targetUser = allUsers.find(
        (u) =>
          String(u.email || '').toLowerCase() === refParam.toLowerCase() ||
          String(u.id) === refParam
      );
      if (targetUser) {
        const isPending =
          targetUser.status === 'pending' ||
          targetUser.status === 'deactivated' ||
          !String(targetUser.role || '').trim();
        if (!isPending && targetUser.status === 'active') {
          showBanner(`Account ${targetUser.email} is already active (${targetUser.role || 'Staff'}).`);
        } else if (emailAction === 'accept') {
          const roleSel = document.querySelector(`[data-role-select="${targetUser.id}"]`);
          if (roleSel && !roleSel.value) roleSel.value = targetUser.role || 'Requestor';
          const chosenRole = roleSel?.value || targetUser.role || 'Requestor';
          const confirmed = await openInPageActionModal({
            title: 'Approve & Activate Account?',
            subtitle: `Approve ${targetUser.full_name} (${targetUser.email}) with role "${chosenRole}"? An activation email will be sent immediately.`,
            confirmLabel: 'Approve & Activate',
            confirmStyle: 'padding:0.52rem 1rem;border:none;border-radius:999px;background:#16a34a;color:#fff;font-weight:700;font-size:0.82rem;cursor:pointer;',
          });
          if (confirmed) {
            await approveUser(targetUser.id);
          }
        } else if (emailAction === 'reject') {
          await rejectUser(targetUser.id);
        }
      } else if (emailAction) {
        showBanner(`No pending registration found matching "${refParam}".`, true);
      }
    }

    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, document.title, cleanUrl);
  } catch (e) {
    // ignore invalid query params
  }
}

/* Live sync: Server-Sent Events (/api/db/events) + Firestore users listener + fallback poll */
function scheduleLiveUsersReload(toastMsg = '') {
  if (toastMsg) {
    showBanner(toastMsg);
  }
  clearTimeout(liveReloadDebounceTimer);
  liveReloadDebounceTimer = setTimeout(async () => {
    await loadUsers();
    if (currentAdminView === 'history') {
      await loadLoginHistory();
    }
    window.LeyecoRequisitionStore?.syncFromServer?.();
  }, 150);
}

function handleAdminUsersSseDetail(detail = {}) {
  const u = detail.user || {};
  const name = u.full_name || u.email || detail.email || 'Account';
  let msg = '';
  if (detail.reason === 'registration_pending') {
    msg = `New pending registration: ${name} (${u.department || 'Staff'}) — awaiting approval.`;
  } else if (detail.reason === 'email_approved') {
    msg = `${name} approved via email (${u.role || 'Staff'})${detail.emailNotified ? ' — applicant notified by email.' : '.'}`;
  } else if (detail.reason === 'email_rejected') {
    msg = `${name} registration rejected via email${detail.emailNotified ? ' — applicant notified by email.' : '.'}`;
  }
  scheduleLiveUsersReload(msg);
}

window.addEventListener('leyeco:sse-connected', () => {
  adminSseConnected = true;
});

window.addEventListener('leyeco:sse-users-changed', (ev) => {
  handleAdminUsersSseDetail(ev?.detail || {});
});

window.addEventListener('leyeco:sse-workflow-changed', (ev) => {
  const detail = ev?.detail || {};
  const reason = String(detail.reason || '').toLowerCase();
  const name = detail.approverName || detail.ownerEmail || 'Staff User';
  if (reason === 'signature_change_requested') {
    showBanner(`New signature change request from ${name} — ready for review.`);
  } else if (reason === 'sig_email_approved') {
    showBanner(`Signature change for ${name} approved via email${detail.emailNotified ? ' — user notified by email.' : '.'}`);
  } else if (reason === 'sig_email_rejected') {
    showBanner(`Signature change for ${name} rejected via email${detail.emailNotified ? ' — user notified by email.' : '.'}`);
  }
  window.LeyecoRequisitionStore?.syncFromServer?.();
});

const syncedCloudSigKeys = new Set();
const reconciledActiveHistKeys = new Set();
const archivedDuplicateHistKeys = new Set();

function syncPendingCloudSigReviews() {
  const sdk = window.LeyecoFirebaseSDK;
  const Store = window.LeyecoSignatureStore;
  if (!Store) return;
  const requests = Store.getChangeRequests?.() || [];
  const userMap = Store.getUserSignatures?.() || {};
  const profiles = Store.getProfiles?.() || {};
  const history = Store.getSigHistory?.() || [];
  const usersArr = Array.isArray(allUsers) ? allUsers : [];
  const isCloudReady = Boolean(sdk && sdk.isSignedIn?.());
  let localHistoryChanged = false;

  const findMatchedUser = ({ uid = '', email = '', name = '' }) => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim().toLowerCase();
    return (
      usersArr.find(
        (u) =>
          (uid && u.uid && String(u.uid) === String(uid)) ||
          (cleanEmail && String(u.email || '').trim().toLowerCase() === cleanEmail) ||
          (cleanName && String(u.full_name || '').trim().toLowerCase() === cleanName)
      ) || null
    );
  };

  // 1. Reconcile approved/rejected signature change requests (including email approvals & missing history rows)
  requests.forEach((cr) => {
    if (!cr || (cr.status !== 'approved' && cr.status !== 'rejected')) return;
    const crEmail = String(cr.ownerEmail || cr.email || '').trim().toLowerCase();
    const matchedU = findMatchedUser({ uid: cr.ownerUid, email: crEmail, name: cr.approverName });
    const resolvedEmail = crEmail || String(matchedU?.email || '').trim().toLowerCase();
    const targetUid = cr.ownerUid || matchedU?.uid || (resolvedEmail && userMap[resolvedEmail]?.uid) || '';
    const hasMatchingHist =
      cr.status !== 'approved' ||
      !cr.proposedSignature ||
      history.some((h) => h && h.signatureDataUrl === cr.proposedSignature);

    if (!cr.needsCloudSync && hasMatchingHist) return;

    const key = `${cr.id}|${cr.status}|${cr.reviewedAt || ''}|${hasMatchingHist ? '1' : '0'}`;
    if (syncedCloudSigKeys.has(key)) return;
    syncedCloudSigKeys.add(key);

    let createdOrMatchedHist = null;
    if (cr.status === 'approved' && cr.proposedSignature) {
      createdOrMatchedHist = history.find((h) => h && h.signatureDataUrl === cr.proposedSignature) || null;
      if (!createdOrMatchedHist) {
        const nextName = cr.proposedName || cr.approverName || matchedU?.full_name || cr.roleKey || 'Staff User';
        history.forEach((h) => {
          if (!h || h.status !== 'Active') return;
          const hEmail = String(h.ownerEmail || h.email || '').trim().toLowerCase();
          const sameUser =
            (targetUid && h.ownerUid && String(h.ownerUid) === String(targetUid)) ||
            (resolvedEmail && hEmail && hEmail === resolvedEmail) ||
            (!hEmail && h.roleKey === cr.roleKey);
          if (sameUser) h.status = 'Archived';
        });
        createdOrMatchedHist = {
          id: (Number(cr.id) || Date.now()) + 1,
          ownerUid: targetUid || undefined,
          email: resolvedEmail || undefined,
          ownerEmail: resolvedEmail || undefined,
          roleKey: cr.roleKey || matchedU?.role || 'Staff',
          approverName: nextName,
          role: cr.role || matchedU?.role || cr.roleKey || 'Staff',
          department: cr.department || matchedU?.department || 'Requisition System',
          previousSignature: cr.currentSignature || null,
          signatureDataUrl: cr.proposedSignature,
          status: 'Active',
          reason: `Admin Approved Change Request: ${cr.reason || 'Signature updated'}`,
          timestamp: cr.reviewedAt || cr.submittedAt || Store.formatNow?.() || new Date().toLocaleString(),
        };
        history.unshift(createdOrMatchedHist);
        localHistoryChanged = true;
      }
    }

    const tasks = [];
    if (isCloudReady) {
      if (cr.needsCloudSync && typeof sdk.reviewSignatureChangeRequest === 'function') {
        tasks.push(sdk.reviewSignatureChangeRequest(cr.id, cr.status, cr.reviewedAt || ''));
      }
      if (cr.status === 'approved') {
        const userRec = (resolvedEmail && userMap[resolvedEmail]) || {
          uid: targetUid,
          email: resolvedEmail,
          fullName: cr.proposedName || cr.approverName || matchedU?.full_name || 'Staff',
          role: cr.role || matchedU?.role || cr.roleKey || 'Staff',
          roleKey: cr.roleKey || cr.role || matchedU?.role || 'Staff',
          department: cr.department || matchedU?.department || 'Requisition System',
          specimenSignature: cr.proposedSignature,
          registeredAt: cr.reviewedAt || Store.formatNow?.() || '',
        };
        if (userRec?.specimenSignature && targetUid && typeof sdk.saveUserSignature === 'function') {
          tasks.push(sdk.saveUserSignature(userRec, { targetUid }));
        }
        const roleKeyLower = String(cr.roleKey || '').trim().toLowerCase();
        if (cr.roleKey && roleKeyLower !== 'requestor' && roleKeyLower !== 'requester' && profiles[cr.roleKey] && typeof sdk.upsertApproverProfile === 'function') {
          tasks.push(sdk.upsertApproverProfile(cr.roleKey, Object.assign({ __actorRole: 'Admin' }, profiles[cr.roleKey])));
        }
        if (createdOrMatchedHist) {
          const archiveTask =
            typeof sdk.archiveUserSignatureHistory === 'function'
              ? sdk
                  .archiveUserSignatureHistory({
                    ownerUid: targetUid,
                    roleKey: cr.roleKey,
                    keepNumericId: createdOrMatchedHist.id,
                  })
                  .catch(() => false)
              : Promise.resolve();
          if (typeof sdk.createSignatureHistory === 'function') {
            tasks.push(archiveTask.then(() => sdk.createSignatureHistory(createdOrMatchedHist)));
          } else {
            tasks.push(archiveTask);
          }
        }
      }
    }

    Promise.allSettled(tasks)
      .then((results) => {
        const failed = results.some((r) => r.status === 'rejected');
        if (failed) {
          syncedCloudSigKeys.delete(key);
        }
      })
      .catch(() => {
        syncedCloudSigKeys.delete(key);
      });
  });

  // 2. Reconcile any active registered signature that is missing from Approver Signature History
  const allActiveProfiles = (
    Store.getAllRegisteredUserSignatures ? Store.getAllRegisteredUserSignatures() : Object.values(profiles)
  ).filter((p) => p && p.specimenSignature && !p.simulateFirstLogin);

  allActiveProfiles.forEach((p, idx) => {
    const sigUrl = String(p.specimenSignature || '').trim();
    if (!sigUrl) return;
    const pEmail = String(p.email || '').trim().toLowerCase();
    const matchedU = findMatchedUser({ uid: p.uid, email: pEmail, name: p.fullName });
    if (usersArr.length > 0 && !matchedU) return;
    const resolvedUid = p.uid || matchedU?.uid || '';
    const resolvedEmail = pEmail || String(matchedU?.email || '').trim().toLowerCase();
    const roleKey = p.roleKey || p.key || p.role || matchedU?.role || 'Staff';

    const matchingHistEntries = history.filter(
      (h) => h && String(h.signatureDataUrl || '').trim() === sigUrl
    );
    const alreadyInHistory = matchingHistEntries.length > 0;

    // Also clean up duplicate Active entries in Firestore for the same user when Admin views dashboard
    if (alreadyInHistory) {
      const activeForUser = history
        .filter((h) => {
          if (!h || h.status !== 'Active') return false;
          const hEmail = String(h.ownerEmail || h.email || '').trim().toLowerCase();
          return (
            (resolvedUid && h.ownerUid && String(h.ownerUid) === String(resolvedUid)) ||
            (resolvedEmail && hEmail && hEmail === resolvedEmail)
          );
        })
        .sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
      if (activeForUser.length > 1) {
        const keepEntry =
          activeForUser.find((h) => String(h.signatureDataUrl || '').trim() === sigUrl) ||
          activeForUser[0];
        activeForUser.forEach((h) => {
          if (h !== keepEntry) {
            h.status = 'Archived';
            localHistoryChanged = true;
          }
        });
        if (isCloudReady && resolvedUid && typeof sdk.archiveUserSignatureHistory === 'function') {
          const dupKey = `${resolvedUid}|${keepEntry.id}|${activeForUser
            .filter((h) => h !== keepEntry)
            .map((h) => h.id)
            .join(',')}`;
          if (!archivedDuplicateHistKeys.has(dupKey)) {
            archivedDuplicateHistKeys.add(dupKey);
            sdk
              .archiveUserSignatureHistory({
                ownerUid: resolvedUid,
                roleKey,
                keepNumericId: keepEntry.id,
              })
              .catch(() => {
                archivedDuplicateHistKeys.delete(dupKey);
              });
          }
        }
      }
      return;
    }

    const sigFingerprint = `${resolvedUid || resolvedEmail || roleKey}|${sigUrl.length}|${sigUrl.slice(-24)}`;
    if (reconciledActiveHistKeys.has(sigFingerprint)) return;
    reconciledActiveHistKeys.add(sigFingerprint);

    // Archive any older Active history entry for the same user/role
    history.forEach((h) => {
      if (!h || h.status !== 'Active') return;
      const hEmail = String(h.ownerEmail || h.email || '').trim().toLowerCase();
      const sameUser =
        (resolvedUid && h.ownerUid && String(h.ownerUid) === String(resolvedUid)) ||
        (resolvedEmail && hEmail && hEmail === resolvedEmail) ||
        (!hEmail && !resolvedUid && String(h.roleKey || '').toLowerCase() === String(roleKey).toLowerCase());
      if (sameUser) h.status = 'Archived';
    });

    const syncedEntry = {
      id: Date.now() + 10 + idx,
      ownerUid: resolvedUid || undefined,
      email: resolvedEmail || undefined,
      ownerEmail: resolvedEmail || undefined,
      roleKey,
      approverName: p.fullName || matchedU?.full_name || roleKey,
      role: p.role || matchedU?.role || roleKey,
      department: p.department || matchedU?.department || 'Requisition System',
      signatureDataUrl: sigUrl,
      status: 'Active',
      reason: 'Registered Official Signature',
      timestamp: p.registeredAt || Store.formatNow?.() || new Date().toLocaleString(),
      skipAdminUidFallback: true,
    };
    history.unshift(syncedEntry);
    localHistoryChanged = true;

    if (isCloudReady && resolvedUid) {
      const archiveTask =
        typeof sdk.archiveUserSignatureHistory === 'function'
          ? sdk
              .archiveUserSignatureHistory({
                ownerUid: resolvedUid,
                roleKey,
                keepNumericId: syncedEntry.id,
              })
              .catch(() => false)
          : Promise.resolve();
      if (typeof sdk.createSignatureHistory === 'function') {
        archiveTask
          .then(() => sdk.createSignatureHistory(syncedEntry))
          .catch(() => {});
      }
    }
  });

  if (localHistoryChanged) {
    updateSignatureRegistryStats();
    if (currentAdminView === 'sig-requests' || currentAdminView === 'history') {
      renderSignatureRegistry();
    }
    window.LeyecoRequisitionStore?.syncFromServer?.();
  }
}

function connectAdminLiveEvents() {
  if (window.LeyecoRequisitionStore?.hasLiveSseSupport) {
    if (window.LeyecoRequisitionStore.isLiveSseConnected?.()) {
      adminSseConnected = true;
    }
    return;
  }
  if (typeof window.EventSource !== 'function') return;
  if (adminSseInstance && adminSseInstance.readyState !== window.EventSource.CLOSED) return;
  clearTimeout(adminSseRetryTimer);
  try {
    const es = new window.EventSource('/api/db/events', { withCredentials: true });
    adminSseInstance = es;
    es.addEventListener('connected', () => {
      adminSseConnected = true;
    });
    es.addEventListener('users_changed', (ev) => {
      let detail = {};
      try {
        detail = JSON.parse(ev.data || '{}');
      } catch (_e) {
        detail = {};
      }
      handleAdminUsersSseDetail(detail);
    });
    es.onerror = () => {
      adminSseConnected = false;
      if (es.readyState === window.EventSource.CLOSED) {
        adminSseInstance = null;
        clearTimeout(adminSseRetryTimer);
        adminSseRetryTimer = setTimeout(connectAdminLiveEvents, 5000);
      }
    };
  } catch (_e) {
    adminSseConnected = false;
  }
}

window.addEventListener('leyeco:users-live-changed', (ev) => {
  const incomingUsers = Array.isArray(ev?.detail?.users) ? ev.detail.users : null;
  if (ev?.detail?.source === 'firestore' && incomingUsers) {
    const snapshot = JSON.stringify(incomingUsers);
    allUsers = incomingUsers;
    lastUsersSnapshot = snapshot;
    const active = document.activeElement;
    const editingRow =
      active &&
      (active.tagName === 'SELECT' || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
      active.closest('#activeUsersView, #pendingUsersView');
    if (editingRow) {
      renderStats(allUsers);
      syncOpenUserInfoModals();
    } else {
      renderTables();
    }
    syncPendingCloudUsers(allUsers);
    return;
  }
  scheduleLiveUsersReload('');
});

window.addEventListener('leyeco:role-requests-live-changed', (ev) => {
  const incomingList = Array.isArray(ev?.detail?.requests) ? ev.detail.requests : null;
  if (!incomingList) return;
  applyRoleRequestsList(incomingList, { announceNew: true });
});

window.addEventListener('leyeco:firebase-sdk-ready', () => {
  loadUsers();
  loadLoginHistory();
  loadRoleRequests();
});

window.addEventListener('leyeco:firebase-auth-changed', (ev) => {
  if (ev?.detail?.user) {
    loadUsers();
    loadLoginHistory();
    loadRoleRequests();
  }
});

// Replay any Firestore users snapshot that arrived before this script attached its listener
const initialLiveUsers = window.LeyecoFirebaseSDK?.getLatestLiveUsers?.();
if (Array.isArray(initialLiveUsers) && initialLiveUsers.length && !allUsers.length) {
  allUsers = initialLiveUsers;
  lastUsersSnapshot = JSON.stringify(allUsers);
  renderTables();
  syncPendingCloudUsers(allUsers);
}

window.addEventListener('leyeco:login-history-live-changed', (ev) => {
  const incomingList = Array.isArray(ev?.detail?.history) ? ev.detail.history : [];
  const isAuthoritativeFirestore = ev?.detail?.source === 'firestore';
  if (!isAuthoritativeFirestore && !incomingList.length) return;
  const merged = [];
  const seen = new Set();
  const pushUnique = (lh) => {
    if (!lh || (!lh.email && !lh.full_name)) return;
    const k = `${String(lh.email || '').trim().toLowerCase()}|${String(lh.timestamp || '').trim()}|${String(lh.method || '').trim()}`;
    if (seen.has(k)) return;
    seen.add(k);
    merged.push(lh);
  };
  incomingList.forEach(pushUnique);
  if (!isAuthoritativeFirestore) {
    (Array.isArray(allLoginHistory) ? allLoginHistory : []).forEach(pushUnique);
  }
  merged.sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
  allLoginHistory = merged.slice(0, 300);
  renderLoginHistory();
  if (currentAdminView === 'history') {
    renderSignatureRegistry();
  }
});

window.addEventListener('leyeco:firestore-quota-exceeded', () => {
  showBanner(
    'Firebase Firestore daily free-tier quota exceeded. Reads/writes pause until daily reset (midnight Pacific) or plan upgrade.',
    true
  );
});

async function silentRefreshUsers() {
  if (document.hidden) return;
  const sdk = window.LeyecoFirebaseSDK;
  if (sdk?.isQuotaExhaustedRecently?.()) return;
  if (sdk?.isLiveSyncActive?.() && allUsers.length > 0) return;
  const active = document.activeElement;
  if (active && (active.tagName === 'SELECT' || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
  try {
    const res = await window.LeyecoData.fetch('admin/get_users', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.success) return;
    const incomingUsers = Array.isArray(data.users) ? data.users : [];
    const snapshot = JSON.stringify(incomingUsers);
    if (snapshot === lastUsersSnapshot && allUsers.length === incomingUsers.length) return;
    lastUsersSnapshot = snapshot;
    allUsers = incomingUsers;
    syncPendingCloudUsers(allUsers);
    if (currentAdminView === 'approvals' || currentAdminView === 'active-users') {
      renderTables();
    } else if (currentAdminView === 'history') {
      renderStats(allUsers);
      if (!sdk?.isLiveSyncActive?.()) {
        await loadLoginHistory();
      }
    } else {
      renderStats(allUsers);
    }
  } catch (err) {
    // ignore transient network errors
  }
}
setInterval(() => {
  const sdk = window.LeyecoFirebaseSDK;
  if (sdk?.isQuotaExhaustedRecently?.()) return;
  if (sdk?.isLiveSyncActive?.() && allUsers.length > 0) return;
  if (!allUsers.length || (!adminSseConnected && !window.LeyecoRequisitionStore?.isLiveSseConnected?.())) {
    silentRefreshUsers();
  }
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    const sdk = window.LeyecoFirebaseSDK;
    if (!sdk?.isLiveSyncActive?.() && !sdk?.isQuotaExhaustedRecently?.()) {
      silentRefreshUsers();
      loadRoleRequests();
    }
    connectAdminLiveEvents();
  }
});
window.LeyecoAdminUsersRef = () => allUsers;
updateSignatureRegistryStats();
syncPendingCloudSigReviews();
renderAdminPipeline();
switchAdminView('active-users');
const pendingAdminNav = window.LeyecoUserPopover?.consumePendingNavigation?.();
if (pendingAdminNav) applyAdminNotificationRoute(pendingAdminNav);

if (window.LeyecoRequisitionStore?.subscribeToStorage) {
  window.LeyecoRequisitionStore.subscribeToStorage(() => {
    updateSignatureRegistryStats();
    renderAdminPipeline();
    syncPendingCloudSigReviews();
    if (currentAdminView === 'active-users') {
      const active = document.activeElement;
      const editingRow =
        active &&
        (active.tagName === 'SELECT' || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
        active.closest('#activeUsersView, #pendingUsersView');
      if (editingRow) {
        syncOpenUserInfoModals();
      } else if (allUsers.length) {
        renderTables();
      }
    } else {
      syncOpenUserInfoModals();
    }
    if (currentAdminView === 'sig-requests' || currentAdminView === 'history') {
      renderSignatureRegistry();
    }
  });
}