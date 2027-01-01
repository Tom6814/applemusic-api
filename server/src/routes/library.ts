import type { FastifyInstance } from 'fastify';
import { AmpClient, AmpError } from '../apple/amp-client.js';
import { dataArray, normalizeAlbum, normalizeArtist, normalizePlaylist, normalizeTrack } from '../apple/normalize.js';
import { fetchAmllDbTtml, fetchAppleLyricsTtml, resolveLyrics } from '../apple/lyrics.js';
import { buildStreamPayload } from '../apple/media.js';
import { getActiveSession, touchSession } from '../sessions.js';
import { config } from '../config.js';

/**
 * Account-scoped routes. Everything under `/v1/me/**` in Apple's API requires
 * the per-account `media-user-token`, so these routes fail clearly when no
 * account is connected.
 */
export async function libraryRoutes(app: FastifyInstance): Promise<void> {
  const requireSession = async (): Promise<{ client: AmpClient; session: NonNullable<ReturnType<typeof getActiveSession>> }> => {
    const session = getActiveSession();
    if (!session) {
      throw Object.assign(new Error('No Apple Music account connected'), { statusCode: 401 });
    }
    return {
      client: new AmpClient({
        mediaUserToken: session.mediaUserToken,
        itua: session.itua,
        storefront: session.storefront,
      }),
      session,
    };
  };

  app.get('/api/account', async () => {
    const { client, session } = await requireSession();
    try {
      const res = await client.get('/v1/me/account');
      const payload = res.data as any;
      const info = payload?.data?.[0]?.attributes ?? {};
      return {
        session: { id: session.id, label: session.label, storefront: session.storefront },
        account: {
          id: payload?.data?.[0]?.id,
          name: info.name ?? info.handle ?? null,
          email: info.email ?? null,
          subscription: info.subscription?.active ?? null,
          storefront: session.storefront,
        },
      };
    } catch (err) {
      if (err instanceof AmpError && err.status === 401) {
        throw Object.assign(new Error('The stored Apple Music token was rejected'), { statusCode: 401 });
      }
      throw err;
    }
  });

  app.get('/api/library/songs', async () => {
    const { client, session } = await requireSession();
    const res = await client.get('/v1/me/library/songs', { query: { limit: 100, include: 'catalog' } });
    touchSession(session.id);
    const payload = res.data as any;
    return { tracks: dataArray(payload).map(normalizeTrack), next: payload?.next ?? null };
  });

  app.get('/api/library/albums', async () => {
    const { client, session } = await requireSession();
    const res = await client.get('/v1/me/library/albums', { query: { limit: 100, include: 'catalog' } });
    touchSession(session.id);
    const payload = res.data as any;
    return { albums: dataArray(payload).map(normalizeAlbum), next: payload?.next ?? null };
  });

  app.get('/api/library/artists', async () => {
    const { client, session } = await requireSession();
    const res = await client.get('/v1/me/library/artists', { query: { limit: 100, include: 'catalog' } });
    touchSession(session.id);
    const payload = res.data as any;
    return { artists: dataArray(payload).map(normalizeArtist), next: payload?.next ?? null };
  });

  app.get('/api/library/playlists', async () => {
    const { client, session } = await requireSession();
    const res = await client.get('/v1/me/library/playlists', { query: { limit: 100, include: 'catalog' } });
    touchSession(session.id);
    const payload = res.data as any;
    return { playlists: dataArray(payload).map(normalizePlaylist), next: payload?.next ?? null };
  });

  app.get('/api/library/playlists/:id/tracks', async (req) => {
    const { id } = req.params as { id: string };
    const { limit = 100, offset = 0 } = req.query as Record<string, string>;
    const { client } = await requireSession();
    const res = await client.get(`/v1/me/library/playlists/${id}/tracks`, {
      query: { limit, offset, include: 'catalog' },
    });
    const payload = res.data as any;
    return { tracks: dataArray(payload).map(normalizeTrack), next: payload?.next ?? null };
  });

  app.get('/api/library/recently-added', async () => {
    const { client } = await requireSession();
    // Apple caps this shelf at 25 items; asking for more is a 400.
    const res = await client.get('/v1/me/library/recently-added', { query: { limit: 25, include: 'catalog' } });
    const payload = res.data as any;
    return { tracks: dataArray(payload).map(normalizeTrack) };
  });

  app.get('/api/library/search', async (req) => {
    const { term, limit = 25 } = req.query as Record<string, string>;
    if (!term) return { results: { songs: [], albums: [], artists: [], playlists: [] } };
    const { client } = await requireSession();
    // The library search only understands the `library-*` type names; the plain
    // catalog names (`songs`, `albums`, …) are rejected with 400.
    const res = await client.get('/v1/me/library/search', {
      query: {
        term,
        types: 'library-songs,library-albums,library-artists,library-playlists',
        limit,
        include: 'catalog',
      },
    });
    const payload = res.data as any;
    const pick = (key: string): any[] => (payload?.results?.[key]?.data ?? []) as any[];
    return {
      results: {
        songs: pick('library-songs').map(normalizeTrack),
        albums: pick('library-albums').map(normalizeAlbum),
        artists: pick('library-artists').map(normalizeArtist),
        playlists: pick('library-playlists').map(normalizePlaylist),
      },
    };
  });

  app.get('/api/recommendations', async () => {
    const { client } = await requireSession();
    const res = await client.get('/v1/me/recommendations', { query: { limit: 30 } });
    const payload = res.data as any;
    return { playlists: dataArray(payload).map(normalizePlaylist) };
  });

  app.get('/api/favorites', async () => {
    const { client } = await requireSession();
    const res = await client.get('/v1/me/favorites');
    const payload = res.data as any;
    return { playlists: dataArray(payload).map(normalizePlaylist) };
  });

  app.get('/api/social/profile', async () => {
    const { client } = await requireSession();
    const res = await client.get('/v1/me/social/profile');
    const payload = res.data as any;
    const data = payload?.data?.[0] ?? {};
    return { profile: { id: data.id ?? null, nickname: data.attributes?.nickname ?? null } };
  });

  /**
   * Lyrics.
   *
   * The pipeline is: AMLL's community word-timed TTML database → Apple's own
   * catalogue lyrics (line timed, word timing synthesised) → lrclib.net.
   * The `lines[]` array is AMLL's `LyricLine[]` shape, so the web player can
   * pass it straight to `<LyricPlayer>`.
   */
  app.get('/api/lyrics/:songId', async (req) => {
    const { songId } = req.params as { songId: string };
    const { title, artist, duration } = req.query as Record<string, string>;
    const session = getActiveSession();
    const client = new AmpClient({
      mediaUserToken: session?.mediaUserToken,
      itua: session?.itua,
      storefront: session?.storefront,
    });
    const storefront = session?.storefront ?? config.defaultStorefront;

    return resolveLyrics(client, storefront, songId, {
      title,
      artist,
      durationMs: duration ? Number(duration) : undefined,
    });
  });

  /** The raw TTML behind a track, for clients that want to parse it themselves. */
  app.get('/api/lyrics/:songId/ttml', async (req, reply) => {
    const { songId } = req.params as { songId: string };
    const session = getActiveSession();
    const client = new AmpClient({
      mediaUserToken: session?.mediaUserToken,
      itua: session?.itua,
      storefront: session?.storefront,
    });
    const storefront = session?.storefront ?? config.defaultStorefront;

    const dbTtml = await fetchAmllDbTtml(songId);
    const ttml = dbTtml ?? (await fetchAppleLyricsTtml(client, storefront, songId));
    if (!ttml) return reply.code(404).send({ error: 'No TTML is available for this track' });

    reply.header('Content-Type', 'application/xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=3600');
    return reply.send(ttml);
  });

  /**
   * Resolves the playback information for a track.
   *
   * The catalog `previews` URL is a 30 second AAC clip that plays in any
   * browser without DRM. Full-length playback goes through Apple's `webPlayback`
   * service; the returned `hlsManifest` points at this server's own master
   * playlist, which references Apple's media playlists directly so the
   * browser's FairPlay CDM can run the licence exchange.
   */
  app.get('/api/stream/:songId', async (req) => {
    const { songId } = req.params as { songId: string };
    const session = getActiveSession();
    const client = new AmpClient({
      mediaUserToken: session?.mediaUserToken,
      itua: session?.itua,
      storefront: session?.storefront,
    });

    const res = await client.get(`/v1/catalog/${session?.storefront ?? config.defaultStorefront}/songs/${songId}`, {
      query: { include: 'albums' },
    });
    const track = normalizeTrack(dataArray(res.data)[0] ?? {});
    const catalogId = String(track.id).replace(/^i\./, '');

    try {
      return await buildStreamPayload(client, track, catalogId);
    } catch {
      // Playback info is best-effort; the preview URL still works.
      return {
        trackId: String(songId),
        catalogId,
        connected: Boolean(session?.mediaUserToken),
        previewUrl: track.previewUrl ?? null,
        hlsManifest: null,
        assets: [],
        note: 'Only the 30 second preview stream is available.',
      };
    }
  });
}
