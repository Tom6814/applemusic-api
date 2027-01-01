import { config } from '../config.js';
import { getDeveloperToken, invalidateDeveloperToken } from './developer-token.js';

export interface AmpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Extra headers merged over the defaults. */
  headers?: Record<string, string>;
  /** Apple Music user token. Required for /v1/me/** and personalisation routes. */
  mediaUserToken?: string;
  /** The `itua` cookie the web player sends alongside the user token. */
  itua?: string;
  signal?: AbortSignal;
  /** Skips the automatic 401 token refresh (used by the health check). */
  noRetry?: boolean;
}

export interface AmpResponse<T = unknown> {
  status: number;
  data: T;
  headers: Headers;
}

export class AmpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
    readonly path: string,
  ) {
    super(message);
    this.name = 'AmpError';
  }
}

function buildQuery(query: AmpRequestOptions['query']): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/**
 * Client for Apple's `amp-api` catalog / media API.
 *
 * Authentication uses two distinct tokens that the reverse engineering surfaced:
 *  - the `WebPlayKid` developer token (JWT) in `Authorization: Bearer ...`
 *  - the per-account `media-user-token`, sent both as `Media-User-Token` and
 *    `Music-User-Token` because different Apple services read different names.
 */
export class AmpClient {
  constructor(private readonly defaults: { mediaUserToken?: string; itua?: string; storefront?: string } = {}) {}

  /** The account token this client was built with, if any. */
  get mediaUserToken(): string | undefined {
    return this.defaults.mediaUserToken;
  }

  private headersFor(opts: AmpRequestOptions, token: string): Record<string, string> {
    const mut = opts.mediaUserToken ?? this.defaults.mediaUserToken;
    const itua = opts.itua ?? this.defaults.itua;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Origin: config.webOrigin,
      Referer: `${config.webOrigin}/`,
      'User-Agent': config.userAgent,
      Accept: 'application/json',
      'x-apple-client-version': config.clientVersion,
      'x-apple-store-front': `${this.defaults.storefront ?? config.defaultStorefront}-1`,
    };
    if (mut) {
      headers['Music-User-Token'] = mut;
      headers['Media-User-Token'] = mut;
      headers['X-Apple-Music-User-Token'] = mut;
    }
    if (itua) headers['itua'] = itua;
    return { ...headers, ...(opts.headers ?? {}) };
  }

  async request<T = any>(path: string, opts: AmpRequestOptions = {}): Promise<AmpResponse<T>> {
    const { token } = await getDeveloperToken();
    const url = path.startsWith('http')
      ? path
      : `https://${config.apiHost}${path.startsWith('/') ? path : `/${path}`}${buildQuery(opts.query)}`;

    const init: RequestInit = {
      method: opts.method ?? 'GET',
      headers: this.headersFor(opts, token),
      signal: opts.signal,
    };
    if (opts.body !== undefined) {
      (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }

    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      throw new AmpError(`network error: ${(err as Error).message}`, 0, '', path);
    }

    const text = await res.text();

    if (res.status === 401 && !opts.noRetry) {
      // The scraped developer token rotated or was revoked — refresh once.
      invalidateDeveloperToken();
      await getDeveloperToken(true);
      return this.request<T>(path, { ...opts, noRetry: true });
    }

    if (res.status === 429 && !opts.noRetry) {
      await new Promise((r) => setTimeout(r, 1200));
      return this.request<T>(path, { ...opts, noRetry: true });
    }

    let data: T;
    try {
      data = text ? (JSON.parse(text) as T) : (null as T);
    } catch {
      data = text as unknown as T;
    }

    if (!res.ok) {
      const detail =
        data && typeof data === 'object' && 'errors' in (data as Record<string, unknown>)
          ? JSON.stringify((data as unknown as { errors: unknown }).errors)
          : text.slice(0, 400);
      throw new AmpError(`Apple Music API ${res.status}: ${detail}`, res.status, text, path);
    }

    return { status: res.status, data, headers: res.headers };
  }

  get<T = any>(path: string, opts: AmpRequestOptions = {}): Promise<AmpResponse<T>> {
    return this.request<T>(path, { ...opts, method: 'GET' });
  }

  /**
   * Follows the JSON:API `next` cursor until the server stops paginating.
   * `next` is a path fragment, not a full URL.
   */
  async getAllPages<T = unknown>(
    path: string,
    opts: AmpRequestOptions & { maxPages?: number } = {},
  ): Promise<T[]> {
    const maxPages = opts.maxPages ?? 20;
    const collected: T[] = [];
    let cursor: string | null = path;
    let page = 0;

    while (cursor && page < maxPages) {
      const res: AmpResponse<{ data?: T[]; next?: string | null }> = await this.get(pathOrCursor(cursor), opts);
      const data = res.data;
      if (Array.isArray(data?.data)) collected.push(...data.data);
      cursor = data?.next ?? null;
      page += 1;
    }
    return collected;
  }
}

function pathOrCursor(cursor: string): string {
  if (cursor.startsWith('http')) {
    const url = new URL(cursor);
    return `${url.pathname}${url.search}`;
  }
  return cursor;
}

/** Resolves the account storefront. Falls back to the configured default. */
export async function detectStorefront(client: AmpClient): Promise<string> {
  try {
    const res = await client.get<{ data?: Array<{ id?: string }> }>('/v1/me/storefront');
    const id = res.data?.data?.[0]?.id;
    return typeof id === 'string' && id.length >= 2 ? id : config.defaultStorefront;
  } catch {
    return config.defaultStorefront;
  }
}
