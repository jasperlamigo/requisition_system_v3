/* Requisition System — Client-Side Word (.docx) & Excel (.xlsx) Exporter
 * Uses local browser bundles of `exceljs` and `docx` served from /js/vendor/.
 * Supports:
 *   1. Requisition Form (FM-PUR-05)
 *   2. BAC Abstract of Quotations / Bids (3–6 dynamic suppliers, landscape)
 *   3. BAC Canvassing / Purchase Order (PO-YYYY-XXXX)
 */
(function (global) {
  'use strict';

  const PESO_FMT = '"₱"#,##0.00';
  const SCRIPT_CACHE = new Map();

  function loadScriptOnce(src) {
    if (SCRIPT_CACHE.has(src)) return SCRIPT_CACHE.get(src);
    const promise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === '1') return resolve();
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.addEventListener('load', () => {
        s.dataset.loaded = '1';
        resolve();
      }, { once: true });
      s.addEventListener('error', () => {
        SCRIPT_CACHE.delete(src);
        reject(new Error(`Failed to load ${src}`));
      }, { once: true });
      document.head.appendChild(s);
    });
    SCRIPT_CACHE.set(src, promise);
    return promise;
  }

  async function ensureExcelJS() {
    if (global.ExcelJS) return global.ExcelJS;
    await loadScriptOnce('/js/vendor/exceljs.min.js');
    if (!global.ExcelJS) throw new Error('ExcelJS library failed to initialize.');
    return global.ExcelJS;
  }

  async function ensureDocx() {
    if (global.docx) return global.docx;
    await loadScriptOnce('/js/vendor/docx.min.js');
    if (!global.docx) throw new Error('docx library failed to initialize.');
    return global.docx;
  }

  function sanitizeFilename(val, fallback = 'document') {
    const clean = String(val || '')
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return clean || fallback;
  }

  function colLetter(colNum1Based) {
    let n = colNum1Based;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function formatPesoText(amount) {
    const n = Number(amount || 0);
    if (!Number.isFinite(n)) return '₱0.00';
    return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function getAmountInWords(amount) {
    if (global.LeyecoRequisitionStore?.amountToPhilippinePesoWords) {
      return global.LeyecoRequisitionStore.amountToPhilippinePesoWords(amount);
    }
    return formatPesoText(amount);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 800);
  }

  function notifyExportStatus(title, message, isError = false) {
    if (global.LeyecoUserPopover?.showHeadsUpNotification) {
      global.LeyecoUserPopover.showHeadsUpNotification({
        title,
        message,
        type: isError ? 'error' : 'success',
        notifyDevice: false,
      });
      return;
    }
    if (global.LeyecoAuthHeadsUp?.show) {
      global.LeyecoAuthHeadsUp.show(message, isError, title);
    }
  }

  function base64ToUint8Array(base64) {
    const binary = global.atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
  }

  /**
   * Decodes any digital signature data URL (PNG/JPEG/WEBP) into clean PNG bytes + natural aspect ratio
   * so both ExcelJS and docx embed signatures reliably without distortion.
   */
  async function signatureDataUrlToPng(dataUrl, maxW = 240, maxH = 80) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return null;
    }
    try {
      const img = await loadImageElement(dataUrl);
      const natW = Math.max(1, img.naturalWidth || 320);
      const natH = Math.max(1, img.naturalHeight || 110);

      // Re-encode via canvas as PNG to guarantee compatibility with both Word and Excel
      const canvas = document.createElement('canvas');
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, natW, natH);
      ctx.drawImage(img, 0, 0, natW, natH);
      const pngDataUrl = canvas.toDataURL('image/png');
      const base64 = pngDataUrl.split(',')[1] || '';
      if (!base64) return null;

      const scale = Math.min(maxW / natW, maxH / natH, 1);
      const width = Math.max(40, Math.round(natW * scale));
      const height = Math.max(18, Math.round(natH * scale));
      return {
        bytes: base64ToUint8Array(base64),
        base64: pngDataUrl,
        width,
        height,
        extension: 'png',
      };
    } catch {
      // Fallback: if direct PNG data URL, decode directly
      const match = dataUrl.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
      if (!match) return null;
      const ext = match[1].toLowerCase() === 'png' ? 'png' : 'jpeg';
      return {
        bytes: base64ToUint8Array(match[2]),
        base64: dataUrl,
        width: Math.min(maxW, 130),
        height: Math.min(maxH, 44),
        extension: ext,
      };
    }
  }

  /* --------------------------------------------------------------------------
   * Shared Excel Styling Helpers
   * ----------------------------------------------------------------------- */
  const THIN_BORDER = {
    top: { style: 'thin', color: { argb: 'FF1E293B' } },
    left: { style: 'thin', color: { argb: 'FF1E293B' } },
    bottom: { style: 'thin', color: { argb: 'FF1E293B' } },
    right: { style: 'thin', color: { argb: 'FF1E293B' } },
  };

  function styleRangeBorder(ws, r1, c1, r2, c2, border = THIN_BORDER) {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        ws.getCell(r, c).border = border;
      }
    }
  }

  function addExcelSignatureBox(wb, ws, opts) {
    const {
      startRow,
      startCol,
      endCol,
      caption,
      name,
      role,
      signedAt,
      sigInfo,
    } = opts;

    // Caption row
    ws.mergeCells(startRow, startCol, startRow, endCol);
    const capCell = ws.getCell(startRow, startCol);
    capCell.value = caption || '';
    capCell.font = { bold: true, size: 9, color: { argb: 'FF334155' } };
    capCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    capCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(startRow).height = Math.max(ws.getRow(startRow).height || 0, 17);

    // Signature image area row
    const imgRow = startRow + 1;
    ws.mergeCells(imgRow, startCol, imgRow, endCol);
    ws.getRow(imgRow).height = Math.max(ws.getRow(imgRow).height || 0, 46);
    const imgCell = ws.getCell(imgRow, startCol);
    imgCell.value = sigInfo ? '' : '';
    imgCell.alignment = { vertical: 'middle', horizontal: 'center' };

    if (sigInfo && sigInfo.bytes) {
      const imgId = wb.addImage({
        buffer: sigInfo.bytes,
        extension: sigInfo.extension || 'png',
      });
      const colSpan = Math.max(1, endCol - startCol + 1);
      const centerCol = startCol - 1 + Math.max(0.08, colSpan * 0.14);
      ws.addImage(imgId, {
        tl: { col: centerCol, row: imgRow - 1 + 0.08 },
        ext: { width: Math.min(132, sigInfo.width), height: Math.min(44, sigInfo.height) },
      });
    }

    // Printed name row
    const nameRow = startRow + 2;
    ws.mergeCells(nameRow, startCol, nameRow, endCol);
    const nameCell = ws.getCell(nameRow, startCol);
    nameCell.value = (name || '______________________').toUpperCase();
    nameCell.font = { bold: true, size: 9.5, underline: true, color: { argb: 'FF0F172A' } };
    nameCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getRow(nameRow).height = Math.max(ws.getRow(nameRow).height || 0, 19);

    // Role + timestamp row
    const roleRow = startRow + 3;
    ws.mergeCells(roleRow, startCol, roleRow, endCol);
    const roleCell = ws.getCell(roleRow, startCol);
    roleCell.value = signedAt ? `${role || ''}\nSigned: ${signedAt}` : (role || '');
    roleCell.font = { size: 8.5, italic: Boolean(signedAt), color: { argb: 'FF475569' } };
    roleCell.alignment = { vertical: 'top', horizontal: 'center', wrapText: true };
    ws.getRow(roleRow).height = Math.max(ws.getRow(roleRow).height || 0, signedAt ? 28 : 20);

    styleRangeBorder(ws, startRow, startCol, roleRow, endCol);
  }

  /* --------------------------------------------------------------------------
   * Shared Word (docx) Styling Helpers
   * ----------------------------------------------------------------------- */
  function docxBorders(docx) {
    const line = { style: docx.BorderStyle.SINGLE, size: 6, color: '1E293B' };
    return { top: line, bottom: line, left: line, right: line };
  }

  function docxCell(docx, childrenOrText, opts = {}) {
    const {
      bold = false,
      italic = false,
      size = 18,
      color = '0F172A',
      align = docx.AlignmentType.LEFT,
      fill = undefined,
      columnSpan = undefined,
      rowSpan = undefined,
      widthPct = undefined,
      verticalAlign = docx.VerticalAlign.CENTER,
      underline = false,
      margins = { top: 70, bottom: 70, left: 100, right: 100 },
    } = opts;

    const children = Array.isArray(childrenOrText)
      ? childrenOrText
      : [
          new docx.Paragraph({
            alignment: align,
            spacing: { before: 0, after: 0 },
            children: [
              new docx.TextRun({
                text: String(childrenOrText ?? ''),
                bold,
                italics: italic,
                size,
                color,
                underline: underline ? {} : undefined,
              }),
            ],
          }),
        ];

    const cfg = {
      children,
      borders: docxBorders(docx),
      verticalAlign,
      margins,
    };
    if (fill) cfg.shading = { fill };
    if (columnSpan && columnSpan > 1) cfg.columnSpan = columnSpan;
    if (rowSpan && rowSpan > 1) cfg.rowSpan = rowSpan;
    if (widthPct) cfg.width = { size: widthPct, type: docx.WidthType.PERCENTAGE };
    return new docx.TableCell(cfg);
  }

  function buildDocxSignatureCell(docx, opts) {
    const { caption, name, role, signedAt, sigInfo, widthPct, columnSpan } = opts;
    const paras = [
      new docx.Paragraph({
        alignment: docx.AlignmentType.LEFT,
        spacing: { before: 0, after: 60 },
        children: [
          new docx.TextRun({ text: caption || '', bold: true, size: 16, color: '334155' }),
        ],
      }),
    ];

    if (sigInfo && sigInfo.bytes) {
      paras.push(
        new docx.Paragraph({
          alignment: docx.AlignmentType.CENTER,
          spacing: { before: 20, after: 20 },
          children: [
            new docx.ImageRun({
              data: sigInfo.bytes,
              type: 'png',
              transformation: {
                width: Math.min(130, sigInfo.width),
                height: Math.min(44, sigInfo.height),
              },
            }),
          ],
        })
      );
    } else {
      paras.push(
        new docx.Paragraph({
          alignment: docx.AlignmentType.CENTER,
          spacing: { before: 240, after: 40 },
          children: [
            new docx.TextRun({ text: '______________________', size: 16, color: '94A3B8' }),
          ],
        })
      );
    }

    paras.push(
      new docx.Paragraph({
        alignment: docx.AlignmentType.CENTER,
        spacing: { before: 0, after: 20 },
        children: [
          new docx.TextRun({
            text: String(name || '______________________').toUpperCase(),
            bold: true,
            size: 17,
            underline: name ? {} : undefined,
            color: '0F172A',
          }),
        ],
      })
    );

    paras.push(
      new docx.Paragraph({
        alignment: docx.AlignmentType.CENTER,
        spacing: { before: 0, after: 0 },
        children: [
          new docx.TextRun({ text: String(role || ''), size: 15, color: '475569' }),
        ],
      })
    );

    if (signedAt) {
      paras.push(
        new docx.Paragraph({
          alignment: docx.AlignmentType.CENTER,
          spacing: { before: 20, after: 0 },
          children: [
            new docx.TextRun({ text: `Signed: ${signedAt}`, italics: true, size: 14, color: '64748B' }),
          ],
        })
      );
    }

    return docxCell(docx, paras, {
      widthPct,
      columnSpan,
      verticalAlign: docx.VerticalAlign.TOP,
      margins: { top: 80, bottom: 80, left: 100, right: 100 },
    });
  }

  /* --------------------------------------------------------------------------
   * 1. FM-PUR-05 — Requisition Form (Excel & Word)
   * ----------------------------------------------------------------------- */
  const FM_SIG_SLOTS = [
    { key: 'requested_by', caption: 'Requested by:', defaultRole: 'Name & Signature' },
    { key: 'recommending_approval', caption: 'Recommending Approval:', defaultRole: 'Section Head / Div. Head / Dept. Head' },
    { key: 'inventory_checked', caption: 'Inventory Checked:', defaultRole: 'Warehouse Head' },
    { key: 'budget_approved', caption: 'Budget Approved:', defaultRole: 'Acctg. Div. Supervisor / Budget Officer' },
    { key: 'checked_by', caption: 'Checked by:', defaultRole: 'Internal Auditor' },
    { key: 'approved_by', caption: 'Approved By:', defaultRole: 'General Manager' },
  ];

  async function exportFmPur05Excel(reqObj) {
    if (!reqObj) return;
    const ExcelJS = await ensureExcelJS();
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    const items = Array.isArray(reqObj.items) ? reqObj.items : [];
    const sigs = reqObj.signatories || {};

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Requisition System';
    wb.created = new Date();
    const ws = wb.addWorksheet('Requisition Form', {
      pageSetup: { paperSize: 1, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    ws.columns = [
      { width: 6 },  // A: No.
      { width: 9 },  // B: QTY
      { width: 10 }, // C: Unit
      { width: 34 }, // D: Description
      { width: 13 }, // E: Warehouse Inv.
      { width: 13 }, // F: Balance for Purchase
      { width: 15 }, // G: Unit Cost
      { width: 16 }, // H: Est. Total
      { width: 18 }, // I: Remarks
    ];

    // Official merged header
    ws.mergeCells('A1:I1');
    const h1 = ws.getCell('A1');
    h1.value = 'REQUISITION SYSTEM';
    h1.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    h1.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 24;

    ws.mergeCells('A2:I2');
    const h2 = ws.getCell('A2');
    h2.value = 'REQUISITION FORM';
    h2.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
    h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE68A' } };
    h2.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 20;

    // Metadata rows
    ws.mergeCells('A3:E3');
    ws.getCell('A3').value = `Department: ${reqObj.department || '-'}`;
    ws.getCell('A3').font = { bold: true, size: 10 };
    ws.mergeCells('F3:I3');
    ws.getCell('F3').value = `RF Control No.: ${rfNo}`;
    ws.getCell('F3').font = { bold: true, size: 10 };

    ws.mergeCells('A4:E4');
    ws.getCell('A4').value = `Requestor: ${reqObj.requestor || sigs.requested_by?.name || '-'}`;
    ws.mergeCells('F4:I4');
    ws.getCell('F4').value = `Date: ${reqObj.date || '-'}`;

    ws.mergeCells('A5:E5');
    ws.getCell('A5').value = `Status: ${reqObj.status || '-'}`;
    ws.mergeCells('F5:I5');
    ws.getCell('F5').value = `Current Stage: ${reqObj.current_stage || '-'}`;
    styleRangeBorder(ws, 3, 1, 5, 9);

    // Table header
    const headerRowIdx = 7;
    const headers = ['No.', 'QTY', 'Unit', 'Description / Specifications', 'Warehouse Inv.', 'Bal. for Purchase', 'Unit Cost', 'Est. Total', 'Remarks'];
    const hr = ws.getRow(headerRowIdx);
    headers.forEach((label, idx) => {
      const cell = hr.getCell(idx + 1);
      cell.value = label;
      cell.font = { bold: true, size: 9.5, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = THIN_BORDER;
    });
    hr.height = 28;

    const firstDataRow = headerRowIdx + 1;
    const rowCount = Math.max(6, items.length);
    let computedTotal = 0;

    for (let i = 0; i < rowCount; i++) {
      const rIdx = firstDataRow + i;
      const it = items[i];
      const row = ws.getRow(rIdx);
      if (it) {
        const qty = Number(it.qty || 0);
        const wh = it.warehouse_inventory !== '' && it.warehouse_inventory !== undefined && it.warehouse_inventory !== null ? Number(it.warehouse_inventory) : '';
        const balRaw = it.balance_for_purchase;
        const bal = balRaw !== '' && balRaw !== undefined && balRaw !== null ? Number(balRaw) : '';
        const cost = Number(it.est_unit_cost ?? it.cost ?? 0);
        const effectiveQty = bal !== '' && Number.isFinite(bal) && bal >= 0 ? bal : qty;
        const rowAmt = Math.round(effectiveQty * cost * 100) / 100;
        computedTotal += rowAmt;

        row.getCell(1).value = i + 1;
        row.getCell(2).value = qty;
        row.getCell(3).value = it.unit || '';
        row.getCell(4).value = it.description || it.desc || '';
        row.getCell(5).value = wh === '' ? '' : wh;
        row.getCell(6).value = bal === '' ? '' : bal;
        row.getCell(7).value = cost;
        row.getCell(7).numFmt = PESO_FMT;
        // Live Excel formula: use Balance for Purchase when filled, otherwise QTY
        row.getCell(8).value = {
          formula: `IF(ISNUMBER(F${rIdx}),F${rIdx},B${rIdx})*G${rIdx}`,
          result: rowAmt,
        };
        row.getCell(8).numFmt = PESO_FMT;
        row.getCell(9).value = it.remarks || '';
      } else {
        row.getCell(8).value = { formula: `IF(ISNUMBER(F${rIdx}),F${rIdx},B${rIdx})*G${rIdx}`, result: 0 };
        row.getCell(8).numFmt = PESO_FMT;
      }

      [1, 2, 3, 5, 6].forEach((c) => {
        row.getCell(c).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(9).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.height = 20;
      styleRangeBorder(ws, rIdx, 1, rIdx, 9);
    }

    const lastDataRow = firstDataRow + rowCount - 1;
    const totalRowIdx = lastDataRow + 1;
    ws.mergeCells(totalRowIdx, 1, totalRowIdx, 7);
    const gtLbl = ws.getCell(totalRowIdx, 1);
    gtLbl.value = 'ESTIMATED GRAND TOTAL';
    gtLbl.font = { bold: true, size: 10 };
    gtLbl.alignment = { horizontal: 'right', vertical: 'middle' };
    gtLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };

    const gtVal = ws.getCell(totalRowIdx, 8);
    gtVal.value = { formula: `SUM(H${firstDataRow}:H${lastDataRow})`, result: Math.round(computedTotal * 100) / 100 };
    gtVal.font = { bold: true, size: 10 };
    gtVal.numFmt = PESO_FMT;
    gtVal.alignment = { horizontal: 'right', vertical: 'middle' };
    gtVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    ws.getCell(totalRowIdx, 9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    styleRangeBorder(ws, totalRowIdx, 1, totalRowIdx, 9);
    ws.getRow(totalRowIdx).height = 22;

    // Amount in words
    const wordsRow = totalRowIdx + 1;
    ws.mergeCells(wordsRow, 1, wordsRow, 9);
    ws.getCell(wordsRow, 1).value = `AMOUNT IN WORDS: ${getAmountInWords(computedTotal)}`;
    ws.getCell(wordsRow, 1).font = { bold: true, italic: true, size: 9 };
    ws.getCell(wordsRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, wordsRow, 1, wordsRow, 9);
    ws.getRow(wordsRow).height = 22;

    // Purpose
    const purposeRow = wordsRow + 1;
    ws.mergeCells(purposeRow, 1, purposeRow, 9);
    ws.getCell(purposeRow, 1).value = `Purpose: ${reqObj.purpose || ''}`;
    ws.getCell(purposeRow, 1).font = { size: 9.5 };
    ws.getCell(purposeRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, purposeRow, 1, purposeRow, 9);
    ws.getRow(purposeRow).height = 30;

    // 6 Signatory slots in a 3-row x 2-column grid with embedded signature PNGs
    const sigInfos = await Promise.all(
      FM_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    const getExportedSigName = (slot) => {
      const st = String(slot?.status || '').toLowerCase();
      return st === 'signed' || st === 'disapproved' || Boolean(slot?.signature_data_url)
        ? String(slot?.name || '')
        : '';
    };

    let sigStartRow = purposeRow + 2;
    for (let i = 0; i < FM_SIG_SLOTS.length; i += 2) {
      const leftMeta = FM_SIG_SLOTS[i];
      const leftSlot = sigs[leftMeta.key] || {};
      addExcelSignatureBox(wb, ws, {
        startRow: sigStartRow,
        startCol: 1,
        endCol: 4,
        caption: leftMeta.caption,
        name: getExportedSigName(leftSlot),
        role: leftSlot.role_label || leftMeta.defaultRole,
        signedAt: leftSlot.signed_at || '',
        sigInfo: sigInfos[i],
      });

      const rightMeta = FM_SIG_SLOTS[i + 1];
      if (rightMeta) {
        const rightSlot = sigs[rightMeta.key] || {};
        addExcelSignatureBox(wb, ws, {
          startRow: sigStartRow,
          startCol: 5,
          endCol: 9,
          caption: rightMeta.caption,
          name: getExportedSigName(rightSlot),
          role: rightSlot.role_label || rightMeta.defaultRole,
          signedAt: rightSlot.signed_at || '',
          sigInfo: sigInfos[i + 1],
        });
      }
      sigStartRow += 4;
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const filename = `Requisition-Form_${sanitizeFilename(rfNo, 'RF')}.xlsx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Excel Exported', `${filename} downloaded with live SUM formulas and embedded signatures.`);
  }

  async function exportFmPur05Word(reqObj) {
    if (!reqObj) return;
    const docx = await ensureDocx();
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    const items = Array.isArray(reqObj.items) ? reqObj.items : [];
    const sigs = reqObj.signatories || {};

    let grandTotal = 0;
    const itemRows = [];
    const minRows = Math.max(6, items.length);

    for (let i = 0; i < minRows; i++) {
      const it = items[i];
      if (it) {
        const qty = Number(it.qty || 0);
        const balRaw = it.balance_for_purchase;
        const bal = balRaw !== '' && balRaw !== undefined && balRaw !== null ? Number(balRaw) : null;
        const cost = Number(it.est_unit_cost ?? it.cost ?? 0);
        const effQty = bal !== null && Number.isFinite(bal) && bal >= 0 ? bal : qty;
        const rowTotal = Math.round(effQty * cost * 100) / 100;
        grandTotal += rowTotal;

        itemRows.push(
          new docx.TableRow({
            children: [
              docxCell(docx, qty, { align: docx.AlignmentType.CENTER, size: 17, widthPct: 8 }),
              docxCell(docx, it.unit || '', { align: docx.AlignmentType.CENTER, size: 17, widthPct: 10 }),
              docxCell(docx, it.description || it.desc || '', { size: 17, widthPct: 34 }),
              docxCell(docx, it.warehouse_inventory ?? '', { align: docx.AlignmentType.CENTER, size: 17, widthPct: 12 }),
              docxCell(docx, bal !== null ? bal : '', { align: docx.AlignmentType.CENTER, size: 17, widthPct: 12 }),
              docxCell(docx, cost > 0 ? formatPesoText(cost) : '', { align: docx.AlignmentType.RIGHT, size: 16, widthPct: 12 }),
              docxCell(docx, it.remarks || '', { size: 16, widthPct: 12 }),
            ],
          })
        );
      } else {
        itemRows.push(
          new docx.TableRow({
            children: [8, 10, 34, 12, 12, 12, 12].map((w) => docxCell(docx, ' ', { widthPct: w, size: 16 })),
          })
        );
      }
    }

    const sigInfos = await Promise.all(
      FM_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    const getDocxSigName = (slot) => {
      const st = String(slot?.status || '').toLowerCase();
      return st === 'signed' || st === 'disapproved' || Boolean(slot?.signature_data_url)
        ? String(slot?.name || '')
        : '';
    };

    const sigRows = [];
    for (let i = 0; i < FM_SIG_SLOTS.length; i += 2) {
      const m1 = FM_SIG_SLOTS[i];
      const s1 = sigs[m1.key] || {};
      const m2 = FM_SIG_SLOTS[i + 1];
      const s2 = m2 ? sigs[m2.key] || {} : {};
      sigRows.push(
        new docx.TableRow({
          children: [
            buildDocxSignatureCell(docx, {
              caption: m1.caption,
              name: getDocxSigName(s1),
              role: s1.role_label || m1.defaultRole,
              signedAt: s1.signed_at || '',
              sigInfo: sigInfos[i],
              widthPct: 50,
            }),
            buildDocxSignatureCell(docx, {
              caption: m2 ? m2.caption : '',
              name: getDocxSigName(s2),
              role: s2.role_label || (m2 ? m2.defaultRole : ''),
              signedAt: s2.signed_at || '',
              sigInfo: sigInfos[i + 1] || null,
              widthPct: 50,
            }),
          ],
        })
      );
    }

    const doc = new docx.Document({
      sections: [
        {
          properties: {
            page: { margin: { top: 640, right: 640, bottom: 640, left: 640 } },
          },
          children: [
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 40 },
              children: [new docx.TextRun({ text: 'REQUISITION SYSTEM', bold: true, size: 26, color: '0F172A' })],
            }),
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 140 },
              children: [new docx.TextRun({ text: 'REQUISITION FORM', bold: true, size: 22, color: '1E3A8A' })],
            }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Department: ${reqObj.department || '-'}`, { bold: true, size: 18, widthPct: 55 }),
                    docxCell(docx, `RF Control No.: ${rfNo}`, { bold: true, size: 18, widthPct: 45 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Requestor: ${reqObj.requestor || sigs.requested_by?.name || '-'}`, { size: 18, widthPct: 55 }),
                    docxCell(docx, `Date: ${reqObj.date || '-'}`, { size: 18, widthPct: 45 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 120, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  tableHeader: true,
                  children: [
                    docxCell(docx, 'QTY', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 8 }),
                    docxCell(docx, 'UNIT', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 10 }),
                    docxCell(docx, 'DESCRIPTION / SPECIFICATIONS', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 34 }),
                    docxCell(docx, 'WH INV.', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 12 }),
                    docxCell(docx, 'BAL. FOR PURCH.', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 12 }),
                    docxCell(docx, 'UNIT COST', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 12 }),
                    docxCell(docx, 'REMARKS', { bold: true, size: 16, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 12 }),
                  ],
                }),
                ...itemRows,
                new docx.TableRow({
                  children: [
                    docxCell(docx, 'ESTIMATED GRAND TOTAL', { bold: true, size: 18, fill: 'FEF3C7', align: docx.AlignmentType.RIGHT, columnSpan: 5 }),
                    docxCell(docx, formatPesoText(grandTotal), { bold: true, size: 18, fill: 'FEF3C7', align: docx.AlignmentType.RIGHT, columnSpan: 2 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `AMOUNT IN WORDS: ${getAmountInWords(grandTotal)}`, { bold: true, italic: true, size: 16, columnSpan: 7 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Purpose: ${reqObj.purpose || ''}`, { size: 17, columnSpan: 7 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 140, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: sigRows,
            }),
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const filename = `Requisition-Form_${sanitizeFilename(rfNo, 'RF')}.docx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Word Exported', `${filename} downloaded with editable layout and embedded signatures.`);
  }

  /* --------------------------------------------------------------------------
   * 2. BAC Abstract of Quotations / Bids (3–6 dynamic suppliers, Landscape)
   * ----------------------------------------------------------------------- */
  const BAC_SIG_SLOTS = [
    { key: 'prepared_by', caption: 'Prepared by:', defaultRole: 'BAC Secretary' },
    { key: 'bac_member_1', caption: 'Certified Correct — BAC Member:', defaultRole: 'BAC Member' },
    { key: 'bac_member_2', caption: 'Certified Correct — BAC Member:', defaultRole: 'BAC Member' },
    { key: 'bac_member_3', caption: 'Certified Correct — BAC Member:', defaultRole: 'BAC Member' },
    { key: 'bac_vice_chair', caption: 'Certified Correct — Vice-Chair:', defaultRole: 'BAC Vice-Chairperson' },
    { key: 'bac_chair', caption: 'Certified Correct — Chairperson:', defaultRole: 'BAC Chairperson' },
  ];

  function computeAbstractAwardedTotal(abstractObj) {
    let awarded = 0;
    (abstractObj?.items || []).forEach((it) => {
      const winner = (it.quotes || []).find((q) => q && q.isWinner && Number(q.amount) > 0);
      if (winner) awarded += Number(winner.amount || 0);
    });
    if (awarded > 0) return Math.round(awarded * 100) / 100;
    const totals = (abstractObj?.grandTotals || []).map((t) => Number(t || 0)).filter((t) => t > 0);
    return totals.length ? Math.round(Math.min(...totals) * 100) / 100 : 0;
  }

  async function exportBacAbstractExcel(abstractObj) {
    if (!abstractObj) return;
    const ExcelJS = await ensureExcelJS();
    const suppliers = Array.isArray(abstractObj.suppliers) ? abstractObj.suppliers : [];
    const items = Array.isArray(abstractObj.items) ? abstractObj.items : [];
    const sigs = abstractObj.signatories || {};
    const totalCols = 4 + Math.max(1, suppliers.length) * 3;
    const lastColLetter = colLetter(totalCols);
    const rfNo = abstractObj.reqNo || abstractObj.abstractNo || 'Abstract';

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Requisition System';
    const ws = wb.addWorksheet('BAC Abstract', {
      pageSetup: { paperSize: 5, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    const widths = [7, 8, 9, 28];
    suppliers.forEach(() => widths.push(13, 12, 14));
    ws.columns = widths.map((width) => ({ width }));

    ws.mergeCells(`A1:${lastColLetter}1`);
    const t1 = ws.getCell('A1');
    t1.value = 'REQUISITION SYSTEM — BIDS AND AWARDS COMMITTEE';
    t1.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    t1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF064E3B' } };
    t1.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 24;

    ws.mergeCells(`A2:${lastColLetter}2`);
    const t2 = ws.getCell('A2');
    t2.value = 'ABSTRACT OF QUOTATIONS / BIDS';
    t2.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
    t2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
    t2.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 20;

    const midCol = Math.max(4, Math.floor(totalCols / 2));
    ws.mergeCells(3, 1, 3, midCol);
    ws.getCell(3, 1).value = `Canvass Proposal #: ${abstractObj.canvassProposalNo || '-'}   |   RF NO.: ${abstractObj.reqNo || '-'} dated ${abstractObj.rfDate || '-'}`;
    ws.mergeCells(3, midCol + 1, 3, totalCols);
    ws.getCell(3, midCol + 1).value = `ABSTRACT No.: ${abstractObj.abstractNo || '-'}   |   Date Opening: ${abstractObj.dateOpening || '-'}`;

    ws.mergeCells(4, 1, 4, midCol);
    ws.getCell(4, 1).value = `Fund Source: ${abstractObj.fundSource || '-'}   |   Department: ${abstractObj.department || '-'}`;
    ws.mergeCells(4, midCol + 1, 4, totalCols);
    ws.getCell(4, midCol + 1).value = `Venue: ${abstractObj.venue || 'MAIN OFFICE'}`;
    styleRangeBorder(ws, 3, 1, 4, totalCols);

    // 3-row supplier matrix header (rows 6, 7, 8)
    const hTop = 6;
    ws.mergeCells(hTop, 1, hTop + 2, 1); ws.getCell(hTop, 1).value = 'Item\nNo.';
    ws.mergeCells(hTop, 2, hTop + 2, 2); ws.getCell(hTop, 2).value = 'QTY.';
    ws.mergeCells(hTop, 3, hTop + 2, 3); ws.getCell(hTop, 3).value = 'UNIT';
    ws.mergeCells(hTop, 4, hTop + 2, 4); ws.getCell(hTop, 4).value = 'PARTICULARS';

    suppliers.forEach((sup, sIdx) => {
      const cStart = 5 + sIdx * 3;
      const cEnd = cStart + 2;
      ws.mergeCells(hTop, cStart, hTop, cEnd);
      const nameCell = ws.getCell(hTop, cStart);
      nameCell.value = (sup.name || `SUPPLIER ${sIdx + 1}`).toUpperCase();
      nameCell.font = { bold: true, size: 9.5, color: { argb: 'FFFFFFFF' } };
      nameCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      nameCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

      ws.mergeCells(hTop + 1, cStart, hTop + 1, cEnd);
      const addrCell = ws.getCell(hTop + 1, cStart);
      addrCell.value = sup.address || '';
      addrCell.font = { size: 8.5, italic: true };
      addrCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

      const subLabels = ['Unit Price', 'Brand', 'Amount'];
      subLabels.forEach((lbl, idx) => {
        const sub = ws.getCell(hTop + 2, cStart + idx);
        sub.value = lbl;
        sub.font = { bold: true, size: 8.5 };
        sub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
        sub.alignment = { horizontal: 'center', vertical: 'middle' };
      });
    });

    for (let c = 1; c <= 4; c++) {
      const fixed = ws.getCell(hTop, c);
      fixed.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      fixed.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      fixed.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }
    styleRangeBorder(ws, hTop, 1, hTop + 2, totalCols);
    ws.getRow(hTop).height = 22;
    ws.getRow(hTop + 1).height = 18;
    ws.getRow(hTop + 2).height = 18;

    const firstDataRow = hTop + 3;
    const rowCount = Math.max(6, items.length);
    const supTotals = suppliers.map(() => 0);

    for (let i = 0; i < rowCount; i++) {
      const rIdx = firstDataRow + i;
      const it = items[i];
      const row = ws.getRow(rIdx);
      if (it) {
        const qty = Number(it.qty || 0);
        row.getCell(1).value = i + 1;
        row.getCell(2).value = qty;
        row.getCell(3).value = it.unit || '';
        row.getCell(4).value = it.description || '';
        row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
        row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
        row.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };
        row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

        suppliers.forEach((_, sIdx) => {
          const q = (it.quotes && it.quotes[sIdx]) || {};
          const cPrice = 5 + sIdx * 3;
          const cBrand = cPrice + 1;
          const cAmt = cPrice + 2;
          const priceVal = q.unitPrice !== '' && q.unitPrice !== undefined && Number(q.unitPrice) > 0 ? Number(q.unitPrice) : null;
          const amtVal = priceVal ? Math.round(qty * priceVal * 100) / 100 : 0;
          supTotals[sIdx] += amtVal;

          const priceCell = row.getCell(cPrice);
          const brandCell = row.getCell(cBrand);
          const amtCell = row.getCell(cAmt);

          if (priceVal !== null) {
            priceCell.value = priceVal;
            priceCell.numFmt = PESO_FMT;
          }
          brandCell.value = q.brand || '';
          amtCell.value = {
            formula: `IF(ISNUMBER(${colLetter(cPrice)}${rIdx}),B${rIdx}*${colLetter(cPrice)}${rIdx},0)`,
            result: amtVal,
          };
          amtCell.numFmt = PESO_FMT;

          priceCell.alignment = { horizontal: 'right', vertical: 'middle' };
          brandCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          amtCell.alignment = { horizontal: 'right', vertical: 'middle' };

          if (q.isWinner) {
            [priceCell, brandCell, amtCell].forEach((cell) => {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
              cell.font = { bold: true, size: 9, color: { argb: 'FF14532D' } };
            });
          }
        });
      }
      row.height = 20;
      styleRangeBorder(ws, rIdx, 1, rIdx, totalCols);
    }

    const lastDataRow = firstDataRow + rowCount - 1;
    // Purpose row
    const pRow = lastDataRow + 1;
    ws.mergeCells(pRow, 1, pRow, totalCols);
    ws.getCell(pRow, 1).value = `PURPOSE: ${abstractObj.purpose || ''}`;
    ws.getCell(pRow, 1).font = { bold: true, size: 9 };
    ws.getCell(pRow, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    ws.getCell(pRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, pRow, 1, pRow, totalCols);
    ws.getRow(pRow).height = 22;

    // Grand Total row with live SUM formulas per supplier column
    const gtRow = pRow + 1;
    ws.mergeCells(gtRow, 1, gtRow, 4);
    const gtLbl = ws.getCell(gtRow, 1);
    gtLbl.value = 'GRAND TOTAL';
    gtLbl.font = { bold: true, size: 10 };
    gtLbl.alignment = { horizontal: 'right', vertical: 'middle' };
    gtLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };

    suppliers.forEach((_, sIdx) => {
      const cPrice = 5 + sIdx * 3;
      const cAmt = cPrice + 2;
      const amtCol = colLetter(cAmt);
      ws.mergeCells(gtRow, cPrice, gtRow, cAmt);
      const cell = ws.getCell(gtRow, cPrice);
      cell.value = {
        formula: `SUM(${amtCol}${firstDataRow}:${amtCol}${lastDataRow})`,
        result: Math.round(supTotals[sIdx] * 100) / 100,
      };
      cell.font = { bold: true, size: 10 };
      cell.numFmt = PESO_FMT;
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
    });
    styleRangeBorder(ws, gtRow, 1, gtRow, totalCols);
    ws.getRow(gtRow).height = 22;

    // Amount in Words
    const awardedAmt = computeAbstractAwardedTotal(abstractObj);
    const awRow = gtRow + 1;
    ws.mergeCells(awRow, 1, awRow, totalCols);
    ws.getCell(awRow, 1).value = `AMOUNT IN WORDS: ${getAmountInWords(awardedAmt)} (${formatPesoText(awardedAmt)})`;
    ws.getCell(awRow, 1).font = { bold: true, italic: true, size: 9 };
    ws.getCell(awRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, awRow, 1, awRow, totalCols);
    ws.getRow(awRow).height = 22;

    // Remarks
    const rmRow = awRow + 1;
    ws.mergeCells(rmRow, 1, rmRow, totalCols);
    ws.getCell(rmRow, 1).value = `REMARKS: ${abstractObj.remarks || ''}`;
    ws.getCell(rmRow, 1).font = { size: 9 };
    ws.getCell(rmRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, rmRow, 1, rmRow, totalCols);
    ws.getRow(rmRow).height = 28;

    // 6 BAC Signatory slots in a 2-row x 3-box grid
    const sigInfos = await Promise.all(
      BAC_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    const perBox = Math.floor(totalCols / 3);
    const ranges = [
      [1, perBox],
      [perBox + 1, perBox * 2],
      [perBox * 2 + 1, totalCols],
    ];
    let sigRow = rmRow + 2;
    for (let rowBand = 0; rowBand < 2; rowBand++) {
      for (let slotOffset = 0; slotOffset < 3; slotOffset++) {
        const idx = rowBand * 3 + slotOffset;
        const meta = BAC_SIG_SLOTS[idx];
        const s = sigs[meta.key] || {};
        addExcelSignatureBox(wb, ws, {
          startRow: sigRow,
          startCol: ranges[slotOffset][0],
          endCol: ranges[slotOffset][1],
          caption: meta.caption,
          name: s.name || '',
          role: s.roleLabel || meta.defaultRole,
          signedAt: s.signed_at || '',
          sigInfo: sigInfos[idx],
        });
      }
      sigRow += 4;
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const filename = `BAC-Abstract_${sanitizeFilename(rfNo, 'AOC')}.xlsx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Excel Exported', `${filename} downloaded with live supplier SUM formulas and 6 BAC signatures.`);
  }

  async function exportBacAbstractWord(abstractObj) {
    if (!abstractObj) return;
    const docx = await ensureDocx();
    const suppliers = Array.isArray(abstractObj.suppliers) ? abstractObj.suppliers : [];
    const items = Array.isArray(abstractObj.items) ? abstractObj.items : [];
    const grandTotals = Array.isArray(abstractObj.grandTotals) ? abstractObj.grandTotals : [];
    const sigs = abstractObj.signatories || {};
    const rfNo = abstractObj.reqNo || abstractObj.abstractNo || 'Abstract';
    const totalCols = 4 + Math.max(1, suppliers.length) * 3;
    const awardedAmt = computeAbstractAwardedTotal(abstractObj);

    const supNameCells = suppliers.map((s, idx) =>
      docxCell(docx, (s.name || `SUPPLIER ${idx + 1}`).toUpperCase(), {
        bold: true, size: 14, color: 'FFFFFF', fill: '0F172A', align: docx.AlignmentType.CENTER, columnSpan: 3,
      })
    );
    const supAddrCells = suppliers.map((s) =>
      docxCell(docx, s.address || '', {
        italic: true, size: 13, align: docx.AlignmentType.CENTER, columnSpan: 3,
      })
    );
    const supSubCells = [];
    suppliers.forEach(() => {
      supSubCells.push(
        docxCell(docx, 'Unit Price', { bold: true, size: 13, fill: 'FEF08A', align: docx.AlignmentType.CENTER }),
        docxCell(docx, 'Brand', { bold: true, size: 13, fill: 'FEF08A', align: docx.AlignmentType.CENTER }),
        docxCell(docx, 'Amount', { bold: true, size: 13, fill: 'FEF08A', align: docx.AlignmentType.CENTER })
      );
    });

    const bodyRows = [];
    const minRows = Math.max(6, items.length);
    for (let i = 0; i < minRows; i++) {
      const it = items[i];
      if (it) {
        const rowCells = [
          docxCell(docx, i + 1, { align: docx.AlignmentType.CENTER, size: 13 }),
          docxCell(docx, it.qty ?? '', { align: docx.AlignmentType.CENTER, size: 13 }),
          docxCell(docx, it.unit || '', { align: docx.AlignmentType.CENTER, size: 13 }),
          docxCell(docx, it.description || '', { size: 13 }),
        ];
        suppliers.forEach((_, sIdx) => {
          const q = (it.quotes && it.quotes[sIdx]) || {};
          const fill = q.isWinner ? 'DCFCE7' : undefined;
          const bold = Boolean(q.isWinner);
          const p = q.unitPrice !== '' && q.unitPrice !== undefined && Number(q.unitPrice) > 0 ? formatPesoText(q.unitPrice) : '';
          const a = Number(q.amount || 0) > 0 ? formatPesoText(q.amount) : '';
          rowCells.push(
            docxCell(docx, p, { align: docx.AlignmentType.RIGHT, size: 12, fill, bold }),
            docxCell(docx, q.brand || '', { align: docx.AlignmentType.CENTER, size: 12, fill, bold }),
            docxCell(docx, a, { align: docx.AlignmentType.RIGHT, size: 12, fill, bold })
          );
        });
        bodyRows.push(new docx.TableRow({ children: rowCells }));
      } else {
        bodyRows.push(
          new docx.TableRow({
            children: Array.from({ length: totalCols }, () => docxCell(docx, ' ', { size: 12 })),
          })
        );
      }
    }

    const totalCells = [
      docxCell(docx, 'GRAND TOTAL', { bold: true, size: 14, fill: 'FEF08A', align: docx.AlignmentType.RIGHT, columnSpan: 4 }),
      ...suppliers.map((_, sIdx) =>
        docxCell(docx, Number(grandTotals[sIdx] || 0) > 0 ? formatPesoText(grandTotals[sIdx]) : '₱0.00', {
          bold: true, size: 14, fill: 'FEF08A', align: docx.AlignmentType.RIGHT, columnSpan: 3,
        })
      ),
    ];

    const sigInfos = await Promise.all(
      BAC_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    const sigRows = [];
    for (let i = 0; i < 6; i += 3) {
      sigRows.push(
        new docx.TableRow({
          children: [0, 1, 2].map((off) => {
            const idx = i + off;
            const m = BAC_SIG_SLOTS[idx];
            const s = sigs[m.key] || {};
            return buildDocxSignatureCell(docx, {
              caption: m.caption,
              name: s.name || '',
              role: s.roleLabel || m.defaultRole,
              signedAt: s.signed_at || '',
              sigInfo: sigInfos[idx],
              widthPct: 33,
            });
          }),
        })
      );
    }

    const doc = new docx.Document({
      sections: [
        {
          properties: {
            page: {
              size: { orientation: docx.PageOrientation.LANDSCAPE },
              margin: { top: 460, right: 460, bottom: 460, left: 460 },
            },
          },
          children: [
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 30 },
              children: [new docx.TextRun({ text: 'REQUISITION SYSTEM — BIDS AND AWARDS COMMITTEE', bold: true, size: 22, color: '064E3B' })],
            }),
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 100 },
              children: [new docx.TextRun({ text: 'ABSTRACT OF QUOTATIONS / BIDS', bold: true, size: 19, color: '0F172A' })],
            }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Canvass Proposal #: ${abstractObj.canvassProposalNo || '-'}  |  RF NO.: ${abstractObj.reqNo || '-'} dated ${abstractObj.rfDate || '-'}`, { size: 14, widthPct: 52 }),
                    docxCell(docx, `ABSTRACT No.: ${abstractObj.abstractNo || '-'}  |  Date Opening: ${abstractObj.dateOpening || '-'}`, { size: 14, widthPct: 48 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Fund Source: ${abstractObj.fundSource || '-'}  |  Department: ${abstractObj.department || '-'}`, { size: 14, widthPct: 52 }),
                    docxCell(docx, `Venue: ${abstractObj.venue || 'MAIN OFFICE'}`, { size: 14, widthPct: 48 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 80, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, 'Item\nNo.', { bold: true, size: 13, color: 'FFFFFF', fill: '0F172A', align: docx.AlignmentType.CENTER, rowSpan: 3 }),
                    docxCell(docx, 'QTY.', { bold: true, size: 13, color: 'FFFFFF', fill: '0F172A', align: docx.AlignmentType.CENTER, rowSpan: 3 }),
                    docxCell(docx, 'UNIT', { bold: true, size: 13, color: 'FFFFFF', fill: '0F172A', align: docx.AlignmentType.CENTER, rowSpan: 3 }),
                    docxCell(docx, 'PARTICULARS', { bold: true, size: 13, color: 'FFFFFF', fill: '0F172A', align: docx.AlignmentType.CENTER, rowSpan: 3 }),
                    ...supNameCells,
                  ],
                }),
                new docx.TableRow({ children: supAddrCells }),
                new docx.TableRow({ children: supSubCells }),
                ...bodyRows,
                new docx.TableRow({
                  children: [docxCell(docx, `PURPOSE: ${abstractObj.purpose || ''}`, { bold: true, size: 13, columnSpan: totalCols, fill: 'F8FAFC' })],
                }),
                new docx.TableRow({ children: totalCells }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `AMOUNT IN WORDS: ${getAmountInWords(awardedAmt)} (${formatPesoText(awardedAmt)})`, {
                      bold: true, italic: true, size: 13, columnSpan: totalCols,
                    }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `REMARKS: ${abstractObj.remarks || ''}`, { size: 13, columnSpan: totalCols }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 100, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: sigRows,
            }),
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const filename = `BAC-Abstract_${sanitizeFilename(rfNo, 'AOC')}.docx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Word Exported', `${filename} downloaded in landscape layout with ${suppliers.length} suppliers.`);
  }

  /* --------------------------------------------------------------------------
   * 3. BAC Canvassing / Purchase Order (PO-YYYY-XXXX)
   * ----------------------------------------------------------------------- */
  const PO_SIG_SLOTS = [
    { key: 'prepared_by', caption: 'Prepared by:', defaultName: 'ENGR. THOMAS JOHN C. BURERES', defaultRole: 'BAC Secretary' },
    { key: 'funds_availability', caption: 'Funds Availability:', defaultName: 'ABRAHAM MENDIOLA ABARCA, JR.', defaultRole: 'Accounting Div. Supervisor / Budget Officer' },
    { key: 'pre_audited_by', caption: 'Pre-Audited by:', defaultName: 'RENEE AGUIRRE ONG, CPA', defaultRole: 'Internal Audit Dept. Manager' },
    { key: 'approved_by', caption: 'Approved by:', defaultName: 'DR. ALLAN LAMPARAZ LANIBA, OFS', defaultRole: 'General Manager' },
  ];

  async function exportPurchaseOrderExcel(poObj) {
    if (!poObj) return;
    const ExcelJS = await ensureExcelJS();
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    const items = Array.isArray(poObj.items) ? poObj.items : [];
    const sigs = poObj.poSignatories || {};

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Requisition System';
    const ws = wb.addWorksheet('Purchase Order', {
      pageSetup: { paperSize: 1, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    ws.columns = [
      { width: 8 },  // A: Item No
      { width: 9 },  // B: QTY
      { width: 10 }, // C: UNIT
      { width: 34 }, // D: DESCRIPTION
      { width: 14 }, // E: Source of Fund
      { width: 15 }, // F: UNIT PRICE
      { width: 13 }, // G: BRAND
      { width: 16 }, // H: TOTAL
    ];

    ws.mergeCells('A1:H1');
    const h1 = ws.getCell('A1');
    h1.value = 'REQUISITION SYSTEM';
    h1.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    h1.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 24;

    ws.mergeCells('A2:H2');
    const h2 = ws.getCell('A2');
    h2.value = `PURCHASE ORDER NO.: ${poNo}`;
    h2.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
    h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE68A' } };
    h2.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 20;

    ws.mergeCells('A3:E3');
    ws.getCell('A3').value = `TO (Supplier): ${poObj.supplier || '-'}`;
    ws.getCell('A3').font = { bold: true, size: 10 };
    ws.mergeCells('F3:H3');
    ws.getCell('F3').value = `Date: ${poObj.date || '-'}`;

    ws.mergeCells('A4:E4');
    ws.getCell('A4').value = `Department: ${poObj.department || '-'}   |   RF No.: ${poObj.reqNo || '-'}`;
    ws.mergeCells('F4:H4');
    ws.getCell('F4').value = `Source of Fund: ${poObj.sourceOfFund || '-'}`;

    ws.mergeCells('A5:H5');
    ws.getCell('A5').value = `Deliver To: ${poObj.deliveryPlace || 'Main Office'}`;
    ws.getCell('A5').font = { size: 9.5, italic: true };
    styleRangeBorder(ws, 3, 1, 5, 8);

    const headerRowIdx = 7;
    const headers = ['ITEM NO.', 'QTY.', 'UNIT', 'DESCRIPTION', 'Source of Fund', 'UNIT PRICE', 'BRAND', 'TOTAL'];
    const hr = ws.getRow(headerRowIdx);
    headers.forEach((lbl, idx) => {
      const c = hr.getCell(idx + 1);
      c.value = lbl;
      c.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = THIN_BORDER;
    });
    hr.height = 24;

    const firstDataRow = headerRowIdx + 1;
    const rowCount = Math.max(8, items.length);
    let grandTotal = 0;

    for (let i = 0; i < rowCount; i++) {
      const rIdx = firstDataRow + i;
      const it = items[i];
      const row = ws.getRow(rIdx);
      if (it) {
        const qty = Number(it.qty || 0);
        const unitPrice = Number(it.unitPrice || 0);
        const lineTotal = Math.round(qty * unitPrice * 100) / 100;
        grandTotal += lineTotal;

        row.getCell(1).value = it.itemNo || i + 1;
        row.getCell(2).value = qty;
        row.getCell(3).value = it.unit || '';
        row.getCell(4).value = it.description || '';
        row.getCell(5).value = it.sourceOfFund || '';
        row.getCell(6).value = unitPrice;
        row.getCell(6).numFmt = PESO_FMT;
        row.getCell(7).value = it.brand || '';
        // Live Excel line-item formula
        row.getCell(8).value = { formula: `B${rIdx}*F${rIdx}`, result: lineTotal };
        row.getCell(8).numFmt = PESO_FMT;
      } else {
        row.getCell(8).value = { formula: `B${rIdx}*F${rIdx}`, result: 0 };
        row.getCell(8).numFmt = PESO_FMT;
      }

      [1, 2, 3, 5, 7].forEach((c) => {
        row.getCell(c).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' };
      row.height = 20;
      styleRangeBorder(ws, rIdx, 1, rIdx, 8);
    }

    const lastDataRow = firstDataRow + rowCount - 1;
    const gtRow = lastDataRow + 1;
    ws.mergeCells(gtRow, 1, gtRow, 7);
    const gtLbl = ws.getCell(gtRow, 1);
    gtLbl.value = 'GRAND TOTAL';
    gtLbl.font = { bold: true, size: 10 };
    gtLbl.alignment = { horizontal: 'right', vertical: 'middle' };
    gtLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };

    const gtVal = ws.getCell(gtRow, 8);
    gtVal.value = { formula: `SUM(H${firstDataRow}:H${lastDataRow})`, result: Math.round(grandTotal * 100) / 100 };
    gtVal.font = { bold: true, size: 10 };
    gtVal.numFmt = PESO_FMT;
    gtVal.alignment = { horizontal: 'right', vertical: 'middle' };
    gtVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
    styleRangeBorder(ws, gtRow, 1, gtRow, 8);
    ws.getRow(gtRow).height = 22;

    const awRow = gtRow + 1;
    ws.mergeCells(awRow, 1, awRow, 8);
    ws.getCell(awRow, 1).value = `AMOUNT IN WORDS: ${getAmountInWords(grandTotal)}`;
    ws.getCell(awRow, 1).font = { bold: true, italic: true, size: 9 };
    ws.getCell(awRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, awRow, 1, awRow, 8);
    ws.getRow(awRow).height = 22;

    const sigInfos = await Promise.all(
      PO_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    let sigStartRow = awRow + 2;
    for (let i = 0; i < PO_SIG_SLOTS.length; i += 2) {
      const lm = PO_SIG_SLOTS[i];
      const ls = sigs[lm.key] || {};
      addExcelSignatureBox(wb, ws, {
        startRow: sigStartRow,
        startCol: 1,
        endCol: 4,
        caption: ls.title || lm.caption,
        name: ls.name || lm.defaultName,
        role: ls.roleLabel || lm.defaultRole,
        signedAt: ls.signed_at || '',
        sigInfo: sigInfos[i],
      });

      const rm = PO_SIG_SLOTS[i + 1];
      const rs = sigs[rm.key] || {};
      addExcelSignatureBox(wb, ws, {
        startRow: sigStartRow,
        startCol: 5,
        endCol: 8,
        caption: rs.title || rm.caption,
        name: rs.name || rm.defaultName,
        role: rs.roleLabel || rm.defaultRole,
        signedAt: rs.signed_at || '',
        sigInfo: sigInfos[i + 1],
      });
      sigStartRow += 4;
    }

    const confRow = sigStartRow + 1;
    ws.mergeCells(confRow, 1, confRow, 8);
    ws.getCell(confRow, 1).value = `Conforme: ${String(poObj.conforme || '____________________________').toUpperCase()}  (Representative / Supplier & Date)`;
    ws.getCell(confRow, 1).font = { size: 9.5, bold: Boolean(poObj.conforme) };
    ws.getCell(confRow, 1).alignment = { horizontal: 'right', vertical: 'middle', indent: 1 };
    styleRangeBorder(ws, confRow, 1, confRow, 8);
    ws.getRow(confRow).height = 24;

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const baseName = poObj.poNo ? sanitizeFilename(poObj.poNo, 'PO') : `PO_${sanitizeFilename(poObj.reqNo || 'Draft', 'Draft')}`;
    const filename = `${baseName}.xlsx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Excel Exported', `${filename} downloaded with live SUM formulas and embedded signatures.`);
  }

  async function exportPurchaseOrderWord(poObj) {
    if (!poObj) return;
    const docx = await ensureDocx();
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    const items = Array.isArray(poObj.items) ? poObj.items : [];
    const sigs = poObj.poSignatories || {};

    let grandTotal = 0;
    const rows = [];
    const minRows = Math.max(8, items.length);

    for (let i = 0; i < minRows; i++) {
      const it = items[i];
      if (it) {
        const qty = Number(it.qty || 0);
        const unitPrice = Number(it.unitPrice || 0);
        const lineTotal = Math.round(qty * unitPrice * 100) / 100;
        grandTotal += lineTotal;
        rows.push(
          new docx.TableRow({
            children: [
              docxCell(docx, it.itemNo || i + 1, { align: docx.AlignmentType.CENTER, size: 16, widthPct: 7 }),
              docxCell(docx, qty, { align: docx.AlignmentType.CENTER, size: 16, widthPct: 7 }),
              docxCell(docx, it.unit || '', { align: docx.AlignmentType.CENTER, size: 16, widthPct: 8 }),
              docxCell(docx, it.description || '', { size: 16, widthPct: 33 }),
              docxCell(docx, it.sourceOfFund || '', { align: docx.AlignmentType.CENTER, size: 15, widthPct: 11 }),
              docxCell(docx, unitPrice > 0 ? formatPesoText(unitPrice) : '', { align: docx.AlignmentType.RIGHT, size: 15, widthPct: 11 }),
              docxCell(docx, it.brand || '', { align: docx.AlignmentType.CENTER, size: 15, widthPct: 10 }),
              docxCell(docx, lineTotal > 0 ? formatPesoText(lineTotal) : '', { align: docx.AlignmentType.RIGHT, size: 15, widthPct: 13 }),
            ],
          })
        );
      } else {
        rows.push(
          new docx.TableRow({
            children: [7, 7, 8, 33, 11, 11, 10, 13].map((w) => docxCell(docx, ' ', { widthPct: w, size: 15 })),
          })
        );
      }
    }

    const sigInfos = await Promise.all(
      PO_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))
    );

    const sigRows = [];
    for (let i = 0; i < PO_SIG_SLOTS.length; i += 2) {
      const m1 = PO_SIG_SLOTS[i];
      const s1 = sigs[m1.key] || {};
      const m2 = PO_SIG_SLOTS[i + 1];
      const s2 = sigs[m2.key] || {};
      sigRows.push(
        new docx.TableRow({
          children: [
            buildDocxSignatureCell(docx, {
              caption: s1.title || m1.caption,
              name: s1.name || m1.defaultName,
              role: s1.roleLabel || m1.defaultRole,
              signedAt: s1.signed_at || '',
              sigInfo: sigInfos[i],
              widthPct: 50,
            }),
            buildDocxSignatureCell(docx, {
              caption: s2.title || m2.caption,
              name: s2.name || m2.defaultName,
              role: s2.roleLabel || m2.defaultRole,
              signedAt: s2.signed_at || '',
              sigInfo: sigInfos[i + 1],
              widthPct: 50,
            }),
          ],
        })
      );
    }

    const doc = new docx.Document({
      sections: [
        {
          properties: {
            page: { margin: { top: 640, right: 640, bottom: 640, left: 640 } },
          },
          children: [
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 30 },
              children: [new docx.TextRun({ text: 'REQUISITION SYSTEM', bold: true, size: 25, color: '0F172A' })],
            }),
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { after: 120 },
              children: [new docx.TextRun({ text: `PURCHASE ORDER NO.: ${poNo}`, bold: true, size: 21, color: '1E3A8A' })],
            }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, `TO: ${poObj.supplier || '-'}`, { bold: true, size: 17, widthPct: 62 }),
                    docxCell(docx, `Date: ${poObj.date || '-'}`, { bold: true, size: 17, widthPct: 38 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Department: ${poObj.department || '-'}  |  RF No.: ${poObj.reqNo || '-'}`, { size: 16, widthPct: 62 }),
                    docxCell(docx, `Source of Fund: ${poObj.sourceOfFund || '-'}`, { size: 16, widthPct: 38 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({
              spacing: { before: 80, after: 80 },
              children: [
                new docx.TextRun({
                  text: `Immediately upon your receipt of this ORDER, please furnish the following materials/items/services at prices quoted/offered and DELIVER to ${poObj.deliveryPlace || 'Main Office'}.`,
                  italics: true,
                  size: 16,
                  color: '334155',
                }),
              ],
            }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  tableHeader: true,
                  children: [
                    docxCell(docx, 'NO.', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 7 }),
                    docxCell(docx, 'QTY.', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 7 }),
                    docxCell(docx, 'UNIT', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 8 }),
                    docxCell(docx, 'DESCRIPTION', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 33 }),
                    docxCell(docx, 'SOURCE OF FUND', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                    docxCell(docx, 'UNIT PRICE', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                    docxCell(docx, 'BRAND', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 10 }),
                    docxCell(docx, 'TOTAL', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 13 }),
                  ],
                }),
                ...rows,
                new docx.TableRow({
                  children: [
                    docxCell(docx, 'GRAND TOTAL', { bold: true, size: 17, fill: 'FEF08A', align: docx.AlignmentType.RIGHT, columnSpan: 7 }),
                    docxCell(docx, formatPesoText(grandTotal), { bold: true, size: 17, fill: 'FEF08A', align: docx.AlignmentType.RIGHT }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `AMOUNT IN WORDS: ${getAmountInWords(grandTotal)}`, { bold: true, italic: true, size: 15, columnSpan: 8 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 120, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: sigRows,
            }),
            new docx.Paragraph({
              alignment: docx.AlignmentType.RIGHT,
              spacing: { before: 160, after: 0 },
              children: [
                new docx.TextRun({ text: 'Conforme: ', bold: true, size: 17 }),
                new docx.TextRun({
                  text: String(poObj.conforme || '____________________________').toUpperCase(),
                  underline: {},
                  bold: Boolean(poObj.conforme),
                  size: 17,
                }),
              ],
            }),
            new docx.Paragraph({
              alignment: docx.AlignmentType.RIGHT,
              spacing: { before: 20, after: 0 },
              children: [new docx.TextRun({ text: 'Representative / Supplier & Date', italics: true, size: 14, color: '64748B' })],
            }),
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const baseName = poObj.poNo ? sanitizeFilename(poObj.poNo, 'PO') : `PO_${sanitizeFilename(poObj.reqNo || 'Draft', 'Draft')}`;
    const filename = `${baseName}.docx`;
    downloadBlob(blob, filename);
    notifyExportStatus('Word Exported', `${filename} downloaded with editable layout and embedded signatures.`);
  }

  global.LeyecoDocExporter = {
    exportFmPur05Excel,
    exportFmPur05Word,
    exportBacAbstractExcel,
    exportBacAbstractWord,
    exportPurchaseOrderExcel,
    exportPurchaseOrderWord,
  };
})(window);
