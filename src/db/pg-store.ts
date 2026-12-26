import crypto from 'node:crypto';
import { and, desc, eq, ilike, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  admins,
  bacAbstracts,
  drafts,
  inventoryItems,
  loginHistory,
  notifications,
  passwordResets,
  purchaseOrders,
  receivingReports,
  requisitions,
  rfqMessages,
  rfqQuotes,
  rfqs,
  roleRequests,
  sessions,
  signatureChangeRequests,
  signatureHistory,
  suppliers,
  systemKv,
  uploadedFiles,
  userBgmPrefs,
  userBgmTracks,
  userSignatures,
  users,
} from './schema.ts';
import { dbUserToLegacyShape, findUserByEmail, findUserByUid } from './users.ts';
import { ensureDefaultInventoryCatalogSeeded } from '../lib/default-inventory-catalog.ts';

export type DocRecord = Record<string, unknown> & { id?: string | number };

const KV_COLLECTIONS = new Set([
  'system',
  'system_meta',
  'system_counters',
  'config',
  'approver_profiles',
  'audit_logs',
]);

function nowIsoStr(): string {
  return new Date().toISOString();
}

function nowDbStr(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function sanitizeDocData(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && (v as Record<string, unknown>).__serverTimestamp === true) {
      out[k] = nowIsoStr();
    } else if (v instanceof Date) {
      out[k] = v.toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

function mergeDocData(existing: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && (v as Record<string, unknown>).__deleteField === true) {
      delete merged[k];
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

function normalizeUserRecordForPg(docId: string, payload: Record<string, unknown>) {
  const email = String(payload.email || '').trim().toLowerCase() || `${docId}@local.leyeco`;
  const rolesArr = Array.isArray(payload.roles)
    ? payload.roles.map((r) => String(r || '').trim()).filter(Boolean)
    : [String(payload.role || '').trim(), String(payload.secondary_role || payload.secondaryRole || '').trim()].filter(Boolean);
  const rawFullName = String(payload.full_name ?? payload.fullName ?? payload.name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  return {
    uid: docId,
    numericId: Number(payload.numericId || payload.id) || Date.now(),
    email,
    fullName: rawFullName,
    department: String(payload.department || '').slice(0, 160),
    gender: String(payload.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
    role: String(payload.role || rolesArr[0] || 'Requestor'),
    secondaryRole: String(payload.secondary_role ?? payload.secondaryRole ?? rolesArr[1] ?? ''),
    roles: rolesArr,
    status: String(payload.status || 'active').toLowerCase(),
    avatarUrl: payload.avatar_url
      ? String(payload.avatar_url)
      : payload.avatarUrl
        ? String(payload.avatarUrl)
        : payload.avatarDataUrl
          ? String(payload.avatarDataUrl)
          : null,
    passwordHash: String(payload.password_hash || ''),
    emailVerified: payload.email_verified !== false,
    emailVerifiedAt: payload.email_verified_at ? String(payload.email_verified_at) : nowDbStr(),
    lastLoginAt: payload.last_login_at ? String(payload.last_login_at) : null,
  };
}

export async function pgGetDoc(col: string, docId: string, subPath = ''): Promise<DocRecord | null> {
  try {
    const cleanCol = String(col || '').trim();
    const cleanId = String(docId || '').trim();
    if (!cleanCol || !cleanId) return null;

    if (cleanCol === 'rfq_messages' && subPath.startsWith('messages/')) {
      const msgId = subPath.slice('messages/'.length);
      const rows = await db.select().from(rfqMessages).where(eq(rfqMessages.docId, msgId)).limit(1);
      return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
    }

    if (KV_COLLECTIONS.has(cleanCol)) {
      const rows = await db
        .select()
        .from(systemKv)
        .where(and(eq(systemKv.collectionName, cleanCol), eq(systemKv.docId, cleanId)))
        .limit(1);
      return rows[0] ? { ...rows[0].data, _docId: rows[0].docId } : null;
    }

    switch (cleanCol) {
      case 'users': {
        const u = await findUserByUid(cleanId);
        return u ? { ...dbUserToLegacyShape(u), _docId: u.uid } : null;
      }
      case 'admins': {
        const rows = await db.select().from(admins).where(eq(admins.uid, cleanId)).limit(1);
        return rows[0] ? { uid: rows[0].uid, email: rows[0].email, createdAt: rows[0].createdAt.toISOString(), _docId: rows[0].uid } : null;
      }
      case 'requisitions': {
        const rows = await db.select().from(requisitions).where(eq(requisitions.reqId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, reqId: rows[0].reqId, _docId: rows[0].reqId } : null;
      }
      case 'purchase_orders': {
        const rows = await db.select().from(purchaseOrders).where(eq(purchaseOrders.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'bac_abstracts':
      case 'aocs': {
        const rows = await db.select().from(bacAbstracts).where(eq(bacAbstracts.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'notifications': {
        const rows = await db.select().from(notifications).where(eq(notifications.notifId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, notifId: rows[0].notifId, _docId: rows[0].notifId } : null;
      }
      case 'drafts': {
        const rows = await db.select().from(drafts).where(eq(drafts.draftId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, draftId: rows[0].draftId, _docId: rows[0].draftId } : null;
      }
      case 'signature_change_requests': {
        const rows = await db.select().from(signatureChangeRequests).where(eq(signatureChangeRequests.requestId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].requestId } : null;
      }
      case 'signature_history': {
        const rows = await db.select().from(signatureHistory).where(eq(signatureHistory.historyId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].historyId } : null;
      }
      case 'user_signatures': {
        const rows = await db.select().from(userSignatures).where(eq(userSignatures.uid, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, uid: rows[0].uid, _docId: rows[0].uid } : null;
      }
      case 'login_history': {
        const rows = await db.select().from(loginHistory).where(eq(loginHistory.eventId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, eventId: rows[0].eventId, _docId: rows[0].eventId } : null;
      }
      case 'role_requests': {
        const rows = await db.select().from(roleRequests).where(eq(roleRequests.requestId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, requestId: rows[0].requestId, _docId: rows[0].requestId } : null;
      }
      case 'user_bgm_tracks': {
        const rows = await db.select().from(userBgmTracks).where(eq(userBgmTracks.trackId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, trackId: rows[0].trackId, _docId: rows[0].trackId } : null;
      }
      case 'user_bgm_prefs': {
        const rows = await db.select().from(userBgmPrefs).where(eq(userBgmPrefs.uid, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, uid: rows[0].uid, _docId: rows[0].uid } : null;
      }
      case 'suppliers': {
        const rows = await db.select().from(suppliers).where(eq(suppliers.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'rfqs': {
        const rows = await db.select().from(rfqs).where(eq(rfqs.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'rfq_quotes': {
        const rows = await db.select().from(rfqQuotes).where(eq(rfqQuotes.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'inventory': {
        const rows = await db.select().from(inventoryItems).where(eq(inventoryItems.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      case 'receiving_reports': {
        const rows = await db.select().from(receivingReports).where(eq(receivingReports.docId, cleanId)).limit(1);
        return rows[0] ? { ...rows[0].payload, _docId: rows[0].docId } : null;
      }
      default: {
        const rows = await db
          .select()
          .from(systemKv)
          .where(and(eq(systemKv.collectionName, cleanCol), eq(systemKv.docId, cleanId)))
          .limit(1);
        return rows[0] ? { ...rows[0].data, _docId: rows[0].docId } : null;
      }
    }
  } catch (error) {
    console.error(`pgGetDoc(${col}, ${docId}) failed:`, error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function pgSetDoc(
  col: string,
  docId: string,
  rawData: Record<string, unknown>,
  merge = false,
  subPath = '',
): Promise<DocRecord> {
  try {
    const cleanCol = String(col || '').trim();
    const cleanId = String(docId || '').trim();
    const cleanIncoming = sanitizeDocData(rawData);
    const existing = merge ? await pgGetDoc(cleanCol, cleanId, subPath) : null;
    const merged = existing ? mergeDocData(existing, cleanIncoming) : mergeDocData({}, cleanIncoming);
    delete merged._docId;

    if (cleanCol === 'rfq_messages' && subPath.startsWith('messages/')) {
      const threadId = cleanId;
      const msgId = subPath.slice('messages/'.length);
      await db
        .insert(rfqMessages)
        .values({ docId: msgId, threadId, payload: merged })
        .onConflictDoUpdate({
          target: rfqMessages.docId,
          set: { threadId, payload: merged },
        });
      return { ...merged, _docId: msgId };
    }

    if (KV_COLLECTIONS.has(cleanCol)) {
      await db
        .insert(systemKv)
        .values({ collectionName: cleanCol, docId: cleanId, data: merged })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: { data: merged, updatedAt: new Date() },
        });
      return { ...merged, _docId: cleanId };
    }

    switch (cleanCol) {
      case 'users': {
        // Explicit incoming fields MUST take precedence over stale snake_case/camelCase siblings from existing row
        const incomingFullName = String(
          cleanIncoming.full_name ?? cleanIncoming.fullName ?? cleanIncoming.name ?? ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);
        if (incomingFullName) {
          merged.full_name = incomingFullName;
          merged.fullName = incomingFullName;
        }
        if (cleanIncoming.secondary_role !== undefined || cleanIncoming.secondaryRole !== undefined) {
          const incomingSecRole = String(cleanIncoming.secondary_role ?? cleanIncoming.secondaryRole ?? '').trim();
          merged.secondary_role = incomingSecRole;
          merged.secondaryRole = incomingSecRole;
        }
        if (
          cleanIncoming.avatar_url !== undefined ||
          cleanIncoming.avatarUrl !== undefined ||
          cleanIncoming.avatarDataUrl !== undefined
        ) {
          const incomingAvatar = cleanIncoming.avatar_url ?? cleanIncoming.avatarUrl ?? cleanIncoming.avatarDataUrl ?? null;
          merged.avatar_url = incomingAvatar;
          merged.avatarUrl = incomingAvatar;
        }
        const norm = normalizeUserRecordForPg(cleanId, merged);
        // Check if user exists by email or uid so partial updates never blank out fullName
        const [byEmail, byUid] = await Promise.all([
          findUserByEmail(norm.email),
          findUserByUid(cleanId),
        ]);
        const existingRow = byUid || byEmail;
        const resolvedFullName = incomingFullName || norm.fullName || String(existingRow?.fullName || '').trim();
        const finalRecord = { ...norm, fullName: resolvedFullName };
        if (byEmail && byEmail.uid !== cleanId) {
          const [updated] = await db
            .update(users)
            .set({ ...finalRecord, uid: cleanId, updatedAt: new Date() })
            .where(eq(users.id, byEmail.id))
            .returning();
          return { ...dbUserToLegacyShape(updated), _docId: updated.uid };
        }
        const [row] = await db
          .insert(users)
          .values(finalRecord)
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email: finalRecord.email,
              numericId: finalRecord.numericId,
              fullName: finalRecord.fullName,
              department: finalRecord.department,
              gender: finalRecord.gender,
              role: finalRecord.role,
              secondaryRole: finalRecord.secondaryRole,
              roles: finalRecord.roles,
              status: finalRecord.status,
              avatarUrl: finalRecord.avatarUrl,
              passwordHash: finalRecord.passwordHash || undefined,
              emailVerified: finalRecord.emailVerified,
              emailVerifiedAt: finalRecord.emailVerifiedAt,
              lastLoginAt: finalRecord.lastLoginAt,
              updatedAt: new Date(),
            },
          })
          .returning();
        return { ...dbUserToLegacyShape(row), _docId: row.uid };
      }
      case 'admins': {
        const email = String(merged.email || '').trim().toLowerCase();
        await db
          .insert(admins)
          .values({ uid: cleanId, email })
          .onConflictDoUpdate({ target: admins.uid, set: { email } });
        return { uid: cleanId, email, _docId: cleanId };
      }
      case 'requisitions': {
        const reqObj: Record<string, any> = { ...merged, reqId: String(merged.reqId || cleanId) };
        const numericId = Number(reqObj.id || reqObj.numericId) || null;
        const rfControlNo = String(reqObj.rf_control_no || reqObj.rfControlNo || '');
        const requestorEmail = String(reqObj.requestor_email || reqObj.requestorEmail || '').toLowerCase();
        const currentStage = String(reqObj.current_stage || reqObj.currentStage || '');
        await db
          .insert(requisitions)
          .values({
            reqId: cleanId,
            numericId,
            rfControlNo,
            ownerUid: String(reqObj.ownerUid || ''),
            requestorEmail,
            department: String(reqObj.department || ''),
            status: String(reqObj.status || 'Pending Stock Check'),
            currentStage,
            payload: reqObj,
          })
          .onConflictDoUpdate({
            target: requisitions.reqId,
            set: {
              numericId,
              rfControlNo,
              ownerUid: String(reqObj.ownerUid || ''),
              requestorEmail,
              department: String(reqObj.department || ''),
              status: String(reqObj.status || 'Pending Stock Check'),
              currentStage,
              payload: reqObj,
              updatedAt: new Date(),
            },
          });
        return { ...reqObj, _docId: cleanId };
      }
      case 'purchase_orders': {
        const numericId = Number(merged.id || merged.numericId) || null;
        await db
          .insert(purchaseOrders)
          .values({
            docId: cleanId,
            numericId,
            reqNo: String(merged.reqNo || ''),
            prId: String(merged.prId || ''),
            winnerUid: String(merged.winnerUid || ''),
            status: String(merged.status || ''),
            payload: merged,
          })
          .onConflictDoUpdate({
            target: purchaseOrders.docId,
            set: {
              numericId,
              reqNo: String(merged.reqNo || ''),
              prId: String(merged.prId || ''),
              winnerUid: String(merged.winnerUid || ''),
              status: String(merged.status || ''),
              payload: merged,
              updatedAt: new Date(),
            },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'bac_abstracts':
      case 'aocs': {
        await db
          .insert(bacAbstracts)
          .values({
            docId: cleanId,
            collectionKind: cleanCol,
            reqNo: String(merged.reqNo || ''),
            rfqId: String(merged.rfqId || ''),
            status: String(merged.status || ''),
            payload: merged,
          })
          .onConflictDoUpdate({
            target: bacAbstracts.docId,
            set: {
              collectionKind: cleanCol,
              reqNo: String(merged.reqNo || ''),
              rfqId: String(merged.rfqId || ''),
              status: String(merged.status || ''),
              payload: merged,
              updatedAt: new Date(),
            },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'notifications': {
        const notifObj: Record<string, any> = { ...merged, notifId: String(merged.notifId || cleanId) };
        const numericId = Number(notifObj.id || notifObj.numericId) || null;
        await db
          .insert(notifications)
          .values({
            notifId: cleanId,
            numericId,
            targetUid: String(notifObj.targetUid || ''),
            targetEmail: String(notifObj.targetEmail || '').toLowerCase(),
            targetRole: String(notifObj.targetRole || 'User'),
            isRead: Boolean(notifObj.isRead || notifObj.readAt),
            payload: notifObj,
          })
          .onConflictDoUpdate({
            target: notifications.notifId,
            set: {
              numericId,
              targetUid: String(notifObj.targetUid || ''),
              targetEmail: String(notifObj.targetEmail || '').toLowerCase(),
              targetRole: String(notifObj.targetRole || 'User'),
              isRead: Boolean(notifObj.isRead || notifObj.readAt),
              payload: notifObj,
              updatedAt: new Date(),
            },
          });
        return { ...notifObj, _docId: cleanId };
      }
      case 'drafts': {
        const draftObj: Record<string, any> = { ...merged, draftId: String(merged.draftId || cleanId) };
        await db
          .insert(drafts)
          .values({
            draftId: cleanId,
            ownerUid: String(draftObj.ownerUid || ''),
            payload: draftObj,
          })
          .onConflictDoUpdate({
            target: drafts.draftId,
            set: {
              ownerUid: String(draftObj.ownerUid || ''),
              payload: draftObj,
              updatedAt: new Date(),
            },
          });
        return { ...draftObj, _docId: cleanId };
      }
      case 'signature_change_requests': {
        const numericId = Number(merged.numericId || merged.id) || null;
        await db
          .insert(signatureChangeRequests)
          .values({
            requestId: cleanId,
            numericId,
            ownerUid: String(merged.ownerUid || ''),
            status: String(merged.status || 'pending'),
            payload: merged,
          })
          .onConflictDoUpdate({
            target: signatureChangeRequests.requestId,
            set: {
              numericId,
              ownerUid: String(merged.ownerUid || ''),
              status: String(merged.status || 'pending'),
              payload: merged,
              updatedAt: new Date(),
            },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'signature_history': {
        const numericId = Number(merged.numericId || merged.id) || null;
        await db
          .insert(signatureHistory)
          .values({
            historyId: cleanId,
            numericId,
            ownerUid: String(merged.ownerUid || ''),
            status: String(merged.status || 'Active'),
            payload: merged,
          })
          .onConflictDoUpdate({
            target: signatureHistory.historyId,
            set: {
              numericId,
              ownerUid: String(merged.ownerUid || ''),
              status: String(merged.status || 'Active'),
              payload: merged,
              updatedAt: new Date(),
            },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'user_signatures': {
        const email = String(merged.email || '').trim().toLowerCase();
        await db
          .insert(userSignatures)
          .values({ uid: cleanId, email, payload: { ...merged, uid: cleanId } })
          .onConflictDoUpdate({
            target: userSignatures.uid,
            set: { email, payload: { ...merged, uid: cleanId }, updatedAt: new Date() },
          });
        return { ...merged, uid: cleanId, _docId: cleanId };
      }
      case 'login_history': {
        const evtObj: Record<string, any> = { ...merged, eventId: String(merged.eventId || cleanId) };
        await db
          .insert(loginHistory)
          .values({
            eventId: cleanId,
            uid: String(evtObj.uid || ''),
            email: String(evtObj.email || '').toLowerCase(),
            payload: evtObj,
          })
          .onConflictDoUpdate({
            target: loginHistory.eventId,
            set: {
              uid: String(evtObj.uid || ''),
              email: String(evtObj.email || '').toLowerCase(),
              payload: evtObj,
            },
          });
        return { ...evtObj, _docId: cleanId };
      }
      case 'role_requests': {
        const reqObj: Record<string, any> = { ...merged, requestId: String(merged.requestId || cleanId) };
        const numericId = Number(reqObj.numericId || reqObj.id) || null;
        await db
          .insert(roleRequests)
          .values({
            requestId: cleanId,
            numericId,
            ownerUid: String(reqObj.ownerUid || ''),
            status: String(reqObj.status || 'pending'),
            payload: reqObj,
          })
          .onConflictDoUpdate({
            target: roleRequests.requestId,
            set: {
              numericId,
              ownerUid: String(reqObj.ownerUid || ''),
              status: String(reqObj.status || 'pending'),
              payload: reqObj,
              updatedAt: new Date(),
            },
          });
        return { ...reqObj, _docId: cleanId };
      }
      case 'user_bgm_tracks': {
        const trk: Record<string, any> = { ...merged, trackId: String(merged.trackId || cleanId) };
        await db
          .insert(userBgmTracks)
          .values({
            trackId: cleanId,
            ownerUid: String(trk.ownerUid || ''),
            payload: trk,
          })
          .onConflictDoUpdate({
            target: userBgmTracks.trackId,
            set: {
              ownerUid: String(trk.ownerUid || ''),
              payload: trk,
              updatedAt: new Date(),
            },
          });
        return { ...trk, _docId: cleanId };
      }
      case 'user_bgm_prefs': {
        const prefs = { ...merged, uid: cleanId };
        await db
          .insert(userBgmPrefs)
          .values({ uid: cleanId, payload: prefs })
          .onConflictDoUpdate({
            target: userBgmPrefs.uid,
            set: { payload: prefs, updatedAt: new Date() },
          });
        return { ...prefs, _docId: cleanId };
      }
      case 'suppliers': {
        await db
          .insert(suppliers)
          .values({ docId: cleanId, payload: merged })
          .onConflictDoUpdate({
            target: suppliers.docId,
            set: { payload: merged, updatedAt: new Date() },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'rfqs': {
        await db
          .insert(rfqs)
          .values({ docId: cleanId, status: String(merged.status || ''), payload: merged })
          .onConflictDoUpdate({
            target: rfqs.docId,
            set: { status: String(merged.status || ''), payload: merged, updatedAt: new Date() },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'rfq_quotes': {
        await db
          .insert(rfqQuotes)
          .values({
            docId: cleanId,
            rfqId: String(merged.rfqId || ''),
            supplierUid: String(merged.supplierUid || ''),
            payload: merged,
          })
          .onConflictDoUpdate({
            target: rfqQuotes.docId,
            set: {
              rfqId: String(merged.rfqId || ''),
              supplierUid: String(merged.supplierUid || ''),
              payload: merged,
              updatedAt: new Date(),
            },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'inventory': {
        await db
          .insert(inventoryItems)
          .values({ docId: cleanId, payload: merged })
          .onConflictDoUpdate({
            target: inventoryItems.docId,
            set: { payload: merged, updatedAt: new Date() },
          });
        return { ...merged, _docId: cleanId };
      }
      case 'receiving_reports': {
        await db
          .insert(receivingReports)
          .values({ docId: cleanId, poId: String(merged.poId || ''), payload: merged })
          .onConflictDoUpdate({
            target: receivingReports.docId,
            set: { poId: String(merged.poId || ''), payload: merged, updatedAt: new Date() },
          });
        return { ...merged, _docId: cleanId };
      }
      default: {
        await db
          .insert(systemKv)
          .values({ collectionName: cleanCol, docId: cleanId, data: merged })
          .onConflictDoUpdate({
            target: [systemKv.collectionName, systemKv.docId],
            set: { data: merged, updatedAt: new Date() },
          });
        return { ...merged, _docId: cleanId };
      }
    }
  } catch (error) {
    console.error(`pgSetDoc(${col}, ${docId}) failed:`, error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function pgAddDoc(col: string, rawData: Record<string, unknown>, subPath = ''): Promise<DocRecord> {
  const newId = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  if (col === 'rfq_messages' && subPath) {
    return pgSetDoc('rfq_messages', subPath, rawData, false, `messages/${newId}`);
  }
  return pgSetDoc(col, newId, rawData, false, '');
}

export async function pgDeleteDoc(col: string, docId: string, subPath = ''): Promise<boolean> {
  try {
    const cleanCol = String(col || '').trim();
    const cleanId = String(docId || '').trim();
    if (!cleanCol || !cleanId) return false;

    if (cleanCol === 'rfq_messages' && subPath.startsWith('messages/')) {
      const msgId = subPath.slice('messages/'.length);
      await db.delete(rfqMessages).where(eq(rfqMessages.docId, msgId));
      return true;
    }

    if (KV_COLLECTIONS.has(cleanCol)) {
      await db
        .delete(systemKv)
        .where(and(eq(systemKv.collectionName, cleanCol), eq(systemKv.docId, cleanId)));
      return true;
    }

    switch (cleanCol) {
      case 'users':
        await db.delete(users).where(eq(users.uid, cleanId));
        return true;
      case 'admins':
        await db.delete(admins).where(eq(admins.uid, cleanId));
        return true;
      case 'requisitions':
        await db.delete(requisitions).where(eq(requisitions.reqId, cleanId));
        return true;
      case 'purchase_orders':
        await db.delete(purchaseOrders).where(eq(purchaseOrders.docId, cleanId));
        return true;
      case 'bac_abstracts':
      case 'aocs':
        await db.delete(bacAbstracts).where(eq(bacAbstracts.docId, cleanId));
        return true;
      case 'notifications':
        await db.delete(notifications).where(eq(notifications.notifId, cleanId));
        return true;
      case 'drafts':
        await db.delete(drafts).where(eq(drafts.draftId, cleanId));
        return true;
      case 'signature_change_requests':
        await db.delete(signatureChangeRequests).where(eq(signatureChangeRequests.requestId, cleanId));
        return true;
      case 'signature_history':
        await db.delete(signatureHistory).where(eq(signatureHistory.historyId, cleanId));
        return true;
      case 'user_signatures':
        await db.delete(userSignatures).where(eq(userSignatures.uid, cleanId));
        return true;
      case 'login_history':
        await db.delete(loginHistory).where(eq(loginHistory.eventId, cleanId));
        return true;
      case 'role_requests':
        await db.delete(roleRequests).where(eq(roleRequests.requestId, cleanId));
        return true;
      case 'user_bgm_tracks':
        await db.delete(userBgmTracks).where(eq(userBgmTracks.trackId, cleanId));
        return true;
      case 'user_bgm_prefs':
        await db.delete(userBgmPrefs).where(eq(userBgmPrefs.uid, cleanId));
        return true;
      case 'suppliers':
        await db.delete(suppliers).where(eq(suppliers.docId, cleanId));
        return true;
      case 'rfqs':
        await db.delete(rfqs).where(eq(rfqs.docId, cleanId));
        return true;
      case 'rfq_quotes':
        await db.delete(rfqQuotes).where(eq(rfqQuotes.docId, cleanId));
        return true;
      case 'inventory':
        await db.delete(inventoryItems).where(eq(inventoryItems.docId, cleanId));
        return true;
      case 'receiving_reports':
        await db.delete(receivingReports).where(eq(receivingReports.docId, cleanId));
        return true;
      default:
        await db
          .delete(systemKv)
          .where(and(eq(systemKv.collectionName, cleanCol), eq(systemKv.docId, cleanId)));
        return true;
    }
  } catch (error) {
    console.error(`pgDeleteDoc(${col}, ${docId}) failed:`, error);
    throw new Error('Database delete failed. Please try again later.', { cause: error });
  }
}

export interface PgFilterClause {
  field: string;
  op: '==' | '!=' | 'in' | 'not-in' | 'array-contains' | 'array-contains-any' | '>' | '>=' | '<' | '<=';
  value: unknown;
}

export interface PgOrderByClause {
  field: string;
  dir?: 'asc' | 'desc';
}

function matchesFilter(doc: DocRecord, filter: PgFilterClause): boolean {
  const val = doc[filter.field];
  switch (filter.op) {
    case '==':
      return val === filter.value;
    case '!=':
      return val !== filter.value;
    case 'in':
      return Array.isArray(filter.value) && filter.value.includes(val);
    case 'not-in':
      return Array.isArray(filter.value) && !filter.value.includes(val);
    case 'array-contains':
      return Array.isArray(val) && val.includes(filter.value);
    case 'array-contains-any':
      return Array.isArray(val) && Array.isArray(filter.value) && filter.value.some((v) => val.includes(v));
    case '>':
      return String(val ?? '') > String(filter.value ?? '');
    case '>=':
      return String(val ?? '') >= String(filter.value ?? '');
    case '<':
      return String(val ?? '') < String(filter.value ?? '');
    case '<=':
      return String(val ?? '') <= String(filter.value ?? '');
    default:
      return true;
  }
}

export async function pgQueryDocs(
  col: string,
  options: {
    subPath?: string;
    filters?: PgFilterClause[];
    orderBy?: PgOrderByClause[];
    limitCount?: number;
  } = {},
): Promise<DocRecord[]> {
  try {
    const cleanCol = String(col || '').trim();
    const subPath = String(options.subPath || '').trim();
    let docs: DocRecord[] = [];

    if (cleanCol === 'rfq_messages' && subPath) {
      const rows = await db
        .select()
        .from(rfqMessages)
        .where(eq(rfqMessages.threadId, subPath))
        .orderBy(rfqMessages.createdAt);
      docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
    } else if (KV_COLLECTIONS.has(cleanCol)) {
      const rows = await db.select().from(systemKv).where(eq(systemKv.collectionName, cleanCol));
      docs = rows.map((r) => ({ ...r.data, _docId: r.docId }));
    } else {
      switch (cleanCol) {
        case 'users': {
          const rows = await db.select().from(users).orderBy(desc(users.createdAt));
          docs = rows.map((u) => ({ ...dbUserToLegacyShape(u), _docId: u.uid }));
          break;
        }
        case 'admins': {
          const rows = await db.select().from(admins);
          docs = rows.map((a) => ({ uid: a.uid, email: a.email, createdAt: a.createdAt.toISOString(), _docId: a.uid }));
          break;
        }
        case 'requisitions': {
          const rows = await db.select().from(requisitions).orderBy(desc(requisitions.updatedAt));
          docs = rows.map((r) => ({ ...r.payload, reqId: r.reqId, _docId: r.reqId }));
          break;
        }
        case 'purchase_orders': {
          const rows = await db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.updatedAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'bac_abstracts':
        case 'aocs': {
          const rows = await db
            .select()
            .from(bacAbstracts)
            .where(eq(bacAbstracts.collectionKind, cleanCol))
            .orderBy(desc(bacAbstracts.updatedAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'notifications': {
          const rows = await db.select().from(notifications).orderBy(desc(notifications.createdAt));
          docs = rows.map((r) => ({ ...r.payload, notifId: r.notifId, _docId: r.notifId }));
          break;
        }
        case 'drafts': {
          const rows = await db.select().from(drafts).orderBy(desc(drafts.updatedAt));
          docs = rows.map((r) => ({ ...r.payload, draftId: r.draftId, _docId: r.draftId }));
          break;
        }
        case 'signature_change_requests': {
          const rows = await db.select().from(signatureChangeRequests).orderBy(desc(signatureChangeRequests.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.requestId }));
          break;
        }
        case 'signature_history': {
          const rows = await db.select().from(signatureHistory).orderBy(desc(signatureHistory.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.historyId }));
          break;
        }
        case 'user_signatures': {
          const rows = await db.select().from(userSignatures);
          docs = rows.map((r) => ({ ...r.payload, uid: r.uid, _docId: r.uid }));
          break;
        }
        case 'login_history': {
          const rows = await db.select().from(loginHistory).orderBy(desc(loginHistory.createdAt)).limit(300);
          docs = rows.map((r) => ({ ...r.payload, eventId: r.eventId, _docId: r.eventId }));
          break;
        }
        case 'role_requests': {
          const rows = await db.select().from(roleRequests).orderBy(desc(roleRequests.createdAt));
          docs = rows.map((r) => ({ ...r.payload, requestId: r.requestId, _docId: r.requestId }));
          break;
        }
        case 'user_bgm_tracks': {
          const rows = await db.select().from(userBgmTracks).orderBy(desc(userBgmTracks.createdAt));
          docs = rows.map((r) => ({ ...r.payload, trackId: r.trackId, _docId: r.trackId }));
          break;
        }
        case 'user_bgm_prefs': {
          const rows = await db.select().from(userBgmPrefs);
          docs = rows.map((r) => ({ ...r.payload, uid: r.uid, _docId: r.uid }));
          break;
        }
        case 'suppliers': {
          const rows = await db.select().from(suppliers).orderBy(desc(suppliers.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'rfqs': {
          const rows = await db.select().from(rfqs).orderBy(desc(rfqs.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'rfq_quotes': {
          const rows = await db.select().from(rfqQuotes).orderBy(desc(rfqQuotes.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'inventory': {
          await ensureDefaultInventoryCatalogSeeded();
          const rows = await db.select().from(inventoryItems).orderBy(desc(inventoryItems.updatedAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        case 'receiving_reports': {
          const rows = await db.select().from(receivingReports).orderBy(desc(receivingReports.createdAt));
          docs = rows.map((r) => ({ ...r.payload, _docId: r.docId }));
          break;
        }
        default: {
          const rows = await db.select().from(systemKv).where(eq(systemKv.collectionName, cleanCol));
          docs = rows.map((r) => ({ ...r.data, _docId: r.docId }));
          break;
        }
      }
    }

    if (Array.isArray(options.filters) && options.filters.length) {
      docs = docs.filter((d) => options.filters!.every((f) => matchesFilter(d, f)));
    }

    if (Array.isArray(options.orderBy) && options.orderBy.length) {
      docs.sort((a, b) => {
        for (const ob of options.orderBy!) {
          const av = a[ob.field];
          const bv = b[ob.field];
          if (av === bv) continue;
          const cmp =
            typeof av === 'number' && typeof bv === 'number'
              ? av - bv
              : String(av ?? '').localeCompare(String(bv ?? ''));
          if (cmp !== 0) return ob.dir === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
    }

    if (options.limitCount && options.limitCount > 0) {
      docs = docs.slice(0, options.limitCount);
    }

    return docs;
  } catch (error) {
    console.error(`pgQueryDocs(${col}) failed:`, error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function pgNextRfControlNo(year: number): Promise<string> {
  try {
    const cleanYear = Number.isFinite(year) && year >= 2020 && year <= 2100 ? Math.floor(year) : new Date().getFullYear();
    const docId = `rf_${cleanYear}`;

    return await db.transaction(async (tx) => {
      const existingReqs = await tx.select({ rfControlNo: requisitions.rfControlNo }).from(requisitions);
      let maxFromReqs = 0;
      const prefix = `RF-${cleanYear}-`;
      for (const row of existingReqs) {
        const rf = String(row.rfControlNo || '').trim().toUpperCase();
        if (rf.startsWith(prefix)) {
          const seq = Number.parseInt(rf.slice(prefix.length), 10);
          if (Number.isFinite(seq) && seq > maxFromReqs) maxFromReqs = seq;
        }
      }

      const counterRows = await tx
        .select()
        .from(systemKv)
        .where(and(eq(systemKv.collectionName, 'system_counters'), eq(systemKv.docId, docId)))
        .limit(1);

      const currentSeq = Number(counterRows[0]?.data?.nextSeq || counterRows[0]?.data?.lastSeq || 0);
      const nextSeq = Math.max(currentSeq, maxFromReqs) + 1;
      const newData = {
        year: cleanYear,
        lastSeq: nextSeq,
        nextSeq,
        updatedAt: nowIsoStr(),
      };

      await tx
        .insert(systemKv)
        .values({ collectionName: 'system_counters', docId, data: newData })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: { data: newData, updatedAt: new Date() },
        });

      return `${prefix}${String(nextSeq).padStart(4, '0')}`;
    });
  } catch (error) {
    console.error('pgNextRfControlNo failed:', error);
    throw new Error('Failed to generate RF Control Number.', { cause: error });
  }
}

export async function pgGetAdminBootstrap(): Promise<{
  locked: boolean;
  recoveryRequired: boolean;
  recoveryTokenHash: string;
  claimedByEmail: string;
  claimedByUid: string;
  claimedAt: string;
}> {
  try {
    const rows = await db
      .select()
      .from(systemKv)
      .where(and(eq(systemKv.collectionName, 'system'), eq(systemKv.docId, 'admin_bootstrap')))
      .limit(1);
    const d = rows[0]?.data || {};
    return {
      locked: Boolean(d.locked),
      recoveryRequired: Boolean(d.recoveryRequired),
      recoveryTokenHash: String(d.recoveryTokenHash || ''),
      claimedByEmail: String(d.claimedByEmail || ''),
      claimedByUid: String(d.claimedByUid || ''),
      claimedAt: String(d.claimedAt || ''),
    };
  } catch (error) {
    console.error('pgGetAdminBootstrap failed:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function pgSetAdminBootstrap(payload: Record<string, unknown>) {
  await pgSetDoc('system', 'admin_bootstrap', payload, false);
  await pgSetDoc(
    'system_meta',
    'admin_status',
    {
      hasAdmin: Boolean(payload.locked),
      recoveryRequired: Boolean(payload.recoveryRequired),
      updatedAt: nowIsoStr(),
    },
    false,
  );
}

export async function pgClaimAdminBootstrap(uid: string, email: string) {
  try {
    const cleanUid = String(uid || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    return await db.transaction(async (tx) => {
      const existingAdmins = await tx.select().from(admins).limit(1);
      if (existingAdmins.length > 0 && existingAdmins[0].uid !== cleanUid) {
        return { claimed: false, alreadyExists: true };
      }
      await tx
        .insert(admins)
        .values({ uid: cleanUid, email: cleanEmail })
        .onConflictDoUpdate({ target: admins.uid, set: { email: cleanEmail } });

      const lockData = {
        locked: true,
        recoveryRequired: false,
        recoveryTokenHash: '',
        claimedByUid: cleanUid,
        claimedByEmail: cleanEmail,
        claimedAt: nowDbStr(),
      };
      await tx
        .insert(systemKv)
        .values({ collectionName: 'system', docId: 'admin_bootstrap', data: lockData })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: { data: lockData, updatedAt: new Date() },
        });
      await tx
        .insert(systemKv)
        .values({
          collectionName: 'system_meta',
          docId: 'admin_status',
          data: { hasAdmin: true, recoveryRequired: false, updatedAt: nowIsoStr() },
        })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: {
            data: { hasAdmin: true, recoveryRequired: false, updatedAt: nowIsoStr() },
            updatedAt: new Date(),
          },
        });
      return { claimed: true, alreadyExists: false };
    });
  } catch (error) {
    console.error('pgClaimAdminBootstrap failed:', error);
    throw new Error('Failed to lock admin bootstrap.', { cause: error });
  }
}

export async function pgCreateSession(sid: string, uid: string, email: string, expiresAt: Date, payload: Record<string, unknown> = {}) {
  try {
    await db.delete(sessions).where(sql`${sessions.expiresAt} <= NOW()`);
    await db
      .insert(sessions)
      .values({ sid, uid, email: email.toLowerCase(), expiresAt, payload })
      .onConflictDoUpdate({
        target: sessions.sid,
        set: { uid, email: email.toLowerCase(), expiresAt, payload },
      });
  } catch (error) {
    console.error('pgCreateSession failed:', error);
    throw new Error('Session creation failed.', { cause: error });
  }
}

export async function pgGetSessionUser(sid: string) {
  try {
    if (!sid) return null;
    const rows = await db.select().from(sessions).where(eq(sessions.sid, sid)).limit(1);
    const sess = rows[0];
    if (!sess) return null;
    if (sess.expiresAt <= new Date()) {
      await db.delete(sessions).where(eq(sessions.sid, sid));
      return null;
    }
    const userRow = sess.uid ? await findUserByUid(sess.uid) : await findUserByEmail(sess.email);
    if (!userRow || String(userRow.status || '').toLowerCase() !== 'active') return null;
    return dbUserToLegacyShape(userRow);
  } catch (error) {
    console.error('pgGetSessionUser failed:', error);
    return null;
  }
}

export async function pgDeleteSession(sid: string) {
  try {
    if (!sid) return;
    await db.delete(sessions).where(eq(sessions.sid, sid));
  } catch (error) {
    console.error('pgDeleteSession failed:', error);
  }
}

export async function pgDeleteSessionsForEmail(email: string) {
  try {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return;
    await db.delete(sessions).where(ilike(sessions.email, clean));
  } catch (error) {
    console.error('pgDeleteSessionsForEmail failed:', error);
  }
}

export async function pgSavePasswordReset(email: string, codeHash: string, expiresAt: Date) {
  try {
    const clean = String(email || '').trim().toLowerCase();
    await db
      .insert(passwordResets)
      .values({ email: clean, codeHash, expiresAt })
      .onConflictDoUpdate({
        target: passwordResets.email,
        set: { codeHash, expiresAt },
      });
  } catch (error) {
    console.error('pgSavePasswordReset failed:', error);
    throw new Error('Failed to store password reset code.', { cause: error });
  }
}

export async function pgGetPasswordReset(email: string) {
  try {
    const clean = String(email || '').trim().toLowerCase();
    const rows = await db.select().from(passwordResets).where(eq(passwordResets.email, clean)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('pgGetPasswordReset failed:', error);
    throw new Error('Database query failed.', { cause: error });
  }
}

export async function pgDeletePasswordReset(email: string) {
  try {
    const clean = String(email || '').trim().toLowerCase();
    await db.delete(passwordResets).where(eq(passwordResets.email, clean));
  } catch (error) {
    console.error('pgDeletePasswordReset failed:', error);
  }
}

export async function pgSaveUploadedFile(input: {
  filename: string;
  mimeType: string;
  dataBase64: string;
  ownerUid: string;
}): Promise<string> {
  try {
    const id = crypto.randomUUID().replace(/-/g, '');
    await db.insert(uploadedFiles).values({
      id,
      filename: String(input.filename || 'file').slice(0, 200),
      mimeType: String(input.mimeType || 'application/octet-stream').slice(0, 120),
      dataBase64: String(input.dataBase64 || ''),
      ownerUid: String(input.ownerUid || ''),
    });
    return id;
  } catch (error) {
    console.error('pgSaveUploadedFile failed:', error);
    throw new Error('Failed to save uploaded file.', { cause: error });
  }
}

export async function pgGetUploadedFile(id: string) {
  try {
    const clean = String(id || '').trim();
    if (!clean) return null;
    const rows = await db.select().from(uploadedFiles).where(eq(uploadedFiles.id, clean)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('pgGetUploadedFile failed:', error);
    throw new Error('Failed to fetch file.', { cause: error });
  }
}
