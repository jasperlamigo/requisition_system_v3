/* ==========================================================================
 * Requisition System Auto-Escalation / SLA Monitor (> 3 Business Days)
 * Zero Blaze-plan required: runs cleanly whenever Admin, Approvers, or
 * BAC Secretary opens a portal. Deduplicated per session + Firestore flag.
 * ========================================================================== */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
  onEffectiveAuthStateChanged,
} from '/js/pg-firestore-client.js';

const SLA_BUSINESS_DAYS = 3;
const PENDING_STATUSES = [
  'Pending Dept Head',
  'Pending Stock Check',
  'Pending Funds Check',
  'Pending Pre-Audit',
  'Pending GM Approval',
  'For BAC Canvassing',
  'Open for Canvassing',
];

function toDateObj(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function businessDaysSince(val) {
  const start = toDateObj(val);
  if (!start) return 0;
  const now = new Date();
  let count = 0;
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    const day = cur.getDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}

function renderSlaBanner(overdueList) {
  let banner = document.getElementById('leyecoSlaOverdueBanner');
  if (!overdueList.length) {
    banner?.remove();
    return;
  }
  const container = document.querySelector('main') || document.body;
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'leyecoSlaOverdueBanner';
    banner.className = 'alert-banner error no-print';
    banner.style.cssText = 'margin:0.5rem 0 0.9rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;';
    container.prepend(banner);
  }
  const preview = overdueList
    .slice(0, 4)
    .map((x) => `${x.ref} (${x.status} • ${x.days}d)`)
    .join(' · ');
  const extra = overdueList.length > 4 ? ` +${overdueList.length - 4} more` : '';
  banner.innerHTML = `<div><strong>SLA Alert (&gt;${SLA_BUSINESS_DAYS} business days):</strong> ${preview}${extra}</div>
    <button type="button" id="dismissSlaBannerBtn" class="ghost-3d-btn" style="padding:0.2rem 0.6rem;font-size:0.76rem;">Dismiss</button>`;
  banner.querySelector('#dismissSlaBannerBtn')?.addEventListener('click', () => banner.remove());
}

async function runSlaCheck() {
  const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  const cfg = await res.json();
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  const auth = getAuth(app);
  const db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);

  onEffectiveAuthStateChanged(auth, async (user) => {
    if (!user) return;
    const seenKey = new Set();
    const overdue = [];

    try {
      const validQueryStatuses = PENDING_STATUSES.filter((s) => s !== 'Open for Canvassing');
      const snap = await getDocs(
        query(collection(db, 'requisitions'), where('status', 'in', validQueryStatuses))
      );
      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const st = String(d.status || '').trim();
        if (!PENDING_STATUSES.includes(st)) return;
        const refDate = d.updatedAt || d.submittedAt || d.createdAt || d.date;
        const days = businessDaysSince(refDate);
        if (days > SLA_BUSINESS_DAYS) {
          overdue.push({
            id: docSnap.id,
            ref: d.rf_control_no || d.rfNo || docSnap.id,
            status: st,
            days,
          });
        }
      });

      const poSnap = await getDocs(
        query(collection(db, 'purchase_orders'), where('status', 'in', ['Pending Supplier Conforme', 'For Delivery']))
      ).catch(() => null);
      poSnap?.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const days = businessDaysSince(d.updatedAt || d.createdAt);
        if (days > SLA_BUSINESS_DAYS) {
          overdue.push({
            id: docSnap.id,
            ref: d.poNo || docSnap.id,
            status: d.status,
            days,
          });
        }
      });
    } catch {
      return;
    }

    renderSlaBanner(overdue);

    // Send deduplicated Admin SLA alert (max 1 per ref/status per browser run)
    for (const item of overdue) {
      const key = `${item.ref}_${item.status}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      await addDoc(collection(db, 'notifications'), {
        numericId: Date.now() + Math.floor(Math.random() * 1000),
        targetRole: 'Admin',
        title: `SLA Overdue (${item.days}d): ${item.ref}`,
        message: `${item.ref} has been stuck in "${item.status}" for ${item.days} business days.`,
        type: 'sla_alert',
        ref: item.ref,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});
    }
  });
}

window.LeyecoSlaMonitor = { businessDaysSince, runSlaCheck };
runSlaCheck().catch(() => {});
