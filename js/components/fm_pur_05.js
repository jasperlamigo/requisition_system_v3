(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  const SIGNATORY_LAYOUT = [
    {
      slotKey: 'requested_by',
      stageName: 'Requestor',
      boxTitle: 'Requested by:',
      defaultRoleLabel: 'Name & Signature',
    },
    {
      slotKey: 'recommending_approval',
      stageName: 'Department Head',
      boxTitle: 'Recommending Approval:',
      defaultRoleLabel: 'Section Head/ Div. Head/Department Head',
    },
    {
      slotKey: 'inventory_checked',
      stageName: 'Warehouse Section Head',
      boxTitle: 'Inventory Checked:',
      defaultRoleLabel: 'Warehouse Head',
    },
    {
      slotKey: 'budget_approved',
      stageName: 'Budget Officer',
      boxTitle: 'Budget Approved:',
      defaultRoleLabel: 'Acctg. Div. Supervisor/Budget Officer',
    },
    {
      slotKey: 'checked_by',
      stageName: 'Auditor',
      boxTitle: 'Checked by:',
      defaultRoleLabel: 'Internal Auditor',
    },
    {
      slotKey: 'approved_by',
      stageName: 'General Manager',
      boxTitle: 'Approved By:',
      defaultRoleLabel: 'General Manager',
    },
  ];

  function buildAuditTimelineHtml(requisitionObj) {
    const rawHistory = Array.isArray(requisitionObj?.approval_history)
      ? requisitionObj.approval_history
      : [];
    const entries = rawHistory.map((h) => ({
      name: String(h?.approverName || h?.name || h?.role || 'Staff').trim(),
      role: String(h?.role || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head').trim(),
      action: String(h?.action || 'Updated').trim(),
      timestamp: String(h?.timestamp || '').trim(),
      remarks: String(h?.remarks || '').trim(),
    }));

    if (!entries.length && requisitionObj?.signatories) {
      SIGNATORY_LAYOUT.forEach((meta) => {
        const slot = requisitionObj.signatories[meta.slotKey];
        if (!slot || (!slot.signature_data_url && slot.status !== 'disapproved')) return;
        entries.push({
          name: String(slot.name || meta.stageName).trim(),
          role: String(meta.stageName).replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head'),
          action:
            slot.status === 'disapproved'
              ? 'Disapproved & Returned'
              : meta.slotKey === 'requested_by'
                ? 'Submitted'
                : 'Approved',
          timestamp: String(slot.signed_at || requisitionObj.date || '').trim(),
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
      <section class="audit-timeline-card no-print" aria-label="Approval Audit Trail">
        <div class="audit-timeline-head">
          <div class="audit-timeline-title-wrap">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <strong>Approval &amp; Audit Timeline</strong>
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
   * Renders the official REQUISITION SYSTEM — REQUISITION FORM
   * with live floating signatures positioned neatly right above each printed uppercase name.
   */
  function computeFmTotal(requisitionObj) {
    if (global.LeyecoRequisitionStore?.computeRequisitionTotal) {
      return Number(global.LeyecoRequisitionStore.computeRequisitionTotal(requisitionObj) || 0);
    }
    const items = Array.isArray(requisitionObj?.items) ? requisitionObj.items : [];
    return items.reduce((sum, it) => {
      const qty = Number(it?.balance_for_purchase !== '' && it?.balance_for_purchase != null ? it.balance_for_purchase : it?.qty || 0);
      const cost = Number(it?.est_unit_cost ?? it?.cost ?? 0);
      return sum + Math.max(0, qty) * Math.max(0, cost);
    }, 0);
  }

  function formatFmPeso(amount) {
    if (global.LeyecoRequisitionStore?.formatPesoCurrency) {
      return global.LeyecoRequisitionStore.formatPesoCurrency(amount);
    }
    return `₱${Number(amount || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function renderFmPur05Form(containerEl, requisitionObj) {
    if (!containerEl) return;
    if (!requisitionObj) {
      const emptyHtml = global.LeyecoRequisitionStore?.buildFriendlyEmptyCardHtml
        ? global.LeyecoRequisitionStore.buildFriendlyEmptyCardHtml({
            title: 'No requisition selected',
            subtitle: 'Select a requisition from the list to inspect or print the Requisition Form.',
            icon: 'document',
          })
        : `<div class="empty-cell">No requisition selected.</div>`;
      containerEl.innerHTML = emptyHtml;
      return;
    }

    const items = Array.isArray(requisitionObj.items) ? requisitionObj.items : [];
    const minRows = Math.max(6, items.length);
    const fmDensityClass =
      items.length >= 16 ? ' fm-dense-print' : items.length >= 12 ? ' fm-compact-print' : '';
    const paddedRows = [];

    for (let i = 0; i < minRows; i++) {
      const item = items[i];
      if (item) {
        paddedRows.push(`
          <tr>
            <td class="fm-col-center">${escapeHtml(item.qty)}</td>
            <td class="fm-col-center">${escapeHtml(item.unit)}</td>
            <td>${escapeHtml(item.description || item.desc || '')}</td>
            <td class="fm-col-center">${escapeHtml(item.warehouse_inventory ?? '')}</td>
            <td class="fm-col-center">${escapeHtml(item.balance_for_purchase ?? '')}</td>
            <td>${escapeHtml(item.remarks ?? '')}</td>
          </tr>
        `);
      } else {
        paddedRows.push(`
          <tr>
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

    const signatories = requisitionObj.signatories || {};
    const signatoryBoxesHtml = SIGNATORY_LAYOUT.map((meta) => {
      const slot = signatories[meta.slotKey] || {};
      const sigUrl = slot.signature_data_url || '';
      const slotStatus = slot.status || (sigUrl ? 'signed' : 'pending');
      const hasActorActed =
        slotStatus === 'signed' || slotStatus === 'disapproved' || Boolean(sigUrl);
      const printedName = hasActorActed ? (slot.name || '').trim() : '';
      const roleLabel = slot.role_label || meta.defaultRoleLabel;
      const isCurrentStage =
        requisitionObj.status === 'Pending Approval' &&
        requisitionObj.current_stage === meta.stageName;

      const cellClasses = ['fm-sig-cell'];
      if (isCurrentStage) cellClasses.push('is-active-stage');
      if (slotStatus === 'disapproved') cellClasses.push('is-disapproved');

      const stateLabel =
        slotStatus === 'signed'
          ? 'Signed'
          : slotStatus === 'disapproved'
            ? 'Returned'
            : isCurrentStage
              ? 'Next'
              : 'Pending';

      return `
        <div class="${cellClasses.join(' ')}">
          <div class="fm-sig-cell-head">
            <span class="fm-sig-title">${escapeHtml(meta.boxTitle)}</span>
            <span class="fm-sig-state ${escapeHtml(slotStatus)}">${escapeHtml(stateLabel)}</span>
          </div>

          <div class="fm-sig-stage">
            <div class="fm-sig-ink-slot">
              ${
                sigUrl
                  ? `<img class="fm-sig-overlay" src="${sigUrl}" alt="Signature of ${escapeHtml(printedName || meta.stageName)}" />`
                  : ''
              }
            </div>
            <div class="fm-sig-name">${escapeHtml(printedName || '______________________')}</div>
            <div class="fm-sig-role">${escapeHtml(roleLabel)}</div>
          </div>
        </div>
      `;
    }).join('');

    const timelineHtml = buildAuditTimelineHtml(requisitionObj);
    const fmTotal = computeFmTotal(requisitionObj);
    const fmTotalFmt = formatFmPeso(fmTotal);
    const fmAmountWords = global.LeyecoRequisitionStore?.amountToPhilippinePesoWords
      ? global.LeyecoRequisitionStore.amountToPhilippinePesoWords(fmTotal)
      : '';
    const printGuardHtml = global.LeyecoRequisitionStore?.buildPrintGuardBarHtml
      ? global.LeyecoRequisitionStore.buildPrintGuardBarHtml({
          orientation: 'portrait',
          label: 'Requisition Form Print Guard',
        })
      : '';

    containerEl.innerHTML = `
      ${printGuardHtml}
      <div class="fm-pur-05-scroll">
        <article class="fm-pur-05-sheet${fmDensityClass}" aria-label="Official Requisition Form">
          <table class="fm-items-table">
            <colgroup>
              <col style="width: 7%;" />
              <col style="width: 10%;" />
              <col style="width: 39%;" />
              <col style="width: 15%;" />
              <col style="width: 15%;" />
              <col style="width: 14%;" />
            </colgroup>
            <thead>
              <tr class="fm-repeat-header-row">
                <th colspan="6" class="fm-repeat-header-cell">
                  <div class="fm-header">
                    <div class="fm-logo-badge" aria-hidden="true">
                      <img src="../../assets/requisition-logo.webp" alt="Requisition System Logo" />
                    </div>

                    <div class="fm-title-block">
                      <h2 class="fm-coop-name">REQUISITION SYSTEM</h2>
                      <div class="fm-doc-title">REQUISITION FORM</div>
                    </div>

                    <div class="fm-meta-right">
                      <div class="fm-meta-line">
                        <span>Date:</span>
                        <strong>${escapeHtml(requisitionObj.date || '-')}</strong>
                      </div>
                      <div class="fm-meta-line">
                        <span>RF Control No.:</span>
                        <strong>${escapeHtml(requisitionObj.rf_control_no || requisitionObj.controlNo || '-')}</strong>
                      </div>
                    </div>
                  </div>

                  <div class="fm-dept-bar">
                    <div class="fm-dept-field">
                      <span>Department:</span>
                      <strong>${escapeHtml(requisitionObj.department || '-')}</strong>
                    </div>
                  </div>
                </th>
              </tr>
              <tr class="fm-col-head-row">
                <th style="width: 7%;">QTY</th>
                <th style="width: 10%;">Unit</th>
                <th style="width: 39%;">Description/Specifications</th>
                <th style="width: 15%;">Warehouse Inventory</th>
                <th style="width: 15%;">Balance for Purchase</th>
                <th style="width: 14%;">Remarks</th>
              </tr>
            </thead>
            <tbody>
              ${paddedRows.join('')}
            </tbody>
          </table>

          <div class="fm-amount-summary-bar">
            <span class="fm-amount-total-pair">
              <span>EST. GRAND TOTAL:</span>
              <strong>${escapeHtml(fmTotalFmt)}</strong>
            </span>
            ${
              fmAmountWords
                ? `<span class="fm-amount-words-pair"><span class="amount-words-lbl">AMOUNT IN WORDS:</span><span class="amount-words-val">${escapeHtml(fmAmountWords)}</span></span>`
                : ''
            }
          </div>

          <div class="fm-purpose-box">
            <span class="fm-purpose-label">Purpose:</span>
            <span>${escapeHtml(requisitionObj.purpose || '')}</span>
          </div>

          <div class="fm-sig-grid">
            ${signatoryBoxesHtml}
          </div>
        </article>
      </div>
      ${timelineHtml}
    `;

    global.LeyecoRequisitionStore?.bindPrintGuardBar?.(containerEl, {
      onExportDocx: (exporter) => exporter.exportFmPur05Word(requisitionObj),
      onExportXlsx: (exporter) => exporter.exportFmPur05Excel(requisitionObj),
    });
  }

  global.renderFmPur05Form = renderFmPur05Form;
  global.FmPur05Component = { render: renderFmPur05Form, buildAuditTimelineHtml };
})(window);
