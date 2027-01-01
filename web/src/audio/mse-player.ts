import { api } from '../lib/api';

/**
 * A Media Source Extensions player for Apple's full-length streams.
 *
 * Apple's full tracks are HLS playlists whose media is cbcs encrypted. The
 * browser's own CDM has to decrypt them, and every browser implements a
 * different one — Apple's web player picks according to the key system the
 * browser supports:
 *
 *  - **Safari** — `com.apple.fps` (FairPlay). The key URI is a `skd://`
 *    init data blob that the browser exchanges for a licence.
 *  - **Chrome / Edge** — `com.widevine.alpha` (Widevine) and
 *    `com.microsoft.playready` (PlayReady). The playlist carries the
 *    matching PSSH / header as a `data:` URI.
 *
 * The flow implemented here:
 *
 *   1. read the media playlist of a variant (segments, init segment, keys)
 *   2. pick the key system this browser implements and read its init data
 *   3. attach the CDM to the media element and load Apple's certificate
 *   4. start a key session with the init data
 *   5. hand the CDM's challenge to our server, which performs the licence
 *      exchange with Apple's key server (the account token stays server side)
 *   6. feed the init segment and the media segments into a `SourceBuffer`
 *
 * Nothing is decrypted on the server: the browser's CDM does that, exactly
 * like Apple's own player does.
 */

/** Apple's FairPlay key system. */
export const FAIRPLAY = 'com.apple.fps';
/** Google's Widevine key system. */
export const WIDEVINE = 'com.widevine.alpha';
/** Microsoft's PlayReady key system. */
export const PLAYREADY = 'com.microsoft.playready';

/** The Widevine PSSH system id. */
const WIDEVINE_PSSH_UUID = 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed';
/** The FairPlay key format of the playlist. */
const FAIRPLAY_KEY_FORMAT = 'com.apple.streamingkeydelivery';
/** The PlayReady key format of the playlist. */
const PLAYREADY_KEY_FORMAT = 'com.microsoft.playready';

/** How much audio to buffer ahead of the playhead, in seconds. */
const LOOKAHEAD_SECONDS = 30;

/** The codec every variant of Apple's catalogue uses. */
const AUDIO_CONTENT_TYPE = 'audio/mp4; codecs="mp4a.40.2"';

export interface PlaybackVariant {
  index: number;
  bandwidth: number;
  codecs: string;
  keyFormats: string[];
  mediaPlaylist: string;
}

/** One rendition of the older `webPlayback` service. */
export interface LegacyRendition {
  index: number;
  keyFormat: string;
  keyUri: string | null;
  mediaPlaylist: string;
}

/** The playback plan of the older `webPlayback` service. */
export interface LegacyPlaybackPlan {
  trackId: string;
  catalogId: string;
  certUrl: string | null;
  licenseUrl: string;
  renditions: LegacyRendition[];
}

export interface PlaybackPlan {
  trackId: string;
  manifestUrl: string;
  licenseUrl: string;
  keyServerUrl?: string | null;
  fairPlayCertUrl: string | null;
  widevineCertUrl: string | null;
  /**
   * The init data of every key system, ready for `generateRequest`.
   *
   *  - `com.apple.fps` — the `skd://` blob.
   *  - `com.microsoft.playready` — the PlayReady header, base64 encoded.
   *  - `com.widevine.alpha` — the Widevine PSSH, base64 encoded. It wraps
   *    the track's real key id, which is the one the decoder asks the CDM
   *    for.
   */
  initData: Record<string, string>;
  /** The track's key id, base64 encoded. */
  keyId: string | null;
  /**
   * Apple stamps the media fragments a few seconds ahead of the track, so
   * the player shifts them back by this many seconds.
   */
  timestampOffset: number;
  variants: PlaybackVariant[];
}

interface KeyDeclaration {
  keyFormat: string;
  keyUri: string;
}

interface Segment {
  url: string;
  start: number;
  duration: number;
}

interface ParsedPlaylist {
  initUrl: string | null;
  keys: KeyDeclaration[];
  segments: Segment[];
}

interface KeyChoice {
  keySystem: string;
  initData: ArrayBuffer;
  /** The init data type used for `generateRequest`. */
  initDataType: string;
  /** The init data types requested from the key system. */
  accessTypes: string[];
  certUrl: string | null;
  /**
   * The spellings of the init blob that may identify it to Apple's licence
   * server. The server tries them one after another.
   */
  uris: string[];
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Decodes a `data:` URI into its bytes. */
function decodeDataUri(uri: string): Uint8Array | null {
  const match = /^data:[^,]*;base64,(.*)$/i.exec(uri);
  if (!match) return null;
  try {
    return fromBase64(match[1] ?? '');
  } catch {
    return null;
  }
}

/** Parses our proxied media playlist. */
export function parseMediaPlaylist(text: string): ParsedPlaylist {
  const initUrl = /#EXT-X-MAP:URI="([^"]+)"/.exec(text)?.[1] ?? null;

  const keys: KeyDeclaration[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-KEY:')) continue;
    const keyFormat = /KEYFORMAT="([^"]*)"/.exec(line)?.[1] ?? 'none';
    const keyUri = /URI="([^"]*)"/.exec(line)?.[1] ?? '';
    keys.push({ keyFormat, keyUri });
  }

  const segments: Segment[] = [];
  let start = 0;
  let pendingDuration = 0;
  let pendingUrl: string | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      pendingDuration = Number(/^#EXTINF:([\d.]+)/.exec(line)?.[1] ?? 0);
      continue;
    }
    if (line.startsWith('#')) continue;
    if (pendingUrl) {
      segments.push({ url: pendingUrl, start, duration: pendingDuration });
      start += pendingDuration;
      pendingUrl = null;
    }
    pendingUrl = line;
  }
  if (pendingUrl) segments.push({ url: pendingUrl, start, duration: pendingDuration });

  return { initUrl, keys, segments };
}

/**
 * The `requestMediaKeySystemAccess` configurations to try, in order.
 *
 * The CDMs differ in what they accept: Safari wants `skd` init data and
 * refuses persistent sessions, Chrome's Widevine wants `cenc` and is happy
 * with either. Rather than guessing, every configuration is tried until one
 * is accepted.
 */
function accessConfigurations(
  keySystem: string,
  initDataTypes: string[],
): MediaKeySystemConfiguration[] {
  const audio = [{ contentType: AUDIO_CONTENT_TYPE }];
  const configs: MediaKeySystemConfiguration[] = [];

  if (keySystem === FAIRPLAY) {
    configs.push({
      initDataTypes,
      audioCapabilities: [{ contentType: AUDIO_CONTENT_TYPE, robustness: '' }],
      distinctiveIdentifier: 'not-allowed',
      persistentState: 'not-allowed',
      sessionTypes: ['temporary'],
    });
    configs.push({ initDataTypes, audioCapabilities: audio });
    configs.push({ initDataTypes: ['keyids', 'cenc'], audioCapabilities: audio });
    return configs;
  }

  configs.push({
    initDataTypes,
    audioCapabilities: audio,
    distinctiveIdentifier: 'optional',
    persistentState: 'optional',
  });
  configs.push({ initDataTypes, audioCapabilities: audio });
  configs.push({ initDataTypes: ['cenc'], audioCapabilities: audio });
  return configs;
}

/** Asks the browser for access to a key system. */
export async function requestAccess(
  keySystem: string,
  initDataTypes: string[],
): Promise<MediaKeySystemAccess> {
  let lastError: unknown = null;
  for (const config of accessConfigurations(keySystem, initDataTypes)) {
    try {
      return await navigator.requestMediaKeySystemAccess(keySystem, [config]);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${keySystem} is not available`);
}

/**
 * Finds out which key system this browser implements.
 *
 * Safari answers for FairPlay, Chrome for Widevine, Edge for PlayReady.
 * The probe is a real `requestMediaKeySystemAccess` call, so nothing is
 * guessed from the user agent.
 */
export async function detectKeySystem(): Promise<string | null> {
  if (typeof navigator === 'undefined') return null;
  if (typeof navigator.requestMediaKeySystemAccess !== 'function') return null;

  for (const keySystem of [FAIRPLAY, WIDEVINE, PLAYREADY]) {
    const initDataTypes =
      keySystem === FAIRPLAY ? ['skd'] : keySystem === WIDEVINE ? ['cenc'] : ['cenc'];
    try {
      await requestAccess(keySystem, initDataTypes);
      return keySystem;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** True when this browser could possibly decrypt Apple's streams. */
export function keySystemAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.requestMediaKeySystemAccess === 'function' &&
    typeof window !== 'undefined' &&
    Boolean(window.MediaKeys)
  );
}

/**
 * The spellings of a Widevine init blob that Apple's licence server may
 * accept.
 *
 * Apple's own player uses different ones depending on the path it took:
 * the HLS.js path wraps the PSSH in a `data:;base64,` URI, the `encrypted`
 * event path sends the bare base64 of the PSSH, and the legacy path sends
 * the bare key id.
 */
function widevineUris(pssh: Uint8Array, playlistUri: string): string[] {
  const out: string[] = [];
  const push = (value: string): void => {
    if (value && !out.includes(value)) out.push(value);
  };

  const psshBase64 = base64(pssh);
  push(`data:;base64,${psshBase64}`);
  push(psshBase64);
  push(playlistUri);

  // The key id out of the PSSH: `12 <len> <key id>`.
  if (pssh.length >= 32) {
    const view = new DataView(pssh.buffer, pssh.byteOffset, pssh.byteLength);
    const dataSize = view.getUint32(28);
    const data = pssh.subarray(32, 32 + dataSize);
    for (let i = 0; i < data.length; i += 1) {
      if (data[i] !== 0x12) continue;
      const length = data[i + 1] ?? 0;
      if (length === 0 || i + 2 + length > data.length) continue;
      const keyIdBase64 = base64(data.slice(i + 2, i + 2 + length));
      push(`data:;base64,${keyIdBase64}`);
      push(keyIdBase64);
      break;
    }
  }
  return out;
}

export class MsePlayer {
  private readonly audio: HTMLAudioElement;
  private mediaSource: MediaSource | null = null;
  private sourceBuffer: SourceBuffer | null = null;
  private session: MediaKeySession | null = null;
  private objectUrl: string | null = null;
  private segments: Segment[] = [];
  private nextIndex = 0;
  private bufferedUntil = 0;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();
  private licenceReady: Promise<void> | null = null;

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
  }

  /** Serialises the SourceBuffer operations. */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Picks the key system this browser implements and reads its init data out
   * of the playlist.
   */
  private async selectKeySystem(keys: KeyDeclaration[], plan: PlaybackPlan): Promise<KeyChoice> {
    const fairPlay = keys.find((key) => key.keyFormat === FAIRPLAY_KEY_FORMAT);
    const widevine = keys.find((key) => key.keyFormat === WIDEVINE_PSSH_UUID);
    const playReady = keys.find((key) => key.keyFormat === PLAYREADY_KEY_FORMAT);

    if (fairPlay) {
      try {
        // Safari's FairPlay takes the `skd://` blob as its init data.
        await requestAccess(FAIRPLAY, ['skd']);
        const skd = plan.initData[FAIRPLAY] ?? fairPlay.keyUri;
        return {
          keySystem: FAIRPLAY,
          initData: new TextEncoder().encode(skd).slice().buffer as ArrayBuffer,
          initDataType: 'skd',
          accessTypes: ['skd'],
          certUrl: plan.fairPlayCertUrl,
          uris: [skd],
        };
      } catch {
        // Safari only — every other browser refuses FairPlay.
      }
    }

    if (widevine) {
      await requestAccess(WIDEVINE, ['cenc', 'keyids']);
      const encoded = plan.initData[WIDEVINE];
      const pssh = encoded ? fromBase64(encoded) : decodeDataUri(widevine.keyUri);
      if (!pssh) throw new Error('The Widevine init data in the playlist is unreadable');
      // The track's key id identifies the init blob; the key id inside
      // Apple's own PSSH is a different one.
      const uris = plan.keyId ? [`data:;base64,${plan.keyId}`] : [];
      return {
        keySystem: WIDEVINE,
        initData: pssh.slice().buffer as ArrayBuffer,
        initDataType: 'cenc',
        accessTypes: ['cenc', 'keyids'],
        certUrl: plan.widevineCertUrl,
        uris: [...uris, ...widevineUris(pssh, widevine.keyUri)],
      };
    }

    if (playReady) {
      await requestAccess(PLAYREADY, ['cenc']);
      const encoded = plan.initData[PLAYREADY];
      const header = encoded ? fromBase64(encoded) : decodeDataUri(playReady.keyUri);
      if (!header) throw new Error('The PlayReady header in the playlist is unreadable');
      return {
        keySystem: PLAYREADY,
        initData: header.slice().buffer as ArrayBuffer,
        initDataType: 'cenc',
        accessTypes: ['cenc'],
        certUrl: null,
        uris: [playReady.keyUri, base64(header)],
      };
    }

    throw new Error('This browser implements none of the key systems Apple offers');
  }

  /**
   * Loads a track and prepares it for playback.
   *
   * The returned promise resolves once the media is ready to play.
   */
  async load(plan: PlaybackPlan, variant: PlaybackVariant, trackId: string): Promise<void> {
    const text = await fetch(variant.mediaPlaylist).then((res) => {
      if (!res.ok) throw new Error(`Could not read the media playlist (${res.status})`);
      return res.text();
    });
    const playlist = parseMediaPlaylist(text);
    if (!playlist.initUrl || !playlist.segments.length) {
      throw new Error('The media playlist does not contain any segment');
    }
    this.segments = playlist.segments;
    this.nextIndex = 0;
    this.bufferedUntil = 0;

    const choice = await this.selectKeySystem(playlist.keys, plan);
    await this.setupSource(plan.timestampOffset);
    await this.setupKeySession(choice, trackId);

    await this.enqueue(async () => {
      await this.appendUrl(this.sourceBuffer!, playlist.initUrl!);
      this.bufferedUntil = this.segments[0]?.duration ?? 0;
      await this.feed();
    });
  }

  /**
   * Loads a track through the older `webPlayback` service.
   *
   * That service only offers FairPlay, so this is the fallback for browsers
   * where the modern asset does not work out.
   */
  async loadLegacy(
    plan: LegacyPlaybackPlan,
    rendition: LegacyRendition,
    trackId: string,
  ): Promise<void> {
    const text = await fetch(rendition.mediaPlaylist).then((res) => {
      if (!res.ok) throw new Error(`Could not read the media playlist (${res.status})`);
      return res.text();
    });
    const playlist = parseMediaPlaylist(text);
    if (!playlist.initUrl || !playlist.segments.length) {
      throw new Error('The media playlist does not contain any segment');
    }
    this.segments = playlist.segments;
    this.nextIndex = 0;
    this.bufferedUntil = 0;

    const skd =
      rendition.keyUri ?? playlist.keys.find((key) => key.keyFormat === FAIRPLAY_KEY_FORMAT)?.keyUri;
    if (!skd) throw new Error('The rendition does not carry a FairPlay key URI');

    await requestAccess(FAIRPLAY, ['skd']);
    const choice: KeyChoice = {
      keySystem: FAIRPLAY,
      initData: new TextEncoder().encode(skd).slice().buffer as ArrayBuffer,
      initDataType: 'skd',
      accessTypes: ['skd'],
      certUrl: plan.certUrl,
      uris: [skd],
    };

    await this.setupSource(0);
    await this.setupKeySession(choice, trackId);

    await this.enqueue(async () => {
      await this.appendUrl(this.sourceBuffer!, playlist.initUrl!);
      this.bufferedUntil = this.segments[0]?.duration ?? 0;
      await this.feed();
    });
  }

  /** Creates the MediaSource and the audio SourceBuffer. */
  private async setupSource(timestampOffset: number): Promise<void> {
    const mediaSource = new MediaSource();
    this.mediaSource = mediaSource;
    this.objectUrl = URL.createObjectURL(mediaSource);
    this.audio.src = this.objectUrl;
    await new Promise<void>((resolve) => {
      mediaSource.addEventListener('sourceopen', () => resolve(), { once: true });
    });
    const buffer = mediaSource.addSourceBuffer(AUDIO_CONTENT_TYPE);
    buffer.mode = 'segments';
    // Apple stamps the fragments a few seconds ahead of the track; shift
    // them back so that the track starts at zero.
    if (timestampOffset) buffer.timestampOffset = timestampOffset;
    this.sourceBuffer = buffer;
  }

  /** Attaches the CDM and starts the licence exchange. */
  private async setupKeySession(choice: KeyChoice, trackId: string): Promise<void> {
    const access = await requestAccess(choice.keySystem, choice.accessTypes);
    const mediaKeys = await access.createMediaKeys();
    await this.audio.setMediaKeys(mediaKeys);
    if (choice.certUrl) {
      await mediaKeys.setServerCertificate(await this.fetchCertificate(choice.certUrl));
    }

    const session = mediaKeys.createSession();
    this.session = session;

    this.licenceReady = new Promise<void>((resolve, reject) => {
      session.addEventListener('message', (event) => {
        void (async () => {
          try {
            const message = new Uint8Array((event as MediaKeyMessageEvent).message);
            // PlayReady's challenge is an XML document; the licence server
            // wants the text inside the `Challenge` element.
            const challenge =
              choice.keySystem === PLAYREADY
                ? this.readPlayReadyChallenge(message)
                : base64(message);
            const { license } = await api.license(trackId, {
              challenge,
              uris: choice.uris,
              keySystem: choice.keySystem,
            });
            const licenceBytes = fromBase64(license);
            await session.update(licenceBytes.slice().buffer as ArrayBuffer);
            resolve();
          } catch (error) {
            reject(error);
          }
        })();
      });
    });

    await session.generateRequest(choice.initDataType, choice.initData);
  }

  /** Reads the `Challenge` element out of a PlayReady message. */
  private readPlayReadyChallenge(message: Uint8Array): string {
    const xml = new TextDecoder('utf-16le').decode(message);
    const match = /<Challenge[^>]*>([\s\S]*?)<\/Challenge>/.exec(xml);
    return match?.[1]?.trim() ?? xml;
  }

  /** Loads the CDM certificate. */
  private async fetchCertificate(certUrl: string): Promise<ArrayBuffer> {
    const res = await fetch(certUrl);
    if (!res.ok) {
      throw new Error(`Could not load the CDM certificate (${res.status})`);
    }
    return res.arrayBuffer();
  }

  /** Appends the next segments until the buffer is far enough ahead. */
  private async feed(): Promise<void> {
    const buffer = this.sourceBuffer;
    if (!buffer || this.disposed) return;
    if (this.licenceReady) {
      // Wait for the key, otherwise the browser rejects the encrypted samples.
      await this.licenceReady.catch(() => undefined);
    }
    while (
      !this.disposed &&
      this.nextIndex < this.segments.length &&
      this.bufferedUntil < this.audio.currentTime + LOOKAHEAD_SECONDS
    ) {
      const segment = this.segments[this.nextIndex];
      if (!segment) break;
      await this.appendUrl(buffer, segment.url);
      this.bufferedUntil = segment.start + segment.duration;
      this.nextIndex += 1;
    }
  }

  /** Appends one URL to the SourceBuffer and waits for it to be stored. */
  private async appendUrl(buffer: SourceBuffer, url: string): Promise<void> {
    const data = await fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Could not fetch a media segment (${res.status})`);
      return res.arrayBuffer();
    });
    await new Promise<void>((resolve, reject) => {
      const onUpdate = (): void => {
        buffer.removeEventListener('error', onError);
        resolve();
      };
      const onError = (): void => {
        buffer.removeEventListener('updateend', onUpdate);
        reject(new Error('The media segment could not be appended'));
      };
      buffer.addEventListener('updateend', onUpdate, { once: true });
      buffer.addEventListener('error', onError, { once: true });
      buffer.appendBuffer(data);
    });
  }

  /** Restarts the buffer at the position the playhead was moved to. */
  private async handleSeek(): Promise<void> {
    const buffer = this.sourceBuffer;
    if (!buffer || !this.segments.length) return;
    const target = this.audio.currentTime;
    let index = this.segments.findIndex((segment) => segment.start + segment.duration > target);
    if (index < 0) index = this.segments.length - 1;

    const segment = this.segments[index];
    if (!segment) return;
    await new Promise<void>((resolve) => {
      buffer.addEventListener('updateend', () => resolve(), { once: true });
      buffer.remove(0, Math.max(buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0, target));
    });

    buffer.timestampOffset = target - segment.start;
    this.nextIndex = index;
    this.bufferedUntil = segment.start;
    await this.feed();
  }

  /** Keeps the buffer fed while the track plays. */
  start(): void {
    const tick = (): void => {
      if (this.disposed) return;
      void this.enqueue(() => this.feed());
      window.setTimeout(tick, 2000);
    };
    tick();
  }

  /** Releases everything this player holds. */
  destroy(): void {
    this.disposed = true;
    try {
      this.session?.close();
    } catch {
      /* already closed */
    }
    try {
      if (this.mediaSource?.readyState === 'open') this.mediaSource.endOfStream();
    } catch {
      /* ignore */
    }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.mediaSource = null;
    this.sourceBuffer = null;
    this.session = null;
  }
}
