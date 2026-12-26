import { eq, ilike, or, desc } from 'drizzle-orm';
import { db } from './index.ts';
import { admins, users } from './schema.ts';

export interface UserUpsertInput {
  uid: string;
  email: string;
  numericId?: number | null;
  fullName?: string;
  department?: string;
  gender?: string;
  role?: string;
  secondaryRole?: string;
  roles?: string[];
  status?: string;
  avatarUrl?: string | null;
  passwordHash?: string;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  lastLoginAt?: string | null;
}

export async function getOrCreateUser(uid: string, email: string, defaults: Partial<UserUpsertInput> = {}) {
  try {
    const cleanUid = String(uid || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const result = await db
      .insert(users)
      .values({
        uid: cleanUid,
        email: cleanEmail,
        numericId: defaults.numericId ?? Date.now(),
        fullName: String(defaults.fullName ?? '').trim().slice(0, 160),
        department: defaults.department ?? '',
        gender: defaults.gender === 'female' ? 'female' : 'male',
        role: defaults.role ?? 'Requestor',
        secondaryRole: defaults.secondaryRole ?? '',
        roles: defaults.roles ?? (defaults.role ? [defaults.role] : ['Requestor']),
        status: defaults.status ?? 'active',
        avatarUrl: defaults.avatarUrl ?? null,
        passwordHash: defaults.passwordHash ?? '',
        emailVerified: defaults.emailVerified ?? true,
        emailVerifiedAt: defaults.emailVerifiedAt ?? new Date().toISOString().slice(0, 19).replace('T', ' '),
        lastLoginAt: defaults.lastLoginAt ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByUid(uid: string) {
  try {
    const clean = String(uid || '').trim();
    if (!clean) return null;
    const rows = await db.select().from(users).where(eq(users.uid, clean)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database findUserByUid failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByEmail(email: string) {
  try {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    const rows = await db.select().from(users).where(ilike(users.email, clean)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database findUserByEmail failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByNumericId(numericId: number) {
  try {
    if (!Number.isFinite(numericId) || numericId <= 0) return null;
    const rows = await db
      .select()
      .from(users)
      .where(or(eq(users.id, numericId), eq(users.numericId, numericId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database findUserByNumericId failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listAllUsers() {
  try {
    return await db.select().from(users).orderBy(desc(users.createdAt));
  } catch (error) {
    console.error('Database listAllUsers failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function isUidAdmin(uid: string): Promise<boolean> {
  try {
    const clean = String(uid || '').trim();
    if (!clean) return false;
    const adminRows = await db.select().from(admins).where(eq(admins.uid, clean)).limit(1);
    if (adminRows.length > 0) return true;
    const userRow = await findUserByUid(clean);
    if (!userRow) return false;
    const r = String(userRow.role || '').trim().toLowerCase();
    const st = String(userRow.status || '').trim().toLowerCase();
    return st === 'active' && (r === 'admin' || r === 'super_admin');
  } catch (error) {
    console.error('Database isUidAdmin failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export function dbUserToLegacyShape(u: typeof users.$inferSelect) {
  const rolesArr = Array.isArray(u.roles) && u.roles.length
    ? u.roles
    : [u.role, u.secondaryRole].filter(Boolean);
  return {
    id: Number(u.numericId || u.id),
    dbId: u.id,
    uid: u.uid,
    numericId: Number(u.numericId || u.id),
    full_name: u.fullName,
    fullName: u.fullName,
    email: u.email,
    email_verified: u.emailVerified,
    email_verified_at: u.emailVerifiedAt,
    password_hash: u.passwordHash,
    department: u.department,
    gender: u.gender === 'female' ? 'female' : 'male',
    role: u.role,
    secondary_role: u.secondaryRole || '',
    roles: rolesArr,
    status: u.status,
    avatar_url: u.avatarUrl || null,
    avatarDataUrl: u.avatarUrl || null,
    created_at: u.createdAt instanceof Date ? u.createdAt.toISOString().slice(0, 19).replace('T', ' ') : String(u.createdAt || ''),
    updated_at: u.updatedAt instanceof Date ? u.updatedAt.toISOString().slice(0, 19).replace('T', ' ') : String(u.updatedAt || ''),
    last_login_at: u.lastLoginAt || null,
  };
}
