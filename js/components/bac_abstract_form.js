(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatAmount(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n) || n <= 0) return '-';
    return `₱${n.toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function computeAbstractSummaryTotal(abstractObj) {
    if (!abstractObj) return { amount: 0, label: 'Awarded Total' };
    let awarded = 0;
    (abstractObj.items || []).forEach((it) => {
      const winner = (it.quotes || []).find((q) => q && q.isWinner && Number(q.amount) > 0);
      if (winner) awarded += Number(winner.amount || 0);
    });
    if (awarded > 0) {
      return { amount: Math.round(awarded * 100) / 100, label: 'Awarded Total' };
    }
    const positiveTotals = (abstractObj.grandTotals || [])
      .map((t) => Number(t || 0))
      .filter((t) => Number.isFinite(t) && t > 0);
    if (positiveTotals.length) {
      return { amount: Math.round(Math.min(...positiveTotals) * 100) / 100, label: 'Lowest Bid Total' };
    }
    return { amount: 0, label: 'Awarded Total' };
  }

  function parseTl4dTsMs(val) {
    if (!val) return NaN;
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    if (typeof val === 'object') {
      if (typeof val.toMillis === 'function') return val.toMillis();
      if (typeof val.seconds === 'number') return val.seconds * 1000;
    }
    const ms = Date.parse(String(val || ''));
    return Number.isFinite(ms) ? ms : NaN;
  }

  function formatTl4dDuration(ms) {
    if (global.LeyecoRequisitionStore?.formatLeadDuration) {
      return global.LeyecoRequisitionStore.formatLeadDuration(ms);
    }
    if (!Number.isFinite(ms) || ms < 0) return '';
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return '< 1m';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    if (hrs < 24) return remM ? `${hrs}h ${remM}m` : `${hrs}h`;
    const days = Math.floor(hrs / 24);
    const remH = hrs % 24;
    return remH ? `${days}d ${remH}h` : `${days}d`;
  }

  function buildAoc4dStages(abstractObj) {
    const sigs = abstractObj?.signatories || {};
    const defs = [
      {
        shortLabel: 'BAC Sec',
        fullTitle: 'BAC Secretary',
        signerName: sigs.prepared_by?.name || 'BAC Secretary',
        timestamp: sigs.prepared_by?.signed_at || '',
        signatureUrl: sigs.prepared_by?.signature_data_url || '',
        status: sigs.prepared_by?.status || '',
        remarks: sigs.prepared_by?.remarks || '',
        doneRemarks: 'BAC Abstract prepared for committee review.',
        activeRemarks: 'Awaiting BAC Secretary signature on BAC Abstract.',
      },
      {
        shortLabel: 'Member 1',
        fullTitle: 'BAC Member 1',
        signerName: sigs.bac_member_1?.name || 'BAC Member 1',
        timestamp: sigs.bac_member_1?.signed_at || '',
        signatureUrl: sigs.bac_member_1?.signature_data_url || '',
        status: sigs.bac_member_1?.status || '',
        remarks: sigs.bac_member_1?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 1.',
        activeRemarks: 'Awaiting BAC Member 1 signature.',
      },
      {
        shortLabel: 'Member 2',
        fullTitle: 'BAC Member 2',
        signerName: sigs.bac_member_2?.name || 'BAC Member 2',
        timestamp: sigs.bac_member_2?.signed_at || '',
        signatureUrl: sigs.bac_member_2?.signature_data_url || '',
        status: sigs.bac_member_2?.status || '',
        remarks: sigs.bac_member_2?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 2.',
        activeRemarks: 'Awaiting BAC Member 2 signature.',
      },
      {
        shortLabel: 'Member 3',
        fullTitle: 'BAC Member 3',
        signerName: sigs.bac_member_3?.name || 'BAC Member 3',
        timestamp: sigs.bac_member_3?.signed_at || '',
        signatureUrl: sigs.bac_member_3?.signature_data_url || '',
        status: sigs.bac_member_3?.status || '',
        remarks: sigs.bac_member_3?.remarks || '',
        doneRemarks: 'Certified correct by BAC Member 3.',
        activeRemarks: 'Awaiting BAC Member 3 signature.',
      },
      {
        shortLabel: 'Vice-Chair',
        fullTitle: 'BAC Vice-Chairperson',
        signerName: sigs.bac_vice_chair?.name || 'BAC Vice-Chairperson',
        timestamp: sigs.bac_vice_chair?.signed_at || '',
        signatureUrl: sigs.bac_vice_chair?.signature_data_url || '',
        status: sigs.bac_vice_chair?.status || '',
        remarks: sigs.bac_vice_chair?.remarks || '',
        doneRemarks: 'Certified correct by BAC Vice-Chairperson.',
        activeRemarks: 'Awaiting BAC Vice-Chairperson signature.',
      },
      {
        shortLabel: 'Chair',
        fullTitle: 'BAC Chairperson',
        signerName: sigs.bac_chair?.name || 'BAC Chairperson',
        timestamp: sigs.bac_chair?.signed_at || '',
        signatureUrl: sigs.bac_chair?.signature_data_url || '',
        status: sigs.bac_chair?.status || '',
        remarks: sigs.bac_chair?.remarks || '',
        doneRemarks: 'Final BAC committee certification completed.',
        activeRemarks: 'Awaiting BAC Chairperson signature.',
      },
    ];

    let lastDoneMs = NaN;
    let pickedActive = false;
    const nowMs = Date.now();
    return defs.map((d, idx) => {
      const hasSig = Boolean(d.signatureUrl);
      const stLower = String(d.status || '').toLowerCase();
      const isReturned = stLower === 'disapproved' || stLower === 'returned';
      const tsMs = parseTl4dTsMs(d.timestamp);
      let state = 'upcoming';
      let stateLabel = 'Upcoming';
      let leadShort = 'Pending';
      let leadFull = '';
      let leadTone = '';

      if (isReturned) {
        state = 'returned';
        stateLabel = 'Returned';
        leadShort = 'Returned';
        leadFull =
          Number.isFinite(tsMs) && Number.isFinite(lastDoneMs) && tsMs >= lastDoneMs
            ? `Returned after ${formatTl4dDuration(tsMs - lastDoneMs)}`
            : 'Returned for revision';
        leadTone = 'is-returned';
        pickedActive = true;
      } else if (hasSig) {
        state = 'done';
        stateLabel = 'Signed';
        if (Number.isFinite(tsMs) && Number.isFinite(lastDoneMs) && tsMs >= lastDoneMs) {
          const dur = formatTl4dDuration(tsMs - lastDoneMs);
          leadShort = dur;
          leadFull = `${idx === 0 ? 'Prepared' : 'Approved'} in ${dur}`;
        } else {
          leadShort = idx === 0 ? 'Prepared' : 'Signed';
          leadFull = idx === 0 ? 'Signed & prepared' : 'Digitally signed';
        }
        if (Number.isFinite(tsMs)) lastDoneMs = tsMs;
      } else if (!pickedActive) {
        state = 'active';
        stateLabel = 'Waiting Sign';
        if (Number.isFinite(lastDoneMs) && nowMs >= lastDoneMs) {
          const wait = formatTl4dDuration(nowMs - lastDoneMs);
          leadShort = `Wait ${wait}`;
          leadFull = `Waiting for ${wait}`;
          leadTone = 'is-waiting';
        } else {
          leadShort = 'Awaiting';
          leadFull = 'Awaiting signature';
          leadTone = 'is-waiting';
        }
        pickedActive = true;
      }

      return {
        shortLabel: d.shortLabel,
        fullTitle: d.fullTitle,
        signerName: d.signerName || d.fullTitle,
        timestamp: d.timestamp || '',
        timestampMs: tsMs,
        signatureUrl: d.signatureUrl || '',
        remarks: d.remarks || (state === 'done' ? d.doneRemarks : state === 'active' ? d.activeRemarks : ''),
        state,
        stateLabel,
        leadShort,
        leadFull,
        leadTone,
      };
    });
  }

  function renderAocTl4dDetailHtml(stage) {
    if (!stage) return '';
    const timeParts = [];
    if (stage.timestamp) {
      timeParts.push(`<span>${escapeHtml(stage.timestamp)}</span>`);
    }
    if (stage.leadFull) {
      timeParts.push(
        `<span class="tl4d-lead-highlight${stage.leadTone ? ` ${stage.leadTone}` : ''}">${escapeHtml(stage.leadFull)}</span>`
      );
    }
    const sigStageHtml = stage.signatureUrl
      ? `<img src="${escapeHtml(stage.signatureUrl)}" alt="Digital signature of ${escapeHtml(stage.signerName)}" />`
      : `<span class="tl4d-sig-empty">${
          stage.state === 'returned'
            ? 'Disapproved — returned for revision'
            : stage.state === 'active'
              ? 'Awaiting live digital signature'
              : stage.state === 'done'
                ? 'Verified digitally in workflow'
                : 'Not yet signed'
        }</span>`;

    return `
      <div class="tl4d-detail-info">
        <div class="tl4d-signer-name">${escapeHtml(stage.signerName)}</div>
        ${
          timeParts.length
            ? `<div class="tl4d-timing-row">${timeParts.join('<span aria-hidden="true">·</span>')}</div>`
            : ''
        }
        ${stage.remarks ? `<div class="tl4d-remarks">${escapeHtml(stage.remarks)}</div>` : ''}
      </div>
      <div class="tl4d-sig-card" aria-label="Digital signature preview">
        <span class="tl4d-sig-caption">Live Digital Signature</span>
        <div class="tl4d-sig-stage">${sigStageHtml}</div>
        <span class="tl4d-sig-caption">${escapeHtml(stage.timestamp || stage.stateLabel)}</span>
      </div>
    `;
  }

  function buildAocTimelineHtml(abstractObj, stages) {
    if (!abstractObj || !Array.isArray(stages) || !stages.length) return '';
    let defaultIdx = stages.findIndex((s) => s.state === 'returned');
    if (defaultIdx === -1) defaultIdx = stages.findIndex((s) => s.state === 'active');
    if (defaultIdx === -1) {
      for (let i = stages.length - 1; i >= 0; i -= 1) {
        if (stages[i].state === 'done') {
          defaultIdx = i;
          break;
        }
      }
    }
    if (defaultIdx < 0) defaultIdx = 0;

    let highestReachedIdx = 0;
    stages.forEach((s, i) => {
      if (s.state === 'done' || s.state === 'active' || s.state === 'returned') {
        highestReachedIdx = i;
      }
    });
    const progressRatio = stages.length > 1 ? highestReachedIdx / (stages.length - 1) : 1;

    const firstTsMs = stages[0]?.timestampMs;
    const activeOrLast = stages[highestReachedIdx];
    const hasStoppedAtReturn = stages.some((s) => s.state === 'returned');
    const stopTsMs = (() => {
      if (activeOrLast?.state === 'done' && Number.isFinite(activeOrLast.timestampMs)) {
        return activeOrLast.timestampMs;
      }
      if (hasStoppedAtReturn) {
        for (let i = stages.length - 1; i >= 0; i -= 1) {
          if (stages[i].state === 'returned' && Number.isFinite(stages[i].timestampMs)) {
            return stages[i].timestampMs;
          }
        }
      }
      return Date.now();
    })();
    const totalElapsedMs = Number.isFinite(firstTsMs) ? Math.max(0, stopTsMs - firstTsMs) : NaN;
    const totalCycleText = Number.isFinite(totalElapsedMs) ? `Total cycle ${formatTl4dDuration(totalElapsedMs)}` : '';
    const doneCount = stages.filter((s) => s.state === 'done').length;
    const isComplete = !hasStoppedAtReturn && doneCount === stages.length;
    const uid = `tl4dAocForm_${String(abstractObj.rfNo || abstractObj.rf_control_no || abstractObj.reqId || 'doc').replace(/[^a-zA-Z0-9_-]/g, '')}`;

    const nodesHtml = stages
      .map((st, idx) => {
        const cls = ['tl4d-node'];
        if (st.state === 'done') cls.push('is-done');
        else if (st.state === 'active') cls.push('is-active');
        else if (st.state === 'returned') cls.push('is-returned');
        if (idx === defaultIdx) cls.push('is-selected');

        const orbInner =
          st.state === 'done'
            ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`
            : st.state === 'returned'
              ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`
              : `${idx + 1}`;

        return `
          <button
            type="button"
            class="${cls.join(' ')}"
            data-tl4d-idx="${idx}"
            aria-pressed="${idx === defaultIdx ? 'true' : 'false'}"
            title="${escapeHtml(st.fullTitle)} — ${escapeHtml(st.stateLabel)}"
          >
            <span class="tl4d-node-orb" aria-hidden="true">${orbInner}</span>
            <span class="tl4d-node-text">
              <span class="tl4d-node-label">${escapeHtml(st.shortLabel)}</span>
              <span class="tl4d-node-lead">${escapeHtml(st.leadShort)}</span>
            </span>
          </button>`;
      })
      .join('');

    return `
      <section class="tl4d-shell req-doc-tl4d no-print" data-tl4d-root="true" aria-label="Interactive BAC Abstract Approval Timeline">
        <div class="tl4d-header">
          <div class="tl4d-title-group">
            <h3 class="tl4d-title">BAC Abstract Timeline (AOC)</h3>
            <div class="tl4d-meta-line">
              <span>${doneCount} of ${stages.length} stages completed${isComplete ? ' · Done' : ''}</span>
              ${totalCycleText ? `<span aria-hidden="true">·</span><span>${escapeHtml(totalCycleText)}</span>` : ''}
            </div>
          </div>
          <div class="tl4d-step-nav">
            <button type="button" class="tl4d-nav-btn" data-tl4d-prev="true" aria-label="Previous stage"${defaultIdx === 0 ? ' disabled' : ''}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <span class="tl4d-step-counter" data-tl4d-counter="true">${defaultIdx + 1} / ${stages.length}</span>
            <button type="button" class="tl4d-nav-btn" data-tl4d-next="true" aria-label="Next stage"${defaultIdx === stages.length - 1 ? ' disabled' : ''}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
          </div>
        </div>

        <div class="tl4d-track${hasStoppedAtReturn ? ' is-returned-track' : ''}" data-tl4d-count="${stages.length}" role="group" aria-label="BAC Abstract Approval stages">
          <div class="tl4d-track-progress" style="transform: scaleX(${progressRatio.toFixed(4)});" aria-hidden="true"></div>
          ${nodesHtml}
        </div>

        <div class="tl4d-scrubber-row">
          <label class="tl4d-scrubber-lbl" for="${escapeHtml(uid)}">Time Scrubber</label>
          <input
            id="${escapeHtml(uid)}"
            type="range"
            class="tl4d-scrubber"
            data-tl4d-scrubber="true"
            min="0"
            max="${stages.length - 1}"
            step="1"
            value="${defaultIdx}"
            aria-label="Scrub through BAC Abstract Timeline stages"
          />
        </div>

        <div class="tl4d-detail" data-tl4d-detail="true">
          ${renderAocTl4dDetailHtml(stages[defaultIdx])}
        </div>
      </section>
    `;
  }

  function bindInteractiveAoc4dTimeline(containerEl, stages) {
    if (!containerEl || !Array.isArray(stages) || !stages.length) return;
    const root = containerEl.querySelector('[data-tl4d-root="true"]');
    if (!root) return;

    const nodes = Array.from(root.querySelectorAll('[data-tl4d-idx]'));
    const scrubber = root.querySelector('[data-tl4d-scrubber="true"]');
    const detailEl = root.querySelector('[data-tl4d-detail="true"]');
    const counterEl = root.querySelector('[data-tl4d-counter="true"]');
    const prevBtn = root.querySelector('[data-tl4d-prev="true"]');
    const nextBtn = root.querySelector('[data-tl4d-next="true"]');

    let activeIdx = Number(scrubber?.value || 0);
    const selectStage = (nextIdx) => {
      const clamped = Math.max(0, Math.min(stages.length - 1, Number(nextIdx) || 0));
      activeIdx = clamped;
      nodes.forEach((btn, idx) => {
        const selected = idx === clamped;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      if (scrubber && Number(scrubber.value) !== clamped) scrubber.value = String(clamped);
      if (counterEl) counterEl.textContent = `${clamped + 1} / ${stages.length}`;
      if (prevBtn) prevBtn.disabled = clamped <= 0;
      if (nextBtn) nextBtn.disabled = clamped >= stages.length - 1;
      if (detailEl) {
        detailEl.innerHTML = renderAocTl4dDetailHtml(stages[clamped]);
        detailEl.style.animation = 'none';
        void detailEl.offsetWidth;
        detailEl.style.animation = '';
      }
    };

    nodes.forEach((btn) => {
      btn.addEventListener('click', () => selectStage(Number(btn.getAttribute('data-tl4d-idx'))));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const t = Math.min(stages.length - 1, activeIdx + 1);
          selectStage(t);
          nodes[t]?.focus();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const t = Math.max(0, activeIdx - 1);
          selectStage(t);
          nodes[t]?.focus();
        }
      });
    });
    scrubber?.addEventListener('input', () => selectStage(Number(scrubber.value)));
    prevBtn?.addEventListener('click', () => selectStage(activeIdx - 1));
    nextBtn?.addEventListener('click', () => selectStage(activeIdx + 1));
  }

  function renderBacAbstractForm(containerEl, abstractObj, options = {}) {
    if (!containerEl) return;
    if (!abstractObj) {
      const emptyHtml = global.LeyecoRequisitionStore?.buildFriendlyEmptyCardHtml
        ? global.LeyecoRequisitionStore.buildFriendlyEmptyCardHtml({
            title: 'No requisition selected for BAC Abstract',
            subtitle: 'Once a requisition is submitted, it will automatically load here for supplier canvassing and bid evaluation.',
            icon: 'document',
          })
        : `<div class="empty-cell">No requisition selected for BAC Abstract.</div>`;
      containerEl.innerHTML = emptyHtml;
      return;
    }

    const editable = options.editable !== false;
    const aocTimelineStages = options.hideTimeline ? [] : buildAoc4dStages(abstractObj);
    const suppliers = Array.isArray(abstractObj.suppliers) ? abstractObj.suppliers : [];
    const items = Array.isArray(abstractObj.items) ? abstractObj.items : [];
    const grandTotals = Array.isArray(abstractObj.grandTotals) ? abstractObj.grandTotals : [];
    const sigs = abstractObj.signatories || {};
    const supCount = Math.max(1, suppliers.length);

    const wrapPrintableField = (inputHtml, mirrorVal, extraCls = '') =>
      editable
        ? `<span class="bac-print-field-wrap${extraCls ? ' ' + extraCls : ''}">${inputHtml}<span class="bac-print-val${extraCls ? ' ' + extraCls : ''}">${escapeHtml(mirrorVal || '')}</span></span>`
        : inputHtml;

    const supplierNameHeadersHtml = suppliers
      .map((sup, sIdx) => {
        const displayName = (sup.name || `SUPPLIER ${sIdx + 1}`).toUpperCase();
        const nameControl = editable
          ? wrapPrintableField(
              `<input type="text" class="bac-inline-input bac-sup-name-input" data-bac-sup-idx="${sIdx}" data-bac-sup-field="name" value="${escapeHtml(sup.name || '')}" placeholder="SUPPLIER ${sIdx + 1} NAME" aria-label="Supplier ${sIdx + 1} Name" />`,
              sup.name ? String(sup.name).toUpperCase() : '',
              'bac-sup-name-mirror'
            )
          : `<span>${escapeHtml(displayName)}</span>`;
        return `<th colspan="3" class="bac-sup-name-cell">${nameControl}</th>`;
      })
      .join('');

    const supplierAddrHeadersHtml = suppliers
      .map((sup, sIdx) => {
        const addrControl = editable
          ? wrapPrintableField(
              `<input type="text" class="bac-inline-input bac-sup-addr-input" data-bac-sup-idx="${sIdx}" data-bac-sup-field="address" value="${escapeHtml(sup.address || '')}" placeholder="Supplier Address / City" aria-label="Supplier ${sIdx + 1} Address" />`,
              sup.address || '',
              'bac-sup-addr-mirror'
            )
          : `<span>${escapeHtml(sup.address || '')}</span>`;
        return `<th colspan="3" class="bac-sup-addr-cell">${addrControl}</th>`;
      })
      .join('');

    const supplierSubHeadersHtml = suppliers
      .map(
        () => `
          <th class="bac-sub-th">Unit Price</th>
          <th class="bac-sub-th">Brand</th>
          <th class="bac-sub-th">Amount</th>
        `
      )
      .join('');

    const colWidthsHtml = `
      <col style="width: 44px;" />
      <col style="width: 46px;" />
      <col style="width: 50px;" />
      <col style="width: 210px;" />
      ${suppliers
        .map(
          () => `
            <col style="width: 78px;" />
            <col style="width: 74px;" />
            <col style="width: 86px;" />
          `
        )
        .join('')}
    `;

    const minBodyRows = Math.max(6, items.length);
    const bodyRowsHtml = [];

    for (let i = 0; i < minBodyRows; i++) {
      const it = items[i];
      if (it) {
        const quotesHtml = suppliers
          .map((_, sIdx) => {
            const q = (it.quotes && it.quotes[sIdx]) || {};
            const hasPrice = q.unitPrice !== '' && q.unitPrice !== undefined && Number(q.unitPrice) > 0;
            const winCls = q.isWinner ? ' is-winner-cell' : '';
            const priceInput = editable
              ? `<input type="number" min="0" step="any" class="bac-inline-input bac-price-input" data-bac-item-idx="${i}" data-bac-sup-idx="${sIdx}" data-bac-quote-field="unitPrice" value="${hasPrice ? escapeHtml(q.unitPrice) : ''}" placeholder="0.00" aria-label="Item ${it.itemNo} Supplier ${sIdx + 1} Unit Price" />`
              : (hasPrice ? formatAmount(q.unitPrice) : '');
            const brandInput = editable
              ? `<input type="text" class="bac-inline-input bac-brand-input" data-bac-item-idx="${i}" data-bac-sup-idx="${sIdx}" data-bac-quote-field="brand" value="${escapeHtml(q.brand || '')}" placeholder="Brand" aria-label="Item ${it.itemNo} Supplier ${sIdx + 1} Brand" />`
              : escapeHtml(q.brand || '');
            const amtText = Number(q.amount || 0) > 0 ? `${formatAmount(q.amount)}${q.isWinner ? ' *' : ''}` : '';
            const amtCell = editable
              ? `<button type="button" class="bac-amt-win-btn" data-bac-win-item="${i}" data-bac-win-sup="${sIdx}" title="Click to toggle awarded supplier for Item ${it.itemNo}">${escapeHtml(amtText || '—')}</button>`
              : escapeHtml(amtText);

            return `
              <td class="bac-col-right${winCls}">${priceInput}</td>
              <td class="bac-col-center${winCls}">${brandInput}</td>
              <td class="bac-col-right bac-amt-cell${winCls}" data-bac-amt-cell="${i}-${sIdx}">${amtCell}</td>
            `;
          })
          .join('');

        bodyRowsHtml.push(`
          <tr>
            <td class="bac-col-center">${escapeHtml(it.itemNo)}</td>
            <td class="bac-col-center">${escapeHtml(it.qty)}</td>
            <td class="bac-col-center">${escapeHtml(it.unit)}</td>
            <td class="bac-col-desc">${escapeHtml(it.description)}</td>
            ${quotesHtml}
          </tr>
        `);
      } else {
        const blankCells = suppliers.map(() => '<td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>').join('');
        bodyRowsHtml.push(`
          <tr class="bac-spacer-row">
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            ${blankCells}
          </tr>
        `);
      }
    }

    const purposeEmptyCells = suppliers.map(() => '<td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>').join('');
    const grandTotalCells = suppliers
      .map(
        (_, sIdx) => `
          <td class="bac-gt-blank">&nbsp;</td>
          <td class="bac-gt-blank">&nbsp;</td>
          <td class="bac-gt-val" data-bac-gt-sup="${sIdx}">${escapeHtml(formatAmount(grandTotals[sIdx]))}</td>
        `
      )
      .join('');

    const canvassPropControl = editable
      ? wrapPrintableField(
          `<input type="text" class="bac-inline-input bac-meta-input" data-bac-meta="canvassProposalNo" value="${escapeHtml(abstractObj.canvassProposalNo || '')}" placeholder="2026-001" aria-label="Canvass Proposal Number" />`,
          abstractObj.canvassProposalNo || ''
        )
      : `<span>${escapeHtml(abstractObj.canvassProposalNo || '')}</span>`;

    const abstractNoControl = editable
      ? wrapPrintableField(
          `<input type="text" class="bac-inline-input bac-meta-input" data-bac-meta="abstractNo" value="${escapeHtml(abstractObj.abstractNo || '')}" placeholder="2026-01-001" aria-label="Abstract Number" />`,
          abstractObj.abstractNo || ''
        )
      : `<span>${escapeHtml(abstractObj.abstractNo || '')}</span>`;

    const fundControl = editable
      ? wrapPrintableField(
          `<input type="text" class="bac-inline-input bac-meta-input" data-bac-meta="fundSource" value="${escapeHtml(abstractObj.fundSource || '')}" placeholder="General Fund" aria-label="Fund Source" />`,
          abstractObj.fundSource || ''
        )
      : `<span>${escapeHtml(abstractObj.fundSource || '')}</span>`;

    const venueControl = editable
      ? wrapPrintableField(
          `<input type="text" class="bac-inline-input bac-meta-input" data-bac-meta="venue" value="${escapeHtml(abstractObj.venue || '')}" placeholder="MAIN OFFICE" aria-label="Venue" />`,
          abstractObj.venue || ''
        )
      : `<span>${escapeHtml(abstractObj.venue || '')}</span>`;

    const dateOpeningControl = editable
      ? wrapPrintableField(
          `<input type="text" class="bac-inline-input bac-meta-input" data-bac-meta="dateOpening" value="${escapeHtml(abstractObj.dateOpening || '')}" placeholder="Date Opening" aria-label="Date Opening" />`,
          abstractObj.dateOpening || ''
        )
      : `<span>${escapeHtml(abstractObj.dateOpening || '')}</span>`;

    const remarksControl = editable
      ? `<textarea class="bac-remarks-input" rows="3" data-bac-meta="remarks" placeholder="REMARKS: Evaluation & award recommendation..." aria-label="BAC Remarks">${escapeHtml(abstractObj.remarks || '')}</textarea>`
      : `<div class="bac-remarks-static">${escapeHtml(abstractObj.remarks || '')}</div>`;

    const renderSigSlot = (sigKey) => {
      const s = sigs[sigKey] || {};
      const imgHtml = s.signature_data_url
        ? `<img class="bac-sig-img" src="${s.signature_data_url}" alt="Signature of ${escapeHtml(s.name || '')}" />`
        : '';
      const sigActionAttrs = editable
        ? ` data-bac-sig-key="${escapeHtml(sigKey)}" role="button" tabindex="0" title="Click to sign (${escapeHtml(s.name || '')})" style="cursor:pointer;"`
        : '';
      return `
        <div class="bac-sig-person"${sigActionAttrs}>
          <div class="bac-sig-ink">${imgHtml}</div>
          <div class="bac-sig-name">${escapeHtml(s.name || '')}</div>
          <div class="bac-sig-role">${escapeHtml(s.roleLabel || '')}</div>
        </div>
      `;
    };

    const compactCls = items.length >= 14 ? ' bac-dense-print' : items.length >= 10 ? ' bac-compact-print' : '';
    const totalTableCols = 4 + suppliers.length * 3;
    const summaryInfo = computeAbstractSummaryTotal(abstractObj);
    const amountWords = global.LeyecoRequisitionStore?.amountToPhilippinePesoWords
      ? global.LeyecoRequisitionStore.amountToPhilippinePesoWords(summaryInfo.amount)
      : '';
    const summaryAmtFmt =
      summaryInfo.amount > 0 ? formatAmount(summaryInfo.amount) : '₱0.00';
    const printGuardHtml = global.LeyecoRequisitionStore?.buildPrintGuardBarHtml
      ? global.LeyecoRequisitionStore.buildPrintGuardBarHtml({
          orientation: 'landscape',
          label: 'BAC Abstract Print Guard',
        })
      : '';

    containerEl.innerHTML = `
      ${printGuardHtml}
      <div class="bac-form-scroll">
        <article class="bac-form-sheet${compactCls}" style="--bac-sup-count: ${supCount};" aria-label="Official BAC Abstract of Quotations">
          <table class="bac-items-table">
            <colgroup>${colWidthsHtml}</colgroup>
            <thead>
              <tr class="bac-repeat-header-row">
                <th colspan="${totalTableCols}" class="bac-repeat-header-cell">
                  <div class="bac-header">
                    <div class="bac-brand-left">
                      <img class="bac-logo-img" src="../../assets/leyeco3-logo-clean.png" alt="LEYECO III Logo" />
                      <div class="bac-brand-text">
                        <span class="bac-coop-abbr">LEYECO III</span>
                        <span class="bac-coop-full">LEYTE III ELECTRIC COOPERATIVE, INC.</span>
                        <span class="bac-coop-tagline">Lighting Houses, Lighting Homes, Lighting Hopes</span>
                      </div>
                    </div>
                    <div class="bac-header-right">
                      <img class="bac-iso-img" src="../../assets/nqa-iso9001.png" alt="NQA ISO 9001 UKAS" />
                      <div class="bac-committee-banner">BIDS AND AWARDS COMMITTEE</div>
                    </div>
                  </div>

                  <div class="bac-double-rule"></div>

                  <div class="bac-meta-grid">
                    <div class="bac-meta-col">
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">Canvass Proposal #:</span>
                        <span class="bac-meta-val">${canvassPropControl}</span>
                      </div>
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">RF NO.</span>
                        <span class="bac-meta-val bac-rf-inline">
                          <strong>${escapeHtml(abstractObj.reqNo || '')}</strong>
                          <span class="bac-dated-lbl">dated</span>
                          <span>${escapeHtml(abstractObj.rfDate || '')}</span>
                        </span>
                      </div>
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">Fund Source:</span>
                        <span class="bac-meta-val">${fundControl}</span>
                      </div>
                    </div>

                    <div class="bac-meta-col bac-meta-col-right">
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">ABSTRACT No.:</span>
                        <span class="bac-meta-val">${abstractNoControl}</span>
                      </div>
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">Venue :</span>
                        <span class="bac-meta-val">${venueControl}</span>
                      </div>
                      <div class="bac-meta-row">
                        <span class="bac-meta-lbl">Date Opening:</span>
                        <span class="bac-meta-val">${dateOpeningControl}</span>
                      </div>
                    </div>
                  </div>
                </th>
              </tr>
              <tr>
                <th rowspan="3" class="bac-fixed-th">Item<br />No.</th>
                <th rowspan="3" class="bac-fixed-th">QTY.</th>
                <th rowspan="3" class="bac-fixed-th">UNIT</th>
                <th rowspan="3" class="bac-fixed-th">PARTICULARS</th>
                ${supplierNameHeadersHtml}
              </tr>
              <tr>
                ${supplierAddrHeadersHtml}
              </tr>
              <tr class="bac-yellow-row">
                ${supplierSubHeadersHtml}
              </tr>
            </thead>
            <tbody>
              ${bodyRowsHtml.join('')}
              <tr class="bac-purpose-row">
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td class="bac-purpose-highlight">${escapeHtml(abstractObj.purpose || '')}</td>
                ${purposeEmptyCells}
              </tr>
              <tr class="bac-grand-total-row">
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td class="bac-gt-label">GRAND TOTAL</td>
                ${grandTotalCells}
              </tr>
              <tr class="bac-amount-words-row">
                <td colspan="${totalTableCols}" data-bac-amount-words>
                  <span class="amount-words-lbl">AMOUNT IN WORDS (${escapeHtml(summaryInfo.label)}):</span>
                  <span class="amount-words-val">${escapeHtml(amountWords)}</span>
                  <span class="amount-words-num">(${escapeHtml(summaryAmtFmt)})</span>
                </td>
              </tr>
            </tbody>
          </table>

          <div class="bac-remarks-box">
            ${remarksControl}
          </div>

          <div class="bac-signatories-wrap">
            <div class="bac-sig-col-left">
              <div class="bac-sig-caption">Prepared by:</div>
              ${renderSigSlot('prepared_by')}
            </div>

            <div class="bac-sig-col-right">
              <div class="bac-sig-caption">Certified Correct:</div>
              <div class="bac-certified-grid">
                ${renderSigSlot('bac_member_1')}
                ${renderSigSlot('bac_member_2')}
                ${renderSigSlot('bac_member_3')}
                ${renderSigSlot('bac_vice_chair')}
                ${renderSigSlot('bac_chair')}
              </div>
            </div>
          </div>
        </article>
      </div>
      ${options.hideTimeline ? '' : buildAocTimelineHtml(abstractObj, aocTimelineStages)}
    `;

    if (!options.hideTimeline) {
      bindInteractiveAoc4dTimeline(containerEl, aocTimelineStages);
    }

    const buildExportAbstractSnapshot = () => {
      const snap = {
        ...abstractObj,
        suppliers: Array.isArray(abstractObj.suppliers)
          ? abstractObj.suppliers.map((s) => ({ ...s }))
          : [],
        items: Array.isArray(abstractObj.items)
          ? abstractObj.items.map((it) => ({
              ...it,
              quotes: Array.isArray(it.quotes) ? it.quotes.map((q) => ({ ...q })) : [],
            }))
          : [],
      };
      if (editable) {
        containerEl.querySelectorAll('[data-bac-meta]').forEach((el) => {
          const k = el.getAttribute('data-bac-meta');
          if (k) snap[k] = el.value;
        });
        containerEl.querySelectorAll('[data-bac-sup-idx][data-bac-sup-field]').forEach((el) => {
          const sIdx = Number(el.getAttribute('data-bac-sup-idx'));
          const field = el.getAttribute('data-bac-sup-field');
          if (Number.isFinite(sIdx) && snap.suppliers[sIdx] && field) {
            snap.suppliers[sIdx][field] = el.value;
          }
        });
        containerEl.querySelectorAll('input[data-bac-quote-field]').forEach((el) => {
          const iIdx = Number(el.getAttribute('data-bac-item-idx'));
          const sIdx = Number(el.getAttribute('data-bac-sup-idx'));
          const field = el.getAttribute('data-bac-quote-field');
          const item = snap.items[iIdx];
          if (!item || !Number.isFinite(sIdx) || !field) return;
          if (!item.quotes[sIdx]) item.quotes[sIdx] = {};
          if (field === 'unitPrice') {
            const raw = String(el.value || '').trim();
            const num = raw === '' ? '' : Number(raw);
            item.quotes[sIdx].unitPrice = raw === '' || !Number.isFinite(num) ? '' : num;
            const qty = Number(item.qty || 0);
            item.quotes[sIdx].amount =
              item.quotes[sIdx].unitPrice !== '' && Number(item.quotes[sIdx].unitPrice) > 0
                ? Math.round(qty * Number(item.quotes[sIdx].unitPrice) * 100) / 100
                : 0;
          } else {
            item.quotes[sIdx][field] = el.value;
          }
        });
        snap.grandTotals = snap.suppliers.map((_, sIdx) => {
          const sum = snap.items.reduce((acc, it) => acc + Number(it.quotes?.[sIdx]?.amount || 0), 0);
          return Math.round(sum * 100) / 100;
        });
      }
      return snap;
    };

    global.LeyecoRequisitionStore?.bindPrintGuardBar?.(containerEl, {
      onExportDocx: (exporter) => exporter.exportBacAbstractWord(buildExportAbstractSnapshot()),
      onExportXlsx: (exporter) => exporter.exportBacAbstractExcel(buildExportAbstractSnapshot()),
    });

    if (editable && containerEl.dataset && !containerEl.dataset.bacPrintMirrorBound && typeof containerEl.addEventListener === 'function') {
      containerEl.dataset.bacPrintMirrorBound = '1';
      containerEl.addEventListener('input', (ev) => {
        const inp = ev.target?.closest?.('.bac-print-field-wrap > input');
        if (!inp) return;
        const mirror = inp.parentElement?.querySelector?.('.bac-print-val');
        if (mirror) {
          mirror.textContent = inp.classList.contains('bac-sup-name-input')
            ? String(inp.value || '').toUpperCase()
            : (inp.value || '');
        }
      });

      // Keyboard Navigation (Tab / Enter / Shift+Enter / ArrowUp / ArrowDown) on inline price & brand inputs
      containerEl.addEventListener('keydown', (ev) => {
        const inp = ev.target?.closest?.('input[data-bac-quote-field]');
        if (!inp) return;
        const itemIdx = Number(inp.getAttribute('data-bac-item-idx'));
        const supIdx = Number(inp.getAttribute('data-bac-sup-idx'));
        const field = inp.getAttribute('data-bac-quote-field');
        if (!Number.isFinite(itemIdx) || !Number.isFinite(supIdx)) return;

        const focusTarget = (nextEl) => {
          if (!nextEl) return false;
          ev.preventDefault();
          nextEl.focus();
          if (typeof nextEl.select === 'function') nextEl.select();
          return true;
        };

        if (ev.key === 'Enter' || ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          if (ev.key === 'ArrowUp' || (ev.key === 'Enter' && ev.shiftKey)) {
            const prevRow = containerEl.querySelector(
              `input[data-bac-item-idx="${itemIdx - 1}"][data-bac-sup-idx="${supIdx}"][data-bac-quote-field="${field}"]`
            );
            focusTarget(prevRow);
            return;
          }
          const nextRow = containerEl.querySelector(
            `input[data-bac-item-idx="${itemIdx + 1}"][data-bac-sup-idx="${supIdx}"][data-bac-quote-field="${field}"]`
          );
          if (nextRow) {
            focusTarget(nextRow);
            return;
          }
          if (ev.key === 'Enter') {
            const nextSupTop = containerEl.querySelector(
              `input[data-bac-item-idx="0"][data-bac-sup-idx="${supIdx + 1}"][data-bac-quote-field="${field}"]`
            );
            focusTarget(nextSupTop);
          }
          return;
        }

        if (ev.key === 'Tab') {
          const allQuoteInputs = Array.from(containerEl.querySelectorAll('input[data-bac-quote-field]'));
          const curPos = allQuoteInputs.indexOf(inp);
          if (curPos >= 0) {
            const nextPos = ev.shiftKey ? curPos - 1 : curPos + 1;
            if (nextPos >= 0 && nextPos < allQuoteInputs.length) {
              focusTarget(allQuoteInputs[nextPos]);
            }
          }
        }
      });
    }
  }

  global.renderBacAbstractForm = renderBacAbstractForm;
  global.BacAbstractComponent = {
    render: renderBacAbstractForm,
    computeAbstractSummaryTotal,
  };
})(window);
