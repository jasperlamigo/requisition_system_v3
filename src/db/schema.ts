import {
  bigint,
  boolean,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull().default(''),
  department: text('department').notNull().default(''),
  gender: text('gender').notNull().default('male'),
  role: text('role').notNull().default('Requestor'),
  secondaryRole: text('secondary_role').notNull().default(''),
  roles: jsonb('roles').$type<string[]>().notNull().default([]),
  status: text('status').notNull().default('active'),
  avatarUrl: text('avatar_url'),
  passwordHash: text('password_hash').notNull().default(''),
  emailVerified: boolean('email_verified').notNull().default(true),
  emailVerifiedAt: text('email_verified_at'),
  lastLoginAt: text('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const admins = pgTable('admins', {
  uid: text('uid').primaryKey(),
  email: text('email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const systemKv = pgTable(
  'system_kv',
  {
    id: serial('id').primaryKey(),
    collectionName: text('collection_name').notNull(),
    docId: text('doc_id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('system_kv_col_doc_idx').on(table.collectionName, table.docId),
  ],
);

export const requisitions = pgTable('requisitions', {
  id: serial('id').primaryKey(),
  reqId: text('req_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  rfControlNo: text('rf_control_no').notNull().default(''),
  ownerUid: text('owner_uid').notNull().default(''),
  requestorEmail: text('requestor_email').notNull().default(''),
  department: text('department').notNull().default(''),
  status: text('status').notNull().default('Pending Stock Check'),
  currentStage: text('current_stage').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const purchaseOrders = pgTable('purchase_orders', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  reqNo: text('req_no').notNull().default(''),
  prId: text('pr_id').notNull().default(''),
  winnerUid: text('winner_uid').notNull().default(''),
  status: text('status').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const bacAbstracts = pgTable('bac_abstracts', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  collectionKind: text('collection_kind').notNull().default('bac_abstracts'),
  reqNo: text('req_no').notNull().default(''),
  rfqId: text('rfq_id').notNull().default(''),
  status: text('status').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  notifId: text('notif_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  targetUid: text('target_uid').notNull().default(''),
  targetEmail: text('target_email').notNull().default(''),
  targetRole: text('target_role').notNull().default('User'),
  isRead: boolean('is_read').notNull().default(false),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const drafts = pgTable('drafts', {
  id: serial('id').primaryKey(),
  draftId: text('draft_id').notNull().unique(),
  ownerUid: text('owner_uid').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const signatureChangeRequests = pgTable('signature_change_requests', {
  id: serial('id').primaryKey(),
  requestId: text('request_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  ownerUid: text('owner_uid').notNull().default(''),
  status: text('status').notNull().default('pending'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const signatureHistory = pgTable('signature_history', {
  id: serial('id').primaryKey(),
  historyId: text('history_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  ownerUid: text('owner_uid').notNull().default(''),
  status: text('status').notNull().default('Active'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userSignatures = pgTable('user_signatures', {
  uid: text('uid').primaryKey(),
  email: text('email').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const loginHistory = pgTable('login_history', {
  id: serial('id').primaryKey(),
  eventId: text('event_id').notNull().unique(),
  uid: text('uid').notNull().default(''),
  email: text('email').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const roleRequests = pgTable('role_requests', {
  id: serial('id').primaryKey(),
  requestId: text('request_id').notNull().unique(),
  numericId: bigint('numeric_id', { mode: 'number' }),
  ownerUid: text('owner_uid').notNull().default(''),
  status: text('status').notNull().default('pending'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userBgmTracks = pgTable('user_bgm_tracks', {
  id: serial('id').primaryKey(),
  trackId: text('track_id').notNull().unique(),
  ownerUid: text('owner_uid').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userBgmPrefs = pgTable('user_bgm_prefs', {
  uid: text('uid').primaryKey(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rfqs = pgTable('rfqs', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  status: text('status').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rfqQuotes = pgTable('rfq_quotes', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  rfqId: text('rfq_id').notNull().default(''),
  supplierUid: text('supplier_uid').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rfqMessages = pgTable('rfq_messages', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  threadId: text('thread_id').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inventoryItems = pgTable('inventory_items', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const receivingReports = pgTable('receiving_reports', {
  id: serial('id').primaryKey(),
  docId: text('doc_id').notNull().unique(),
  poId: text('po_id').notNull().default(''),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  sid: text('sid').primaryKey(),
  uid: text('uid').notNull().default(''),
  email: text('email').notNull().default(''),
  expiresAt: timestamp('expires_at').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const passwordResets = pgTable('password_resets', {
  email: text('email').primaryKey(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const uploadedFiles = pgTable('uploaded_files', {
  id: text('id').primaryKey(),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull().default('application/octet-stream'),
  dataBase64: text('data_base64').notNull(),
  ownerUid: text('owner_uid').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
