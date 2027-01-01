import crypto from 'node:crypto';
import { db } from './db.js';
import { config, decrypt, encrypt } from './config.js';

export interface AccountSession {
  id: string;
  label: string;
  mediaUserToken: string;
  itua?: string;
  storefront: string;
  accountName?: string;
  accountId?: string;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

interface SessionRow {
  id: string;
  label: string;
  media_user_token: string;
  itua: string | null;
  storefront: string;
  account_name: string | null;
  account_id: string | null;
  is_active: number;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
}

function rowToSession(row: SessionRow): AccountSession {
  return {
    id: row.id,
    label: row.label,
    mediaUserToken: decrypt(row.media_user_token),
    itua: row.itua ?? undefined,
    storefront: row.storefront,
    accountName: row.account_name ?? undefined,
    accountId: row.account_id ?? undefined,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at ?? undefined,
  };
}

export function listSessions(): AccountSession[] {
  const rows = db.prepare('SELECT * FROM sessions ORDER BY created_at DESC').all() as unknown as SessionRow[];
  return rows.map(rowToSession);
}

export function getSession(id: string): AccountSession | null {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRow | undefined;
  return row ? rowToSession(row) : null;
}

/** The session used for account-scoped calls. */
export function getActiveSession(): AccountSession | null {
  const row = db
    .prepare('SELECT * FROM sessions WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1')
    .get() as unknown as SessionRow | undefined;
  return row ? rowToSession(row) : null;
}

export function createSession(input: {
  mediaUserToken: string;
  itua?: string;
  storefront?: string;
  label?: string;
  accountName?: string;
  accountId?: string;
  activate?: boolean;
}): AccountSession {
  const now = Date.now();
  const id = crypto.randomUUID();
  const activate = input.activate ?? true;

  if (activate) db.prepare('UPDATE sessions SET is_active = 0').run();

  db.prepare(
    `INSERT INTO sessions (id, label, media_user_token, itua, storefront, account_name, account_id, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.label?.trim() || 'Apple Music',
    encrypt(input.mediaUserToken),
    input.itua ?? null,
    input.storefront || config.defaultStorefront,
    input.accountName ?? null,
    input.accountId ?? null,
    activate ? 1 : 0,
    now,
    now,
  );

  return getSession(id)!;
}

export function updateSession(
  id: string,
  patch: Partial<Pick<AccountSession, 'label' | 'itua' | 'storefront' | 'accountName' | 'accountId' | 'isActive'>>,
): AccountSession | null {
  const existing = getSession(id);
  if (!existing) return null;

  if (patch.isActive) db.prepare('UPDATE sessions SET is_active = 0').run();

  db.prepare(
    `UPDATE sessions SET label = ?, itua = ?, storefront = ?, account_name = ?, account_id = ?, is_active = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.label ?? existing.label,
    patch.itua ?? existing.itua ?? null,
    patch.storefront ?? existing.storefront,
    patch.accountName ?? existing.accountName ?? null,
    patch.accountId ?? existing.accountId ?? null,
    (patch.isActive ?? existing.isActive) ? 1 : 0,
    Date.now(),
    id,
  );

  return getSession(id);
}

export function deleteSession(id: string): boolean {
  const res = db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function touchSession(id: string): void {
  db.prepare('UPDATE sessions SET last_used_at = ?, updated_at = ? WHERE id = ?').run(
    Date.now(),
    Date.now(),
    id,
  );
}

/** Session payload safe to hand to the browser — never includes the token. */
export function publicSession(session: AccountSession): Omit<AccountSession, 'mediaUserToken' | 'itua'> {
  const { mediaUserToken: _t, itua: _i, ...rest } = session;
  return rest;
}
