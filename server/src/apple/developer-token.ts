import { config } from '../config.js';
import { db } from '../db.js';

/**
 * Apple's own web player embeds a long-lived ES256 developer token in its JS
 * bundle. Reverse engineering the live bundle shows the token is minted by
 * Apple's `AMPWebPlay` issuer with the `WebPlayKid` signing key:
 *
 *   header : {"typ":"JWT","alg":"ES256","kid":"WebPlayKid"}
 *   payload: {"iss":"AMPWebPlay","iat":...,"exp":...,"root_https_origin":["apple.com"]}
 *
 * The token lives ~70 days and rotates when Apple redeploys the web client, so
 * it is scraped on demand and cached until shortly before expiry.
 */

export interface DeveloperToken {
  token: string;
  expiresAt: number;
  fetchedAt: number;
  source: string;
}

const TOKEN_RE = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

function decodeJwt(token: string): DecodedJwt | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parse = (part: string): Record<string, unknown> => {
      const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      return JSON.parse(json) as Record<string, unknown>;
    };
    return { header: parse(parts[0] as string), payload: parse(parts[1] as string) };
  } catch {
    return null;
  }
}

/**
 * A token is only accepted when it carries Apple's web-player identity.
 * The bundle contains other JWTs; without this check we could latch onto an
 * unrelated token that would 401 against the catalog API.
 */
function isWebPlayToken(token: string): { ok: boolean; expiresAt: number } {
  const decoded = decodeJwt(token);
  if (!decoded) return { ok: false, expiresAt: 0 };
  const { kid } = decoded.header;
  const { iss, exp } = decoded.payload;
  if (kid !== 'WebPlayKid' || iss !== 'AMPWebPlay') return { ok: false, expiresAt: 0 };
  if (typeof exp !== 'number') return { ok: false, expiresAt: 0 };
  return { ok: true, expiresAt: exp * 1000 };
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': config.userAgent,
        Accept: 'text/html,application/xhtml+xml,application/javascript,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Collects candidate bundle URLs from the rendered page, most relevant first. */
function extractBundleUrls(html: string): string[] {
  const found: string[] = [];
  const push = (raw: string | undefined): void => {
    if (!raw) return;
    const url = raw.startsWith('http') ? raw : `${config.webOrigin}${raw}`;
    if (!found.includes(url)) found.push(url);
  };

  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/g)) push(m[1]);
  for (const m of html.matchAll(/["'](\/assets\/[^"']+\.js)["']/g)) push(m[1]);

  // The main entry chunk is the one that carries the embedded token.
  return found.sort((a, b) => {
    const score = (u: string): number => {
      let s = 0;
      if (/\/assets\/index[^/]*\.js/.test(u)) s += 10;
      if (/musickit/i.test(u)) s += 2;
      return s;
    };
    return score(b) - score(a);
  });
}

let inFlight: Promise<DeveloperToken> | null = null;

/**
 * Scrapes a fresh developer token from the live Apple Music web client.
 * Throws when no valid WebPlayKid token can be located.
 */
async function scrape(): Promise<DeveloperToken> {
  const storefront = config.defaultStorefront;
  const html = await fetchText(`${config.webOrigin}/${storefront}/browse`);
  if (!html) throw new Error(`unable to load ${config.webOrigin}/${storefront}/browse`);

  const bundles = extractBundleUrls(html);
  if (bundles.length === 0) throw new Error('no JavaScript bundle referenced by the web client');

  for (const url of bundles.slice(0, 6)) {
    const source = await fetchText(url);
    if (!source) continue;

    for (const match of source.matchAll(TOKEN_RE)) {
      const token = match[0];
      const check = isWebPlayToken(token);
      if (!check.ok) continue;
      return {
        token,
        expiresAt: check.expiresAt,
        fetchedAt: Date.now(),
        source: url,
      };
    }
  }

  throw new Error('no WebPlayKid developer token found in the web client bundles');
}

function readCached(): DeveloperToken | null {
  const row = db.prepare('SELECT token, expires_at, fetched_at, source FROM developer_token WHERE id = 1').get() as
    | { token: string; expires_at: number; fetched_at: number; source: string | null }
    | undefined;
  if (!row) return null;
  return {
    token: row.token,
    expiresAt: row.expires_at,
    fetchedAt: row.fetched_at,
    source: row.source ?? 'cache',
  };
}

function writeCached(entry: DeveloperToken): void {
  db.prepare(
    `INSERT INTO developer_token (id, token, expires_at, fetched_at, source)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       token = excluded.token,
       expires_at = excluded.expires_at,
       fetched_at = excluded.fetched_at,
       source = excluded.source`,
  ).run(entry.token, entry.expiresAt, entry.fetchedAt, entry.source);
}

/**
 * Returns a usable developer token, refreshing the cache when it is close to
 * expiry. Concurrent callers share a single in-flight scrape.
 */
export async function getDeveloperToken(force = false): Promise<DeveloperToken> {
  const cached = readCached();
  const fresh = cached && cached.expiresAt - Date.now() > config.tokenRefreshMarginMs;
  if (!force && fresh) return cached;

  if (!inFlight) {
    inFlight = scrape()
      .then((entry) => {
        writeCached(entry);
        return entry;
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/** Drops the cached token so the next call re-scrapes. */
export function invalidateDeveloperToken(): void {
  db.prepare('DELETE FROM developer_token WHERE id = 1').run();
}

/** Status payload for the admin dashboard. */
export function developerTokenStatus(): {
  present: boolean;
  expiresAt: number | null;
  expiresInMs: number | null;
  fetchedAt: number | null;
  source: string | null;
} {
  const cached = readCached();
  if (!cached) {
    return { present: false, expiresAt: null, expiresInMs: null, fetchedAt: null, source: null };
  }
  return {
    present: true,
    expiresAt: cached.expiresAt,
    expiresInMs: cached.expiresAt - Date.now(),
    fetchedAt: cached.fetchedAt,
    source: cached.source,
  };
}
