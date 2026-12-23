import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  arrayUnion,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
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

const bannerEl = document.getElementById('supplierBanner');
const listSection = document.getElementById('supplierRfqListSection');
const detailSection = document.getElementById('supplierRfqDetailSection');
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
const attachmentInfo = document.getElementById('supplierAttachmentInfo');
const saveDraftBtn = document.getElementById('supplierSaveDraftQuoteBtn');
const submitQuoteBtn = document.getElementById('supplierSubmitQuoteBtn');
const chatMessagesEl = document.getElementById('supplierChatMessages');
const chatForm = document.getElementById('supplierChatForm');
const chatInput = document.getElementById('supplierChatInput');
const chatUnreadBadge = document.getElementById('supplierChatUnreadBadge');

let db = null;
let storage = null;
let auth = null;
let currentUser = null;
let invitedRfqs = [];
let activeRfq = null;
let activeQuote = null;
let chatUnsub = null;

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

async function initFirebase() {
  const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  const cfg = await res.json();
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  auth = getAuth(app);
  db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);
  storage = getStorage(app);

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      rfqBody.innerHTML = '<tr><td colspan="6" class="empty-cell">Please sign in to access your Supplier Portal.</td></tr>';
      return;
    }
    currentUser = user;
    loadInvitedRfqs();
    loadWinningPosForConforme();
  });
}

let winningPos = [];
let activeConformePo = null;
const poConformeBody = document.getElementById('supplierPoConformeBody');
const conformeForm = document.getElementById('supplierConformeForm');
const conformeTitle = document.getElementById('supplierConformeTitle');

function loadWinningPosForConforme() {
  if (!db || !currentUser || !poConformeBody) return;
  const q = query(collection(db, 'purchase_orders'), where('winnerUid', '==', currentUser.uid));
  onSnapshot(
    q,
    (snap) => {
      winningPos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderWinningPos();
    },
    (err) => console.warn('PO conforme listener:', err.message)
  );
}

function renderWinningPos() {
  if (!poConformeBody) return;
  if (!winningPos.length) {
    poConformeBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No awarded Purchase Orders yet.</td></tr>';
    return;
  }
  poConformeBody.innerHTML = winningPos
    .map((po) => {
      const stLower = String(po.status || '').toLowerCase();
      const canSign = stLower === 'pending supplier conforme' || stLower === 'po issued';
      return `<tr>
        <td><strong>${escapeHtml(po.poNo || po.id)}</strong></td>
        <td>${escapeHtml(po.reqNo || po.rfNo || '—')}</td>
        <td><small>Main Office</small></td>
        <td><span class="status-pill">${escapeHtml(po.status || '')}</span></td>
        <td>${canSign ? `<button type="button" class="primary-3d-btn" data-open-conforme="${escapeHtml(po.id)}">Sign Conforme</button>` : 'Confirmed'}</td>
      </tr>`;
    })
    .join('');
}

poConformeBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-conforme]');
  if (!btn) return;
  const po = winningPos.find((p) => p.id === btn.dataset.openConforme);
  if (!po) return;
  activeConformePo = po;
  if (conformeTitle) conformeTitle.textContent = `Confirm PO Conforme — ${po.poNo || po.id}`;
  conformeForm?.classList.remove('hidden');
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
    return { x: ((p.clientX - r.left) / r.width) * conformeCanvas.width, y: ((p.clientY - r.top) / r.height) * conformeCanvas.height };
  };
  conformeCanvas.addEventListener('pointerdown', (ev) => { cDraw = true; conformeSigDrawn = true; const p = cPos(ev); cCtx.beginPath(); cCtx.moveTo(p.x, p.y); });
  conformeCanvas.addEventListener('pointermove', (ev) => { if (!cDraw) return; const p = cPos(ev); cCtx.lineTo(p.x, p.y); cCtx.stroke(); });
  window.addEventListener('pointerup', () => { cDraw = false; });
  clearConformeSigBtn?.addEventListener('click', () => { cCtx.clearRect(0, 0, conformeCanvas.width, conformeCanvas.height); conformeSigDrawn = false; });
}

conformeForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeConformePo || !db || !currentUser) return;
  const conformeName = document.getElementById('supplierConformeName')?.value.trim() || '';
  const expectedDeliveryDate = document.getElementById('supplierExpectedDelivery')?.value || '';
  if (!conformeName || !expectedDeliveryDate) return;

  // Mandatory Conforme digital signature gate
  let conformeSignature = '';
  if (conformeSigDrawn && conformeCanvas) {
    conformeSignature = conformeCanvas.toDataURL('image/png');
  } else {
    const uSnap = await getDoc(doc(db, 'users', currentUser.uid)).catch(() => null);
    const u = uSnap?.exists() ? uSnap.data() : {};
    conformeSignature = u.signatureUrl || u.signature_data_url || u.specimenSignature || '';
  }
  if (!conformeSignature && typeof window.LeyecoUserPopover?.obtainActionSignature === 'function') {
    const sigRes = await window.LeyecoUserPopover.obtainActionSignature({ title: 'Supplier Conforme Signature' }).catch(() => null);
    conformeSignature = sigRes?.dataUrl || sigRes?.url || '';
  }
  if (!conformeSignature) {
    notify('Mandatory Signature Gate: Please draw your digital signature above before confirming PO Conforme.', true);
    return;
  }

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
  await Promise.all([
    addDoc(collection(db, 'notifications'), {
      numericId: Date.now(),
      targetRole: 'BAC Secretary',
      title: `PO Conforme Signed: ${activeConformePo.poNo || activeConformePo.id}`,
      message: `${conformeName} confirmed PO Conforme (Expected delivery: ${expectedDeliveryDate}). Status: For Delivery.`,
      type: 'delivery',
      ref: activeConformePo.poNo || activeConformePo.reqNo || '',
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => {}),
    addDoc(collection(db, 'notifications'), {
      numericId: Date.now() + 1,
      targetRole: 'Warehouse Section Head',
      title: `For Delivery: ${activeConformePo.poNo || activeConformePo.id}`,
      message: `Supplier ${conformeName} confirmed delivery expected on ${expectedDeliveryDate}. Ready in PO Receiving queue.`,
      type: 'delivery',
      ref: activeConformePo.poNo || activeConformePo.reqNo || '',
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => {}),
  ]);
  conformeForm.reset();
  conformeForm.classList.add('hidden');
  activeConformePo = null;
  notify('Supplier Conforme confirmed. PO status updated to For Delivery.');
});

function loadInvitedRfqs() {
  if (!db || !currentUser) return;
  const q = query(collection(db, 'rfqs'), where('invitedSupplierIds', 'array-contains', currentUser.uid));
  onSnapshot(
    q,
    (snap) => {
      invitedRfqs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderRfqList();
    },
    (err) => notify(`Unable to load invited RFQs: ${err.message}`, true)
  );
}

function renderRfqList() {
  const term = (rfqSearch?.value || '').trim().toLowerCase();
  const rows = invitedRfqs.filter(
    (r) =>
      !term ||
      String(r.rfNo || '').toLowerCase().includes(term) ||
      String(r.canvassProposalNo || '').toLowerCase().includes(term)
  );
  if (!rows.length) {
    rfqBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No invited RFQs yet.</td></tr>';
    return;
  }
  rfqBody.innerHTML = rows
    .map((r) => {
      const myStatus = r.supplierStatuses?.[currentUser.uid] || 'Invited';
      return `<tr>
        <td><strong>${escapeHtml(r.canvassProposalNo || r.id)}</strong><div><small>${escapeHtml(r.rfNo || '')}</small></div></td>
        <td>${escapeHtml(r.fundSource || 'General Fund')}<div><small>${escapeHtml(r.venue || 'Main Office')}</small></div></td>
        <td><small>Open: ${escapeHtml(r.openingDate || '—')}<br>Due: ${escapeHtml(r.deadline || '—')}</small></td>
        <td><span class="status-pill">${escapeHtml(r.status || 'Open')}</span></td>
        <td><span class="status-pill">${escapeHtml(myStatus)}</span></td>
        <td><button type="button" class="primary-3d-btn" data-open-rfq="${escapeHtml(r.id)}">Open RFQ</button></td>
      </tr>`;
    })
    .join('');
}

rfqSearch?.addEventListener('input', renderRfqList);
rfqBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-rfq]');
  if (!btn) return;
  const target = invitedRfqs.find((r) => r.id === btn.dataset.openRfq);
  if (target) openRfqWorkspace(target);
});

backBtn?.addEventListener('click', () => {
  if (chatUnsub) {
    chatUnsub();
    chatUnsub = null;
  }
  activeRfq = null;
  activeQuote = null;
  detailSection.classList.add('hidden');
  listSection.classList.remove('hidden');
});

async function openRfqWorkspace(rfq) {
  activeRfq = rfq;
  listSection.classList.add('hidden');
  detailSection.classList.remove('hidden');
  detailTitle.textContent = `${rfq.canvassProposalNo || rfq.id} — ${rfq.rfNo || ''}`;
  detailMeta.textContent = `Fund: ${rfq.fundSource || 'General Fund'} • Venue: ${rfq.venue || 'Main Office'} • Deadline: ${rfq.deadline || '—'} • Status: ${rfq.status || 'Open'}`;

  const quoteId = `${rfq.id}_${currentUser.uid}`;
  const quoteSnap = await getDoc(doc(db, 'rfq_quotes', quoteId)).catch(() => null);
  activeQuote = quoteSnap?.exists() ? { id: quoteSnap.id, ...quoteSnap.data() } : null;

  const isClosed = String(rfq.status || '').toLowerCase() === 'closed' || String(rfq.status || '').toLowerCase() === 'awarded';
  quoteStatusBadge.textContent = activeQuote?.status || 'Draft';
  attachmentInfo.innerHTML = activeQuote?.attachmentUrl
    ? `Uploaded: <a href="${escapeHtml(activeQuote.attachmentUrl)}" target="_blank" rel="noopener">View PDF / Quote</a>`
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
        <td>${qty}</td>
        <td><input type="number" class="q-price" min="0" step="0.01" value="${unitPrice.toFixed(2)}" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="text" class="q-brand" value="${escapeHtml(saved.brand || '')}" placeholder="Brand" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="number" class="q-days" min="0" value="${Number(saved.deliveryDays || 0)}" ${isClosed ? 'disabled' : ''} /></td>
        <td><input type="text" class="q-notes" value="${escapeHtml(saved.notes || '')}" placeholder="Notes" ${isClosed ? 'disabled' : ''} /></td>
        <td class="q-amount"><strong>${formatPeso(amount)}</strong></td>
      </tr>`;
    })
    .join('');

  saveDraftBtn.disabled = isClosed;
  submitQuoteBtn.disabled = isClosed;
  recalcQuoteTotal();

  // Notify BAC that supplier viewed this RFQ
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

  // Notify BAC Secretary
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
  notify(`Quotation saved (${finalStatus}) to Cloud Firestore.`);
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
      chatMessagesEl.innerHTML = '<div class="panel-hint" style="text-align:center;margin:auto;">No messages yet. Start a private 1-on-1 inquiry with the BAC Secretary.</div>';
      chatUnreadBadge.classList.add('hidden');
      return;
    }
    chatMessagesEl.innerHTML = msgs
      .map((m) => {
        const mine = m.senderUid === currentUser.uid;
        return `<div class="rfq-chat-bubble ${mine ? 'is-mine' : 'is-other'}">
          <div>${escapeHtml(m.text || '')}</div>
          <small>${escapeHtml(m.senderRole || (mine ? 'Supplier' : 'BAC Secretary'))}</small>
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

initFirebase().catch((err) => notify(`Firebase init error: ${err.message}`, true));
