import crypto from 'node:crypto';
import { desc, eq, inArray, notInArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  admins,
  bacAbstracts,
  loginHistory,
  notifications,
  passwordResets,
  purchaseOrders,
  requisitions,
  sessions,
  signatureChangeRequests,
  signatureHistory,
  systemKv,
  userSignatures,
  users,
} from './schema.ts';
import { dbUserToLegacyShape } from './users.ts';

export interface LegacyAccountsDb {
  users: Record<string, any>[];
  loginHistory: Record<string, any>[];
  notifications: Record<string, any>[];
  passwordResets: Record<string, { codeHash: string; expiresAt: number }>;
  sessions: Record<string, { userId: number; uid?: string; email: string; expiresAt: number }>;
  admin_bootstrap?: {
    locked?: boolean;
    recoveryRequired?: boolean;
    recoveryTokenHash?: string;
    claimedByEmail?: string;
    claimedAt?: string;
    [key: string]: unknown;
  };
  updatedAt: string;
}

export async function deleteSessionByIdPg(sid: string): Promise<void> {
  const cleanSid = String(sid || '').trim();
  if (!cleanSid) return;
  await db.delete(sessions).where(eq(sessions.sid, cleanSid));
}

export interface LegacyWorkflowDb {
  requisitions: Record<string, any>[];
  aocs: Record<string, any>[];
  purchaseOrders: Record<string, any>[];
  changeRequests: Record<string, any>[];
  sigHistory: Record<string, any>[];
  profiles: Record<string, any>;
  userSignatures: Record<string, any>;
  updatedAt: string;
}

function nowDbIso(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export async function loadAccountsDbPg(): Promise<LegacyAccountsDb> {
  try {
    const [userRows, histRows, notifRows, resetRows, sessRows, kvRows] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(loginHistory).orderBy(desc(loginHistory.createdAt)).limit(300),
      db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(300),
      db.select().from(passwordResets),
      db.select().from(sessions),
      db.select().from(systemKv).where(eq(systemKv.collectionName, 'system')),
    ]);

    const bootstrapRow = kvRows.find((r) => r.docId === 'admin_bootstrap');
    const passwordResetsMap: Record<string, { codeHash: string; expiresAt: number }> = {};
    for (const r of resetRows) {
      passwordResetsMap[r.email] = {
        codeHash: r.codeHash,
        expiresAt: r.expiresAt.getTime(),
      };
    }

    const sessionsMap: Record<string, { userId: number; uid?: string; email: string; expiresAt: number }> = {};
    const now = Date.now();
    for (const s of sessRows) {
      if (s.expiresAt.getTime() <= now) continue;
      const p = (s.payload || {}) as Record<string, any>;
      sessionsMap[s.sid] = {
        userId: Number(p.userId || 0),
        uid: s.uid || undefined,
        email: s.email,
        expiresAt: s.expiresAt.getTime(),
      };
    }

    return {
      users: userRows.map(dbUserToLegacyShape),
      loginHistory: histRows.map((h) => ({ ...h.payload, docId: h.eventId, eventId: h.eventId })),
      notifications: notifRows.map((n) => ({ ...n.payload, notifId: n.notifId })),
      passwordResets: passwordResetsMap,
      sessions: sessionsMap,
      admin_bootstrap: bootstrapRow ? (bootstrapRow.data as LegacyAccountsDb['admin_bootstrap']) : undefined,
      updatedAt: nowDbIso(),
    };
  } catch (error) {
    console.error('loadAccountsDbPg failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveAccountsDbPg(state: LegacyAccountsDb): Promise<void> {
  try {
    // 1. Sync users (upsert present, remove deleted emails)
    const incomingUsers = Array.isArray(state.users) ? state.users : [];
    const keepEmails: string[] = [];
    for (const u of incomingUsers) {
      const email = String(u?.email || '').trim().toLowerCase();
      if (!email) continue;
      keepEmails.push(email);
      const uid =
        String(u?.uid || '').trim() ||
        `local_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 20)}`;
      u.uid = uid;
      const rolesArr = Array.isArray(u?.roles)
        ? u.roles.map((r: unknown) => String(r || '').trim()).filter(Boolean)
        : [String(u?.role || '').trim(), String(u?.secondary_role || '').trim()].filter(Boolean);

      await db
        .insert(users)
        .values({
          uid,
          numericId: Number(u?.id) || Date.now(),
          email,
          fullName: String(u?.full_name || '').slice(0, 160),
          department: String(u?.department || '').slice(0, 160),
          gender: String(u?.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
          role: String(u?.role || rolesArr[0] || ''),
          secondaryRole: String(u?.secondary_role || rolesArr[1] || ''),
          roles: rolesArr,
          status: String(u?.status || 'pending').toLowerCase(),
          avatarUrl: u?.avatar_url ? String(u.avatar_url) : null,
          passwordHash: String(u?.password_hash || ''),
          emailVerified: u?.email_verified !== false,
          emailVerifiedAt: u?.email_verified_at ? String(u.email_verified_at) : nowDbIso(),
          lastLoginAt: u?.last_login_at ? String(u.last_login_at) : null,
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            uid,
            numericId: Number(u?.id) || Date.now(),
            fullName: String(u?.full_name || '').slice(0, 160),
            department: String(u?.department || '').slice(0, 160),
            gender: String(u?.gender || '').toLowerCase() === 'female' ? 'female' : 'male',
            role: String(u?.role || rolesArr[0] || ''),
            secondaryRole: String(u?.secondary_role || rolesArr[1] || ''),
            roles: rolesArr,
            status: String(u?.status || 'pending').toLowerCase(),
            avatarUrl: u?.avatar_url ? String(u.avatar_url) : null,
            passwordHash: String(u?.password_hash || ''),
            emailVerified: u?.email_verified !== false,
            emailVerifiedAt: u?.email_verified_at ? String(u.email_verified_at) : nowDbIso(),
            lastLoginAt: u?.last_login_at ? String(u.last_login_at) : null,
            updatedAt: new Date(),
          },
        });

      const roleLower = String(u?.role || '').trim().toLowerCase();
      if (String(u?.status || '').toLowerCase() === 'active' && (roleLower === 'admin' || roleLower === 'super_admin')) {
        await db
          .insert(admins)
          .values({ uid, email })
          .onConflictDoUpdate({ target: admins.uid, set: { email } });
      }
    }

    if (keepEmails.length > 0) {
      await db.delete(users).where(notInArray(users.email, keepEmails));
    } else {
      await db.delete(users);
    }

    // 2. Sync login history
    const histList = Array.isArray(state.loginHistory) ? state.loginHistory.slice(0, 300) : [];
    const keepEventIds: string[] = [];
    for (const h of histList) {
      const eventId = String(h?.eventId || h?.docId || h?.id || crypto.randomUUID());
      h.eventId = eventId;
      keepEventIds.push(eventId);
      await db
        .insert(loginHistory)
        .values({
          eventId,
          uid: String(h?.uid || ''),
          email: String(h?.email || '').toLowerCase(),
          payload: h,
        })
        .onConflictDoUpdate({
          target: loginHistory.eventId,
          set: {
            uid: String(h?.uid || ''),
            email: String(h?.email || '').toLowerCase(),
            payload: h,
          },
        });
    }
    if (keepEventIds.length > 0) {
      await db.delete(loginHistory).where(notInArray(loginHistory.eventId, keepEventIds));
    } else {
      await db.delete(loginHistory);
    }

    // 3. Sync notifications
    const notifList = Array.isArray(state.notifications) ? state.notifications.slice(0, 300) : [];
    const keepNotifIds: string[] = [];
    for (const n of notifList) {
      const notifId = String(n?.notifId || n?.id || crypto.randomUUID());
      n.notifId = notifId;
      keepNotifIds.push(notifId);
      await db
        .insert(notifications)
        .values({
          notifId,
          numericId: Number(n?.id) || null,
          targetUid: String(n?.targetUid || ''),
          targetEmail: String(n?.targetEmail || '').toLowerCase(),
          targetRole: String(n?.targetRole || 'User'),
          isRead: Boolean(n?.isRead || n?.readAt),
          payload: n,
        })
        .onConflictDoUpdate({
          target: notifications.notifId,
          set: {
            numericId: Number(n?.id) || null,
            targetUid: String(n?.targetUid || ''),
            targetEmail: String(n?.targetEmail || '').toLowerCase(),
            targetRole: String(n?.targetRole || 'User'),
            isRead: Boolean(n?.isRead || n?.readAt),
            payload: n,
            updatedAt: new Date(),
          },
        });
    }
    if (keepNotifIds.length > 0) {
      await db.delete(notifications).where(notInArray(notifications.notifId, keepNotifIds));
    } else {
      await db.delete(notifications);
    }

    // 4. Sync password resets
    const resetEntries = Object.entries(state.passwordResets || {});
    const keepResetEmails: string[] = [];
    for (const [emailKey, rec] of resetEntries) {
      const cleanEmail = String(emailKey || '').trim().toLowerCase();
      if (!cleanEmail || !rec?.codeHash) continue;
      keepResetEmails.push(cleanEmail);
      await db
        .insert(passwordResets)
        .values({
          email: cleanEmail,
          codeHash: String(rec.codeHash),
          expiresAt: new Date(Number(rec.expiresAt) || Date.now()),
        })
        .onConflictDoUpdate({
          target: passwordResets.email,
          set: {
            codeHash: String(rec.codeHash),
            expiresAt: new Date(Number(rec.expiresAt) || Date.now()),
          },
        });
    }
    if (keepResetEmails.length > 0) {
      await db.delete(passwordResets).where(notInArray(passwordResets.email, keepResetEmails));
    } else {
      await db.delete(passwordResets);
    }

    // 5. Sync sessions
    const sessEntries = Object.entries(state.sessions || {});
    const keepSids: string[] = [];
    for (const [sid, sess] of sessEntries) {
      if (!sid || !sess || Number(sess.expiresAt) <= Date.now()) continue;
      keepSids.push(sid);
      await db
        .insert(sessions)
        .values({
          sid,
          uid: String(sess.uid || ''),
          email: String(sess.email || '').toLowerCase(),
          expiresAt: new Date(Number(sess.expiresAt)),
          payload: sess as Record<string, unknown>,
        })
        .onConflictDoUpdate({
          target: sessions.sid,
          set: {
            uid: String(sess.uid || ''),
            email: String(sess.email || '').toLowerCase(),
            expiresAt: new Date(Number(sess.expiresAt)),
            payload: sess as Record<string, unknown>,
          },
        });
    }
    if (keepSids.length > 0) {
      await db.delete(sessions).where(notInArray(sessions.sid, keepSids));
    } else {
      await db.delete(sessions);
    }

    // 6. Sync admin_bootstrap lock if present
    if (state.admin_bootstrap) {
      await db
        .insert(systemKv)
        .values({
          collectionName: 'system',
          docId: 'admin_bootstrap',
          data: state.admin_bootstrap as Record<string, unknown>,
        })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: {
            data: state.admin_bootstrap as Record<string, unknown>,
            updatedAt: new Date(),
          },
        });
      await db
        .insert(systemKv)
        .values({
          collectionName: 'system_meta',
          docId: 'admin_status',
          data: {
            hasAdmin: Boolean(state.admin_bootstrap.locked),
            recoveryRequired: Boolean(state.admin_bootstrap.recoveryRequired),
            updatedAt: new Date().toISOString(),
          },
        })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: {
            data: {
              hasAdmin: Boolean(state.admin_bootstrap.locked),
              recoveryRequired: Boolean(state.admin_bootstrap.recoveryRequired),
              updatedAt: new Date().toISOString(),
            },
            updatedAt: new Date(),
          },
        });
    }
  } catch (error) {
    console.error('saveAccountsDbPg failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function loadWorkflowDbPg(): Promise<LegacyWorkflowDb> {
  try {
    const [reqRows, aocRows, poRows, crRows, shRows, profRows, userSigRows] = await Promise.all([
      db.select().from(requisitions).orderBy(desc(requisitions.updatedAt)).limit(200),
      db.select().from(bacAbstracts).orderBy(desc(bacAbstracts.updatedAt)).limit(200),
      db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.updatedAt)).limit(200),
      db.select().from(signatureChangeRequests).orderBy(desc(signatureChangeRequests.createdAt)).limit(150),
      db.select().from(signatureHistory).orderBy(desc(signatureHistory.createdAt)).limit(200),
      db.select().from(systemKv).where(eq(systemKv.collectionName, 'approver_profiles')),
      db.select().from(userSignatures),
    ]);

    const profiles: Record<string, any> = {};
    for (const p of profRows) {
      profiles[p.docId] = p.data;
    }

    const userSigs: Record<string, any> = {};
    for (const s of userSigRows) {
      const key = String(s.email || s.uid || '').toLowerCase();
      if (key) userSigs[key] = s.payload;
    }

    return {
      requisitions: reqRows.map((r) => ({ ...r.payload, reqId: r.reqId })),
      aocs: aocRows.map((a) => ({ ...a.payload })),
      purchaseOrders: poRows.map((p) => ({ ...p.payload })),
      changeRequests: crRows.map((c) => ({ ...c.payload })),
      sigHistory: shRows.map((s) => ({ ...s.payload })),
      profiles,
      userSignatures: userSigs,
      updatedAt: nowDbIso(),
    };
  } catch (error) {
    console.error('loadWorkflowDbPg failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveWorkflowDbPg(wf: LegacyWorkflowDb): Promise<void> {
  try {
    // 1. Requisitions
    const reqList = Array.isArray(wf.requisitions) ? wf.requisitions.slice(0, 200) : [];
    const keepReqIds: string[] = [];
    for (const r of reqList) {
      const reqId = String(r?.reqId || r?.id || r?.rf_control_no || crypto.randomUUID());
      r.reqId = reqId;
      keepReqIds.push(reqId);
      await db
        .insert(requisitions)
        .values({
          reqId,
          numericId: Number(r?.id) || null,
          rfControlNo: String(r?.rf_control_no || ''),
          ownerUid: String(r?.ownerUid || ''),
          requestorEmail: String(r?.requestor_email || '').toLowerCase(),
          department: String(r?.department || ''),
          status: String(r?.status || 'Pending Stock Check'),
          currentStage: String(r?.current_stage || ''),
          payload: r,
        })
        .onConflictDoUpdate({
          target: requisitions.reqId,
          set: {
            numericId: Number(r?.id) || null,
            rfControlNo: String(r?.rf_control_no || ''),
            ownerUid: String(r?.ownerUid || ''),
            requestorEmail: String(r?.requestor_email || '').toLowerCase(),
            department: String(r?.department || ''),
            status: String(r?.status || 'Pending Stock Check'),
            currentStage: String(r?.current_stage || ''),
            payload: r,
            updatedAt: new Date(),
          },
        });
    }
    if (keepReqIds.length > 0) {
      await db.delete(requisitions).where(notInArray(requisitions.reqId, keepReqIds));
    } else {
      await db.delete(requisitions);
    }

    // 2. AOCs / BAC Abstracts
    const aocList = Array.isArray(wf.aocs) ? wf.aocs.slice(0, 200) : [];
    const keepAocIds: string[] = [];
    for (const a of aocList) {
      const docId = String(a?.docId || a?.reqNo || a?.id || crypto.randomUUID());
      keepAocIds.push(docId);
      await db
        .insert(bacAbstracts)
        .values({
          docId,
          collectionKind: 'bac_abstracts',
          reqNo: String(a?.reqNo || ''),
          rfqId: String(a?.rfqId || ''),
          status: String(a?.status || ''),
          payload: a,
        })
        .onConflictDoUpdate({
          target: bacAbstracts.docId,
          set: {
            reqNo: String(a?.reqNo || ''),
            rfqId: String(a?.rfqId || ''),
            status: String(a?.status || ''),
            payload: a,
            updatedAt: new Date(),
          },
        });
    }
    if (keepAocIds.length > 0) {
      await db.delete(bacAbstracts).where(notInArray(bacAbstracts.docId, keepAocIds));
    } else {
      await db.delete(bacAbstracts);
    }

    // 3. Purchase Orders
    const poList = Array.isArray(wf.purchaseOrders) ? wf.purchaseOrders.slice(0, 200) : [];
    const keepPoIds: string[] = [];
    for (const p of poList) {
      const docId = String(p?.docId || p?.reqNo || p?.id || crypto.randomUUID());
      keepPoIds.push(docId);
      await db
        .insert(purchaseOrders)
        .values({
          docId,
          numericId: Number(p?.id) || null,
          reqNo: String(p?.reqNo || ''),
          prId: String(p?.prId || ''),
          winnerUid: String(p?.winnerUid || ''),
          status: String(p?.status || ''),
          payload: p,
        })
        .onConflictDoUpdate({
          target: purchaseOrders.docId,
          set: {
            numericId: Number(p?.id) || null,
            reqNo: String(p?.reqNo || ''),
            prId: String(p?.prId || ''),
            winnerUid: String(p?.winnerUid || ''),
            status: String(p?.status || ''),
            payload: p,
            updatedAt: new Date(),
          },
        });
    }
    if (keepPoIds.length > 0) {
      await db.delete(purchaseOrders).where(notInArray(purchaseOrders.docId, keepPoIds));
    } else {
      await db.delete(purchaseOrders);
    }

    // 4. Signature Change Requests
    const crList = Array.isArray(wf.changeRequests) ? wf.changeRequests.slice(0, 150) : [];
    const keepCrIds: string[] = [];
    for (const c of crList) {
      const requestId = String(c?.requestId || c?.docId || c?.id || crypto.randomUUID());
      keepCrIds.push(requestId);
      await db
        .insert(signatureChangeRequests)
        .values({
          requestId,
          numericId: Number(c?.numericId || c?.id) || null,
          ownerUid: String(c?.ownerUid || ''),
          status: String(c?.status || 'pending'),
          payload: c,
        })
        .onConflictDoUpdate({
          target: signatureChangeRequests.requestId,
          set: {
            numericId: Number(c?.numericId || c?.id) || null,
            ownerUid: String(c?.ownerUid || ''),
            status: String(c?.status || 'pending'),
            payload: c,
            updatedAt: new Date(),
          },
        });
    }
    if (keepCrIds.length > 0) {
      await db.delete(signatureChangeRequests).where(notInArray(signatureChangeRequests.requestId, keepCrIds));
    } else {
      await db.delete(signatureChangeRequests);
    }

    // 5. Signature History
    const shList = Array.isArray(wf.sigHistory) ? wf.sigHistory.slice(0, 200) : [];
    const keepShIds: string[] = [];
    for (const s of shList) {
      const historyId = String(s?.historyId || s?.docId || s?.id || crypto.randomUUID());
      keepShIds.push(historyId);
      await db
        .insert(signatureHistory)
        .values({
          historyId,
          numericId: Number(s?.numericId || s?.id) || null,
          ownerUid: String(s?.ownerUid || ''),
          status: String(s?.status || 'Active'),
          payload: s,
        })
        .onConflictDoUpdate({
          target: signatureHistory.historyId,
          set: {
            numericId: Number(s?.numericId || s?.id) || null,
            ownerUid: String(s?.ownerUid || ''),
            status: String(s?.status || 'Active'),
            payload: s,
            updatedAt: new Date(),
          },
        });
    }
    if (keepShIds.length > 0) {
      await db.delete(signatureHistory).where(notInArray(signatureHistory.historyId, keepShIds));
    } else {
      await db.delete(signatureHistory);
    }

    // 6. Approver Profiles
    for (const [key, prof] of Object.entries(wf.profiles || {})) {
      if (!key || !prof || typeof prof !== 'object') continue;
      await db
        .insert(systemKv)
        .values({
          collectionName: 'approver_profiles',
          docId: key,
          data: prof as Record<string, unknown>,
        })
        .onConflictDoUpdate({
          target: [systemKv.collectionName, systemKv.docId],
          set: {
            data: prof as Record<string, unknown>,
            updatedAt: new Date(),
          },
        });
    }

    // 7. User Signatures
    for (const [key, sigRec] of Object.entries(wf.userSignatures || {})) {
      if (!sigRec || typeof sigRec !== 'object') continue;
      const uid = String(sigRec.uid || key).trim();
      const email = String(sigRec.email || (key.includes('@') ? key : '')).trim().toLowerCase();
      if (!uid) continue;
      await db
        .insert(userSignatures)
        .values({
          uid,
          email,
          payload: sigRec as Record<string, unknown>,
        })
        .onConflictDoUpdate({
          target: userSignatures.uid,
          set: {
            email,
            payload: sigRec as Record<string, unknown>,
            updatedAt: new Date(),
          },
        });
    }
  } catch (error) {
    console.error('saveWorkflowDbPg failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function pgRemoveAdminRecord(uids: string[]) {
  const clean = uids.map((u) => String(u || '').trim()).filter(Boolean);
  if (!clean.length) return;
  await db.delete(admins).where(inArray(admins.uid, clean));
}
