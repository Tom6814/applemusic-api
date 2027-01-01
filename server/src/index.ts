import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';

import { config } from './config.js';
import { logRequest, pruneRequestLog } from './db.js';
import { catalogRoutes } from './routes/catalog.js';
import { libraryRoutes } from './routes/library.js';
import { mediaRoutes } from './routes/media.js';
import { authRoutes } from './routes/auth.js';
import { adminRoutes } from './routes/admin.js';
import { openApiDocument, openApiHtml, openApiPath } from './openapi.js';
import { getActiveSession } from './sessions.js';
import { developerTokenStatus } from './apple/developer-token.js';
import { AmpError } from './apple/amp-client.js';

const app = Fastify({
  logger: {
    level: process.env.AM_LOG_LEVEL ?? 'info',
  },
  // The API mirrors Apple's own JSON:API payloads, which can be large.
  bodyLimit: 2 * 1024 * 1024,
});

await app.register(cors, { origin: true, credentials: true });

/** Records every proxied call for the admin dashboard. */
app.addHook('onResponse', async (req, reply) => {
  const url = req.url ?? '';
  if (!url.startsWith('/api/') || url.startsWith('/api/admin/logs')) return;
  logRequest({
    method: req.method,
    path: url.split('?')[0] ?? url,
    status: reply.statusCode,
    durationMs: Math.round(reply.elapsedTime),
    source: req.headers['x-am-source'] ? String(req.headers['x-am-source']) : undefined,
    error: reply.statusCode >= 400 ? String(req.headers['x-am-error'] ?? '') : undefined,
  });
});

app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
  // An upstream Apple failure carries its own status; pass it through instead
  // of turning a "not found" or "bad parameter" into a 500.
  const upstream = error instanceof AmpError ? error.status : undefined;
  const status = upstream ?? error.statusCode ?? 500;
  if (status >= 500) app.log.error({ err: error }, 'request failed');
  reply.code(status).send({
    error: error.message || 'Internal error',
    ...(status >= 500 ? { detail: error.stack } : {}),
  });
});

await app.register(catalogRoutes);
await app.register(libraryRoutes);
await app.register(mediaRoutes);
await app.register(authRoutes);
await app.register(adminRoutes);

app.get(openApiPath, async () => openApiDocument);

app.get('/docs', async (_req, reply) => {
  reply.header('Content-Type', 'text/html; charset=utf-8');
  return reply.send(openApiHtml());
});

app.get('/api/health', async () => {
  const session = getActiveSession();
  return {
    ok: true,
    connected: Boolean(session),
    storefront: session?.storefront ?? config.defaultStorefront,
    developerToken: developerTokenStatus(),
    apiHost: config.apiHost,
  };
});

// Serve the built web client when it exists, so one process runs the whole app.
if (fs.existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Not found' });
    }
    return reply.sendFile('index.html');
  });
} else {
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
    return reply
      .code(503)
      .type('text/html')
      .send(
        '<h1>Web client not built</h1><p>Run <code>npm run build</code> in the project root, or use the Vite dev server on port 5173.</p>',
      );
  });
}

// Keep the request log bounded.
pruneRequestLog();

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Apple Music web server ready on http://${config.host}:${config.port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
