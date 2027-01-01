import { config } from './config.js';

/**
 * OpenAPI 3.1 description of the Apple Music web API.
 * Served at `/api/openapi.json` and rendered at `/docs`.
 */
export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Apple Music Web API',
    version: '1.0.0',
    description: [
      'A third-party REST API for Apple Music, built on the reverse engineered',
      'web client protocol.',
      '',
      '### Authentication',
      '',
      'Two separate tokens are used, exactly as Apple\'s own web player uses them:',
      '',
      '- **Developer token** — a long lived ES256 JWT (`kid: WebPlayKid`) that the',
      '  server scrapes from the public Apple Music web bundle and refreshes',
      '  automatically. Callers never need to supply it.',
      '- **User token** (`media-user-token`) — a per-account credential obtained by',
      '  signing in. It is required for `/api/me/**` routes, the library and',
      '  full-length streams. The server stores it encrypted.',
      '',
      '### ID prefixes',
      '',
      'Catalog resources use numeric or `pl.` ids. Library resources use `i.`',
      '(song), `l.` (album), `r.` (artist) and `p.` (playlist) and must be',
      'requested through the `/api/library/**` routes.',
    ].join('\n'),
  },
  servers: [{ url: '/api', description: 'This server' }],
  tags: [
    { name: 'Auth', description: 'Account sign-in and session management' },
    { name: 'Catalog', description: 'Public Apple Music catalog' },
    { name: 'Media', description: 'Audio files, cover art and playback manifests' },
    { name: 'Library', description: 'The signed-in account\'s library' },
    { name: 'Admin', description: 'Administration of tokens, sessions and logs' },
  ],
  components: {
    securitySchemes: {
      adminToken: { type: 'apiKey', in: 'header', name: 'x-am-admin-token' },
    },
    schemas: {
      Track: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          artistName: { type: 'string' },
          artistId: { type: 'string' },
          albumName: { type: 'string' },
          albumId: { type: 'string' },
          artworkUrl: { type: 'string', description: 'Resolved artwork URL (no template placeholders)' },
          durationMs: { type: 'integer' },
          genreNames: { type: 'array', items: { type: 'string' } },
          previewUrl: { type: 'string', description: '30 second AAC preview, no DRM' },
          previewHlsUrl: { type: 'string' },
          hasLyrics: { type: 'boolean' },
          hasTimeSyncedLyrics: { type: 'boolean' },
          trackNumber: { type: 'integer' },
          discNumber: { type: 'integer' },
          releaseDate: { type: 'string' },
          isExplicit: { type: 'boolean' },
          isAppleDigitalMaster: { type: 'boolean' },
        },
      },
      Album: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          artistName: { type: 'string' },
          artistId: { type: 'string' },
          artworkUrl: { type: 'string' },
          genreNames: { type: 'array', items: { type: 'string' } },
          trackCount: { type: 'integer' },
          releaseDate: { type: 'string' },
          recordLabel: { type: 'string' },
          copyright: { type: 'string' },
          editorialNotes: { type: 'string' },
        },
      },
      Artist: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          artworkUrl: { type: 'string' },
          genreNames: { type: 'array', items: { type: 'string' } },
          editorialNotes: { type: 'string' },
        },
      },
      Playlist: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          curatorName: { type: 'string' },
          description: { type: 'string' },
          artworkUrl: { type: 'string' },
        },
      },
      Session: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          storefront: { type: 'string' },
          accountName: { type: 'string' },
          isActive: { type: 'boolean' },
          createdAt: { type: 'integer' },
          updatedAt: { type: 'integer' },
        },
      },
      Error: {
        type: 'object',
        properties: { error: { type: 'string' } },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Auth'],
        summary: 'Service and token health',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/auth/instructions': {
      get: {
        tags: ['Auth'],
        summary: 'How to obtain the media-user-token',
        responses: { '200': { description: 'Step-by-step instructions' } },
      },
    },
    '/auth/developer-token': {
      get: {
        tags: ['Auth'],
        summary: 'The scraped Apple developer token',
        description: "Apple's public WebPlayKid JWT. Automatically refreshed by the server.",
        responses: { '200': { description: 'Developer token and expiry' } },
      },
    },
    '/auth/session': {
      get: {
        tags: ['Auth'],
        summary: 'Current account session',
        responses: {
          '200': {
            description: 'Session state',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    connected: { type: 'boolean' },
                    session: { $ref: '#/components/schemas/Session' },
                    sessions: { type: 'array', items: { $ref: '#/components/schemas/Session' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Sign in with an Apple Music user token',
        description:
          'Accepts either a raw token, a full cookie header, or a JSON body. The cookie form also picks up the optional `itua` value.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  mediaUserToken: { type: 'string' },
                  cookie: { type: 'string', description: 'Cookie header such as "media-user-token=…; itua=…"' },
                  itua: { type: 'string' },
                  storefront: { type: 'string' },
                  label: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Signed in' },
          '401': {
            description: 'Apple rejected the token',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
        },
      },
    },
    '/auth/switch': {
      post: {
        tags: ['Auth'],
        summary: 'Switch the active account',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
          },
        },
        responses: { '200': { description: 'Switched' } },
      },
    },
    '/auth/logout': {
      post: { tags: ['Auth'], summary: 'Disconnect the active account', responses: { '200': { description: 'Signed out' } } },
    },
    '/search': {
      get: {
        tags: ['Catalog'],
        summary: 'Search the catalog',
        parameters: [
          { name: 'term', in: 'query', required: true, schema: { type: 'string' } },
          {
            name: 'types',
            in: 'query',
            schema: { type: 'string', default: 'songs,albums,artists,playlists' },
          },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 24 } },
        ],
        responses: { '200': { description: 'Search results grouped by type' } },
      },
    },
    '/suggestions': {
      get: {
        tags: ['Catalog'],
        summary: 'Search suggestions',
        parameters: [{ name: 'term', in: 'query', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Suggested terms' } },
      },
    },
    '/songs/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'One song',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'The song',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Track' } } },
          },
        },
      },
    },
    '/albums/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'One album with its tracks',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Album plus tracks' } },
      },
    },
    '/albums/{id}/tracks': {
      get: {
        tags: ['Catalog'],
        summary: 'The tracks of an album',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } },
        ],
        responses: { '200': { description: 'Track list' } },
      },
    },
    '/artists/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'One artist with top songs and albums',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Artist detail' } },
      },
    },
    '/artists/{id}/albums': {
      get: {
        tags: ['Catalog'],
        summary: 'Albums by an artist',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Albums' } },
      },
    },
    '/artists/{id}/top-songs': {
      get: {
        tags: ['Catalog'],
        summary: 'Top songs of an artist',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Songs' } },
      },
    },
    '/playlists/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'One playlist with its tracks',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Playlist detail' } },
      },
    },
    '/playlists/{id}/tracks': {
      get: {
        tags: ['Catalog'],
        summary: 'The tracks of a playlist',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
        ],
        responses: { '200': { description: 'Track list' } },
      },
    },
    '/charts': {
      get: {
        tags: ['Catalog'],
        summary: 'Chart entries',
        parameters: [
          { name: 'types', in: 'query', schema: { type: 'string', default: 'songs' } },
          { name: 'genre', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Chart groups and their entries' } },
      },
    },
    '/genres': {
      get: { tags: ['Catalog'], summary: 'Music genres', responses: { '200': { description: 'Genres' } } },
    },
    '/songs/{id}/file': {
      get: {
        tags: ['Media'],
        summary: 'Download the audio file for a song',
        description:
          'Without `?full=1` this returns the 30 second AAC preview, which needs no account and carries no DRM. With `?full=1` the full-length track is resolved and returned as fragmented MP4, which requires a connected account.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'full', in: 'query', schema: { type: 'string', enum: ['0', '1'] } },
        ],
        responses: {
          '200': { description: 'audio/mp4', content: { 'audio/mp4': { schema: { type: 'string', format: 'binary' } } } },
          '401': { description: 'Full-length audio needs a connected account' },
        },
      },
    },
    '/songs/{id}/stream': {
      get: {
        tags: ['Media'],
        summary: 'Playback information for a song',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Master URL, chosen variant, key URI and segment count' } },
      },
    },
    '/songs/{id}/manifest.m3u8': {
      get: {
        tags: ['Media'],
        summary: 'HLS master manifest',
        description:
          'A master playlist pointing at this server\'s own media playlists. The FairPlay `skd://` key URI is passed through untouched so the browser\'s FairPlay CDM can run the licence exchange against Apple\'s key server.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'HLS master manifest', content: { 'application/vnd.apple.mpegurl': {} } },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/songs/{id}/renditions': {
      get: {
        tags: ['Media'],
        summary: 'The renditions of a track and how their key is delivered',
        description:
          'Apple offers every track in several flavours. They differ in the key format: `com.apple.streamingkeydelivery` (FairPlay, the `skd://` init data), `identity` (the key is fetched over HTTPS) or no key format at all (cbcs with the key inlined in the playlist). A player picks the flavour its key system understands.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Rendition list with key format, segment count, duration and media playlist URL',
          },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/songs/{id}/playback': {
      get: {
        tags: ['Media'],
        summary: 'The playback plan of a track',
        description:
          'Everything a client needs to play the full-length track: the variants Apple offers, the key formats each of them carries (FairPlay `com.apple.streamingkeydelivery`, PlayReady `com.microsoft.playready` and Widevine `urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed`), the CDM certificates and the endpoint that performs the licence exchange. The client picks the key system its browser implements and drives its own CDM — the server never decrypts anything.\n\n`initData` holds the init data of every key system, ready for `generateRequest`: the `skd://` blob for FairPlay, the PlayReady header and the Widevine PSSH (base64 encoded). The Widevine PSSH wraps the track\'s **real** key id — the one out of the `tenc` box of the init segment — because that is the key id the decoder asks the CDM for. `keyId` is that key id (base64) and also the `uri` the licence request has to identify the init blob with.\n\n`timestampOffset` is the shift that brings the media fragments back to the start of the track: Apple stamps them a few seconds ahead, so a `SourceBuffer` needs `timestampOffset` set to this value.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Variants with their bandwidth, codec and key formats, plus the init data, the key id, the timestamp offset and the certificate and licence URLs',
          },
          '401': { description: 'A connected account is required' },
          '502': { description: 'Apple did not return a play asset for this track' },
        },
      },
    },
    '/songs/{id}/certificate': {
      get: {
        tags: ['Media'],
        summary: 'The CDM certificate of a key system',
        description:
          'Apple\'s Widevine device certificate sits behind the account headers, so the browser cannot fetch it itself — the server proxies it. The FairPlay certificate bundle is public and is proxied as well, so the browser never talks to another origin.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'keySystem',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['com.apple.fps', 'com.widevine.alpha', 'com.microsoft.playready'],
            },
          },
        ],
        responses: {
          '200': { description: 'The certificate', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/songs/{id}/media.m3u8': {
      get: {
        tags: ['Media'],
        summary: 'The media playlist of one variant',
        description:
          'Apple\'s media playlist, rewritten so that the initialisation segment and every media segment are served by this server. The `#EXT-X-KEY` lines are passed through verbatim — they carry the FairPlay init data, the PlayReady header and the Widevine PSSH, and the browser\'s CDM needs them exactly as Apple wrote them.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'variant', in: 'query', schema: { type: 'integer', default: 0 } },
        ],
        responses: {
          '200': { description: 'HLS media playlist', content: { 'application/vnd.apple.mpegurl': {} } },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/songs/{id}/segment.mp4': {
      get: {
        tags: ['Media'],
        summary: 'One byte range of a variant',
        description: 'Serves the exact byte range the media playlist describes.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'variant', in: 'query', schema: { type: 'integer', default: 0 } },
          { name: 'offset', in: 'query', required: true, schema: { type: 'integer' } },
          { name: 'length', in: 'query', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': { description: 'audio/mp4', content: { 'audio/mp4': { schema: { type: 'string', format: 'binary' } } } },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/songs/{id}/license': {
      post: {
        tags: ['Media'],
        summary: 'The licence exchange (FairPlay, Widevine or PlayReady)',
        description:
          'The browser\'s own CDM produces the challenge; Apple only releases the key when the request carries the developer token *and* the account\'s media user token. Both live on the server, so the exchange happens here and only the resulting licence travels back to the browser. No DRM is circumvented — the browser\'s own CDM decrypts the media.\n\nThe `uri` that identifies the init blob is not documented and Apple\'s own player spells it differently depending on the path it took. The client may send the candidates it knows in `uris`; the server adds the ones it derives from the playlist and tries them one after another until Apple hands out a licence.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['challenge'],
                properties: {
                  challenge: { type: 'string', description: 'Base64 encoded CDM challenge' },
                  uri: { type: 'string', description: 'The init blob URI, for instance the `skd://` key URI' },
                  uris: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Several spellings of the init blob; the server tries them in order',
                  },
                  keySystem: {
                    type: 'string',
                    enum: ['com.apple.fps', 'com.widevine.alpha', 'com.microsoft.playready'],
                    description: 'The key system the browser\'s CDM implements',
                  },
                  isLibrary: { type: 'boolean' },
                  userInitiated: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'The licence, base64 encoded' },
          '401': { description: 'A connected account is required' },
          '502': { description: 'Apple refused the licence request' },
        },
      },
    },
    '/songs/{id}/media.mp4': {
      get: {
        tags: ['Media'],
        summary: 'The fragmented MP4 behind a rendition',
        description:
          'The FairPlay-encrypted fragmented MP4 that the media playlist addresses with byte ranges. Supports `Range` requests.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'audio/mp4', content: { 'audio/mp4': { schema: { type: 'string', format: 'binary' } } } },
          '206': { description: 'Partial content' },
          '401': { description: 'A connected account is required' },
        },
      },
    },
    '/artwork': {
      get: {
        tags: ['Media'],
        summary: 'Proxy cover art',
        parameters: [
          { name: 'url', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'size', in: 'query', schema: { type: 'integer', default: 300 } },
        ],
        responses: { '200': { description: 'Image bytes' } },
      },
    },
    '/cover/{kind}/{id}': {
      get: {
        tags: ['Media'],
        summary: 'Cover art for a catalog resource',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['song', 'album', 'artist', 'playlist'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'size', in: 'query', schema: { type: 'integer', default: 300 } },
        ],
        responses: { '200': { description: 'Image bytes' } },
      },
    },
    '/lyrics/{songId}': {
      get: {
        tags: ['Media'],
        summary: 'Synced lyrics, word-timed where possible',
        description:
          'Three sources are tried in order: the AMLL community word-timed TTML database (real per-character timing), Apple\'s own catalogue lyrics (line timed; the word timeline is synthesised), and lrclib.net as a public fallback.\n\n' +
          '`lines[]` uses AMLL\'s `LyricLine[]` shape verbatim (`words[]`, `translatedLyric`, `romanLyric`, `isBG`, `isDuet`, `startTime`, `endTime`), so a client can hand it straight to `@applemusic-like-lyrics/react`\'s `LyricPlayer`. The extra `t` and `text` fields are convenience aliases.',
        parameters: [
          { name: 'songId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'title', in: 'query', schema: { type: 'string' } },
          { name: 'artist', in: 'query', schema: { type: 'string' } },
          { name: 'duration', in: 'query', schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description: 'Lyric lines with timestamps',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    source: { type: 'string', enum: ['amll-db', 'apple', 'lrclib', 'none'] },
                    synced: { type: 'boolean' },
                    timing: { type: 'string', enum: ['word', 'line'] },
                    exact: { type: 'boolean', description: 'true when the word timing is real rather than synthesised' },
                    ttml: { type: 'string', description: 'The raw TTML, when available' },
                    lines: { type: 'array', items: { type: 'object' } },
                    plainText: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/lyrics/{songId}/ttml': {
      get: {
        tags: ['Media'],
        summary: 'The raw TTML behind a track',
        description: 'Useful for clients that want to parse the lyrics themselves.',
        parameters: [{ name: 'songId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'TTML document', content: { 'application/xml': { schema: { type: 'string' } } } },
          '404': { description: 'No TTML is available for this track' },
        },
      },
    },
    '/library/songs': { get: { tags: ['Library'], summary: 'Saved songs', responses: { '200': { description: 'Tracks' } } } },
    '/library/albums': { get: { tags: ['Library'], summary: 'Saved albums', responses: { '200': { description: 'Albums' } } } },
    '/library/artists': { get: { tags: ['Library'], summary: 'Saved artists', responses: { '200': { description: 'Artists' } } } },
    '/library/playlists': { get: { tags: ['Library'], summary: 'Library playlists', responses: { '200': { description: 'Playlists' } } } },
    '/library/playlists/{id}/tracks': {
      get: {
        tags: ['Library'],
        summary: 'Tracks of a library playlist',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracks' } },
      },
    },
    '/library/recently-added': { get: { tags: ['Library'], summary: 'Recently added', responses: { '200': { description: 'Tracks' } } } },
    '/library/search': {
      get: {
        tags: ['Library'],
        summary: 'Search the account library',
        parameters: [{ name: 'term', in: 'query', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Results' } },
      },
    },
    '/account': { get: { tags: ['Library'], summary: 'Account information', responses: { '200': { description: 'Account' } } } },
    '/stream/{songId}': {
      get: {
        tags: ['Media'],
        summary: 'Playback information for a song (alias of /songs/{id}/stream)',
        parameters: [{ name: 'songId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Renditions, manifest URL and key server' } },
      },
    },
    '/stations': {
      get: {
        tags: ['Catalog'],
        summary: 'Apple Music stations',
        description: 'Station ids are required — Apple answers 400 without `ids`.',
        parameters: [{ name: 'ids', in: 'query', schema: { type: 'string' } }],
        responses: { '200': { description: 'Stations' } },
      },
    },
    '/recommendations': { get: { tags: ['Library'], summary: 'Personalised recommendations', responses: { '200': { description: 'Playlists' } } } },
    '/favorites': { get: { tags: ['Library'], summary: 'Favourites', responses: { '200': { description: 'Playlists' } } } },
    '/admin/login': {
      post: {
        tags: ['Admin'],
        summary: 'Admin console sign-in',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { password: { type: 'string' } } } } },
        },
        responses: { '200': { description: 'Admin token' }, '401': { description: 'Wrong password' } },
      },
    },
    '/admin/overview': {
      get: {
        tags: ['Admin'],
        summary: 'Dashboard statistics',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Token status, session counts and request statistics' } },
      },
    },
    '/admin/sessions': {
      get: {
        tags: ['Admin'],
        summary: 'List account sessions',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Sessions' } },
      },
      post: {
        tags: ['Admin'],
        summary: 'Add an account session',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Created' } },
      },
    },
    '/admin/sessions/{id}': {
      patch: {
        tags: ['Admin'],
        summary: 'Update a session',
        security: [{ adminToken: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Updated' } },
      },
      delete: {
        tags: ['Admin'],
        summary: 'Remove a session',
        security: [{ adminToken: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Removed' } },
      },
    },
    '/admin/token/refresh': {
      post: {
        tags: ['Admin'],
        summary: 'Force a developer token re-scrape',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'New token' } },
      },
    },
    '/admin/logs': {
      get: {
        tags: ['Admin'],
        summary: 'Request log',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Log entries' } },
      },
      delete: {
        tags: ['Admin'],
        summary: 'Clear the request log',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Cleared' } },
      },
    },
    '/admin/settings': {
      get: {
        tags: ['Admin'],
        summary: 'Read settings',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Settings' } },
      },
      put: {
        tags: ['Admin'],
        summary: 'Write settings',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Saved' } },
      },
    },
    '/admin/session': {
      get: {
        tags: ['Admin'],
        summary: 'Current admin session',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Admin session' } },
      },
    },
    '/admin/logs/prune': {
      post: {
        tags: ['Admin'],
        summary: 'Drop log entries older than a given age',
        security: [{ adminToken: [] }],
        responses: { '200': { description: 'Number of removed entries' } },
      },
    },
  },
} as const;

export const openApiPath = '/api/openapi.json';

export function openApiHtml(): string {
  const specUrl = `${config.webOrigin.replace(/^https?:\/\//, '')}${openApiPath}`;
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Apple Music Web API — 文档</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
    <style>body { margin: 0; background: #0b0b0d; } .topbar { display: none; }</style>
  </head>
  <body>
    <div id="swagger"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      window.onload = () => {
        window.ui = SwaggerUIBundle({
          url: '${specUrl}',
          dom_id: '#swagger',
          deepLinking: true,
          docExpansion: 'list',
          defaultModelsExpandDepth: 1,
          presets: [SwaggerUIBundle.presets.apis],
        });
      };
    </script>
  </body>
</html>`;
}
