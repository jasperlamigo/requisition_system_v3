import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  arrayUnion,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  onEffectiveAuthStateChanged,
} from '/js/pg-firestore-client.js';
import {
  getStorage,
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from '/js/pg-firestore-client.js';

const escapeHtml = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const formatPeso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatChatTime = (ts) => {
  try {
    if (!ts) return '';
    const d = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

const formatDateShort = (ts) => {
  try {
    if (!ts) return '—';
    const d = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    return d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return String(ts || '—');
  }
};

const computePoTotal = (po) => {
  const direct = Number(po?.grandTotal ?? po?.totalAmount ?? po?.total ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const items = Array.isArray(po?.items) ? po.items : [];
  return items.reduce((sum, it) => {
    const qty = Number(it.qty ?? it.quantity ?? 0);
    const price = Number(it.unitPrice ?? it.est_unit_cost ?? it.unit_cost ?? 0);
    const line = Number(it.total ?? it.amount ?? 0);
    return sum + (line > 0 ? line : Math.max(0, qty) * Math.max(0, price));
  }, 0);
};

const isRfqClosed = (rfq) => {
  const st = String(rfq?.status || '').toLowerCase();
  return st.includes('closed') || st.includes('awarded') || st.includes('completed') || st.includes('cancel');
};

const isPoCompletedOrClosed = (po) => {
  const st = String(po?.status || '').toLowerCase();
  if (st.includes('partial')) return false;
  return (
    st.includes('completed') ||
    st.includes('ready for payment') ||
    st.includes('paid') ||
    st.includes('cancel') ||
    (st.includes('delivered') && !st.includes('for delivery'))
  );
};

const isPoAwaitingConforme = (po) => {
  if (isPoCompletedOrClosed(po)) return false;
  const st = String(po?.status || '').toLowerCase();
  if (st === 'pending supplier conforme' || st === 'po issued') return true;
  return !po?.conforme && !st.includes('for delivery') && !st.includes('dispatch') && !st.includes('partial');
};

const isPoActiveDelivery = (po) => {
  if (isPoCompletedOrClosed(po)) return false;
  if (isPoAwaitingConforme(po)) return false;
  return true;
};

const getStatusClass = (status) => {
  const s = String(status || '').toLowerCase();
  if (s.includes('submit') || s.includes('revis') || s.includes('complet') || s.includes('confirm') || s.includes('award') || s.includes('paid') || s.includes('ready for payment')) {
    return 'supplier-status-success';
  }
  if (s.includes('pending') || s.includes('draft') || s.includes('issued') || s.includes('for delivery') || s.includes('dispatch') || s.includes('partial') || s.includes('transit')) {
    return 'supplier-status-warn';
  }
  if (s.includes('closed') || s.includes('cancel')) {
    return 'supplier-status-closed';
  }
  return '';
};

// DOM References
const bannerEl = document.getElementById('supplierBanner');
const topNavBar = document.getElementById('supplierTopNavBar');

// Badges
const rfqCountBadge = document.getElementById('supplierRfqCountBadge');
const poCountBadge = document.getElementById('supplierPoCountBadge');
const deliveriesCountBadge = document.getElementById('supplierDeliveriesCountBadge');
const historyCountBadge = document.getElementById('supplierHistoryCountBadge');
const profileStatusBadge = document.getElementById('supplierProfileStatusBadge');

// Sections
const listSection = document.getElementById('supplierRfqListSection');
const detailSection = document.getElementById('supplierRfqDetailSection');
const poSection = document.getElementById('supplierPoConformeSection');
const deliveriesSection = document.getElementById('supplierDeliveriesSection');
const historySection = document.getElementById('supplierHistorySection');
const profileSection = document.getElementById('supplierProfileSection');

// Tab 1: RFQs
const rfqBody = document.getElementById('supplierRfqBody');
const rfqSearch = document.getElementById('supplierRfqSearch');
const backBtn = document.getElementById('supplierBackToListBtn');
const detailTitle = document.getElementById('supplierDetailTitle');
const detailMeta = document.getElementById('supplierDetailMeta');
const quoteForm = document.getElementById('supplierQuoteForm');
const quoteItemsBody = document.getElementById('supplierQuoteItemsBody');
const quoteStatusBadge = document.getElementById('supplierQuoteStatusBadge');
const quoteGrandTotal = document.getElementById('supplierQuoteGrandTotal');
const quoteAttachmentInput = document.getElementById('supplierQuoteAttachment');
const attachmentFilenameEl = document.getElementById('supplierAttachmentFilename');
const attachmentInfo = document.getElementById('supplierAttachmentInfo');
const saveDraftBtn = document.getElementById('supplierSaveDraftQuoteBtn');
const submitQuoteBtn = document.getElementById('supplierSubmitQuoteBtn');
const chatMessagesEl = document.getElementById('supplierChatMessages');
const chatForm = document.getElementById('supplierChatForm');
const chatInput = document.getElementById('supplierChatInput');
const chatUnreadBadge = document.getElementById('supplierChatUnreadBadge');

// Tab 2: PO Conforme
const poConformeBody = document.getElementById('supplierPoConformeBody');
const poSearch = document.getElementById('supplierPoSearch');
const conformeModal = document.getElementById('supplierConformeModal');
const conformeForm = document.getElementById('supplierConformeForm');
const conformeTitle = document.getElementById('supplierConformeTitle');
const closeConformeModalBtn = document.getElementById('supplierCloseConformeModalBtn');
const cancelConformeBtn = document.getElementById('supplierCancelConformeBtn');

// Tab 3: Deliveries
const deliveriesBody = document.getElementById('supplierDeliveriesBody');
const deliverySearch = document.getElementById('supplierDeliverySearch');
const dispatchModal = document.getElementById('supplierDispatchModal');
const dispatchForm = document.getElementById('supplierDispatchForm');
const dispatchTitle = document.getElementById('supplierDispatchTitle');
const closeDispatchModalBtn = document.getElementById('supplierCloseDispatchModalBtn');
const cancelDispatchBtn = document.getElementById('supplierCancelDispatchBtn');
const drFileInput = document.getElementById('supplierDrFile');
const drFilenameEl = document.getElementById('supplierDrFilename');

// Tab 4: History
const historyBody = document.getElementById('supplierHistoryBody');
const historySearch = document.getElementById('supplierHistorySearch');
const historyFilter = document.getElementById('supplierHistoryFilter');
const historyModal = document.getElementById('supplierHistoryModal');
const historyModalTitle = document.getElementById('supplierHistoryModalTitle');
const historyModalBody = document.getElementById('supplierHistoryModalBody');
const closeHistoryModalBtn = document.getElementById('supplierCloseHistoryModalBtn');
const closeHistoryFooterBtn = document.getElementById('supplierCloseHistoryFooterBtn');

// Tab 5: Company Profile
const profileForm = document.getElementById('supplierProfileForm');
const profileEmailDisplay = document.getElementById('supplierProfileEmailDisplay');
const profileUidDisplay = document.getElementById('supplierProfileUidDisplay');
const profileUpdatedDisplay = document.getElementById('supplierProfileUpdatedDisplay');
const accreditationPill = document.getElementById('supplierAccreditationPill');
const profDocUpload = document.getElementById('supProfDocUpload');
const profDocFilename = document.getElementById('supProfDocFilename');
const profDocLink = document.getElementById('supProfDocLink');
const profSaveBtn = document.getElementById('supProfSaveBtn');

// State
let db = null;
let storage = null;
let auth = null;
let currentUser = null;
let activeView = 'supplier-rfqs';
let invitedRfqs = [];
let activeRfq = null;
let activeQuote = null;
let chatUnsub = null;
let winningPos = [];
let activeConformePo = null;
let activeDispatchPo = null;
let supplierProfileDocId = null;
let supplierProfileData = null;
let historyRecordMap = new Map();

function notify(msg, isError = false) {
  if (window.LeyecoUserPopover?.notifyBanner) {
    window.LeyecoUserPopover.notifyBanner(msg, isError);
    return;
  }
  if (!bannerEl) return;
  bannerEl.textContent = msg;
  bannerEl.classList.remove('hidden', 'error');
  if (isError) bannerEl.classList.add('error');
}

function setSupplierView(view) {
  activeView = view;
  topNavBar?.querySelectorAll('.req-top-tab').forEach((tab) => {
    const isMatch = tab.dataset.view === view;
    tab.classList.toggle('active', isMatch);
    tab.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });

  listSection?.classList.add('hidden');
  detailSection?.classList.add('hidden');
  poSection?.classList.add('hidden');
  deliveriesSection?.classList.add('hidden');
  historySection?.classList.add('hidden');
  profileSection?.classList.add('hidden');

  if (view === 'supplier-pos') {
    poSection?.classList.remove('hidden');
  } else if (view === 'supplier-deliveries') {
    deliveriesSection?.classList.remove('hidden');
  } else if (view === 'supplier-history') {
    historySection?.classList.remove('hidden');
  } else if (view === 'supplier-profile') {
    profileSection?.classList.remove('hidden');
  } else {
    if (activeRfq) {
      detailSection?.classList.remove('hidden');
    } else {
      listSection?.classList.remove('hidden');
    }
  }
}

topNavBar?.addEventListener('click', (e) => {
  const tab = e.target.closest('.req-top-tab[data-view]');
  if (!tab) return;
  setSupplierView(tab.dataset.view);
});

// Modal Close Helpers
function closeConformeModal() {
  conformeModal?.classList.add('hidden');
  activeConformePo = null;
}

function closeDispatchModal() {
  dispatchModal?.classList.add('hidden');
  activeDispatchPo = null;
}

function closeHistoryModal() {
  historyModal?.classList.add('hidden');
}

closeConformeModalBtn?.addEventListener('click', closeConformeModal);
cancelConformeBtn?.addEventListener('click', closeConformeModal);
conformeModal?.addEventListener('click', (e) => {
  if (e.target === conformeModal) closeConformeModal();
});

closeDispatchModalBtn?.addEventListener('click', closeDispatchModal);
cancelDispatchBtn?.addEventListener('click', closeDispatchModal);
dispatchModal?.addEventListener('click', (e) => {
  if (e.target === dispatchModal) closeDispatchModal();
});

closeHistoryModalBtn?.addEventListener('click', closeHistoryModal);
closeHistoryFooterBtn?.addEventListener('click', closeHistoryModal);
historyModal?.addEventListener('click', (e) => {
  if (e.target === historyModal) closeHistoryModal();
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (conformeModal && !conformeModal.classList.contains('hidden')) closeConformeModal();
  if (dispatchModal && !dispatchModal.classList.contains('hidden')) closeDispatchModal();
  if (historyModal && !historyModal.classList.contains('hidden')) closeHistoryModal();
});

quoteAttachmentInput?.addEventListener('change', () => {
  const file = quoteAttachmentInput.files?.[0];
  if (attachmentFilenameEl) attachmentFilenameEl.textContent = file ? file.name : 'No file chosen';
});

drFileInput?.addEventListener('change', () => {
  const file = drFileInput.files?.[0];
  if (drFilenameEl) drFilenameEl.textContent = file ? file.name : 'No file chosen';
});

profDocUpload?.addEventListener('change', () => {
  const file = profDocUpload.files?.[0];
  if (profDocFilename) profDocFilename.textContent = file ? file.name : 'No file chosen';
});

async function initFirebase() {
  const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  const cfg = await res.json();
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  auth = getAuth(app);
  db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);
  storage = getStorage(app);

  onEffectiveAuthStateChanged(auth, async (user) => {
    if (!user) {
      if (rfqBody) {
        rfqBody.innerHTML = `<tr class="friendly-empty-row"><td colspan="6" class="empty-cell">
          <div class="supplier-empty-state">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
            <strong>Sign in required</strong>
            <span>Please sign in with your Supplier account to access invited RFQs, Purchase Orders, Deliveries, History, and Company Profile.</span>
          </div>
        </td></tr>`;
      }
      return;
    }
    currentUser = user;
    if (profileEmailDisplay) profileEmailDisplay.textContent = user.email || '—';
    if (profileUidDisplay) profileUidDisplay.textContent = user.uid || '—';

    loadInvitedRfqs();
    loadWinningPos();
    loadSupplierProfile();
  });
}

/* ==========================================================================
 * Live Cloud Listeners
 * ========================================================================== */
function loadWinningPos() {
  if (!db || !currentUser) return;
  const q = query(collection(db, 'purchase_orders'), where('winnerUid', '==', currentUser.uid));
  onSnapshot(
    q,
    (snap) => {
      winningPos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAllPoViews();
    },
    (err) => console.warn('Supplier PO listener:', err.message)
  );
}

function loadInvitedRfqs() {
  if (!db || !currentUser) return;
  const q = query(collection(db, 'rfqs'), where('invitedSupplierIds', 'array-contains', currentUser.uid));
  onSnapshot(
    q,
    (snap) => {
      invitedRfqs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderRfqList();
      renderHistoryList();
    },
    (err) => notify(`Unable to load invited RFQs: ${err.message}`, true)
  );
}

function loadSupplierProfile() {
  if (!db || !currentUser) return;
  const q = query(collection(db, 'suppliers'), where('linkedUids', 'array-contains', currentUser.uid));
  onSnapshot(
    q,
    async (snap) => {
      if (!snap.empty) {
        const first = snap.docs[0];
        supplierProfileDocId = first.id;
        supplierProfileData = { id: first.id, ...first.data() };
        populateProfileForm(supplierProfileData);
        return;
      }
      // Fallback: check direct doc keyed by UID
      const directSnap = await getDoc(doc(db, 'suppliers', currentUser.uid)).catch(() => null);
      if (directSnap?.exists()) {
        supplierProfileDocId = directSnap.id;
        supplierProfileData = { id: directSnap.id, ...directSnap.data() };
        populateProfileForm(supplierProfileData);
      } else {
        supplierProfileDocId = currentUser.uid;
        populateProfileForm({
          businessName: document.body.dataset.userName || currentUser.displayName || '',
          contactPerson: document.body.dataset.userName || currentUser.displayName || '',
          contactEmail: currentUser.email || '',
          accreditationStatus: 'Accredited',
        });
      }
    },
    (err) => console.warn('Supplier profile listener:', err.message)
  );
}

function renderAllPoViews() {
  renderWinningPos();
  renderDeliveriesList();
  renderHistoryList();
}

/* ==========================================================================
 * TAB 1: Invited RFQs (Open / Active Only)
 * ========================================================================== */
function renderRfqList() {
  if (!rfqBody) return;
  const activeRfqs = invitedRfqs.filter((r) => !isRfqClosed(r));
  if (rfqCountBadge) rfqCountBadge.textContent = String(activeRfqs.length);

  const term = (rfqSearch?.value || '').trim().toLowerCase();
  const rows = activeRfqs.filter(
    (r) =>
      !term ||
      String(r.rfNo || '').toLowerCase().includes(term) ||
      String(r.canvassProposalNo || '').toLowerCase().includes(term) ||
      String(r.fundSource || '').toLowerCase().includes(term)
  );

  if (!rows.length) {
    const emptyTitle = term ? 'No matching active RFQs found' : 'No active invited RFQs right now';
    const emptySub = term
      ? 'Try clearing your search or checking closed RFQs under the History tab.'
      : 'When the BAC Secretary invites your account to quote on a new requisition, it will appear here in real time.';
    rfqBody.innerHTML = `<tr class="friendly-empty-row"><td colspan="6" class="empty-cell">
      <div class="supplier-empty-state">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"></polyline><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path></svg>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptySub)}</span>
      </div>
    </td></tr>`;
    return;
  }

  rfqBody.innerHTML = rows
    .map((r) => {
      const myStatus = r.supplierStatuses?.[currentUser.uid] || 'Invited';
      const rfqStatusCls = getStatusClass(r.status || 'Open');
      const myStatusCls = getStatusClass(myStatus);
      return `<tr data-rfq-row="${escapeHtml(r.id)}">
        <td><strong>${escapeHtml(r.canvassProposalNo || r.id)}</strong><div><small>${escapeHtml(r.rfNo || '')}</small></div></td>
        <td>${escapeHtml(r.fundSource || 'General Fund (OPEX)')}<div><small>${escapeHtml(r.venue || 'Main Office')}</small></div></td>
        <td><small>Open: ${escapeHtml(r.openingDate || '—')}<br>Due: ${escapeHtml(r.deadline || '—')}</small></td>
        <td><span class="status-pill ${rfqStatusCls}">${escapeHtml(r.status || 'Open')}</span></td>
        <td><span class="status-pill ${myStatusCls}">${escapeHtml(myStatus)}</span></td>
        <td><button type="button" class="primary-3d-btn supplier-submit-btn" data-open-rfq="${escapeHtml(r.id)}">Open RFQ</button></td>
      </tr>`;
    })
    .join('');
}

rfqSearch?.addEventListener('input', renderRfqList);
rfqBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-rfq]');
  const row = e.target.closest('tr[data-rfq-row]');
  const targetId = btn?.dataset.openRfq || row?.dataset.rfqRow;
  if (!targetId) return;
  const target = invitedRfqs.find((r) => r.id === targetId);
  if (target) openRfqWorkspace(target);
});

backBtn?.addEventListener('click', () => {
  if (chatUnsub) {
    chatUnsub();
    chatUnsub = null;
  }
  activeRfq = null;
  activeQuote = null;
  setSupplierView('supplier-rfqs');
});

async function openRfqWorkspace(rfq) {
  activeRfq = rfq;
  listSection?.classList.add('hidden');
  poSection?.classList.add('hidden');
  deliveriesSection?.classList.add('hidden');
  historySection?.classList.add('hidden');
  profileSection?.classList.add('hidden');
  detailSection?.classList.remove('hidden');

  detailTitle.textContent = `${rfq.canvassProposalNo || rfq.id}${rfq.rfNo ? ` — ${rfq.rfNo}` : ''}`;
  detailMeta.textContent = `Fund: ${rfq.fundSource || 'General Fund (OPEX)'} · Venue: ${rfq.venue || 'Main Office'} · Deadline: ${rfq.deadline || '—'} · Status: ${rfq.status || 'Open'}`;

  if (quoteAttachmentInput) quoteAttachmentInput.value = '';
  if (attachmentFilenameEl) attachmentFilenameEl.textContent = 'No file chosen';

  const quoteId = `${rfq.id}_${currentUser.uid}`;
  const quoteSnap = await getDoc(doc(db, 'rfq_quotes', quoteId)).catch(() => null);
  activeQuote = quoteSnap?.exists() ? { id: quoteSnap.id, ...quoteSnap.data() } : null;

  const isClosed = isRfqClosed(rfq);
  const currentStatus = activeQuote?.status || 'Draft';
  quoteStatusBadge.textContent = currentStatus;
  quoteStatusBadge.className = `status-pill ${getStatusClass(currentStatus)}`;
  attachmentInfo.innerHTML = activeQuote?.attachmentUrl
    ? `Uploaded: <a href="${escapeHtml(activeQuote.attachmentUrl)}" target="_blank" rel="noopener noreferrer">View PDF / Quote</a>`
    : '';

  const baseItems = Array.isArray(rfq.itemSnapshot) ? rfq.itemSnapshot : [];
  quoteItemsBody.innerHTML = baseItems
    .map((it, idx) => {
      const saved = activeQuote?.items?.[idx] || {};
      const qty = Number(it.qty || 1);
      const unitPrice = saved.unitPrice !== undefined ? Number(saved.unitPrice) : 0;
      const amount = qty * unitPrice;
      return `<tr data-quote-row="${idx}" data-qty="${qty}">
        <td><strong>${escapeHtml(it.description || '')}</strong><div><small>${escapeHtml(it.unit || '')}</small></div></td>
        <td class="num-col">${qty}</td>
        <td><input type="number" class="q-price" min="0" step="0.01" value="${unitPrice.toFixed(2)}" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="text" class="q-brand" value="${escapeHtml(saved.brand || '')}" placeholder="Brand" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="number" class="q-days" min="0" value="${Number(saved.deliveryDays || 0)}" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="text" class="q-notes" value="${escapeHtml(saved.notes || '')}" placeholder="Notes" ${isClosed ? 'disabled' : ''} /></td>
        <td class="q-amount num-col"><strong>${formatPeso(amount)}</strong></td>
      </tr>`;
    })
    .join('');

  saveDraftBtn.disabled = isClosed;
  submitQuoteBtn.disabled = isClosed;
  recalcQuoteTotal();

  if (!activeQuote && !isClosed) {
    await setDoc(
      doc(db, 'rfq_quotes', quoteId),
      {
        rfqId: rfq.id,
        supplierId: currentUser.uid,
        submittedByUid: currentUser.uid,
        supplierEmail: currentUser.email || '',
        status: 'Draft',
        viewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        items: [],
      },
      { merge: true }
    ).catch(() => {});
  }

  subscribePrivateChat(rfq.id, currentUser.uid);
}

function recalcQuoteTotal() {
  let total = 0;
  quoteItemsBody?.querySelectorAll('tr[data-quote-row]').forEach((row) => {
    const qty = Number(row.dataset.qty || 1);
    const price = Number(row.querySelector('.q-price')?.value || 0);
    const amt = Math.max(0, qty) * Math.max(0, price);
    total += amt;
    const cell = row.querySelector('.q-amount strong');
    if (cell) cell.textContent = formatPeso(amt);
  });
  if (quoteGrandTotal) quoteGrandTotal.textContent = formatPeso(total);
  return total;
}

quoteItemsBody?.addEventListener('input', recalcQuoteTotal);

async function saveQuote(nextStatus) {
  if (!activeRfq || !currentUser || !db) return;
  const items = [];
  quoteItemsBody?.querySelectorAll('tr[data-quote-row]').forEach((row) => {
    const idx = Number(row.dataset.quoteRow);
    const base = activeRfq.itemSnapshot?.[idx] || {};
    const qty = Number(row.dataset.qty || 1);
    const unitPrice = Number(row.querySelector('.q-price')?.value || 0);
    items.push({
      description: base.description || '',
      unit: base.unit || '',
      qty,
      unitPrice,
      brand: row.querySelector('.q-brand')?.value.trim() || '',
      deliveryDays: Number(row.querySelector('.q-days')?.value || 0),
      notes: row.querySelector('.q-notes')?.value.trim() || '',
      amount: Math.max(0, qty) * Math.max(0, unitPrice),
    });
  });

  let attachmentUrl = activeQuote?.attachmentUrl || '';
  const file = quoteAttachmentInput?.files?.[0];
  if (file && storage) {
    const fileRef = storageRef(storage, `rfq_quotes/${activeRfq.id}/${currentUser.uid}_${Date.now()}_${file.name}`);
    await uploadBytes(fileRef, file);
    attachmentUrl = await getDownloadURL(fileRef);
  }

  const finalStatus =
    nextStatus === 'Submitted' && activeQuote?.status === 'Submitted' ? 'Revised' : nextStatus;
  const quoteId = `${activeRfq.id}_${currentUser.uid}`;
  await setDoc(
    doc(db, 'rfq_quotes', quoteId),
    {
      rfqId: activeRfq.id,
      rfNo: activeRfq.rfNo || '',
      supplierId: currentUser.uid,
      submittedByUid: currentUser.uid,
      supplierEmail: currentUser.email || '',
      items,
      totalAmount: recalcQuoteTotal(),
      attachmentUrl,
      status: finalStatus,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await addDoc(collection(db, 'notifications'), {
    numericId: Date.now(),
    targetRole: 'BAC Secretary',
    title: `Quote ${finalStatus}: ${activeRfq.rfNo || activeRfq.id}`,
    message: `Supplier (${currentUser.email || currentUser.uid}) ${finalStatus.toLowerCase()} a sealed quotation.`,
    type: 'aoc',
    ref: activeRfq.rfNo || activeRfq.id,
    read: false,
    createdAt: serverTimestamp(),
  }).catch(() => {});

  activeQuote = { ...(activeQuote || {}), status: finalStatus, attachmentUrl, items };
  quoteStatusBadge.textContent = finalStatus;
  quoteStatusBadge.className = `status-pill ${getStatusClass(finalStatus)}`;
  if (attachmentUrl) {
    attachmentInfo.innerHTML = `Uploaded: <a href="${escapeHtml(attachmentUrl)}" target="_blank" rel="noopener noreferrer">View PDF / Quote</a>`;
  }
  notify(`Quotation saved (${finalStatus}) to Cloud Database.`);
}

saveDraftBtn?.addEventListener('click', () => saveQuote('Draft').catch((e) => notify(e.message, true)));
quoteForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  saveQuote('Submitted').catch((err) => notify(err.message, true));
});

function subscribePrivateChat(rfqId, supplierUid) {
  if (chatUnsub) chatUnsub();
  const threadId = `${rfqId}_${supplierUid}`;
  const msgQ = query(collection(db, 'rfq_messages', threadId, 'messages'), orderBy('createdAt', 'asc'));
  chatUnsub = onSnapshot(msgQ, (snap) => {
    const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!msgs.length) {
      chatMessagesEl.innerHTML = '<div class="panel-hint" style="text-align:center;margin:auto;padding:1rem;">No messages yet. Start a private 1-on-1 inquiry with the BAC Secretary.</div>';
      chatUnreadBadge?.classList.add('hidden');
      return;
    }
    const bacMsgCount = msgs.filter((m) => m.senderUid !== currentUser.uid).length;
    if (chatUnreadBadge) {
      chatUnreadBadge.textContent = String(bacMsgCount);
      chatUnreadBadge.classList.toggle('hidden', bacMsgCount === 0);
    }
    chatMessagesEl.innerHTML = msgs
      .map((m) => {
        const mine = m.senderUid === currentUser.uid;
        const t = formatChatTime(m.createdAt);
        const senderLabel = m.senderRole || (mine ? 'Supplier' : 'BAC Secretary');
        return `<div class="rfq-chat-bubble ${mine ? 'is-mine' : 'is-other'}">
          <div>${escapeHtml(m.text || '')}</div>
          <small>${escapeHtml(senderLabel)}${t ? ` · ${escapeHtml(t)}` : ''}</small>
        </div>`;
      })
      .join('');
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  });
}

chatForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeRfq || !currentUser || !db) return;
  const text = (chatInput?.value || '').trim();
  if (!text) return;
  const threadId = `${activeRfq.id}_${currentUser.uid}`;
  await addDoc(collection(db, 'rfq_messages', threadId, 'messages'), {
    rfqId: activeRfq.id,
    supplierUid: currentUser.uid,
    senderUid: currentUser.uid,
    senderRole: 'Supplier',
    text,
    createdAt: serverTimestamp(),
  });
  await addDoc(collection(db, 'notifications'), {
    numericId: Date.now(),
    targetRole: 'BAC Secretary',
    title: `Private RFQ Message: ${activeRfq.rfNo || activeRfq.id}`,
    message: `New private message from supplier (${currentUser.email || currentUser.uid}).`,
    type: 'info',
    ref: activeRfq.rfNo || activeRfq.id,
    read: false,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  chatInput.value = '';
});

/* ==========================================================================
 * TAB 2: PO Conforme (Awaiting Supplier Conforme Signature)
 * ========================================================================== */
function renderWinningPos() {
  if (!poConformeBody) return;
  const awaitingPos = winningPos.filter((po) => isPoAwaitingConforme(po));
  if (poCountBadge) poCountBadge.textContent = String(awaitingPos.length);

  const term = (poSearch?.value || '').trim().toLowerCase();
  const rows = awaitingPos.filter(
    (po) =>
      !term ||
      String(po.poNo || po.id || '').toLowerCase().includes(term) ||
      String(po.reqNo || po.rfNo || '').toLowerCase().includes(term)
  );

  if (!rows.length) {
    const emptyTitle = term ? 'No matching Purchase Orders found' : 'No Purchase Orders awaiting Conforme';
    const emptySub = term
      ? 'Try clearing your search or check the Deliveries and History tabs.'
      : 'Once LEYECO III awards a Purchase Order to your account, it will appear here for digital Conforme signing.';
    poConformeBody.innerHTML = `<tr class="friendly-empty-row"><td colspan="6" class="empty-cell">
      <div class="supplier-empty-state">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><polyline points="9 15 11 17 15 13"></polyline></svg>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptySub)}</span>
      </div>
    </td></tr>`;
    return;
  }

  poConformeBody.innerHTML = rows
    .map((po) => {
      const statusCls = getStatusClass(po.status);
      const deliveryAddr = po.deliveryPlace || po.deliveryAddress || po.venue || 'LEYECO III Main Office, Tunga, Leyte';
      const total = computePoTotal(po);
      return `<tr>
        <td><strong>${escapeHtml(po.poNo || po.id)}</strong></td>
        <td>${escapeHtml(po.reqNo || po.rfNo || '—')}</td>
        <td><small>${escapeHtml(deliveryAddr)}</small></td>
        <td class="num-col"><strong>${formatPeso(total)}</strong></td>
        <td><span class="status-pill ${statusCls}">${escapeHtml(po.status || 'PO Issued')}</span></td>
        <td><button type="button" class="primary-3d-btn supplier-confirm-emerald-btn" data-open-conforme="${escapeHtml(po.id)}">Sign Conforme</button></td>
      </tr>`;
    })
    .join('');
}

poSearch?.addEventListener('input', renderWinningPos);

poConformeBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-conforme]');
  if (!btn) return;
  const po = winningPos.find((p) => p.id === btn.dataset.openConforme);
  if (!po) return;
  activeConformePo = po;
  if (conformeTitle) conformeTitle.textContent = `Confirm PO Conforme — ${po.poNo || po.id}`;
  const nameInput = document.getElementById('supplierConformeName');
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = supplierProfileData?.contactPerson || document.body.dataset.userName || currentUser?.displayName || '';
  }
  conformeModal?.classList.remove('hidden');
});

const conformeCanvas = document.getElementById('supplierConformeCanvas');
const clearConformeSigBtn = document.getElementById('supplierClearConformeSigBtn');
let conformeSigDrawn = false;
if (conformeCanvas) {
  const cCtx = conformeCanvas.getContext('2d');
  cCtx.strokeStyle = '#0f172a';
  cCtx.lineWidth = 2.2;
  cCtx.lineCap = 'round';
  let cDraw = false;
  const cPos = (ev) => {
    const r = conformeCanvas.getBoundingClientRect();
    const p = ev.touches ? ev.touches[0] : ev;
    return {
      x: ((p.clientX - r.left) / r.width) * conformeCanvas.width,
      y: ((p.clientY - r.top) / r.height) * conformeCanvas.height,
    };
  };
  conformeCanvas.addEventListener('pointerdown', (ev) => {
    cDraw = true;
    conformeSigDrawn = true;
    const p = cPos(ev);
    cCtx.beginPath();
    cCtx.moveTo(p.x, p.y);
  });
  conformeCanvas.addEventListener('pointermove', (ev) => {
    if (!cDraw) return;
    const p = cPos(ev);
    cCtx.lineTo(p.x, p.y);
    cCtx.stroke();
  });
  window.addEventListener('pointerup', () => {
    cDraw = false;
  });
  clearConformeSigBtn?.addEventListener('click', () => {
    cCtx.clearRect(0, 0, conformeCanvas.width, conformeCanvas.height);
    conformeSigDrawn = false;
  });
}

conformeForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeConformePo || !db || !currentUser) return;
  const submitBtn = conformeForm.querySelector('[type="submit"]');
  if (submitBtn?.disabled) return;
  const conformeName = document.getElementById('supplierConformeName')?.value.trim() || '';
  const expectedDeliveryDate = document.getElementById('supplierExpectedDelivery')?.value || '';
  if (!conformeName || !expectedDeliveryDate) return;

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.classList.add('is-loading');
  }
  try {
    let conformeSignature = '';
    if (conformeSigDrawn && conformeCanvas) {
      conformeSignature = conformeCanvas.toDataURL('image/png');
    } else {
      conformeSignature =
        (typeof window.LeyecoUserPopover?.getSavedOfficialSignature === 'function'
          ? window.LeyecoUserPopover.getSavedOfficialSignature('Supplier')
          : '') || '';
      if (!conformeSignature) {
        const uSnap = await getDoc(doc(db, 'users', currentUser.uid)).catch(() => null);
        const u = uSnap?.exists() ? uSnap.data() : {};
        conformeSignature = u.signatureUrl || u.signature_data_url || u.specimenSignature || '';
      }
    }
    if (!conformeSignature && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
      const sigRes = await window.LeyecoUserPopover.obtainActionSignature({ title: 'Supplier Conforme Signature' }).catch(() => null);
      conformeSignature = typeof sigRes === 'string' ? sigRes : sigRes?.dataUrl || sigRes?.url || '';
    }
    if (!conformeSignature) {
      notify('Mandatory Signature Gate: Please draw your digital signature above before confirming PO Conforme.', true);
      return;
    }

    const signedPoRef = activeConformePo.poNo || activeConformePo.id;
    await updateDoc(doc(db, 'purchase_orders', activeConformePo.id), {
      conforme: true,
      conformeName,
      conformeSignature,
      conformeDate: new Date().toISOString().slice(0, 10),
      expectedDeliveryDate,
      status: 'For Delivery',
      approvalHistory: arrayUnion({
        actorUid: currentUser.uid,
        role: 'supplier',
        action: 'Supplier Conforme Signed -> For Delivery',
        signatureRef: conformeSignature,
        timestamp: new Date().toISOString(),
      }),
      updatedAt: serverTimestamp(),
    });
    Promise.all([
      addDoc(collection(db, 'notifications'), {
        numericId: Date.now(),
        targetRole: 'BAC Secretary',
        title: `PO Conforme Signed: ${signedPoRef}`,
        message: `${conformeName} confirmed PO Conforme (Expected delivery: ${expectedDeliveryDate}). Status: For Delivery.`,
        type: 'delivery',
        ref: activeConformePo.poNo || activeConformePo.reqNo || '',
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {}),
      addDoc(collection(db, 'notifications'), {
        numericId: Date.now() + 1,
        targetRole: 'Warehouse Section Head',
        title: `For Delivery: ${signedPoRef}`,
        message: `Supplier ${conformeName} confirmed delivery expected on ${expectedDeliveryDate}. Ready in PO Receiving queue.`,
        type: 'delivery',
        ref: activeConformePo.poNo || activeConformePo.reqNo || '',
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {}),
    ]).catch(() => {});
    conformeForm.reset();
    if (conformeCanvas) {
      const ctx = conformeCanvas.getContext('2d');
      ctx?.clearRect(0, 0, conformeCanvas.width, conformeCanvas.height);
    }
    conformeSigDrawn = false;
    closeConformeModal();
    notify(`PO Conforme confirmed for ${signedPoRef}. Moved automatically to Deliveries.`);
  } catch (err) {
    notify(err?.message || 'Failed to confirm PO Conforme.', true);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.classList.remove('is-loading');
    }
  }
});

/* ==========================================================================
 * TAB 3: Active Deliveries & Dispatch (Strictly Ongoing Deliveries Only)
 * ========================================================================== */
function renderDeliveriesList() {
  if (!deliveriesBody) return;
  const activeDeliveries = winningPos.filter((po) => isPoActiveDelivery(po));
  if (deliveriesCountBadge) deliveriesCountBadge.textContent = String(activeDeliveries.length);

  const term = (deliverySearch?.value || '').trim().toLowerCase();
  const rows = activeDeliveries.filter(
    (po) =>
      !term ||
      String(po.poNo || po.id || '').toLowerCase().includes(term) ||
      String(po.reqNo || po.rfNo || '').toLowerCase().includes(term) ||
      String(po.drNo || '').toLowerCase().includes(term) ||
      String(po.invoiceNo || '').toLowerCase().includes(term)
  );

  if (!rows.length) {
    const emptyTitle = term ? 'No matching active deliveries found' : 'No active deliveries right now';
    const emptySub = term
      ? 'Try clearing your search or check completed deliveries under History.'
      : 'Once you sign PO Conforme, the order moves here automatically so you can log dispatch details and track warehouse receipt.';
    deliveriesBody.innerHTML = `<tr class="friendly-empty-row"><td colspan="6" class="empty-cell">
      <div class="supplier-empty-state">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptySub)}</span>
      </div>
    </td></tr>`;
    return;
  }

  deliveriesBody.innerHTML = rows
    .map((po) => {
      const statusCls = getStatusClass(po.status || 'For Delivery');
      const drDisplay = po.drNo
        ? `<strong>${escapeHtml(po.drNo)}</strong>${po.invoiceNo ? `<div><small>SI: ${escapeHtml(po.invoiceNo)}</small></div>` : ''}`
        : '<small>Not logged yet</small>';
      const rrDisplay = po.rrNo
        ? `<span class="status-pill supplier-status-warn">${escapeHtml(po.rrNo)}</span>`
        : '<small>Awaiting Warehouse</small>';
      const expDate = po.expectedDeliveryDate || po.dispatchDate || '—';
      const btnLabel = po.drNo ? 'Update Dispatch' : 'Log Dispatch';
      return `<tr data-delivery-po="${escapeHtml(po.id)}">
        <td><strong>${escapeHtml(po.poNo || po.id)}</strong><div><small>${escapeHtml(po.reqNo || po.rfNo || '')}</small></div></td>
        <td>${escapeHtml(expDate)}${po.courierInfo ? `<div><small>${escapeHtml(po.courierInfo)}</small></div>` : ''}</td>
        <td>${drDisplay}</td>
        <td>${rrDisplay}</td>
        <td><span class="status-pill ${statusCls}">${escapeHtml(po.status || 'For Delivery')}</span></td>
        <td><button type="button" class="primary-3d-btn supplier-confirm-amber-btn" data-open-dispatch="${escapeHtml(po.id)}">${btnLabel}</button></td>
      </tr>`;
    })
    .join('');
}

deliverySearch?.addEventListener('input', renderDeliveriesList);

deliveriesBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-dispatch]');
  const row = e.target.closest('tr[data-delivery-po]');
  const poId = btn?.dataset.openDispatch || row?.dataset.deliveryPo;
  if (!poId) return;
  const po = winningPos.find((p) => p.id === poId);
  if (!po) return;
  activeDispatchPo = po;
  if (dispatchTitle) dispatchTitle.textContent = `Log Delivery Dispatch — ${po.poNo || po.id}`;
  const drInput = document.getElementById('supplierDrNo');
  const siInput = document.getElementById('supplierInvoiceNo');
  const dateInput = document.getElementById('supplierDispatchDate');
  const courierInput = document.getElementById('supplierCourierInfo');
  const notesInput = document.getElementById('supplierDispatchNotes');
  if (drInput) drInput.value = po.drNo || '';
  if (siInput) siInput.value = po.invoiceNo || '';
  if (dateInput) dateInput.value = po.dispatchDate || po.expectedDeliveryDate || new Date().toISOString().slice(0, 10);
  if (courierInput) courierInput.value = po.courierInfo || '';
  if (notesInput) notesInput.value = po.dispatchNotes || '';
  if (drFileInput) drFileInput.value = '';
  if (drFilenameEl) drFilenameEl.textContent = po.drAttachmentUrl ? 'Existing DR/SI attached (choose file to replace)' : 'No file chosen';
  dispatchModal?.classList.remove('hidden');
});

dispatchForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeDispatchPo || !db || !currentUser) return;
  const submitBtn = dispatchForm.querySelector('[type="submit"]');
  if (submitBtn?.disabled) return;

  const drNo = document.getElementById('supplierDrNo')?.value.trim() || '';
  const invoiceNo = document.getElementById('supplierInvoiceNo')?.value.trim() || '';
  const dispatchDate = document.getElementById('supplierDispatchDate')?.value || '';
  const courierInfo = document.getElementById('supplierCourierInfo')?.value.trim() || '';
  const dispatchNotes = document.getElementById('supplierDispatchNotes')?.value.trim() || '';
  if (!drNo || !dispatchDate) return;

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.classList.add('is-loading');
  }
  try {
    let drAttachmentUrl = activeDispatchPo.drAttachmentUrl || '';
    const file = drFileInput?.files?.[0];
    if (file && storage) {
      const fRef = storageRef(storage, `supplier_deliveries/${activeDispatchPo.id}/${Date.now()}_${file.name}`);
      await uploadBytes(fRef, file);
      drAttachmentUrl = await getDownloadURL(fRef);
    }

    const isPartial = String(activeDispatchPo.status || '').toLowerCase().includes('partial');
    const nextStatus = isPartial ? 'Partially Delivered' : 'Dispatched / In Transit';
    const poRef = activeDispatchPo.poNo || activeDispatchPo.id;

    await updateDoc(doc(db, 'purchase_orders', activeDispatchPo.id), {
      drNo,
      invoiceNo,
      dispatchDate,
      courierInfo,
      dispatchNotes,
      drAttachmentUrl,
      status: nextStatus,
      approvalHistory: arrayUnion({
        actorUid: currentUser.uid,
        role: 'supplier',
        action: `Delivery Dispatched (DR: ${drNo}${invoiceNo ? `, SI: ${invoiceNo}` : ''})`,
        remarks: dispatchNotes || courierInfo || '',
        timestamp: new Date().toISOString(),
      }),
      updatedAt: serverTimestamp(),
    });

    await addDoc(collection(db, 'notifications'), {
      numericId: Date.now(),
      targetRole: 'Warehouse Section Head',
      title: `Delivery Dispatched: ${poRef}`,
      message: `Supplier dispatched ${poRef} (DR #${drNo}${invoiceNo ? `, SI #${invoiceNo}` : ''}, Date: ${dispatchDate}). Ready for Warehouse inspection & RR.`,
      type: 'delivery',
      ref: activeDispatchPo.poNo || activeDispatchPo.reqNo || '',
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    closeDispatchModal();
    notify(`Dispatch saved for ${poRef} (DR #${drNo}). Warehouse Section Head notified.`);
  } catch (err) {
    notify(err?.message || 'Unable to save dispatch details.', true);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.classList.remove('is-loading');
    }
  }
});

/* ==========================================================================
 * TAB 4: Transaction History Archive (Separate From Active Deliveries)
 * ========================================================================== */
function renderHistoryList() {
  if (!historyBody) return;

  const archivedPos = winningPos
    .filter((po) => isPoCompletedOrClosed(po))
    .map((po) => ({
      key: `po:${po.id}`,
      kind: 'po',
      typeLabel: 'Purchase Order',
      refNo: po.poNo || po.id,
      rfNo: po.reqNo || po.rfNo || '—',
      subDetail: po.conformeName ? `Signed by ${po.conformeName}` : po.deliveryPlace || 'LEYECO III Main Office',
      rrDrRef: po.rrNo || po.drNo || '—',
      subRef: po.drNo && po.rrNo ? `DR: ${po.drNo}` : po.invoiceNo ? `SI: ${po.invoiceNo}` : '',
      amount: computePoTotal(po),
      status: po.status || 'Completed',
      dateLabel: formatDateShort(po.receivedAt || po.updatedAt || po.conformeDate),
      raw: po,
    }));

  const archivedRfqs = invitedRfqs
    .filter((r) => isRfqClosed(r))
    .map((r) => {
      const myStatus = r.supplierStatuses?.[currentUser?.uid] || 'Closed';
      return {
        key: `rfq:${r.id}`,
        kind: 'rfq',
        typeLabel: 'RFQ Canvass',
        refNo: r.canvassProposalNo || r.id,
        rfNo: r.rfNo || '—',
        subDetail: r.fundSource || 'General Fund (OPEX)',
        rrDrRef: myStatus,
        subRef: r.deadline ? `Due: ${r.deadline}` : '',
        amount: null,
        status: r.status || 'Closed',
        dateLabel: formatDateShort(r.closedAt || r.updatedAt || r.deadline),
        raw: r,
      };
    });

  const allHistory = [...archivedPos, ...archivedRfqs];
  historyRecordMap = new Map(allHistory.map((item) => [item.key, item]));
  if (historyCountBadge) historyCountBadge.textContent = String(allHistory.length);

  const filterVal = historyFilter?.value || 'all';
  const term = (historySearch?.value || '').trim().toLowerCase();
  const rows = allHistory.filter((item) => {
    if (filterVal !== 'all' && item.kind !== filterVal) return false;
    if (!term) return true;
    return (
      String(item.refNo).toLowerCase().includes(term) ||
      String(item.rfNo).toLowerCase().includes(term) ||
      String(item.rrDrRef).toLowerCase().includes(term) ||
      String(item.status).toLowerCase().includes(term)
    );
  });

  if (!rows.length) {
    const emptyTitle = term || filterVal !== 'all' ? 'No matching history records' : 'No completed transactions yet';
    const emptySub = term || filterVal !== 'all'
      ? 'Try clearing your search or switching the filter to All Records.'
      : 'Completed deliveries (with Warehouse Receiving Report) and closed RFQs will be archived here automatically.';
    historyBody.innerHTML = `<tr class="friendly-empty-row"><td colspan="7" class="empty-cell">
      <div class="supplier-empty-state">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptySub)}</span>
      </div>
    </td></tr>`;
    return;
  }

  historyBody.innerHTML = rows
    .map((item) => {
      const typePillCls = item.kind === 'po' ? 'supplier-status-success' : 'supplier-status-violet';
      const statusCls = getStatusClass(item.status);
      return `<tr data-history-key="${escapeHtml(item.key)}">
        <td><span class="status-pill ${typePillCls}">${escapeHtml(item.typeLabel)}</span></td>
        <td><strong>${escapeHtml(item.refNo)}</strong><div><small>${escapeHtml(item.dateLabel)}</small></div></td>
        <td>${escapeHtml(item.rfNo)}<div><small>${escapeHtml(item.subDetail)}</small></div></td>
        <td><strong>${escapeHtml(item.rrDrRef)}</strong>${item.subRef ? `<div><small>${escapeHtml(item.subRef)}</small></div>` : ''}</td>
        <td class="num-col">${item.amount !== null ? `<strong>${formatPeso(item.amount)}</strong>` : '<small>—</small>'}</td>
        <td><span class="status-pill ${statusCls}">${escapeHtml(item.status)}</span></td>
        <td><button type="button" class="ghost-3d-btn" data-view-history="${escapeHtml(item.key)}">View</button></td>
      </tr>`;
    })
    .join('');
}

historySearch?.addEventListener('input', renderHistoryList);
historyFilter?.addEventListener('change', renderHistoryList);

historyBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view-history]');
  const row = e.target.closest('tr[data-history-key]');
  const key = btn?.dataset.viewHistory || row?.dataset.historyKey;
  if (!key) return;
  const item = historyRecordMap.get(key);
  if (!item) return;
  openHistoryDetailModal(item);
});

function openHistoryDetailModal(item) {
  if (!historyModal || !historyModalBody) return;
  if (historyModalTitle) {
    historyModalTitle.textContent = `${item.typeLabel} — ${item.refNo}`;
  }
  const raw = item.raw || {};
  if (item.kind === 'po') {
    const poItems = Array.isArray(raw.items) ? raw.items : [];
    const itemsTable = poItems.length
      ? `<div class="table-wrap"><table class="data-table supplier-table">
          <thead><tr><th>Item</th><th class="num-col">Qty</th><th class="num-col">Unit Price</th><th class="num-col">Total</th></tr></thead>
          <tbody>${poItems
            .map((it) => {
              const qty = Number(it.qty ?? it.quantity ?? 0);
              const price = Number(it.unitPrice ?? it.est_unit_cost ?? 0);
              const tot = Number(it.total ?? it.amount ?? qty * price);
              return `<tr>
                <td><strong>${escapeHtml(it.description || it.desc || 'Item')}</strong>${it.brand ? `<div><small>Brand: ${escapeHtml(it.brand)}</small></div>` : ''}</td>
                <td class="num-col">${qty} ${escapeHtml(it.unit || '')}</td>
                <td class="num-col">${formatPeso(price)}</td>
                <td class="num-col"><strong>${formatPeso(tot)}</strong></td>
              </tr>`;
            })
            .join('')}</tbody>
        </table></div>`
      : '';
    historyModalBody.innerHTML = `
      <div class="supplier-detail-kv-grid">
        <div class="supplier-detail-kv"><span>Purchase Order No.</span><strong>${escapeHtml(raw.poNo || raw.id)}</strong></div>
        <div class="supplier-detail-kv"><span>RF Control No.</span><strong>${escapeHtml(raw.reqNo || raw.rfNo || '—')}</strong></div>
        <div class="supplier-detail-kv"><span>Final Status</span><strong>${escapeHtml(raw.status || 'Completed')}</strong></div>
        <div class="supplier-detail-kv"><span>Grand Total</span><strong>${formatPeso(computePoTotal(raw))}</strong></div>
        <div class="supplier-detail-kv"><span>Warehouse RR No.</span><strong>${escapeHtml(raw.rrNo || '—')}</strong></div>
        <div class="supplier-detail-kv"><span>Delivery Receipt / SI</span><strong>${escapeHtml([raw.drNo, raw.invoiceNo].filter(Boolean).join(' · ') || '—')}</strong></div>
        <div class="supplier-detail-kv"><span>Conforme Signed By</span><strong>${escapeHtml(raw.conformeName || '—')} (${escapeHtml(raw.conformeDate || '—')})</strong></div>
        <div class="supplier-detail-kv"><span>Delivery Location</span><strong>${escapeHtml(raw.deliveryPlace || raw.deliveryAddress || 'LEYECO III Main Office')}</strong></div>
      </div>
      ${raw.drAttachmentUrl ? `<p class="panel-hint">Attached DR / Invoice: <a href="${escapeHtml(raw.drAttachmentUrl)}" target="_blank" rel="noopener noreferrer">Open Document</a></p>` : ''}
      ${itemsTable}
    `;
  } else {
    const rfqItems = Array.isArray(raw.itemSnapshot) ? raw.itemSnapshot : [];
    const itemsTable = rfqItems.length
      ? `<div class="table-wrap"><table class="data-table supplier-table">
          <thead><tr><th>Item Description</th><th class="num-col">Qty</th><th>Unit</th></tr></thead>
          <tbody>${rfqItems
            .map(
              (it) => `<tr>
                <td><strong>${escapeHtml(it.description || 'Item')}</strong></td>
                <td class="num-col">${Number(it.qty || 0)}</td>
                <td>${escapeHtml(it.unit || '')}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>`
      : '';
    historyModalBody.innerHTML = `
      <div class="supplier-detail-kv-grid">
        <div class="supplier-detail-kv"><span>Canvass Proposal #</span><strong>${escapeHtml(raw.canvassProposalNo || raw.id)}</strong></div>
        <div class="supplier-detail-kv"><span>RF Control No.</span><strong>${escapeHtml(raw.rfNo || '—')}</strong></div>
        <div class="supplier-detail-kv"><span>Fund Source</span><strong>${escapeHtml(raw.fundSource || 'General Fund (OPEX)')}</strong></div>
        <div class="supplier-detail-kv"><span>Venue</span><strong>${escapeHtml(raw.venue || 'Main Office')}</strong></div>
        <div class="supplier-detail-kv"><span>RFQ Status</span><strong>${escapeHtml(raw.status || 'Closed')}</strong></div>
        <div class="supplier-detail-kv"><span>My Quote Status</span><strong>${escapeHtml(raw.supplierStatuses?.[currentUser?.uid] || 'Closed')}</strong></div>
      </div>
      ${itemsTable}
    `;
  }
  historyModal.classList.remove('hidden');
}

/* ==========================================================================
 * TAB 5: Company Profile & Accreditation
 * ========================================================================== */
function populateProfileForm(data = {}) {
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val || '';
  };
  setVal('supProfBusinessName', data.businessName || data.name || '');
  setVal('supProfContactPerson', data.contactPerson || document.body.dataset.userName || currentUser?.displayName || '');
  setVal('supProfContactEmail', data.contactEmail || currentUser?.email || '');
  setVal('supProfPhone', data.phone || '');
  setVal('supProfAddress', data.address || '');
  setVal('supProfTin', data.tin || '');
  setVal('supProfDtiSec', data.dtiSecNo || '');
  setVal('supProfPermitNo', data.businessPermitNo || '');
  setVal('supProfPhilgeps', data.philgepsNo || '');
  setVal('supProfBankName', data.bankName || '');
  setVal('supProfBankAcct', data.bankAccount || '');

  const statusText = data.accreditationStatus || 'Accredited';
  if (accreditationPill) accreditationPill.textContent = `${statusText} Supplier`;
  if (profileStatusBadge) profileStatusBadge.textContent = statusText;
  if (profileUpdatedDisplay) {
    profileUpdatedDisplay.textContent = data.updatedAt ? formatDateShort(data.updatedAt) : 'Not saved yet';
  }
  if (profDocLink) {
    profDocLink.innerHTML = data.accreditationDocUrl
      ? `Uploaded Permit / BIR: <a href="${escapeHtml(data.accreditationDocUrl)}" target="_blank" rel="noopener noreferrer">View Attached Document</a>`
      : '';
  }
}

profileForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!db || !currentUser) return;
  if (profSaveBtn?.disabled) return;

  const businessName = document.getElementById('supProfBusinessName')?.value.trim() || '';
  const contactPerson = document.getElementById('supProfContactPerson')?.value.trim() || '';
  const contactEmail = document.getElementById('supProfContactEmail')?.value.trim() || '';
  const phone = document.getElementById('supProfPhone')?.value.trim() || '';
  const address = document.getElementById('supProfAddress')?.value.trim() || '';
  const tin = document.getElementById('supProfTin')?.value.trim() || '';
  const dtiSecNo = document.getElementById('supProfDtiSec')?.value.trim() || '';
  const businessPermitNo = document.getElementById('supProfPermitNo')?.value.trim() || '';
  const philgepsNo = document.getElementById('supProfPhilgeps')?.value.trim() || '';
  const bankName = document.getElementById('supProfBankName')?.value.trim() || '';
  const bankAccount = document.getElementById('supProfBankAcct')?.value.trim() || '';

  if (!businessName || !contactPerson || !contactEmail || !phone || !address) {
    notify('Please complete all required Company Profile fields.', true);
    return;
  }

  if (profSaveBtn) {
    profSaveBtn.disabled = true;
    profSaveBtn.classList.add('is-loading');
  }
  try {
    let accreditationDocUrl = supplierProfileData?.accreditationDocUrl || '';
    const file = profDocUpload?.files?.[0];
    if (file && storage) {
      const fRef = storageRef(storage, `supplier_accreditation/${currentUser.uid}/${Date.now()}_${file.name}`);
      await uploadBytes(fRef, file);
      accreditationDocUrl = await getDownloadURL(fRef);
    }

    const targetDocId = supplierProfileDocId || currentUser.uid;
    const payload = {
      businessName,
      name: businessName,
      contactPerson,
      contactEmail,
      phone,
      address,
      tin,
      dtiSecNo,
      businessPermitNo,
      philgepsNo,
      bankName,
      bankAccount,
      accreditationDocUrl,
      accreditationStatus: supplierProfileData?.accreditationStatus || 'Accredited',
      linkedUids: arrayUnion(currentUser.uid),
      updatedByUid: currentUser.uid,
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'suppliers', targetDocId), payload, { merge: true });
    supplierProfileDocId = targetDocId;
    supplierProfileData = { ...(supplierProfileData || {}), ...payload };
    if (profDocUpload) profDocUpload.value = '';
    if (profDocFilename) profDocFilename.textContent = 'No file chosen';
    if (accreditationDocUrl && profDocLink) {
      profDocLink.innerHTML = `Uploaded Permit / BIR: <a href="${escapeHtml(accreditationDocUrl)}" target="_blank" rel="noopener noreferrer">View Attached Document</a>`;
    }
    notify('Company Profile & Accreditation details saved to Cloud Database.');
  } catch (err) {
    notify(err?.message || 'Unable to save Company Profile.', true);
  } finally {
    if (profSaveBtn) {
      profSaveBtn.disabled = false;
      profSaveBtn.classList.remove('is-loading');
    }
  }
});

setSupplierView('supplier-rfqs');
initFirebase().catch((err) => notify(`Cloud connection error: ${err.message}`, true));
