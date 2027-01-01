/**
 * Apple's catalog API speaks JSON:API: every resource carries its data in a
 * `relationships` graph that the client is expected to walk. These helpers
 * flatten that graph into plain objects so the web client never has to.
 */

export interface Artwork {
  url: string;
  width: number;
  height: number;
  bgColor?: string;
  textColor1?: string;
  textColor2?: string;
  textColor3?: string;
  textColor4?: string;
}

/**
 * The colour set Apple ships with every artwork.
 *
 * `bg` is the dominant background colour of the cover and the four text
 * colours are the legible foreground colours for it, which is exactly what
 * the Apple Music apps use to tint their chrome.
 */
export interface Palette {
  bg: string;
  text1: string;
  text2: string;
  text3: string;
  text4: string;
}

export interface Track {
  id: string;
  /** The canonical catalog id, when this track came from a library resource. */
  catalogId?: string;
  type: string;
  name: string;
  artistName: string;
  artistId?: string;
  albumName: string;
  albumId?: string;
  artworkUrl: string;
  /** Apple's artwork colour set, used to tint the UI. */
  palette?: Palette;
  durationMs: number;
  genreNames: string[];
  previewUrl?: string;
  previewHlsUrl?: string;
  hasLyrics: boolean;
  hasTimeSyncedLyrics: boolean;
  trackNumber: number;
  discNumber: number;
  releaseDate?: string;
  isExplicit: boolean;
  isAppleDigitalMaster: boolean;
  url?: string;
}

export interface Album {
  id: string;
  catalogId?: string;
  name: string;
  artistName: string;
  artistId?: string;
  artworkUrl: string;
  palette?: Palette;
  genreNames: string[];
  trackCount: number;
  releaseDate?: string;
  recordLabel?: string;
  copyright?: string;
  editorialNotes?: string;
  isMasteredForItunes: boolean;
}

export interface Artist {
  id: string;
  catalogId?: string;
  name: string;
  artworkUrl: string;
  genreNames: string[];
  editorialNotes?: string;
}

export interface Playlist {
  id: string;
  catalogId?: string;
  name: string;
  curatorName?: string;
  description?: string;
  artworkUrl: string;
  trackCount?: number;
}

export interface Genre {
  id: string;
  name: string;
}

type Any = Record<string, any>;

export function artworkUrl(raw: string | undefined, size = 300): string {
  if (!raw) return '';
  return raw.replace('{w}', String(size)).replace('{h}', String(size));
}

/** Extracts Apple's artwork palette, when the resource carries one. */
export function extractPalette(artwork: Artwork | undefined): Palette | undefined {
  if (!artwork?.bgColor) return undefined;
  return {
    bg: artwork.bgColor,
    text1: artwork.textColor1 ?? '#ffffff',
    text2: artwork.textColor2 ?? '#ffffff',
    text3: artwork.textColor3 ?? '#ffffff',
    text4: artwork.textColor4 ?? '#ffffff',
  };
}

function attrs(resource: Any): Any {
  return (resource?.attributes ?? {}) as Any;
}

function relData(resource: Any, name: string): Any[] {
  const rel = resource?.relationships?.[name];
  if (!rel) return [];
  const data = rel?.data;
  return Array.isArray(data) ? data : data ? [data] : [];
}

/** Unwraps the `include=catalog` embedding used by library responses. */
function unwrapLibrary(resource: Any): Any {
  const catalog = relData(resource, 'catalog')[0];
  if (catalog && catalog.attributes) {
    return { ...catalog, ...attrs(resource), __libraryId: resource.id, __libraryType: resource.type };
  }
  return resource;
}

export function normalizeTrack(raw: Any): Track {
  const r = unwrapLibrary(raw);
  const a = attrs(r);
  const artist = relData(r, 'artists')[0];
  const album = relData(r, 'albums')[0];
  const artwork: Artwork | undefined = a.artwork;
  const previews: Any[] = Array.isArray(a.previews) ? a.previews : [];

  return {
    id: String(r.id ?? a.playParams?.id ?? ''),
    catalogId: r.__libraryType === 'songs' ? undefined : String(r.id),
    type: r.__libraryType ?? r.type ?? 'songs',
    name: a.name ?? '',
    artistName: a.artistName ?? a.albumArtistName ?? '',
    artistId: artist?.id ? String(artist.id) : undefined,
    albumName: a.albumName ?? '',
    albumId: album?.id ? String(album.id) : undefined,
    artworkUrl: artworkUrl(artwork?.url, 300),
    palette: extractPalette(artwork),
    durationMs: Number(a.durationInMillis ?? 0),
    genreNames: Array.isArray(a.genreNames) ? a.genreNames : [],
    previewUrl: previews[0]?.url,
    previewHlsUrl: previews[0]?.hlsUrl,
    hasLyrics: Boolean(a.hasLyrics),
    hasTimeSyncedLyrics: Boolean(a.hasTimeSyncedLyrics),
    trackNumber: Number(a.trackNumber ?? 0),
    discNumber: Number(a.discNumber ?? 1),
    releaseDate: a.releaseDate,
    isExplicit: Boolean(a.isExplicit ?? a.hasCleanLyrics === false),
    isAppleDigitalMaster: Boolean(a.isAppleDigitalMaster),
    url: a.url,
  };
}

export function normalizeAlbum(raw: Any): Album {
  const r = unwrapLibrary(raw);
  const a = attrs(r);
  const artist = relData(r, 'artists')[0];
  const artwork: Artwork | undefined = a.artwork;

  return {
    id: String(r.id ?? ''),
    catalogId: r.__libraryType ? undefined : String(r.id),
    name: a.name ?? '',
    artistName: a.artistName ?? '',
    artistId: artist?.id ? String(artist.id) : undefined,
    artworkUrl: artworkUrl(artwork?.url, 300),
    palette: extractPalette(artwork),
    genreNames: Array.isArray(a.genreNames) ? a.genreNames : [],
    trackCount: Number(a.trackCount ?? 0),
    releaseDate: a.releaseDate,
    recordLabel: a.recordLabel,
    copyright: a.copyright,
    editorialNotes: a.editorialNotes?.standard ?? a.editorialNotes?.short,
    isMasteredForItunes: Boolean(a.isMasteredForItunes),
  };
}

export function normalizeArtist(raw: Any): Artist {
  const r = unwrapLibrary(raw);
  const a = attrs(r);
  const artwork: Artwork | undefined = a.artwork;

  return {
    id: String(r.id ?? ''),
    catalogId: r.__libraryType ? undefined : String(r.id),
    name: a.name ?? '',
    artworkUrl: artworkUrl(artwork?.url, 300),
    genreNames: Array.isArray(a.genreNames) ? a.genreNames : [],
    editorialNotes: a.editorialNotes?.standard ?? a.editorialNotes?.short,
  };
}

export function normalizePlaylist(raw: Any): Playlist {
  const r = unwrapLibrary(raw);
  const a = attrs(r);
  const artwork: Artwork | undefined = a.artwork;
  const catalog = relData(r, 'catalog')[0];
  const catalogArtwork: Artwork | undefined = catalog?.attributes?.artwork;

  return {
    id: String(r.id ?? ''),
    catalogId: r.__libraryType ? undefined : String(r.id),
    name: a.name ?? catalog?.attributes?.name ?? '',
    curatorName: a.curatorName ?? a.editorialNotes?.short,
    description: a.description?.short ?? a.description?.standard ?? a.editorialNotes?.standard,
    artworkUrl: artworkUrl(artwork?.url ?? catalogArtwork?.url, 300),
    trackCount: Number(a.trackCount ?? 0) || undefined,
  };
}

export function normalizeGenre(raw: Any): Genre {
  const a = attrs(raw);
  return { id: String(raw.id ?? ''), name: a.name ?? '' };
}

export interface NormalizedChart {
  id: string;
  name: string;
  genreNames: string[];
  artworkUrl: string;
  url?: string;
}

export function normalizeChart(raw: Any): NormalizedChart {
  const a = attrs(raw);
  const artwork: Artwork | undefined = a.artwork;
  return {
    id: String(raw.id ?? ''),
    name: a.name ?? '',
    genreNames: Array.isArray(a.genreNames) ? a.genreNames : [],
    artworkUrl: artworkUrl(artwork?.url, 300),
    url: a.url,
  };
}

/** Pulls a flat list out of a JSON:API `data` array. */
export function dataArray<T = Any>(payload: Any): T[] {
  return Array.isArray(payload?.data) ? (payload.data as T[]) : [];
}

/**
 * Reads a JSON:API `results` map such as `{ songs: { data: [...] } }`.
 *
 * Charts use a nested variant where `results.songs` is an array of chart
 * groups, each with its own `data` list, so both shapes are flattened here.
 */
export function resultsArray(payload: Any, key: string): Any[] {
  const bucket = payload?.results?.[key];
  if (!bucket) return [];
  if (Array.isArray(bucket)) {
    return bucket.flatMap((group: Any) => (Array.isArray(group?.data) ? group.data : []));
  }
  return Array.isArray(bucket.data) ? bucket.data : [];
}

/** Reads the chart group descriptors that sit alongside the chart entries. */
export function resultGroups(payload: Any, key: string): Array<{ chart: string; data: Any[] }> {
  const bucket = payload?.results?.[key];
  if (!Array.isArray(bucket)) return [];
  return bucket.map((group: Any) => ({
    chart: String(group?.chart ?? group?.name ?? ''),
    data: Array.isArray(group?.data) ? group.data : [],
  }));
}
