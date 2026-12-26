(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatMoney(amount) {
    return `₱${Number(amount || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  const SIGNATORY_SLOTS = [
    {
      key: 'prepared_by',
      defaultCaption: 'Prepared by:',
      defaultName: 'ENGR. THOMAS JOHN C. BURERES',
      defaultRole: 'BAC Secretary',
    },
    {
      key: 'funds_availability',
      defaultCaption: 'Funds Availability:',
      defaultName: 'ABRAHAM MENDIOLA ABARCA, JR.',
      defaultRole: 'Accounting Div. Supervisor/Budget Officer',
    },
    {
      key: 'pre_audited_by',
      defaultCaption: 'Pre-Audited by:',
      defaultName: 'RENEE AGUIRRE ONG, CPA',
      defaultRole: 'Internal Audit Dept. Manager',
    },
    {
      key: 'approved_by',
      defaultCaption: 'Approved by:',
      defaultName: 'DR. ALLAN LAMPARAZ LANIBA, OFS',
      defaultRole: 'General Manager',
    },
  ];

  function buildAbstractSyncBannerHtml(canvassPoObj, editable = true) {
    const sync = canvassPoObj?.abstractSync;
    if (!sync || !sync.hasLinkedAbstractData) return '';

    const absRef = sync.abstractNo ? ` (${escapeHtml(sync.abstractNo)})` : '';
    if (sync.isDrifted) {
      const fieldsList = (sync.driftedFields || []).slice(0, 4).map(escapeHtml).join(', ');
      const extraCount = (sync.driftedFields || []).length > 4 ? ` +${sync.driftedFields.length - 4} more` : '';
      const totalsNote =
        Math.abs(Number(sync.poTotal || 0) - Number(sync.abstractTotal || 0)) > 0.005
          ? ` • Abstract Total: <strong>${escapeHtml(formatMoney(sync.abstractTotal))}</strong> vs. PO Total: <strong>${escapeHtml(formatMoney(sync.poTotal))}</strong>`
          : '';
      return `
        <div class="po-abstract-sync-bar is-drifted no-print" data-po-abstract-sync-bar role="status">
          <div class="po-abstract-sync-info">
            <span class="po-abstract-sync-badge">Modified from Abstract</span>
            <span class="po-abstract-sync-meta">
              Changed vs. BAC Abstract${absRef}: <strong>${fieldsList}${escapeHtml(extraCount)}</strong>${totalsNote}
            </span>
          </div>
          ${
            editable
              ? `<button type="button" class="po-resync-abstract-btn" data-po-resync-abstract="1">Re-sync from Abstract</button>`
              : ''
          }
        </div>
      `;
    }

    const signedTag = sync.hasSignedAbstract
      ? `Signed BAC Abstract${absRef}`
      : `BAC Abstract${absRef}`;
    return `
      <div class="po-abstract-sync-bar no-print" data-po-abstract-sync-bar role="status">
        <div class="po-abstract-sync-info">
          <span class="po-abstract-sync-badge">Synced from Abstract</span>
          <span class="po-abstract-sync-meta">
            Winning Supplier, Unit Prices &amp; Brands match <strong>${signedTag}</strong> (${escapeHtml(formatMoney(sync.poTotal))}).
          </span>
        </div>
      </div>
    `;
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

  function buildPo4dStages(canvassPoObj) {
    const poSigs = canvassPoObj?.poSignatories || {};
    const reqHistory = Array.isArray(canvassPoObj?.reqApprovalHistory)
      ? canvassPoObj.reqApprovalHistory
      : [];
    let baselineMs = NaN;
    for (let i = reqHistory.length - 1; i >= 0; i -= 1) {
      const ms = parseTl4dTsMs(reqHistory[i]?.timestamp);
      if (Number.isFinite(ms)) {
        baselineMs = ms;
        break;
      }
    }

    const conformeSig =
      poSigs?.conforme?.signature_data_url ||
      canvassPoObj?.conformeSignature ||
      canvassPoObj?.conforme_signature ||
      '';
    const supplierLabel =
      canvassPoObj?.conformeName ||
      canvassPoObj?.supplier ||
      'Winning Supplier';

    const defs = [
      {
        shortLabel: 'BAC Sec',
        fullTitle: 'BAC Secretary',
        signerName: poSigs.prepared_by?.name || 'BAC Secretary',
        timestamp: poSigs.prepared_by?.signed_at || '',
        signatureUrl: poSigs.prepared_by?.signature_data_url || canvassPoObj?.preparedBySignature || '',
        status: poSigs.prepared_by?.status || '',
        remarks: poSigs.prepared_by?.remarks || '',
        doneRemarks: canvassPoObj?.poNo
          ? `Purchase Order ${canvassPoObj.poNo} prepared in BAC Canvassing Portal.`
          : 'Purchase Order prepared in BAC Canvassing Portal.',
        activeRemarks: 'Awaiting BAC Secretary signature on PO.',
      },
      {
        shortLabel: 'Budget',
        fullTitle: 'Budget Officer',
        signerName: poSigs.funds_availability?.name || 'Budget Officer',
        timestamp: poSigs.funds_availability?.signed_at || '',
        signatureUrl: poSigs.funds_availability?.signature_data_url || '',
        status: poSigs.funds_availability?.status || '',
        remarks: poSigs.funds_availability?.remarks || '',
        doneRemarks: 'Funds availability certified for the final PO amount.',
        activeRemarks: 'Awaiting Budget Officer certification.',
      },
      {
        shortLabel: 'Auditor',
        fullTitle: 'Internal Auditor',
        signerName: poSigs.pre_audited_by?.name || 'Internal Auditor',
        timestamp: poSigs.pre_audited_by?.signed_at || '',
        signatureUrl: poSigs.pre_audited_by?.signature_data_url || '',
        status: poSigs.pre_audited_by?.status || '',
        remarks: poSigs.pre_audited_by?.remarks || '',
        doneRemarks: 'PO pre-audited against quotes and BAC Abstract.',
        activeRemarks: 'Awaiting Internal Auditor pre-audit signature.',
      },
      {
        shortLabel: 'GM (OGM)',
        fullTitle: 'General Manager',
        signerName: poSigs.approved_by?.name || 'General Manager',
        timestamp: poSigs.approved_by?.signed_at || '',
        signatureUrl: poSigs.approved_by?.signature_data_url || '',
        status: poSigs.approved_by?.status || '',
        remarks: poSigs.approved_by?.remarks || '',
        doneRemarks: 'Final PO approval granted for release.',
        activeRemarks: 'Awaiting General Manager approval.',
      },
      {
        shortLabel: 'Supplier',
        fullTitle: 'Supplier (Conforme)',
        signerName: supplierLabel,
        timestamp: poSigs.conforme?.signed_at || canvassPoObj?.conformeDate || '',
        signatureUrl: conformeSig,
        status: poSigs.conforme?.status || '',
        remarks: poSigs.conforme?.remarks || '',
        doneRemarks: 'Winning supplier accepted and signed Conforme.',
        activeRemarks: 'Awaiting supplier Conforme signature.',
      },
    ];

    let lastDoneMs = baselineMs;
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

  function renderPoTl4dDetailHtml(stage) {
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

  function buildPoAuditTimelineHtml(canvassPoObj, prebuiltStages = null) {
    if (!canvassPoObj) return '';
    const stages = Array.isArray(prebuiltStages) ? prebuiltStages : buildPo4dStages(canvassPoObj);
    if (!stages.length) return '';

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
    const uid = `tl4dPoForm_${String(canvassPoObj.poNo || canvassPoObj.reqId || 'doc').replace(/[^a-zA-Z0-9_-]/g, '')}`;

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
      <section class="tl4d-shell req-doc-tl4d no-print" data-tl4d-root="true" aria-label="Interactive Purchase Order Approval Timeline">
        <div class="tl4d-header">
          <div class="tl4d-title-group">
            <h3 class="tl4d-title">PO Approval Timeline</h3>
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

        <div class="tl4d-track${hasStoppedAtReturn ? ' is-returned-track' : ''}" data-tl4d-count="${stages.length}" role="group" aria-label="Purchase Order Approval stages">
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
            aria-label="Scrub through PO Approval Timeline stages"
          />
        </div>

        <div class="tl4d-detail" data-tl4d-detail="true">
          ${renderPoTl4dDetailHtml(stages[defaultIdx])}
        </div>
      </section>
    `;
  }

  function bindInteractivePo4dTimeline(containerEl, stages) {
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
        detailEl.innerHTML = renderPoTl4dDetailHtml(stages[clamped]);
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

  /**
   * Renders the official Requisition System Purchase Order / Canvasing Sheet
   * matching PURCHASE-ORDER-NO.docx with live requisition item auto-fill,
   * optional direct inline inputs, dynamic `+` item rows, and live floating approver e-signatures.
   */
  function renderPurchaseOrderForm(containerEl, canvassPoObj, options = {}) {
    if (!containerEl) return;
    if (!canvassPoObj) {
      const emptyHtml = global.LeyecoRequisitionStore?.buildFriendlyEmptyCardHtml
        ? global.LeyecoRequisitionStore.buildFriendlyEmptyCardHtml({
            title: 'No requisition selected for Purchase Order',
            subtitle: 'Select a requisition to prepare, review, or print its Purchase Order.',
            icon: 'document',
          })
        : `<div class="empty-cell">No requisition selected for Canvasing / Purchase Order.</div>`;
      containerEl.innerHTML = emptyHtml;
      return;
    }

    const editable = options.editable !== false;
    const poTimelineStages = options.hideTimeline ? [] : buildPo4dStages(canvassPoObj);
    const items = Array.isArray(canvassPoObj.items) ? canvassPoObj.items : [];
    const totalRowsTarget = Math.max(10, items.length + 1);
    const densityClass =
      items.length >= 16 ? ' po-dense-print' : items.length >= 12 ? ' po-compact-print' : '';
    const bodyRowsHtml = [];

    const abstractSync = canvassPoObj.abstractSync || {};
    const hasLinkedAbstract = Boolean(abstractSync.hasLinkedAbstractData);

    for (let i = 0; i < totalRowsTarget; i++) {
      if (i < items.length) {
        const it = items[i];
        const isExtra = Boolean(it.isExtra);
        const hasPrice = Number(it.unitPrice || 0) > 0;
        const hasTotal = Number(it.total || 0) > 0 || hasPrice;
        const priceDisplay = hasPrice ? formatMoney(it.unitPrice) : '';

        const itemNoCell = escapeHtml(it.itemNo || i + 1);

        const attrIdx = isExtra
          ? `data-po-extra-idx="${it.extraIdx}"`
          : `data-po-item-idx="${it.reqItemIdx ?? i}"`;
        const attrFieldName = isExtra ? 'data-po-extra-field' : 'data-po-item-field';

        const qtyCell = isExtra && editable
          ? `<input type="number" min="0" step="any" class="po-inline-input po-inline-center" ${attrIdx} ${attrFieldName}="qty" value="${it.qty !== '' && it.qty !== undefined ? escapeHtml(it.qty) : ''}" placeholder="Qty" aria-label="Row ${i + 1} Qty" />`
          : escapeHtml(it.qty);

        const unitCell = isExtra && editable
          ? `<input type="text" class="po-inline-input po-inline-center" ${attrIdx} ${attrFieldName}="unit" value="${escapeHtml(it.unit || '')}" placeholder="unit" aria-label="Row ${i + 1} Unit" />`
          : escapeHtml(it.unit);

        const descCell = isExtra && editable
          ? `<input type="text" class="po-inline-input" ${attrIdx} ${attrFieldName}="description" value="${escapeHtml(it.description || '')}" placeholder="Item description / specs" aria-label="Row ${i + 1} Description" />`
          : escapeHtml(it.description || '');

        const fundCell = editable
          ? `<input type="text" class="po-inline-input po-inline-center" ${attrIdx} ${attrFieldName}="sourceOfFund" value="${escapeHtml(it.sourceOfFund || '')}" placeholder="Fund" aria-label="Item ${i + 1} Source of Fund" />`
          : escapeHtml(it.sourceOfFund || '');

        const priceDriftClass = !isExtra
          ? it.priceModifiedFromAbstract
            ? ' po-abstract-drifted'
            : it.fromAbstract && Number(it.abstractUnitPrice || 0) > 0
              ? ' po-abstract-synced'
              : ''
          : '';
        const priceTitle =
          !isExtra && Number(it.abstractUnitPrice || 0) > 0
            ? it.priceModifiedFromAbstract
              ? `Modified from BAC Abstract (Abstract: ${formatMoney(it.abstractUnitPrice)})`
              : `Synced from BAC Abstract (${formatMoney(it.abstractUnitPrice)})`
            : '';

        const unitPriceCell = editable
          ? `<input type="text" inputmode="decimal" class="po-inline-input po-inline-right${priceDriftClass}" ${attrIdx} ${attrFieldName}="unitPrice" data-raw-price="${hasPrice ? Number(it.unitPrice) : ''}" value="${escapeHtml(priceDisplay)}" placeholder="₱0.00" title="${escapeHtml(priceTitle)}" aria-label="Item ${i + 1} Unit Price" />`
          : (hasPrice ? escapeHtml(priceDisplay) : '');

        const brandDriftClass = !isExtra
          ? it.brandModifiedFromAbstract
            ? ' po-abstract-drifted'
            : it.fromAbstract && it.abstractBrand
              ? ' po-abstract-synced'
              : ''
          : '';
        const brandTitle =
          !isExtra && it.abstractBrand
            ? it.brandModifiedFromAbstract
              ? `Modified from BAC Abstract (Abstract: ${it.abstractBrand})`
              : `Synced from BAC Abstract (${it.abstractBrand})`
            : '';

        const brandCell = editable
          ? `<input type="text" class="po-inline-input po-inline-center${brandDriftClass}" ${attrIdx} ${attrFieldName}="brand" value="${escapeHtml(it.brand || '')}" placeholder="Brand" title="${escapeHtml(brandTitle)}" aria-label="Item ${i + 1} Brand" />`
          : escapeHtml(it.brand || '');

        bodyRowsHtml.push(`
          <tr>
            <td class="po-col-center">${itemNoCell}</td>
            <td class="po-col-center">${qtyCell}</td>
            <td class="po-col-center">${unitCell}</td>
            <td>${descCell}</td>
            <td class="po-col-center">${fundCell}</td>
            <td class="po-col-right">${unitPriceCell}</td>
            <td class="po-col-center">${brandCell}</td>
            <td class="po-col-right" data-po-total-cell="${i}">${hasTotal ? escapeHtml(formatMoney(it.total)) : ''}</td>
          </tr>
        `);
      } else {
        bodyRowsHtml.push(`
          <tr class="po-spacer-row">
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
          </tr>
        `);
      }
    }

    const poSigs = canvassPoObj.poSignatories || {};
    const signatoriesHtml = SIGNATORY_SLOTS.map((meta) => {
      const slot = poSigs[meta.key] || {};
      const sigUrl = slot.signature_data_url || '';
      const printedName = sigUrl ? (slot.name || meta.defaultName) : '';
      const roleLabel = slot.roleLabel || meta.defaultRole;

      return `
        <div class="po-sig-block">
          <div class="po-sig-caption">
            <span>${escapeHtml(slot.title || meta.defaultCaption)}</span>
          </div>
          <div class="po-sig-stage">
            <div class="po-sig-ink-slot">
              ${
                sigUrl
                  ? `<img class="po-sig-overlay" src="${sigUrl}" alt="Signature of ${escapeHtml(printedName)}" />`
                  : ''
              }
            </div>
            <div class="po-sig-name">${printedName ? escapeHtml(printedName) : '&nbsp;'}</div>
            <div class="po-sig-role">${escapeHtml(roleLabel)}</div>
          </div>
        </div>
      `;
    }).join('');

    const grandTotalVal = Number(canvassPoObj.grandTotal || 0);
    const grandTotalDisplay = grandTotalVal > 0 ? formatMoney(grandTotalVal) : '₱0.00';

    const wrapPrintableField = (inputHtml, mirrorVal, extraClass = '') =>
      editable
        ? `<span class="po-print-field-wrap${extraClass ? ' ' + extraClass : ''}">${inputHtml}<span class="po-print-val${extraClass ? ' ' + extraClass : ''}">${escapeHtml(mirrorVal || '')}</span></span>`
        : inputHtml;

    const poNoControl = editable
      ? wrapPrintableField(
          `<input type="text" class="po-inline-input po-inline-pono" data-po-header="poNo" value="${escapeHtml(canvassPoObj.poNo || '')}" placeholder="PO-2026-000" aria-label="Purchase Order Number" />`,
          canvassPoObj.poNo || '',
          'po-doc-number-wrap'
        )
      : `<span class="po-doc-number">${escapeHtml(canvassPoObj.poNo || '')}</span>`;

    const supplierDriftClass = abstractSync.supplierModifiedFromAbstract
      ? ' po-abstract-drifted'
      : abstractSync.supplierFromAbstract
        ? ' po-abstract-synced'
        : '';
    const supplierTitle = abstractSync.abstractWinnerSupplier
      ? abstractSync.supplierModifiedFromAbstract
        ? `Modified from BAC Abstract winner (${abstractSync.abstractWinnerSupplier})`
        : `Synced from BAC Abstract winner (${abstractSync.abstractWinnerSupplier})`
      : '';
    const supplierControl = editable
      ? wrapPrintableField(
          `<input type="text" class="po-inline-input${supplierDriftClass}" data-po-header="supplier" value="${escapeHtml(canvassPoObj.supplier || '')}" placeholder="Enter Supplier / Vendor" title="${escapeHtml(supplierTitle)}" aria-label="TO Supplier" />`,
          canvassPoObj.supplier || ''
        )
      : escapeHtml(canvassPoObj.supplier || '');

    const dateControl = editable
      ? wrapPrintableField(
          `<input type="text" class="po-inline-input" data-po-header="date" value="${escapeHtml(canvassPoObj.date || '')}" placeholder="Date" aria-label="Purchase Order Date" />`,
          canvassPoObj.date || ''
        )
      : escapeHtml(canvassPoObj.date || '');

    const conformeUpper = String(canvassPoObj.conforme || '').toUpperCase();
    const hasConforme = Boolean(conformeUpper.trim());
    const conformeControl = editable
      ? `<div class="po-conforme-sizer" data-value="${escapeHtml(conformeUpper)}" data-has-value="${hasConforme ? 'true' : 'false'}">
          <input type="text" size="1" class="po-inline-input po-inline-conforme" data-po-header="conforme" value="${escapeHtml(conformeUpper)}" placeholder="REPRESENTATIVE / DATE" aria-label="Conforme Representative and Date" />
        </div>`
      : `<div class="po-conforme-line">${escapeHtml(conformeUpper)}</div>`;

    const syncBannerHtml = buildAbstractSyncBannerHtml(canvassPoObj, editable);
    const poAmountWords = global.LeyecoRequisitionStore?.amountToPhilippinePesoWords
      ? global.LeyecoRequisitionStore.amountToPhilippinePesoWords(grandTotalVal)
      : '';
    const printGuardHtml = global.LeyecoRequisitionStore?.buildPrintGuardBarHtml
      ? global.LeyecoRequisitionStore.buildPrintGuardBarHtml({
          orientation: 'portrait',
          label: 'Purchase Order Print Guard',
        })
      : '';

    containerEl.innerHTML = `
      ${printGuardHtml}
      ${syncBannerHtml}
      <div class="po-form-scroll">
        <article class="po-form-sheet${densityClass}" aria-label="Official Purchase Order and Canvasing Form">
          <table class="po-items-table">
            <colgroup>
              <col style="width: 6.5%;" />
              <col style="width: 6.5%;" />
              <col style="width: 6.5%;" />
              <col style="width: 36.5%;" />
              <col style="width: 9%;" />
              <col style="width: 11.5%;" />
              <col style="width: 9%;" />
              <col style="width: 14.5%;" />
            </colgroup>
            <thead>
              <tr class="po-repeat-header-row">
                <th colspan="8" class="po-repeat-header-cell">
                  <div class="po-header">
                    <div class="po-brand-left">
                      <img class="po-logo-img" src="../../assets/leyeco3-logo-clean.png" alt="LEYECO III Logo" />
                      <div class="po-brand-text">
                        <span class="po-coop-abbr">LEYECO III</span>
                        <span class="po-coop-full">LEYTE III ELECTRIC COOPERATIVE, INC.</span>
                        <span class="po-coop-tagline">Lighting Houses, Lighting Homes, Lighting Hopes</span>
                      </div>
                    </div>
                    <div class="po-iso-right">
                      <img class="po-iso-img" src="../../assets/nqa-iso9001.png" alt="NQA ISO 9001 Registered UKAS Quality Management" />
                    </div>
                  </div>

                  <div class="po-title-row">
                    <h2 class="po-doc-title">PURCHASE ORDER NO.:</h2>
                    ${poNoControl}
                  </div>

                  <table class="po-meta-table">
                    <colgroup>
                      <col style="width: 6%;" />
                      <col style="width: 58%;" />
                      <col style="width: 7%;" />
                      <col style="width: 29%;" />
                    </colgroup>
                    <tbody>
                      <tr>
                        <td class="po-meta-label">TO:</td>
                        <td class="po-meta-val">${supplierControl}${hasLinkedAbstract && editable ? `<span class="po-field-src-tag no-print${abstractSync.supplierModifiedFromAbstract ? ' is-modified' : ''}" data-po-supplier-tag>${abstractSync.supplierModifiedFromAbstract ? 'Modified from Abstract' : 'From BAC Abstract'}</span>` : ''}</td>
                        <td class="po-meta-label">Date:</td>
                        <td class="po-meta-val">${dateControl}</td>
                      </tr>
                      <tr class="po-meta-spacer">
                        <td colspan="4">&nbsp;</td>
                      </tr>
                    </tbody>
                  </table>

                  <p class="po-directive">
                    Immediately upon your receipt of this ORDER, please furnish the following materials/items/services at prices quoted/offered. Be informed further to DELIVER the same to ${escapeHtml(!canvassPoObj.deliveryPlace || String(canvassPoObj.deliveryPlace).trim().toLowerCase() === 'main office' ? 'LEYECO III Office, Real St., Balire, Tunga, Leyte' : canvassPoObj.deliveryPlace)}.
                  </p>
                </th>
              </tr>
              <tr class="po-col-head-row">
                <th>ITEM NO.</th>
                <th>QTY.</th>
                <th>UNIT</th>
                <th>DESCRIPTION</th>
                <th>Source of Fund</th>
                <th>UNIT PRICE</th>
                <th>BRAND</th>
                <th>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRowsHtml.join('')}
              <tr class="po-grand-total-row">
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td>&nbsp;</td>
                <td class="po-grand-total-label">GRAND TOTAL</td>
                <td class="po-grand-total-yellow">&nbsp;</td>
                <td class="po-grand-total-yellow">&nbsp;</td>
                <td class="po-grand-total-val" colspan="2" data-po-grand-total>${escapeHtml(grandTotalDisplay)}</td>
              </tr>
              <tr class="po-amount-words-row">
                <td colspan="8" data-po-amount-words>
                  <span class="amount-words-lbl">AMOUNT IN WORDS:</span>
                  <span class="amount-words-val">${escapeHtml(poAmountWords)}</span>
                </td>
              </tr>
            </tbody>
          </table>

          <div class="po-signatories-grid">
            ${signatoriesHtml}
          </div>

          <div class="po-conforme-wrap">
            <div class="po-conforme-label">Conforme:</div>
            ${conformeControl}
            <div class="po-conforme-sub">Representative/Supplier &amp; Date</div>
          </div>
        </article>
      </div>
      ${options.hideTimeline ? '' : buildPoAuditTimelineHtml(canvassPoObj, poTimelineStages)}
    `;

    if (!options.hideTimeline) {
      bindInteractivePo4dTimeline(containerEl, poTimelineStages);
    }

    const buildExportPoSnapshot = () => {
      const snap = {
        ...canvassPoObj,
        items: Array.isArray(canvassPoObj.items)
          ? canvassPoObj.items.map((it) => ({ ...it }))
          : [],
      };
      if (editable) {
        containerEl.querySelectorAll('[data-po-header]').forEach((el) => {
          const k = el.getAttribute('data-po-header');
          if (k) snap[k] = el.value;
        });
      }
      return snap;
    };

    global.LeyecoRequisitionStore?.bindPrintGuardBar?.(containerEl, {
      onExportDocx: (exporter) => exporter.exportPurchaseOrderWord(buildExportPoSnapshot()),
      onExportXlsx: (exporter) => exporter.exportPurchaseOrderExcel(buildExportPoSnapshot()),
    });

    if (editable && containerEl.dataset && !containerEl.dataset.poPrintMirrorBound && typeof containerEl.addEventListener === 'function') {
      containerEl.dataset.poPrintMirrorBound = '1';
      containerEl.addEventListener('input', (ev) => {
        const inp = ev.target?.closest?.('.po-print-field-wrap > input');
        if (!inp) return;
        const mirror = inp.parentElement?.querySelector?.('.po-print-val');
        if (mirror) mirror.textContent = inp.value || '';
      });
    }
  }

  global.renderPurchaseOrderForm = renderPurchaseOrderForm;
  global.PoCanvassFormComponent = {
    render: renderPurchaseOrderForm,
    buildAbstractSyncBannerHtml,
    buildPoAuditTimelineHtml,
  };
})(window);
