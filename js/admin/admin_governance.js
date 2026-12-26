/* ==========================================================================
 * LEYECO III Admin Governance Module
 * - Departments & System Rules (live PostgreSQL /api/pg/config/*)
 * - Read-Only Security & Activity Logs (live PostgreSQL /api/pg/admin/security-logs)
 * ========================================================================== */
(function () {
  'use strict';

  const escapeHtml = (v) =>
    String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');

  const formatPeso = (val) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return '₱0.00';
    return '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatDisplayTime = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return '—';
    const d = new Date(s);
    if (!Number.isFinite(d.getTime())) return s;
    try {
      return d.toLocaleString('en-PH', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return s;
    }
  };

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    } else {
      const el = document.getElementById('adminMessage');
      if (el) {
        el.textContent = msg;
        el.classList.remove('hidden', 'error');
        if (isError) el.classList.add('error');
      }
    }
  }

  async function buildAuthHeaders(extra = {}) {
    const headers = { ...extra };
    try {
      const user = window.LeyecoFirebaseSDK?.getAuthUser?.();
      if (user && typeof user.getIdToken === 'function' && !user.isServerSession) {
        const token = await user.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Session cookie fallback
    }
    return headers;
  }

  async function apiJson(url, opts = {}) {
    const headers = await buildAuthHeaders(opts.headers || {});
    const res = await fetch(url, {
      ...opts,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data;
  }

  const state = {
    departments: [],
    departmentsUpdatedAt: null,
    departmentsUpdatedBy: null,
    rules: {
      bacMinQuotes: 3,
      highValuePoThreshold: 50000,
      largeRealignmentThreshold: 100000,
      bottleneckAlertDays: 3,
      insufficientFundsMode: 'block',
      autoAuditEnabled: true,
      policyReference: '',
    },
    rulesUpdatedAt: null,
    rulesUpdatedBy: null,
    logs: [],
    logCounts: { total: 0, logins: 0, users: 0, signatures: 0, config: 0, alerts: 0 },
    logCategory: 'all',
    loadingGov: false,
    loadingLogs: false,
  };

  function getStaffList() {
    if (typeof window.LeyecoAdminUsersRef === 'function') {
      const arr = window.LeyecoAdminUsersRef();
      if (Array.isArray(arr)) return arr;
    }
    return [];
  }

  function countStaffInDept(code) {
    const target = String(code || '').trim().toUpperCase();
    if (!target) return 0;
    return getStaffList().filter((u) => {
      if (!u || String(u.status || '').toLowerCase() === 'rejected') return false;
      const d = String(u.department || '').trim().toUpperCase();
      if (!d) return false;
      if (d === target || d.startsWith(`${target} `) || d.startsWith(`${target}(`)) return true;
      if (target === 'FSD' && d.includes('FINANCE')) return true;
      if (target === 'TSD' && d.includes('TECHNICAL')) return true;
      if (target === 'ISD' && d.includes('INSTITUTIONAL')) return true;
      if (target === 'OGM' && (d.includes('GENERAL MANAGER') || d.includes('GENERAL SERVICES'))) return true;
      return false;
    }).length;
  }

  function updateTabBadges() {
    const deptBadge = document.getElementById('menuDeptsCount');
    if (deptBadge) {
      deptBadge.textContent = String(state.departments.filter((d) => d.active !== false).length);
    }
    const logsBadge = document.getElementById('menuSecurityLogsCount');
    if (logsBadge) {
      logsBadge.textContent = String(state.logCounts.alerts > 0 ? state.logCounts.alerts : state.logCounts.total || 0);
      logsBadge.classList.toggle('danger', state.logCounts.alerts > 0);
      logsBadge.classList.toggle('info', state.logCounts.alerts === 0);
    }
  }

  function renderDepartments() {
    const tbody = document.getElementById('adminDepartmentsBody');
    if (!tbody) return;

    if (!state.departments.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No departments configured yet. Click the + button to add an office.</td></tr>';
      updateTabBadges();
      return;
    }

    tbody.innerHTML = state.departments
      .map((d, idx) => {
        const staffCount = countStaffInDept(d.code);
        const isActive = d.active !== false;
        return `
          <tr class="gov-dept-row" data-dept-idx="${idx}" title="Click to edit department details">
            <td>
              <span class="gov-dept-code-badge">${escapeHtml(d.code)}</span>
            </td>
            <td>
              <div class="gov-dept-name-cell">
                <strong>${escapeHtml(d.label || d.code)}</strong>
                <small>${escapeHtml(d.fullName)}</small>
                ${d.officeNote ? `<small class="gov-dept-note">${escapeHtml(d.officeNote)}</small>` : ''}
              </div>
            </td>
            <td><span class="gov-staff-count">${staffCount} staff</span></td>
            <td><span class="status-badge ${isActive ? 'active' : 'inactive'}">${isActive ? 'Active' : 'Inactive'}</span></td>
            <td>
              <div class="action-group">
                <button type="button" class="btn-save" data-gov-edit-dept="${idx}" aria-label="Edit Department" title="Edit Department">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>
                </button>
                <button type="button" class="${isActive ? 'btn-reject' : 'btn-approve'}" data-gov-toggle-dept="${idx}" aria-label="${isActive ? 'Deactivate Department' : 'Activate Department'}" title="${isActive ? 'Deactivate Department' : 'Activate Department'}">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line></svg>
                </button>
              </div>
            </td>
          </tr>`;
      })
      .join('');

    updateTabBadges();
  }

  function fillRulesForm() {
    const r = state.rules;
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = String(v ?? '');
    };
    setVal('ruleBacMinQuotes', r.bacMinQuotes);
    setVal('ruleHighValuePo', r.highValuePoThreshold);
    setVal('ruleLargeRealignment', r.largeRealignmentThreshold);
    setVal('ruleBottleneckDays', r.bottleneckAlertDays);
    setVal('ruleFundsMode', r.insufficientFundsMode || 'block');
    setVal('rulePolicyRef', r.policyReference || '');
    const autoAuditEl = document.getElementById('ruleAutoAuditEnabled');
    if (autoAuditEl) autoAuditEl.checked = r.autoAuditEnabled !== false;

    const poHint = document.getElementById('ruleHighValuePoPreview');
    if (poHint) poHint.textContent = formatPeso(r.highValuePoThreshold);
    const rlHint = document.getElementById('ruleLargeRealignPreview');
    if (rlHint) rlHint.textContent = formatPeso(r.largeRealignmentThreshold);
  }

  async function loadDepartmentsAndRules({ silent = false } = {}) {
    if (state.loadingGov) return;
    state.loadingGov = true;
    try {
      const data = await apiJson('/api/pg/config/governance');
      state.departments = Array.isArray(data.departments) ? data.departments : [];
      state.departmentsUpdatedAt = data.departmentsUpdatedAt || null;
      state.departmentsUpdatedBy = data.departmentsUpdatedBy || null;
      if (data.rules && typeof data.rules === 'object') {
        state.rules = { ...state.rules, ...data.rules };
      }
      state.rulesUpdatedAt = data.rulesUpdatedAt || null;
      state.rulesUpdatedBy = data.rulesUpdatedBy || null;
      renderDepartments();
      fillRulesForm();
    } catch (err) {
      if (!silent) notify(err.message || 'Unable to load departments and system rules.', true);
    } finally {
      state.loadingGov = false;
    }
  }

  async function persistDepartments(nextList, successMsg) {
    try {
      const data = await apiJson('/api/pg/config/departments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ departments: nextList }),
      });
      state.departments = data.departments || nextList;
      state.departmentsUpdatedAt = data.updatedAt || new Date().toISOString();
      state.departmentsUpdatedBy = data.updatedBy || 'Admin';
      renderDepartments();
      notify(successMsg || 'Departments directory saved to cloud database.');
      void loadSecurityLogs({ silent: true });
      return true;
    } catch (err) {
      notify(err.message || 'Failed to save departments.', true);
      return false;
    }
  }

  function openDepartmentModal(editIdx = -1) {
    document.getElementById('govDeptModalBackdrop')?.remove();
    const isEdit = editIdx >= 0 && state.departments[editIdx];
    const dept = isEdit
      ? state.departments[editIdx]
      : { code: '', label: '', fullName: '', officeNote: '', active: true };

    const backdrop = document.createElement('div');
    backdrop.id = 'govDeptModalBackdrop';
    backdrop.className = 'admin-decision-backdrop';
    backdrop.innerHTML = `
      <div class="admin-decision-card tone-teal lh-info-modal-card" role="dialog" aria-modal="true" aria-label="${isEdit ? 'Edit Department' : 'Add Department'}">
        <div class="lh-modal-head">
          <div class="lh-modal-title-wrap">
            <span class="lh-modal-eyebrow">Departments Directory</span>
            <h3>${isEdit ? `Edit ${escapeHtml(dept.code)}` : 'Add New Department'}</h3>
            <p>Saved directly to the live cloud database and logged in Security Logs.</p>
          </div>
          <span class="status-badge ${dept.active !== false ? 'active' : 'inactive'}">${dept.active !== false ? 'Active' : 'Inactive'}</span>
        </div>
        <div class="lh-detail-grid">
          <div class="lh-detail-item">
            <label class="lh-detail-label" for="govDeptCodeInput">Code *</label>
            <input id="govDeptCodeInput" type="text" class="admin-decision-input" maxlength="16" placeholder="e.g. BAC" value="${escapeHtml(dept.code)}" />
          </div>
          <div class="lh-detail-item">
            <label class="lh-detail-label" for="govDeptLabelInput">Short Name *</label>
            <input id="govDeptLabelInput" type="text" class="admin-decision-input" maxlength="60" placeholder="e.g. Procurement" value="${escapeHtml(dept.label)}" />
          </div>
          <div class="lh-detail-item lh-detail-span-2">
            <label class="lh-detail-label" for="govDeptFullNameInput">Official Department Name *</label>
            <input id="govDeptFullNameInput" type="text" class="admin-decision-input" maxlength="120" placeholder="e.g. FSD (FINANCE SERVICES DEPARTMENT)" value="${escapeHtml(dept.fullName)}" />
          </div>
          <div class="lh-detail-item lh-detail-span-2">
            <label class="lh-detail-label" for="govDeptNoteInput">Scope / Responsibilities</label>
            <input id="govDeptNoteInput" type="text" class="admin-decision-input" maxlength="220" placeholder="Office role or coverage..." value="${escapeHtml(dept.officeNote)}" />
          </div>
        </div>
        <div class="admin-decision-actions lh-info-actions">
          <button type="button" id="govDeptSaveBtn" class="admin-modal-icon-btn tone-approve" aria-label="Save Department" title="Save Department">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
          </button>
          <button type="button" id="govDeptCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel" title="Cancel">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('#govDeptCloseBtn')?.addEventListener('click', close);
    const saveBtn = backdrop.querySelector('#govDeptSaveBtn');
    saveBtn?.addEventListener('click', async () => {
      const code = String(backdrop.querySelector('#govDeptCodeInput')?.value || '').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().trim();
      const label = String(backdrop.querySelector('#govDeptLabelInput')?.value || '').replace(/\s+/g, ' ').trim();
      const fullName = String(backdrop.querySelector('#govDeptFullNameInput')?.value || '').replace(/\s+/g, ' ').trim();
      const officeNote = String(backdrop.querySelector('#govDeptNoteInput')?.value || '').replace(/\s+/g, ' ').trim();
      if (!code || !fullName) {
        notify('Please enter both Department Code and Official Name.', true);
        return;
      }
      const dupIdx = state.departments.findIndex((d, i) => i !== editIdx && String(d.code).toUpperCase() === code);
      if (dupIdx >= 0) {
        notify(`Department code "${code}" already exists.`, true);
        return;
      }
      const next = state.departments.slice();
      const record = { code, label: label || code, fullName, officeNote, active: dept.active !== false };
      if (isEdit) next[editIdx] = record;
      else next.push(record);
      saveBtn.disabled = true;
      const ok = await persistDepartments(next, isEdit ? `Updated department ${code}.` : `Added department ${code}.`);
      saveBtn.disabled = false;
      if (ok) close();
    });
  }

  function openConfirmRulesModal(payload) {
    document.getElementById('govRulesConfirmBackdrop')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'govRulesConfirmBackdrop';
    backdrop.className = 'admin-decision-backdrop';
    backdrop.innerHTML = `
      <div class="admin-decision-card tone-teal lh-info-modal-card" role="dialog" aria-modal="true" aria-label="Save System Rules">
        <div class="lh-modal-head">
          <div class="lh-modal-title-wrap">
            <span class="lh-modal-eyebrow">System Rules Confirmation</span>
            <h3>Save Updated Policies?</h3>
            <p>Changes apply immediately across connected portals and are recorded in Security Logs.</p>
          </div>
        </div>
        <div class="lh-detail-grid">
          <div class="lh-detail-item">
            <span class="lh-detail-label">BAC Min Quotes</span>
            <strong class="lh-detail-val">${escapeHtml(payload.bacMinQuotes)} suppliers</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">Bottleneck Alert</span>
            <strong class="lh-detail-val">${escapeHtml(payload.bottleneckAlertDays)} days</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">High-Value PO Audit</span>
            <strong class="lh-detail-val">${escapeHtml(formatPeso(payload.highValuePoThreshold))}</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">Realignment Alert</span>
            <strong class="lh-detail-val">${escapeHtml(formatPeso(payload.largeRealignmentThreshold))}</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">Funds Guard</span>
            <strong class="lh-detail-val">${payload.insufficientFundsMode === 'block' ? 'Strict Block' : 'Warn Only'}</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">Auto-Audit</span>
            <strong class="lh-detail-val">${payload.autoAuditEnabled ? 'Enabled' : 'Paused'}</strong>
          </div>
        </div>
        <div class="admin-decision-actions lh-info-actions">
          <button type="button" id="govRulesConfirmSaveBtn" class="admin-modal-icon-btn tone-approve" aria-label="Confirm Save Rules" title="Confirm Save Rules">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
          </button>
          <button type="button" id="govRulesConfirmCancelBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Cancel" title="Cancel">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('#govRulesConfirmCancelBtn')?.addEventListener('click', close);
    const confirmBtn = backdrop.querySelector('#govRulesConfirmSaveBtn');
    confirmBtn?.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      try {
        const data = await apiJson('/api/pg/config/system_rules', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rules: payload }),
        });
        state.rules = data.rules || payload;
        state.rulesUpdatedAt = data.updatedAt || new Date().toISOString();
        state.rulesUpdatedBy = data.updatedBy || 'Admin';
        fillRulesForm();
        notify('System rules and approval thresholds saved.');
        void loadSecurityLogs({ silent: true });
        close();
      } catch (err) {
        notify(err.message || 'Unable to save system rules.', true);
      } finally {
        confirmBtn.disabled = false;
      }
    });
  }

  function renderSecurityLogs() {
    const tbody = document.getElementById('securityLogsBody');
    const q = String(document.getElementById('securityLogsSearch')?.value || '').trim().toLowerCase();

    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(v ?? 0);
    };
    setTxt('secKpiTotal', state.logCounts.total);
    setTxt('secKpiLogins', state.logCounts.logins);
    setTxt('secKpiConfig', state.logCounts.config + state.logCounts.users);
    setTxt('secKpiAlerts', state.logCounts.alerts);

    document.querySelectorAll('[data-sec-cat]').forEach((btn) => {
      const cat = btn.getAttribute('data-sec-cat') || 'all';
      const active = cat === state.logCategory;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    updateTabBadges();
    if (!tbody) return;

    const filtered = state.logs.filter((ev) => {
      if (state.logCategory !== 'all' && ev.category !== state.logCategory) {
        if (!(state.logCategory === 'alerts' && ev.severity === 'alert')) return false;
      }
      if (!q) return true;
      return (
        ev.action.toLowerCase().includes(q) ||
        ev.actorName.toLowerCase().includes(q) ||
        ev.actorEmail.toLowerCase().includes(q) ||
        ev.actorRole.toLowerCase().includes(q) ||
        ev.target.toLowerCase().includes(q) ||
        ev.details.toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No matching security or activity events found.</td></tr>';
      return;
    }

    const catLabel = {
      logins: 'Login',
      users: 'Users & Roles',
      signatures: 'Signature',
      config: 'System Rules',
      alerts: 'Alert',
    };

    tbody.innerHTML = filtered
      .map((ev, idx) => {
        const badgeCls =
          ev.severity === 'alert'
            ? 'rejected'
            : ev.severity === 'warn'
              ? 'pending'
              : ev.category === 'config'
                ? 'gov-cat-config'
                : 'active';
        return `
          <tr class="gov-log-row" data-sec-idx="${idx}" data-sec-id="${escapeHtml(ev.id)}" title="Click to inspect full event details">
            <td class="gov-log-time">${escapeHtml(formatDisplayTime(ev.timestamp))}</td>
            <td>
              <span class="status-badge ${badgeCls}">${escapeHtml(catLabel[ev.category] || ev.category)}</span>
            </td>
            <td class="user-meta">
              <strong>${escapeHtml(ev.actorName)}</strong>
              <small>${escapeHtml(ev.actorRole)}${ev.actorEmail ? ` · ${escapeHtml(ev.actorEmail)}` : ''}</small>
            </td>
            <td>
              <div class="gov-log-action">
                <strong>${escapeHtml(ev.action)}</strong>
                <small>${escapeHtml(ev.target)}</small>
              </div>
            </td>
            <td class="gov-log-detail-cell">${escapeHtml(ev.details || '—')}</td>
          </tr>`;
      })
      .join('');
  }

  function openSecurityLogModal(ev) {
    if (!ev) return;
    document.getElementById('secLogModalBackdrop')?.remove();
    const tone = ev.severity === 'alert' ? 'danger' : ev.severity === 'warn' ? 'primary' : 'sky';
    const badgeCls = ev.severity === 'alert' ? 'rejected' : ev.severity === 'warn' ? 'pending' : 'active';
    const backdrop = document.createElement('div');
    backdrop.id = 'secLogModalBackdrop';
    backdrop.className = 'admin-decision-backdrop';
    backdrop.innerHTML = `
      <div class="admin-decision-card tone-${tone} lh-info-modal-card" role="dialog" aria-modal="true" aria-label="Activity Log Details">
        <div class="lh-modal-head">
          <div class="lh-modal-title-wrap">
            <span class="lh-modal-eyebrow">Read-Only Security Audit Record</span>
            <h3>${escapeHtml(ev.action)}</h3>
            <p>${escapeHtml(formatDisplayTime(ev.timestamp))}</p>
          </div>
          <span class="status-badge ${badgeCls}">${escapeHtml(ev.severity.toUpperCase())}</span>
        </div>
        <div class="lh-detail-grid">
          <div class="lh-detail-item">
            <span class="lh-detail-label">Actor</span>
            <strong class="lh-detail-val">${escapeHtml(ev.actorName)}</strong>
          </div>
          <div class="lh-detail-item">
            <span class="lh-detail-label">Role</span>
            <strong class="lh-detail-val">${escapeHtml(ev.actorRole || '—')}</strong>
          </div>
          <div class="lh-detail-item lh-detail-span-2">
            <span class="lh-detail-label">Email</span>
            <strong class="lh-detail-val">${escapeHtml(ev.actorEmail || '—')}</strong>
          </div>
          <div class="lh-detail-item lh-detail-span-2">
            <span class="lh-detail-label">Target / Office</span>
            <strong class="lh-detail-val">${escapeHtml(ev.target || '—')}</strong>
          </div>
          <div class="lh-detail-item lh-detail-span-2">
            <span class="lh-detail-label">Details</span>
            <strong class="lh-detail-val">${escapeHtml(ev.details || 'No additional notes recorded.')}</strong>
          </div>
        </div>
        <div class="admin-decision-actions lh-info-actions">
          <span class="gov-readonly-note">Protected read-only record</span>
          <button type="button" id="secLogCloseBtn" class="admin-modal-icon-btn tone-neutral" aria-label="Close" title="Close">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    const close = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('#secLogCloseBtn')?.addEventListener('click', close);
  }

  async function loadSecurityLogs({ silent = false } = {}) {
    if (state.loadingLogs) return;
    state.loadingLogs = true;
    const tbody = document.getElementById('securityLogsBody');
    if (tbody && !state.logs.length && !silent) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Loading live security and activity logs...</td></tr>';
    }
    try {
      const data = await apiJson('/api/pg/admin/security-logs');
      state.logs = Array.isArray(data.events) ? data.events : [];
      state.logCounts = data.counts || {
        total: state.logs.length,
        logins: 0,
        users: 0,
        signatures: 0,
        config: 0,
        alerts: 0,
      };
      renderSecurityLogs();
    } catch (err) {
      if (!silent) notify(err.message || 'Unable to load security logs.', true);
      if (tbody && !state.logs.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Unable to load security logs right now.</td></tr>';
      }
    } finally {
      state.loadingLogs = false;
    }
  }

  function bindEvents() {
    document.getElementById('govAddDeptBtn')?.addEventListener('click', () => openDepartmentModal(-1));

    document.getElementById('adminDepartmentsBody')?.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-gov-edit-dept]');
      if (editBtn) {
        e.stopPropagation();
        openDepartmentModal(Number(editBtn.getAttribute('data-gov-edit-dept')));
        return;
      }
      const toggleBtn = e.target.closest('[data-gov-toggle-dept]');
      if (toggleBtn) {
        e.stopPropagation();
        const idx = Number(toggleBtn.getAttribute('data-gov-toggle-dept'));
        if (!state.departments[idx]) return;
        const next = state.departments.map((d, i) => (i === idx ? { ...d, active: d.active === false } : d));
        await persistDepartments(
          next,
          `${next[idx].code} set to ${next[idx].active ? 'Active' : 'Inactive'}.`
        );
        return;
      }
      const row = e.target.closest('tr[data-dept-idx]');
      if (row) openDepartmentModal(Number(row.getAttribute('data-dept-idx')));
    });

    document.getElementById('ruleHighValuePo')?.addEventListener('input', (e) => {
      const p = document.getElementById('ruleHighValuePoPreview');
      if (p) p.textContent = formatPeso(e.target.value);
    });
    document.getElementById('ruleLargeRealignment')?.addEventListener('input', (e) => {
      const p = document.getElementById('ruleLargeRealignPreview');
      if (p) p.textContent = formatPeso(e.target.value);
    });

    document.getElementById('adminSystemRulesForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = {
        bacMinQuotes: Number(document.getElementById('ruleBacMinQuotes')?.value || 3),
        highValuePoThreshold: Number(document.getElementById('ruleHighValuePo')?.value || 0),
        largeRealignmentThreshold: Number(document.getElementById('ruleLargeRealignment')?.value || 0),
        bottleneckAlertDays: Number(document.getElementById('ruleBottleneckDays')?.value || 3),
        insufficientFundsMode: document.getElementById('ruleFundsMode')?.value === 'warn' ? 'warn' : 'block',
        autoAuditEnabled: Boolean(document.getElementById('ruleAutoAuditEnabled')?.checked),
        policyReference: String(document.getElementById('rulePolicyRef')?.value || '').trim(),
      };
      openConfirmRulesModal(payload);
    });

    document.getElementById('securityLogsSearch')?.addEventListener('input', renderSecurityLogs);
    document.getElementById('refreshSecurityLogsBtn')?.addEventListener('click', () => loadSecurityLogs());
    document.getElementById('refreshGovernanceBtn')?.addEventListener('click', () => loadDepartmentsAndRules());

    document.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-sec-cat]');
      if (!pill) return;
      state.logCategory = pill.getAttribute('data-sec-cat') || 'all';
      renderSecurityLogs();
    });

    document.getElementById('securityLogsBody')?.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-sec-id]');
      if (!row) return;
      const id = row.getAttribute('data-sec-id');
      const ev = state.logs.find((x) => x.id === id);
      if (ev) openSecurityLogModal(ev);
    });
  }

  window.LeyecoAdminGovernance = {
    loadDepartmentsAndRules,
    loadSecurityLogs,
    refreshDeptCounts: renderDepartments,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      setTimeout(() => {
        void loadDepartmentsAndRules({ silent: true });
        void loadSecurityLogs({ silent: true });
      }, 600);
    });
  } else {
    bindEvents();
    setTimeout(() => {
      void loadDepartmentsAndRules({ silent: true });
      void loadSecurityLogs({ silent: true });
    }, 600);
  }
})();
