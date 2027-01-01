import type { FastifyInstance } from 'fastify';
import { AmpClient, AmpError } from '../apple/amp-client.js';
import {
  createSession,
  deleteSession,
  getActiveSession,
  getSession,
  listSessions,
  publicSession,
  touchSession,
  updateSession,
} from '../sessions.js';
import { config } from '../config.js';
import { parseCookieInput } from '../apple/cookie.js';
import { getDeveloperToken, developerTokenStatus } from '../apple/developer-token.js';

export interface TokenValidation {
  valid: boolean;
  storefront?: string;
  accountName?: string;
  accountId?: string;
  error?: string;
}

/**
 * Validates a candidate `media-user-token` against Apple's own services.
 * A token that works against `/v1/me/storefront` and `/v1/me/account` is
 * accepted; everything else is rejected before it reaches storage.
 */
export async function validateToken(
  mediaUserToken: string,
  itua?: string,
  storefront?: string,
): Promise<TokenValidation> {
  const client = new AmpClient({ mediaUserToken, itua, storefront });
  try {
    const storefrontRes = await client.get<any>('/v1/me/storefront', { noRetry: true });
    const detected = storefrontRes.data?.data?.[0]?.id;

    let accountName: string | undefined;
    let accountId: string | undefined;
    try {
      const accountRes = await client.get<any>('/v1/me/account', { noRetry: true });
      const first = accountRes.data?.data?.[0];
      accountId = first?.id;
      accountName = first?.attributes?.name ?? first?.attributes?.handle ?? undefined;
    } catch (err) {
      // A valid token that cannot read the account is still usable for catalog
      // work, so this is not fatal.
      if (err instanceof AmpError && err.status === 401) throw err;
    }

    return {
      valid: true,
      storefront: typeof detected === 'string' ? detected : storefront,
      accountName,
      accountId,
    };
  } catch (err) {
    if (err instanceof AmpError) {
      return { valid: false, error: `Apple rejected the token (HTTP ${err.status})` };
    }
    return { valid: false, error: (err as Error).message };
  }
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Instructions shown on the sign-in screen. The token is read from the
   * `media-user-token` cookie that Apple sets on music.apple.com after login.
   */
  app.get('/api/auth/instructions', async () => {
    const origins = [
      'https://music.apple.com',
      `https://music.apple.com/${config.defaultStorefront}`,
      'https://music.apple.com/browse',
    ];
    return {
      steps: [
        'Open music.apple.com in a browser and sign in with your Apple Account.',
        'Open the developer tools (Safari: Develop → Show Web Inspector; Chrome: DevTools).',
        'In the Network panel, pick any request to amp-api.music.apple.com.',
        'Copy the `media-user-token` request header value.',
        'Paste it below. It is stored encrypted and never leaves this machine.',
      ],
      origins,
      optionalHeaders: ['media-user-token', 'itua'],
      note: 'The `itua` cookie is optional and only improves personalised endpoints.',
    };
  });

  /**
   * The popup sign-in flow needs Apple's WebPlayKid developer token so it can
   * build the authorize URL. The token ships inside Apple's own public web
   * bundle, so exposing it does not leak a secret.
   */
  app.get('/api/auth/developer-token', async () => {
    const entry = await getDeveloperToken();
    return {
      developerToken: entry.token,
      expiresAt: entry.expiresAt,
      source: entry.source,
      status: developerTokenStatus(),
    };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as {
      mediaUserToken?: string;
      itua?: string;
      storefront?: string;
      label?: string;
      /** Raw cookie text; parsed when `mediaUserToken` is not supplied directly. */
      cookie?: string;
    };

    let token = (body.mediaUserToken ?? '').trim();
    let itua = body.itua?.trim() || undefined;

    if (!token && body.cookie) {
      const parsed = parseCookieInput(body.cookie);
      if (!parsed) {
        return reply.code(400).send({
          error: 'Could not find a media-user-token in the pasted value. Paste the cookie header, the media-user-token header value, or the raw token.',
        });
      }
      token = parsed.mediaUserToken;
      itua = itua ?? parsed.itua;
    }

    if (!token) {
      return reply.code(400).send({ error: 'mediaUserToken (or cookie) is required' });
    }

    const result = await validateToken(token, itua, body.storefront?.trim() || undefined);
    if (!result.valid) {
      return reply.code(401).send({ error: result.error ?? 'Invalid Apple Music token' });
    }

    const session = createSession({
      mediaUserToken: token,
      itua,
      storefront: result.storefront ?? body.storefront ?? config.defaultStorefront,
      label: body.label?.trim() || result.accountName || 'Apple Music',
      accountName: result.accountName,
      accountId: result.accountId,
    });

    return { session: publicSession(session) };
  });

  app.get('/api/auth/session', async () => {
    const active = getActiveSession();
    return {
      connected: Boolean(active),
      session: active ? publicSession(active) : null,
      sessions: listSessions().map(publicSession),
    };
  });

  app.post('/api/auth/switch', async (req, reply) => {
    const { id } = (req.body ?? {}) as { id?: string };
    if (!id) return reply.code(400).send({ error: 'id is required' });
    const target = getSession(id);
    if (!target) return reply.code(404).send({ error: 'session not found' });
    updateSession(id, { isActive: true });
    touchSession(id);
    return { session: publicSession(getSession(id)!) };
  });

  app.post('/api/auth/logout', async () => {
    const active = getActiveSession();
    if (active) deleteSession(active.id);
    return { connected: false };
  });
}
