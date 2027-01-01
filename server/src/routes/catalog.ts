import type { FastifyInstance } from 'fastify';
import { AmpClient } from '../apple/amp-client.js';
import {
  dataArray,
  normalizeAlbum,
  normalizeArtist,
  normalizeChart,
  normalizeGenre,
  normalizePlaylist,
  normalizeTrack,
  resultGroups,
  resultsArray,
} from '../apple/normalize.js';
import { getActiveSession } from '../sessions.js';
import { config } from '../config.js';

/**
 * Public catalog routes. These work without an Apple Music account because
 * they only need the scraped developer token.
 */
export async function catalogRoutes(app: FastifyInstance): Promise<void> {
  const clientFor = (): AmpClient => {
    const session = getActiveSession();
    return new AmpClient({
      mediaUserToken: session?.mediaUserToken,
      itua: session?.itua,
      storefront: session?.storefront,
    });
  };

  const storefront = (): string => getActiveSession()?.storefront ?? config.defaultStorefront;

  app.get('/api/search', async (req) => {
    const { term, types = 'songs,albums,artists,playlists', limit = 24 } = req.query as Record<string, string>;
    if (!term) return { results: { songs: [], albums: [], artists: [], playlists: [] } };

    const res = await clientFor().get(`/v1/catalog/${storefront()}/search`, {
      query: { term, types, limit, l: 'zh-Hans-CN' },
    });
    const payload = res.data as any;
    return {
      term,
      results: {
        songs: resultsArray(payload, 'songs').map(normalizeTrack),
        albums: resultsArray(payload, 'albums').map(normalizeAlbum),
        artists: resultsArray(payload, 'artists').map(normalizeArtist),
        playlists: resultsArray(payload, 'playlists').map(normalizePlaylist),
      },
    };
  });

  app.get('/api/suggestions', async (req) => {
    const { term } = req.query as Record<string, string>;
    if (!term) return { suggestions: [] };
    // Apple rejects the request with 400 "One or more kinds must be specified"
    // when `kinds` is missing, and with "Unknown suggestion kind" for anything
    // other than `terms`.
    const res = await clientFor().get(`/v1/catalog/${storefront()}/search/suggestions`, {
      query: { term, kinds: 'terms', l: 'zh-Hans-CN' },
    });
    const payload = res.data as any;
    // The suggestions endpoint answers with `results.suggestions[]`, where each
    // entry carries a plain `displayTerm` instead of the usual attributes bag.
    const list = payload?.results?.suggestions ?? [];
    return {
      suggestions: list.map((s: any) => s.displayTerm ?? s.searchTerm ?? s.id).filter(Boolean),
    };
  });

  app.get('/api/songs/:id', async (req) => {
    const { id } = req.params as { id: string };
    const res = await clientFor().get(`/v1/catalog/${storefront()}/songs/${id}`, {
      query: { include: 'albums,artists' },
    });
    const data = dataArray(res.data);
    return { track: data.length ? normalizeTrack(data[0] ?? {}) : null };
  });

  app.get('/api/albums/:id', async (req) => {
    const { id } = req.params as { id: string };
    const res = await clientFor().get(`/v1/catalog/${storefront()}/albums/${id}`, {
      query: { include: 'artists,tracks' },
    });
    const data = dataArray(res.data);
    if (!data.length) return { album: null, tracks: [] };
    const raw = data[0] as any;
    return {
      album: normalizeAlbum(raw),
      tracks: (raw.relationships?.tracks?.data ?? []).map(normalizeTrack),
    };
  });

  app.get('/api/albums/:id/tracks', async (req) => {
    const { id } = req.params as { id: string };
    const { limit = 100 } = req.query as Record<string, string>;
    const res = await clientFor().get(`/v1/catalog/${storefront()}/albums/${id}/tracks`, {
      query: { limit, include: 'artists' },
    });
    const payload = res.data as any;
    return { tracks: dataArray(payload).map(normalizeTrack), next: payload?.next ?? null };
  });

  app.get('/api/artists/:id', async (req) => {
    const { id } = req.params as { id: string };
    // The `views` parameter is what makes Apple return the top songs and album
    // shelves; without it the artist resource only carries relationships.
    const res = await clientFor().get(`/v1/catalog/${storefront()}/artists/${id}`, {
      query: {
        views: 'top-songs,latest-release,full-albums,featured-albums,similar-artists',
        include: 'albums',
        extend: 'editorialNotes',
        'limit[artists:top-songs]': 20,
        'limit[artists:full-albums]': 30,
      },
    });
    const data = dataArray(res.data);
    if (!data.length) return { artist: null };
    const raw = data[0] as any;
    const views = raw.views ?? {};
    return {
      artist: normalizeArtist(raw),
      topSongs: (views['top-songs']?.data ?? []).map(normalizeTrack),
      albums: (views['full-albums']?.data ?? views['featured-albums']?.data ?? []).map(normalizeAlbum),
      latestRelease: (views['latest-release']?.data ?? []).map(normalizeAlbum),
      similarArtists: (views['similar-artists']?.data ?? []).map(normalizeArtist),
    };
  });

  app.get('/api/artists/:id/albums', async (req) => {
    const { id } = req.params as { id: string };
    const { limit = '50' } = req.query as Record<string, string>;
    // There is no `relationships/albums` route for artists any more (404), and
    // `include=albums` comes back empty. The shelf lives in the `views`
    // parameter instead, and `full-albums` is the complete discography.
    const res = await clientFor().get(`/v1/catalog/${storefront()}/artists/${id}`, {
      query: {
        views: 'full-albums,featured-albums',
        include: 'albums',
        'limit[artists:full-albums]': limit,
        'limit[artists:featured-albums]': limit,
      },
    });
    const raw = dataArray(res.data)[0] as any;
    const views = raw?.views ?? {};
    const albums = [
      ...(views['full-albums']?.data ?? []),
      ...(views['featured-albums']?.data ?? []),
    ];
    // The two shelves can overlap; keep the first occurrence of each id.
    const seen = new Set<string>();
    const unique = albums.filter((a: any) => {
      const key = String(a?.id ?? '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { albums: unique.map(normalizeAlbum) };
  });

  app.get('/api/artists/:id/top-songs', async (req) => {
    const { id } = req.params as { id: string };
    const res = await clientFor().get(`/v1/catalog/${storefront()}/artists/${id}/view/top-songs`, {
      query: { limit: 25 },
    });
    return { tracks: dataArray(res.data).map(normalizeTrack) };
  });

  app.get('/api/playlists/:id', async (req) => {
    const { id } = req.params as { id: string };
    const res = await clientFor().get(`/v1/catalog/${storefront()}/playlists/${id}`, {
      query: { include: 'tracks,artists' },
    });
    const data = dataArray(res.data);
    if (!data.length) return { playlist: null, tracks: [] };
    const raw = data[0] as any;
    return {
      playlist: normalizePlaylist(raw),
      tracks: (raw.relationships?.tracks?.data ?? []).map(normalizeTrack),
    };
  });

  app.get('/api/playlists/:id/tracks', async (req) => {
    const { id } = req.params as { id: string };
    const { limit = 100, offset = 0 } = req.query as Record<string, string>;
    const res = await clientFor().get(`/v1/catalog/${storefront()}/playlists/${id}/tracks`, {
      query: { limit, offset },
    });
    const payload = res.data as any;
    return { tracks: dataArray(payload).map(normalizeTrack), next: payload?.next ?? null };
  });

  app.get('/api/charts', async (req) => {
    const { types = 'songs', genre } = req.query as Record<string, string>;
    const res = await clientFor().get(`/v1/catalog/${storefront()}/charts`, {
      query: { types, limit: 25, genre },
    });
    const payload = res.data as any;
    return {
      // Each chart group carries its own name ("most-played", "top-songs", …).
      groups: resultGroups(payload, 'songs').map((g) => ({ chart: g.chart, count: g.data.length })),
      charts: dataArray(payload).map(normalizeChart),
      songs: resultsArray(payload, 'songs').map(normalizeTrack),
      albums: resultsArray(payload, 'albums').map(normalizeAlbum),
      artists: resultsArray(payload, 'artists').map(normalizeArtist),
      playlists: resultsArray(payload, 'playlists').map(normalizePlaylist),
    };
  });

  app.get('/api/genres', async () => {
    const res = await clientFor().get(`/v1/catalog/${storefront()}/genres`, { query: { limit: 100 } });
    const genres = dataArray(res.data)
      .map(normalizeGenre)
      // Apple returns a "Podcasts" pseudo-genre (id 34) that is not music.
      .filter((g) => g.id !== '34' && g.name.toLowerCase() !== 'podcasts');
    return { genres };
  });

  app.get('/api/stations', async (req) => {
    const { ids } = req.query as Record<string, string>;
    // Apple's stations route is id-driven: without `ids` it answers 400
    // ("No id(s) supplied on the request").
    if (!ids) return { stations: [], note: 'Pass ?ids=<stationId>[,<stationId>…] to fetch stations.' };
    const res = await clientFor().get(`/v1/catalog/${storefront()}/stations`, { query: { ids } });
    return { stations: dataArray(res.data).map(normalizeChart) };
  });
}
