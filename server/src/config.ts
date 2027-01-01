import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..', '..');

/**
 * Loads `.env` from the repository root without pulling in a dependency.
 * Real environment variables always win over the file.
 */
function loadDotEnv(): void {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

const dataDir = process.env.AM_DATA_DIR
  ? path.resolve(root, process.env.AM_DATA_DIR)
  : path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });

/**
 * The Apple Music web client sends this build string on every amp-api request.
 * Observed in the live bundle as `Do = "2646.4.0-external"`.
 */
export const CLIENT_VERSION = process.env.AM_CLIENT_VERSION ?? '2646.4.0-external';

export const config = {
  root,
  dataDir,
  dbFile: path.join(dataDir, 'applemusic.sqlite'),
  host: process.env.AM_HOST ?? '127.0.0.1',
  port: Number(process.env.AM_PORT ?? 8787),
  defaultStorefront: process.env.AM_STOREFRONT ?? 'cn',
  webDist: path.join(root, 'web', 'dist'),
  clientVersion: CLIENT_VERSION,

  /** Secret used to derive the session cookie signing key + token encryption key. */
  sessionSecret: process.env.AM_SESSION_SECRET ?? 'dev-only-insecure-secret-change-me',
  /** Password for the admin console. Set AM_ADMIN_PASSWORD to enable admin login. */
  adminPassword: process.env.AM_ADMIN_PASSWORD ?? 'admin',

  /** How long an admin console session stays valid (ms). */
  adminSessionTtlMs: 12 * 60 * 60 * 1000,

  /** Apple Music web user-agent / headers mirrored from the live web player. */
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',

  /** Base host for the catalog/media API. `amp-api-edge.media.apple.com` is the marketing realm. */
  apiHost: process.env.AM_API_HOST ?? 'amp-api.music.apple.com',
  /** Public web origin used to scrape the developer token. */
  webOrigin: process.env.AM_WEB_ORIGIN ?? 'https://music.apple.com',
  /** Playback info endpoint used to resolve full-track HLS manifests. */
  playHost: process.env.AM_PLAY_HOST ?? 'play.music.apple.com',

  /** Refresh the scraped developer token this long before it expires. */
  tokenRefreshMarginMs: 24 * 60 * 60 * 1000,
};

/**
 * Derives a 32-byte key from the session secret. Used for AES-256-GCM encryption
 * of the Apple Music user tokens we store, so a leaked sqlite file does not hand
 * over live credentials.
 */
export const encryptionKey = crypto
  .createHash('sha256')
  .update(`applemusic-web:${config.sessionSecret}`)
  .digest();

export function encrypt(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decrypt(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('bad ciphertext envelope');
  const [, ivB64, tagB64, dataB64] = parts as [string, string, string, string];
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]).toString('utf8');
}
