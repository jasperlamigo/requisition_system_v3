/* ==========================================================================
 * Requisition System Admin — Signatories Config (`config/signatories`) &
 * Read-Only Immutable `approvalHistory` Audit Viewer + Quick Menu
 * 100% Firebase Auth + Cloud Firestore (zero PHP/MySQL, zero quotes/chats)
 * ========================================================================== */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  serverTimestamp,
  onEffectiveAuthStateChanged,
} from '/js/pg-firestore-client.js';

const escapeHtml = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const DEFAULT_SIGNATORIES = {
  budgetOfficer: { name: 'Abraham Mendiola Abarca, Jr.', title: 'Accounting Div. Supervisor/Budget Officer' },
  internalAuditor: { name: 'Renee Aguirre Ong, CPA', title: 'Internal Audit Dept. Manager' },
  generalManager: { name: 'Dr. Allan Lamparaz Laniba, OFS', title: 'General Manager' },
  bacSecretary: { name: 'Engr. Thomas John C. Bureres', title: 'BAC Secretary' },
};

const sigSection = document.getElementById('adminSignatoriesSection');
const auditSection = document.getElementById('adminApprovalAuditSection');
const confirmModal = document.getElementById('adminSigConfirmModal');

let db = null;
let auth = null;
let currentUser = null;
let pendingSigPayload = null;

function notify(msg, isError = false) {
  if (window.LeyecoUserPopover?.notifyBanner) {
    window.LeyecoUserPopover.notifyBanner(msg, isError);
  }
}

// Explicit Back modal buttons
document.addEventListener('click', (e) => {
  const back = e.target.closest('.admin-back-btn[data-close-modal]');
  if (back) document.getElementById(back.dataset.closeModal)?.classList.add('hidden');
});

// Tab switching for Signatories Config & Read-Only Approval History
document.addEventListener('click', (e) => {
  const tab = e.target.closest('.req-top-tab[data-view]');
  if (!tab) return;
  const view = tab.dataset.view;
  const isSig = view === 'signatories-config';
  const isAudit = view === 'approval-audit';
  sigSection?.classList.toggle('hidden', !isSig);
  auditSection?.classList.toggle('hidden', !isAudit);
  if (isSig || isAudit) {
    document.getElementById('pendingUsersView')?.classList.add('hidden');
    document.getElementById('activeUsersView')?.classList.add('hidden');
    document.getElementById('allRequisitionsView')?.classList.add('hidden');
    document.getElementById('historyView')?.classList.add('hidden');
    document.getElementById('sigRequestsView')?.classList.add('hidden');
    document.getElementById('roleRequestsView')?.classList.add('hidden');
    document.querySelectorAll('.req-top-tab[data-view]').forEach((b) => b.classList.toggle('active', b === tab));
    if (isSig) loadSignatories();
    if (isAudit) loadApprovalAuditLogs();
  }
});

function fillSignatoriesForm(cfg) {
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('cfgSigBudgetName', cfg.budgetOfficer?.name || DEFAULT_SIGNATORIES.budgetOfficer.name);
  setVal('cfgSigBudgetTitle', cfg.budgetOfficer?.title || DEFAULT_SIGNATORIES.budgetOfficer.title);
  setVal('cfgSigAuditName', cfg.internalAuditor?.name || DEFAULT_SIGNATORIES.internalAuditor.name);
  setVal('cfgSigAuditTitle', cfg.internalAuditor?.title || DEFAULT_SIGNATORIES.internalAuditor.title);
  setVal('cfgSigGmName', cfg.generalManager?.name || DEFAULT_SIGNATORIES.generalManager.name);
  setVal('cfgSigGmTitle', cfg.generalManager?.title || DEFAULT_SIGNATORIES.generalManager.title);
  setVal('cfgSigBacName', cfg.bacSecretary?.name || DEFAULT_SIGNATORIES.bacSecretary.name);
  setVal('cfgSigBacTitle', cfg.bacSecretary?.title || DEFAULT_SIGNATORIES.bacSecretary.title);
}

async function loadSignatories() {
  if (!db) return;
  const snap = await getDoc(doc(db, 'config', 'signatories')).catch(() => null);
  fillSignatoriesForm(snap?.exists() ? snap.data() : DEFAULT_SIGNATORIES);
}

document.getElementById('cfgSigResetBtn')?.addEventListener('click', () => {
  fillSignatoriesForm(DEFAULT_SIGNATORIES);
  notify('Restored official default signatories in form. Click "Save Signatories" to apply.');
});

document.getElementById('adminSignatoriesForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  pendingSigPayload = {
    budgetOfficer: {
      name: document.getElementById('cfgSigBudgetName')?.value.trim() || DEFAULT_SIGNATORIES.budgetOfficer.name,
      title: document.getElementById('cfgSigBudgetTitle')?.value.trim() || DEFAULT_SIGNATORIES.budgetOfficer.title,
    },
    internalAuditor: {
      name: document.getElementById('cfgSigAuditName')?.value.trim() || DEFAULT_SIGNATORIES.internalAuditor.name,
      title: document.getElementById('cfgSigAuditTitle')?.value.trim() || DEFAULT_SIGNATORIES.internalAuditor.title,
    },
    generalManager: {
      name: document.getElementById('cfgSigGmName')?.value.trim() || DEFAULT_SIGNATORIES.generalManager.name,
      title: document.getElementById('cfgSigGmTitle')?.value.trim() || DEFAULT_SIGNATORIES.generalManager.title,
    },
    bacSecretary: {
      name: document.getElementById('cfgSigBacName')?.value.trim() || DEFAULT_SIGNATORIES.bacSecretary.name,
      title: document.getElementById('cfgSigBacTitle')?.value.trim() || DEFAULT_SIGNATORIES.bacSecretary.title,
    },
  };
  confirmModal?.classList.remove('hidden');
});

document.getElementById('cancelSigConfirmBtn')?.addEventListener('click', () => {
  pendingSigPayload = null;
  confirmModal?.classList.add('hidden');
});

document.getElementById('confirmSaveSigBtn')?.addEventListener('click', async () => {
  if (!db || !currentUser || !pendingSigPayload) return;
  try {
    await setDoc(
      doc(db, 'config', 'signatories'),
      {
        ...pendingSigPayload,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    confirmModal?.classList.add('hidden');
    pendingSigPayload = null;
    notify('Saved official signatories to Firestore config/signatories.');
  } catch (err) {
    notify(`Save failed: ${err.message}`, true);
  }
});

// Read-only approvalHistory audit viewer across PR, AOC, PO, and RR (NO edit/delete, NO quotes/chats)
async function loadApprovalAuditLogs() {
  const tbody = document.getElementById('adminApprovalAuditBody');
  if (!tbody || !db) return;
  tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Loading read-only approval history...</td></tr>';

  const entries = [];
  const sources = [
    { col: 'requisitions', label: 'PR', refKey: 'rf_control_no' },
    { col: 'aocs', label: 'AOC', refKey: 'abstractNo' },
    { col: 'purchase_orders', label: 'PO', refKey: 'poNo' },
    { col: 'receiving_reports', label: 'RR', refKey: 'rrNo' },
  ];

  for (const s of sources) {
    const snap = await getDocs(collection(db, s.col)).catch(() => null);
    snap?.docs.forEach((d) => {
      const data = d.data();
      const ref = data[s.refKey] || data.rfNo || d.id;
      const hist = Array.isArray(data.approvalHistory)
        ? data.approvalHistory
        : Array.isArray(data.approval_history)
          ? data.approval_history
          : [];
      hist.forEach((h) => {
        entries.push({
          docType: s.label,
          ref,
          actor: h.actorUid || h.approverName || h.name || '—',
          role: h.role || '—',
          action: h.action || 'Signed',
          timestamp: h.timestamp || '',
        });
      });
    });
  }

  entries.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  if (!entries.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No approvalHistory entries recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = entries
    .map(
      (e) => `<tr>
        <td><span class="status-pill">${escapeHtml(e.docType)}</span></td>
        <td><strong>${escapeHtml(e.ref)}</strong></td>
        <td>${escapeHtml(e.role)}<div><small>${escapeHtml(String(e.actor).slice(0, 18))}</small></div></td>
        <td>${escapeHtml(e.action)}</td>
        <td><small>${escapeHtml(e.timestamp || '—')}</small></td>
      </tr>`
    )
    .join('');
}

document.getElementById('adminRefreshAuditBtn')?.addEventListener('click', loadApprovalAuditLogs);

async function init() {
  const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  const cfg = await res.json();
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  auth = getAuth(app);
  db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);
  onEffectiveAuthStateChanged(auth, (user) => {
    currentUser = user || null;
  });
}

init().catch((err) => console.warn('Admin config/audit init:', err.message));
