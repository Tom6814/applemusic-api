import type {
  AccountSession,
  Album,
  Artist,
  ChartGroup,
  Genre,
  LyricsPayload,
  Playlist,
  SearchResults,
  SessionState,
  Track,
} from './types';

const BASE = '/api';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in (body as Record<string, unknown>)
        ? String((body as { error: unknown }).error)
        : `Request failed with HTTP ${res.status}`;
    throw new ApiError(message, res.status);
  }
  return body as T;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.append(key, String(value));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

export const api = {
  health: () => request<{ ok: boolean; connected: boolean; storefront: string }>('/health'),

  // --- auth ---------------------------------------------------------------
  session: () => request<SessionState>('/auth/session'),
  loginWithToken: (mediaUserToken: string, extra?: { itua?: string; storefront?: string; label?: string }) =>
    request<{ session: AccountSession }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ mediaUserToken, ...extra }),
    }),
  loginWithCookie: (cookie: string, extra?: { storefront?: string; label?: string }) =>
    request<{ session: AccountSession }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ cookie, ...extra }),
    }),
  logout: () => request<{ connected: boolean }>('/auth/logout', { method: 'POST' }),
  switchSession: (id: string) =>
    request<{ session: AccountSession }>('/auth/switch', { method: 'POST', body: JSON.stringify({ id }) }),
  developerToken: () =>
    request<{ developerToken: string; expiresAt: number; source: string }>('/auth/developer-token'),
  instructions: () =>
    request<{ steps: string[]; origins: string[]; optionalHeaders: string[]; note: string }>(
      '/auth/instructions',
    ),

  // --- catalog ------------------------------------------------------------
  search: (term: string, types = 'songs,albums,artists,playlists', limit = 24) =>
    request<{ term: string; results: SearchResults }>(`/search${qs({ term, types, limit })}`),
  suggestions: (term: string) => request<{ suggestions: string[] }>(`/suggestions${qs({ term })}`),
  song: (id: string) => request<{ track: Track | null }>(`/songs/${id}`),
  album: (id: string) => request<{ album: Album | null; tracks: Track[] }>(`/albums/${id}`),
  artist: (id: string) =>
    request<{
      artist: Artist | null;
      topSongs: Track[];
      albums: Album[];
      latestRelease: Album[];
      similarArtists: Artist[];
    }>(`/artists/${id}`),
  playlist: (id: string) => request<{ playlist: Playlist | null; tracks: Track[] }>(`/playlists/${id}`),
  charts: (types = 'songs', genre?: string) =>
    request<{
      groups: ChartGroup[];
      songs: Track[];
      albums: Album[];
      artists: Artist[];
      playlists: Playlist[];
    }>(`/charts${qs({ types, genre })}`),
  genres: () => request<{ genres: Genre[] }>('/genres'),
  stations: () => request<{ stations: ChartGroup[] }>('/stations'),

  // --- library (requires a connected account) ----------------------------
  account: () =>
    request<{ session: { id: string; label: string; storefront: string }; account: Record<string, unknown> }>(
      '/account',
    ),
  librarySongs: () => request<{ tracks: Track[]; next: string | null }>('/library/songs'),
  libraryAlbums: () => request<{ albums: Album[]; next: string | null }>('/library/albums'),
  libraryArtists: () => request<{ artists: Artist[]; next: string | null }>('/library/artists'),
  libraryPlaylists: () => request<{ playlists: Playlist[]; next: string | null }>('/library/playlists'),
  libraryPlaylistTracks: (id: string) =>
    request<{ tracks: Track[]; next: string | null }>(`/library/playlists/${id}/tracks`),
  libraryRecentlyAdded: () => request<{ tracks: Track[] }>('/library/recently-added'),
  librarySearch: (term: string) => request<{ results: SearchResults }>(`/library/search${qs({ term })}`),
  recommendations: () => request<{ playlists: Playlist[] }>('/recommendations'),
  favorites: () => request<{ playlists: Playlist[] }>('/favorites'),

  // --- playback -----------------------------------------------------------
  lyrics: (songId: string, params: { title?: string; artist?: string; duration?: number }) =>
    request<LyricsPayload>(`/lyrics/${songId}${qs(params)}`),
  stream: (songId: string) =>
    request<{
      trackId: string;
      catalogId: string;
      connected: boolean;
      previewUrl: string | null;
      /**
       * Browser-playable master manifest served by this server. It points at
       * the proxied media playlists, whose FairPlay `skd://` key URI is passed
       * through untouched so the browser's CDM can run the licence exchange.
       */
      hlsManifest: string | null;
      /** The full-length renditions Apple offers for this track. */
      assets: Array<{ flavor: string; url: string; bandwidth: number }>;
      keyCertUrl?: string | null;
      keyServerUrl?: string | null;
      widevineCertUrl?: string | null;
      drmProtected?: boolean;
      /** Everything a FairPlay capable browser needs for the licence exchange. */
      fairplay?: {
        keySystem: string;
        certUrl: string | null;
        licenseUrl: string | null;
      };
      note: string;
    }>(`/songs/${songId}/stream`),

  /**
   * Performs the licence exchange on the server.
   *
   * The developer token and the account token never leave the server; only
   * the CDM challenge travels here and only the licence travels back.
   *
   * `uris` carries the spellings of the init blob the client knows about —
   * Apple's licence server expects one specific spelling and the server tries
   * them one after another.
   */
  license: (
    songId: string,
    body: { challenge: string; uri?: string; uris?: string[]; keySystem?: string; isLibrary?: boolean },
  ) =>
    request<{ license: string; keySystem?: string; uri?: string }>(`/songs/${songId}/license`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** The playback plan of a track: variants, key formats and certificates. */
  playback: (songId: string) =>
    request<{
      trackId: string;
      catalogId: string;
      manifestUrl: string;
      licenseUrl: string;
      keyServerUrl: string | null;
      fairPlayCertUrl: string | null;
      widevineCertUrl: string | null;
      appleFairPlayCertUrl: string | null;
      appleWidevineCertUrl: string | null;
      /**
       * The init data of every key system, ready for `generateRequest`:
       * the `skd://` blob for FairPlay, the PlayReady header and the
       * Widevine PSSH (base64 encoded).
       */
      initData: Record<string, string>;
      /** The track's key id, base64 encoded. */
      keyId: string | null;
      /** The shift that brings the media fragments back to the track start. */
      timestampOffset: number;
      variants: Array<{
        index: number;
        bandwidth: number;
        codecs: string;
        keyFormats: string[];
        mediaPlaylist: string;
      }>;
    }>(`/songs/${songId}/playback`),

  /**
   * The renditions of a track.
   *
   * Apple offers every track in several flavours; they differ in how the
   * content key is delivered. A player picks the flavour its key system
   * understands.
   */
  renditions: (songId: string) =>
    request<{
      trackId: string;
      catalogId: string;
      certUrl: string | null;
      licenseUrl: string;
      renditions: Array<{
        index: number;
        flavor: string;
        bandwidth: number;
        keyFormat: string;
        keyMethod: string;
        keyUri: string | null;
        segments: number;
        duration: number;
        mediaPlaylist: string;
      }>;
    }>(`/songs/${songId}/renditions`),

  // --- admin --------------------------------------------------------------
  adminLogin: (password: string) =>
    request<{ token: string; expiresAt: number }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  adminOverview: (token: string) =>
    request<AdminOverview>('/admin/overview', { headers: { 'x-am-admin-token': token } }),
  adminSessions: (token: string) =>
    request<{ sessions: AccountSession[] }>('/admin/sessions', { headers: { 'x-am-admin-token': token } }),
  adminCreateSession: (
    token: string,
    body: { mediaUserToken: string; itua?: string; storefront?: string; label?: string },
  ) =>
    request<{ session: AccountSession }>('/admin/sessions', {
      method: 'POST',
      headers: { 'x-am-admin-token': token },
      body: JSON.stringify(body),
    }),
  adminUpdateSession: (token: string, id: string, patch: Partial<AccountSession>) =>
    request<{ session: AccountSession }>(`/admin/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'x-am-admin-token': token },
      body: JSON.stringify(patch),
    }),
  adminDeleteSession: (token: string, id: string) =>
    request<{ ok: boolean }>(`/admin/sessions/${id}`, {
      method: 'DELETE',
      headers: { 'x-am-admin-token': token },
    }),
  adminRefreshToken: (token: string) =>
    request<{ developerToken: string; expiresAt: number; source: string }>('/admin/token/refresh', {
      method: 'POST',
      headers: { 'x-am-admin-token': token },
    }),
  adminLogs: (token: string, limit = 200) =>
    request<{ logs: Array<Record<string, unknown>> }>(`/admin/logs${qs({ limit })}`, {
      headers: { 'x-am-admin-token': token },
    }),
  adminClearLogs: (token: string) =>
    request<{ ok: boolean }>('/admin/logs', { method: 'DELETE', headers: { 'x-am-admin-token': token } }),
  adminSettings: (token: string) =>
    request<{ settings: Record<string, string> }>('/admin/settings', {
      headers: { 'x-am-admin-token': token },
    }),
  adminSaveSettings: (token: string, settings: Record<string, string>) =>
    request<{ ok: boolean }>('/admin/settings', {
      method: 'PUT',
      headers: { 'x-am-admin-token': token },
      body: JSON.stringify(settings),
    }),
};

export interface AdminOverview {
  developerToken: {
    present: boolean;
    expiresAt: number | null;
    expiresInMs: number | null;
    fetchedAt: number | null;
    source: string | null;
  };
  sessions: { count: number; active: number };
  requests: {
    total: number;
    errors: number;
    last24h: number;
    last24hErrors: number;
    last24hAvgMs: number;
  };
  topPaths: Array<{ path: string; hits: number; avgMs: number; lastTs: number }>;
  settings: { storefront: string; apiHost: string; clientVersion: string };
}
