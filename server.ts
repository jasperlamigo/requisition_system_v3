import express, { type Request, type Response, type NextFunction } from "express";
import nodemailer from "nodemailer";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import * as dotenv from "dotenv";
import { adminAuth, firebaseProjectConfig } from "./src/lib/firebase-admin.ts";
import {
  loadAccountsDbPg,
  saveAccountsDbPg,
  loadWorkflowDbPg,
  saveWorkflowDbPg,
  deleteSessionByIdPg,
  type LegacyAccountsDb,
  type LegacyWorkflowDb,
} from "./src/db/db-bridge.ts";
import { isUidAdmin } from "./src/db/users.ts";
import { sseAdminClients, broadcastAdminEvent, broadcastWorkflowEvent } from "./src/lib/sse.ts";
import pgRoutes from "./src/routes/pg-routes.ts";
import { scheduleAutoWorkflowSweep } from "./src/lib/auto-workflow-manager.ts";
import { ensureDefaultInventoryCatalogSeeded } from "./src/lib/default-inventory-catalog.ts";
import { ensureSampleWorkflowSeeded } from "./src/lib/sample-workflow-seeder.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', true);

// Compress JSON API payloads (>= 1.5 KB) with gzip when supported by the client
app.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api/') || req.path === '/api/db/events') {
    return next();
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    try {
      if (res.headersSent) return origJson(body);
      const raw = Buffer.from(JSON.stringify(body), 'utf8');
      if (raw.length < 1536) {
        return origJson(body);
      }
      const gz = zlib.gzipSync(raw, { level: 5 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      return res.send(gz);
    } catch {
      return origJson(body);
    }
  }) as typeof res.json;
  return next();
});

app.use('/api/pg', pgRoutes);
const defaultJsonParser = express.json({ limit: '16kb' });
const apiDbDefaultJsonParser = express.json({ limit: '2mb' });
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/api/db/workflow/sync' || req.path === '/api/db/auth/profile') {
    return next();
  }
  if (req.path.startsWith('/api/db/')) {
    return apiDbDefaultJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});

// Force uncached file download for PowerPoint presentations in /assets
app.get('/assets/*.pptx', (req, res, next) => {
  const fileName = path.basename(req.path || '');
  if (!fileName || fileName.includes('..')) return next();
  const assetPath = path.join(__dirname, 'assets', fileName);
  const rootPath = path.join(__dirname, fileName);
  const target = fs.existsSync(assetPath) ? assetPath : fs.existsSync(rootPath) ? rootPath : null;
  if (!target) return next();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.type('application/vnd.openxmlformats-officedocument.presentationml.presentation');
  return res.sendFile(target);
});

// Static frontend assets (explicitly scoped so server/config files are never exposed)
const staticDirs = ['assets', 'css', 'html', 'js'];
const GZIP_EXT_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};
const gzipAssetCache = new Map<string, { mtimeMs: number; size: number; etag: string; gz: Buffer }>();

for (const dir of staticDirs) {
  const dirRoot = path.resolve(__dirname, dir);
  const setAssetCacheHeader = (res: Response, lower: string, hasVersionParam: boolean) => {
    if ((lower.endsWith('.js') || lower.endsWith('.css')) && hasVersionParam) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    } else if (lower.endsWith('.html') || lower.endsWith('.js') || lower.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  };

  app.use(`/${dir}`, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEncoding)) return next();

    let decodedPath = '';
    try {
      decodedPath = decodeURIComponent(req.path || '');
    } catch {
      return next();
    }
    const resolved = path.resolve(dirRoot, '.' + decodedPath);
    if (!resolved.startsWith(dirRoot + path.sep)) return next();

    const lower = resolved.toLowerCase();
    const ext = path.extname(lower);
    const mime = GZIP_EXT_MIME[ext];
    if (!mime) return next();

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return next();
    }
    if (!stat.isFile() || stat.size < 1024) return next();

    const etag = `W/"gz-${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const hasVersion = typeof req.query.v === 'string' && req.query.v.trim().length > 0;
    setAssetCacheHeader(res, lower, hasVersion);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', etag);
    res.setHeader('Content-Type', mime);

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    let cached = gzipAssetCache.get(resolved);
    if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
      try {
        const raw = fs.readFileSync(resolved);
        const gz = zlib.gzipSync(raw, { level: 6 });
        cached = { mtimeMs: stat.mtimeMs, size: stat.size, etag, gz };
        if (gzipAssetCache.size > 160) gzipAssetCache.clear();
        gzipAssetCache.set(resolved, cached);
      } catch {
        return next();
      }
    }

    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(cached.gz.length));
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).end(cached.gz);
  });

  app.use(
    `/${dir}`,
    express.static(dirRoot, {
      setHeaders: (res, filePath) => {
        const lower = filePath.toLowerCase();
        const reqUrl = String((res.req as Request | undefined)?.originalUrl || '');
        const hasVersion = /[?&]v=[^&]+/.test(reqUrl);
        setAssetCacheHeader(res, lower, hasVersion);
      },
    })
  );
}

app.get('/manifest.webmanifest', (_req, res) => {
  res.type('application/manifest+json');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'manifest.webmanifest'));
});

app.get('/sw.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(__dirname, 'sw.js'));
});

app.get('/js/vendor/exceljs.min.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'node_modules', 'exceljs', 'dist', 'exceljs.min.js'));
});

app.get('/js/vendor/docx.min.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'node_modules', 'docx', 'dist', 'index.iife.js'));
});

app.get('/js/vendor/html2canvas.min.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'node_modules', 'html2canvas', 'dist', 'html2canvas.min.js'));
});

app.get('/js/vendor/jspdf.umd.min.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'node_modules', 'jspdf', 'dist', 'jspdf.umd.min.js'));
});

app.get('/firebase-applet-config.json', (_req, res) => {
  const configPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(configPath);
  }
  return res.status(404).type('text/plain').send('Not found');
});

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/media/yt-meta', async (req, res) => {
  const rawVideoId = String(req.query.v || '').trim();
  const rawListId = String(req.query.list || '').trim();
  const videoId = /^[A-Za-z0-9_-]{6,20}$/.test(rawVideoId) ? rawVideoId : '';
  const listId = /^[A-Za-z0-9_-]{6,64}$/.test(rawListId) ? rawListId : '';

  if (!videoId && !listId) {
    return res.status(400).json({ ok: false, error: 'Invalid YouTube ID' });
  }

  const canonicalUrl = videoId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    : `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(oembedUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);
    if (!resp.ok) {
      return res.json({ ok: false, title: '', author: '' });
    }
    const data = await resp.json();
    return res.json({
      ok: true,
      title: String(data?.title || '').trim(),
      author: String(data?.author_name || '').trim(),
    });
  } catch {
    return res.json({ ok: false, title: '', author: '' });
  }
});

// ---------------------------------------------------------------------------
// Secure Email Notification Endpoint (/api/notifications/email)
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const emailRateWindowMs = 10 * 60 * 1000;
const emailRateLimitMax = 30;
const emailRateMap = new Map();

let cachedTransporter: any = null;
let cachedTransporterKey = '';

function escapeHtml(val: any) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeHeaderText(val: any, maxLen = 180) {
  return String(val ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function getSmtpTransporter() {
  const host = String(process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();
  if (!host || !user || !pass) return null;

  const key = `${host}|${port}|${user}`;
  if (cachedTransporter && cachedTransporterKey === key) {
    return cachedTransporter;
  }
  cachedTransporterKey = key;
  cachedTransporter = nodemailer.createTransport({
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure: port === 465,
    auth: { user, pass },
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return cachedTransporter;
}

function extractForwardedHosts(req: any) {
  const hosts = new Set();
  const addHost = (raw: any) => {
    const cleaned = String(raw || '').trim().replace(/^["']|["']$/g, '').toLowerCase();
    if (!cleaned) return;
    hosts.add(cleaned);
    if (cleaned.endsWith(':443')) hosts.add(cleaned.slice(0, -4));
    if (cleaned.endsWith(':80')) hosts.add(cleaned.slice(0, -3));
  };
  String(req.headers['x-forwarded-host'] || '')
    .split(',')
    .forEach(addHost);
  String(req.headers.host || '')
    .split(',')
    .forEach(addHost);
  const forwarded = String(req.headers.forwarded || '');
  if (forwarded) {
    const matches = forwarded.matchAll(/host=([^;,\s]+)/gi);
    for (const m of matches) {
      addHost(m[1]);
    }
  }
  [process.env.PUBLIC_APP_URL, process.env.APP_URL].forEach((u: any) => {
    if (!u) return;
    try {
      addHost(new URL(String(u).trim()).host);
    } catch {
      // ignore invalid env url
    }
  });
  return hosts;
}

function isSameOriginRequest(req: any) {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const allowedHosts = extractForwardedHosts(req);
    return Boolean(originHost && allowedHosts.has(originHost));
  } catch {
    return false;
  }
}

function checkEmailRateLimit(ipKey: any) {
  const now = Date.now();
  const prev = emailRateMap.get(ipKey) || [];
  const fresh = prev.filter((ts: any) => now - ts < emailRateWindowMs);
  if (fresh.length >= emailRateLimitMax) {
    emailRateMap.set(ipKey, fresh);
    return false;
  }
  fresh.push(now);
  emailRateMap.set(ipKey, fresh);
  return true;
}

function resolveRequestOrigin(req: any) {
  const originHdr = String(req.headers.origin || '').trim();
  if (originHdr && isSameOriginRequest(req)) {
    try {
      return new URL(originHdr).origin;
    } catch {
      // fall through
    }
  }
  const xHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (xHost) {
    const protoRaw = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto = protoRaw === 'https' ? 'https' : 'http';
    return `${proto}://${xHost}`;
  }
  for (const envUrl of [process.env.PUBLIC_APP_URL, process.env.APP_URL]) {
    const raw = String(envUrl || '').trim();
    if (!raw) continue;
    try {
      return new URL(raw).origin;
    } catch {
      // ignore invalid env url
    }
  }
  return `http://localhost:${PORT}`;
}

function sanitizeEmailActions(rawActions: any, origin: any) {
  if (!Array.isArray(rawActions) || !origin) return [];
  let expectedHost = '';
  try {
    expectedHost = new URL(origin).host.toLowerCase();
  } catch {
    return [];
  }

  const out: Array<{ label: string; url: string; variant: string }> = [];
  for (const item of rawActions.slice(0, 3)) {
    if (!item || typeof item !== 'object') continue;
    const label = sanitizeHeaderText(item.label || '', 48);
    const rawUrl = String(item.url || '').trim();
    if (!label || !rawUrl || rawUrl.length > 500) continue;

    let resolvedUrl = '';
    try {
      const parsed = rawUrl.startsWith('/')
        ? new URL(rawUrl, origin)
        : new URL(rawUrl);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.host.toLowerCase() === expectedHost
      ) {
        resolvedUrl = parsed.href;
      }
    } catch {
      resolvedUrl = '';
    }
    if (!resolvedUrl) continue;

    const rawVar = String(item.variant || 'primary').toLowerCase();
    const variant = ['approve', 'reject', 'primary', 'neutral'].includes(rawVar) ? rawVar : 'primary';
    out.push({ label, url: resolvedUrl, variant });
  }
  return out;
}

function renderEmailActionsHtml(actions: any[]) {
  if (!actions.length) return '';
  const palette: Record<string, { bg: string; color: string; border: string }> = {
    approve: { bg: '#16a34a', color: '#ffffff', border: '#15803d' },
    reject: { bg: '#dc2626', color: '#ffffff', border: '#b91c1c' },
    primary: { bg: '#1d4ed8', color: '#ffffff', border: '#1e40af' },
    neutral: { bg: '#f1f5f9', color: '#0f172a', border: '#cbd5e1' },
  };
  const buttons = actions
    .map((act: any) => {
      const st = palette[String(act.variant)] || palette.primary;
      return `<a href="${escapeHtml(act.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 18px;border-radius:10px;background:${st.bg};color:${st.color};border:1px solid ${st.border};font-size:13px;font-weight:700;text-decoration:none;letter-spacing:0.01em;">${escapeHtml(act.label)}</a>`;
    })
    .join('');
  return `<div style="margin:16px 0 18px;padding-top:4px;">${buttons}</div>`;
}

const EMAIL_LOGO_CID = 'requisition-logo@requisitionsystem';
const EMAIL_LOGO_ASSET_PATH = path.join(__dirname, 'assets', 'pwa-192x192.png');

function normalizeEmailBrandText(value: any) {
  return String(value || '')
    .replace(/\bLEYTE\s+III\s+ELECTRIC\s+COOPERATIVE,?\s*INC\.?\s*(?:\(\s*LEYECO\s*(?:III|3)\s*\))?/gi, 'Requisition System')
    .replace(/\bLEYECO\s*(?:III|3)\s+Requisition\s+System\b/gi, 'Requisition System')
    .replace(/\bLEYECO\s*(?:III|3)\b/gi, 'Requisition System')
    .replace(/\s*\(\s*FM-PUR-05\s*\)/gi, '')
    .replace(/\bFM-PUR-05\b/gi, 'Requisition Form');
}

function renderNotificationEmailHtml({ title, message, ref = '', stage = '', actions = [], hasLogo = false }: any) {
  const safeTitle = sanitizeHeaderText(normalizeEmailBrandText(title || 'Requisition System Notification'), 160);
  const safeMessage = normalizeEmailBrandText(message).trim().slice(0, 1200);
  const safeRef = sanitizeHeaderText(ref || '', 80);
  const safeStage = sanitizeHeaderText(normalizeEmailBrandText(stage || ''), 80);
  const htmlBody = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:20px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;box-shadow:0 8px 20px rgba(15,23,42,0.06);">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-bottom:12px;">
          <tr>
            ${hasLogo ? `<td style="width:44px;vertical-align:middle;padding-right:10px;"><img src="cid:${EMAIL_LOGO_CID}" alt="Requisition System" width="38" height="38" style="display:block;width:38px;height:38px;object-fit:contain;border:0;outline:none;background:transparent;" /></td>` : ''}
            <td style="vertical-align:middle;">
              <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#d97706;">
                Requisition System
              </div>
            </td>
          </tr>
        </table>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(safeTitle)}</h2>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(safeMessage)}</p>
        ${safeRef || safeStage ? `
        <div style="background:#f1f5f9;border-radius:10px;padding:10px 14px;font-size:13px;color:#334155;margin-bottom:14px;">
          ${safeRef ? `<div><strong>Reference:</strong> ${escapeHtml(safeRef)}</div>` : ''}
          ${safeStage ? `<div><strong>Current Stage:</strong> ${escapeHtml(safeStage)}</div>` : ''}
        </div>` : ''}
        ${renderEmailActionsHtml(actions)}
        <div style="font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px;">
          This is an automated notification from Requisition System.
        </div>
      </div>
    </div>
  `;
  const actionTextLines = actions.length
    ? `\n\nActions:\n${actions.map((a: any) => `- ${a.label}: ${a.url}`).join('\n')}`
    : '';
  const textBody = `${safeTitle}\n\n${safeMessage}${safeRef ? `\nReference: ${safeRef}` : ''}${safeStage ? `\nStage: ${safeStage}` : ''}${actionTextLines}\n\n— Requisition System`;
  return { safeTitle, htmlBody, textBody };
}

let lastSmtpDeliveryDiag: any = null;

function extractEmailFromHeader(val: any) {
  const s = String(val || '').trim();
  const angleMatch = s.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : s).trim().toLowerCase();
  return EMAIL_RE.test(candidate) ? candidate : '';
}

async function deliverEmailBatch(transporter: any, { recipients, title, message, ref = '', stage = '', actions = [], customSubject = '' }: any) {
  const smtpHost = String(process.env.SMTP_HOST || '').trim().toLowerCase();
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const rawFrom = String(process.env.SMTP_FROM || '').trim();
  const rawFromEmail = extractEmailFromHeader(rawFrom);
  const isGmailSmtp = smtpHost.includes('gmail.com');
  const fromMismatchOnGmail = isGmailSmtp && rawFrom && (!rawFromEmail || rawFromEmail !== smtpUser.toLowerCase());
  const fromAddress = sanitizeHeaderText(
    normalizeEmailBrandText(
      fromMismatchOnGmail || !rawFrom
        ? `"Requisition System" <${smtpUser}>`
        : rawFrom
    ),
    200
  );
  const hasLogo = fs.existsSync(EMAIL_LOGO_ASSET_PATH);
  const { safeTitle, htmlBody, textBody } = renderNotificationEmailHtml({ title, message, ref, stage, actions, hasLogo });
  const subject = sanitizeHeaderText(normalizeEmailBrandText(customSubject || `[Requisition System] ${safeTitle}`), 180);
  const mailOptions: any = {
    from: fromAddress,
    replyTo: smtpUser || undefined,
    to: recipients.join(', '),
    subject,
    text: textBody,
    html: htmlBody,
    headers: {
      'X-Auto-Response-Suppress': 'All',
    },
  };
  if (hasLogo) {
    mailOptions.attachments = [
      {
        filename: 'requisition-logo.png',
        path: EMAIL_LOGO_ASSET_PATH,
        cid: EMAIL_LOGO_CID,
        contentDisposition: 'inline',
      },
    ];
  }
  const info = await transporter.sendMail(mailOptions);
  const acceptedCount = Array.isArray(info?.accepted) ? info.accepted.length : 0;
  const rejectedCount = Array.isArray(info?.rejected) ? info.rejected.length : 0;
  const responseStr = String(info?.response || '').slice(0, 120);
  lastSmtpDeliveryDiag = {
    ok: acceptedCount > 0 && rejectedCount === 0,
    acceptedCount,
    rejectedCount,
    response: responseStr,
    messageId: info?.messageId ? String(info.messageId).slice(0, 80) : null,
    at: dbNowIso(),
  };
  if (acceptedCount === 0 || rejectedCount > 0) {
    throw new Error(`SMTP rejected recipients (accepted=${acceptedCount}, rejected=${rejectedCount}, response=${responseStr})`);
  }
  return info;
}

app.get('/api/notifications/email/status', async (req, res) => {
  const host = String(process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || '').trim();
  const rawFrom = String(process.env.SMTP_FROM || '').trim();
  const rawFromEmail = extractEmailFromHeader(rawFrom);
  const transporter = getSmtpTransporter();
  const configured = Boolean(transporter);
  const payload: any = {
    configured,
    host: host || null,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    userHint: user ? user.replace(/(^.{2}).*(@.*$)/, '$1***$2') : null,
    hasCustomFrom: Boolean(rawFrom),
    fromMatchesUser: !rawFrom || rawFromEmail === user.toLowerCase(),
    lastDelivery: lastSmtpDeliveryDiag,
  };
  if (configured && String(req.query?.verify || '') === '1') {
    try {
      await transporter.verify();
      payload.verified = true;
    } catch (err: any) {
      payload.verified = false;
      payload.errorCode = String(err?.code || 'SMTP_VERIFY_FAILED');
    }
  }
  res.status(200).json(payload);
});

app.post('/api/notifications/email', async (req, res) => {
  if (req.headers['x-requested-with'] !== 'LeyecoApp' || !isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }

  const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
  if (!checkEmailRateLimit(clientIp)) {
    return res.status(429).json({ success: false, error: 'Too many notification emails sent. Please wait a moment.' });
  }

  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const rawRecipients = Array.isArray(body.to) ? body.to : body.to ? [body.to] : [];
  const recipients = Array.from(
    new Set(
      rawRecipients
        .map((e: any) => String(e || '').trim().toLowerCase())
        .filter((e: any) => e.length <= 200 && !/[\r\n,;]/.test(e) && EMAIL_RE.test(e))
    )
  ).slice(0, 10);

  const title = sanitizeHeaderText(body.title || 'Requisition System Notification', 160);
  const message = String(body.message || '').trim().slice(0, 1200);
  const ref = sanitizeHeaderText(body.ref || '', 80);
  const stage = sanitizeHeaderText(body.stage || '', 80);
  const origin = resolveRequestOrigin(req);
  const actions: any[] = sanitizeEmailActions(body.actions, origin);

  if (!recipients.length || !message) {
    return res.status(400).json({ success: false, error: 'Valid recipient email(s) and message are required.' });
  }

  const transporter = getSmtpTransporter();
  if (!transporter) {
    return res.status(200).json({
      success: false,
      configured: false,
      message: 'SMTP email settings are not configured yet on the server.',
    });
  }

  try {
    await deliverEmailBatch(transporter, { recipients, title, message, ref, stage, actions });
    return res.status(200).json({ success: true, configured: true, sentToCount: recipients.length });
  } catch (err: any) {
    console.error('SMTP email send failed:', err && err.message ? err.message : err);
    return res.status(502).json({ success: false, configured: true, error: 'Failed to deliver notification email.' });
  }
});

app.post('/api/procurement/dispatch-po-email', async (req, res) => {
  if (req.headers['x-requested-with'] !== 'LeyecoApp' || !isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
  if (!checkEmailRateLimit(clientIp)) {
    return res.status(429).json({ success: false, error: 'Too many PO emails sent. Please wait a moment.' });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const rawEmail = String(body.supplierEmail || body.to || '').trim().toLowerCase();
  if (!rawEmail || rawEmail.length > 200 || /[\r\n,;]/.test(rawEmail) || !EMAIL_RE.test(rawEmail)) {
    return res.status(400).json({ success: false, error: 'Please provide a valid supplier email address.' });
  }
  const poNo = sanitizeHeaderText(body.poNo || 'PO', 60);
  const reqNo = sanitizeHeaderText(body.reqNo || '', 60);
  const supplier = sanitizeHeaderText(body.supplier || 'Valued Supplier', 180);
  const deliveryPlace = sanitizeHeaderText(
    body.deliveryPlace || 'Main Office',
    240
  );
  const amountNum = Number(body.amount || 0);
  const amountText = Number.isFinite(amountNum) && amountNum > 0
    ? `PHP ${amountNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '';
  const title = `Purchase Order Issued: ${poNo}${reqNo ? ` (${reqNo})` : ''}`;
  const messageLines = [
    `Dear ${supplier},`,
    `Requisition System has issued Purchase Order ${poNo}${reqNo ? ` for Requisition ${reqNo}` : ''}.`,
    amountText ? `Total Amount: ${amountText}.` : '',
    `Delivery Location: ${deliveryPlace}.`,
    'Please acknowledge receipt and confirm your delivery schedule.',
  ].filter(Boolean);

  const transporter = getSmtpTransporter();
  if (!transporter) {
    return res.status(200).json({
      success: false,
      configured: false,
      message: 'SMTP email settings are not configured yet on the server.',
    });
  }
  try {
    await deliverEmailBatch(transporter, {
      recipients: [rawEmail],
      title,
      message: messageLines.join('\n'),
      ref: poNo,
      stage: 'PO Issued',
      actions: [],
    });
    return res.status(200).json({
      success: true,
      configured: true,
      sentTo: rawEmail,
      poNo,
      message: `Purchase Order ${poNo} emailed to ${rawEmail}.`,
    });
  } catch (err: any) {
    console.error('PO SMTP email send failed:', err && err.message ? err.message : err);
    return res.status(502).json({ success: false, configured: true, error: 'Failed to dispatch Purchase Order email.' });
  }
});

// ---------------------------------------------------------------------------
// Persistent Account Database (/api/db/*) — Strictly Separated from localStorage
// ---------------------------------------------------------------------------
const SESSION_COOKIE_NAME = 'leyeco_sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const dbLargeJsonParser = express.json({ limit: '256kb' });
const dbWorkflowJsonParser = express.json({ limit: '2mb' });

const ALLOWED_PRIMARY_ROLES = new Set([
  '',
  'Requestor',
  'Department Head',
  'Warehouse Head',
  'Warehouse Section Head',
  'Budget Officer',
  'Auditor',
  'Internal Auditor',
  'General Manager',
  'BAC Member',
  'BAC Member 2',
  'BAC Vice-Chairperson',
  'BAC Vice -Chairperson',
  'BAC Chairperson',
  'BAC Secretary',
  'Supplier',
  'Admin',
]);

const ALLOWED_SECONDARY_ROLES = new Set(
  Array.from(ALLOWED_PRIMARY_ROLES).filter((r) => r && r.toLowerCase() !== 'admin')
);

function dbNowIso() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function dbDisplayNow() {
  return new Date().toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const loadAccountsDb = loadAccountsDbPg;
const saveAccountsDb = saveAccountsDbPg;
const loadWorkflowDb = loadWorkflowDbPg;
const saveWorkflowDb = saveWorkflowDbPg;

function matchesDbRoleAlias(targetRole: any, actorRole: any) {
  const nRole = String(targetRole || '').trim().toLowerCase();
  const r = String(actorRole || '').trim().toLowerCase();
  if (!nRole || !r) return false;
  if (nRole === r) return true;
  if ((r === 'warehouse head' || r === 'warehouse section head') && (nRole === 'warehouse head' || nRole === 'warehouse section head')) {
    return true;
  }
  if ((r === 'auditor' || r === 'internal auditor') && (nRole === 'auditor' || nRole === 'internal auditor')) {
    return true;
  }
  if (
    (r === 'bac secretary' || r === 'bac_secretary') &&
    (nRole === 'bac secretary' || nRole === 'bac_secretary')
  ) {
    return true;
  }
  if (r.includes('bac') && nRole.includes('bac')) return true;
  return false;
}

function isActorApproverOrAdmin(actor: any) {
  if (!actor) return false;
  const check = (val: any) => {
    const r = String(val || '').trim().toLowerCase();
    if (!r) return false;
    return r !== 'requestor';
  };
  return check(actor.role) || check(actor.secondary_role);
}

function upsertWorkflowList(list: any[], item: any, keyFn: (x: any) => any, limitCount = 200) {
  if (!item || typeof item !== 'object') return list;
  const key = String(keyFn(item) || '').trim();
  if (!key) return list;
  const idx = list.findIndex((x: any) => String(keyFn(x) || '').trim() === key);
  if (idx >= 0) {
    list[idx] = Object.assign({}, list[idx], item);
  } else {
    list.unshift(item);
  }
  return list.slice(0, limitCount);
}

function addDbUserNotification(db: any, { targetUid = '', targetEmail = '', targetRole = 'User', title = '', message = '', type = 'info', ref = '' }: any = {}) {
  if (!db || !title || !message) return null;
  if (!Array.isArray(db.notifications)) db.notifications = [];
  const cleanEmail = String(targetEmail || '').trim().toLowerCase();
  const cleanUid = String(targetUid || '').trim();
  const cleanTitle = String(title || '').trim().slice(0, 160);
  const cleanTitleLower = cleanTitle.toLowerCase();
  const isWelcomeNotif =
    cleanTitleLower.startsWith('welcome to requisition system') ||
    cleanTitleLower.startsWith('welcome to leyeco') ||
    cleanTitleLower.startsWith('welcome back');
  if (cleanTitleLower.includes('account activated') || isWelcomeNotif) {
    // Keep one fresh Account Activated or Welcome notification per target user so duplicates never pile up
    db.notifications = db.notifications.filter((existing: any) => {
      const exTitleLower = String(existing?.title || '').trim().toLowerCase();
      const sameCategory = cleanTitleLower.includes('account activated')
        ? exTitleLower.includes('account activated')
        : exTitleLower.startsWith('welcome to requisition system') ||
          exTitleLower.startsWith('welcome to leyeco') ||
          exTitleLower.startsWith('welcome back');
      if (!existing || !sameCategory) return true;
      const exEmail = String(existing.targetEmail || existing.ref || '').trim().toLowerCase();
      const exUid = String(existing.targetUid || '').trim();
      if (cleanUid && exUid && exUid === cleanUid) return false;
      if (cleanEmail && exEmail && exEmail === cleanEmail) return false;
      return true;
    });
  }
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    targetRole: String(targetRole || 'User').slice(0, 60),
    targetUid: cleanUid.slice(0, 128),
    targetEmail: cleanEmail.slice(0, 200),
    title: cleanTitle,
    message: String(message || '').trim().slice(0, 600),
    type: String(type || 'info').slice(0, 32),
    ref: String(ref || cleanEmail || '').trim().slice(0, 120),
    timestamp: dbDisplayNow(),
    read: false,
    readAt: null,
    created_at: dbNowIso(),
  };
  db.notifications.unshift(entry);
  db.notifications = db.notifications.slice(0, 300);
  return entry;
}

function isDbNotificationOwnedByActor(notif: any, actor: any) {
  if (!notif || !actor) return false;
  const actorUid = String(actor.uid || '').trim();
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorRole = String(actor.role || '').trim().toLowerCase();
  const actorSecRole = String(actor.secondary_role || '').trim().toLowerCase();
  const isActorAdmin = actorRole === 'admin' || actorRole === 'super_admin';

  const nUid = String(notif.targetUid || '').trim();
  const nEmail = String(notif.targetEmail || '').trim().toLowerCase();
  const nRef = String(notif.ref || '').trim().toLowerCase();
  const nRole = String(notif.targetRole || '').trim().toLowerCase();
  const nTitle = String(notif.title || '').trim().toLowerCase();

  // Strictly match direct user ownership first
  if (nUid) {
    return Boolean(actorUid && nUid === actorUid) || Boolean(nEmail && actorEmail && nEmail === actorEmail);
  }
  if (nEmail) {
    return Boolean(actorEmail && nEmail === actorEmail);
  }
  if (nRole === 'user' || nTitle.includes('account activated') || nTitle.includes('account approved')) {
    return Boolean(actorEmail && nRef && nRef === actorEmail);
  }

  // Admin alerts
  if (nRole === 'admin') return isActorAdmin;
  if (nRole === 'all') return true;
  if (matchesDbRoleAlias(nRole, actorRole) || matchesDbRoleAlias(nRole, actorSecRole)) return true;
  return false;
}

function appendDbLoginHistory(db: any, entry: any = {}) {
  if (!db) return;
  if (!Array.isArray(db.loginHistory)) db.loginHistory = [];
  db.loginHistory.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    full_name: String(entry.full_name || 'Staff User').slice(0, 120),
    email: String(entry.email || '').trim().toLowerCase().slice(0, 200),
    role: String(entry.role || '').slice(0, 60),
    department: String(entry.department || '').slice(0, 120),
    method: String(entry.method || 'Credentials').slice(0, 60),
    status: String(entry.status || 'Success').slice(0, 40),
    timestamp: String(entry.timestamp || dbDisplayNow()).slice(0, 64),
    created_at: dbNowIso(),
  });
  db.loginHistory = db.loginHistory.slice(0, 300);
}

const BOOTSTRAP_ADMIN_EMAIL = String(process.env.BOOTSTRAP_ADMIN_EMAIL || 'jaspernarido75@gmail.com')
  .trim()
  .toLowerCase();

function getActiveDbAdmins(db: any) {
  return (db?.users || []).filter(
    (u: any) =>
      u &&
      String(u.status || '').toLowerCase() === 'active' &&
      (String(u.role || '').toLowerCase() === 'admin' || String(u.role || '').toLowerCase() === 'super_admin')
  );
}

function hasDatabaseAdmin(db: any) {
  return getActiveDbAdmins(db).length > 0;
}

function getAdminNotificationEmails(db: any) {
  const set = new Set();
  const addEmail = (raw: any) => {
    const cleaned = String(raw || '').trim().toLowerCase();
    if (cleaned && cleaned.length <= 200 && !/[\r\n,;]/.test(cleaned) && EMAIL_RE.test(cleaned)) {
      set.add(cleaned);
    }
  };
  getActiveDbAdmins(db).forEach((a: any) => addEmail(a.email));
  String(process.env.ADMIN_NOTIFICATION_EMAIL || '')
    .split(/[,;\s]+/)
    .forEach(addEmail);
  // Always ensure the configured bootstrap Admin receives registration alerts even on fresh containers or Google-only Admin sessions
  if (BOOTSTRAP_ADMIN_EMAIL) {
    addEmail(BOOTSTRAP_ADMIN_EMAIL);
  }
  return Array.from(set);
}

function hashDbPassword(password: any) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password || ''), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyDbPassword(account: any, password: any) {
  const stored = String(account?.password_hash || '');
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    try {
      const expected = Buffer.from(parts[2], 'hex');
      const actual = crypto.scryptSync(String(password || ''), parts[1], expected.length);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }
  if (stored.startsWith('sha256$v1$')) {
    const material = `${String(account.email || '').trim().toLowerCase()}:${String(password || '')}:LEYECO3-REQUISITION-AUTH-V1`;
    const digest = `sha256$v1$${crypto.createHash('sha256').update(material).digest('hex')}`;
    const bufA = Buffer.from(stored, 'utf8');
    const bufB = Buffer.from(digest, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  }
  return false;
}

function sanitizeDbUser(u: any) {
  if (!u || typeof u !== 'object') return null;
  const roles = Array.isArray(u.roles) && u.roles.length
    ? u.roles.map((r: unknown) => String(r || '').trim()).filter(Boolean)
    : [u.role, u.secondary_role].map((r: unknown) => String(r || '').trim()).filter(Boolean);
  const resolvedFullName = String(u.full_name || u.fullName || u.name || '').trim();
  return {
    id: Number(u.id),
    uid: u.uid || null,
    full_name: resolvedFullName,
    fullName: resolvedFullName,
    email: u.email || '',
    email_verified: u.email_verified !== false,
    department: u.department || '',
    gender: u.gender === 'female' ? 'female' : 'male',
    role: u.role || '',
    secondary_role: u.secondary_role || '',
    roles,
    status: u.status || 'pending',
    avatarDataUrl: u.avatar_url || null,
    avatar_url: u.avatar_url || null,
    created_at: u.created_at || '',
    updated_at: u.updated_at || u.created_at || '',
    reviewed_via: u.reviewed_via || null,
    last_login_at: u.last_login_at || null,
    dbBacked: true,
  };
}

function roleRedirectForDb(role: any) {
  const r = String(role || '').trim().toLowerCase();
  switch (r) {
    case 'admin':
    case 'super_admin':
      return '../admin/dashboard.html';
    case 'department head':
    case 'depthead':
    case 'approver':
      return '../approvals/dept_head.html';
    case 'warehouse head':
    case 'warehouse section head':
    case 'warehousecheck':
      return '../approvals/warehouse_check.html';
    case 'budget officer':
    case 'budget':
      return '../approvals/budget_officer.html';
    case 'internal auditor':
    case 'auditor':
      return '../approvals/auditor.html';
    case 'general manager':
    case 'gm':
      return '../approvals/general_manager.html';
    case 'bac':
    case 'bac member':
    case 'bac member 2':
    case 'bac vice-chairperson':
    case 'bac vice -chairperson':
    case 'bac chairperson':
      return '../bac/abstract.html';
    case 'supplier':
      return '../supplier/dashboard.html';
    case 'bac secretary':
    case 'bac_secretary':
      return '../bac/canvassing.html';
    default:
      return '../requestor/dashboard.html';
  }
}

function parseCookies(req: any): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = String(req.headers?.cookie || '');
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx <= 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function pruneExpiredSessions(db: any) {
  const now = Date.now();
  const entries = Object.entries(db.sessions || {}).filter(
    ([, sess]: [string, any]) => sess && Number(sess.expiresAt) > now
  );
  db.sessions = Object.fromEntries(entries.slice(-100));
}

function buildSessionCookieString(req: any, value: any, maxAgeSec: any) {
  const isHttps =
    Boolean(req?.secure) ||
    String(req?.headers?.['x-forwarded-proto'] || '')
      .toLowerCase()
      .includes('https');
  const sameSitePart = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; Path=/; ${sameSitePart}; Max-Age=${maxAgeSec}`;
}

function issueSessionCookie(req: any, res: any, db: any, user: any) {
  pruneExpiredSessions(db);
  const sid = crypto.randomBytes(24).toString('hex');
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const resolvedUid =
    String(user.uid || '').trim() ||
    (cleanEmail ? `local_${crypto.createHash('sha256').update(cleanEmail).digest('hex').slice(0, 20)}` : '');
  if (resolvedUid && !user.uid) {
    user.uid = resolvedUid;
  }
  db.sessions[sid] = {
    userId: Number(user.id),
    uid: resolvedUid,
    email: cleanEmail,
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  res.setHeader('Set-Cookie', buildSessionCookieString(req, sid, Math.floor(SESSION_TTL_MS / 1000)));
}

async function clearSessionCookie(req: Request, res: Response, db: LegacyAccountsDb) {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (sid && db?.sessions && db.sessions[sid]) {
    delete db.sessions[sid];
    await await saveAccountsDb(db);
  }
  res.setHeader('Set-Cookie', buildSessionCookieString(req, '', 0));
}

function resolveDbSessionUser(req: any, db: any) {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid || !db?.sessions?.[sid]) return null;
  const sess = db.sessions[sid];
  if (!sess || Number(sess.expiresAt) <= Date.now()) {
    delete db.sessions[sid];
    return null;
  }
  const user = (db.users || []).find((u: any) => Number(u.id) === Number(sess.userId));
  if (!user || String(user.status || '').toLowerCase() !== 'active') return null;
  return user;
}

app.get("/api/health", (_req, res) => {
  res.status(200).json({ ok: true, port: PORT, uptime: process.uptime() });
});

app.get('/api/db/events', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }
  const roleLower = String(actor.role || '').toLowerCase();
  const isAdmin = roleLower === 'admin' || roleLower === 'super_admin';

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseAdminClients.delete(res);
    }
  }, 25000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  sseAdminClients.set(res, {
    timer: heartbeat,
    isAdmin,
    uid: String(actor.uid || ''),
    email: String(actor.email || '').toLowerCase(),
    role: String(actor.role || ''),
    secondaryRole: String(actor.secondary_role || ''),
  });
  try {
    res.write(`retry: 3000\nevent: connected\ndata: ${JSON.stringify({ ok: true, isAdmin, at: Date.now() })}\n\n`);
  } catch {
    clearInterval(heartbeat);
    sseAdminClients.delete(res);
    return;
  }

  req.on('close', () => {
    clearInterval(heartbeat);
    sseAdminClients.delete(res);
  });
});

app.get('/api/db/notifications', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }
  const list = (db.notifications || []).filter((n: any) => isDbNotificationOwnedByActor(n, actor)).slice(0, 50);
  return res.status(200).json({ success: true, notifications: list });
});

app.post('/api/db/notifications/read', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const targetId = body.id !== undefined && body.id !== null ? Number(body.id) : null;
  const markAll = Boolean(body.all);
  const nowText = dbDisplayNow();
  let changed = false;
  (db.notifications || []).forEach((n: any) => {
    if (!isDbNotificationOwnedByActor(n, actor)) return;
    if (markAll || (targetId !== null && Number(n.id) === targetId)) {
      if (!n.read) {
        n.read = true;
        n.readAt = nowText;
        changed = true;
      }
    }
  });
  if (changed) await saveAccountsDb(db);
  const list = (db.notifications || []).filter((n: any) => isDbNotificationOwnedByActor(n, actor)).slice(0, 50);
  return res.status(200).json({ success: true, notifications: list });
});

app.post('/api/db/notifications/clear-read', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }
  const before = (db.notifications || []).length;
  db.notifications = (db.notifications || []).filter((n: any) => {
    if (!n.read) return true;
    return !isDbNotificationOwnedByActor(n, actor);
  });
  if (db.notifications.length !== before) await saveAccountsDb(db);
  const list = (db.notifications || []).filter((n: any) => isDbNotificationOwnedByActor(n, actor)).slice(0, 50);
  return res.status(200).json({ success: true, notifications: list });
});

app.get('/api/db/workflow/state', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }

  const wf = await loadWorkflowDb();
  const actorRoleLower = String(actor.role || '').trim().toLowerCase();
  const isAdmin = actorRoleLower === 'admin' || actorRoleLower === 'super_admin';
  const canViewAllWorkflow = isAdmin || isActorApproverOrAdmin(actor);
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorUid = String(actor.uid || '').trim();
  const actorId = Number(actor.id) || 0;

  const isOwnRequisition = (r: any) => {
    if (!r) return false;
    if (actorUid && r.ownerUid && String(r.ownerUid) === actorUid) return true;
    if (actorId && r.created_by_id && Number(r.created_by_id) === actorId) return true;
    if (actorEmail && r.requestor_email && String(r.requestor_email).trim().toLowerCase() === actorEmail) return true;
    return false;
  };

  const requisitions = canViewAllWorkflow
    ? wf.requisitions
    : wf.requisitions.filter(isOwnRequisition);
  const ownReqNos = new Set(requisitions.map((r) => String(r?.rf_control_no || '').trim().toUpperCase()).filter(Boolean));
  const isOwnLinkedDoc = (doc: any) => {
    if (!doc) return false;
    if (canViewAllWorkflow) return true;
    if (actorUid && (doc.reqOwnerUid === actorUid || doc.ownerUid === actorUid)) return true;
    const rn = String(doc.reqNo || '').trim().toUpperCase();
    return Boolean(rn && ownReqNos.has(rn));
  };

  const aocs = canViewAllWorkflow ? wf.aocs : wf.aocs.filter(isOwnLinkedDoc);
  const purchaseOrders = canViewAllWorkflow ? wf.purchaseOrders : wf.purchaseOrders.filter(isOwnLinkedDoc);
  const changeRequests = isAdmin
    ? wf.changeRequests
    : wf.changeRequests.filter((cr: any) => {
        if (!cr) return false;
        if (actorUid && cr.ownerUid && String(cr.ownerUid) === actorUid) return true;
        const crEmail = String(cr.ownerEmail || cr.email || '').trim().toLowerCase();
        if (actorEmail && crEmail && crEmail === actorEmail) return true;
        return matchesDbRoleAlias(cr.roleKey || cr.role, actor.role) || matchesDbRoleAlias(cr.roleKey || cr.role, actor.secondary_role);
      });
  const sigHistory = isAdmin
    ? wf.sigHistory
    : wf.sigHistory.filter((sh: any) => {
        if (!sh) return false;
        if (actorUid && sh.ownerUid && String(sh.ownerUid) === actorUid) return true;
        const shEmail = String(sh.ownerEmail || sh.email || '').trim().toLowerCase();
        if (actorEmail && shEmail && shEmail === actorEmail) return true;
        return matchesDbRoleAlias(sh.roleKey || sh.role, actor.role) || matchesDbRoleAlias(sh.roleKey || sh.role, actor.secondary_role);
      });

  const scopedUserSignatures = isAdmin
    ? wf.userSignatures
    : actorEmail && wf.userSignatures[actorEmail]
      ? { [actorEmail]: wf.userSignatures[actorEmail] }
      : {};

  const notifications = (db.notifications || [])
    .filter((n: any) => isDbNotificationOwnedByActor(n, actor))
    .slice(0, 60);

  return res.status(200).json({
    success: true,
    requisitions,
    aocs,
    purchaseOrders,
    changeRequests,
    sigHistory,
    profiles: wf.profiles || {},
    userSignatures: scopedUserSignatures,
    notifications,
    updatedAt: wf.updatedAt || '',
  });
});

app.post('/api/db/workflow/sync', dbWorkflowJsonParser, async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, error: 'Sign in required.' });
  }

  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const wf = await loadWorkflowDb();
  const actorUid = String(actor.uid || '').trim();
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorId = Number(actor.id) || 0;
  let wfChanged = false;
  let notifChanged = false;
  let pendingSigRequestForAdminEmail = null;

  const stampAndUpsertReq = (r: any) => {
    if (!r || typeof r !== 'object' || !r.rf_control_no) return;
    const copy = Object.assign({}, r);
    if (!copy.ownerUid && actorUid && String(body.action || '').includes('create')) copy.ownerUid = actorUid;
    if (!copy.created_by_id && actorId && String(body.action || '').includes('create')) copy.created_by_id = actorId;
    if (!copy.requestor_email && actorEmail && String(body.action || '').includes('create')) copy.requestor_email = actorEmail;
    wf.requisitions = upsertWorkflowList(wf.requisitions, copy, (x: any) => x?.reqId || x?.id || x?.rf_control_no, 200);
    wf.requisitions.sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
    wfChanged = true;
  };

  if (body.requisition) stampAndUpsertReq(body.requisition);
  if (Array.isArray(body.requisitions)) body.requisitions.forEach(stampAndUpsertReq);

  if (body.aoc && typeof body.aoc === 'object') {
    wf.aocs = upsertWorkflowList(wf.aocs, body.aoc, (x: any) => x?.reqNo || x?.id, 200);
    wfChanged = true;
  }
  if (body.purchaseOrder && typeof body.purchaseOrder === 'object') {
    wf.purchaseOrders = upsertWorkflowList(wf.purchaseOrders, body.purchaseOrder, (x: any) => x?.reqNo || x?.id, 200);
    wfChanged = true;
  }
  if (body.changeRequest && typeof body.changeRequest === 'object') {
    const cr = Object.assign({}, body.changeRequest);
    if (!cr.ownerUid && actorUid) cr.ownerUid = actorUid;
    const resolvedCrEmail = String(cr.ownerEmail || cr.email || actorEmail || '').trim().toLowerCase();
    if (resolvedCrEmail) {
      cr.email = resolvedCrEmail;
      cr.ownerEmail = resolvedCrEmail;
    }
    if (!cr.currentSignature && resolvedCrEmail && wf.userSignatures[resolvedCrEmail]?.specimenSignature) {
      cr.currentSignature = wf.userSignatures[resolvedCrEmail].specimenSignature;
    }
    const existingCr = wf.changeRequests.find((x: any) => String(x?.id || '') === String(cr.id || ''));
    const isNewSigChangeReq =
      String(body.action || '').toLowerCase() === 'signature_change_requested' &&
      String(cr.status || 'pending').toLowerCase() === 'pending' &&
      (!existingCr || !existingCr.adminEmailDispatched);
    if (isNewSigChangeReq) {
      cr.adminEmailDispatched = true;
      pendingSigRequestForAdminEmail = cr;
    }
    wf.changeRequests = upsertWorkflowList(wf.changeRequests, cr, (x: any) => x?.id, 150);
    wfChanged = true;
  }
  if (body.sigHistoryEntry && typeof body.sigHistoryEntry === 'object') {
    const sh = Object.assign({}, body.sigHistoryEntry);
    const isAdminAct = String(actor?.role || '').toLowerCase() === 'admin';
    const fallbackUid =
      body.changeRequest?.ownerUid ||
      body.userSignature?.uid ||
      (!isAdminAct ? actorUid : '');
    const fallbackEmail =
      body.changeRequest?.ownerEmail ||
      body.changeRequest?.email ||
      body.userSignature?.email ||
      (!isAdminAct ? actorEmail : '');
    if (!sh.ownerUid && fallbackUid) sh.ownerUid = fallbackUid;
    const resolvedShEmail = String(sh.ownerEmail || sh.email || fallbackEmail || '').trim().toLowerCase();
    if (resolvedShEmail) {
      sh.email = resolvedShEmail;
      sh.ownerEmail = resolvedShEmail;
    }
    if (sh.status === 'Active') {
      wf.sigHistory.forEach((existingH: any) => {
        if (!existingH || existingH.status !== 'Active') return;
        if (String(existingH.id || '') === String(sh.id || '')) return;
        const exEmail = String(existingH.ownerEmail || existingH.email || '').trim().toLowerCase();
        const sameUid = Boolean(sh.ownerUid && existingH.ownerUid && String(existingH.ownerUid) === String(sh.ownerUid));
        const sameEmail = Boolean(resolvedShEmail && exEmail && exEmail === resolvedShEmail);
        const sameRole = Boolean(!sameUid && !exEmail && sh.roleKey && existingH.roleKey === sh.roleKey);
        if (sameUid || sameEmail || sameRole) {
          existingH.status = 'Archived';
        }
      });
    }
    wf.sigHistory = upsertWorkflowList(wf.sigHistory, sh, (x: any) => x?.id, 200);
    wfChanged = true;
  }
  if (body.profile && typeof body.profile === 'object' && body.profileKey) {
    wf.profiles[String(body.profileKey)] = Object.assign({}, wf.profiles[String(body.profileKey)] || {}, body.profile);
    wfChanged = true;
  }
  if (body.userSignature && typeof body.userSignature === 'object') {
    const sigEmail = String(body.userSignature.email || actorEmail).trim().toLowerCase();
    if (sigEmail) {
      wf.userSignatures[sigEmail] = Object.assign({}, wf.userSignatures[sigEmail] || {}, body.userSignature, {
        email: sigEmail,
      });
      wfChanged = true;
    }
  }

  if (Array.isArray(body.notifications)) {
    if (!Array.isArray(db.notifications)) db.notifications = [];
    const seenIds = new Set(db.notifications.map((n: any) => String(n?.id || '')));
    body.notifications.forEach((item: any) => {
      if (!item || !item.title || !item.message) return;
      const nid = String(item.id || Date.now());
      if (seenIds.has(nid)) return;
      seenIds.add(nid);
      db.notifications.unshift({
        id: Number(item.id) || Date.now(),
        targetRole: String(item.targetRole || 'All').slice(0, 60),
        targetUid: String(item.targetUid || '').slice(0, 128),
        targetEmail: String(item.targetEmail || '').trim().toLowerCase().slice(0, 200),
        title: String(item.title || '').trim().slice(0, 160),
        message: String(item.message || '').trim().slice(0, 600),
        type: String(item.type || 'info').slice(0, 32),
        ref: String(item.ref || '').trim().slice(0, 120),
        timestamp: String(item.timestamp || dbDisplayNow()).slice(0, 64),
        read: false,
        readAt: null,
        created_at: dbNowIso(),
      });
      notifChanged = true;
    });
    if (notifChanged) {
      db.notifications = db.notifications.slice(0, 300);
      await saveAccountsDb(db);
    }
  }

  if (wfChanged) {
    await saveWorkflowDb(wf);
  }

  let emailNotified = false;
  if (pendingSigRequestForAdminEmail) {
    const adminEmails = getAdminNotificationEmails(db);
    if (adminEmails.length) {
      const cr = pendingSigRequestForAdminEmail;
      const reqIdStr = String(cr.id || '');
      const acceptToken = createSigEmailActionToken(reqIdStr, 'accept');
      const rejectToken = createSigEmailActionToken(reqIdStr, 'reject');
      const roleDisp = String(cr.role || cr.roleKey || 'Staff').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head');
      const mailRes = await sendServerNotificationEmail(req, {
        to: adminEmails,
        title: 'Signature Change Request',
        customSubject: `[Requisition System] Signature Change Request — ${cr.approverName || cr.ownerEmail || 'Staff'}`,
        message: `${cr.approverName || actor.full_name || 'Staff User'} (${cr.ownerEmail || actorEmail || '-'}) requested a signature update${cr.proposedName ? ` with proposed name "${cr.proposedName}"` : ''}. Role: ${roleDisp}${cr.department ? ` • ${cr.department}` : ''}. Reason: ${cr.reason || 'Signature update requested.'}`,
        ref: `SIG-${reqIdStr}`,
        stage: 'Admin Signature Review',
        actions: [
          {
            label: '✓ Review & Accept',
            url: `/api/db/admin/sig-email-decision?t=${encodeURIComponent(acceptToken)}`,
            variant: 'approve',
          },
          {
            label: '✕ Review & Reject',
            url: `/api/db/admin/sig-email-decision?t=${encodeURIComponent(rejectToken)}`,
            variant: 'reject',
          },
          {
            label: 'Open Signature Registry',
            url: '/html/admin/dashboard.html?view=sig-requests',
            variant: 'neutral',
          },
        ],
      }).catch(() => ({ sent: false }));
      emailNotified = Boolean(mailRes?.sent);
    }
  }

  if (wfChanged || notifChanged) {
    broadcastWorkflowEvent('workflow_changed', {
      reason: String(body.action || 'update'),
      ref: String(body.ref || body.requisition?.rf_control_no || body.changeRequest?.id || ''),
      actorEmail,
      ownerEmail: String(body.changeRequest?.ownerEmail || body.changeRequest?.email || actorEmail || ''),
      approverName: String(body.changeRequest?.approverName || actor.full_name || ''),
      emailNotified,
    });
  }

  return res.status(200).json({ success: true, synced: Boolean(wfChanged || notifChanged), emailNotified });
});

async function sendServerNotificationEmail(req: any, { to, title, message, ref = '', stage = '', actions = [], customSubject = '' }: any) {
  const transporter = getSmtpTransporter();
  if (!transporter) return { sent: false, configured: false };
  const recipients = Array.from(
    new Set(
      (Array.isArray(to) ? to : to ? [to] : [])
        .map((e: any) => String(e || '').trim().toLowerCase())
        .filter((e: any) => e.length <= 200 && !/[\r\n,;]/.test(e) && EMAIL_RE.test(e))
    )
  ).slice(0, 10);
  if (!recipients.length || !message) return { sent: false, configured: true };
  const safeActions = sanitizeEmailActions(actions, resolveRequestOrigin(req));
  try {
    await deliverEmailBatch(transporter, { recipients, title, message, ref, stage, actions: safeActions, customSubject });
    return { sent: true, configured: true };
  } catch (err: any) {
    console.error('Server notification email failed:', err?.code || '', err?.message || err);
    return { sent: false, configured: true, errorCode: String(err?.code || 'SMTP_ERROR') };
  }
}

function loadFirebaseConfigFromDisk() {
  return {
    apiKey: String(firebaseProjectConfig?.apiKey || process.env.FIREBASE_API_KEY || "").trim(),
    projectId: String(firebaseProjectConfig?.projectId || "").trim(),
    databaseId: "(default)",
  };
}
function getFirebaseWebApiKey() {
  return loadFirebaseConfigFromDisk().apiKey;
}
async function verifyFirebaseIdToken(idToken: unknown) {
  const token = String(idToken || "").trim();
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded?.uid && decoded?.email && decoded?.email_verified !== false) {
      return {
        uid: String(decoded.uid).trim(),
        email: String(decoded.email).trim().toLowerCase(),
        displayName: String(decoded.name || "").trim(),
        photoUrl: String(decoded.picture || "").trim(),
        emailVerified: true,
      };
    }
    return null;
  } catch {
    return null;
  }
}
let adminBootstrapLockInProgress = false;
const HEX_64_RE = /^[0-9a-f]{64}$/i;

function sha256Hex(raw: any) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex').toLowerCase();
}

function isValidAdminRecoveryToken(rawToken: any, db: any) {
  const storedHash = String(db?.admin_bootstrap?.recoveryTokenHash || '').trim().toLowerCase();
  const cleanToken = String(rawToken || '').trim();
  if (!HEX_64_RE.test(storedHash) || !HEX_64_RE.test(cleanToken)) return false;
  const candidateHash = sha256Hex(cleanToken);
  const a = Buffer.from(candidateHash, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isServerAdminBootstrapLocked(db: any) {
  return Boolean(db?.admin_bootstrap?.locked) || getActiveDbAdmins(db).length > 0;
}

app.get('/api/db/auth/admin-status', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const activeAdmins = getActiveDbAdmins(db);
  const locked = Boolean(db?.admin_bootstrap?.locked) || activeAdmins.length > 0;
  const recoveryRequired = Boolean(db?.admin_bootstrap?.recoveryRequired) && !locked;
  const providedToken = String(req.get('X-Admin-Recovery-Token') || '').trim();
  const recoveryTokenValid = recoveryRequired ? isValidAdminRecoveryToken(providedToken, db) : false;
  res.status(200).json({
    success: true,
    hasDatabaseAdmin: locked,
    recoveryRequired,
    recoveryTokenValid,
    canShowAdminRole: Boolean(!locked && (!recoveryRequired || recoveryTokenValid)),
    adminCount: activeAdmins.length,
    bootstrapLocked: Boolean(db?.admin_bootstrap?.locked),
    dbConnected: true,
  });
});

// ---------------------------------------------------------------------------
// Real Email Verification for Account Registration (Syntax + Disposable + MX + 6-Digit OTP)
// ---------------------------------------------------------------------------
const REG_OTP_TTL_MS = 10 * 60 * 1000;
const REG_OTP_RESEND_COOLDOWN_MS = 45 * 1000;
const REG_OTP_MAX_ATTEMPTS = 5;
const REG_VERIFIED_TOKEN_TTL_MS = 15 * 60 * 1000;
const REG_OTP_IP_WINDOW_MS = 10 * 60 * 1000;
const REG_OTP_IP_MAX = 50;
const REG_OTP_PEPPER = crypto.randomBytes(32).toString('hex');

const regEmailOtpMap = new Map();
const regVerifiedTokenMap = new Map();
const regOtpIpRateMap = new Map();

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'tempmail.com',
  'tempmail.org',
  'tempmail.net',
  'temp-mail.org',
  'temp-mail.io',
  '10minutemail.com',
  '10minutemail.net',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'trashmail.com',
  'trashmail.net',
  'trash-mail.com',
  'dispostable.com',
  'getnada.com',
  'nada.email',
  'maildrop.cc',
  'fakeinbox.com',
  'mohmal.com',
  'throwawaymail.com',
  'mintemail.com',
  'getairmail.com',
  'emailondeck.com',
  'dropmail.me',
  'burnermail.io',
  'mailnesia.com',
  'mytemp.email',
  'tempr.email',
  'discard.email',
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'test.org',
  'test.net',
  'test.ph',
  'fake.com',
  'faker.com',
  'fakeemail.com',
  'fakemail.com',
  'notreal.com',
  'noemail.com',
  'nomail.com',
  'none.com',
  'null.com',
  'dummy.com',
  'asdf.com',
  'qwerty.com',
  'sample.com',
  'temp.com',
  'placeholder.com',
  'mail.test',
  'localhost.com',
  'invalid.com',
  'localhost',
]);

const COMMON_EMAIL_DOMAIN_TYPOS = new Map([
  ['gmal.com', 'gmail.com'],
  ['gmial.com', 'gmail.com'],
  ['gamil.com', 'gmail.com'],
  ['gnail.com', 'gmail.com'],
  ['gmaill.com', 'gmail.com'],
  ['gmail.con', 'gmail.com'],
  ['gmail.co', 'gmail.com'],
  ['gmail.cm', 'gmail.com'],
  ['yaho.com', 'yahoo.com'],
  ['yahooo.com', 'yahoo.com'],
  ['yahoo.con', 'yahoo.com'],
  ['outlok.com', 'outlook.com'],
  ['outlook.con', 'outlook.com'],
  ['hotmial.com', 'hotmail.com'],
  ['hotmail.con', 'hotmail.com'],
  ['iclod.com', 'icloud.com'],
  ['icloud.con', 'icloud.com'],
  ['protonmal.com', 'protonmail.com'],
]);

function hmacRegToken(value: any) {
  return crypto.createHmac('sha256', REG_OTP_PEPPER).update(String(value || '')).digest('hex');
}

function safeHexEqual(a: any, b: any) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function pruneRegVerificationMaps() {
  const now = Date.now();
  for (const [k, rec] of regEmailOtpMap.entries()) {
    if (!rec || Number(rec.expiresAt) <= now) regEmailOtpMap.delete(k);
  }
  for (const [k, rec] of regVerifiedTokenMap.entries()) {
    if (!rec || Number(rec.expiresAt) <= now) regVerifiedTokenMap.delete(k);
  }
}

function checkRegOtpIpRateLimit(ipKey: any) {
  const now = Date.now();
  const prev = regOtpIpRateMap.get(ipKey) || [];
  const fresh = prev.filter((ts: any) => now - ts < REG_OTP_IP_WINDOW_MS);
  if (fresh.length >= REG_OTP_IP_MAX) {
    regOtpIpRateMap.set(ipKey, fresh);
    return false;
  }
  fresh.push(now);
  regOtpIpRateMap.set(ipKey, fresh);
  return true;
}

function isDisposableOrReservedDomain(domain: any) {
  const d = String(domain || '').trim().toLowerCase();
  if (!d) return true;
  if (DISPOSABLE_EMAIL_DOMAINS.has(d)) return true;
  if (d.endsWith('.example') || d.endsWith('.test') || d.endsWith('.invalid') || d.endsWith('.local') || d.endsWith('.localhost')) {
    return true;
  }
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (d.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

async function resolveMxWithTimeout(domain: any, timeoutMs = 4000) {
  return await Promise.race([
    dns.resolveMx(domain),
    new Promise((_, reject) => {
      const err: any = new Error('DNS MX lookup timed out');
      err.code = 'ETIMEOUT';
      setTimeout(() => reject(err), timeoutMs);
    }),
  ]);
}

async function validateRealEmailAddress(rawEmail: any) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email || email.length > 200 || /[\r\n,; ]/.test(email) || !EMAIL_RE.test(email)) {
    return { valid: false, error: 'Please enter a valid email address (e.g. yourname@gmail.com).' };
  }
  const atIdx = email.lastIndexOf('@');
  const localPart = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!localPart || localPart.length > 64 || localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (!domain || domain.length > 190 || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return { valid: false, error: 'Please enter a valid email domain.' };
  }
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (!tld || tld.length < 2 || /^\d+$/.test(tld)) {
    return { valid: false, error: 'Please enter a valid email domain.' };
  }
  const suggestedDomain = COMMON_EMAIL_DOMAIN_TYPOS.get(domain);
  if (suggestedDomain) {
    return {
      valid: false,
      error: `Did you mean "${localPart}@${suggestedDomain}"? Please check your email spelling.`,
    };
  }
  if (isDisposableOrReservedDomain(domain)) {
    return {
      valid: false,
      error: 'Temporary, disposable, fake, or placeholder email addresses are not allowed. Please use a real email address.',
    };
  }
  try {
    const mxRecords = await resolveMxWithTimeout(domain, 5000);
    const hasValidMx = Array.isArray(mxRecords) && mxRecords.some((r: any) => {
      const ex = String(r?.exchange || '').trim();
      return Boolean(ex && ex !== '.');
    });
    if (!hasValidMx) {
      return {
        valid: false,
        error: `The email domain "${domain}" does not accept emails. Please use a real email address (e.g. Gmail, Yahoo, Outlook).`,
      };
    }
    return { valid: true, email, domain };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'ESERVFAIL' || code === 'EREFUSED') {
      return {
        valid: false,
        error: `The email domain "${domain}" cannot receive emails or does not exist. Please enter a real email address.`,
      };
    }
    return {
      valid: false,
      error: `Unable to verify that "${domain}" is a real mail server. Please use a real email address.`,
    };
  }
}

app.post('/api/db/auth/send-reg-code', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  pruneRegVerificationMaps();
  const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
  if (!checkRegOtpIpRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many verification code requests. Please wait a few minutes before trying again.',
    });
  }

  const emailCheck = await validateRealEmailAddress(req.body?.email);
  if (!emailCheck.valid) {
    return res.status(400).json({ success: false, error: emailCheck.error });
  }
  const email = emailCheck.email;

  const db = await loadAccountsDb();
  const existingUser = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (existingUser && String(existingUser.status || '').toLowerCase() !== 'rejected') {
    const isPending = String(existingUser.status || '').toLowerCase() === 'pending';
    return res.status(409).json({
      success: false,
      error: isPending
        ? 'An account with this email is already registered and pending Administrator approval.'
        : 'An account with this email already exists.',
    });
  }

  const existingOtp = regEmailOtpMap.get(email);
  const now = Date.now();
  if (existingOtp && now - Number(existingOtp.lastSentAt || 0) < REG_OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSec = Math.ceil((REG_OTP_RESEND_COOLDOWN_MS - (now - Number(existingOtp.lastSentAt || 0))) / 1000);
    return res.status(429).json({
      success: false,
      retryAfterSec,
      error: `Please wait ${retryAfterSec}s before requesting a new verification code.`,
    });
  }

  const transporter = getSmtpTransporter();
  if (!transporter) {
    return res.status(503).json({
      success: false,
      smtpConfigured: false,
      error:
        'Real email verification requires SMTP to be configured on the server (SMTP_HOST, SMTP_USER, SMTP_PASS). Please complete SMTP setup so verification codes can be sent to your inbox.',
    });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hmacRegToken(`${email}:${code}`);

  try {
    const mailInfo = await deliverEmailBatch(transporter, {
      recipients: [email!],
      title: 'Email Verification Code',
      customSubject: 'Your Verification Code',
      message: `Your Requisition System verification code is ${code}. Enter this 6-digit code on the Create Account form within 10 minutes to verify your email address. If you did not request this, you can safely ignore this email.`,
      ref: email!,
      stage: 'Account Email Verification',
      actions: [],
    });
    console.info(
      'Registration verification email accepted:',
      JSON.stringify({
        domain: String(email || '').split('@')[1] || '',
        accepted: Array.isArray(mailInfo?.accepted) ? mailInfo.accepted.length : 0,
        messageId: mailInfo?.messageId ? String(mailInfo.messageId).slice(0, 80) : null,
        response: mailInfo?.response ? String(mailInfo.response).slice(0, 100) : null,
      })
    );
  } catch (err: any) {
    console.error('Registration verification email failed:', err && err.message ? err.message : err);
    return res.status(502).json({
      success: false,
      error: `Could not deliver a verification code to "${email}". Please verify that this email address exists and is reachable.`,
    });
  }

  regEmailOtpMap.set(email, {
    codeHash,
    expiresAt: now + REG_OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  });

  return res.status(200).json({
    success: true,
    expiresInSec: Math.floor(REG_OTP_TTL_MS / 1000),
    cooldownSec: Math.floor(REG_OTP_RESEND_COOLDOWN_MS / 1000),
    message: `A 6-digit verification code was sent to ${email}. Please check your Inbox, Spam, or All Mail (and verify the spelling of your email address).`,
  });
});

app.post('/api/db/auth/verify-reg-code', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  pruneRegVerificationMaps();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').replace(/\s+/g, '');
  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
    return res.status(400).json({
      success: false,
      error: 'Please enter your email address and the 6-digit verification code sent to your inbox.',
    });
  }

  const rec = regEmailOtpMap.get(email);
  const now = Date.now();
  if (!rec || Number(rec.expiresAt) <= now) {
    regEmailOtpMap.delete(email);
    return res.status(400).json({
      success: false,
      error: 'Verification code has expired or was not requested. Please click "Send Code" again.',
    });
  }

  if (Number(rec.attempts) >= REG_OTP_MAX_ATTEMPTS) {
    regEmailOtpMap.delete(email);
    return res.status(429).json({
      success: false,
      error: 'Too many incorrect attempts. Please request a new verification code.',
    });
  }

  rec.attempts = Number(rec.attempts) + 1;
  const candidateHash = hmacRegToken(`${email}:${code}`);
  if (!safeHexEqual(rec.codeHash, candidateHash)) {
    const remaining = Math.max(0, REG_OTP_MAX_ATTEMPTS - rec.attempts);
    if (remaining <= 0) {
      regEmailOtpMap.delete(email);
      return res.status(400).json({
        success: false,
        error: 'Incorrect verification code. Maximum attempts reached — please request a new code.',
      });
    }
    return res.status(400).json({
      success: false,
      error: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
    });
  }

  regEmailOtpMap.delete(email);
  const verificationToken = crypto.randomBytes(24).toString('hex');
  regVerifiedTokenMap.set(hmacRegToken(verificationToken), {
    email,
    expiresAt: now + REG_VERIFIED_TOKEN_TTL_MS,
  });

  return res.status(200).json({
    success: true,
    verified: true,
    email,
    verification_token: verificationToken,
    expiresInSec: Math.floor(REG_VERIFIED_TOKEN_TTL_MS / 1000),
    message: 'Email address verified! You can now complete your registration.',
  });
});

app.post('/api/db/auth/register', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  pruneRegVerificationMaps();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const fullName = String(body.full_name || body.fullName || body.name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const department = String(body.department || '').trim().slice(0, 120);
  const gender = String(body.gender || '').toLowerCase() === 'female' ? 'female' : 'male';
  const rawRole = String(body.role || '').trim();
  const rawSecRole = String(body.secondary_role || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const verificationToken = String(body.email_verification_token || '').trim();

  if (fullName.length < 2 || !department || !EMAIL_RE.test(email) || password.length < 6) {
    return res.status(400).json({
      success: false,
      error: 'Valid Full Name (at least 2 characters), Department, Email, and 6+ character Password are required.',
    });
  }

  const emailCheck = await validateRealEmailAddress(email);
  if (!emailCheck.valid) {
    return res.status(400).json({
      success: false,
      emailVerificationRequired: true,
      error: emailCheck.error,
    });
  }

  const tokenHash = verificationToken ? hmacRegToken(verificationToken) : '';
  const verifiedRec = tokenHash ? regVerifiedTokenMap.get(tokenHash) : null;
  if (tokenHash && verifiedRec && Number(verifiedRec.expiresAt) <= Date.now()) {
    regVerifiedTokenMap.delete(tokenHash);
  }
  const hasVerifiedEmailToken = Boolean(
    verifiedRec && Number(verifiedRec.expiresAt) > Date.now() && verifiedRec.email === email
  );

  const db = await loadAccountsDb();
  const existingIdx = db.users.findIndex((u: any) => String(u?.email || '').toLowerCase() === email);
  if (existingIdx >= 0) {
    const existingStatus = String(db.users[existingIdx]?.status || '').toLowerCase();
    if (existingStatus !== 'rejected') {
      return res.status(409).json({
        success: false,
        error:
          existingStatus === 'pending'
            ? 'An account with this email is already registered and pending Administrator approval.'
            : 'An account with this email already exists.',
      });
    }
    db.users.splice(existingIdx, 1);
  }

  const requestedAdmin =
    rawRole.toLowerCase() === 'admin' ||
    rawRole.toLowerCase() === 'super_admin' ||
    rawSecRole.toLowerCase() === 'admin' ||
    rawSecRole.toLowerCase() === 'super_admin';
  const requestedAdminSecondary =
    rawSecRole.toLowerCase() === 'admin' ||
    rawSecRole.toLowerCase() === 'super_admin';

  if (requestedAdminSecondary) {
    return res.status(403).json({
      success: false,
      error: 'Admin cannot be assigned as a Secondary Role.',
    });
  }

  const adminExists = isServerAdminBootstrapLocked(db);
  const recoveryRequired = Boolean(db?.admin_bootstrap?.recoveryRequired) && !adminExists;
  const suppliedRecoveryToken = String(body.admin_recreate_token || '').trim();

  if (requestedAdmin && (adminExists || adminBootstrapLockInProgress)) {
    return res.status(403).json({
      success: false,
      adminAlreadyExists: true,
      hasDatabaseAdmin: true,
      error: 'An Administrator account already exists in the database. Admin registration is disabled.',
    });
  }

  if (requestedAdmin && recoveryRequired && !isValidAdminRecoveryToken(suppliedRecoveryToken, db)) {
    return res.status(403).json({
      success: false,
      adminDeviceLocked: true,
      recoveryRequired: true,
      error: 'Admin role creation is locked to the original device used when the previous Admin account was deleted.',
    });
  }

  const isBootstrapAdmin = requestedAdmin && !adminExists;
  if (isBootstrapAdmin) {
    adminBootstrapLockInProgress = true;
  }

  let newUser = null;
  try {
    // Re-verify synchronously inside the lock before writing
    if (isBootstrapAdmin && isServerAdminBootstrapLocked(db)) {
      return res.status(403).json({
        success: false,
        adminAlreadyExists: true,
        hasDatabaseAdmin: true,
        error: 'An Administrator account already exists in the database. Admin registration is disabled.',
      });
    }

    const rawRolesArr = Array.isArray(body.roles) ? body.roles : [];
    const hasAdminInRoles = rawRolesArr.some((r: any) => {
      const rl = String(r || '').trim().toLowerCase();
      return rl === 'admin' || rl === 'super_admin';
    });
    if (hasAdminInRoles && !isBootstrapAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Admin cannot be requested alongside other roles.',
      });
    }
    const safeRole = isBootstrapAdmin
      ? 'Admin'
      : ALLOWED_PRIMARY_ROLES.has(rawRole) && rawRole.toLowerCase() !== 'admin' && rawRole
        ? rawRole
        : 'Requestor';
    const dedupRoles: string[] = [];
    const seenRoleKeys = new Set();
    const pushRole = (val: any) => {
      const clean = String(val || '').trim();
      if (!clean || (!isBootstrapAdmin && clean.toLowerCase() === 'admin')) return;
      if (!isBootstrapAdmin && !ALLOWED_PRIMARY_ROLES.has(clean) && !ALLOWED_SECONDARY_ROLES.has(clean)) return;
      const k = clean.toLowerCase();
      if (seenRoleKeys.has(k)) return;
      seenRoleKeys.add(k);
      dedupRoles.push(clean);
    };
    if (isBootstrapAdmin) {
      pushRole('Admin');
    } else {
      pushRole(safeRole);
      pushRole(rawSecRole);
      rawRolesArr.forEach(pushRole);
    }
    const safeRoles = dedupRoles.slice(0, 12);
    const finalPrimary = safeRoles[0] || safeRole;
    const safeSecRole = safeRoles[1] || '';

    const deterministicUid = `local_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 20)}`;
    newUser = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      uid: deterministicUid,
      full_name: fullName,
      email,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: hashDbPassword(password),
      department,
      gender,
      role: finalPrimary,
      secondary_role: safeSecRole,
      roles: safeRoles,
      status: 'active',
      avatar_url: null,
      created_at: dbNowIso(),
      last_login_at: dbNowIso(),
    };
    if (hasVerifiedEmailToken && tokenHash) {
      regVerifiedTokenMap.delete(tokenHash);
    }
    db.users.push(newUser);
    if (isBootstrapAdmin) {
      db.admin_bootstrap = {
        locked: true,
        recoveryRequired: false,
        recoveryTokenHash: '',
        claimedByEmail: email,
        claimedAt: dbNowIso(),
      };
    }
    appendDbLoginHistory(db, {
      full_name: newUser.full_name,
      email: newUser.email,
      role: newUser.role,
      department: newUser.department,
      method: 'Registration',
      status: 'Success',
    });
    issueSessionCookie(req, res, db, newUser);
    await saveAccountsDb(db);
  } finally {
    if (isBootstrapAdmin) {
      adminBootstrapLockInProgress = false;
    }
  }

  const safeRole = newUser.role;
  const safeSecRole = newUser.secondary_role;
  const safeUser: any = sanitizeDbUser(newUser);
  const redirectUrl = roleRedirectForDb(safeUser.role);

  if (isBootstrapAdmin) {
    await sendServerNotificationEmail(req, {
      to: [email],
      title: 'Administrator Account Created & Activated',
      message: `Hi ${fullName}, your Administrator account is now active in the database. The Admin role is now hidden on the registration page for future users.`,
      ref: email,
      stage: 'Administrator Active',
      actions: [{ label: 'Open Admin Portal', url: '/html/admin/dashboard.html', variant: 'approve' }],
    }).catch(() => {});

    broadcastAdminEvent('users_changed', {
      reason: 'admin_bootstrapped',
      user: safeUser,
    });

    return res.status(201).json({
      success: true,
      activatedImmediately: true,
      adminCreated: true,
      hasDatabaseAdmin: true,
      user_id: newUser.id,
      user: safeUser,
      redirect: redirectUrl,
      loginGreetingMode: 'first_login',
      message: `Administrator account created for ${fullName}. Entering Admin Portal...`,
    });
  }

  broadcastAdminEvent('users_changed', {
    reason: 'registration_active',
    user: safeUser,
  });

  const adminEmails = getAdminNotificationEmails(db);
  const [adminMailSettled] = await Promise.allSettled([
    adminEmails.length
      ? sendServerNotificationEmail(req, {
          to: adminEmails,
          title: 'New Staff Account Registered',
          message: `${fullName} (${department}) registered with email ${email} as ${safeRole}${safeSecRole ? ' + ' + safeSecRole : ''} and is now active.`,
          ref: email,
          stage: 'Active Account',
          actions: [
            { label: 'View Active Users', url: '/html/admin/dashboard.html', variant: 'primary' },
          ],
        })
      : Promise.resolve({ sent: false, configured: false }),
  ]);

  const adminNotified =
    adminMailSettled.status === 'fulfilled' && Boolean(adminMailSettled.value?.sent);

  return res.status(201).json({
    success: true,
    activatedImmediately: true,
    adminCreated: false,
    adminNotified,
    hasDatabaseAdmin: adminExists,
    user_id: newUser.id,
    user: safeUser,
    redirect: redirectUrl,
    loginGreetingMode: 'first_login',
    message: `Account created for ${fullName} (${department}). Entering your portal...`,
  });
});

app.post('/api/db/auth/google-pending-notify', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
  if (!checkEmailRateLimit(clientIp)) {
    return res.status(429).json({ success: false, error: 'Too many requests. Please try again shortly.' });
  }

  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const verified = await verifyFirebaseIdToken(body.idToken);
  if (!verified || !verified.email) {
    return res.status(401).json({ success: false, error: 'Unable to verify Google/Firebase authentication token.' });
  }

  const email = verified.email;
  const explicitBodyName = String(body.full_name || body.fullName || body.name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const fullName = (explicitBodyName || String(verified.displayName || '').trim()).slice(0, 120);
  const department = String(body.department || 'OGM (OFFICE OF THE GENERAL MANAGER)').trim().slice(0, 120);
  const gender = String(body.gender || '').toLowerCase() === 'female' ? 'female' : 'male';
  const rawRole = String(body.role || 'Requestor').trim();
  const db = await loadAccountsDb();
  const recoveryRequired = Boolean(db?.admin_bootstrap?.recoveryRequired) && !isServerAdminBootstrapLocked(db);
  const recoveryOk = !recoveryRequired || isValidAdminRecoveryToken(body.admin_recreate_token, db);
  const requestedBootstrapAdmin =
    Boolean(body.isBootstrapAdmin) &&
    rawRole.toLowerCase() === 'admin' &&
    !isServerAdminBootstrapLocked(db) &&
    recoveryOk &&
    !adminBootstrapLockInProgress;

  const role = requestedBootstrapAdmin
    ? 'Admin'
    : ALLOWED_PRIMARY_ROLES.has(rawRole) && rawRole.toLowerCase() !== 'admin' && rawRole
      ? rawRole
      : 'Requestor';
  const rawSecRole = String(body.secondary_role || '').trim();
  const secondaryRole =
    !requestedBootstrapAdmin && ALLOWED_SECONDARY_ROLES.has(rawSecRole) && rawSecRole.toLowerCase() !== 'admin' && rawSecRole !== role
      ? rawSecRole
      : '';
  const requestedRoles = (() => {
    if (requestedBootstrapAdmin) return ['Admin'];
    const rawArr = Array.isArray(body.roles) ? body.roles : [role, secondaryRole];
    const seen = new Set<string>();
    const out: string[] = [];
    rawArr.forEach((r: any) => {
      const val = String(r || '').trim();
      if (!val || val.toLowerCase() === 'admin') return;
      if (!ALLOWED_PRIMARY_ROLES.has(val) && !ALLOWED_SECONDARY_ROLES.has(val)) return;
      const key = val.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(val);
    });
    const clean = out.slice(0, 12);
    return clean.length ? clean : [role];
  })();
  const finalPrimaryRole = requestedRoles[0] || role;
  const finalSecRole = requestedRoles[1] || secondaryRole;
  const passwordHash = '';

  let existing = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (requestedBootstrapAdmin) {
    adminBootstrapLockInProgress = true;
    try {
      if (!isServerAdminBootstrapLocked(db)) {
        if (existing) {
          existing.uid = verified.uid || existing.uid || null;
          existing.full_name = fullName;
          existing.department = department;
          existing.gender = gender;
          existing.role = 'Admin';
          existing.secondary_role = '';
          existing.status = 'active';
          existing.updated_at = dbNowIso();
        } else {
          existing = {
            id: Number(body.numericId) || Date.now() + Math.floor(Math.random() * 1000),
            uid: verified.uid || null,
            full_name: fullName,
            email,
            email_verified: true,
            email_verified_at: dbNowIso(),
            password_hash: passwordHash,
            department,
            gender,
            role: 'Admin',
            secondary_role: '',
            status: 'active',
            avatar_url: verified.photoUrl ? String(verified.photoUrl).slice(0, 150000) : null,
            created_at: dbNowIso(),
            updated_at: dbNowIso(),
            last_login_at: null,
          };
          db.users.push(existing);
        }
        db.admin_bootstrap = {
          locked: true,
          recoveryRequired: false,
          recoveryTokenHash: '',
          claimedByEmail: email,
          claimedAt: dbNowIso(),
        };
        await saveAccountsDb(db);
        broadcastAdminEvent('users_changed', {
          reason: 'admin_bootstrapped',
          user: sanitizeDbUser(existing),
        });
      }
    } finally {
      adminBootstrapLockInProgress = false;
    }
    return res.status(200).json({
      success: true,
      adminCreated: true,
      hasDatabaseAdmin: true,
      user: existing ? sanitizeDbUser(existing) : null,
    });
  }

  if (existing && String(existing.status || '').toLowerCase() === 'rejected') {
    existing.uid = verified.uid || existing.uid || null;
    existing.full_name = fullName;
    existing.department = department;
    existing.gender = gender;
    existing.role = finalPrimaryRole;
    existing.secondary_role = finalSecRole;
    existing.roles = requestedRoles;
    existing.status = 'active';
    if (passwordHash) existing.password_hash = passwordHash;
    existing.updated_at = dbNowIso();
    existing.last_login_at = dbNowIso();
    issueSessionCookie(req, res, db, existing);
    await saveAccountsDb(db);
    broadcastAdminEvent('users_changed', {
      reason: 'registration_active',
      user: sanitizeDbUser(existing),
    });
  } else if (!existing) {
    existing = {
      id: Number(body.numericId) || Date.now() + Math.floor(Math.random() * 1000),
      uid: verified.uid || null,
      full_name: fullName,
      email,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: passwordHash,
      department,
      gender,
      role: finalPrimaryRole,
      secondary_role: finalSecRole,
      roles: requestedRoles,
      status: 'active',
      avatar_url: verified.photoUrl ? String(verified.photoUrl).slice(0, 150000) : null,
      created_at: dbNowIso(),
      updated_at: dbNowIso(),
      last_login_at: dbNowIso(),
    };
    db.users.push(existing);
    issueSessionCookie(req, res, db, existing);
    await saveAccountsDb(db);
    broadcastAdminEvent('users_changed', {
      reason: 'registration_active',
      user: sanitizeDbUser(existing),
    });
  } else {
    let changed = false;
    const prevStatusLower = String(existing.status || '').trim().toLowerCase();
    const wasIncompleteReg = prevStatusLower === 'pending' || !String(existing.role || '').trim();
    const prevNameLower = String(existing.full_name || '').trim().toLowerCase();
    const emailLocalPart = email.split('@')[0].toLowerCase();

    if (!existing.uid && verified.uid) {
      existing.uid = verified.uid;
      changed = true;
    }
    if (explicitBodyName.length >= 2 && existing.full_name !== explicitBodyName) {
      existing.full_name = explicitBodyName;
      changed = true;
    } else if (!prevNameLower && fullName) {
      existing.full_name = fullName;
      changed = true;
    }
    if (wasIncompleteReg) {
      if (department) existing.department = department;
      existing.gender = gender;
      if (finalPrimaryRole) existing.role = finalPrimaryRole;
      existing.secondary_role = finalSecRole;
      existing.roles = requestedRoles;
      existing.status = 'active';
      existing.updated_at = dbNowIso();
      changed = true;
    }
    if (passwordHash && !existing.password_hash) {
      existing.password_hash = passwordHash;
      changed = true;
    }
    issueSessionCookie(req, res, db, existing);
    if (changed) await saveAccountsDb(db);
  }

  const adminEmails = getAdminNotificationEmails(db);
  const [adminMailSettled] = await Promise.allSettled([
    adminEmails.length
      ? sendServerNotificationEmail(req, {
          to: adminEmails,
          title: 'New Staff Account Registered (Google)',
          message: `${fullName} (${department}) registered via Google (${email}) as ${role}${secondaryRole ? ' + ' + secondaryRole : ''} and is now active.`,
          ref: email,
          stage: 'Active Account',
          actions: [
            { label: 'View Active Users', url: '/html/admin/dashboard.html', variant: 'primary' },
          ],
        })
      : Promise.resolve({ sent: false, configured: false }),
  ]);

  const adminNotified =
    adminMailSettled.status === 'fulfilled' && Boolean(adminMailSettled.value?.sent);

  return res.status(200).json({
    success: true,
    activatedImmediately: true,
    adminNotified,
    user: sanitizeDbUser(existing),
    redirect: roleRedirectForDb(existing.role),
  });
});

app.post('/api/db/auth/firebase-session', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const verified = await verifyFirebaseIdToken(body.idToken);
  if (!verified || !verified.email) {
    return res.status(401).json({ success: false, error: 'Invalid Firebase authentication token.' });
  }

  const db = await loadAccountsDb();
  let user: any = db.users.find(
    (u: any) =>
      (verified.uid && u?.uid && String(u.uid) === verified.uid) ||
      String(u?.email || '').toLowerCase() === verified.email
  );
  let dbDirty = false;
  let prevLoginAt = user?.last_login_at || null;

  // Cloud Firestore is authoritative for ALL roles (Requestor, Approver, BAC, and Admin)
  const skipBootstrapCreate = Boolean(body.skipBootstrapCreate);
  if (
    !skipBootstrapCreate &&
    !user &&
    verified.email === BOOTSTRAP_ADMIN_EMAIL &&
    !db?.admin_bootstrap?.recoveryRequired
  ) {
    prevLoginAt = null;
    user = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      uid: verified.uid,
      full_name: verified.displayName || 'System Administrator',
      email: verified.email,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: '',
      department: 'Administration',
      gender: 'male',
      role: 'Admin',
      secondary_role: '',
      status: 'active',
      avatar_url: verified.photoUrl ? String(verified.photoUrl).slice(0, 150000) : null,
      created_at: dbNowIso(),
      updated_at: dbNowIso(),
      last_login_at: dbNowIso(),
    };
    db.users.push(user);
    dbDirty = true;
  } else if (user) {
    if (!user.uid && verified.uid) user.uid = verified.uid;
    user.last_login_at = dbNowIso();
    dbDirty = true;
  }

  // Only auto-activate legacy pending accounts that ALREADY completed registration with a real role.
  // Never auto-activate an incomplete pending stub with an empty role (user must finish Create Account with their typed name).
  if (user && String(user.status || '').trim().toLowerCase() === 'pending' && String(user.role || '').trim()) {
    user.status = 'active';
    user.updated_at = dbNowIso();
    dbDirty = true;
  } else if (user && String(user.status || '').trim().toLowerCase() === 'active' && !String(user.role || '').trim()) {
    user.role = 'Requestor';
    user.roles = ['Requestor'];
    user.updated_at = dbNowIso();
    dbDirty = true;
  }

  if (!user || String(user.status || '').trim().toLowerCase() !== 'active' || !String(user.role || '').trim()) {
    if (dbDirty) await saveAccountsDb(db);
    return res.status(200).json({
      success: true,
      sessionIssued: false,
      status: user ? String(user.status || '').trim().toLowerCase() : null,
      pendingApproval: false,
    });
  }

  const loginGreetingMode = computeLoginGreetingMode(prevLoginAt);
  issueSessionCookie(req, res, db, user);
  await saveAccountsDb(db);
  return res.status(200).json({
    success: true,
    sessionIssued: true,
    loginGreetingMode,
    user: sanitizeDbUser(user),
    redirect: roleRedirectForDb(user.role),
  });
});

app.post('/api/db/auth/login', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!EMAIL_RE.test(email) || !password) {
    return res.status(400).json({ success: false, error: 'Please enter a valid email address and password.' });
  }
  const db = await loadAccountsDb();
  const user: any = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (!user) {
    return res.status(404).json({ success: false, notFoundInDb: true, error: 'Account not found in database.' });
  }
  if (!verifyDbPassword(user, password)) {
    return res.status(401).json({ success: false, error: 'Invalid email or password.' });
  }
  if (!String(user.uid || '').trim()) {
    user.uid = `local_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 20)}`;
  }
  if (user.status === 'pending') {
    user.status = 'active';
    if (!String(user.role || '').trim()) {
      user.role = 'Requestor';
      user.roles = ['Requestor'];
    }
    user.updated_at = dbNowIso();
  }
  if (user.status === 'deactivated') {
    return res.status(403).json({
      success: false,
      error: 'Your account has been deactivated. Please contact the Administrator.',
    });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ success: false, error: `Your account is ${user.status}. Please contact the Administrator.` });
  }
  if (!String(user.role || '').trim()) {
    user.role = 'Requestor';
    user.roles = ['Requestor'];
  }

  const prevLoginAt = user.last_login_at || null;
  const loginGreetingMode = computeLoginGreetingMode(prevLoginAt);
  user.last_login_at = dbNowIso();
  appendDbLoginHistory(db, {
    full_name: user.full_name,
    email: user.email,
    role: user.role,
    department: user.department,
    method: 'Credentials',
    status: 'Success',
  });
  issueSessionCookie(req, res, db, user);
  recordLoginNotificationsAndEmail(req, db, {
    uid: user.uid || '',
    full_name: user.full_name,
    email: user.email,
    role: user.role,
    department: user.department,
    method: 'Credentials',
    greetingMode: loginGreetingMode,
  });
  await saveAccountsDb(db);
  broadcastWorkflowEvent('workflow_changed', { reason: 'user_login', actorEmail: user.email });
  const safeUser: any = sanitizeDbUser(user);
  return res.status(200).json({
    success: true,
    message: 'Login successful.',
    loginGreetingMode,
    user: safeUser,
    redirect: roleRedirectForDb(safeUser.role),
    hasDatabaseAdmin: hasDatabaseAdmin(db),
  });
});

app.post('/api/db/auth/logout', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  res.setHeader('Set-Cookie', buildSessionCookieString(req, '', 0));
  if (sid) {
    try {
      await deleteSessionByIdPg(sid);
    } catch {
      // ignore missing/transient delete errors; cookie is already cleared
    }
  }
  res.status(200).json({ success: true });
});

app.get('/api/db/auth/session', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const user = resolveDbSessionUser(req, db);
  res.status(200).json({
    success: true,
    authenticated: Boolean(user),
    user: user ? sanitizeDbUser(user) : null,
    redirect: user ? roleRedirectForDb(user.role) : null,
    hasDatabaseAdmin: hasDatabaseAdmin(db),
  });
});

app.post('/api/db/auth/check-email', async (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const db = await loadAccountsDb();
  const user = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (!user) {
    return res.status(200).json({ success: true, inDb: false, exists: false, active: false });
  }
  const active = String(user.status || '').toLowerCase() === 'active' && String(user.role || '').trim() !== '';
  return res.status(200).json({ success: true, inDb: true, exists: true, active });
});

app.post('/api/db/auth/forgot-password', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const db = await loadAccountsDb();
  const user = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (!user) {
    return res.status(404).json({ success: false, notFoundInDb: true, error: 'Email not found in database.' });
  }
  if (user.status !== 'active' || !String(user.role || '').trim()) {
    return res.status(403).json({
      success: false,
      error: 'Only active Administrator-approved accounts can reset their password.',
    });
  }
  const code = String(100000 + crypto.randomInt(0, 900000));
  db.passwordResets[email] = {
    codeHash: crypto.createHash('sha256').update(`${email}:${code}`).digest('hex'),
    expiresAt: Date.now() + RESET_CODE_TTL_MS,
  };
  await saveAccountsDb(db);
  const mailResult = await sendServerNotificationEmail(req, {
    to: [email],
    title: 'Password Reset Verification Code',
    message: `Your password reset verification code is: ${code}. Enter this 6-digit code in the Forgot Password page within 15 minutes.`,
    ref: email,
    stage: 'Password Reset',
  });
  return res.status(200).json({
    success: true,
    mail_sent: mailResult.sent,
    emailConfigured: mailResult.configured,
    message: mailResult.sent
      ? `A 6-digit password reset code has been sent to ${email} (expires in 15 minutes).`
      : 'Email delivery is not configured on this server. Please use Firebase password reset or contact your Administrator.',
  });
});

app.post('/api/db/auth/reset-password', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const newPassword = String(req.body?.password ?? req.body?.new_password ?? '');
  const db = await loadAccountsDb();
  const user = db.users.find((u: any) => String(u?.email || '').toLowerCase() === email);
  if (!user) {
    return res.status(404).json({ success: false, notFoundInDb: true, error: 'Email not found in database.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, error: 'New password must be at least 6 characters.' });
  }
  const rec = db.passwordResets[email];
  const expectedHash = crypto.createHash('sha256').update(`${email}:${code}`).digest('hex');
  if (!rec || Number(rec.expiresAt) <= Date.now() || rec.codeHash !== expectedHash) {
    return res.status(400).json({ success: false, error: 'Invalid or expired verification code.' });
  }
  user.password_hash = hashDbPassword(newPassword);
  delete db.passwordResets[email];
  await saveAccountsDb(db);
  return res.status(200).json({ success: true, message: 'Password updated successfully! Redirecting to Sign In...' });
});

app.post('/api/db/auth/profile', dbLargeJsonParser, async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const user = resolveDbSessionUser(req, db);
  if (!user) {
    return res.status(401).json({ success: false, error: 'No active database session.' });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || '').trim();
  if (action === 'upload_avatar' || action === 'delete_avatar' || action === 'update_avatar') {
    const raw =
      action === 'delete_avatar'
        ? ''
        : String(body.avatar_data_url ?? body.avatar_url ?? '');
    if (raw.length > 150000) {
      return res.status(400).json({ success: false, error: 'Profile image is too large.' });
    }
    user.avatar_url = raw || null;
    await saveAccountsDb(db);
    return res.status(200).json({
      success: true,
      user: sanitizeDbUser(user),
      message: raw ? 'Profile picture saved.' : 'Profile picture deleted.',
    });
  }
  if (action === 'update_profile') {
    const rawName = body.full_name ?? body.fullName;
    if (rawName !== undefined) {
      const cleanName = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (cleanName.length < 2) {
        return res.status(400).json({ success: false, error: 'Please enter a valid full name (at least 2 characters).' });
      }
      user.full_name = cleanName;
    }
    if (body.department !== undefined) {
      const cleanDept = String(body.department || '').trim().slice(0, 120);
      if (cleanDept) user.department = cleanDept;
    }
    if (body.gender !== undefined) {
      const g = String(body.gender || '').trim().toLowerCase();
      if (g !== 'male' && g !== 'female') {
        return res.status(400).json({ success: false, error: 'Gender must be male or female.' });
      }
      user.gender = g;
    }
    await saveAccountsDb(db);
    return res.status(200).json({ success: true, user: sanitizeDbUser(user), message: 'Profile updated.' });
  }
  if (action === 'delete_account') {
    const targetId = Number(user.id);
    const targetEmail = String(user.email || '').trim().toLowerCase();
    const deletedUserRole = String(user.role || '').trim().toLowerCase();
    const deletedWasAdmin = deletedUserRole === 'admin' || deletedUserRole === 'super_admin';

    db.users = (db.users || []).filter(
      (u: any) => Number(u?.id) !== targetId && String(u?.email || '').trim().toLowerCase() !== targetEmail
    );

    if (deletedWasAdmin && getActiveDbAdmins(db).length === 0) {
      const providedHash = String(body.admin_recreate_token_hash || '').trim().toLowerCase();
      db.admin_bootstrap = {
        locked: false,
        recoveryRequired: true,
        recoveryTokenHash: HEX_64_RE.test(providedHash) ? providedHash : '',
        releasedAt: dbNowIso(),
      };
    }

    if (db.sessions && typeof db.sessions === 'object') {
      for (const [sidKey, sess] of Object.entries(db.sessions)) {
        if (
          Number(sess?.userId) === targetId ||
          String(sess?.email || '').trim().toLowerCase() === targetEmail
        ) {
          delete db.sessions[sidKey];
        }
      }
    }

    if (db.passwordResets && typeof db.passwordResets === 'object' && targetEmail) {
      delete db.passwordResets[targetEmail];
    }

    if (Array.isArray(db.loginHistory) && targetEmail) {
      db.loginHistory = db.loginHistory.filter(
        (h: any) => String(h?.email || '').trim().toLowerCase() !== targetEmail
      );
    }

    if (targetEmail) {
      regEmailOtpMap.delete(targetEmail);
      for (const [tokKey, rec] of regVerifiedTokenMap.entries()) {
        if (String(rec?.email || '').trim().toLowerCase() === targetEmail) {
          regVerifiedTokenMap.delete(tokKey);
        }
      }
    }

    await clearSessionCookie(req, res, db);
    await saveAccountsDb(db);
    broadcastAdminEvent('users_changed', {
      reason: 'account_deleted',
      email: targetEmail,
    });
    return res.status(200).json({
      success: true,
      redirect: '../auth/index.html',
      message: 'Account and all associated records permanently removed.',
    });
  }
  return res.status(400).json({ success: false, error: 'Unsupported profile action.' });
});

const ONE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;

function computeLoginGreetingMode(previousLoginIso: any) {
  if (!previousLoginIso) return 'first_login';
  const prevMs = Date.parse(previousLoginIso);
  if (!Number.isFinite(prevMs) || prevMs <= 0) return 'first_login';
  if (Date.now() - prevMs >= ONE_MONTH_MS) return 'welcome_back';
  return 'none';
}

function recordLoginNotificationsAndEmail(req: any, db: any, { uid = '', full_name, email, role, department, method, greetingMode = 'none' }: any) {
  if (greetingMode !== 'first_login' && greetingMode !== 'welcome_back') {
    return;
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const displayName = String(full_name || cleanEmail || 'User').trim();
  const displayRole = String(role || 'Staff').trim();
  const isFirst = greetingMode === 'first_login';

  if (cleanEmail) {
    addDbUserNotification(db, {
      targetUid: String(uid || ''),
      targetEmail: cleanEmail,
      targetRole: 'User',
      title: isFirst
        ? 'Welcome to Requisition System!'
        : `Welcome back, ${displayName}!`,
      message: isFirst
        ? `Welcome to the Requisition System, ${displayName} (${displayRole})! Your account is ready to use.`
        : `Welcome back to the Requisition System, ${displayName} (${displayRole})! It has been over a month since your last sign-in.`,
      type: 'info',
      ref: cleanEmail,
    });
  }
}

function notifyAdminsOnUserLogin(req: any, db: any, { full_name, email, role, department, method }: any) {
  const adminEmails = getAdminNotificationEmails(db).filter((a: any) => a && a !== String(email || '').toLowerCase());
  if (!adminEmails.length) return;
  const displayName = String(full_name || email || 'User').trim();
  const displayRole = String(role || 'Staff').trim();
  const displayDept = String(department || '').trim();
  const loginMethod = String(method || 'Portal').trim();
  sendServerNotificationEmail(req, {
    to: adminEmails,
    title: `User Login: ${displayName} (${displayRole})`,
    customSubject: `[Requisition System] User Login — ${displayName}`,
    message: `${displayName} (${email})${displayDept ? ` from ${displayDept}` : ''} signed in as ${displayRole} using ${loginMethod}. Recorded in Admin Login History.`,
    ref: email,
    stage: 'Login Activity',
    actions: [{ label: 'View Login History', url: '/html/admin/dashboard.html?view=login-history', variant: 'primary' }],
  }).catch(() => {});
}

app.post('/api/db/auth/login-event', async (req: Request, res: Response) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const sessUser = resolveDbSessionUser(req, db);
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const email = String(sessUser?.email || body.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ success: false, error: 'Email is required.' });
  }
  const eventStatus = String(body.status || 'Verified');
  const eventMethod = String(body.method || 'Portal Verification');
  const skipServerNotif = Boolean(body.skipServerNotif);
  const existingHist = Array.isArray(db.loginHistory) ? db.loginHistory : [];
  let signatureActivationMode = 'none';
  if (eventMethod.toLowerCase().includes('initial signature')) {
    signatureActivationMode = 'first_activation';
  } else if (eventStatus.toLowerCase() === 'verified' || eventMethod.toLowerCase().includes('signature')) {
    let lastSigMs = 0;
    existingHist.forEach((h: any) => {
      if (String(h?.email || '').trim().toLowerCase() !== email) return;
      const hMethod = String(h?.method || '').toLowerCase();
      const hStatus = String(h?.status || '').toLowerCase();
      if (hStatus !== 'verified' && !hMethod.includes('signature')) return;
      const ts = Number(h?.id) || Date.parse(h?.timestamp || '') || 0;
      if (ts > lastSigMs) lastSigMs = ts;
    });
    if (lastSigMs > 0 && Date.now() - lastSigMs >= ONE_MONTH_MS) {
      signatureActivationMode = 'welcome_back';
    }
  }
  const recentDup = existingHist.find(
    (h: any) =>
      String(h?.email || '').trim().toLowerCase() === email &&
      String(h?.status || '').trim().toLowerCase() === eventStatus.toLowerCase() &&
      Math.abs(Date.now() - Number(h?.id || 0)) < 5000
  );
  if (!recentDup) {
    appendDbLoginHistory(db, {
      full_name: sessUser?.full_name || body.full_name || email,
      email,
      role: sessUser?.role || body.role || '',
      department: sessUser?.department || body.department || '',
      method: eventMethod,
      status: eventStatus,
    });
  }
  if (!skipServerNotif && eventStatus.toLowerCase() === 'success' && eventMethod.toLowerCase() !== 'credentials') {
    recordLoginNotificationsAndEmail(req, db, {
      uid: sessUser?.uid || body.uid || '',
      full_name: sessUser?.full_name || body.full_name || email,
      email,
      role: sessUser?.role || body.role || '',
      department: sessUser?.department || body.department || '',
      method: eventMethod,
    });
    await saveAccountsDb(db);
    broadcastWorkflowEvent('workflow_changed', { reason: 'user_login', actorEmail: email });
  } else {
    await saveAccountsDb(db);
  }
  return res.status(200).json({ success: true, signatureActivationMode });
});

app.get('/api/db/admin/login-history', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }
  return res.status(200).json({
    success: true,
    history: Array.isArray(db.loginHistory) ? db.loginHistory : [],
  });
});

app.post('/api/db/admin/delete-login-history', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  let actor = resolveDbSessionUser(req, db);
  if (!actor && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken).catch(() => null);
    if (verified?.email) {
      const matched = (db.users || []).find(
        (u: any) => String(u?.email || '').trim().toLowerCase() === verified.email
      );
      if (matched && String(matched.status || '').toLowerCase() === 'active') {
        actor = matched;
      } else if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actor = { email: verified.email, role: 'Admin', status: 'active' };
      }
    }
  }
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const targetId = Number(body.id ?? body.numericId);
  const targetDocId = String(body.docId || body.eventId || '').trim();
  const targetEmail = String(body.email || '').trim().toLowerCase();
  const targetTs = String(body.timestamp || '').trim();
  const targetMethod = String(body.method || '').trim().toLowerCase();

  if (Array.isArray(db.loginHistory)) {
    db.loginHistory = db.loginHistory.filter((h: any) => {
      if (!h) return false;
      const hDocId = String(h.docId || h.eventId || '').trim();
      if (targetDocId && hDocId && hDocId === targetDocId) return false;
      if (Number.isFinite(targetId) && targetId > 0 && Number(h.id) === targetId) return false;
      const hEm = String(h.email || '').trim().toLowerCase();
      const hTs = String(h.timestamp || h.created_at || '').trim();
      const hMethod = String(h.method || '').trim().toLowerCase();
      if (targetEmail && targetTs && hEm === targetEmail && hTs === targetTs && (!targetMethod || hMethod === targetMethod)) {
        return false;
      }
      return true;
    });
    await saveAccountsDb(db);
  }

  return res.status(200).json({ success: true, message: 'Login history entry deleted.' });
});

app.post('/api/db/admin/delete-requisition', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  let actor = resolveDbSessionUser(req, db);
  if (!actor && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken).catch(() => null);
    if (verified?.email) {
      const matched = (db.users || []).find(
        (u: any) => String(u?.email || '').trim().toLowerCase() === verified.email
      );
      if (matched && String(matched.status || '').toLowerCase() === 'active') {
        actor = matched;
      } else if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actor = { email: verified.email, role: 'Admin', status: 'active' };
      }
    }
  }
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const targetId = Number(body.id ?? body.numericId);
  const hasNumId = Number.isFinite(targetId) && targetId > 0;
  const targetDocId = String(body.docId || body.reqId || '').trim();
  const targetRfNo = String(body.rf_control_no || body.rfControlNo || '').trim().toLowerCase();

  const wf = await loadWorkflowDb();
  let wfChanged = false;
  if (Array.isArray(wf.requisitions)) {
    const prev = wf.requisitions.length;
    wf.requisitions = wf.requisitions.filter((r: any) => {
      if (!r) return false;
      if (hasNumId && Number(r.id) === targetId) return false;
      if (targetDocId && String(r.reqId || '').trim() === targetDocId) return false;
      if (targetRfNo && String(r.rf_control_no || '').trim().toLowerCase() === targetRfNo) return false;
      return true;
    });
    if (wf.requisitions.length !== prev) wfChanged = true;
  }
  if (Array.isArray(wf.aocs)) {
    const prev = wf.aocs.length;
    wf.aocs = wf.aocs.filter((a: any) => {
      if (!a) return false;
      if (hasNumId && Number(a.reqId) === targetId) return false;
      if (targetRfNo && String(a.reqNo || '').trim().toLowerCase() === targetRfNo) return false;
      return true;
    });
    if (wf.aocs.length !== prev) wfChanged = true;
  }
  if (Array.isArray(wf.purchaseOrders)) {
    const prev = wf.purchaseOrders.length;
    wf.purchaseOrders = wf.purchaseOrders.filter((p: any) => {
      if (!p) return false;
      if (hasNumId && Number(p.reqId) === targetId) return false;
      if (targetRfNo && String(p.reqNo || '').trim().toLowerCase() === targetRfNo) return false;
      return true;
    });
    if (wf.purchaseOrders.length !== prev) wfChanged = true;
  }
  if (wfChanged) {
    await saveWorkflowDb(wf);
  }

  if (Array.isArray(db.notifications)) {
    const prevNotifs = db.notifications.length;
    db.notifications = db.notifications.filter((n: any) => {
      if (!n) return false;
      const nRef = String(n.ref || '').trim().toLowerCase();
      if (targetRfNo && nRef === targetRfNo) return false;
      if (hasNumId && nRef === String(targetId)) return false;
      return true;
    });
    if (db.notifications.length !== prevNotifs) await saveAccountsDb(db);
  }

  if (wfChanged) {
    broadcastWorkflowEvent('workflow_changed', { reason: 'requisition_deleted', rfControlNo: body.rf_control_no || '' });
  }
  return res.status(200).json({ success: true, message: 'Requisition deleted.' });
});

app.post('/api/db/admin/delete-login-history-batch', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  let actor = resolveDbSessionUser(req, db);
  if (!actor && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken).catch(() => null);
    if (verified?.email) {
      const matched = (db.users || []).find(
        (u: any) => String(u?.email || '').trim().toLowerCase() === verified.email
      );
      if (matched && String(matched.status || '').toLowerCase() === 'active') {
        actor = matched;
      } else if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actor = { email: verified.email, role: 'Admin', status: 'active' };
      }
    }
  }
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
  if (items.length && Array.isArray(db.loginHistory)) {
    const isMatched = (h: any) => items.some((target) => {
      const targetId = Number(target.id ?? target.numericId);
      const targetDocId = String(target.docId || target.eventId || '').trim();
      const targetEmail = String(target.email || '').trim().toLowerCase();
      const targetTs = String(target.timestamp || '').trim();
      const targetMethod = String(target.method || '').trim().toLowerCase();
      const hDocId = String(h?.docId || h?.eventId || '').trim();
      if (targetDocId && hDocId && hDocId === targetDocId) return true;
      if (Number.isFinite(targetId) && targetId > 0 && Number(h?.id) === targetId) return true;
      const hEm = String(h?.email || '').trim().toLowerCase();
      const hTs = String(h?.timestamp || h?.created_at || '').trim();
      const hMethod = String(h?.method || '').trim().toLowerCase();
      return Boolean(targetEmail && targetTs && hEm === targetEmail && hTs === targetTs && (!targetMethod || hMethod === targetMethod));
    });
    const prev = db.loginHistory.length;
    db.loginHistory = db.loginHistory.filter((h: any) => h && !isMatched(h));
    if (db.loginHistory.length !== prev) await saveAccountsDb(db);
  }
  return res.status(200).json({ success: true, message: 'Selected login history entries deleted.' });
});

app.post('/api/db/admin/delete-requisitions-batch', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  let actor = resolveDbSessionUser(req, db);
  if (!actor && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken).catch(() => null);
    if (verified?.email) {
      const matched = (db.users || []).find(
        (u: any) => String(u?.email || '').trim().toLowerCase() === verified.email
      );
      if (matched && String(matched.status || '').toLowerCase() === 'active') {
        actor = matched;
      } else if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actor = { email: verified.email, role: 'Admin', status: 'active' };
      }
    }
  }
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
  if (!items.length) {
    return res.status(200).json({ success: true, message: 'No requisitions provided.' });
  }
  const targetIds = new Set<any>();
  const targetDocIds = new Set();
  const targetRfs = new Set();
  items.forEach((it: any) => {
    const nid = Number(it.id ?? it.numericId);
    if (Number.isFinite(nid) && nid > 0) targetIds.add(nid);
    const did = String(it.docId || it.reqId || '').trim();
    if (did) targetDocIds.add(did);
    const rf = String(it.rf_control_no || it.rfControlNo || '').trim().toLowerCase();
    if (rf) targetRfs.add(rf);
  });

  const wf = await loadWorkflowDb();
  let wfChanged = false;
  if (Array.isArray(wf.requisitions)) {
    const prev = wf.requisitions.length;
    wf.requisitions = wf.requisitions.filter((r: any) => {
      if (!r) return false;
      if (targetIds.has(Number(r.id))) return false;
      if (r.reqId && targetDocIds.has(String(r.reqId).trim())) return false;
      if (r.rf_control_no && targetRfs.has(String(r.rf_control_no).trim().toLowerCase())) return false;
      return true;
    });
    if (wf.requisitions.length !== prev) wfChanged = true;
  }
  if (Array.isArray(wf.aocs)) {
    const prev = wf.aocs.length;
    wf.aocs = wf.aocs.filter((a: any) => {
      if (!a) return false;
      if (targetIds.has(Number(a.reqId))) return false;
      if (a.reqNo && targetRfs.has(String(a.reqNo).trim().toLowerCase())) return false;
      return true;
    });
    if (wf.aocs.length !== prev) wfChanged = true;
  }
  if (Array.isArray(wf.purchaseOrders)) {
    const prev = wf.purchaseOrders.length;
    wf.purchaseOrders = wf.purchaseOrders.filter((p: any) => {
      if (!p) return false;
      if (targetIds.has(Number(p.reqId))) return false;
      if (p.reqNo && targetRfs.has(String(p.reqNo).trim().toLowerCase())) return false;
      return true;
    });
    if (wf.purchaseOrders.length !== prev) wfChanged = true;
  }
  if (wfChanged) await saveWorkflowDb(wf);

  if (Array.isArray(db.notifications)) {
    const prevNotifs = db.notifications.length;
    db.notifications = db.notifications.filter((n: any) => {
      if (!n) return false;
      const nRef = String(n.ref || '').trim().toLowerCase();
      if (targetRfs.has(nRef)) return false;
      if (nRef && targetIds.has(Number(nRef))) return false;
      return true;
    });
    if (db.notifications.length !== prevNotifs) await saveAccountsDb(db);
  }
  if (wfChanged) {
    broadcastWorkflowEvent('workflow_changed', { reason: 'requisitions_batch_deleted' });
  }
  return res.status(200).json({ success: true, message: 'Selected requisitions deleted.' });
});

async function resolveAdminActorForMirror(req: any, db: any, body: Record<string, any> = {}) {
  let actor = resolveDbSessionUser(req, db);
  if (!actor && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken).catch(() => null);
    if (verified?.email) {
      const matched = (db.users || []).find(
        (u: any) => String(u?.email || '').trim().toLowerCase() === verified.email
      );
      if (matched && String(matched.status || '').toLowerCase() === 'active') {
        actor = matched;
      } else if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actor = { email: verified.email, uid: verified.uid || '', role: 'Admin', status: 'active' };
      }
    }
  }
  return actor;
}

app.post('/api/db/admin/delete-users-batch', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const actor = await resolveAdminActorForMirror(req, db, body);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
  if (!items.length) {
    return res.status(200).json({ success: true, message: 'No users provided.' });
  }
  const actorUid = String(actor.uid || '').trim();
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const targetUids = new Set<string>();
  const targetEmails = new Set<string>();
  items.forEach((it: any) => {
    const u = String(it.uid || '').trim();
    const em = String(it.email || '').trim().toLowerCase();
    if (actorUid && u && u === actorUid) return;
    if (actorEmail && em && em === actorEmail) return;
    if (em === BOOTSTRAP_ADMIN_EMAIL) return;
    if (u) targetUids.add(u);
    if (em) targetEmails.add(em);
  });

  if (Array.isArray(db.users) && (targetUids.size || targetEmails.size)) {
    const prev = db.users.length;
    db.users = db.users.filter((u: any) => {
      if (!u) return false;
      const uUid = String(u.uid || '').trim();
      const uEm = String(u.email || '').trim().toLowerCase();
      if (uUid && targetUids.has(uUid)) return false;
      if (uEm && targetEmails.has(uEm)) return false;
      return true;
    });
    if (db.sessions && typeof db.sessions === 'object') {
      Object.keys(db.sessions).forEach((sid) => {
        const sEm = String(db.sessions[sid]?.email || '').trim().toLowerCase();
        if (sEm && targetEmails.has(sEm)) delete db.sessions[sid];
      });
    }
    if (db.passwordResets && typeof db.passwordResets === 'object') {
      targetEmails.forEach((em) => delete db.passwordResets[em]);
    }
    if (Array.isArray(db.loginHistory) && targetEmails.size) {
      db.loginHistory = db.loginHistory.filter((h: any) => !targetEmails.has(String(h?.email || '').trim().toLowerCase()));
    }
    if (db.users.length !== prev) {
      await saveAccountsDb(db);
      broadcastAdminEvent('users_changed', { reason: 'users_batch_deleted' });
    }
  }
  return res.status(200).json({ success: true, message: 'Selected accounts deleted from mirror.' });
});

app.post('/api/db/admin/delete-sig-request', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const actor = await resolveAdminActorForMirror(req, db, body);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const targetId = Number(body.id ?? body.numericId);
  const hasNumId = Number.isFinite(targetId) && targetId > 0;
  const targetReqId = String(body.requestId || body.docId || '').trim();
  const wf = await loadWorkflowDb();
  let wfChanged = false;
  if (Array.isArray(wf.changeRequests)) {
    const prev = wf.changeRequests.length;
    wf.changeRequests = wf.changeRequests.filter((cr: any) => {
      if (!cr) return false;
      if (hasNumId && Number(cr.id) === targetId) return false;
      if (targetReqId && String(cr.requestId || '').trim() === targetReqId) return false;
      return true;
    });
    if (wf.changeRequests.length !== prev) wfChanged = true;
  }
  if (wfChanged) {
    await saveWorkflowDb(wf);
    broadcastWorkflowEvent('workflow_changed', { reason: 'sig_request_deleted' });
  }
  return res.status(200).json({ success: true, message: 'Signature request deleted.' });
});

app.post('/api/db/admin/delete-sig-requests-batch', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const actor = await resolveAdminActorForMirror(req, db, body);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
  if (!items.length) {
    return res.status(200).json({ success: true, message: 'No signature requests provided.' });
  }
  const numIds = new Set(items.map((x: any) => Number(x.id ?? x.numericId)).filter((n: any) => Number.isFinite(n) && n > 0));
  const reqIds = new Set(items.map((x: any) => String(x.requestId || x.docId || '').trim()).filter(Boolean));
  const wf = await loadWorkflowDb();
  let wfChanged = false;
  if (Array.isArray(wf.changeRequests)) {
    const prev = wf.changeRequests.length;
    wf.changeRequests = wf.changeRequests.filter((cr: any) => {
      if (!cr) return false;
      if (numIds.has(Number(cr.id))) return false;
      if (cr.requestId && reqIds.has(String(cr.requestId).trim())) return false;
      return true;
    });
    if (wf.changeRequests.length !== prev) wfChanged = true;
  }
  if (wfChanged) {
    await saveWorkflowDb(wf);
    broadcastWorkflowEvent('workflow_changed', { reason: 'sig_requests_batch_deleted' });
  }
  return res.status(200).json({ success: true, message: 'Selected signature requests deleted.' });
});

function removeSigHistoryEntryFromWorkflow(wf: any, item: Record<string, any> = {}) {
  let changed = false;
  const targetId = Number(item.id ?? item.numericId);
  const hasNumId = Number.isFinite(targetId) && targetId > 0;
  const targetHistId = String(item.historyId || item.docId || '').trim();
  const targetSigUrl = String(item.signatureDataUrl || '').trim();
  const targetUid = String(item.ownerUid || item.uid || '').trim();
  const targetEmail = String(item.email || item.ownerEmail || '').trim().toLowerCase();
  const targetRoleKey = String(item.roleKey || item.role || '').trim();
  const targetNameLower = String(item.approverName || item.fullName || '').trim().toLowerCase();
  const clearActive = Boolean(item.clearActiveSignature || item.status === 'Active');

  if (Array.isArray(wf.sigHistory)) {
    const prev = wf.sigHistory.length;
    wf.sigHistory = wf.sigHistory.filter((h: any) => {
      if (!h) return false;
      if (hasNumId && Number(h.id) === targetId) return false;
      if (targetHistId && String(h.historyId || '').trim() === targetHistId) return false;
      if (targetSigUrl && String(h.signatureDataUrl || '').trim() === targetSigUrl) {
        const hUid = String(h.ownerUid || '').trim();
        const hEm = String(h.ownerEmail || h.email || '').trim().toLowerCase();
        const hNm = String(h.approverName || '').trim().toLowerCase();
        if ((targetUid && hUid === targetUid) || (targetEmail && hEm === targetEmail) || (targetNameLower && hNm === targetNameLower)) {
          return false;
        }
      }
      return true;
    });
    if (wf.sigHistory.length !== prev) changed = true;
  }

  if (clearActive) {
    if (wf.userSignatures && typeof wf.userSignatures === 'object') {
      Object.keys(wf.userSignatures).forEach((k) => {
        const uSig = wf.userSignatures[k];
        if (!uSig) return;
        const kLower = String(k || '').trim().toLowerCase();
        const uUid = String(uSig.uid || '').trim();
        const uEm = String(uSig.email || '').trim().toLowerCase();
        const uUrl = String(uSig.specimenSignature || '').trim();
        const ownerMatch = (targetUid && uUid === targetUid) || (targetEmail && (kLower === targetEmail || uEm === targetEmail));
        if (ownerMatch && (!targetSigUrl || uUrl === targetSigUrl)) {
          delete wf.userSignatures[k];
          changed = true;
        }
      });
    }
    if (wf.profiles && typeof wf.profiles === 'object' && targetRoleKey && wf.profiles[targetRoleKey]) {
      const p = wf.profiles[targetRoleKey];
      const pUrl = String(p.specimenSignature || '').trim();
      const pName = String(p.fullName || '').trim().toLowerCase();
      if ((targetSigUrl && pUrl === targetSigUrl) || (!targetSigUrl && targetNameLower && pName === targetNameLower)) {
        wf.profiles[targetRoleKey] = Object.assign({}, p, { specimenSignature: null });
        changed = true;
      }
    }
  }
  return changed;
}

app.post('/api/db/admin/delete-sig-history', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const actor = await resolveAdminActorForMirror(req, db, body);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const wf = await loadWorkflowDb();
  const wfChanged = removeSigHistoryEntryFromWorkflow(wf, body);
  if (wfChanged) {
    await saveWorkflowDb(wf);
    broadcastWorkflowEvent('workflow_changed', { reason: 'sig_history_deleted' });
  }
  return res.status(200).json({ success: true, message: 'Signature record deleted.' });
});

app.post('/api/db/admin/delete-sig-history-batch', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const actor = await resolveAdminActorForMirror(req, db, body);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }

  const items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
  if (!items.length) {
    return res.status(200).json({ success: true, message: 'No signature records provided.' });
  }
  const wf = await loadWorkflowDb();
  let wfChanged = false;
  items.forEach((it: any) => {
    if (removeSigHistoryEntryFromWorkflow(wf, it)) wfChanged = true;
  });
  if (wfChanged) {
    await saveWorkflowDb(wf);
    broadcastWorkflowEvent('workflow_changed', { reason: 'sig_history_batch_deleted' });
  }
  return res.status(200).json({ success: true, message: 'Selected signature records deleted.' });
});

app.get('/api/db/admin/users', async (req: Request, res: Response) => {
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }
  return res.status(200).json({
    success: true,
    users: db.users.map(sanitizeDbUser),
    hasDatabaseAdmin: hasDatabaseAdmin(db),
  });
});

// ---------------------------------------------------------------------------
// Signed Admin Email Action Flow (Accept / Reject Directly From Admin Email)
// ---------------------------------------------------------------------------
const EMAIL_ACTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getEmailActionSecret() {
  const explicit = String(process.env.EMAIL_ACTION_SECRET || process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const smtpPass = String(process.env.SMTP_PASS || '').trim();
  if (smtpPass) {
    return crypto.createHash('sha256').update(`leyeco-email-action-v1:${smtpPass}`).digest('hex');
  }
  return REG_OTP_PEPPER;
}

function createAdminEmailActionToken(email: any, action: any) {
  const payload = {
    e: String(email || '').trim().toLowerCase(),
    a: action === 'reject' ? 'reject' : 'accept',
    exp: Date.now() + EMAIL_ACTION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getEmailActionSecret()).update(payloadB64).digest('hex');
  return `${payloadB64}.${sig}`;
}

function verifyAdminEmailActionToken(token: any) {
  const raw = String(token || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = raw.slice(0, dotIdx);
  const sigHex = raw.slice(dotIdx + 1);
  if (!payloadB64 || !/^[0-9a-f]{64}$/i.test(sigHex)) return null;
  const expectedSig = crypto.createHmac('sha256', getEmailActionSecret()).update(payloadB64).digest('hex');
  if (!safeHexEqual(expectedSig, sigHex.toLowerCase())) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const email = String(parsed?.e || '').trim().toLowerCase();
    const action = parsed?.a === 'reject' ? 'reject' : parsed?.a === 'accept' ? 'accept' : '';
    const exp = Number(parsed?.exp || 0);
    if (!email || !EMAIL_RE.test(email) || !action || !Number.isFinite(exp) || exp <= Date.now()) {
      return null;
    }
    return { email, action, exp };
  } catch {
    return null;
  }
}

async function sendApplicantAccountStatusEmail(req: any, target: any, nextStatus: any, note = '') {
  if (!target?.email) return { sent: false, configured: false };
  const roleLabel = `${target.role || 'Staff'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
  const cleanNote = String(note || '').trim().slice(0, 300);
  if (nextStatus === 'active') {
    return await sendServerNotificationEmail(req, {
      to: [target.email],
      title: 'Account Approved & Activated',
      customSubject: 'Your Account Is Now Approved',
      message: `Hi ${target.full_name || 'User'}, your Requisition System account has been approved and activated with role: ${roleLabel}. You may now sign in.`,
      ref: target.email,
      stage: 'Account Active',
      actions: [{ label: 'Sign In to Portal', url: '/html/auth/index.html', variant: 'approve' }],
    });
  }
  if (nextStatus === 'rejected') {
    return await sendServerNotificationEmail(req, {
      to: [target.email],
      title: 'Account Registration Update',
      customSubject: 'Requisition System Account Registration Update',
      message: `Hi ${target.full_name || 'User'}, your account registration was not approved.${cleanNote ? ` Reason: ${cleanNote}` : ''} Please contact your Administrator if you need assistance.`,
      ref: target.email,
      stage: 'Registration Rejected',
      actions: [{ label: 'Open Login Portal', url: '/html/auth/index.html', variant: 'neutral' }],
    });
  }
  if (nextStatus === 'deactivated' || nextStatus === 'inactive') {
    return await sendServerNotificationEmail(req, {
      to: [target.email],
      title: 'Account Status Updated',
      customSubject: 'Requisition System Account Status Update',
      message: `Hi ${target.full_name || 'User'}, your Requisition System account status is now ${nextStatus}.`,
      ref: target.email,
      stage: `Account ${nextStatus}`,
    });
  }
  return { sent: false, configured: true };
}

function renderEmailDecisionHtml({ title, subtitle = '', bodyHtml = '', badgeText = '', badgeTone = 'info' }: any) {
  const palette: Record<string, { bg: string; fg: string; border: string }> = {
    info: { bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' },
    success: { bg: '#ecfdf5', fg: '#047857', border: '#a7f3d0' },
    danger: { bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' },
    warn: { bg: '#fffbeb', fg: '#b45309', border: '#fde68a' },
  };
  const badge = palette[badgeTone] || palette.info;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — Requisition System</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#f8fafc;color:#0f172a;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;">
  <main style="width:100%;max-width:480px;background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;padding:24px;box-shadow:0 16px 40px rgba(15,23,42,0.08);">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
      <img src="/assets/requisition-logo.webp" alt="Requisition System" width="34" height="34" style="display:block;width:34px;height:34px;object-fit:contain;background:transparent;flex:0 0 34px;" />
      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#d97706;">
        Requisition System
      </div>
    </div>
    ${badgeText ? `<div style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:${badge.bg};color:${badge.fg};border:1px solid ${badge.border};margin-bottom:10px;">${escapeHtml(badgeText)}</div>` : ''}
    <h1 style="margin:0 0 6px;font-size:20px;line-height:1.3;color:#0f172a;">${escapeHtml(title)}</h1>
    ${subtitle ? `<p style="margin:0 0 18px;font-size:13.5px;line-height:1.5;color:#475569;">${escapeHtml(subtitle)}</p>` : ''}
    ${bodyHtml}
  </main>
</body>
</html>`;
}

function buildRoleSelectOptionsHtml(selected: any, includeNone = false) {
  const roles = includeNone
    ? Array.from(ALLOWED_SECONDARY_ROLES)
    : Array.from(ALLOWED_PRIMARY_ROLES).filter((r) => r && r.toLowerCase() !== 'admin');
  const first = includeNone ? '<option value="">None</option>' : '';
  const opts = roles
    .map((r) => `<option value="${escapeHtml(r)}"${r === selected ? ' selected' : ''}>${escapeHtml(r)}</option>`)
    .join('');
  return first + opts;
}

app.get('/api/db/admin/email-decision', async (req: Request, res: Response) => {
  const verified = verifyAdminEmailActionToken(req.query?.t);
  if (!verified) {
    return res.status(400).type('html').send(
      renderEmailDecisionHtml({
        title: 'Invalid or Expired Link',
        subtitle: 'This email approval link is invalid or has expired. Open the Admin Dashboard to manage pending registrations.',
        badgeText: 'Link Expired',
        badgeTone: 'danger',
        bodyHtml: `<a href="/html/admin/dashboard.html?view=approvals" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>`,
      })
    );
  }

  const db = await loadAccountsDb();
  const target = db.users.find((u: any) => String(u.email || '').trim().toLowerCase() === verified.email);
  if (!target) {
    return res.status(404).type('html').send(
      renderEmailDecisionHtml({
        title: 'Account Not Found',
        subtitle: `No account registration was found for ${verified.email}.`,
        badgeText: 'Not Found',
        badgeTone: 'warn',
        bodyHtml: `<a href="/html/admin/dashboard.html?view=approvals" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>`,
      })
    );
  }

  const statusLower = String(target.status || 'pending').toLowerCase();
  if (statusLower === 'active' || statusLower === 'rejected') {
    const isActive = statusLower === 'active';
    const roleLabel = `${target.role || 'Staff'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
    return res.status(200).type('html').send(
      renderEmailDecisionHtml({
        title: isActive ? 'Account Already Approved' : 'Registration Already Rejected',
        subtitle: `${target.full_name || target.email} (${target.email}) is already ${isActive ? `active with role ${roleLabel}` : 'marked rejected'}.`,
        badgeText: isActive ? 'Active' : 'Rejected',
        badgeTone: isActive ? 'success' : 'danger',
        bodyHtml: `<a href="/html/admin/dashboard.html?view=${isActive ? 'active-users' : 'approvals'}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>`,
      })
    );
  }

  const isReject = verified.action === 'reject';
  const defaultRole = target.role || 'Requestor';
  const defaultSec = target.secondary_role || '';
  const bodyHtml = `
    <div style="background:#f1f5f9;border-radius:12px;padding:12px 14px;font-size:13.5px;line-height:1.55;margin-bottom:18px;">
      <div><strong>Name:</strong> ${escapeHtml(target.full_name || '-')}</div>
      <div><strong>Email:</strong> ${escapeHtml(target.email)}</div>
      <div><strong>Department:</strong> ${escapeHtml(target.department || '-')}</div>
      <div><strong>Requested Role:</strong> ${escapeHtml(defaultRole)}${defaultSec ? ` + ${escapeHtml(defaultSec)}` : ''}</div>
    </div>
    <form method="POST" action="/api/db/admin/email-decision" style="display:flex;flex-direction:column;gap:12px;">
      <input type="hidden" name="t" value="${escapeHtml(String(req.query?.t || ''))}" />
      ${isReject ? `
        <label style="font-size:13px;font-weight:600;color:#334155;">
          Rejection Reason (optional)
          <input type="text" name="note" maxlength="300" placeholder="Enter reason to send to applicant..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;" />
        </label>
        <button type="submit" name="decision" value="rejected" style="padding:12px 18px;border:none;border-radius:10px;background:#dc2626;color:#ffffff;font-weight:700;font-size:14px;cursor:pointer;">
          Confirm Reject Registration
        </button>
        <button type="submit" name="decision" value="active" style="padding:10px 16px;border:1px solid #cbd5e1;border-radius:10px;background:#ffffff;color:#0f172a;font-weight:600;font-size:13.5px;cursor:pointer;">
          Approve &amp; Activate Instead
        </button>
      ` : `
        <label style="font-size:13px;font-weight:600;color:#334155;">
          Assign Primary Role
          <select name="role" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#ffffff;">
            ${buildRoleSelectOptionsHtml(defaultRole, false)}
          </select>
        </label>
        <label style="font-size:13px;font-weight:600;color:#334155;">
          Secondary Role (Optional)
          <select name="secondary_role" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#ffffff;">
            ${buildRoleSelectOptionsHtml(defaultSec, true)}
          </select>
        </label>
        <button type="submit" name="decision" value="active" style="padding:12px 18px;border:none;border-radius:10px;background:#16a34a;color:#ffffff;font-weight:700;font-size:14px;cursor:pointer;">
          Confirm Approve &amp; Activate Account
        </button>
        <button type="submit" name="decision" value="rejected" style="padding:10px 16px;border:1px solid #fecaca;border-radius:10px;background:#fef2f2;color:#b91c1c;font-weight:600;font-size:13.5px;cursor:pointer;">
          Reject Registration Instead
        </button>
      `}
    </form>
  `;

  return res.status(200).type('html').send(
    renderEmailDecisionHtml({
      title: isReject ? 'Reject Registration?' : 'Approve & Activate Account?',
      subtitle: 'Confirm your decision below. This updates the Admin Dashboard live and sends an email notification to the applicant.',
      badgeText: 'Admin Email Review',
      badgeTone: isReject ? 'danger' : 'warn',
      bodyHtml,
    })
  );
});

app.post(
  '/api/db/admin/email-decision',
  express.urlencoded({ extended: false }),
  async (req, res) => {
    const wantsJson = String(req.headers.accept || '').includes('application/json');
    const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
    const verified = verifyAdminEmailActionToken(body.t);
    if (!verified) {
      if (wantsJson) return res.status(400).json({ success: false, error: 'Invalid or expired action link.' });
      return res.status(400).type('html').send(
        renderEmailDecisionHtml({
          title: 'Invalid or Expired Link',
          subtitle: 'This action link is invalid or expired. Please approve or reject from the Admin Dashboard.',
          badgeText: 'Link Expired',
          badgeTone: 'danger',
          bodyHtml: `<a href="/html/admin/dashboard.html?view=approvals" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>`,
        })
      );
    }

    const db = await loadAccountsDb();
    const target = db.users.find((u: any) => String(u.email || '').trim().toLowerCase() === verified.email);
    if (!target) {
      if (wantsJson) return res.status(404).json({ success: false, error: 'User account not found.' });
      return res.status(404).type('html').send(
        renderEmailDecisionHtml({
          title: 'Account Not Found',
          subtitle: `No account found for ${verified.email}.`,
          badgeText: 'Not Found',
          badgeTone: 'warn',
          bodyHtml: `<a href="/html/admin/dashboard.html?view=approvals" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>`,
        })
      );
    }

    const requestedDecision = String(body.decision || (verified.action === 'reject' ? 'rejected' : 'active')).toLowerCase();
    const nextStatus = requestedDecision === 'rejected' ? 'rejected' : 'active';
    const rawRole = String(body.role || target.role || 'Requestor').trim();
    const nextRole =
      ALLOWED_PRIMARY_ROLES.has(rawRole) && rawRole.toLowerCase() !== 'admin' && rawRole
        ? rawRole
        : target.role || 'Requestor';
    const rawSec = body.secondary_role !== undefined ? String(body.secondary_role).trim() : (target.secondary_role || '');
    const nextSec = ALLOWED_SECONDARY_ROLES.has(rawSec) && rawSec !== nextRole ? rawSec : '';
    const note = String(body.note || '').trim().slice(0, 300);

    target.status = nextStatus;
    if (nextStatus === 'active') {
      target.role = nextRole;
      target.secondary_role = nextSec;
      const roleLabel = `${target.role || 'Staff'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
      addDbUserNotification(db, {
        targetUid: target.uid || '',
        targetEmail: target.email,
        targetRole: 'User',
        title: 'Account Activated',
        message: `Administrator activated your account and assigned role ${roleLabel}.`,
        type: 'info',
        ref: target.email,
      });
    }
    target.updated_at = dbNowIso();
    target.reviewed_via = 'email';
    await saveAccountsDb(db);

    const mailRes = await sendApplicantAccountStatusEmail(req, target, nextStatus, note).catch(() => ({ sent: false }));
    const emailNotified = Boolean(mailRes?.sent);

    broadcastAdminEvent('users_changed', {
      reason: nextStatus === 'active' ? 'email_approved' : 'email_rejected',
      emailNotified,
      user: sanitizeDbUser(target),
    });

    if (wantsJson) {
      return res.status(200).json({
        success: true,
        emailNotified,
        user: sanitizeDbUser(target),
      });
    }

    const isApproved = nextStatus === 'active';
    const roleLabel = `${target.role || 'Requestor'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
    return res.status(200).type('html').send(
      renderEmailDecisionHtml({
        title: isApproved ? 'Account Approved & Activated' : 'Registration Rejected',
        subtitle: isApproved
          ? `${target.full_name || target.email} (${target.email}) is now active with role ${roleLabel}. Your Admin Dashboard updated live.`
          : `${target.full_name || target.email} (${target.email}) has been rejected. Your Admin Dashboard updated live.`,
        badgeText: emailNotified ? 'Email Notification Sent to Applicant' : 'Updated in Database',
        badgeTone: isApproved ? 'success' : 'danger',
        bodyHtml: `
          <div style="font-size:13px;color:#475569;margin-bottom:18px;">
            ${emailNotified
              ? `An automatic notification email was sent to <strong>${escapeHtml(target.email)}</strong>.`
              : `Account status was saved, though the email notification to ${escapeHtml(target.email)} could not be sent right now.`}
          </div>
          <a href="/html/admin/dashboard.html?view=${isApproved ? 'active-users' : 'approvals'}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Admin Dashboard</a>
        `,
      })
    );
  }
);

function createSigEmailActionToken(requestId: any, action: any) {
  const payload = {
    type: 'sig',
    id: String(requestId || '').trim(),
    a: action === 'reject' ? 'reject' : 'accept',
    exp: Date.now() + EMAIL_ACTION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getEmailActionSecret()).update(payloadB64).digest('hex');
  return `${payloadB64}.${sig}`;
}

function verifySigEmailActionToken(token: any) {
  const raw = String(token || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = raw.slice(0, dotIdx);
  const sigHex = raw.slice(dotIdx + 1);
  if (!payloadB64 || !/^[0-9a-f]{64}$/i.test(sigHex)) return null;
  const expectedSig = crypto.createHmac('sha256', getEmailActionSecret()).update(payloadB64).digest('hex');
  if (!safeHexEqual(expectedSig, sigHex.toLowerCase())) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const requestId = String(parsed?.id || '').trim();
    const action = parsed?.a === 'reject' ? 'reject' : parsed?.a === 'accept' ? 'accept' : '';
    const exp = Number(parsed?.exp || 0);
    if (parsed?.type !== 'sig' || !requestId || !action || !Number.isFinite(exp) || exp <= Date.now()) {
      return null;
    }
    return { requestId, action, exp };
  } catch {
    return null;
  }
}

function sanitizeSignatureDataUrl(raw: any) {
  const val = String(raw || '').trim();
  if (!val || val.length > 900000) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    return val;
  }
  return '';
}

function renderSigComparisonHtmlBlock(oldSigRaw: any, newSigRaw: any) {
  const oldSrc = sanitizeSignatureDataUrl(oldSigRaw);
  const newSrc = sanitizeSignatureDataUrl(newSigRaw);
  return `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;">
      <div style="border:1px solid #cbd5e1;border-radius:12px;padding:10px;background:#f8fafc;text-align:center;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;margin-bottom:6px;">Old / Current Signature</div>
        <div style="height:86px;display:flex;align-items:center;justify-content:center;background:#ffffff;border:1px dashed #cbd5e1;border-radius:8px;overflow:hidden;padding:6px;">
          ${oldSrc ? `<img src="${escapeHtml(oldSrc)}" alt="Current signature" style="max-width:100%;max-height:74px;object-fit:contain;" />` : `<span style="font-size:12px;color:#94a3b8;">No prior signature</span>`}
        </div>
      </div>
      <div style="border:1px solid #93c5fd;border-radius:12px;padding:10px;background:#eff6ff;text-align:center;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#1d4ed8;margin-bottom:6px;">New Signature</div>
        <div style="height:86px;display:flex;align-items:center;justify-content:center;background:#ffffff;border:1px dashed #93c5fd;border-radius:8px;overflow:hidden;padding:6px;">
          ${newSrc ? `<img src="${escapeHtml(newSrc)}" alt="New signature" style="max-width:100%;max-height:74px;object-fit:contain;" />` : `<span style="font-size:12px;color:#94a3b8;">Not provided</span>`}
        </div>
      </div>
    </div>
  `;
}

app.get('/api/db/admin/sig-email-decision', async (req: Request, res: Response) => {
  const verified = verifySigEmailActionToken(req.query?.t);
  if (!verified) {
    return res.status(400).type('html').send(
      renderEmailDecisionHtml({
        title: 'Invalid or Expired Link',
        subtitle: 'This signature approval link is invalid or expired. Open the Admin Dashboard to review pending signature requests.',
        badgeText: 'Link Expired',
        badgeTone: 'danger',
        bodyHtml: `<a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>`,
      })
    );
  }

  const wf = await loadWorkflowDb();
  const cr = wf.changeRequests.find((item) => String(item?.id || '') === verified.requestId);
  if (!cr) {
    return res.status(404).type('html').send(
      renderEmailDecisionHtml({
        title: 'Signature Request Not Found',
        subtitle: `No signature change request was found for reference ${verified.requestId}.`,
        badgeText: 'Not Found',
        badgeTone: 'warn',
        bodyHtml: `<a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>`,
      })
    );
  }

  const reqEmail = String(cr.ownerEmail || cr.email || '').trim().toLowerCase();
  const oldSig = cr.currentSignature || (reqEmail && wf.userSignatures?.[reqEmail]?.specimenSignature) || wf.profiles?.[cr.roleKey]?.specimenSignature || '';
  const statusLower = String(cr.status || 'pending').toLowerCase();
  if (statusLower === 'approved' || statusLower === 'rejected') {
    const isApproved = statusLower === 'approved';
    return res.status(200).type('html').send(
      renderEmailDecisionHtml({
        title: isApproved ? 'Signature Request Already Approved' : 'Signature Request Already Rejected',
        subtitle: `${cr.approverName || reqEmail || 'User'} (${cr.role || cr.roleKey || 'Staff'}) was already marked ${statusLower}${cr.reviewedAt ? ` on ${cr.reviewedAt}` : ''}.`,
        badgeText: isApproved ? 'Approved' : 'Rejected',
        badgeTone: isApproved ? 'success' : 'danger',
        bodyHtml: `
          ${renderSigComparisonHtmlBlock(oldSig, cr.proposedSignature)}
          <a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>
        `,
      })
    );
  }

  const isReject = verified.action === 'reject';
  const roleDisp = String(cr.role || cr.roleKey || 'Staff').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head');
  const bodyHtml = `
    <div style="background:#f1f5f9;border-radius:12px;padding:12px 14px;font-size:13.5px;line-height:1.55;margin-bottom:14px;">
      <div><strong>Requester:</strong> ${escapeHtml(cr.approverName || '-')}</div>
      ${reqEmail ? `<div><strong>Email:</strong> ${escapeHtml(reqEmail)}</div>` : ''}
      <div><strong>Role &amp; Dept:</strong> ${escapeHtml(roleDisp)}${cr.department ? ` • ${escapeHtml(cr.department)}` : ''}</div>
      ${cr.proposedName ? `<div><strong>Proposed Name:</strong> ${escapeHtml(cr.proposedName)}</div>` : ''}
      <div><strong>Reason:</strong> ${escapeHtml(cr.reason || '-')}</div>
    </div>
    ${renderSigComparisonHtmlBlock(oldSig, cr.proposedSignature)}
    <form method="POST" action="/api/db/admin/sig-email-decision" style="display:flex;flex-direction:column;gap:12px;">
      <input type="hidden" name="t" value="${escapeHtml(String(req.query?.t || ''))}" />
      ${isReject ? `
        <label style="font-size:13px;font-weight:600;color:#334155;">
          Rejection Note (optional)
          <input type="text" name="note" maxlength="300" placeholder="Reason for rejecting signature change..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;" />
        </label>
        <button type="submit" name="decision" value="rejected" style="padding:12px 18px;border:none;border-radius:10px;background:#dc2626;color:#ffffff;font-weight:700;font-size:14px;cursor:pointer;">
          Confirm Reject Signature Change
        </button>
        <button type="submit" name="decision" value="approved" style="padding:10px 16px;border:1px solid #cbd5e1;border-radius:10px;background:#ffffff;color:#0f172a;font-weight:600;font-size:13.5px;cursor:pointer;">
          Approve &amp; Activate New Signature Instead
        </button>
      ` : `
        <button type="submit" name="decision" value="approved" style="padding:12px 18px;border:none;border-radius:10px;background:#16a34a;color:#ffffff;font-weight:700;font-size:14px;cursor:pointer;">
          Confirm Accept &amp; Activate New Signature
        </button>
        <button type="submit" name="decision" value="rejected" style="padding:10px 16px;border:1px solid #fecaca;border-radius:10px;background:#fef2f2;color:#b91c1c;font-weight:600;font-size:13.5px;cursor:pointer;">
          Reject Request Instead
        </button>
      `}
    </form>
  `;

  return res.status(200).type('html').send(
    renderEmailDecisionHtml({
      title: isReject ? 'Reject Signature Change Request?' : 'Approve Signature Change Request?',
      subtitle: 'Review the current and proposed signatures below. Confirming updates the Admin Dashboard and the user\'s app live, and sends an email notification.',
      badgeText: 'Admin Signature Review',
      badgeTone: isReject ? 'danger' : 'warn',
      bodyHtml,
    })
  );
});

app.post(
  '/api/db/admin/sig-email-decision',
  express.urlencoded({ extended: false }),
  async (req, res) => {
    const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
    const verified = verifySigEmailActionToken(body.t);
    if (!verified) {
      return res.status(400).type('html').send(
        renderEmailDecisionHtml({
          title: 'Invalid or Expired Link',
          subtitle: 'This signature action link is invalid or expired. Please review from the Admin Dashboard.',
          badgeText: 'Link Expired',
          badgeTone: 'danger',
          bodyHtml: `<a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>`,
        })
      );
    }

    const wf = await loadWorkflowDb();
    const db = await loadAccountsDb();
    const crIdx = wf.changeRequests.findIndex((item) => String(item?.id || '') === verified.requestId);
    if (crIdx === -1) {
      return res.status(404).type('html').send(
        renderEmailDecisionHtml({
          title: 'Signature Request Not Found',
          subtitle: `No signature request found for reference ${verified.requestId}.`,
          badgeText: 'Not Found',
          badgeTone: 'warn',
          bodyHtml: `<a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>`,
        })
      );
    }

    const cr = wf.changeRequests[crIdx];
    const reqEmail = String(cr.ownerEmail || cr.email || '').trim().toLowerCase();
    const matchedUser = db.users.find(
      (u: any) =>
        (cr.ownerUid && u.uid && String(u.uid) === String(cr.ownerUid)) ||
        (reqEmail && String(u.email || '').trim().toLowerCase() === reqEmail)
    ) || null;
    const effectiveEmail = reqEmail || String(matchedUser?.email || '').trim().toLowerCase();
    const oldSig = cr.currentSignature || (effectiveEmail && wf.userSignatures?.[effectiveEmail]?.specimenSignature) || wf.profiles?.[cr.roleKey]?.specimenSignature || null;

    if (cr.status === 'approved' || cr.status === 'rejected') {
      const alreadyApproved = cr.status === 'approved';
      return res.status(200).type('html').send(
        renderEmailDecisionHtml({
          title: alreadyApproved ? 'Signature Request Already Approved' : 'Signature Request Already Rejected',
          subtitle: `${cr.approverName || effectiveEmail} has already been ${cr.status}.`,
          badgeText: alreadyApproved ? 'Approved' : 'Rejected',
          badgeTone: alreadyApproved ? 'success' : 'danger',
          bodyHtml: `
            ${renderSigComparisonHtmlBlock(oldSig, cr.proposedSignature)}
            <a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>
          `,
        })
      );
    }

    const requestedDecision = String(body.decision || (verified.action === 'reject' ? 'rejected' : 'approved')).toLowerCase();
    const isApproved = requestedDecision === 'approved' || requestedDecision === 'approve';
    const note = String(body.note || '').trim().slice(0, 300);
    const nowText = dbDisplayNow();

    cr.status = isApproved ? 'approved' : 'rejected';
    cr.reviewedAt = nowText;
    cr.reviewedVia = 'email';
    cr.needsCloudSync = true;
    cr.adminNote = note;
    if (effectiveEmail) {
      cr.email = effectiveEmail;
      cr.ownerEmail = effectiveEmail;
    }
    if (!cr.currentSignature && oldSig) {
      cr.currentSignature = oldSig;
    }

    const nextName = cr.proposedName ? cr.proposedName : (cr.approverName || matchedUser?.full_name || cr.roleKey || 'Staff User');
    if (isApproved) {
      wf.sigHistory.forEach((h: any) => {
        if (!h || h.status !== 'Active') return;
        const hEmail = String(h.ownerEmail || h.email || '').trim().toLowerCase();
        const sameUser = (effectiveEmail && hEmail && hEmail === effectiveEmail) || (!hEmail && h.roleKey === cr.roleKey);
        if (sameUser) {
          h.status = 'Archived';
        }
      });

      if (effectiveEmail || cr.ownerUid || matchedUser?.uid) {
        const existingRec = (effectiveEmail && wf.userSignatures[effectiveEmail]) || {};
        wf.userSignatures[effectiveEmail || String(cr.ownerUid || matchedUser?.uid)] = Object.assign({}, existingRec, {
          uid: cr.ownerUid || matchedUser?.uid || existingRec.uid || '',
          email: effectiveEmail || existingRec.email || '',
          fullName: nextName,
          role: cr.role || matchedUser?.role || existingRec.role || 'Staff',
          roleKey: cr.roleKey || cr.role || existingRec.roleKey || 'Staff',
          department: cr.department || matchedUser?.department || existingRec.department || 'Requisition System',
          previousSignature: oldSig || existingRec.specimenSignature || null,
          specimenSignature: cr.proposedSignature,
          registeredAt: existingRec.registeredAt || nowText,
          updatedAt: nowText,
        });
      }

      const roleKeyLower = String(cr.roleKey || '').trim().toLowerCase();
      const isSharedRequestorSlot = roleKeyLower === 'requestor' || roleKeyLower === 'requester';
      if (cr.roleKey && !isSharedRequestorSlot) {
        const curProfile = wf.profiles?.[cr.roleKey] || {};
        const curProfEmail = String(curProfile.email || '').trim().toLowerCase();
        if (!curProfEmail || !effectiveEmail || curProfEmail === effectiveEmail || curProfile.simulateFirstLogin) {
          wf.profiles[cr.roleKey] = Object.assign({}, curProfile, {
            key: cr.roleKey,
            fullName: nextName,
            role: curProfile.role || cr.role || cr.roleKey,
            roleLabel: curProfile.roleLabel || cr.role || cr.roleKey,
            department: cr.department || curProfile.department || matchedUser?.department || 'Requisition System',
            email: effectiveEmail || curProfile.email || '',
            nameOverridden: Boolean(cr.proposedName),
            specimenSignature: cr.proposedSignature,
            registeredAt: nowText,
            simulateFirstLogin: false,
          });
        }
      }

      if (cr.proposedName && matchedUser) {
        matchedUser.full_name = nextName;
        matchedUser.updated_at = dbNowIso();
      }

      wf.sigHistory.unshift({
        id: Date.now() + 1,
        ownerUid: cr.ownerUid || matchedUser?.uid || undefined,
        email: effectiveEmail || undefined,
        ownerEmail: effectiveEmail || undefined,
        roleKey: cr.roleKey,
        approverName: nextName,
        role: cr.role || matchedUser?.role || cr.roleKey,
        department: cr.department || matchedUser?.department || '',
        previousSignature: oldSig || null,
        signatureDataUrl: cr.proposedSignature,
        status: 'Active',
        reason: `Admin Approved Change Request: ${cr.reason || ''}`,
        timestamp: nowText,
      });
    }

    addDbUserNotification(db, {
      targetUid: cr.ownerUid || matchedUser?.uid || '',
      targetEmail: effectiveEmail,
      targetRole: (cr.ownerUid || matchedUser?.uid) ? 'User' : (cr.roleKey || 'Requestor'),
      title: isApproved ? 'Signature Request Approved' : 'Signature Request Rejected',
      message: isApproved
        ? `Administrator approved your signature change request. Your new signature is now active.`
        : `Administrator rejected your signature change request.${note ? ` Reason: ${note}` : ''} Your previous signature remains active.`,
      type: isApproved ? 'signature' : 'warning',
      ref: String(cr.id),
    });

    await saveWorkflowDb(wf);
    await saveAccountsDb(db);

    const portalPath = '/' + String(roleRedirectForDb(matchedUser?.role || cr.role || cr.roleKey)).replace(/^\.\.\//, 'html/');
    let emailNotified = false;
    if (effectiveEmail && EMAIL_RE.test(effectiveEmail)) {
      const mailRes = await sendServerNotificationEmail(req, {
        to: [effectiveEmail],
        title: isApproved ? 'Signature Change Request Approved' : 'Signature Change Request Rejected',
        customSubject: isApproved
          ? 'Your Signature Change Was Approved'
          : 'Update on Your Signature Change Request',
        message: isApproved
          ? `Hi ${nextName}, your signature change request has been approved by the Administrator. Your new signature is now active, and both your old and updated signatures are recorded in your Change Signature panel.`
          : `Hi ${nextName}, your signature change request was not approved by the Administrator.${note ? ` Reason: ${note}` : ''} Your previous signature remains active.`,
        ref: `SIG-REQ-${cr.id}`,
        stage: isApproved ? 'Signature Updated' : 'Request Rejected',
        actions: [{ label: 'Open Change Signature in App', url: portalPath, variant: isApproved ? 'approve' : 'neutral' }],
      }).catch(() => ({ sent: false }));
      emailNotified = Boolean(mailRes?.sent);
    }

    if (cr.proposedName && matchedUser) {
      broadcastAdminEvent('users_changed', {
        reason: 'profile_updated',
        user: sanitizeDbUser(matchedUser),
      });
    }

    broadcastWorkflowEvent('workflow_changed', {
      reason: isApproved ? 'sig_email_approved' : 'sig_email_rejected',
      ref: String(cr.id),
      ownerEmail: effectiveEmail,
      approverName: nextName,
      emailNotified,
      changeRequest: {
        id: cr.id,
        status: cr.status,
        reviewedAt: cr.reviewedAt,
        approverName: nextName,
        ownerEmail: effectiveEmail,
      },
    });

    return res.status(200).type('html').send(
      renderEmailDecisionHtml({
        title: isApproved ? 'Signature Request Approved & Activated' : 'Signature Request Rejected',
        subtitle: isApproved
          ? `${nextName}${effectiveEmail ? ` (${effectiveEmail})` : ''} now has their new signature active. Both the Admin Dashboard and the user's app updated live.`
          : `${nextName}${effectiveEmail ? ` (${effectiveEmail})` : ''}'s signature change request was rejected. Both the Admin Dashboard and the user's app updated live.`,
        badgeText: emailNotified ? 'Email Notification Sent to User' : 'Updated Live in System',
        badgeTone: isApproved ? 'success' : 'danger',
        bodyHtml: `
          ${renderSigComparisonHtmlBlock(oldSig, cr.proposedSignature)}
          <div style="font-size:13px;color:#475569;margin-bottom:18px;">
            ${effectiveEmail
              ? (emailNotified
                  ? `An email notification was sent to <strong>${escapeHtml(effectiveEmail)}</strong>.`
                  : `Decision saved live, though email delivery to ${escapeHtml(effectiveEmail)} could not be sent right now.`)
              : 'Decision saved and broadcast live to active sessions.'}
          </div>
          <a href="/html/admin/dashboard.html?view=sig-requests" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#1d4ed8;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;">Open Signature Registry</a>
        `,
      })
    );
  }
);

app.post('/api/db/admin/approve-user', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const targetEmail = String(body.email || '').trim().toLowerCase();
  let target =
    db.users.find((u: any) => Number(u.id) === Number(body.user_id)) ||
    (targetEmail ? db.users.find((u: any) => String(u.email || '').trim().toLowerCase() === targetEmail) : null);

  if (!target && targetEmail && EMAIL_RE.test(targetEmail)) {
    target = {
      id: Number(body.user_id) || Date.now() + Math.floor(Math.random() * 1000),
      uid: body.uid ? String(body.uid).trim().slice(0, 128) : null,
      full_name: String(body.full_name || targetEmail.split('@')[0]).trim().slice(0, 120),
      email: targetEmail,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: '',
      department: String(body.department || 'Administration').trim().slice(0, 120),
      gender: String(body.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
      role: 'Requestor',
      secondary_role: '',
      status: 'pending',
      avatar_url: null,
      created_at: dbNowIso(),
      updated_at: dbNowIso(),
      last_login_at: null,
    };
    db.users.push(target);
  }
  if (!target) return res.status(404).json({ success: false, error: 'User account not found.' });

  const nextStatus = ['pending', 'active', 'inactive', 'deactivated', 'rejected'].includes(String(body.status || ''))
    ? String(body.status)
    : target.status;
  const nextRole =
    body.role !== undefined && String(body.role).trim() && ALLOWED_PRIMARY_ROLES.has(String(body.role).trim())
      ? String(body.role).trim()
      : target.role;
  const rawSec = body.secondary_role !== undefined ? String(body.secondary_role).trim() : (target.secondary_role || '');
  const nextSec = ALLOWED_SECONDARY_ROLES.has(rawSec) && rawSec !== nextRole ? rawSec : '';

  if (body.uid && !target.uid) target.uid = String(body.uid).trim().slice(0, 128);
  target.status = nextStatus;
  target.role = nextRole;
  target.secondary_role = nextSec;
  target.updated_at = dbNowIso();
  target.reviewed_via = 'dashboard';
  if (nextStatus === 'active') {
    const roleLabel = `${target.role || 'Staff'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
    addDbUserNotification(db, {
      targetUid: target.uid || '',
      targetEmail: target.email,
      targetRole: 'User',
      title: 'Account Activated',
      message: `Administrator activated your account and assigned role ${roleLabel}.`,
      type: 'info',
      ref: target.email,
    });
  }
  await saveAccountsDb(db);

  const note = String(body.note || '').trim();
  const mailRes = await sendApplicantAccountStatusEmail(req, target, nextStatus, note).catch(() => ({ sent: false }));
  const emailNotified = Boolean(mailRes?.sent);

  broadcastAdminEvent('users_changed', {
    reason: nextStatus === 'active' ? 'dashboard_approved' : `dashboard_${nextStatus}`,
    emailNotified,
    user: sanitizeDbUser(target),
  });

  return res.status(200).json({
    success: true,
    emailNotified,
    user: sanitizeDbUser(target),
    message: `Updated ${target.full_name} to '${nextStatus}'${nextRole ? ` (${nextRole})` : ''}${emailNotified ? ' — email sent to applicant.' : '.'}`,
  });
});

app.post('/api/db/admin/update-role', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const targetEmail = String(body.email || '').trim().toLowerCase();
  let target =
    db.users.find((u: any) => Number(u.id) === Number(body.user_id)) ||
    (targetEmail ? db.users.find((u: any) => String(u.email || '').trim().toLowerCase() === targetEmail) : null);

  if (!target && targetEmail && EMAIL_RE.test(targetEmail)) {
    target = {
      id: Number(body.user_id) || Date.now() + Math.floor(Math.random() * 1000),
      uid: body.uid ? String(body.uid).trim().slice(0, 128) : null,
      full_name: String(body.full_name || targetEmail.split('@')[0]).trim().slice(0, 120),
      email: targetEmail,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: '',
      department: String(body.department || 'Administration').trim().slice(0, 120),
      gender: String(body.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
      role: 'Requestor',
      secondary_role: '',
      status: 'active',
      avatar_url: null,
      created_at: dbNowIso(),
      updated_at: dbNowIso(),
      last_login_at: null,
    };
    db.users.push(target);
  }
  if (!target) return res.status(404).json({ success: false, error: 'User account not found.' });
  if (Array.isArray(body.roles)) {
    const dedupRoles: string[] = [];
    const seenKeys = new Set<string>();
    const targetWasAdmin = String(target.role || '').trim().toLowerCase() === 'admin' || String(target.role || '').trim().toLowerCase() === 'super_admin';
    for (const r of body.roles) {
      const clean = String(r || '').trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if ((lower === 'admin' || lower === 'super_admin') && !targetWasAdmin) continue;
      if (!ALLOWED_PRIMARY_ROLES.has(clean) && !ALLOWED_SECONDARY_ROLES.has(clean)) continue;
      if (seenKeys.has(lower)) continue;
      seenKeys.add(lower);
      dedupRoles.push(clean);
    }
    if (dedupRoles.length) {
      target.roles = dedupRoles.slice(0, 12);
      target.role = target.roles[0];
      target.secondary_role = target.roles[1] || '';
    }
  } else {
    if (body.role !== undefined && ALLOWED_PRIMARY_ROLES.has(String(body.role).trim())) {
      target.role = String(body.role).trim();
    }
    if (body.secondary_role !== undefined) {
      const rawSec = String(body.secondary_role).trim();
      target.secondary_role = ALLOWED_SECONDARY_ROLES.has(rawSec) && rawSec !== target.role ? rawSec : '';
    }
    target.roles = [target.role, target.secondary_role].filter(Boolean);
  }
  if (body.department !== undefined && String(body.department).trim()) {
    target.department = String(body.department).trim().slice(0, 120);
  }
  target.updated_at = dbNowIso();
  await saveAccountsDb(db);

  let emailNotified = false;
  if (target.email) {
    const roleLabel = `${target.role}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
    const mailRes = await sendServerNotificationEmail(req, {
      to: [target.email],
      title: 'System Role Updated',
      customSubject: 'Your System Role Was Updated',
      message: `Hi ${target.full_name || 'User'}, the Administrator updated your system role assignment to: ${roleLabel}.`,
      ref: target.email,
      stage: 'Role Assignment',
      actions: [{ label: 'Sign In to Portal', url: '/html/auth/index.html', variant: 'primary' }],
    }).catch(() => ({ sent: false }));
    emailNotified = Boolean(mailRes?.sent);
  }

  broadcastAdminEvent('users_changed', {
    reason: 'role_updated',
    emailNotified,
    user: sanitizeDbUser(target),
  });

  return res.status(200).json({
    success: true,
    emailNotified,
    user: sanitizeDbUser(target),
    message: `Updated ${target.full_name} role to ${target.role}.`,
  });
});

app.post('/api/db/admin/delete-user', async (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const actor = resolveDbSessionUser(req, db);
  if (!actor) {
    return res.status(401).json({ success: false, authorized: false, error: 'Sign in required.' });
  }
  if (String(actor.role || '').toLowerCase() !== 'admin' && String(actor.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ success: false, authorized: false, redirect: roleRedirectForDb(actor.role) });
  }
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  const targetEmail = String(body.email || '').trim().toLowerCase();
  const targetUid = String(body.uid || '').trim();
  const targetIdx = db.users.findIndex(
    (u: any) =>
      Number(u.id) === Number(body.user_id) ||
      (targetUid && u.uid && String(u.uid) === targetUid) ||
      (targetEmail && String(u.email || '').trim().toLowerCase() === targetEmail)
  );
  if (targetIdx === -1) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }
  const target = db.users[targetIdx];
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const tEmail = String(target.email || '').trim().toLowerCase();
  if (tEmail && actorEmail && tEmail === actorEmail) {
    return res.status(400).json({ success: false, error: 'You cannot delete your own active Admin account.' });
  }
  const targetRoleLower = String(target.role || '').trim().toLowerCase();
  if (targetRoleLower === 'admin' || targetRoleLower === 'super_admin') {
    const activeAdmins = db.users.filter((u: any) => {
      const r = String(u?.role || '').trim().toLowerCase();
      return String(u?.status || '').toLowerCase() === 'active' && (r === 'admin' || r === 'super_admin');
    });
    if (activeAdmins.length <= 1 && String(target.status || '').toLowerCase() === 'active') {
      return res.status(400).json({ success: false, error: 'Cannot delete the last active Administrator account.' });
    }
  }

  db.users.splice(targetIdx, 1);
  if (tEmail && db.passwordResets && db.passwordResets[tEmail]) {
    delete db.passwordResets[tEmail];
  }
  if (db.sessions && typeof db.sessions === 'object') {
    Object.keys(db.sessions).forEach((sid) => {
      if (String(db.sessions[sid]?.email || '').trim().toLowerCase() === tEmail) {
        delete db.sessions[sid];
      }
    });
  }
  if (Array.isArray(db.loginHistory) && tEmail) {
    db.loginHistory = db.loginHistory.filter(
      (h: any) => String(h?.email || '').trim().toLowerCase() !== tEmail
    );
  }
  await saveAccountsDb(db);

  let emailNotified = false;
  if (tEmail) {
    const roleLabel = `${target.role || 'Staff'}${target.secondary_role ? ' + ' + target.secondary_role : ''}`;
    const mailRes = await sendServerNotificationEmail(req, {
      to: [tEmail],
      title: 'Account Removed',
      customSubject: 'Requisition System Account Removed by Administrator',
      message: `Hi ${target.full_name || 'User'}, your Requisition System account (${roleLabel}) has been removed by the Administrator.`,
      ref: tEmail,
      stage: 'Account Deleted',
    }).catch(() => ({ sent: false }));
    emailNotified = Boolean(mailRes?.sent);
  }

  broadcastAdminEvent('users_changed', {
    reason: 'user_deleted',
    emailNotified,
    user: sanitizeDbUser(target),
  });

  return res.status(200).json({
    success: true,
    emailNotified,
    deletedUser: sanitizeDbUser(target),
    message: `Deleted account ${target.full_name || tEmail} (${target.role || 'Staff'}).`,
  });
});

app.post('/api/db/admin/sync-firestore-user', async (req, res) => {
  if (req.headers['x-requested-with'] !== 'LeyecoApp' || !isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, error: 'Forbidden request origin.' });
  }
  const db = await loadAccountsDb();
  const body: Record<string, any> = req.body && typeof req.body === 'object' ? req.body : {};
  let actor = resolveDbSessionUser(req, db);
  let actorIsAdmin = Boolean(
    actor &&
      (String(actor.role || '').trim().toLowerCase() === 'admin' ||
        String(actor.role || '').trim().toLowerCase() === 'super_admin')
  );

  if (!actorIsAdmin && body.idToken) {
    const verified = await verifyFirebaseIdToken(body.idToken);
    if (verified && verified.email) {
      if (verified.email === BOOTSTRAP_ADMIN_EMAIL) {
        actorIsAdmin = true;
      } else if (verified.uid) {
        if (await isUidAdmin(verified.uid)) actorIsAdmin = true;
      }
      if (actorIsAdmin && !actor) {
        actor = { email: verified.email, uid: verified.uid, role: 'Admin' };
      }
    }
  }

  if (!actorIsAdmin) {
    return res.status(403).json({ success: false, authorized: false, error: 'Administrator verification required.' });
  }

  const action = String(body.action || 'upsert').trim().toLowerCase();
  const targetUid = String(body.uid || '').trim().slice(0, 128);
  const targetEmail = String(body.email || '').trim().toLowerCase().slice(0, 200);
  if (!targetUid && !targetEmail) {
    return res.status(400).json({ success: false, error: 'Target UID or email is required.' });
  }

  const idx = db.users.findIndex(
    (u: any) =>
      (targetUid && u?.uid && String(u.uid) === targetUid) ||
      (targetEmail && String(u?.email || '').trim().toLowerCase() === targetEmail)
  );

  if (action === 'delete') {
    const actorUid = String(actor?.uid || '').trim();
    const actorEmail = String(actor?.email || '').trim().toLowerCase();
    if (
      (actorUid && targetUid && actorUid === targetUid) ||
      (actorEmail && targetEmail && actorEmail === targetEmail)
    ) {
      return res.status(400).json({ success: false, error: 'You cannot delete your own active Admin account.' });
    }
    if (targetUid && !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      return res.status(400).json({ success: false, error: 'Invalid target UID.' });
    }
    if (targetEmail && !EMAIL_RE.test(targetEmail)) {
      return res.status(400).json({ success: false, error: 'Invalid target email address.' });
    }

    let remFullName = String(body.full_name || '').trim().slice(0, 120);
    let remEmail = targetEmail;
    if (idx >= 0) {
      const removed = db.users[idx];
      remEmail = String(removed?.email || targetEmail).trim().toLowerCase();
      if (!remFullName && removed?.full_name) remFullName = String(removed.full_name).trim();
      db.users.splice(idx, 1);
      if (remEmail && db.passwordResets?.[remEmail]) delete db.passwordResets[remEmail];
      if (db.sessions && typeof db.sessions === 'object') {
        Object.keys(db.sessions).forEach((sid) => {
          if (String(db.sessions[sid]?.email || '').trim().toLowerCase() === remEmail) {
            delete db.sessions[sid];
          }
        });
      }
      if (Array.isArray(db.loginHistory) && remEmail) {
        db.loginHistory = db.loginHistory.filter(
          (h: any) => String(h?.email || '').trim().toLowerCase() !== remEmail
        );
      }
      await saveAccountsDb(db);
    } else if (remEmail) {
      let modified = false;
      if (db.passwordResets?.[remEmail]) {
        delete db.passwordResets[remEmail];
        modified = true;
      }
      if (db.sessions && typeof db.sessions === 'object') {
        Object.keys(db.sessions).forEach((sid) => {
          if (String(db.sessions[sid]?.email || '').trim().toLowerCase() === remEmail) {
            delete db.sessions[sid];
            modified = true;
          }
        });
      }
      if (Array.isArray(db.loginHistory)) {
        const before = db.loginHistory.length;
        db.loginHistory = db.loginHistory.filter(
          (h: any) => String(h?.email || '').trim().toLowerCase() !== remEmail
        );
        if (db.loginHistory.length !== before) modified = true;
      }
      if (modified) await saveAccountsDb(db);
    }

    return res.status(200).json({
      success: true,
      action: 'delete',
    });
  }

  const validStatuses = new Set(['pending', 'active', 'inactive', 'deactivated', 'rejected']);
  const reqStatus = String(body.status || '').trim().toLowerCase();
  const reqRole = String(body.role || '').trim();
  const reqSec = String(body.secondary_role ?? body.secondaryRole ?? '').trim();

  let target = idx >= 0 ? db.users[idx] : null;
  if (!target && targetEmail && EMAIL_RE.test(targetEmail)) {
    target = {
      id: Number(body.user_id) || Date.now() + Math.floor(Math.random() * 1000),
      uid: targetUid || null,
      full_name: String(body.full_name || targetEmail.split('@')[0]).trim().slice(0, 120),
      email: targetEmail,
      email_verified: true,
      email_verified_at: dbNowIso(),
      password_hash: '',
      department: String(body.department || 'Administration').trim().slice(0, 120),
      gender: String(body.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
      role: ALLOWED_PRIMARY_ROLES.has(reqRole) ? reqRole : 'Requestor',
      secondary_role: '',
      status: validStatuses.has(reqStatus) ? reqStatus : 'active',
      avatar_url: null,
      created_at: dbNowIso(),
      updated_at: dbNowIso(),
      last_login_at: null,
    };
    db.users.push(target);
  }
  if (!target) {
    return res.status(404).json({ success: false, error: 'Target account not found.' });
  }

  if (targetUid) target.uid = targetUid;
  if (body.full_name) target.full_name = String(body.full_name).trim().slice(0, 120);
  if (body.department) target.department = String(body.department).trim().slice(0, 120);
  if (validStatuses.has(reqStatus)) target.status = reqStatus;
  if (body.role !== undefined && ALLOWED_PRIMARY_ROLES.has(reqRole)) target.role = reqRole;
  if (body.secondary_role !== undefined || body.secondaryRole !== undefined) {
    target.secondary_role = ALLOWED_SECONDARY_ROLES.has(reqSec) && reqSec !== target.role ? reqSec : '';
  }
  if (Array.isArray(body.roles)) {
    const cleaned: string[] = [];
    const seen = new Set<string>();
    body.roles.forEach((r: any) => {
      const val = String(r || '').trim();
      if (!val || (!ALLOWED_PRIMARY_ROLES.has(val) && !ALLOWED_SECONDARY_ROLES.has(val))) return;
      const key = val.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      cleaned.push(val);
    });
    target.roles = cleaned.slice(0, 12);
    if (target.roles.length) {
      target.role = target.roles[0];
      target.secondary_role = target.roles[1] || '';
    }
  }
  target.updated_at = dbNowIso();

  if (target.status !== 'active' && db.sessions && typeof db.sessions === 'object') {
    const tEmail = String(target.email || '').trim().toLowerCase();
    Object.keys(db.sessions).forEach((sid) => {
      if (String(db.sessions[sid]?.email || '').trim().toLowerCase() === tEmail) {
        delete db.sessions[sid];
      }
    });
  }

  await saveAccountsDb(db);
  return res.status(200).json({ success: true, action: 'upsert', user: sanitizeDbUser(target) });
});

// Return non-JSON 404 for legacy PHP routes so data-service.js probes fall back cleanly
app.all('/php/*', (_req, res) => {
  res.status(404).type('text/plain').send('PHP runtime not enabled; using client driver.');
});

app.use((_req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ success: false, error: 'Request payload is too large.' });
  }
  return next(err);
});

const httpServer = app.listen(PORT, HOST, () => {
  console.log(`Requisition System listening on http://${HOST}:${PORT}`);
  const bootTimer = setTimeout(() => {
    void ensureDefaultInventoryCatalogSeeded();
    void ensureSampleWorkflowSeeded();
    scheduleAutoWorkflowSweep('server_boot');
  }, 2500);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
});

httpServer.on('error', (err) => {
  console.error('Server listen error:', err?.message || err);
  process.exit(1);
});

let isShuttingDown = false;
function gracefulShutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  for (const [clientRes, meta] of Array.from(sseAdminClients.entries())) {
    if (meta?.timer) clearInterval(meta.timer);
    try {
      clientRes.end();
    } catch {
      // ignore
    }
    sseAdminClients.delete(clientRes);
  }
  try {
    if (typeof httpServer.closeAllConnections === 'function') {
      httpServer.closeAllConnections();
    }
    httpServer.close(() => process.exit(0));
  } catch {
    process.exit(0);
  }
  const forceTimer = setTimeout(() => process.exit(0), 500);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
process.on('SIGHUP', gracefulShutdown);
