/* LEYECO III — Google Sheets / Google Docs & Offline Excel (.xlsx) / Word (.docx) Exporter
 * Uses local browser bundles of `exceljs` and `docx` served from /js/vendor/,
 * plus client-side Google Drive API v3 multipart conversion (`drive.file` scope)
 * to create and open live, AutoSave-enabled Google Sheets & Google Docs directly
 * with the official LEYECO III logo, NQA ISO 9001 badge (PO), live Excel/Sheets
 * formulas, and embedded digital signatures for:
 *   1. Requisition Form (RF)
 *   2. BAC Abstract of Quotations / Bids (AOC, 3–6 dynamic suppliers, landscape)
 *   3. Purchase Order (PO-YYYY-XXXX)
 */
(function (global) {
  'use strict';

  const PESO_FMT = '"₱"#,##0.00';
  const LEYECO_LOGO_URL = '/assets/leyeco3-logo-clean.png';
  const NQA_ISO_URL = '/assets/nqa-iso9001.png';
  const DEFAULT_PO_DELIVERY = 'LEYECO III Office, Real St., Balire, Tunga, Leyte';
  const GOOGLE_SHEETS_MIME = 'application/vnd.google-apps.spreadsheet';
  const GOOGLE_DOCS_MIME = 'application/vnd.google-apps.document';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  const SCRIPT_CACHE = new Map();
  const ASSET_PNG_CACHE = new Map();
  const GOOGLE_CREATED_FILES = new Map();

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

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

  function parseLeadingNumber(val) {
    if (val === '' || val === null || val === undefined) return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const str = String(val).replace(/,/g, '').trim();
    if (!str) return null;
    const match = str.match(/^-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const num = Number(match[0]);
    return Number.isFinite(num) ? num : null;
  }

  function resolvePoDeliveryPlace(val) {
    const clean = String(val || '').trim();
    if (!clean || clean.toLowerCase() === 'main office') {
      return DEFAULT_PO_DELIVERY;
    }
    return clean;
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
    }, 1200);
  }

  function openExternalLinkSafely(url) {
    if (!url || !/^https:\/\/(docs|drive)\.google\.com\//i.test(url)) return;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 120);
  }

  function showOpenInAppToast(blob, filename, appName) {
    try {
      if (typeof File === 'undefined' || typeof navigator === 'undefined') return;
      if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return;
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (!navigator.canShare({ files: [file] })) return;

      const existing = document.getElementById('leyecoExportOpenToast');
      if (existing) existing.remove();

      const toast = document.createElement('div');
      toast.id = 'leyecoExportOpenToast';
      toast.className = 'no-print';
      toast.setAttribute('role', 'status');
      toast.style.cssText = [
        'position:fixed',
        'right:16px',
        'bottom:18px',
        'z-index:100040',
        'display:flex',
        'align-items:center',
        'gap:10px',
        'padding:10px 14px',
        'border-radius:12px',
        'background:#0f172a',
        'color:#f8fafc',
        'box-shadow:0 14px 32px rgba(15,23,42,0.34)',
        'border:1px solid rgba(148,163,184,0.28)',
        'font-family:system-ui,-apple-system,sans-serif',
        'font-size:13px',
        'max-width:calc(100vw - 32px)',
      ].join(';');

      const label = document.createElement('span');
      label.textContent = `${filename} saved.`;
      label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px;';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.textContent = `Open in ${appName}`;
      openBtn.style.cssText = [
        'border:none',
        'border-radius:8px',
        'padding:6px 12px',
        'font-size:12.5px',
        'font-weight:700',
        'cursor:pointer',
        `background:${appName === 'Excel' ? '#059669' : '#2563eb'}`,
        'color:#ffffff',
        'white-space:nowrap',
      ].join(';');
      openBtn.addEventListener('click', async () => {
        try {
          await navigator.share({ files: [file], title: filename });
        } catch (_err) {
          // User canceled share sheet
        }
        toast.remove();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Dismiss');
      closeBtn.textContent = '×';
      closeBtn.style.cssText = [
        'border:none',
        'background:transparent',
        'color:#94a3b8',
        'font-size:18px',
        'line-height:1',
        'cursor:pointer',
        'padding:0 2px',
      ].join(';');
      closeBtn.addEventListener('click', () => toast.remove());

      toast.appendChild(label);
      toast.appendChild(openBtn);
      toast.appendChild(closeBtn);
      document.body.appendChild(toast);

      setTimeout(() => {
        if (toast.isConnected) toast.remove();
      }, 12000);
    } catch (_e) {
      // ignore if Web Share API is restricted
    }
  }

  function deliverExportFile(blob, filename, appName, detailMessage) {
    downloadBlob(blob, filename);
    showOpenInAppToast(blob, filename, appName);
    notifyExportStatus(`${appName} Ready`, detailMessage);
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

  async function loadAssetPng(url, maxW = 72, maxH = 72) {
    const cacheKey = `${url}|${maxW}|${maxH}`;
    if (ASSET_PNG_CACHE.has(cacheKey)) return ASSET_PNG_CACHE.get(cacheKey);
    const promise = (async () => {
      try {
        const res = await fetch(url, { cache: 'force-cache' });
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        let natW = maxW;
        let natH = maxH;
        try {
          const img = await loadImageElement(blobUrl);
          natW = Math.max(1, img.naturalWidth || maxW);
          natH = Math.max(1, img.naturalHeight || maxH);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
        const scale = Math.min(maxW / natW, maxH / natH);
        return {
          bytes,
          width: Math.max(16, Math.round(natW * scale)),
          height: Math.max(16, Math.round(natH * scale)),
          extension: 'png',
        };
      } catch (_err) {
        ASSET_PNG_CACHE.delete(cacheKey);
        return null;
      }
    })();
    ASSET_PNG_CACHE.set(cacheKey, promise);
    return promise;
  }

  async function signatureDataUrlToPng(dataUrl, maxW = 240, maxH = 80) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return null;
    }
    try {
      const img = await loadImageElement(dataUrl);
      const natW = Math.max(1, img.naturalWidth || 320);
      const natH = Math.max(1, img.naturalHeight || 110);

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
   * Google Workspace (Google Sheets & Google Docs via Drive API v3 `drive.file`)
   * ----------------------------------------------------------------------- */
  function getWorkspaceTokenState() {
    if (global.LeyecoFirebaseBridge?.getGoogleWorkspaceToken) {
      return global.LeyecoFirebaseBridge.getGoogleWorkspaceToken();
    }
    return { accessToken: null, email: '', connected: false };
  }

  function clearWorkspaceTokenState() {
    if (global.LeyecoFirebaseBridge?.clearGoogleWorkspaceToken) {
      global.LeyecoFirebaseBridge.clearGoogleWorkspaceToken();
    }
  }

  async function uploadToGoogleWorkspace({ blob, title, kind, existingFileId = '' }) {
    const tokenState = getWorkspaceTokenState();
    const accessToken = tokenState?.accessToken;
    if (!accessToken) {
      const err = new Error('Please sign in with Google first.');
      err.code = 'AUTH_REQUIRED';
      throw err;
    }

    const isSheets = kind === 'sheets';
    const targetMime = isSheets ? GOOGLE_SHEETS_MIME : GOOGLE_DOCS_MIME;
    const sourceMime = isSheets ? XLSX_MIME : DOCX_MIME;

    const boundary = `leyeco_gws_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const metadata = existingFileId
      ? { name: title }
      : { name: title, mimeType: targetMime };

    const multipartBody = new Blob(
      [
        `--${boundary}\r\n`,
        'Content-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata),
        `\r\n--${boundary}\r\n`,
        `Content-Type: ${sourceMime}\r\n\r\n`,
        blob,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` }
    );

    const endpoint = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,webViewLink`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';

    const res = await fetch(endpoint, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });

    if (res.status === 401) {
      clearWorkspaceTokenState();
      const err = new Error('Your Google session expired. Please sign in with Google again.');
      err.code = 'UNAUTHORIZED';
      throw err;
    }

    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message || '';
      } catch (_e) {
        // ignore JSON parse error
      }
      const err = new Error(
        detail || `Google Drive returned status ${res.status}. Please try again.`
      );
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const fileId = data?.id || existingFileId;
    const fallbackUrl = isSheets
      ? `https://docs.google.com/spreadsheets/d/${fileId}/edit`
      : `https://docs.google.com/document/d/${fileId}/edit`;
    return {
      id: fileId,
      name: data?.name || title,
      webViewLink: data?.webViewLink || fallbackUrl,
      updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  }

  const GOOGLE_G_SVG = `
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style="display:block;width:20px;height:20px;">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
      <path fill="none" d="M0 0h48v48H0z"></path>
    </svg>`;

  function openWorkspaceExportModal(opts) {
    const {
      kind, // 'sheets' | 'docs'
      docKey,
      docLabel,
      buildArtifact,
    } = opts;

    const isSheets = kind === 'sheets';
    const cloudName = isSheets ? 'Google Sheets' : 'Google Docs';
    const offlineName = isSheets ? 'Excel (.xlsx)' : 'Word (.docx)';
    const offlineApp = isSheets ? 'Excel' : 'Word';

    const existingModal = document.getElementById('leyecoGwsExportBackdrop');
    if (existingModal) existingModal.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'leyecoGwsExportBackdrop';
    backdrop.className = 'gws-export-backdrop no-print';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', `${cloudName} & ${offlineName}`);

    let busy = false;
    let statusMessage = '';
    let statusTone = 'info';
    let confirmingOverwrite = false;

    const closeModal = () => {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && !busy) closeModal();
    };
    document.addEventListener('keydown', onKeyDown);

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop && !busy) closeModal();
    });

    const headerIconSvg = isSheets
      ? `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="3" y1="15" x2="21" y2="15"></line><line x1="9" y1="9" x2="9" y2="21"></line></svg>`
      : `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="14" y2="17"></line></svg>`;

    const externalSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>`;
    const downloadSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`;

    const runCloudSync = async ({ overwriteExisting = false } = {}) => {
      if (busy) return;
      const created = GOOGLE_CREATED_FILES.get(docKey) || null;
      busy = true;
      confirmingOverwrite = false;
      statusTone = 'info';
      statusMessage = overwriteExisting
        ? `Updating ${cloudName} with latest LEYECO III form data...`
        : `Creating ${cloudName} with LEYECO III logo, formulas, and signatures...`;
      render();

      try {
        const artifact = await buildArtifact();
        const saved = await uploadToGoogleWorkspace({
          blob: artifact.blob,
          title: artifact.title,
          kind,
          existingFileId: overwriteExisting && created ? created.id : '',
        });
        GOOGLE_CREATED_FILES.set(docKey, saved);
        statusTone = 'success';
        statusMessage = overwriteExisting
          ? `Updated "${saved.name}" in ${cloudName} (${saved.updatedAt}).`
          : `Ready in ${cloudName} with AutoSave enabled. Click below if it did not open automatically.`;
        notifyExportStatus(
          `${cloudName} Ready`,
          `"${saved.name}" is ready to view and edit online with AutoSave.`
        );
        openExternalLinkSafely(saved.webViewLink);
      } catch (err) {
        statusTone = 'error';
        statusMessage = err?.message || `Unable to open in ${cloudName}. Please try again.`;
      } finally {
        busy = false;
        render();
      }
    };

    const runOfflineDownload = async () => {
      if (busy) return;
      busy = true;
      statusTone = 'info';
      statusMessage = `Preparing offline ${offlineName} file...`;
      render();
      try {
        const artifact = await buildArtifact();
        deliverExportFile(
          artifact.blob,
          artifact.filename,
          offlineApp,
          `${artifact.filename} downloaded with LEYECO III logo, editable layout, and digital signatures.`
        );
        statusTone = 'success';
        statusMessage = `${artifact.filename} downloaded. Open it in ${offlineApp} / WPS Office to edit.`;
      } catch (err) {
        statusTone = 'error';
        statusMessage = err?.message || `Unable to generate ${offlineName} file.`;
      } finally {
        busy = false;
        render();
      }
    };

    function render() {
      const tokenState = getWorkspaceTokenState();
      const connected = Boolean(tokenState?.accessToken);
      const savedFile = GOOGLE_CREATED_FILES.get(docKey) || null;
      const primaryBtnCls = isSheets ? 'gws-btn-primary-sheets' : 'gws-btn-primary-docs';

      let cloudActionHtml = '';
      if (!connected) {
        cloudActionHtml = `
          <button type="button" class="gsi-material-button" data-gws-action="signin" ${busy ? 'disabled' : ''}>
            <div class="gsi-material-button-state"></div>
            <div class="gsi-material-button-content-wrapper">
              <div class="gsi-material-button-icon">${GOOGLE_G_SVG}</div>
              <span class="gsi-material-button-contents">${busy ? 'Connecting to Google...' : 'Sign in with Google'}</span>
            </div>
          </button>
        `;
      } else {
        const accountRow = `
          <div class="gws-account-row">
            <span class="gws-account-email">Connected: ${escapeHtml(tokenState.email || 'Google Account')}</span>
            <button type="button" class="gws-link-btn" data-gws-action="disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>
          </div>
        `;
        if (savedFile) {
          cloudActionHtml = `
            ${accountRow}
            <div class="gws-btn-row">
              <a class="gws-btn ${primaryBtnCls}" href="${escapeHtml(savedFile.webViewLink)}" target="_blank" rel="noopener noreferrer">
                ${externalSvg}
                <span>Open in ${escapeHtml(cloudName)}</span>
              </a>
              <button type="button" class="gws-btn gws-btn-secondary gws-btn-half" data-gws-action="ask-overwrite" ${busy ? 'disabled' : ''}>
                Update Existing File
              </button>
              <button type="button" class="gws-btn gws-btn-secondary gws-btn-half" data-gws-action="create-new" ${busy ? 'disabled' : ''}>
                Create New Copy
              </button>
            </div>
            ${
              confirmingOverwrite
                ? `
                  <div class="gws-confirm-box" role="alertdialog" aria-label="Confirm overwrite">
                    <div>Overwrite existing ${escapeHtml(cloudName)} file <strong>"${escapeHtml(savedFile.name)}"</strong> in Google Drive with the latest form data? Any manual edits made inside ${escapeHtml(cloudName)} will be replaced.</div>
                    <div class="gws-confirm-actions">
                      <button type="button" class="gws-btn ${primaryBtnCls} gws-btn-half" data-gws-action="confirm-overwrite" ${busy ? 'disabled' : ''}>Confirm Update</button>
                      <button type="button" class="gws-btn gws-btn-secondary gws-btn-half" data-gws-action="cancel-overwrite" ${busy ? 'disabled' : ''}>Cancel</button>
                    </div>
                  </div>
                `
                : ''
            }
          `;
        } else {
          cloudActionHtml = `
            ${accountRow}
            <button type="button" class="gws-btn ${primaryBtnCls}" data-gws-action="create-new" ${busy ? 'disabled' : ''}>
              ${externalSvg}
              <span>${busy ? `Creating ${cloudName}...` : `Create & Open in ${cloudName}`}</span>
            </button>
          `;
        }
      }

      backdrop.innerHTML = `
        <div class="gws-export-modal ${isSheets ? 'is-sheets' : 'is-docs'}">
          <div class="gws-export-head">
            <div class="gws-export-title-group">
              <div class="gws-export-icon-badge">${headerIconSvg}</div>
              <div>
                <h3 class="gws-export-title">${escapeHtml(cloudName)} &amp; ${escapeHtml(offlineName)}</h3>
                <p class="gws-export-sub">${escapeHtml(docLabel)}</p>
              </div>
            </div>
            <button type="button" class="gws-export-close" data-gws-action="close" aria-label="Close" ${busy ? 'disabled' : ''}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>

          <div class="gws-section-card">
            <div class="gws-section-head">
              <span class="gws-section-label">${escapeHtml(cloudName)} (Online · AutoSave)</span>
            </div>
            <p class="gws-section-desc">
              Opens directly online in ${escapeHtml(cloudName)} with the LEYECO III logo, complete form layout, ${isSheets ? 'live formulas, ' : ''}and digital signatures—no download required, automatic AutoSave in Google Drive.
            </p>
            ${cloudActionHtml}
          </div>

          <div class="gws-section-card">
            <div class="gws-section-head">
              <span class="gws-section-label">Offline ${escapeHtml(offlineName)}</span>
            </div>
            <p class="gws-section-desc">
              Download an editable ${escapeHtml(offlineName)} file for Microsoft ${escapeHtml(offlineApp)} or WPS Office on this device.
            </p>
            <button type="button" class="gws-btn gws-btn-secondary" data-gws-action="download-offline" ${busy ? 'disabled' : ''}>
              ${downloadSvg}
              <span>Download ${escapeHtml(offlineName)}</span>
            </button>
          </div>

          ${
            statusMessage
              ? `<div class="gws-status-banner is-${escapeHtml(statusTone)}" role="status">${escapeHtml(statusMessage)}</div>`
              : ''
          }
        </div>
      `;

      backdrop.querySelector('[data-gws-action="close"]')?.addEventListener('click', () => {
        if (!busy) closeModal();
      });

      backdrop.querySelector('[data-gws-action="signin"]')?.addEventListener('click', async () => {
        if (busy) return;
        if (!global.LeyecoFirebaseBridge?.connectGoogleWorkspace) {
          statusTone = 'error';
          statusMessage = 'Google sign-in bridge is still loading. Please wait a second and try again.';
          render();
          return;
        }
        // Call connectGoogleWorkspace synchronously inside the click handler to preserve popup activation
        const signInPromise = global.LeyecoFirebaseBridge.connectGoogleWorkspace();
        busy = true;
        statusTone = 'info';
        statusMessage = 'Waiting for Google sign-in confirmation...';
        render();

        const res = await signInPromise;
        busy = false;
        if (!res || !res.ok) {
          statusTone = res?.cancelled ? 'info' : 'error';
          statusMessage = res?.error || 'Google sign-in was not completed.';
          render();
          return;
        }
        statusTone = 'success';
        statusMessage = `Connected as ${res.email || 'Google Account'}. Creating ${cloudName}...`;
        render();
        await runCloudSync({ overwriteExisting: false });
      });

      backdrop.querySelector('[data-gws-action="disconnect"]')?.addEventListener('click', () => {
        if (busy) return;
        clearWorkspaceTokenState();
        confirmingOverwrite = false;
        statusTone = 'info';
        statusMessage = 'Disconnected Google account for this session.';
        render();
      });

      backdrop.querySelector('[data-gws-action="create-new"]')?.addEventListener('click', () => {
        runCloudSync({ overwriteExisting: false });
      });

      backdrop.querySelector('[data-gws-action="ask-overwrite"]')?.addEventListener('click', () => {
        if (busy) return;
        confirmingOverwrite = true;
        render();
      });

      backdrop.querySelector('[data-gws-action="cancel-overwrite"]')?.addEventListener('click', () => {
        if (busy) return;
        confirmingOverwrite = false;
        render();
      });

      backdrop.querySelector('[data-gws-action="confirm-overwrite"]')?.addEventListener('click', () => {
        runCloudSync({ overwriteExisting: true });
      });

      backdrop.querySelector('[data-gws-action="download-offline"]')?.addEventListener('click', () => {
        runOfflineDownload();
      });
    }

    document.body.appendChild(backdrop);
    render();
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

  function addExcelLeyecoHeader(wb, ws, opts) {
    const {
      totalCols,
      logoInfo,
      rightLogoInfo = null,
      rightMetaLines = null,
      bannerTitle,
      bannerFill = 'FFFDE68A',
      alignText = 'center',
      logoColSpan = 2,
    } = opts;

    const hasRightBlock = Boolean(rightLogoInfo || (Array.isArray(rightMetaLines) && rightMetaLines.length));
    const rightSpan = hasRightBlock ? 2 : 0;
    const textStartCol = logoColSpan + 1;
    const textEndCol = Math.max(textStartCol, totalCols - rightSpan);

    ws.mergeCells(1, 1, 3, logoColSpan);
    for (let r = 1; r <= 3; r++) {
      for (let c = 1; c <= totalCols; c++) {
        ws.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      }
    }

    if (logoInfo && logoInfo.bytes) {
      const logoId = wb.addImage({
        buffer: logoInfo.bytes,
        extension: logoInfo.extension || 'png',
      });
      ws.addImage(logoId, {
        tl: { col: 0.25, row: 0.12 },
        ext: { width: logoInfo.width, height: logoInfo.height },
      });
    }

    ws.mergeCells(1, textStartCol, 1, textEndCol);
    const c1 = ws.getCell(1, textStartCol);
    c1.value = 'LEYECO III';
    c1.font = { bold: true, size: 17, color: { argb: 'FF0F172A' } };
    c1.alignment = { horizontal: alignText, vertical: 'bottom' };

    ws.mergeCells(2, textStartCol, 2, textEndCol);
    const c2 = ws.getCell(2, textStartCol);
    c2.value = 'LEYTE III ELECTRIC COOPERATIVE, INC.';
    c2.font = { bold: true, size: 10.5, color: { argb: 'FF0F172A' } };
    c2.alignment = { horizontal: alignText, vertical: 'middle' };

    ws.mergeCells(3, textStartCol, 3, textEndCol);
    const c3 = ws.getCell(3, textStartCol);
    c3.value = 'Lighting Houses, Lighting Homes, Lighting Hopes';
    c3.font = { italic: true, underline: true, size: 9.5, color: { argb: 'FF1D4ED8' } };
    c3.alignment = { horizontal: alignText, vertical: 'top' };

    ws.getRow(1).height = 25;
    ws.getRow(2).height = 18;
    ws.getRow(3).height = 19;

    if (rightLogoInfo && rightLogoInfo.bytes) {
      const rStart = totalCols - rightSpan + 1;
      ws.mergeCells(1, rStart, 3, totalCols);
      const isoId = wb.addImage({
        buffer: rightLogoInfo.bytes,
        extension: rightLogoInfo.extension || 'png',
      });
      ws.addImage(isoId, {
        tl: { col: rStart - 1 + 0.12, row: 0.28 },
        ext: { width: rightLogoInfo.width, height: rightLogoInfo.height },
      });
    } else if (Array.isArray(rightMetaLines) && rightMetaLines.length) {
      const rStart = totalCols - rightSpan + 1;
      rightMetaLines.slice(0, 3).forEach((line, idx) => {
        const rowNum = idx + 1;
        ws.mergeCells(rowNum, rStart, rowNum, totalCols);
        const mc = ws.getCell(rowNum, rStart);
        mc.value = line;
        mc.font = { bold: idx < 2, size: 9.5, color: { argb: 'FF0F172A' } };
        mc.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
      });
    }

    for (let c = 1; c <= totalCols; c++) {
      ws.getCell(3, c).border = {
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      };
    }

    ws.mergeCells(4, 1, 4, totalCols);
    const titleCell = ws.getCell(4, 1);
    titleCell.value = bannerTitle;
    titleCell.font = { bold: true, size: 12, color: { argb: 'FF0F172A' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bannerFill } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    styleRangeBorder(ws, 4, 1, 4, totalCols);
    ws.getRow(4).height = 23;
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
      blankNamePlaceholder = '______________________',
    } = opts;

    ws.mergeCells(startRow, startCol, startRow, endCol);
    const capCell = ws.getCell(startRow, startCol);
    capCell.value = caption || '';
    capCell.font = { bold: true, size: 9, color: { argb: 'FF334155' } };
    capCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    capCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(startRow).height = Math.max(ws.getRow(startRow).height || 0, 17);

    const imgRow = startRow + 1;
    ws.mergeCells(imgRow, startCol, imgRow, endCol);
    ws.getRow(imgRow).height = Math.max(ws.getRow(imgRow).height || 0, 46);
    const imgCell = ws.getCell(imgRow, startCol);
    imgCell.value = '';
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

    const nameRow = startRow + 2;
    ws.mergeCells(nameRow, startCol, nameRow, endCol);
    const nameCell = ws.getCell(nameRow, startCol);
    const cleanName = String(name || '').trim();
    nameCell.value = cleanName ? cleanName.toUpperCase() : blankNamePlaceholder;
    nameCell.font = {
      bold: Boolean(cleanName),
      size: 9.5,
      underline: Boolean(cleanName),
      color: { argb: cleanName ? 'FF0F172A' : 'FF94A3B8' },
    };
    nameCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getRow(nameRow).height = Math.max(ws.getRow(nameRow).height || 0, 19);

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

  function docxNoBorders(docx) {
    const none = { style: docx.BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    return { top: none, bottom: none, left: none, right: none };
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
      borders = undefined,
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
      borders: borders || docxBorders(docx),
      verticalAlign,
      margins,
    };
    if (fill) cfg.shading = { fill };
    if (columnSpan && columnSpan > 1) cfg.columnSpan = columnSpan;
    if (rowSpan && rowSpan > 1) cfg.rowSpan = rowSpan;
    if (widthPct) cfg.width = { size: widthPct, type: docx.WidthType.PERCENTAGE };
    return new docx.TableCell(cfg);
  }

  function buildDocxLeyecoHeaderTable(docx, opts) {
    const {
      logoInfo,
      rightLogoInfo = null,
      rightMetaLines = null,
      docTitle = '',
      centerAlign = true,
    } = opts;

    const noBorder = docxNoBorders(docx);
    const bottomRule = {
      top: { style: docx.BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: docx.BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: docx.BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: docx.BorderStyle.SINGLE, size: 12, color: '0F172A' },
    };

    const leftParas =
      logoInfo && logoInfo.bytes
        ? [
            new docx.Paragraph({
              alignment: docx.AlignmentType.CENTER,
              spacing: { before: 0, after: 0 },
              children: [
                new docx.ImageRun({
                  data: logoInfo.bytes,
                  type: 'png',
                  transformation: { width: logoInfo.width, height: logoInfo.height },
                }),
              ],
            }),
          ]
        : [new docx.Paragraph({ children: [] })];

    const textAlign = centerAlign ? docx.AlignmentType.CENTER : docx.AlignmentType.LEFT;
    const centerParas = [
      new docx.Paragraph({
        alignment: textAlign,
        spacing: { before: 0, after: 20 },
        children: [new docx.TextRun({ text: 'LEYECO III', bold: true, size: 32, color: '0F172A' })],
      }),
      new docx.Paragraph({
        alignment: textAlign,
        spacing: { before: 0, after: 20 },
        children: [new docx.TextRun({ text: 'LEYTE III ELECTRIC COOPERATIVE, INC.', bold: true, size: 19, color: '0F172A' })],
      }),
      new docx.Paragraph({
        alignment: textAlign,
        spacing: { before: 0, after: docTitle ? 60 : 0 },
        children: [
          new docx.TextRun({
            text: 'Lighting Houses, Lighting Homes, Lighting Hopes',
            italics: true,
            underline: {},
            size: 17,
            color: '1D4ED8',
          }),
        ],
      }),
    ];

    if (docTitle) {
      centerParas.push(
        new docx.Paragraph({
          alignment: textAlign,
          spacing: { before: 20, after: 0 },
          children: [new docx.TextRun({ text: docTitle, bold: true, size: 22, color: '1E3A8A' })],
        })
      );
    }

    const hasRight = Boolean(rightLogoInfo || (Array.isArray(rightMetaLines) && rightMetaLines.length));
    const cells = [
      docxCell(docx, leftParas, {
        widthPct: hasRight ? 18 : 16,
        borders: bottomRule,
        margins: { top: 40, bottom: 80, left: 40, right: 60 },
      }),
      docxCell(docx, centerParas, {
        widthPct: hasRight ? 58 : 84,
        borders: bottomRule,
        margins: { top: 40, bottom: 80, left: 60, right: 60 },
      }),
    ];

    if (rightLogoInfo && rightLogoInfo.bytes) {
      cells.push(
        docxCell(
          docx,
          [
            new docx.Paragraph({
              alignment: docx.AlignmentType.RIGHT,
              spacing: { before: 0, after: 0 },
              children: [
                new docx.ImageRun({
                  data: rightLogoInfo.bytes,
                  type: 'png',
                  transformation: { width: rightLogoInfo.width, height: rightLogoInfo.height },
                }),
              ],
            }),
          ],
          {
            widthPct: 24,
            borders: bottomRule,
            margins: { top: 40, bottom: 80, left: 40, right: 20 },
          }
        )
      );
    } else if (Array.isArray(rightMetaLines) && rightMetaLines.length) {
      cells.push(
        docxCell(
          docx,
          rightMetaLines.map(
            (line) =>
              new docx.Paragraph({
                alignment: docx.AlignmentType.RIGHT,
                spacing: { before: 0, after: 30 },
                children: [new docx.TextRun({ text: String(line || ''), bold: true, size: 17, color: '0F172A' })],
              })
          ),
          {
            widthPct: 24,
            borders: bottomRule,
            margins: { top: 40, bottom: 80, left: 40, right: 20 },
          }
        )
      );
    }

    return new docx.Table({
      width: { size: 100, type: docx.WidthType.PERCENTAGE },
      borders: noBorder,
      rows: [new docx.TableRow({ children: cells })],
    });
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

    const cleanName = String(name || '').trim();
    paras.push(
      new docx.Paragraph({
        alignment: docx.AlignmentType.CENTER,
        spacing: { before: 0, after: 20 },
        children: [
          new docx.TextRun({
            text: cleanName ? cleanName.toUpperCase() : '______________________',
            bold: Boolean(cleanName),
            size: 17,
            underline: cleanName ? {} : undefined,
            color: cleanName ? '0F172A' : '94A3B8',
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
   * 1. REQUISITION FORM (RF) — Builders & Export Entry Points
   * ----------------------------------------------------------------------- */
  const FM_SIG_SLOTS = [
    { key: 'requested_by', caption: 'Requested by:', defaultRole: 'Name & Signature' },
    { key: 'recommending_approval', caption: 'Recommending Approval:', defaultRole: 'Section Head / Div. Head / Dept. Head' },
    { key: 'inventory_checked', caption: 'Inventory Checked:', defaultRole: 'Warehouse Head' },
    { key: 'budget_approved', caption: 'Budget Approved:', defaultRole: 'Acctg. Div. Supervisor / Budget Officer' },
    { key: 'checked_by', caption: 'Checked by:', defaultRole: 'Internal Auditor' },
    { key: 'approved_by', caption: 'Approved By:', defaultRole: 'General Manager' },
  ];

  function extractRfItemNumbers(it) {
    const qty = parseLeadingNumber(it.qty) ?? 0;
    const whParsed = parseLeadingNumber(it.warehouse_inventory);
    const balParsed = parseLeadingNumber(it.balance_for_purchase);
    const cost = Number(it.est_unit_cost ?? it.unit_cost ?? it.unitCost ?? it.cost ?? 0) || 0;
    const effectiveQty = balParsed !== null && balParsed >= 0 ? balParsed : qty;
    const lineTotal = Math.round(effectiveQty * cost * 100) / 100;
    return {
      qty,
      whDisplay: it.warehouse_inventory !== '' && it.warehouse_inventory !== undefined && it.warehouse_inventory !== null ? it.warehouse_inventory : '',
      whNum: whParsed,
      balDisplay: it.balance_for_purchase !== '' && it.balance_for_purchase !== undefined && it.balance_for_purchase !== null ? it.balance_for_purchase : '',
      balNum: balParsed,
      cost,
      lineTotal,
    };
  }

  async function buildFmPur05ExcelArtifact(reqObj) {
    const [ExcelJS, logoInfo] = await Promise.all([
      ensureExcelJS(),
      loadAssetPng(LEYECO_LOGO_URL, 56, 74),
    ]);
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    const items = Array.isArray(reqObj.items) ? reqObj.items : [];
    const sigs = reqObj.signatories || {};

    const wb = new ExcelJS.Workbook();
    wb.creator = 'LEYECO III Digital Office System';
    wb.created = new Date();
    const ws = wb.addWorksheet('Requisition Form', {
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    ws.columns = [
      { width: 6 },
      { width: 9 },
      { width: 10 },
      { width: 34 },
      { width: 14 },
      { width: 14 },
      { width: 15 },
      { width: 16 },
      { width: 18 },
    ];

    addExcelLeyecoHeader(wb, ws, {
      totalCols: 9,
      logoInfo,
      rightMetaLines: [`Date: ${reqObj.date || '-'}`, `RF Control No.: ${rfNo}`],
      bannerTitle: 'REQUISITION FORM',
      bannerFill: 'FFFDE68A',
      alignText: 'center',
      logoColSpan: 2,
    });

    ws.mergeCells('A5:E5');
    ws.getCell('A5').value = `Department: ${reqObj.department || '-'}`;
    ws.getCell('A5').font = { bold: true, size: 10 };
    ws.mergeCells('F5:I5');
    ws.getCell('F5').value = `Requestor: ${reqObj.requestor || sigs.requested_by?.name || '-'}`;
    ws.getCell('F5').font = { size: 10 };

    ws.mergeCells('A6:E6');
    ws.getCell('A6').value = `Status: ${reqObj.status || '-'}`;
    ws.getCell('A6').font = { size: 9.5 };
    ws.mergeCells('F6:I6');
    ws.getCell('F6').value = `Current Stage: ${reqObj.current_stage || '-'}`;
    ws.getCell('F6').font = { size: 9.5 };
    styleRangeBorder(ws, 5, 1, 6, 9);
    ws.getRow(5).height = 20;
    ws.getRow(6).height = 19;

    const headerRowIdx = 8;
    const headers = ['No.', 'QTY', 'Unit', 'Description / Specifications', 'Warehouse Inv.', 'Bal. for Purchase', 'Est. Unit Cost', 'Est. Total', 'Remarks'];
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
    const rowCount = Math.max(8, items.length);
    let computedTotal = 0;

    for (let i = 0; i < rowCount; i++) {
      const rIdx = firstDataRow + i;
      const it = items[i];
      const row = ws.getRow(rIdx);
      if (it) {
        const nums = extractRfItemNumbers(it);
        computedTotal += nums.lineTotal;

        row.getCell(1).value = i + 1;
        row.getCell(2).value = nums.qty;
        row.getCell(3).value = it.unit || '';
        row.getCell(4).value = it.description || it.desc || '';
        row.getCell(5).value = nums.whNum !== null ? nums.whNum : nums.whDisplay;
        row.getCell(6).value = nums.balNum !== null ? nums.balNum : nums.balDisplay;
        row.getCell(7).value = nums.cost;
        row.getCell(7).numFmt = PESO_FMT;
        row.getCell(8).value = {
          formula: `IF(ISNUMBER(F${rIdx}),F${rIdx},B${rIdx})*G${rIdx}`,
          result: nums.lineTotal,
        };
        row.getCell(8).numFmt = PESO_FMT;
        row.getCell(9).value = it.remarks || '';
      } else {
        row.getCell(8).value = {
          formula: `IF(AND(B${rIdx}="",F${rIdx}=""),0,IF(ISNUMBER(F${rIdx}),F${rIdx},B${rIdx})*G${rIdx})`,
          result: 0,
        };
        row.getCell(8).numFmt = PESO_FMT;
      }

      [1, 2, 3, 5, 6].forEach((c) => {
        row.getCell(c).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(9).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      row.height = 21;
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
    ws.getRow(totalRowIdx).height = 23;

    const wordsRow = totalRowIdx + 1;
    ws.mergeCells(wordsRow, 1, wordsRow, 9);
    ws.getCell(wordsRow, 1).value = `AMOUNT IN WORDS: ${getAmountInWords(computedTotal)}`;
    ws.getCell(wordsRow, 1).font = { bold: true, italic: true, size: 9 };
    ws.getCell(wordsRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, wordsRow, 1, wordsRow, 9);
    ws.getRow(wordsRow).height = 22;

    const purposeRow = wordsRow + 1;
    ws.mergeCells(purposeRow, 1, purposeRow, 9);
    ws.getCell(purposeRow, 1).value = `Purpose: ${reqObj.purpose || ''}`;
    ws.getCell(purposeRow, 1).font = { size: 9.5 };
    ws.getCell(purposeRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, purposeRow, 1, purposeRow, 9);
    ws.getRow(purposeRow).height = 30;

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
    const blob = new Blob([buffer], { type: XLSX_MIME });
    const title = `LEYECO III - Requisition Form (${rfNo})`;
    const filename = `LEYECO-III_RF_${sanitizeFilename(rfNo, 'Draft')}.xlsx`;
    return { blob, filename, title };
  }

  async function buildFmPur05WordArtifact(reqObj) {
    const [docx, logoInfo] = await Promise.all([
      ensureDocx(),
      loadAssetPng(LEYECO_LOGO_URL, 52, 70),
    ]);
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    const items = Array.isArray(reqObj.items) ? reqObj.items : [];
    const sigs = reqObj.signatories || {};

    let grandTotal = 0;
    const itemRows = [];
    const minRows = Math.max(8, items.length);

    for (let i = 0; i < minRows; i++) {
      const it = items[i];
      if (it) {
        const nums = extractRfItemNumbers(it);
        grandTotal += nums.lineTotal;

        itemRows.push(
          new docx.TableRow({
            children: [
              docxCell(docx, nums.qty, { align: docx.AlignmentType.CENTER, size: 16, widthPct: 7 }),
              docxCell(docx, it.unit || '', { align: docx.AlignmentType.CENTER, size: 16, widthPct: 8 }),
              docxCell(docx, it.description || it.desc || '', { size: 16, widthPct: 31 }),
              docxCell(docx, nums.whDisplay, { align: docx.AlignmentType.CENTER, size: 15, widthPct: 11 }),
              docxCell(docx, nums.balDisplay, { align: docx.AlignmentType.CENTER, size: 15, widthPct: 11 }),
              docxCell(docx, nums.cost > 0 ? formatPesoText(nums.cost) : '', { align: docx.AlignmentType.RIGHT, size: 15, widthPct: 10 }),
              docxCell(docx, nums.lineTotal > 0 ? formatPesoText(nums.lineTotal) : '', { align: docx.AlignmentType.RIGHT, size: 15, widthPct: 11 }),
              docxCell(docx, it.remarks || '', { size: 15, widthPct: 11 }),
            ],
          })
        );
      } else {
        itemRows.push(
          new docx.TableRow({
            children: [7, 8, 31, 11, 11, 10, 11, 11].map((w) => docxCell(docx, ' ', { widthPct: w, size: 15 })),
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
            page: { margin: { top: 580, right: 580, bottom: 580, left: 580 } },
          },
          children: [
            buildDocxLeyecoHeaderTable(docx, {
              logoInfo,
              rightMetaLines: [`Date: ${reqObj.date || '-'}`, `RF Control No.: ${rfNo}`],
              docTitle: 'REQUISITION FORM',
              centerAlign: true,
            }),
            new docx.Paragraph({ spacing: { before: 80, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Department: ${reqObj.department || '-'}`, { bold: true, size: 17, widthPct: 55 }),
                    docxCell(docx, `Requestor: ${reqObj.requestor || sigs.requested_by?.name || '-'}`, { size: 17, widthPct: 45 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Status: ${reqObj.status || '-'}`, { size: 16, widthPct: 55 }),
                    docxCell(docx, `Current Stage: ${reqObj.current_stage || '-'}`, { size: 16, widthPct: 45 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 100, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  tableHeader: true,
                  children: [
                    docxCell(docx, 'QTY', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 7 }),
                    docxCell(docx, 'UNIT', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 8 }),
                    docxCell(docx, 'DESCRIPTION / SPECIFICATIONS', { bold: true, size: 15, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 31 }),
                    docxCell(docx, 'WH INV.', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                    docxCell(docx, 'BAL. PURCH.', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                    docxCell(docx, 'UNIT COST', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 10 }),
                    docxCell(docx, 'EST. TOTAL', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                    docxCell(docx, 'REMARKS', { bold: true, size: 14, color: 'FFFFFF', fill: '1E3A8A', align: docx.AlignmentType.CENTER, widthPct: 11 }),
                  ],
                }),
                ...itemRows,
                new docx.TableRow({
                  children: [
                    docxCell(docx, 'ESTIMATED GRAND TOTAL', { bold: true, size: 17, fill: 'FEF3C7', align: docx.AlignmentType.RIGHT, columnSpan: 6 }),
                    docxCell(docx, formatPesoText(grandTotal), { bold: true, size: 17, fill: 'FEF3C7', align: docx.AlignmentType.RIGHT, columnSpan: 2 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `AMOUNT IN WORDS: ${getAmountInWords(grandTotal)}`, { bold: true, italic: true, size: 15, columnSpan: 8 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Purpose: ${reqObj.purpose || ''}`, { size: 16, columnSpan: 8 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 120, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: sigRows,
            }),
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const title = `LEYECO III - Requisition Form (${rfNo})`;
    const filename = `LEYECO-III_RF_${sanitizeFilename(rfNo, 'Draft')}.docx`;
    return { blob, filename, title };
  }

  async function exportFmPur05Excel(reqObj, options = {}) {
    if (!reqObj) return;
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    if (options.directDownload) {
      const art = await buildFmPur05ExcelArtifact(reqObj);
      deliverExportFile(art.blob, art.filename, 'Excel', `${art.filename} downloaded with LEYECO III logo, live SUM formulas, and digital signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'sheets',
      docKey: `rf:${rfNo}:sheets`,
      docLabel: `Requisition Form (RF ${rfNo})`,
      buildArtifact: () => buildFmPur05ExcelArtifact(reqObj),
    });
  }

  async function exportFmPur05Word(reqObj, options = {}) {
    if (!reqObj) return;
    const rfNo = reqObj.rf_control_no || reqObj.controlNo || 'Draft';
    if (options.directDownload) {
      const art = await buildFmPur05WordArtifact(reqObj);
      deliverExportFile(art.blob, art.filename, 'Word', `${art.filename} downloaded with LEYECO III logo, editable layout, and digital signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'docs',
      docKey: `rf:${rfNo}:docs`,
      docLabel: `Requisition Form (RF ${rfNo})`,
      buildArtifact: () => buildFmPur05WordArtifact(reqObj),
    });
  }

  /* --------------------------------------------------------------------------
   * 2. BAC ABSTRACT OF QUOTATIONS / BIDS (AOC) — Builders & Export Entry Points
   * ----------------------------------------------------------------------- */
  const BAC_SIG_SLOTS = [
    { key: 'prepared_by', caption: 'Prepared by:', defaultRole: 'BAC Secretary' },
    { key: 'bac_member_1', caption: 'Certified Correct:', defaultRole: 'BAC Member' },
    { key: 'bac_member_2', caption: 'Certified Correct:', defaultRole: 'BAC Member' },
    { key: 'bac_member_3', caption: 'Certified Correct:', defaultRole: 'BAC Member' },
    { key: 'bac_vice_chair', caption: 'Certified Correct:', defaultRole: 'BAC Vice-Chairperson' },
    { key: 'bac_chair', caption: 'Certified Correct:', defaultRole: 'BAC Chairperson' },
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

  async function buildBacAbstractExcelArtifact(abstractObj) {
    const [ExcelJS, logoInfo] = await Promise.all([
      ensureExcelJS(),
      loadAssetPng(LEYECO_LOGO_URL, 56, 74),
    ]);
    const suppliers = Array.isArray(abstractObj.suppliers) ? abstractObj.suppliers : [];
    const items = Array.isArray(abstractObj.items) ? abstractObj.items : [];
    const sigs = abstractObj.signatories || {};
    const totalCols = 4 + Math.max(1, suppliers.length) * 3;
    const rfNo = abstractObj.reqNo || abstractObj.rf_control_no || abstractObj.abstractNo || 'Abstract';

    const wb = new ExcelJS.Workbook();
    wb.creator = 'LEYECO III Digital Office System';
    wb.created = new Date();
    const ws = wb.addWorksheet('BAC Abstract', {
      pageSetup: { paperSize: 5, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    const widths = [7, 8, 9, 30];
    suppliers.forEach(() => widths.push(13, 12, 14));
    ws.columns = widths.map((width) => ({ width }));

    addExcelLeyecoHeader(wb, ws, {
      totalCols,
      logoInfo,
      bannerTitle: 'ABSTRACT OF QUOTATIONS / BIDS',
      bannerFill: 'FFFEF08A',
      alignText: 'left',
      logoColSpan: 2,
    });

    const midCol = Math.max(4, Math.floor(totalCols / 2));
    ws.mergeCells(5, 1, 5, midCol);
    ws.getCell(5, 1).value = `Canvass Proposal #: ${abstractObj.canvassProposalNo || '-'}   |   RF NO.: ${rfNo} dated ${abstractObj.rfDate || abstractObj.date || '-'}`;
    ws.getCell(5, 1).font = { bold: true, size: 9.5 };
    ws.mergeCells(5, midCol + 1, 5, totalCols);
    ws.getCell(5, midCol + 1).value = `ABSTRACT No.: ${abstractObj.abstractNo || '-'}   |   Date Opening: ${abstractObj.dateOpening || '-'}`;
    ws.getCell(5, midCol + 1).font = { bold: true, size: 9.5 };

    ws.mergeCells(6, 1, 6, midCol);
    ws.getCell(6, 1).value = `Fund Source: ${abstractObj.fundSource || 'General Fund'}   |   Department: ${abstractObj.department || '-'}`;
    ws.getCell(6, 1).font = { size: 9.5 };
    ws.mergeCells(6, midCol + 1, 6, totalCols);
    ws.getCell(6, midCol + 1).value = `Venue: ${abstractObj.venue || 'LEYECO III Office, Tunga, Leyte'}`;
    ws.getCell(6, midCol + 1).font = { size: 9.5 };
    styleRangeBorder(ws, 5, 1, 6, totalCols);
    ws.getRow(5).height = 20;
    ws.getRow(6).height = 19;

    const hTop = 8;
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

      ['Unit Price', 'Brand', 'Amount'].forEach((lbl, idx) => {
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
        const qty = parseLeadingNumber(it.qty) ?? 0;
        row.getCell(1).value = it.itemNo || i + 1;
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
    const pRow = lastDataRow + 1;
    ws.mergeCells(pRow, 1, pRow, totalCols);
    ws.getCell(pRow, 1).value = `PURPOSE: ${abstractObj.purpose || ''}`;
    ws.getCell(pRow, 1).font = { bold: true, size: 9 };
    ws.getCell(pRow, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } };
    ws.getCell(pRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, pRow, 1, pRow, totalCols);
    ws.getRow(pRow).height = 22;

    const gtRow = pRow + 1;
    ws.mergeCells(gtRow, 1, gtRow, 4);
    const gtLbl = ws.getCell(gtRow, 1);
    gtLbl.value = 'GRAND TOTAL';
    gtLbl.font = { bold: true, size: 10, color: { argb: 'FFB91C1C' } };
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
      cell.font = { bold: true, size: 10, color: { argb: 'FFB91C1C' } };
      cell.numFmt = PESO_FMT;
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
    });
    styleRangeBorder(ws, gtRow, 1, gtRow, totalCols);
    ws.getRow(gtRow).height = 23;

    const awardedAmt = computeAbstractAwardedTotal(abstractObj);
    const awRow = gtRow + 1;
    ws.mergeCells(awRow, 1, awRow, totalCols);
    ws.getCell(awRow, 1).value = `AMOUNT IN WORDS: ${getAmountInWords(awardedAmt)} (${formatPesoText(awardedAmt)})`;
    ws.getCell(awRow, 1).font = { bold: true, italic: true, size: 9 };
    ws.getCell(awRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, awRow, 1, awRow, totalCols);
    ws.getRow(awRow).height = 22;

    const rmRow = awRow + 1;
    ws.mergeCells(rmRow, 1, rmRow, totalCols);
    ws.getCell(rmRow, 1).value = `REMARKS: ${abstractObj.remarks || ''}`;
    ws.getCell(rmRow, 1).font = { size: 9, italic: true };
    ws.getCell(rmRow, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, indent: 1 };
    styleRangeBorder(ws, rmRow, 1, rmRow, totalCols);
    ws.getRow(rmRow).height = 30;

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
    const blob = new Blob([buffer], { type: XLSX_MIME });
    const title = `LEYECO III - BAC Abstract (${rfNo})`;
    const filename = `LEYECO-III_AOC_${sanitizeFilename(rfNo, 'Abstract')}.xlsx`;
    return { blob, filename, title };
  }

  async function buildBacAbstractWordArtifact(abstractObj) {
    const [docx, logoInfo] = await Promise.all([
      ensureDocx(),
      loadAssetPng(LEYECO_LOGO_URL, 50, 66),
    ]);
    const suppliers = Array.isArray(abstractObj.suppliers) ? abstractObj.suppliers : [];
    const items = Array.isArray(abstractObj.items) ? abstractObj.items : [];
    const grandTotals = Array.isArray(abstractObj.grandTotals) ? abstractObj.grandTotals : [];
    const sigs = abstractObj.signatories || {};
    const rfNo = abstractObj.reqNo || abstractObj.rf_control_no || abstractObj.abstractNo || 'Abstract';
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
          docxCell(docx, it.itemNo || i + 1, { align: docx.AlignmentType.CENTER, size: 13 }),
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
      docxCell(docx, 'GRAND TOTAL', { bold: true, size: 14, color: 'B91C1C', fill: 'FEF08A', align: docx.AlignmentType.RIGHT, columnSpan: 4 }),
      ...suppliers.map((_, sIdx) =>
        docxCell(docx, Number(grandTotals[sIdx] || 0) > 0 ? formatPesoText(grandTotals[sIdx]) : '₱0.00', {
          bold: true, size: 14, color: 'B91C1C', fill: 'FEF08A', align: docx.AlignmentType.RIGHT, columnSpan: 3,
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
              margin: { top: 440, right: 440, bottom: 440, left: 440 },
            },
          },
          children: [
            buildDocxLeyecoHeaderTable(docx, {
              logoInfo,
              docTitle: 'ABSTRACT OF QUOTATIONS / BIDS',
              centerAlign: false,
            }),
            new docx.Paragraph({ spacing: { before: 60, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: [
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Canvass Proposal #: ${abstractObj.canvassProposalNo || '-'}  |  RF NO.: ${rfNo} dated ${abstractObj.rfDate || abstractObj.date || '-'}`, { size: 14, widthPct: 54 }),
                    docxCell(docx, `ABSTRACT No.: ${abstractObj.abstractNo || '-'}  |  Date Opening: ${abstractObj.dateOpening || '-'}`, { size: 14, widthPct: 46 }),
                  ],
                }),
                new docx.TableRow({
                  children: [
                    docxCell(docx, `Fund Source: ${abstractObj.fundSource || 'General Fund'}  |  Department: ${abstractObj.department || '-'}`, { size: 14, widthPct: 54 }),
                    docxCell(docx, `Venue: ${abstractObj.venue || 'LEYECO III Office, Tunga, Leyte'}`, { size: 14, widthPct: 46 }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 70, after: 40 }, children: [] }),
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
                  children: [docxCell(docx, `PURPOSE: ${abstractObj.purpose || ''}`, { bold: true, size: 13, columnSpan: totalCols, fill: 'FFEDD5' })],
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
                    docxCell(docx, `REMARKS: ${abstractObj.remarks || ''}`, { italic: true, size: 13, columnSpan: totalCols }),
                  ],
                }),
              ],
            }),
            new docx.Paragraph({ spacing: { before: 90, after: 40 }, children: [] }),
            new docx.Table({
              width: { size: 100, type: docx.WidthType.PERCENTAGE },
              rows: sigRows,
            }),
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const title = `LEYECO III - BAC Abstract (${rfNo})`;
    const filename = `LEYECO-III_AOC_${sanitizeFilename(rfNo, 'Abstract')}.docx`;
    return { blob, filename, title };
  }

  async function exportBacAbstractExcel(abstractObj, options = {}) {
    if (!abstractObj) return;
    const rfNo = abstractObj.reqNo || abstractObj.rf_control_no || abstractObj.abstractNo || 'Abstract';
    if (options.directDownload) {
      const art = await buildBacAbstractExcelArtifact(abstractObj);
      deliverExportFile(art.blob, art.filename, 'Excel', `${art.filename} downloaded with LEYECO III logo, live supplier SUM formulas, and BAC signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'sheets',
      docKey: `aoc:${rfNo}:sheets`,
      docLabel: `BAC Abstract of Quotations (RF ${rfNo})`,
      buildArtifact: () => buildBacAbstractExcelArtifact(abstractObj),
    });
  }

  async function exportBacAbstractWord(abstractObj, options = {}) {
    if (!abstractObj) return;
    const rfNo = abstractObj.reqNo || abstractObj.rf_control_no || abstractObj.abstractNo || 'Abstract';
    if (options.directDownload) {
      const art = await buildBacAbstractWordArtifact(abstractObj);
      deliverExportFile(art.blob, art.filename, 'Word', `${art.filename} downloaded in landscape layout with LEYECO III logo and BAC signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'docs',
      docKey: `aoc:${rfNo}:docs`,
      docLabel: `BAC Abstract of Quotations (RF ${rfNo})`,
      buildArtifact: () => buildBacAbstractWordArtifact(abstractObj),
    });
  }

  /* --------------------------------------------------------------------------
   * 3. PURCHASE ORDER (PO-YYYY-XXXX) — Builders & Export Entry Points
   * ----------------------------------------------------------------------- */
  const PO_SIG_SLOTS = [
    { key: 'prepared_by', caption: 'Prepared by:', defaultName: 'ENGR. THOMAS JOHN C. BURERES', defaultRole: 'BAC Secretary' },
    { key: 'funds_availability', caption: 'Funds Availability:', defaultName: 'ABRAHAM MENDIOLA ABARCA, JR.', defaultRole: 'Accounting Div. Supervisor / Budget Officer' },
    { key: 'pre_audited_by', caption: 'Pre-Audited by:', defaultName: 'RENEE AGUIRRE ONG, CPA', defaultRole: 'Internal Audit Dept. Manager' },
    { key: 'approved_by', caption: 'Approved by:', defaultName: 'DR. ALLAN LAMPARAZ LANIBA, OFS', defaultRole: 'General Manager' },
  ];

  async function buildPurchaseOrderExcelArtifact(poObj) {
    const [ExcelJS, logoInfo, isoInfo] = await Promise.all([
      ensureExcelJS(),
      loadAssetPng(LEYECO_LOGO_URL, 56, 74),
      loadAssetPng(NQA_ISO_URL, 108, 54),
    ]);
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    const items = Array.isArray(poObj.items) ? poObj.items : [];
    const sigs = poObj.poSignatories || {};
    const poDeliverPlace = resolvePoDeliveryPlace(poObj.deliveryPlace);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'LEYECO III Digital Office System';
    wb.created = new Date();
    const ws = wb.addWorksheet('Purchase Order', {
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    ws.columns = [
      { width: 8 },
      { width: 9 },
      { width: 10 },
      { width: 34 },
      { width: 14 },
      { width: 15 },
      { width: 13 },
      { width: 16 },
    ];

    addExcelLeyecoHeader(wb, ws, {
      totalCols: 8,
      logoInfo,
      rightLogoInfo: isoInfo,
      bannerTitle: `PURCHASE ORDER NO.: ${poNo}`,
      bannerFill: 'FFFDE68A',
      alignText: 'center',
      logoColSpan: 2,
    });

    ws.mergeCells('A5:E5');
    ws.getCell('A5').value = `TO: ${poObj.supplier || '-'}`;
    ws.getCell('A5').font = { bold: true, size: 10 };
    ws.mergeCells('F5:H5');
    ws.getCell('F5').value = `Date: ${poObj.date || '-'}`;
    ws.getCell('F5').font = { bold: true, size: 10 };

    ws.mergeCells('A6:E6');
    ws.getCell('A6').value = `Department: ${poObj.department || '-'}   |   RF No.: ${poObj.reqNo || '-'}`;
    ws.getCell('A6').font = { size: 9.5 };
    ws.mergeCells('F6:H6');
    ws.getCell('F6').value = `Source of Fund: ${poObj.sourceOfFund || '-'}`;
    ws.getCell('F6').font = { size: 9.5 };

    ws.mergeCells('A7:H7');
    ws.getCell('A7').value = `     Immediately upon your receipt of this ORDER, please furnish the following materials/items/services at prices quoted/offered. Be informed further to DELIVER the same to ${poDeliverPlace}.`;
    ws.getCell('A7').font = { size: 9.5, color: { argb: 'FF0F172A' } };
    ws.getCell('A7').alignment = { wrapText: true, vertical: 'middle', horizontal: 'left' };
    styleRangeBorder(ws, 5, 1, 7, 8);
    ws.getRow(5).height = 20;
    ws.getRow(6).height = 19;
    ws.getRow(7).height = 34;

    const headerRowIdx = 9;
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
    const rowCount = Math.max(10, items.length);
    let grandTotal = 0;

    for (let i = 0; i < rowCount; i++) {
      const rIdx = firstDataRow + i;
      const it = items[i];
      const row = ws.getRow(rIdx);
      if (it) {
        const qty = parseLeadingNumber(it.qty) ?? 0;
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
        row.getCell(8).value = { formula: `B${rIdx}*F${rIdx}`, result: lineTotal };
        row.getCell(8).numFmt = PESO_FMT;
      } else {
        row.getCell(8).value = { formula: `IF(OR(B${rIdx}="",F${rIdx}=""),0,B${rIdx}*F${rIdx})`, result: 0 };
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

    const [sigInfos, conformeSigInfo] = await Promise.all([
      Promise.all(PO_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))),
      signatureDataUrlToPng(poObj.conforme_signature_data_url || poObj.conformeSignature || ''),
    ]);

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

    const confStartRow = sigStartRow + 1;
    addExcelSignatureBox(wb, ws, {
      startRow: confStartRow,
      startCol: 5,
      endCol: 8,
      caption: 'Conforme:',
      name: poObj.conforme || '',
      role: 'Representative / Supplier & Date',
      signedAt: poObj.conforme_signed_at || '',
      sigInfo: conformeSigInfo,
      blankNamePlaceholder: '____________________________',
    });

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: XLSX_MIME });
    const baseName = poObj.poNo ? sanitizeFilename(poObj.poNo, 'PO') : `PO_${sanitizeFilename(poObj.reqNo || 'Draft', 'Draft')}`;
    const title = `LEYECO III - Purchase Order (${poNo})`;
    const filename = `LEYECO-III_${baseName}.xlsx`;
    return { blob, filename, title };
  }

  async function buildPurchaseOrderWordArtifact(poObj) {
    const [docx, logoInfo, isoInfo] = await Promise.all([
      ensureDocx(),
      loadAssetPng(LEYECO_LOGO_URL, 52, 70),
      loadAssetPng(NQA_ISO_URL, 96, 48),
    ]);
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    const items = Array.isArray(poObj.items) ? poObj.items : [];
    const sigs = poObj.poSignatories || {};
    const poDeliverPlace = resolvePoDeliveryPlace(poObj.deliveryPlace);

    let grandTotal = 0;
    const rows = [];
    const minRows = Math.max(10, items.length);

    for (let i = 0; i < minRows; i++) {
      const it = items[i];
      if (it) {
        const qty = parseLeadingNumber(it.qty) ?? 0;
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

    const [sigInfos, conformeSigInfo] = await Promise.all([
      Promise.all(PO_SIG_SLOTS.map((m) => signatureDataUrlToPng(sigs[m.key]?.signature_data_url || ''))),
      signatureDataUrlToPng(poObj.conforme_signature_data_url || poObj.conformeSignature || ''),
    ]);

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

    const conformeParas = [
      new docx.Paragraph({
        alignment: docx.AlignmentType.RIGHT,
        spacing: { before: 140, after: 40 },
        children: [new docx.TextRun({ text: 'Conforme:', bold: true, size: 17 })],
      }),
    ];
    if (conformeSigInfo && conformeSigInfo.bytes) {
      conformeParas.push(
        new docx.Paragraph({
          alignment: docx.AlignmentType.RIGHT,
          spacing: { before: 20, after: 20 },
          children: [
            new docx.ImageRun({
              data: conformeSigInfo.bytes,
              type: 'png',
              transformation: {
                width: Math.min(130, conformeSigInfo.width),
                height: Math.min(44, conformeSigInfo.height),
              },
            }),
          ],
        })
      );
    }
    conformeParas.push(
      new docx.Paragraph({
        alignment: docx.AlignmentType.RIGHT,
        spacing: { before: 20, after: 20 },
        children: [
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
        spacing: { before: 0, after: 0 },
        children: [new docx.TextRun({ text: 'Representative / Supplier & Date', italics: true, size: 14, color: '64748B' })],
      })
    );

    const doc = new docx.Document({
      sections: [
        {
          properties: {
            page: { margin: { top: 580, right: 580, bottom: 580, left: 580 } },
          },
          children: [
            buildDocxLeyecoHeaderTable(docx, {
              logoInfo,
              rightLogoInfo: isoInfo,
              docTitle: `PURCHASE ORDER NO.: ${poNo}`,
              centerAlign: true,
            }),
            new docx.Paragraph({ spacing: { before: 80, after: 40 }, children: [] }),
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
              alignment: docx.AlignmentType.JUSTIFIED,
              indent: { firstLine: 480 },
              spacing: { before: 90, after: 90 },
              children: [
                new docx.TextRun({
                  text: `Immediately upon your receipt of this ORDER, please furnish the following materials/items/services at prices quoted/offered. Be informed further to DELIVER the same to ${poDeliverPlace}.`,
                  size: 17,
                  color: '0F172A',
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
            ...conformeParas,
          ],
        },
      ],
    });

    const blob = await docx.Packer.toBlob(doc);
    const baseName = poObj.poNo ? sanitizeFilename(poObj.poNo, 'PO') : `PO_${sanitizeFilename(poObj.reqNo || 'Draft', 'Draft')}`;
    const title = `LEYECO III - Purchase Order (${poNo})`;
    const filename = `LEYECO-III_${baseName}.docx`;
    return { blob, filename, title };
  }

  async function exportPurchaseOrderExcel(poObj, options = {}) {
    if (!poObj) return;
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    if (options.directDownload) {
      const art = await buildPurchaseOrderExcelArtifact(poObj);
      deliverExportFile(art.blob, art.filename, 'Excel', `${art.filename} downloaded with LEYECO III & ISO logos, live SUM formulas, and digital signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'sheets',
      docKey: `po:${poNo}:sheets`,
      docLabel: `Purchase Order (${poNo})`,
      buildArtifact: () => buildPurchaseOrderExcelArtifact(poObj),
    });
  }

  async function exportPurchaseOrderWord(poObj, options = {}) {
    if (!poObj) return;
    const poNo = poObj.poNo || poObj.reqNo || 'PO';
    if (options.directDownload) {
      const art = await buildPurchaseOrderWordArtifact(poObj);
      deliverExportFile(art.blob, art.filename, 'Word', `${art.filename} downloaded with LEYECO III & ISO logos, editable layout, and digital signatures.`);
      return;
    }
    openWorkspaceExportModal({
      kind: 'docs',
      docKey: `po:${poNo}:docs`,
      docLabel: `Purchase Order (${poNo})`,
      buildArtifact: () => buildPurchaseOrderWordArtifact(poObj),
    });
  }

  global.LeyecoDocExporter = {
    exportFmPur05Excel,
    exportFmPur05Word,
    exportBacAbstractExcel,
    exportBacAbstractWord,
    exportPurchaseOrderExcel,
    exportPurchaseOrderWord,
    buildFmPur05ExcelArtifact,
    buildFmPur05WordArtifact,
    buildBacAbstractExcelArtifact,
    buildBacAbstractWordArtifact,
    buildPurchaseOrderExcelArtifact,
    buildPurchaseOrderWordArtifact,
    uploadToGoogleWorkspace,
  };
})(window);
