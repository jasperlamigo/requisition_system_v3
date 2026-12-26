import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '53300',
]);

export function isTransientPgError(err: unknown, depth = 0): boolean {
  if (!err || depth > 4) return false;
  const e = err as { code?: string; message?: string; cause?: unknown } | null;
  const code = String(e?.code || '').toUpperCase();
  const msg = String(e?.message || '').toLowerCase();
  if (TRANSIENT_PG_CODES.has(code)) return true;
  if (
    msg.includes('connection terminated') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('timeout expired') ||
    msg.includes('socket hang up') ||
    msg.includes('the database system is starting up') ||
    msg.includes('terminating connection due to administrator command') ||
    msg.includes('sorry, too many clients')
  ) {
    return true;
  }
  return e?.cause ? isTransientPgError(e.cause, depth + 1) : false;
}

export async function withPgRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientPgError(err) || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
    }
  }
  throw lastErr;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 20000,
      allowExitOnIdle: true,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    global._postgresPool.on('error', (err) => {
      // Cloud SQL scale-to-zero / idle proxy cutoffs emit transient idle client errors;
      // pg.Pool automatically evicts the dead client and opens a fresh one on the next query.
      if (isTransientPgError(err)) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error('SQL pool client error:', msg);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
