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

  function buildPoAuditTimelineHtml(canvassPoObj) {
    if (!canvassPoObj) return '';
    const entries = [];
    const reqHistory = Array.isArray(canvassPoObj.reqApprovalHistory)
      ? canvassPoObj.reqApprovalHistory
      : [];

    reqHistory.forEach((h) => {
      entries.push({
        name: String(h?.approverName || h?.name || h?.role || 'Staff').trim(),
        role: String(h?.role || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head').trim(),
        action: String(h?.action || 'Signed').trim(),
        timestamp: String(h?.timestamp || '').trim(),
        remarks: String(h?.remarks || '').trim(),
      });
    });

    const poSigs = canvassPoObj.poSignatories || {};
    const prep = poSigs.prepared_by;
    if (prep && prep.signature_data_url) {
      entries.push({
        name: String(prep.name || 'BAC Secretary').trim(),
        role: String(prep.roleLabel || 'BAC Secretary').trim(),
        action: 'PO Signed (Prepared By)',
        timestamp: String(prep.signed_at || '').trim(),
        remarks: canvassPoObj.poNo ? `Purchase Order ${canvassPoObj.poNo} prepared and signed.` : 'Purchase Order prepared and signed.',
      });
    } else if (!entries.length) {
      SIGNATORY_SLOTS.forEach((meta) => {
        const slot = poSigs[meta.key];
        if (!slot || (!slot.signature_data_url && slot.status !== 'disapproved')) return;
        entries.push({
          name: String(slot.name || meta.defaultRole).trim(),
          role: String(slot.roleLabel || meta.defaultRole).trim(),
          action: slot.status === 'disapproved' ? 'Disapproved & Returned' : 'Signed',
          timestamp: String(slot.signed_at || '').trim(),
          remarks: '',
        });
      });
    }

    if (!entries.length) return '';

    const itemsHtml = entries
      .map((entry) => {
        const actLower = entry.action.toLowerCase();
        const isReturned = actLower.includes('disapproved') || actLower.includes('returned');
        const isCancelled = actLower.includes('cancel') || actLower.includes('withdraw');
        const isRevised = actLower.includes('revised') || actLower.includes('resubmit');
        const toneClass = isReturned
          ? 'is-returned'
          : isCancelled
            ? 'is-cancelled'
            : isRevised
              ? 'is-revised'
              : 'is-approved';

        return `
          <li class="audit-timeline-item ${toneClass}">
            <span class="audit-timeline-dot" aria-hidden="true"></span>
            <div class="audit-timeline-content">
              <div class="audit-timeline-top">
                <div class="audit-timeline-actor">
                  <strong>${escapeHtml(entry.name)}</strong>
                  ${entry.role ? `<span class="audit-timeline-role">${escapeHtml(entry.role)}</span>` : ''}
                </div>
                <span class="audit-timeline-action">${escapeHtml(entry.action)}</span>
              </div>
              ${entry.timestamp ? `<div class="audit-timeline-time">${escapeHtml(entry.timestamp)}</div>` : ''}
              ${entry.remarks ? `<div class="audit-timeline-remarks">${escapeHtml(entry.remarks)}</div>` : ''}
            </div>
          </li>
        `;
      })
      .join('');

    return `
      <section class="audit-timeline-card no-print" aria-label="Purchase Order Audit Trail">
        <div class="audit-timeline-head">
          <div class="audit-timeline-title-wrap">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <strong>PO &amp; Approval Audit Timeline</strong>
          </div>
          <span class="audit-timeline-count">${entries.length} ${entries.length === 1 ? 'event' : 'events'}</span>
        </div>
        <ol class="audit-timeline-list">
          ${itemsHtml}
        </ol>
      </section>
    `;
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
                      <img class="po-logo-img" src="../../assets/requisition-logo.webp" alt="Requisition System Logo" />
                      <div class="po-brand-text">
                        <span class="po-coop-abbr">REQUISITION SYSTEM</span>
                        <span class="po-coop-full">PROCUREMENT &amp; PURCHASING MANAGEMENT</span>
                        <span class="po-coop-tagline">Official Purchase Order &amp; Canvassing Document</span>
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
                    Immediately upon your receipt of this ORDER, please furnish the following materials/items/services at prices quoted/offered. Be informed further to DELIVER the same to ${escapeHtml(canvassPoObj.deliveryPlace || 'Main Office')}.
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
      ${buildPoAuditTimelineHtml(canvassPoObj)}
    `;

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
