import { config } from '../config.js';
import { storeFrontHeader } from './storefronts.js';

/**
 * The modern playback asset pipeline.
 *
 * Apple's current web player does not use the `webPlayback` service any more.
 * It asks the media API for a *play asset* instead:
 *
 * ```
 * GET https://amp-api.music.apple.com/v1/play/assets
 *     ?id=<catalogId>&kind=song&includeLicenseUrls=true&hlsEncryption=CBC
 * Authorization: Bearer <developer token>
 * X-Apple-Music-User-Token: <media user token>
 * X-Apple-Store-Front: <storefront id, e.g. 143465-1,29>
 * ```
 *
 * The answer points at an HLS master playlist whose variants each carry
 * **three** key declarations — FairPlay (`skd://`), PlayReady and Widevine —
 * so the browser can pick the key system it actually implements:
 *
 * ```
 * #EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/P1235935788/e1",
 *      KEYFORMAT="com.apple.streamingkeydelivery"
 * #EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,<PlayReady header>",
 *      KEYFORMAT="com.microsoft.playready"
 * #EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,<Widevine pssh>",
 *      KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"
 * ```
 *
 * The Widevine PSSH is the Widevine system id, so Chrome can drive the whole
 * exchange with its own built in Widevine CDM — exactly what Apple's player
 * does in Chrome.
 *
 * The asset URLs are signed and short lived, and they only accept requests
 * that carry the account headers, so every request has to be made with the
 * session in place.
 */

export interface ModernAsset {
  /** The HLS master playlist of the asset. */
  url: string;
  /** Apple's licence server. */
  keyServerUrl: string;
  /** The FairPlay application certificate. */
  fairPlayCertUrl: string;
  /** The Widevine device certificate. */
  widevineCertUrl: string;
}

export interface AssetHeaders extends Record<string, string> {
  Authorization: string;
  'X-Apple-Music-User-Token': string;
  'X-Apple-Store-Front': string;
  Accept: string;
  Origin: string;
  Referer: string;
}

/** The headers every asset request needs. */
export function assetHeaders(
  developerToken: string,
  mediaUserToken: string | undefined,
  storefront: string | undefined,
): AssetHeaders {
  return {
    Authorization: `Bearer ${developerToken}`,
    'X-Apple-Music-User-Token': mediaUserToken ?? '',
    'X-Apple-Store-Front': storeFrontHeader(storefront),
    Accept: '*/*',
    Origin: 'https://music.apple.com',
    Referer: 'https://music.apple.com/',
  };
}

/**
 * Resolves the play asset of a song.
 *
 * Returns `null` when the account has no playback rights for the track or
 * when Apple does not answer — the caller can then fall back to the older
 * `webPlayback` renditions.
 */
export async function resolveModernAsset(
  developerToken: string,
  mediaUserToken: string | undefined,
  storefront: string | undefined,
  catalogId: string,
  kind = 'song',
): Promise<ModernAsset | null> {
  const url =
    `https://amp-api.music.apple.com/v1/play/assets` +
    `?id=${encodeURIComponent(catalogId)}&kind=${encodeURIComponent(kind)}` +
    `&includeLicenseUrls=true&hlsEncryption=CBC`;

  const headers = {
    ...assetHeaders(developerToken, mediaUserToken, storefront),
    Accept: 'application/json',
  };

  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      results?: { assets?: Array<Record<string, string>> };
    };
    const asset = body.results?.assets?.[0];
    if (!asset?.url) return null;
    return {
      url: asset.url,
      keyServerUrl: asset.keyServerUrl ?? '',
      fairPlayCertUrl: asset.fairPlayKeyCertificateUrl ?? '',
      widevineCertUrl: asset.widevineKeyCertificateUrl ?? '',
    };
  } catch {
    return null;
  }
}

export interface ModernVariant {
  index: number;
  /** Absolute URL of the media playlist. */
  url: string;
  bandwidth: number;
  codecs: string;
}

/** Parses the master playlist of a modern asset. */
export function parseMasterPlaylist(text: string, masterUrl: string): ModernVariant[] {
  const lines = text.split(/\r?\n/);
  const variants: ModernVariant[] = [];
  let pending: { bandwidth: number; codecs: string } | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bandwidth = Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0);
      const codecs = /CODECS="([^"]*)"/.exec(line)?.[1] ?? '';
      pending = { bandwidth, codecs };
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!pending) continue;
    variants.push({
      index: variants.length,
      url: new URL(line, masterUrl).toString(),
      bandwidth: pending.bandwidth,
      codecs: pending.codecs,
    });
    pending = null;
  }
  return variants;
}

/** The key declarations of a media playlist. */
export interface KeyDeclaration {
  keyFormat: string;
  keyUri: string;
  method: string;
}

/** Reads every `#EXT-X-KEY` line of a media playlist. */
export function parseKeyDeclarations(playlist: string): KeyDeclaration[] {
  const out: KeyDeclaration[] = [];
  for (const line of playlist.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-KEY:')) continue;
    const keyFormat = /KEYFORMAT="([^"]*)"/.exec(line)?.[1] ?? 'none';
    const keyUri = /URI="([^"]*)"/.exec(line)?.[1] ?? '';
    const method = /METHOD=([^,]+)/.exec(line)?.[1]?.trim() ?? 'NONE';
    out.push({ keyFormat, keyUri, method });
  }
  return out;
}

/**
 * Rewrites a modern media playlist so that every byte range is served by this
 * server.
 *
 * The `#EXT-X-KEY` lines are passed through **verbatim** — they carry the
 * FairPlay init data, the PlayReady header and the Widevine PSSH, and the
 * browser's CDM needs them exactly as Apple wrote them.
 */
export function rewriteModernMediaPlaylist(
  playlist: string,
  catalogId: string,
  variant: number,
): string {
  const segmentUrl = (offset: number, length: number): string =>
    `/api/songs/${catalogId}/segment.mp4?variant=${variant}&offset=${offset}&length=${length}`;

  const out: string[] = [];
  let pending: { offset: number; length: number } | null = null;

  for (const raw of playlist.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const match = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/.exec(line);
      if (match) {
        pending = {
          length: Number(match[1]),
          offset: match[2] !== undefined ? Number(match[2]) : 0,
        };
      }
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

    if (line.startsWith('#')) {
      // `#EXT-X-KEY` (FairPlay / PlayReady / Widevine) stays untouched.
      out.push(line);
      continue;
    }

    out.push(pending ? segmentUrl(pending.offset, pending.length) : segmentUrl(0, 0));
    pending = null;
  }

  return out.join('\n');
}

/** The media file behind a modern variant, read from its `#EXT-X-MAP`. */
export function resolveModernMediaFile(playlist: string, variantUrl: string): string | null {
  const mapUri = /#EXT-X-MAP:URI="([^"]+)"/.exec(playlist)?.[1];
  if (!mapUri) return null;
  return new URL(mapUri, variantUrl).toString();
}

/** Fetches a text resource with the account headers. */
export async function fetchAssetText(url: string, headers: AssetHeaders): Promise<string | null> {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * The candidate `uri` values a licence request may carry.
 *
 * Apple's own player derives the value from the key declaration of the
 * playlist, but the exact spelling depends on the code path it took:
 *
 *  - the HLS.js path wraps the init blob in a `data:;base64,` URI,
 *  - the `encrypted` event path sends the bare base64 of the init blob,
 *  - the legacy path sends the bare key id.
 *
 * None of these is documented, and Apple refuses a request that uses the
 * wrong one. So the server tries them one after another and keeps the first
 * licence Apple hands out.
 */
export interface LicenceUriCandidate {
  uri: string;
  /** Where this spelling comes from — used in the logs and in the error. */
  label: string;
}

/** Decodes a `data:` URI into its bytes. */
export function decodeDataUri(uri: string): Uint8Array | null {
  const match = /^data:[^,]*;base64,(.*)$/i.exec(uri);
  if (!match) return null;
  try {
    return Uint8Array.from(atob(match[1] ?? ''), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Encodes bytes as base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

/**
 * Reads the content key id out of a Widevine PSSH box.
 *
 * The box carries a `WidevinePsshData` protobuf; the key id is its second
 * field (`12 <len> <key id>`).
 */
export function widevineKeyId(pssh: Uint8Array): Uint8Array | null {
  if (pssh.length < 32) return null;
  const view = new DataView(pssh.buffer, pssh.byteOffset, pssh.byteLength);
  const dataSize = view.getUint32(28);
  const data = pssh.subarray(32, 32 + dataSize);
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] !== 0x12) continue;
    const length = data[i + 1] ?? 0;
    if (length === 0 || i + 2 + length > data.length) continue;
    return data.slice(i + 2, i + 2 + length);
  }
  return null;
}

/**
 * Builds the list of `uri` spellings that may identify an init blob to
 * Apple's licence server.
 */
export function licenceUriCandidates(
  playlists: string[],
  keySystem: string,
  keyId?: string | null,
): LicenceUriCandidate[] {
  const out: LicenceUriCandidate[] = [];
  const seen = new Set<string>();
  const push = (uri: string, label: string): void => {
    if (!uri || seen.has(uri)) return;
    seen.add(uri);
    out.push({ uri, label });
  };

  // The key id of the track is what Apple's own player identifies the init
  // blob by, so it comes first.
  if (keyId && keySystem === 'com.widevine.alpha') {
    push(`data:;base64,${keyId}`, 'track-key-id');
  }

  for (const playlist of playlists) {
    for (const key of parseKeyDeclarations(playlist)) {
      if (keySystem === 'com.apple.fps') {
        if (key.keyFormat === 'com.apple.streamingkeydelivery') {
          push(key.keyUri, 'fairplay-skd');
        }
        continue;
      }

      if (keySystem === 'com.widevine.alpha') {
        if (key.keyFormat !== 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed') continue;
        const bytes = decodeDataUri(key.keyUri);
        if (!bytes) continue;
        const base64 = encodeBase64(bytes);
        // The spelling Apple's HLS.js path uses.
        push(`data:;base64,${base64}`, 'widevine-pssh-data-uri');
        // The spelling the `encrypted` event path uses.
        push(base64, 'widevine-pssh-base64');
        // The key declaration exactly as the playlist spells it.
        push(key.keyUri, 'widevine-playlist-uri');
        const keyId = widevineKeyId(bytes);
        if (keyId) {
          const keyIdBase64 = encodeBase64(keyId);
          push(`data:;base64,${keyIdBase64}`, 'widevine-keyid-data-uri');
          push(keyIdBase64, 'widevine-keyid-base64');
        }
        continue;
      }

      if (keySystem === 'com.microsoft.playready') {
        if (key.keyFormat !== 'com.microsoft.playready') continue;
        push(key.keyUri, 'playready-header');
        const bytes = decodeDataUri(key.keyUri);
        if (bytes) push(encodeBase64(bytes), 'playready-base64');
      }
    }
  }

  return out;
}

/**
 * The byte ranges a media playlist addresses.
 */
export interface PlaylistRanges {
  /** The initialisation segment (`#EXT-X-MAP`). */
  init: { offset: number; length: number } | null;
  /** The media segments, in order. */
  segments: Array<{ offset: number; length: number }>;
}

/**
 * Reads the byte ranges out of a media playlist.
 *
 * Apple uses absolute ranges (`#EXT-X-BYTERANGE:174959@1557`), so the
 * offsets can be handed to the media file as they are.
 */
export function parsePlaylistRanges(playlist: string): PlaylistRanges {
  const init: { offset: number; length: number } | null = (() => {
    const line = playlist.split(/\r?\n/).find((l) => l.startsWith('#EXT-X-MAP:'));
    if (!line) return null;
    const match = /BYTERANGE="(\d+)(?:@(\d+))?"/.exec(line);
    if (!match) return null;
    return { length: Number(match[1]), offset: match[2] !== undefined ? Number(match[2]) : 0 };
  })();

  const segments: Array<{ offset: number; length: number }> = [];
  for (const line of playlist.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-BYTERANGE:')) continue;
    const match = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/.exec(line.trim());
    if (!match) continue;
    segments.push({
      length: Number(match[1]),
      offset: match[2] !== undefined ? Number(match[2]) : 0,
    });
  }

  return { init, segments };
}

/* -------------------------------------------------------------------------- */
/* The init segment                                                            */
/* -------------------------------------------------------------------------- */

interface Box {
  type: string;
  start: number;
  size: number;
}

/** Walks the boxes of an mp4 buffer. */
function walkBoxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let o = start;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (o + 8 <= end) {
    const size = view.getUint32(o);
    const type = String.fromCharCode(
      bytes[o + 4] ?? 0,
      bytes[o + 5] ?? 0,
      bytes[o + 6] ?? 0,
      bytes[o + 7] ?? 0,
    );
    if (size < 8 || o + size > end) break;
    out.push({ type, start: o, size });
    o += size;
  }
  return out;
}

export interface InitSegmentInfo {
  /** The default key id of the `tenc` box — the id the decoder asks for. */
  keyId: Uint8Array;
  /** The constant IV of a cbcs track. */
  constantIv: Uint8Array | null;
  /** The sample rate of the track. */
  timescale: number;
}

/**
 * Reads the `tenc` box of an init segment.
 *
 * The `tenc` box is where the content key id lives: the decoder asks the CDM
 * for exactly this key id, so the key session has to be started with it —
 * the key id inside Apple's PSSH is a different one.
 */
export function parseInitSegment(bytes: Uint8Array): InitSegmentInfo | null {
  let keyId: Uint8Array | null = null;
  let constantIv: Uint8Array | null = null;
  let timescale = 0;

  const descend = (start: number, end: number): void => {
    for (const box of walkBoxes(bytes, start, end)) {
      if (box.type === 'tenc' && !keyId) {
        const version = bytes[box.start + 8] ?? 0;
        // version/flags(4) reserved(1) and, for version 1, one more byte
        let p = box.start + 8 + 4 + 1;
        if (version === 1) p += 1;
        // isProtected(1) per_sample_IV_Size(1) default_KID(16)
        keyId = bytes.slice(p + 2, p + 18);
        continue;
      }
      if (box.type === 'mdhd' && !timescale) {
        const version = bytes[box.start + 8] ?? 0;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        // version/flags(4) creation(4|8) modification(4|8) timescale(4)
        timescale = version === 1 ? view.getUint32(box.start + 28) : view.getUint32(box.start + 20);
        continue;
      }
      if (box.type === 'stsd') {
        // version/flags(4) entry_count(4), then the sample entries
        for (const entry of walkBoxes(bytes, box.start + 16, box.start + box.size)) {
          // a sample entry carries 28 bytes before its child boxes
          descend(entry.start + 36, entry.start + entry.size);
        }
        continue;
      }
      if (
        ['moov', 'trak', 'mdia', 'minf', 'stbl', 'sinf', 'schi', 'mvex', 'moof', 'traf'].includes(
          box.type,
        )
      ) {
        descend(box.start + 8, box.start + box.size);
      }
    }
  };

  descend(0, bytes.length);
  if (!keyId) return null;
  return { keyId, constantIv, timescale };
}

/**
 * The base media decode time of a media fragment.
 *
 * Apple's fragments are stamped from a few seconds into the track — the
 * player has to shift them back so that the track starts at zero.
 */
export function parseFragmentStart(bytes: Uint8Array): number | null {
  for (const box of walkBoxes(bytes, 0, bytes.length)) {
    if (box.type !== 'moof') continue;
    for (const traf of walkBoxes(bytes, box.start + 8, box.start + box.size)) {
      if (traf.type !== 'traf') continue;
      for (const child of walkBoxes(bytes, traf.start + 8, traf.start + traf.size)) {
        if (child.type !== 'tfdt') continue;
        const version = bytes[child.start + 8] ?? 0;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return version === 1
          ? Number(view.getBigUint64(child.start + 12))
          : view.getUint32(child.start + 12);
      }
    }
  }
  return null;
}

/**
 * Builds the Widevine PSSH around a key id — the same bytes Apple's own
 * player hands to the CDM.
 */
export function buildWidevinePssh(keyId: Uint8Array): Uint8Array {
  const pssh = new Uint8Array([
    0, 0, 0, 52, 0x70, 0x73, 0x73, 0x68, 0, 0, 0, 0, 237, 239, 139, 169, 121, 214, 74, 206, 163,
    200, 39, 220, 213, 29, 33, 237, 0, 0, 0, 20, 8, 1, 18, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0,
  ]);
  pssh.set(keyId.subarray(0, 16), 36);
  return pssh;
}

/**
 * Fetches the CDM certificate of a key system.
 *
 * Apple's Widevine device certificate lives behind the account headers, so it
 * cannot be fetched by the browser directly — the server proxies it.
 */
export async function fetchCertificate(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: Buffer } | null> {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  } catch {
    return null;
  }
}

/** Fetches a byte range with the account headers. */
export async function fetchAssetRange(
  url: string,
  headers: AssetHeaders,
  offset: number,
  length: number,
): Promise<{ status: number; body: Buffer } | null> {
  try {
    const res = await fetch(url, {
      headers: { ...headers, Range: `bytes=${offset}-${offset + length - 1}` },
    });
    if (!res.ok && res.status !== 206) return null;
    const body = Buffer.from(await res.arrayBuffer());
    if (res.status === 200 && body.length > length) {
      return { status: 200, body: body.subarray(offset, offset + length) };
    }
    return { status: res.status, body };
  } catch {
    return null;
  }
}

/** The API host the play asset endpoint lives on. */
export const MEDIA_API_HOST = config.apiHost;

/* -------------------------------------------------------------------------- */
/* Cached asset context                                                       */
/* -------------------------------------------------------------------------- */

export interface ModernContext {
  asset: ModernAsset;
  headers: AssetHeaders;
  variants: ModernVariant[];
  /** The media playlist of every variant. */
  playlists: Map<number, string>;
  /** The media file of every variant. */
  files: Map<number, string>;
  /**
   * The default key id of the track, base64 encoded.
   *
   * This is the key id the decoder asks the CDM for — it is *not* the one
   * inside Apple's PSSH.
   */
  keyId: string | null;
  /**
   * The init data of every key system Apple offers for the track.
   *
   *  - `com.apple.fps` — the `skd://` blob, as a string.
   *  - `com.microsoft.playready` — the PlayReady header, base64 encoded.
   *  - `com.widevine.alpha` — the Widevine PSSH around the track's key id,
   *    base64 encoded.
   */
  initData: Record<string, string>;
  /**
   * The shift that brings the media fragments back to the start of the
   * track. Apple stamps them a few seconds ahead.
   */
  timestampOffset: number;
  expiresAt: number;
}

const modernCache = new Map<string, ModernContext>();
const MODERN_TTL_MS = 5 * 60 * 1000;

/** Drops the cached asset context (for one track, or all of them). */
export function invalidateModernCache(catalogId?: string): void {
  if (catalogId) modernCache.delete(catalogId);
  else modernCache.clear();
}

/**
 * Resolves the play asset of a track together with its variants and media
 * playlists.
 *
 * Everything is cached: the signed asset URLs are short lived and a single
 * track is fetched segment by segment, so the context has to survive.
 */
export async function getModernContext(
  catalogId: string,
  developerToken: string,
  mediaUserToken: string | undefined,
  storefront: string | undefined,
): Promise<ModernContext | null> {
  const cached = modernCache.get(catalogId);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const asset = await resolveModernAsset(developerToken, mediaUserToken, storefront, catalogId);
  if (!asset) return null;

  const headers = assetHeaders(developerToken, mediaUserToken, storefront);
  const master = await fetchAssetText(asset.url, headers);
  if (!master) return null;

  const variants = parseMasterPlaylist(master, asset.url);
  const playlists = new Map<number, string>();
  const files = new Map<number, string>();

  for (const variant of variants) {
    const playlist = await fetchAssetText(variant.url, headers);
    if (!playlist) continue;
    playlists.set(variant.index, playlist);
    const file = resolveModernMediaFile(playlist, variant.url);
    if (file) files.set(variant.index, file);
  }

  // The init segment carries the track's key id, and the first fragment
  // carries the timestamp the fragments are stamped with. Both decide
  // whether the browser's CDM can decrypt the media at all.
  const initData: Record<string, string> = {};
  let keyId: string | null = null;
  let timestampOffset = 0;

  const firstPlaylist = playlists.get(variants[0]?.index ?? 0) ?? '';
  for (const key of parseKeyDeclarations(firstPlaylist)) {
    if (key.keyFormat === 'com.apple.streamingkeydelivery') {
      initData['com.apple.fps'] = key.keyUri;
    } else if (key.keyFormat === 'com.microsoft.playready') {
      const bytes = decodeDataUri(key.keyUri);
      if (bytes) initData['com.microsoft.playready'] = encodeBase64(bytes);
    }
  }

  const firstFile = files.get(variants[0]?.index ?? 0);
  if (firstFile) {
    const ranges = parsePlaylistRanges(firstPlaylist);
    let timescale = 0;
    if (ranges.init) {
      const init = await fetchAssetRange(firstFile, headers, ranges.init.offset, ranges.init.length);
      if (init) {
        const info = parseInitSegment(init.body);
        if (info) {
          keyId = encodeBase64(info.keyId);
          initData['com.widevine.alpha'] = encodeBase64(buildWidevinePssh(info.keyId));
          timescale = info.timescale;
        }
      }
    }
    const firstSegment = ranges.segments[0];
    if (firstSegment && timescale > 0) {
      const head = await fetchAssetRange(
        firstFile,
        headers,
        firstSegment.offset,
        Math.min(firstSegment.length, 8192),
      );
      const start = head ? parseFragmentStart(head.body) : null;
      if (start !== null && start > 0) timestampOffset = -start / timescale;
    }
  }

  const context: ModernContext = {
    asset,
    headers,
    variants,
    playlists,
    files,
    keyId,
    initData,
    timestampOffset,
    expiresAt: Date.now() + MODERN_TTL_MS,
  };
  modernCache.set(catalogId, context);
  return context;
}
