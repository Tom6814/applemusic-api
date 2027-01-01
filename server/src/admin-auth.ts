import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';

export const ADMIN_COOKIE = 'am_admin';

export interface AdminSession {
  token: string;
  createdAt: number;
  expiresAt: number;
}

export function createAdminSession(ip?: string): AdminSession {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + config.adminSessionTtlMs;
  db.prepare('INSERT INTO admin_sessions (token, created_at, expires_at, ip) VALUES (?, ?, ?, ?)').run(
    token,
    now,
    expiresAt,
    ip ?? null,
  );
  return { token, createdAt: now, expiresAt };
}

export function readAdminSession(token: string | undefined): AdminSession | null {
  if (!token) return null;
  const row = db.prepare('SELECT token, created_at, expires_at FROM admin_sessions WHERE token = ?').get(token) as
    | { token: string; created_at: number; expires_at: number }
    | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
    return null;
  }
  return { token: row.token, createdAt: row.created_at, expiresAt: row.expires_at };
}

export function destroyAdminSession(token: string | undefined): void {
  if (!token) return;
  db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
}

/** Constant-time password comparison to avoid leaking length/prefix via timing. */
export function verifyAdminPassword(candidate: string): boolean {
  const expected = Buffer.from(config.adminPassword, 'utf8');
  const given = Buffer.from(candidate, 'utf8');
  if (expected.length !== given.length) {
    // Still burn a comparison so the failure cost matches the success path.
    crypto.timingSafeEqual(expected, expected);
    return false;
  }
  return crypto.timingSafeEqual(expected, given);
}

export function pruneAdminSessions(): void {
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(Date.now());
}
