/**
 * Apple sets the account token as the `media-user-token` cookie on the
 * music.apple.com domain. Users copy it out of the browser in a few different
 * shapes, so the login endpoint accepts all of them:
 *
 *   media-user-token=eyJhbGci...; itua=abc123
 *   media-user-token: eyJhbGci...
 *   eyJhbGci...
 *   {"mediaUserToken":"eyJhbGci..."}
 *
 * The `itua` cookie is optional; it only improves some personalised endpoints.
 */
export interface ParsedCookieInput {
  mediaUserToken: string;
  itua?: string;
}

const TOKEN_KEYS = ['media-user-token', 'media_user_token', 'music-user-token', 'mut'];
const ITUA_KEYS = ['itua'];

function looksLikeToken(value: string): boolean {
  const v = value.trim();
  if (v.length < 20) return false;
  // Apple user tokens are opaque but always contain a long base64url run.
  return /^[A-Za-z0-9._~+/=-]{20,}$/.test(v);
}

export function parseCookieInput(raw: string): ParsedCookieInput | null {
  const input = raw.trim();
  if (!input) return null;

  // JSON payload
  if (input.startsWith('{')) {
    try {
      const obj = JSON.parse(input) as Record<string, unknown>;
      const token = String(obj.mediaUserToken ?? obj.media_user_token ?? obj.musicUserToken ?? obj.token ?? '');
      const itua = obj.itua ? String(obj.itua) : undefined;
      if (token) return { mediaUserToken: token.trim(), itua };
    } catch {
      return null;
    }
  }

  // Cookie header / cookie jar line
  if (input.includes('=')) {
    const jar: Record<string, string> = {};
    for (const part of input.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      const key = part.slice(0, idx).trim().toLowerCase();
      const value = part.slice(idx + 1).trim().replace(/^"|"$/g, '');
      if (key && value) jar[key] = value;
    }

    let token: string | undefined;
    for (const key of TOKEN_KEYS) {
      if (jar[key]) {
        token = jar[key];
        break;
      }
    }
    if (!token) {
      // A single `name=value` pair whose name we do not recognise but whose
      // value looks like a token still counts.
      const values = Object.values(jar);
      if (values.length === 1 && looksLikeToken(values[0] as string)) token = values[0] as string;
    }
    if (!token) return null;

    let itua: string | undefined;
    for (const key of ITUA_KEYS) {
      if (jar[key]) {
        itua = jar[key];
        break;
      }
    }
    return { mediaUserToken: token, itua };
  }

  // Bare token
  if (looksLikeToken(input)) return { mediaUserToken: input };

  return null;
}
