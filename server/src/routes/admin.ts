import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ADMIN_COOKIE,
  createAdminSession,
  destroyAdminSession,
  readAdminSession,
  verifyAdminPassword,
} from '../admin-auth.js';
import { db, getSetting, pruneRequestLog, setSetting } from '../db.js';
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  publicSession,
  updateSession,
} from '../sessions.js';
import { developerTokenStatus, getDeveloperToken, invalidateDeveloperToken } from '../apple/developer-token.js';
import { validateToken } from './auth.js';
import { config } from '../config.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const tokenFrom = (req: FastifyRequest): string | undefined => {
    const header = req.headers['x-am-admin-token'];
    if (typeof header === 'string') return header;
    return undefined;
  };

  const requireAdmin = async (req: FastifyRequest): Promise<void> => {
    const session = readAdminSession(tokenFrom(req));
    if (!session) {
      throw Object.assign(new Error('Admin authentication required'), { statusCode: 401 });
    }
  };

  app.post('/api/admin/login', async (req, reply) => {
    const { password } = (req.body ?? {}) as { password?: string };
    if (!password || !verifyAdminPassword(password)) {
      return reply.code(401).send({ error: 'Incorrect admin password' });
    }
    const session = createAdminSession(req.ip);
    return { token: session.token, expiresAt: session.expiresAt };
  });

  app.post('/api/admin/logout', async (req) => {
    destroyAdminSession(tokenFrom(req));
    return { ok: true };
  });

  app.get('/api/admin/session', async (req) => {
    const session = readAdminSession(tokenFrom(req));
    return { authenticated: Boolean(session), expiresAt: session?.expiresAt ?? null };
  });

  app.get('/api/admin/overview', async (req) => {
    await requireAdmin(req);

    const sessionRows = db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number };
    const logTotal = db.prepare('SELECT COUNT(*) AS c FROM request_log').get() as { c: number };
    const logErrors = db.prepare('SELECT COUNT(*) AS c FROM request_log WHERE status >= 400').get() as { c: number };
    const recent = db
      .prepare(
        `SELECT path, COUNT(*) AS hits, AVG(duration_ms) AS avg_ms, MAX(ts) AS last_ts
         FROM request_log GROUP BY path ORDER BY hits DESC LIMIT 15`,
      )
      .all() as Array<{ path: string; hits: number; avg_ms: number; last_ts: number }>;
    const health = db
      .prepare(
        `SELECT COUNT(*) AS hits,
                SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
                AVG(duration_ms) AS avg_ms
         FROM request_log WHERE ts > ?`,
      )
      .get(Date.now() - 24 * 60 * 60 * 1000) as { hits: number; errors: number; avg_ms: number };

    return {
      developerToken: developerTokenStatus(),
      sessions: { count: sessionRows.c, active: listSessions().filter((s) => s.isActive).length },
      requests: {
        total: logTotal.c,
        errors: logErrors.c,
        last24h: Number(health?.hits ?? 0),
        last24hErrors: Number(health?.errors ?? 0),
        last24hAvgMs: Math.round(Number(health?.avg_ms ?? 0)),
      },
      topPaths: recent.map((r) => ({
        path: r.path,
        hits: r.hits,
        avgMs: Math.round(r.avg_ms ?? 0),
        lastTs: r.last_ts,
      })),
      settings: {
        storefront: getSetting('storefront') ?? config.defaultStorefront,
        apiHost: config.apiHost,
        clientVersion: config.clientVersion,
      },
    };
  });

  app.get('/api/admin/sessions', async (req) => {
    await requireAdmin(req);
    return { sessions: listSessions().map(publicSession) };
  });

  app.post('/api/admin/sessions', async (req, reply) => {
    await requireAdmin(req);
    const body = (req.body ?? {}) as {
      mediaUserToken?: string;
      itua?: string;
      storefront?: string;
      label?: string;
    };
    const token = (body.mediaUserToken ?? '').trim();
    if (!token) return reply.code(400).send({ error: 'mediaUserToken is required' });

    const result = await validateToken(token, body.itua, body.storefront);
    if (!result.valid) return reply.code(401).send({ error: result.error });

    const session = createSession({
      mediaUserToken: token,
      itua: body.itua,
      storefront: result.storefront ?? body.storefront ?? config.defaultStorefront,
      label: body.label?.trim() || result.accountName || 'Apple Music',
      accountName: result.accountName,
      accountId: result.accountId,
    });
    return { session: publicSession(session) };
  });

  app.patch('/api/admin/sessions/:id', async (req, reply) => {
    await requireAdmin(req);
    const { id } = req.params as { id: string };
    const patch = (req.body ?? {}) as {
      label?: string;
      storefront?: string;
      isActive?: boolean;
    };
    const updated = updateSession(id, patch);
    if (!updated) return reply.code(404).send({ error: 'session not found' });
    return { session: publicSession(updated) };
  });

  app.delete('/api/admin/sessions/:id', async (req, reply) => {
    await requireAdmin(req);
    const { id } = req.params as { id: string };
    if (!getSession(id)) return reply.code(404).send({ error: 'session not found' });
    deleteSession(id);
    return { ok: true };
  });

  app.post('/api/admin/token/refresh', async (req) => {
    await requireAdmin(req);
    invalidateDeveloperToken();
    const entry = await getDeveloperToken(true);
    return {
      developerToken: entry.token,
      expiresAt: entry.expiresAt,
      source: entry.source,
    };
  });

  app.get('/api/admin/logs', async (req) => {
    await requireAdmin(req);
    const { limit = 200 } = req.query as Record<string, string>;
    const rows = db
      .prepare('SELECT id, ts, method, path, status, duration_ms, source, error FROM request_log ORDER BY ts DESC LIMIT ?')
      .all(Math.min(Number(limit) || 200, 2000)) as Array<Record<string, unknown>>;
    return { logs: rows };
  });

  app.delete('/api/admin/logs', async (req) => {
    await requireAdmin(req);
    db.prepare('DELETE FROM request_log').run();
    return { ok: true };
  });

  app.get('/api/admin/settings', async (req) => {
    await requireAdmin(req);
    const rows = db.prepare('SELECT key, value, updated_at FROM app_settings').all() as Array<{
      key: string;
      value: string;
      updated_at: number;
    }>;
    return { settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  });

  app.put('/api/admin/settings', async (req) => {
    await requireAdmin(req);
    const body = (req.body ?? {}) as Record<string, string>;
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === 'string') setSetting(key, value);
    }
    return { ok: true };
  });

  /** Trims the request log down to the default retention size. */
  app.post('/api/admin/logs/prune', async (req) => {
    await requireAdmin(req);
    pruneRequestLog();
    return { ok: true };
  });
}
