import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  arrayUnion,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  onEffectiveAuthStateChanged,
} from '/js/pg-firestore-client.js';

const escapeHtml = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const formatPeso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const rootSection = document.getElementById('bacRfqCanvassView');
if (rootSection) {
  let db = null;
  let auth = null;
  let currentUser = null;
  let suppliers = [];
  let rfqs = [];
  let quotesByRfq = new Map();
  let activeRfqId = null;
  let activeSupplierUid = null;
  let quotesUnsub = null;
  let chatUnsub = null;

  const rfqQueueBody = document.getElementById('bacRfqQueueBody');
  const publishForm = document.getElementById('bacPublishRfqForm');
  const supplierCheckList = document.getElementById('bacRfqSupplierChecklist');
  const workspaceCard = document.getElementById('bacRfqWorkspaceCard');
  const workspaceTitle = document.getElementById('bacRfqWorkspaceTitle');
  const workspaceStatusBadge = document.getElementById('bacRfqWorkspaceStatus');
  const closeCanvassBtn = document.getElementById('bacCloseCanvassBtn');
  const quotesCompareBody = document.getElementById('bacRfqQuotesCompareBody');
  const supplierTabsEl = document.getElementById('bacRfqSupplierTabs');
  const chatMessagesEl = document.getElementById('bacRfqChatMessages');
  const chatForm = document.getElementById('bacRfqChatForm');
  const chatInput = document.getElementById('bacRfqChatInput');
  const chatTitle = document.getElementById('bacRfqChatTitle');
  const addSupplierForm = document.getElementById('bacQuickAddSupplierForm');

  function notify(msg, isError = false) {
    if (window.LeyecoUserPopover?.notifyBanner) {
      window.LeyecoUserPopover.notifyBanner(msg, isError);
    }
  }

  async function init() {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    const cfg = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(cfg);
    auth = getAuth(app);
    db = cfg.firestoreDatabaseId ? getFirestore(app, cfg.firestoreDatabaseId) : getFirestore(app);

    onEffectiveAuthStateChanged(auth, (user) => {
      if (!user) return;
      currentUser = user;
      onSnapshot(collection(db, 'suppliers'), (snap) => {
        suppliers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderSupplierChecklist();
      });
      onSnapshot(collection(db, 'rfqs'), (snap) => {
        rfqs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderRfqQueue();
        runAutoRfqLifecycleChecks();
      });
      setInterval(() => runAutoRfqLifecycleChecks(), 60 * 1000);
    });
  }

  let autoCheckRunning = false;
  async function runAutoRfqLifecycleChecks() {
    if (!db || !currentUser || autoCheckRunning) return;
    autoCheckRunning = true;
    try {
      const nowMs = Date.now();
      for (const r of rfqs) {
        const st = String(r.status || '').toLowerCase();
        if (st !== 'open for canvassing' && st !== 'open') continue;
        if (!r.deadline) continue;
        // End of deadline day in local time
        const dueMs = new Date(`${r.deadline}T23:59:59`).getTime();
        if (Number.isNaN(dueMs)) continue;
        const hoursLeft = (dueMs - nowMs) / (1000 * 60 * 60);

        // 24h Reminder before deadline
        if (hoursLeft > 0 && hoursLeft <= 24 && !r.reminder24hSent) {
          await updateDoc(doc(db, 'rfqs', r.id), {
            reminder24hSent: true,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          const invited = Array.isArray(r.invitedSupplierIds) ? r.invitedSupplierIds : [];
          await Promise.all(
            invited.map((uid) =>
              addDoc(collection(db, 'notifications'), {
                numericId: Date.now() + Math.floor(Math.random() * 1000),
                targetUid: uid,
                targetRole: 'Supplier',
                title: `24h Reminder: RFQ ${r.canvassProposalNo || r.rfNo || r.id}`,
                message: `Quotation deadline is within 24 hours (${r.deadline}). Submit or finalize your sealed quote now.`,
                type: 'aoc',
                ref: r.rfNo || r.id,
                read: false,
                createdAt: serverTimestamp(),
              }).catch(() => {})
            )
          );
          notify(`Sent 24h deadline reminder for RFQ ${r.canvassProposalNo || r.rfNo}.`);
        }

        // Auto-close past deadline
        if (hoursLeft <= 0 && !r.autoClosed) {
          await updateDoc(doc(db, 'rfqs', r.id), {
            status: 'Closed',
            autoClosed: true,
            closedAt: serverTimestamp(),
            closedByUid: currentUser.uid,
            approvalHistory: arrayUnion({
              actorUid: currentUser.uid,
              role: 'bac_secretary',
              action: 'RFQ Auto-Closed (Deadline Reached)',
              signatureRef: '',
              timestamp: new Date().toISOString(),
            }),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          await addDoc(collection(db, 'notifications'), {
            numericId: Date.now() + Math.floor(Math.random() * 1000),
            targetRole: 'BAC Secretary',
            title: `RFQ Auto-Closed: ${r.canvassProposalNo || r.rfNo || r.id}`,
            message: `Deadline (${r.deadline}) reached. Quotes are now locked and ready for Stage 4 AOC.`,
            type: 'aoc',
            ref: r.rfNo || r.id,
            read: false,
            createdAt: serverTimestamp(),
          }).catch(() => {});
          notify(`RFQ ${r.canvassProposalNo || r.rfNo} auto-closed (deadline reached). Ready for Stage 4 AOC.`);
        }
      }
    } finally {
      autoCheckRunning = false;
    }
  }

  function renderSupplierChecklist() {
    if (!supplierCheckList) return;
    if (!suppliers.length) {
      supplierCheckList.innerHTML = '<div class="panel-hint">No accredited suppliers yet. Add suppliers below.</div>';
      return;
    }
    supplierCheckList.innerHTML = suppliers
      .map((s) => {
        const uid = (Array.isArray(s.linkedUids) && s.linkedUids[0]) || s.id;
        return `<label class="rfq-sup-check">
          <input type="checkbox" name="rfqSupplierUid" value="${escapeHtml(uid)}" data-sup-name="${escapeHtml(s.businessName || s.name || uid)}" />
          <span><strong>${escapeHtml(s.businessName || s.name || 'Supplier')}</strong> <small>(${escapeHtml(s.accreditationStatus || 'Accredited')})</small></span>
        </label>`;
      })
      .join('');
  }

  addSupplierForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser) return;
    const name = document.getElementById('bacSupName')?.value.trim() || '';
    const email = document.getElementById('bacSupEmail')?.value.trim() || '';
    const address = document.getElementById('bacSupAddress')?.value.trim() || '';
    const linkedUid = document.getElementById('bacSupUid')?.value.trim() || '';
    if (!name) return;
    await addDoc(collection(db, 'suppliers'), {
      businessName: name,
      contactEmail: email,
      address,
      accreditationStatus: 'Accredited',
      linkedUids: linkedUid ? [linkedUid] : [],
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });
    addSupplierForm.reset();
    notify(`Added accredited supplier: ${name}`);
  });

  function renderRfqQueue() {
    if (!rfqQueueBody) return;
    const badge = document.getElementById('bacRfqCountBadge');
    if (badge) badge.textContent = String(rfqs.length);
    if (!rfqs.length) {
      rfqQueueBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No RFQs published yet.</td></tr>';
      return;
    }
    rfqQueueBody.innerHTML = rfqs
      .map(
        (r) => `<tr>
          <td><strong>${escapeHtml(r.canvassProposalNo || r.id)}</strong><div><small>${escapeHtml(r.rfNo || '')}</small></div></td>
          <td>${escapeHtml(r.fundSource || 'General Fund')}<div><small>${escapeHtml(r.venue || 'Main Office')}</small></div></td>
          <td><small>Open: ${escapeHtml(r.openingDate || '—')}<br>Due: ${escapeHtml(r.deadline || '—')}</small></td>
          <td><span class="status-pill">${escapeHtml(r.status || 'Open')}</span></td>
          <td><button type="button" class="primary-3d-btn" data-open-bac-rfq="${escapeHtml(r.id)}">Open Workspace</button></td>
        </tr>`
      )
      .join('');
  }

  const rfqNoInput = document.getElementById('bacRfqNo');
  const rfqFundSourceInput = document.getElementById('bacRfqFundSource');
  const syncRfqFundFromRequisition = () => {
    const rfVal = (rfqNoInput?.value || '').trim();
    if (!rfVal || !rfqFundSourceInput) return;
    const matchedReq = (window.LeyecoRequisitionStore?.getRequisitions?.() || []).find(
      (r) => String(r.rf_control_no || '').trim().toLowerCase() === rfVal.toLowerCase()
    );
    const reqFund = String(matchedReq?.source_of_fund || matchedReq?.fundSource || '').trim();
    if (reqFund) {
      rfqFundSourceInput.value = reqFund;
    }
  };
  rfqNoInput?.addEventListener('change', syncRfqFundFromRequisition);
  rfqNoInput?.addEventListener('input', syncRfqFundFromRequisition);

  publishForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!db || !currentUser) return;
    const rfNo = document.getElementById('bacRfqNo')?.value.trim() || '';
    const proposalNo = document.getElementById('bacRfqProposalNo')?.value.trim() || '';
    const rawFundInput = document.getElementById('bacRfqFundSource')?.value.trim() || '';
    const venue = document.getElementById('bacRfqVenue')?.value.trim() || 'Main Office';
    const openingDate = document.getElementById('bacRfqOpeningDate')?.value || '';
    const deadline = document.getElementById('bacRfqDeadline')?.value || '';
    const selected = Array.from(publishForm.querySelectorAll('input[name="rfqSupplierUid"]:checked')).map((el) => el.value);

    if (selected.length < 3) {
      notify('Select at least 3 accredited suppliers before publishing an RFQ.', true);
      return;
    }

    const req = (window.LeyecoRequisitionStore?.getRequisitions?.() || []).find(
      (r) => String(r.rf_control_no || '').trim().toLowerCase() === rfNo.toLowerCase()
    );
    const reqFundSource = String(req?.source_of_fund || req?.fundSource || '').trim();
    const fundSource =
      rawFundInput && rawFundInput.toLowerCase() !== 'general fund'
        ? rawFundInput
        : reqFundSource || rawFundInput || 'General Fund (OPEX)';
    const itemSnapshot = (req?.items || []).map((it) => ({
      qty: Number(it.qty || 1),
      unit: it.unit || '',
      description: it.description || it.desc || '',
    }));

    const supplierStatuses = {};
    selected.forEach((uid) => {
      supplierStatuses[uid] = 'Invited';
    });

    const docRef = await addDoc(collection(db, 'rfqs'), {
      prId: req?.id || '',
      rfNo,
      canvassProposalNo: proposalNo || `CP-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
      fundSource,
      venue,
      openingDate,
      deadline,
      status: 'Open for Canvassing',
      invitedSupplierIds: selected,
      supplierStatuses,
      itemSnapshot,
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });

    // Notify invited suppliers
    await Promise.all(
      selected.map((uid) =>
        addDoc(collection(db, 'notifications'), {
          numericId: Date.now() + Math.floor(Math.random() * 1000),
          targetUid: uid,
          targetRole: 'Supplier',
          title: `New RFQ Invitation: ${rfNo || docRef.id}`,
          message: `You are invited to submit a sealed quotation for ${rfNo || docRef.id}. Deadline: ${deadline || 'See portal'}.`,
          type: 'aoc',
          ref: rfNo || docRef.id,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {})
      )
    );

    publishForm.reset();
    notify(`RFQ published to ${selected.length} suppliers (Open for Canvassing).`);
    openRfqWorkspace(docRef.id);
  });

  rfqQueueBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-bac-rfq]');
    if (btn) openRfqWorkspace(btn.dataset.openBacRfq);
  });

  function openRfqWorkspace(rfqId) {
    activeRfqId = rfqId;
    const rfq = rfqs.find((r) => r.id === rfqId);
    if (!rfq || !workspaceCard) return;
    workspaceCard.classList.remove('hidden');
    if (workspaceTitle) workspaceTitle.textContent = `${rfq.canvassProposalNo || rfq.id} — ${rfq.rfNo || ''}`;
    if (workspaceStatusBadge) workspaceStatusBadge.textContent = rfq.status || 'Open';
    if (closeCanvassBtn) closeCanvassBtn.disabled = String(rfq.status || '').toLowerCase() === 'closed';

    const invited = Array.isArray(rfq.invitedSupplierIds) ? rfq.invitedSupplierIds : [];
    activeSupplierUid = invited[0] || null;
    renderSupplierChatTabs(rfq);
    if (quotesUnsub) quotesUnsub();
    const q = query(collection(db, 'rfq_quotes'), where('rfqId', '==', rfqId));
    quotesUnsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      quotesByRfq.set(rfqId, list);
      renderQuotesComparison(rfq, list);
      renderSupplierChatTabs(rfq);
    });
    if (activeSupplierUid) subscribeChat(rfqId, activeSupplierUid);
  }

  function renderQuotesComparison(rfq, list) {
    if (!quotesCompareBody) return;
    if (!list.length) {
      quotesCompareBody.innerHTML = '<tr><td colspan="4" class="empty-cell">No supplier quotes submitted yet.</td></tr>';
      return;
    }
    quotesCompareBody.innerHTML = list
      .map(
        (q) => `<tr>
          <td><strong>${escapeHtml(q.supplierEmail || q.supplierId)}</strong></td>
          <td><span class="status-pill">${escapeHtml(q.status || 'Draft')}</span></td>
          <td><strong>${formatPeso(q.totalAmount || 0)}</strong></td>
          <td>${q.attachmentUrl ? `<a href="${escapeHtml(q.attachmentUrl)}" target="_blank" rel="noopener">Attachment</a>` : '—'}</td>
        </tr>`
      )
      .join('');
  }

  function renderSupplierChatTabs(rfq) {
    if (!supplierTabsEl) return;
    const invited = Array.isArray(rfq.invitedSupplierIds) ? rfq.invitedSupplierIds : [];
    const quotes = quotesByRfq.get(rfq.id) || [];
    supplierTabsEl.innerHTML = invited
      .map((uid) => {
        const hit = suppliers.find((s) => (s.linkedUids || []).includes(uid) || s.id === uid);
        const qMatch = quotes.find((q) => q.supplierId === uid || q.submittedByUid === uid);
        const st = qMatch?.status || rfq.supplierStatuses?.[uid] || 'Invited';
        const label = hit?.businessName || qMatch?.supplierEmail || uid.slice(0, 8);
        return `<button type="button" class="rfq-sup-tab ${uid === activeSupplierUid ? 'active' : ''}" data-chat-sup="${escapeHtml(uid)}">${escapeHtml(label)} <small>(${escapeHtml(st)})</small></button>`;
      })
      .join('');
  }

  supplierTabsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-chat-sup]');
    if (!btn || !activeRfqId) return;
    activeSupplierUid = btn.dataset.chatSup;
    const rfq = rfqs.find((r) => r.id === activeRfqId);
    if (rfq) renderSupplierChatTabs(rfq);
    subscribeChat(activeRfqId, activeSupplierUid);
  });

  function subscribeChat(rfqId, supplierUid) {
    if (chatUnsub) chatUnsub();
    if (chatTitle) chatTitle.textContent = `Private 1-on-1 Chat (${supplierUid.slice(0, 8)})`;
    const threadId = `${rfqId}_${supplierUid}`;
    const msgQ = query(collection(db, 'rfq_messages', threadId, 'messages'), orderBy('createdAt', 'asc'));
    chatUnsub = onSnapshot(msgQ, (snap) => {
      const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!msgs.length) {
        chatMessagesEl.innerHTML = '<div class="panel-hint" style="text-align:center;margin:auto;">No private messages with this supplier yet.</div>';
        return;
      }
      chatMessagesEl.innerHTML = msgs
        .map((m) => {
          const mine = m.senderUid === currentUser.uid;
          return `<div class="rfq-chat-bubble ${mine ? 'is-mine' : 'is-other'}">
            <div>${escapeHtml(m.text || '')}</div>
            <small>${escapeHtml(m.senderRole || (mine ? 'BAC Secretary' : 'Supplier'))}</small>
          </div>`;
        })
        .join('');
      chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
    });
  }

  chatForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeRfqId || !activeSupplierUid || !currentUser || !db) return;
    const text = (chatInput?.value || '').trim();
    if (!text) return;
    const threadId = `${activeRfqId}_${activeSupplierUid}`;
    await addDoc(collection(db, 'rfq_messages', threadId, 'messages'), {
      rfqId: activeRfqId,
      supplierUid: activeSupplierUid,
      senderUid: currentUser.uid,
      senderRole: 'BAC Secretary',
      text,
      createdAt: serverTimestamp(),
    });
    chatInput.value = '';
  });

  closeCanvassBtn?.addEventListener('click', async () => {
    if (!activeRfqId || !db) return;
    const rfq = rfqs.find((r) => r.id === activeRfqId);
    await updateDoc(doc(db, 'rfqs', activeRfqId), {
      status: 'Closed',
      closedAt: serverTimestamp(),
      closedByUid: currentUser?.uid || '',
      approvalHistory: arrayUnion({
        actorUid: currentUser?.uid || '',
        role: 'bac_secretary',
        action: 'Close Canvass & Generate AOC',
        signatureRef: '',
        timestamp: new Date().toISOString(),
      }),
    });
    if (window.LeyecoAocModule?.generateAocFromRfq && rfq) {
      const closedRfq = { ...rfq, status: 'Closed' };
      const qList = quotesByRfq.get(activeRfqId) || [];
      await window.LeyecoAocModule.generateAocFromRfq(closedRfq, qList, suppliers).catch((err) => {
        notify(`RFQ closed, but AOC generation failed: ${err.message}`, true);
      });
    } else {
      notify('Canvass closed. Supplier quote edits are now locked and ready for Stage 4 AOC.');
    }
  });

  // Tab toggle wiring
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.req-top-tab[data-view]');
    if (!tab) return;
    const isRfq = tab.dataset.view === 'rfq-canvass';
    rootSection.classList.toggle('hidden', !isRfq);
    if (isRfq) {
      document.getElementById('canvassFormView')?.classList.add('hidden');
      document.getElementById('canvassListView')?.classList.add('hidden');
      document.getElementById('canvassHistoryView')?.classList.add('hidden');
      document.getElementById('bacAocModuleView')?.classList.add('hidden');
      document.getElementById('viewCreateRequisition')?.classList.add('hidden');
      document.getElementById('viewMyTracker')?.classList.add('hidden');
      document.getElementById('viewLiveTracker')?.classList.add('hidden');
      document.querySelectorAll('.req-top-tab[data-view]').forEach((b) => b.classList.toggle('active', b === tab));
    }
  });

  document.getElementById('bacPrintRfqBtn')?.addEventListener('click', () => {
    const rfq = rfqs.find((r) => r.id === activeRfqId);
    if (!rfq) { notify('Select an RFQ first to print.', true); return; }
    const rows = (rfq.itemSnapshot || []).map((it, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(it.qty)}</td><td>${escapeHtml(it.unit)}</td><td>${escapeHtml(it.description)}</td></tr>`).join('');
    const customHtml = `<!doctype html><html><head><title>RFQ ${escapeHtml(rfq.canvassProposalNo || rfq.rfNo)}</title><style>body{font-family:sans-serif;max-width:740px;margin:24px auto;padding:16px;color:#0f172a}h2,p.meta{text-align:center;margin:2px 0}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}th,td{border:1px solid #334155;padding:6px 8px;text-align:left}@media print{@page{margin:12mm}}</style></head><body><h2>REQUISITION SYSTEM</h2><p class="meta"><strong>REQUEST FOR QUOTATION (RFQ)</strong></p><p class="meta">CP #: ${escapeHtml(rfq.canvassProposalNo || '—')} | RF No.: ${escapeHtml(rfq.rfNo || '—')} | Fund: ${escapeHtml(rfq.fundSource || 'General Fund')}</p><p class="meta">Venue: ${escapeHtml(rfq.venue || 'Main Office')} | Opening: ${escapeHtml(rfq.openingDate || '—')} | Deadline: ${escapeHtml(rfq.deadline || '—')}</p><table><thead><tr><th>#</th><th>Qty</th><th>Unit</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
    if (window.LeyecoRequisitionStore?.triggerSmartPrint) {
      window.LeyecoRequisitionStore.triggerSmartPrint({
        customHtml,
        orientation: 'portrait',
        fileName: `RFQ-${rfq.canvassProposalNo || rfq.rfNo || 'Form'}.pdf`,
      });
    } else {
      notify('Print helper is still loading. Please try again.', true);
    }
  });

  // Explicit Back modal buttons
  document.addEventListener('click', (e) => {
    const back = e.target.closest('.bac-back-btn[data-close-modal]');
    if (back) document.getElementById(back.dataset.closeModal)?.classList.add('hidden');
  });

  init().catch((err) => console.error('BAC RFQ init error:', err));
}
