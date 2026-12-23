import type { Response } from 'express';

export interface SseClientMeta {
  isAdmin: boolean;
  uid?: string;
  role?: string;
  secondaryRole?: string;
  email: string;
  timer: ReturnType<typeof setInterval>;
}

export const sseAdminClients = new Map<Response, SseClientMeta>();

function sanitizeEventName(name: string, fallback: string): string {
  const cleaned = String(name || fallback)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 40)
    .replace(/[^a-zA-Z0-9_:-]/g, '');
  return cleaned || fallback;
}

export function broadcastAdminEvent(eventName: string, payload: Record<string, unknown> = {}): void {
  if (!sseAdminClients.size) return;
  const safeName = sanitizeEventName(eventName, 'update');
  const line = `event: ${safeName}\ndata: ${JSON.stringify({ at: Date.now(), ...payload })}\n\n`;
  for (const [clientRes, meta] of Array.from(sseAdminClients.entries())) {
    if (!meta?.isAdmin) continue;
    try {
      clientRes.write(line);
    } catch {
      if (meta?.timer) clearInterval(meta.timer);
      sseAdminClients.delete(clientRes);
    }
  }
}

export function broadcastWorkflowEvent(eventName: string, payload: Record<string, unknown> = {}): void {
  if (!sseAdminClients.size) return;
  const safeName = sanitizeEventName(eventName, 'workflow_changed');
  const line = `event: ${safeName}\ndata: ${JSON.stringify({ at: Date.now(), ...payload })}\n\n`;
  for (const [clientRes, meta] of Array.from(sseAdminClients.entries())) {
    try {
      clientRes.write(line);
    } catch {
      if (meta?.timer) clearInterval(meta.timer);
      sseAdminClients.delete(clientRes);
    }
  }
}
