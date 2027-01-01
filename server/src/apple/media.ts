import crypto from 'node:crypto';
import { AmpClient } from './amp-client.js';
import { config } from '../config.js';

/**
 * Media pipeline for Apple Music tracks.
 *
 * Two very different paths exist:
 *
 *  - **Preview streams** (`attributes.previews[0].url`) are plain 30 second
 *    AAC files served from audio-ssl.itunes.apple.com. No DRM, no account
 *    required — they download directly.
 *
 *  - **Full tracks** go through Apple's `webPlayback` service. It returns one
 *    media playlist per quality/codec combination. Each playlist references a
 *    `skd://` key URI, which is FairPlay initData: the browser's own FairPlay
 *    CDM consumes it and performs the licence exchange against Apple's key
 *    server — the same mechanism Apple's web player uses.
 *
 *    Apple's CDN serves the playlists and the byte-ranged media files with
 *    `Access-Control-Allow-Origin: *`, so the browser can fetch them
 *    cross-origin without a proxy. The `skd://` URI must therefore reach the
 *    CDM untouched.
 */

export interface PlaybackAsset {
  flavor: string;
  url: string;
  fileSize: number;
  metadata?: unknown;
}

export interface PlaybackInfo {
  trackId: string;
  catalogId: string;
  songId?: string;
  /** One media playlist per quality/codec combination. */
  assets: PlaybackAsset[];
  /** FairPlay application certificate bundle used by the browser CDM. */
  keyCertUrl?: string;
  /** Apple licence server the CDM talks to. */
  keyServerUrl?: string;
  widevineCertUrl?: string;
  isItunesStream?: boolean;
}

/** Bitrate per flavour suffix (the number after the codec family). */
export function flavorBandwidth(flavor: string): number {
  const match = /(\d+)$/.exec(flavor);
  if (!match) return 128000;
  const kbps = Number(match[1]);
  return kbps > 1000 ? kbps : kbps * 1000;
}

/**
 * Apple exposes several renditions per track. The browser CDM decides which
 * one it can decode, so the master playlist advertises all of them and lets
 * the player pick.
 */
const FLAVOR_PREFERENCE = ['cbcp256', 'ctrp256', 'ibhp256', 'cbcp64', 'ctrp64', 'ibhp64'];

export function sortAssets(assets: PlaybackAsset[]): PlaybackAsset[] {
  return [...assets].sort((a, b) => {
    const ai = FLAVOR_PREFERENCE.indexOf(a.flavor.split(':').pop() ?? '');
    const bi = FLAVOR_PREFERENCE.indexOf(b.flavor.split(':').pop() ?? '');
    const ar = ai === -1 ? FLAVOR_PREFERENCE.length : ai;
    const br = bi === -1 ? FLAVOR_PREFERENCE.length : bi;
    if (ar !== br) return ar - br;
    return flavorBandwidth(b.flavor) - flavorBandwidth(a.flavor);
  });
}

/**
 * Builds an HLS master playlist that points at Apple's own media playlists.
 *
 * The `skd://` key URI inside each media playlist is FairPlay initData and
 * must reach the browser's CDM untouched — the CDM performs the licence
 * exchange against Apple's key server itself.
 */
export function buildMasterPlaylist(info: PlaybackInfo): string {
  const lines: string[] = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const asset of sortAssets(info.assets)) {
    const bandwidth = flavorBandwidth(asset.flavor);
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},AVERAGE-BANDWIDTH=${bandwidth},CODECS="mp4a.40.2"`);
    lines.push(asset.url);
  }
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* Caching                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * `webPlayback` is an expensive call and every HLS segment request needs the
 * very same rendition list, so the resolution is cached in memory.
 */
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const playbackCache = new Map<string, CacheEntry<PlaybackInfo>>();
const mediaFileCache = new Map<string, CacheEntry<MediaFile | null>>();
const playlistCache = new Map<string, CacheEntry<string | null>>();

const PLAYBACK_TTL_MS = 5 * 60 * 1000;
const MEDIA_FILE_TTL_MS = 60 * 1000;
const PLAYLIST_TTL_MS = 60 * 1000;

/** Drops the cached playback information (for one track, or all of them). */
export function invalidatePlaybackCache(catalogId?: string): void {
  if (catalogId) {
    playbackCache.delete(catalogId);
    playlistCache.delete(catalogId);
    return;
  }
  playbackCache.clear();
  mediaFileCache.clear();
  playlistCache.clear();
}

/** `resolvePlaybackInfo` with an in-memory cache. */
export async function getPlaybackInfo(client: AmpClient, catalogId: string): Promise<PlaybackInfo> {
  const hit = playbackCache.get(catalogId);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const info = await resolvePlaybackInfo(client, catalogId);
  playbackCache.set(catalogId, { value: info, expiresAt: Date.now() + PLAYBACK_TTL_MS });
  return info;
}

/** `resolveMediaFile` with an in-memory cache. */
export async function getMediaFile(asset: PlaybackAsset): Promise<MediaFile | null> {
  const hit = mediaFileCache.get(asset.url);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const media = await resolveMediaFile(asset);
  mediaFileCache.set(asset.url, { value: media, expiresAt: Date.now() + MEDIA_FILE_TTL_MS });
  return media;
}

/** Apple's media playlist of a rendition, with an in-memory cache. */
export async function getMediaPlaylist(assetUrl: string): Promise<string | null> {
  const hit = playlistCache.get(assetUrl);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const playlist = await fetchText(assetUrl);
  playlistCache.set(assetUrl, { value: playlist, expiresAt: Date.now() + MEDIA_FILE_TTL_MS });
  return playlist;
}

/** The `#EXT-X-KEY` line of a media playlist, if it has one. */
export function parseKeyTag(playlist: string): { keyFormat: string; keyUri: string | null; method: string } {
  const tag = /#EXT-X-KEY:[^\n]*/.exec(playlist)?.[0] ?? '';
  const keyFormat = /KEYFORMAT="([^"]*)"/.exec(tag)?.[1] ?? 'none';
  const keyUri = /URI="([^"]*)"/.exec(tag)?.[1] ?? null;
  const method = /METHOD=([^,]+)/.exec(tag)?.[1]?.trim() ?? 'NONE';
  return { keyFormat, keyUri, method };
}

/** Segment count and total duration of a media playlist. */
export function parsePlaylistStats(playlist: string): { segments: number; duration: number } {
  const durations = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
  return {
    segments: durations.length,
    duration: durations.reduce((sum, value) => sum + value, 0),
  };
}

/**
 * Resolves the full-track playback information for a catalog song.
 *
 * The endpoint is Apple's `webPlayback` service. It is different from the
 * `subVideoPlaybackInfo` route mentioned in most published write-ups, which
 * now answers 404. The account token travels as `X-Apple-Music-User-Token`.
 */
export async function resolvePlaybackInfo(
  client: AmpClient,
  catalogId: string,
  _storefront?: string,
): Promise<PlaybackInfo> {
  const playRes = await client.request<any>(
    `https://${config.playHost}/WebObjects/MZPlay.woa/wa/webPlayback`,
    {
      method: 'POST',
      headers: { 'X-Apple-Music-User-Token': client.mediaUserToken ?? '' },
      body: { salableAdamId: String(catalogId) },
    },
  );

  const songList = playRes.data?.songList ?? [];
  const entry = songList[0] ?? {};
  const assets: PlaybackAsset[] = (entry.assets ?? [])
    .filter((a: any) => typeof a?.URL === 'string')
    .map((a: any) => ({
      flavor: String(a.flavor ?? ''),
      url: String(a.URL),
      fileSize: Number(a['file-size'] ?? 0),
      metadata: a.metadata,
    }));

  return {
    trackId: catalogId,
    catalogId,
    songId: entry.songId !== undefined ? String(entry.songId) : undefined,
    assets,
    keyCertUrl: entry['hls-key-cert-url'],
    keyServerUrl: entry['hls-key-server-url'],
    widevineCertUrl: entry['widevine-cert-url'],
    isItunesStream: entry['is-itunes-stream'],
  };
}

/**
 * The playback payload shared by the stream routes.
 *
 * `hlsManifest` points at this server's own master playlist, which references
 * the proxied media playlists. The FairPlay `skd://` key URI inside them is
 * passed through untouched so the browser's CDM can run the licence exchange.
 */
export async function buildStreamPayload(
  client: AmpClient,
  track: { id: string; previewUrl?: string },
  catalogId: string,
): Promise<Record<string, unknown>> {
  const previewUrl = track.previewUrl ?? null;
  const mediaUserToken = client.mediaUserToken;
  if (!mediaUserToken) {
    return {
      trackId: track.id,
      catalogId,
      connected: false,
      previewUrl,
      hlsManifest: null,
      assets: [],
      note: 'Connect an account to resolve the full-length stream. The 30 second preview works without one.',
    };
  }

  const playback = await resolvePlaybackInfo(client, catalogId);
  const hlsManifest = playback.assets.length ? `/api/songs/${catalogId}/manifest.m3u8` : null;
  return {
    trackId: track.id,
    catalogId,
    connected: true,
    previewUrl,
    hlsManifest,
    songId: playback.songId ?? null,
    assets: playback.assets.map((a) => ({
      flavor: a.flavor,
      url: a.url,
      bandwidth: flavorBandwidth(a.flavor),
    })),
    keyCertUrl: playback.keyCertUrl ?? null,
    keyServerUrl: playback.keyServerUrl ?? null,
    widevineCertUrl: playback.widevineCertUrl ?? null,
    drmProtected: Boolean(hlsManifest),
    /**
     * Everything a FairPlay capable browser needs: the application
     * certificate, the key system id and the endpoint that performs the
     * licence exchange on the server.
     */
    fairplay: {
      keySystem: 'com.apple.fps',
      certUrl: playback.keyCertUrl ?? null,
      licenseUrl: hlsManifest ? `/api/songs/${catalogId}/license` : null,
    },
    note: hlsManifest
      ? 'Full-length renditions are FairPlay protected. A browser with a FairPlay CDM (Safari on macOS/iOS) can play the manifest; other browsers fall back to the preview.'
      : 'Apple did not return a stream for this track.',
  };
}

export async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': config.userAgent, Accept: '*/*' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function fetchBinary(url: string, headers: Record<string, string> = {}): Promise<Buffer | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': config.userAgent, ...headers },
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * The media file behind a playback asset.
 *
 * Apple stores each rendition as one fragmented MP4 and the media playlist
 * addresses it with byte ranges. The file name is **not** derivable from the
 * playlist name — `*.cphq.aac.wa.m3u8` points at `*.cmhq.aac.wa.mp4` — so it
 * has to be read from the playlist's `#EXT-X-MAP` entry.
 */
export interface MediaFile {
  /** Absolute URL of the fragmented MP4 holding every segment. */
  url: string;
  /** Absolute URL of the initialisation segment. */
  initUrl: string;
  /** Byte range of the initialisation segment inside `url`. */
  initRange?: { length: number; offset: number };
}

const MAP_ENTRY = /#EXT-X-MAP:URI="([^"]+)"(?:,\s*BYTERANGE="(\d+)(?:@(\d+))?")?/;

/** Resolves the underlying media file for a playback asset. */
export async function resolveMediaFile(asset: PlaybackAsset): Promise<MediaFile | null> {
  const playlist = await fetchText(asset.url);
  if (!playlist) return null;

  const match = MAP_ENTRY.exec(playlist);
  const uri = match?.[1];
  if (!uri) return null;

  const fileUrl = /^https?:\/\//i.test(uri) ? uri : new URL(uri, asset.url).toString();

  const initRange =
    match[2] !== undefined
      ? { length: Number(match[2]), offset: match[3] !== undefined ? Number(match[3]) : 0 }
      : undefined;

  return { url: fileUrl, initUrl: fileUrl, initRange };
}

/**
 * Decrypts an AES-128-CTR protected fMP4 buffer.
 *
 * Kept for renditions whose key can be obtained directly. Apple's current
 * `webPlayback` renditions negotiate their key through the FairPlay CDM, so
 * the server side path only applies to unprotected or directly keyed assets.
 */
export function decryptAesCtr(data: Buffer, key: Buffer, iv: Buffer): Buffer {
  const decipher = crypto.createDecipheriv('aes-128-ctr', key, iv);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/* -------------------------------------------------------------------------- */
/* Same-origin HLS proxy                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Rewrites Apple's media playlist so that every byte range is served by this
 * server instead of Apple's CDN.
 *
 * Two reasons:
 *
 *  - the media stays same-origin, which keeps the browser's HLS loader free of
 *    cross-origin restrictions (Safari is picky here);
 *  - the `#EXT-X-KEY` line with the `skd://` FairPlay initData is handed over
 *    **untouched**, so the browser's own CDM performs the licence exchange
 *    against Apple's key server — the server never sees the key.
 *
 * Apple's playlist addresses one fragmented MP4 through byte ranges:
 *
 * ```
 * #EXT-X-MAP:URI="mzaf_A536115195.cmhq.aac.wa.mp4",BYTERANGE="974@0"
 * #EXTINF:9.98458,
 * #EXT-X-BYTERANGE:368633@974
 * mzaf_A536115195.cmhq.aac.wa.mp4
 * ```
 *
 * The rewritten playlist keeps the structure but points every URI at this
 * server, with the range encoded in the query string.
 */
export interface RewrittenPlaylist {
  text: string;
  segmentCount: number;
}

const BYTERANGE_TAG = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/;

export function rewriteMediaPlaylist(
  applePlaylist: string,
  segmentUrl: (offset: number, length: number) => string,
): RewrittenPlaylist {
  const out: string[] = [];
  let pending: { offset: number; length: number } | null = null;
  let segmentCount = 0;

  for (const raw of applePlaylist.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      const range = BYTERANGE_TAG.exec(line);
      if (range) {
        pending = {
          length: Number(range[1]),
          offset: range[2] !== undefined ? Number(range[2]) : 0,
        };
        // The range travels in the segment URL instead of in the tag.
        continue;
      }

      if (line.startsWith('#EXT-X-MAP:')) {
        const mapRange = /BYTERANGE="(\d+)(?:@(\d+))?"/.exec(line);
        const offset = mapRange?.[2] !== undefined ? Number(mapRange[2]) : 0;
        const length = mapRange?.[1] !== undefined ? Number(mapRange[1]) : 0;
        out.push(`#EXT-X-MAP:URI="${segmentUrl(offset, length)}"`);
        continue;
      }

      // Everything else — most importantly the `#EXT-X-KEY` line with the
      // `skd://` FairPlay initData — is passed through byte for byte.
      out.push(line);
      continue;
    }

    out.push(pending ? segmentUrl(pending.offset, pending.length) : segmentUrl(0, 0));
    segmentCount += 1;
    pending = null;
  }

  return { text: out.join('\n'), segmentCount };
}

/**
 * The master playlist for the proxied renditions.
 *
 * Every variant points at this server's own media playlist, so the whole
 * playback happens same-origin.
 */
export function buildProxiedMasterPlaylist(catalogId: string, playback: PlaybackInfo): string {
  const lines: string[] = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
  sortAssets(playback.assets).forEach((asset, index) => {
    const bandwidth = flavorBandwidth(asset.flavor);
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},AVERAGE-BANDWIDTH=${bandwidth},CODECS="mp4a.40.2"`,
    );
    lines.push(`/api/songs/${catalogId}/media.m3u8?rendition=${index}`);
  });
  return lines.join('\n');
}
