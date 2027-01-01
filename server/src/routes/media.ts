import type { FastifyInstance } from 'fastify';
import { AmpClient } from '../apple/amp-client.js';
import { dataArray, normalizeTrack } from '../apple/normalize.js';
import {
  buildProxiedMasterPlaylist,
  buildStreamPayload,
  fetchText,
  flavorBandwidth,
  getMediaFile,
  getMediaPlaylist,
  getPlaybackInfo,
  parseKeyTag,
  parsePlaylistStats,
  resolveMediaFile,
  resolvePlaybackInfo,
  rewriteMediaPlaylist,
  sortAssets,
} from '../apple/media.js';
import { getActiveSession } from '../sessions.js';
import { getDeveloperToken } from '../apple/developer-token.js';
import {
  fetchAssetRange,
  fetchCertificate,
  getModernContext,
  licenceUriCandidates,
  parseKeyDeclarations,
  rewriteModernMediaPlaylist,
} from '../apple/play-assets.js';
import { config } from '../config.js';

/** The key systems a browser may ask a licence for. */
const ALLOWED_KEY_SYSTEMS = ['com.apple.fps', 'com.widevine.alpha', 'com.microsoft.playready'];

const client = (): AmpClient => {
  const session = getActiveSession();
  return new AmpClient({
    mediaUserToken: session?.mediaUserToken,
    itua: session?.itua,
    storefront: session?.storefront,
  });
};

const storefront = (): string => getActiveSession()?.storefront ?? config.defaultStorefront;

async function trackFor(id: string): Promise<{ track: ReturnType<typeof normalizeTrack>; catalogId: string } | null> {
  const res = await client().get(`/v1/catalog/${storefront()}/songs/${id}`, { query: { include: 'albums' } });
  const raw = dataArray(res.data)[0];
  if (!raw) return null;
  const track = normalizeTrack(raw);
  return { track, catalogId: String(track.id) };
}

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Cover art. The catalog stores artwork as a template such as
   * `.../{w}x{h}bb.jpg`; this resolves the template and streams the image.
   */
  app.get('/api/artwork', async (req, reply) => {
    const { url, size } = req.query as Record<string, string>;
    if (!url) return reply.code(400).send({ error: 'url is required' });
    const px = Math.min(Math.max(Number(size) || 300, 16), 3000);
    const resolved = url.replace('{w}', String(px)).replace('{h}', String(px));
    if (!/^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(resolved)) {
      return reply.code(400).send({ error: 'Only mzstatic artwork URLs are allowed' });
    }
    const res = await fetch(resolved, { headers: { 'User-Agent': config.userAgent } });
    if (!res.ok) return reply.code(res.status).send({ error: 'Artwork not available' });
    reply.header('Content-Type', res.headers.get('content-type') ?? 'image/jpeg');
    reply.header('Cache-Control', 'public, max-age=604800');
    return reply.send(Buffer.from(await res.arrayBuffer()));
  });

  /** Cover art for one track, album or playlist. */
  app.get('/api/cover/:kind/:id', async (req, reply) => {
    const { kind, id } = req.params as { kind: string; id: string };
    const { size } = req.query as Record<string, string>;
    const px = Math.min(Math.max(Number(size) || 300, 16), 3000);
    const paths: Record<string, string> = {
      song: `/v1/catalog/${storefront()}/songs/${id}`,
      album: `/v1/catalog/${storefront()}/albums/${id}`,
      artist: `/v1/catalog/${storefront()}/artists/${id}`,
      playlist: `/v1/catalog/${storefront()}/playlists/${id}`,
    };
    const path = paths[kind];
    if (!path) return reply.code(400).send({ error: `Unknown resource type "${kind}"` });

    const res = await client().get(path);
    const raw = dataArray(res.data)[0] as any;
    const template: string | undefined = raw?.attributes?.artwork?.url;
    if (!template) return reply.code(404).send({ error: 'No artwork for this resource' });

    const resolved = template.replace('{w}', String(px)).replace('{h}', String(px));
    const image = await fetch(resolved, { headers: { 'User-Agent': config.userAgent } });
    if (!image.ok) return reply.code(image.status).send({ error: 'Artwork not available' });
    reply.header('Content-Type', image.headers.get('content-type') ?? 'image/jpeg');
    reply.header('Cache-Control', 'public, max-age=604800');
    return reply.send(Buffer.from(await image.arrayBuffer()));
  });

  /**
   * The audio file for a track.
   *
   * By default this returns Apple's 30 second preview, which is a plain AAC
   * file that needs no account and no DRM. `?full=1` resolves the full-length
   * track instead, which requires a connected account.
   */
  app.get('/api/songs/:id/file', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { full } = req.query as Record<string, string>;
    const info = await trackFor(id);
    if (!info) return reply.code(404).send({ error: 'Track not found' });

    if (full === '1' || full === 'true') {
      const session = getActiveSession();
      if (!session) {
        return reply.code(401).send({
          error: 'Full-length audio needs a connected Apple Music account',
          hint: 'Connect an account first, then retry with ?full=1',
        });
      }
      const playback = await resolvePlaybackInfo(client(), info.catalogId, session.storefront);
      const asset = playback.assets[0];
      if (!asset) {
        return reply.code(502).send({ error: 'Apple did not return a playable rendition for this track' });
      }
      const media = await resolveMediaFile(asset);
      if (!media) {
        return reply.code(502).send({ error: 'Could not resolve the media file for this rendition' });
      }
      const upstream = await fetch(media.url, { headers: { 'User-Agent': config.userAgent } });
      if (!upstream.ok) {
        return reply.code(upstream.status).send({ error: 'Media fetch failed' });
      }
      reply.header('Content-Type', 'audio/mp4');
      reply.header('Content-Length', upstream.headers.get('content-length') ?? '0');
      reply.header('Content-Disposition', `attachment; filename="${info.track.id}.mp4"`);
      reply.header('X-Apple-DRM', 'FairPlay');
      return reply.send(Buffer.from(await upstream.arrayBuffer()));
    }

    if (!info.track.previewUrl) {
      return reply.code(404).send({ error: 'No preview stream is available for this track' });
    }
    const res = await fetch(info.track.previewUrl, { headers: { 'User-Agent': config.userAgent } });
    if (!res.ok) return reply.code(res.status).send({ error: 'Preview stream not available' });
    reply.header('Content-Type', res.headers.get('content-type') ?? 'audio/mp4');
    reply.header('Content-Disposition', `inline; filename="${info.track.id}-preview.m4a"`);
    return reply.send(Buffer.from(await res.arrayBuffer()));
  });

  /** Playback information for a track: renditions, key server and manifest. */
  app.get('/api/songs/:id/stream', async (req) => {
    const { id } = req.params as { id: string };
    const info = await trackFor(id);
    if (!info) return { trackId: id, error: 'Track not found' };
    return buildStreamPayload(client(), info.track, info.catalogId);
  });

  /**
   * The playback plan of a track.
   *
   * Everything a client needs to play the full-length track: the variants
   * Apple offers, the key formats each of them carries (FairPlay, PlayReady
   * and Widevine), the certificates and the endpoint that performs the
   * licence exchange.
   *
   * The client picks the key system its browser implements and drives its own
   * CDM — the server never decrypts anything.
   */
  app.get('/api/songs/:id/playback', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    if (!context) {
      return reply.code(502).send({ error: 'Apple did not return a play asset for this track' });
    }

    return {
      trackId: id,
      catalogId: id,
      manifestUrl: `/api/songs/${id}/manifest.m3u8`,
      licenseUrl: `/api/songs/${id}/license`,
      keyServerUrl: context.asset.keyServerUrl,
      // Same-origin certificate proxies — the browser never talks to Apple
      // for the CDM certificate.
      fairPlayCertUrl: `/api/songs/${id}/certificate?keySystem=com.apple.fps`,
      widevineCertUrl: `/api/songs/${id}/certificate?keySystem=com.widevine.alpha`,
      // The addresses Apple handed out, for clients that fetch them itself.
      appleFairPlayCertUrl: context.asset.fairPlayCertUrl,
      appleWidevineCertUrl: context.asset.widevineCertUrl,
      /**
       * The init data of every key system, ready to hand to the browser's
       * CDM:
       *
       *  - `com.apple.fps` — the `skd://` blob.
       *  - `com.microsoft.playready` — the PlayReady header, base64 encoded.
       *  - `com.widevine.alpha` — the Widevine PSSH, base64 encoded. It
       *    wraps the track's *real* key id, which is the one the decoder
       *    asks for — not the key id inside Apple's own PSSH.
       */
      initData: context.initData,
      /** The track's key id, base64 encoded. */
      keyId: context.keyId,
      /**
       * Apple stamps the media fragments a few seconds ahead of the track;
       * the player has to shift them back by this many seconds.
       */
      timestampOffset: context.timestampOffset,
      variants: context.variants.map((variant) => {
        const playlist = context.playlists.get(variant.index) ?? '';
        return {
          index: variant.index,
          bandwidth: variant.bandwidth,
          codecs: variant.codecs,
          keyFormats: parseKeyDeclarations(playlist).map((key) => key.keyFormat),
          mediaPlaylist: `/api/songs/${id}/media.m3u8?variant=${variant.index}`,
        };
      }),
    };
  });

  /**
   * The HLS master manifest of the modern play asset.
   *
   * Every variant points at this server's own media playlist, so the whole
   * playback is same-origin. The key declarations of the variants — FairPlay
   * init data, PlayReady header and Widevine PSSH — are passed through
   * verbatim.
   */
  app.get('/api/songs/:id/manifest.m3u8', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    if (!context) return reply.code(502).send({ error: 'Apple did not return a play asset for this track' });

    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
    for (const variant of context.variants) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${variant.bandwidth},AVERAGE-BANDWIDTH=${variant.bandwidth},CODECS="${variant.codecs}"`,
      );
      lines.push(`/api/songs/${id}/media.m3u8?variant=${variant.index}`);
    }

    reply.header('Content-Type', 'application/vnd.apple.mpegurl');
    reply.header('Cache-Control', 'no-store');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(lines.join('\n'));
  });

  /**
   * The media playlist of one variant.
   *
   * With `?variant=` this serves the modern play asset: the `#EXT-X-KEY`
   * lines are passed through verbatim — they carry the FairPlay init data,
   * the PlayReady header and the Widevine PSSH, and the browser's CDM needs
   * them exactly as Apple wrote them.
   *
   * With `?rendition=` it serves the older `webPlayback` rendition, which
   * the `/renditions` endpoint points at.
   */
  app.get('/api/songs/:id/media.m3u8', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { variant, rendition } = req.query as Record<string, string>;

    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    if (rendition !== undefined) {
      const index = Number(rendition) || 0;
      const playback = await getPlaybackInfo(client(), id);
      const assets = sortAssets(playback.assets);
      const asset = assets[index];
      if (!asset) return reply.code(404).send({ error: 'Unknown rendition' });
      const playlist = await getMediaPlaylist(asset.url);
      if (!playlist) return reply.code(502).send({ error: 'The media playlist could not be loaded' });
      const rewritten = rewriteMediaPlaylist(playlist, (offset, length) =>
        `/api/songs/${id}/segment.mp4?rendition=${index}&offset=${offset}&length=${length}`,
      );
      reply.header('Content-Type', 'application/vnd.apple.mpegurl');
      reply.header('Cache-Control', 'no-store');
      reply.header('Access-Control-Allow-Origin', '*');
      return reply.send(rewritten.text);
    }

    const index = Number(variant ?? '0') || 0;

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    if (!context) return reply.code(502).send({ error: 'Apple did not return a play asset for this track' });

    const playlist = context.playlists.get(index);
    if (!playlist) return reply.code(404).send({ error: 'Unknown variant' });

    reply.header('Content-Type', 'application/vnd.apple.mpegurl');
    reply.header('Cache-Control', 'no-store');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(rewriteModernMediaPlaylist(playlist, id, index));
  });

  /**
   * One byte range of a variant.
   *
   * The browser asks for exactly the range the playlist describes; the range
   * is forwarded to Apple's media file with the account headers the signed
   * asset URL requires.
   */
  app.get('/api/songs/:id/segment.mp4', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { variant, rendition, offset, length } = req.query as Record<string, string>;
    const index = Number(variant ?? rendition ?? '0') || 0;
    const start = Number(offset ?? '0') || 0;
    const size = Number(length ?? '0') || 0;

    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });
    if (size <= 0) return reply.code(400).send({ error: 'A segment length is required' });

    if (rendition !== undefined) {
      const playback = await getPlaybackInfo(client(), id);
      const assets = sortAssets(playback.assets);
      const asset = assets[index];
      if (!asset) return reply.code(404).send({ error: 'Unknown rendition' });
      const media = await getMediaFile(asset);
      if (!media) return reply.code(502).send({ error: 'The media file could not be resolved' });
      const upstream = await fetch(media.url, {
        headers: {
          'User-Agent': config.userAgent,
          Range: `bytes=${start}-${start + size - 1}`,
        },
      });
      if (!upstream.ok && upstream.status !== 206) {
        return reply.code(upstream.status).send({ error: 'Segment fetch failed' });
      }
      reply.header('Content-Type', 'audio/mp4');
      reply.header('Cache-Control', 'public, max-age=3600');
      reply.header('Access-Control-Allow-Origin', '*');
      return reply.send(Buffer.from(await upstream.arrayBuffer()));
    }

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    if (!context) return reply.code(502).send({ error: 'Apple did not return a play asset for this track' });

    const file = context.files.get(index);
    if (!file) return reply.code(404).send({ error: 'Unknown variant' });

    const range = await fetchAssetRange(file, context.headers, start, size);
    if (!range) return reply.code(502).send({ error: 'Segment fetch failed' });

    reply.header('Content-Type', 'audio/mp4');
    reply.header('Accept-Ranges', 'none');
    reply.header('Cache-Control', 'public, max-age=3600');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(range.body);
  });

  /**
   * The renditions of a track, with the key format of each one.
   *
   * Apple offers every track in several flavours. They differ in how the
   * content key is delivered:
   *
   *  - `com.apple.streamingkeydelivery` — the FairPlay path. The key URI is a
   *    `skd://` initData blob, the browser's FairPlay CDM exchanges it for a
   *    licence at Apple's key server.
   *  - `identity` — the key is fetched over plain HTTPS from Apple's
   *    `identityKeyRequest` endpoint.
   *  - no key format — cbcs with the key inlined in the playlist.
   *
   * A player has to pick the flavour its key system understands, so this
   * endpoint hands out the full list.
   */
  app.get('/api/songs/:id/renditions', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const playback = await getPlaybackInfo(client(), id);
    const assets = sortAssets(playback.assets);
    if (!assets.length) return reply.code(502).send({ error: 'No playable rendition for this track' });

    const renditions = (
      await Promise.all(
        assets.map(async (asset, index) => {
          const playlist = await getMediaPlaylist(asset.url);
          if (!playlist) return null;
          const key = parseKeyTag(playlist);
          const stats = parsePlaylistStats(playlist);
          return {
            index,
            flavor: asset.flavor,
            bandwidth: flavorBandwidth(asset.flavor),
            keyFormat: key.keyFormat,
            keyMethod: key.method,
            keyUri: key.keyUri,
            segments: stats.segments,
            duration: Math.round(stats.duration * 100) / 100,
            mediaPlaylist: `/api/songs/${id}/media.m3u8?rendition=${index}`,
          };
        }),
      )
    ).filter(Boolean);

    return {
      trackId: id,
      catalogId: id,
      certUrl: playback.keyCertUrl ?? null,
      licenseUrl: `/api/songs/${id}/license`,
      renditions,
    };
  });

  /**
   * The CDM certificate of a key system.
   *
   * Apple's Widevine device certificate sits behind the account headers, so
   * the browser cannot fetch it itself — the server proxies it. The FairPlay
   * certificate bundle is public and is proxied as well, so that the browser
   * never talks to another origin.
   */
  app.get('/api/songs/:id/certificate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { keySystem } = req.query as Record<string, string>;

    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    if (!context) return reply.code(502).send({ error: 'Apple did not return a play asset for this track' });

    const isWidevine = keySystem === 'com.widevine.alpha';
    const url = isWidevine ? context.asset.widevineCertUrl : context.asset.fairPlayCertUrl;
    if (!url) return reply.code(404).send({ error: 'No certificate for this key system' });

    // Only Apple's own hosts get the account headers; the public FairPlay
    // bundle is fetched without them.
    const headers = url.includes('itunes.apple.com')
      ? context.headers
      : ({ 'User-Agent': config.userAgent } as Record<string, string>);

    const certificate = await fetchCertificate(url, headers);
    if (!certificate) return reply.code(502).send({ error: 'The certificate could not be loaded' });

    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Cache-Control', 'private, max-age=3600');
    reply.header('Access-Control-Allow-Origin', '*');
    return reply.send(certificate.body);
  });

  /**
   * The licence exchange (FairPlay, Widevine or PlayReady).
   *
   * The browser's own CDM produces the challenge; Apple only releases the key
   * when the request carries the developer token *and* the account's media
   * user token. Both live on the server, so the exchange happens here and
   * only the resulting licence travels back to the browser.
   *
   * The `uri` that identifies the init blob is not documented, and Apple's
   * own player spells it differently depending on the path it took. The
   * client may send the candidates it knows; the server adds the ones it
   * derives from the playlist and tries them one after another until Apple
   * hands out a licence.
   */
  app.post('/api/songs/:id/license', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const body = (req.body ?? {}) as {
      challenge?: string;
      uri?: string;
      uris?: string[];
      fallbackUri?: string;
      keySystem?: string;
      isLibrary?: boolean;
      userInitiated?: boolean;
    };
    const challenge = body.challenge;
    if (!challenge) {
      return reply.code(400).send({ error: 'challenge is required' });
    }

    // The browser tells us which key system its CDM implements.
    const keySystem = body.keySystem ?? 'com.apple.fps';
    if (!ALLOWED_KEY_SYSTEMS.includes(keySystem)) {
      return reply.code(400).send({ error: `Unsupported key system "${keySystem}"` });
    }

    const { token: developerToken } = await getDeveloperToken();
    const context = await getModernContext(id, developerToken, session.mediaUserToken, session.storefront);
    const keyServerUrl = context?.asset.keyServerUrl;
    if (!keyServerUrl) {
      return reply.code(502).send({ error: 'Apple did not return a licence server for this track' });
    }

    // The candidates: what the client sent first, then what the playlist
    // says. The order matters — Apple's own spelling comes first.
    const candidates: string[] = [];
    const push = (uri: string | undefined | null): void => {
      if (uri && !candidates.includes(uri)) candidates.push(uri);
    };
    for (const uri of body.uris ?? []) push(uri);
    push(body.uri);
    push(body.fallbackUri);
    for (const candidate of licenceUriCandidates(
      [...(context?.playlists.values() ?? [])],
      keySystem,
      context?.keyId,
    )) {
      push(candidate.uri);
    }
    if (!candidates.length) {
      return reply.code(400).send({ error: 'uri is required' });
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${developerToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (session.mediaUserToken) {
      headers['X-Apple-Music-User-Token'] = session.mediaUserToken;
    }
    // Apple's own player asks for a renewal when the key system is Widevine.
    if (keySystem === 'com.widevine.alpha') {
      headers['X-Apple-Renewal'] = 'true';
    }

    let lastStatus = 502;
    let lastDetail = '';

    for (const uri of candidates) {
      const upstream = await fetch(keyServerUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          adamId: id,
          isLibrary: Boolean(body.isLibrary),
          'user-initiated': Boolean(body.userInitiated),
          challenge,
          uri,
          'key-system': keySystem,
          // The streaming token — the account's media user token.
          stkn: session.mediaUserToken ?? '',
        }),
      });

      const text = await upstream.text();
      if (upstream.ok) {
        let parsed: { license?: string };
        try {
          parsed = JSON.parse(text) as { license?: string };
        } catch {
          lastStatus = 502;
          lastDetail = 'Apple returned an unreadable licence response';
          continue;
        }
        if (!parsed.license) {
          lastStatus = 502;
          lastDetail = 'Apple did not return a licence';
          continue;
        }
        return { license: parsed.license, keySystem, uri };
      }

      lastStatus = upstream.status;
      lastDetail = text.slice(0, 500);
    }

    return reply.code(lastStatus).send({
      error: 'The licence request was refused',
      detail: lastDetail,
      attempts: candidates.length,
    });
  });

  /** The fragmented MP4 behind a rendition (FairPlay encrypted). */
  app.get('/api/songs/:id/media.mp4', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getActiveSession();
    if (!session) return reply.code(401).send({ error: 'A connected account is required' });

    const info = await trackFor(id);
    if (!info) return reply.code(404).send({ error: 'Track not found' });

    const playback = await resolvePlaybackInfo(client(), info.catalogId, session.storefront);
    const asset = playback.assets[0];
    if (!asset) return reply.code(502).send({ error: 'No playable rendition for this track' });

    const media = await resolveMediaFile(asset);
    if (!media) return reply.code(502).send({ error: 'Could not resolve the media file for this rendition' });

    const upstream = await fetch(media.url, {
      headers: {
        'User-Agent': config.userAgent,
        ...(req.headers.range ? { Range: String(req.headers.range) } : {}),
      },
    });
    if (!upstream.ok && upstream.status !== 206) {
      return reply.code(upstream.status).send({ error: 'Media fetch failed' });
    }
    reply.code(upstream.status);
    reply.header('Content-Type', 'audio/mp4');
    reply.header('Content-Length', upstream.headers.get('content-length') ?? '0');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('X-Apple-DRM', 'FairPlay');
    const range = upstream.headers.get('content-range');
    if (range) reply.header('Content-Range', range);
    return reply.send(Buffer.from(await upstream.arrayBuffer()));
  });
}

