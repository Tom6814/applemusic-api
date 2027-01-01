import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const db = new DatabaseSync(config.dbFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- Apple Music account sessions. The user token is stored AES-256-GCM encrypted.
  CREATE TABLE IF NOT EXISTS sessions (
    id            TEXT PRIMARY KEY,
    label         TEXT NOT NULL DEFAULT 'Apple Music',
    media_user_token TEXT NOT NULL,
    itua          TEXT,
    storefront    TEXT NOT NULL,
    account_name  TEXT,
    account_id    TEXT,
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    last_used_at  INTEGER
  );

  -- Scrape cache for Apple's WebPlayKid developer token.
  CREATE TABLE IF NOT EXISTS developer_token (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    token      TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    source     TEXT
  );

  -- Admin console sessions.
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token      TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip         TEXT
  );

  -- Every proxied Apple Music API call, for the admin dashboard.
  CREATE TABLE IF NOT EXISTS request_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          INTEGER NOT NULL,
    method      TEXT NOT NULL,
    path        TEXT NOT NULL,
    status      INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    source      TEXT,
    error       TEXT
  );

  -- Free-form application settings edited from the admin dashboard.
  CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_request_log_ts ON request_log (ts DESC);
`);

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, Date.now());
}

export function logRequest(entry: {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  source?: string;
  error?: string;
}): void {
  db.prepare(
    `INSERT INTO request_log (ts, method, path, status, duration_ms, source, error)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    Date.now(),
    entry.method,
    entry.path,
    entry.status,
    entry.durationMs,
    entry.source ?? null,
    entry.error ?? null,
  );
}

/** Keeps the request log bounded so it cannot grow without limit. */
export function pruneRequestLog(keep = 5000): void {
  db.prepare(
    `DELETE FROM request_log
     WHERE id NOT IN (SELECT id FROM request_log ORDER BY ts DESC LIMIT ?)`,
  ).run(keep);
}
