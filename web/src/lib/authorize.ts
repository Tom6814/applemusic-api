import { api } from './api';

/**
 * Apple's web sign-in flow, reverse engineered from the MusicKit v3 bundle.
 *
 * 1. The client builds `thirdPartyInfo` — a base64 JSON blob holding the
 *    developer token plus the third party name/icon — and opens
 *    `https://authorize.music.apple.com/woa` in a popup window.
 *
 * 2. The user signs in on Apple's page. When it finishes it posts a JSON-RPC
 *    2.0 message back to `window.opener`:
 *
 *      { jsonrpc: "2.0", id: 0, method: "authorize", params: [userToken, restricted, cid] }
 *
 *    `params[0]` is the Apple Music user token.
 *
 * 3. `decline` means the user cancelled, `unavailable` means Apple refused.
 *
 * The authorize host sends `x-frame-options: DENY`, so this has to run as a
 * top-level popup rather than an iframe.
 */

const AUTHORIZE_ORIGIN = 'https://authorize.music.apple.com';
const POPUP_NAME = 'apple-music-authorize';
const POPUP_FEATURES = 'width=650,height=650,menubar=no,resizable=no,scrollbars=no,status=no,toolbar=no';

export type AuthorizeOutcome =
  | { status: 'authorized'; userToken: string; cid?: string; restricted?: string }
  | { status: 'declined' }
  | { status: 'unavailable' }
  | { status: 'closed' }
  | { status: 'error'; message: string };

/** UTF-8 safe base64 — the payload can contain non-ASCII characters. */
function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export interface AuthorizeOptions {
  /** How long to wait for the user to finish signing in (ms). */
  timeoutMs?: number;
  /** Called when the popup is opened so the UI can show progress. */
  onPopupOpen?: () => void;
}

export async function authorizeWithPopup(options: AuthorizeOptions = {}): Promise<AuthorizeOutcome> {
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;

  let developerToken: string;
  try {
    const token = await api.developerToken();
    developerToken = token.developerToken;
  } catch (err) {
    return { status: 'error', message: `Could not obtain the Apple developer token: ${(err as Error).message}` };
  }

  const thirdPartyInfo = toBase64(
    JSON.stringify({
      thirdPartyIconURL: `${window.location.origin}/favicon.ico`,
      thirdPartyName: window.location.host,
      thirdPartyParameters: { app: 'music', p: 'subscribe' },
      thirdPartyToken: developerToken,
    }),
  );

  const params = new URLSearchParams({
    app: 'music',
    p: 'subscribe',
    a: thirdPartyInfo,
    referrer: window.location.href,
  });
  const authorizeUrl = `${AUTHORIZE_ORIGIN}/woa?${params.toString()}`;

  const popup = window.open(authorizeUrl, POPUP_NAME, POPUP_FEATURES);
  if (!popup) {
    return {
      status: 'error',
      message: 'The sign-in popup was blocked. Allow popups for this site, or paste the cookie instead.',
    };
  }
  options.onPopupOpen?.();

  return new Promise<AuthorizeOutcome>((resolve) => {
    let settled = false;
    let closedTimer: number | undefined;

    const cleanup = (): void => {
      window.removeEventListener('message', onMessage);
      if (closedTimer !== undefined) window.clearInterval(closedTimer);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };

    const finish = (outcome: AuthorizeOutcome): void => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        /* the popup may already be gone */
      }
      resolve(outcome);
    };

    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== AUTHORIZE_ORIGIN) return;
      const data = event.data as { jsonrpc?: string; method?: string; params?: unknown[] } | undefined;
      if (!data || data.jsonrpc !== '2.0' || typeof data.method !== 'string') return;

      const params = Array.isArray(data.params) ? data.params : [];
      switch (data.method) {
        case 'authorize': {
          const userToken = typeof params[0] === 'string' ? params[0] : '';
          if (!userToken) {
            finish({ status: 'error', message: 'Apple returned an empty user token.' });
            return;
          }
          finish({
            status: 'authorized',
            userToken,
            cid: typeof params[2] === 'string' ? params[2] : undefined,
            restricted: typeof params[1] === 'string' ? params[1] : undefined,
          });
          return;
        }
        case 'decline':
          finish({ status: 'declined' });
          return;
        case 'unavailable':
          finish({ status: 'unavailable' });
          return;
        default:
          return;
      }
    };

    window.addEventListener('message', onMessage);

    // The popup never reports "closed" on its own, so poll for it.
    closedTimer = window.setInterval(() => {
      if (popup.closed) finish({ status: 'closed' });
    }, 600);

    const timeoutId = window.setTimeout(() => {
      finish({ status: 'closed' });
    }, timeoutMs);
  });
}

/**
 * Extracts a `media-user-token` value from a pasted cookie string.
 * Mirrors the server-side parser so the UI can show a friendly error before
 * making a request.
 */
export function extractTokenFromCookie(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;

  if (input.startsWith('{')) {
    try {
      const obj = JSON.parse(input) as Record<string, unknown>;
      const token = obj.mediaUserToken ?? obj.media_user_token ?? obj.musicUserToken ?? obj.token;
      return typeof token === 'string' && token.length > 0 ? token : null;
    } catch {
      return null;
    }
  }

  if (input.includes('=')) {
    const jar: Record<string, string> = {};
    for (const part of input.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      const key = part.slice(0, idx).trim().toLowerCase();
      const value = part.slice(idx + 1).trim().replace(/^"|"$/g, '');
      if (key && value) jar[key] = value;
    }
    const keys = ['media-user-token', 'media_user_token', 'music-user-token', 'mut'];
    for (const key of keys) {
      if (jar[key]) return jar[key];
    }
    const values = Object.values(jar);
    if (values.length === 1 && /^[A-Za-z0-9._~+/=-]{20,}$/.test(values[0] as string)) {
      return values[0] as string;
    }
    return null;
  }

  return /^[A-Za-z0-9._~+/=-]{20,}$/.test(input) ? input : null;
}
