/** Shared types mirroring the normalised shapes the server returns. */

/** Apple's artwork colour set — the cover's background plus four text colours. */
export interface Palette {
  bg: string;
  text1: string;
  text2: string;
  text3: string;
  text4: string;
}

export interface Track {
  id: string;
  catalogId?: string;
  type: string;
  name: string;
  artistName: string;
  artistId?: string;
  albumName: string;
  albumId?: string;
  artworkUrl: string;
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
  palette?: Palette;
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
  palette?: Palette;
  trackCount?: number;
}

export interface Genre {
  id: string;
  name: string;
}

export interface AccountSession {
  id: string;
  label: string;
  storefront: string;
  accountName?: string;
  accountId?: string;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

export interface SessionState {
  connected: boolean;
  session: AccountSession | null;
  sessions: AccountSession[];
}

/* -------------------------------------------------------------------------- */
/* Lyrics                                                                      */
/* -------------------------------------------------------------------------- */

/** One timed word. Mirrors AMLL's `LyricWord`. */
export interface LyricWord {
  startTime: number;
  endTime: number;
  word: string;
}

/**
 * One lyric line. Mirrors AMLL's `LyricLine`, so the payload can be handed
 * straight to `<LyricPlayer lyricLines={…} />`.
 */
export interface LyricLine {
  words: LyricWord[];
  translatedLyric: string;
  romanLyric: string;
  isBG: boolean;
  isDuet: boolean;
  startTime: number;
  endTime: number;
  /** Convenience alias for `startTime`. */
  t: number;
  /** Convenience alias for the joined `words`. */
  text: string;
}

export interface LyricsPayload {
  source: 'amll-db' | 'apple' | 'lrclib' | 'none';
  synced: boolean;
  /** `word` = several timed words per line, `line` = one word per line. */
  timing: 'word' | 'line';
  /** `true` when the word timing is real rather than synthesised. */
  exact: boolean;
  ttml?: string;
  lines: LyricLine[];
  plainText?: string;
}

export interface SearchResults {
  songs: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

export interface ChartGroup {
  chart: string;
  count: number;
}
