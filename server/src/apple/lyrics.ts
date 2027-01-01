import { config } from '../config.js';
import { AmpClient } from './amp-client.js';
import { TTMLParser, toAmllLyrics } from '@applemusic-like-lyrics/ttml';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';

/**
 * Lyrics pipeline.
 *
 * There are three sources, tried in this order:
 *
 *  1. **AMLL's community TTML database** — `amll-ttml-db` ships
 *     `am-lyrics/{appleCatalogId}.ttml` files that are keyed by the Apple Music
 *     catalog id and carry real per-character `<span begin=…>` timing
 *     (`itunes:timing="Word"`). Public domain (CC0-1.0).
 *
 *  2. **Apple's own catalogue lyrics** —
 *     `GET /v1/catalog/{sf}/songs/{id}/lyrics` answers with the raw TTML in
 *     `data[0].attributes.ttml`. It is line-timed (`itunes:timing="Line"`), so
 *     the word timeline has to be synthesised.
 *
 *     Note: Apple's *other* lyrics route (`/v1/lyrics/{sf}/snippet/songs/{id}`)
 *     would give syllable timing, but it needs a server-signed `tk` token that
 *     cannot be derived — every candidate answers `Token mismatch`.
 *
 *  3. **lrclib.net** — line-synced LRC, no account required.
 *
 * The payload we return uses AMLL's `LyricLine[]` shape verbatim, so the web
 * player can hand it straight to `<LyricPlayer lyricLines={…} />`.
 */

export interface LyricWord {
  startTime: number;
  endTime: number;
  word: string;
}

export interface LyricLine {
  words: LyricWord[];
  translatedLyric: string;
  romanLyric: string;
  isBG: boolean;
  isDuet: boolean;
  startTime: number;
  endTime: number;
  /** Convenience alias for `startTime`, kept for older clients. */
  t: number;
  /** Convenience alias for the joined `words`, kept for older clients. */
  text: string;
}

export interface LyricsPayload {
  source: 'amll-db' | 'apple' | 'lrclib' | 'none';
  synced: boolean;
  /**
   * The granularity of `lines[].words[]`: `word` means every line carries
   * several timed words (a per-character sweep), `line` means one word per
   * line (whole-line highlight).
   */
  timing: 'word' | 'line';
  /**
   * `true` when the word timing comes from a real word-timed source (the AMLL
   * community database), `false` when it was synthesised from line timing.
   */
  exact: boolean;
  /** The raw TTML, when we have it. */
  ttml?: string;
  lines: LyricLine[];
  plainText?: string;
}

/**
 * The community word-timed TTML database.
 *
 * `raw.githubusercontent.com` is the primary mirror; jsDelivr is kept as a
 * fallback because it is blocked by some networks (it answers with
 * `ECONNRESET` from Node in those environments).
 */
const AMLL_DB_MIRRORS = [
  'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/am-lyrics',
  'https://cdn.jsdelivr.net/gh/amll-dev/amll-ttml-db@main/am-lyrics',
];

/* -------------------------------------------------------------------------- */
/* TTML                                                                        */
/* -------------------------------------------------------------------------- */

const domParser = new XmlDomParser();

/**
 * Parses TTML into AMLL's lyric model.
 *
 * AMLL's parser already understands Apple's conventions: `<div
 * itunes:songPart>`, `<p ttm:agent>` for duet parts, `role="x-bg"` for
 * background vocals, `xml:lang` sidecar translations and ruby annotations.
 */
export function parseTtml(
  ttml: string,
): { lines: LyricLine[]; timing: 'word' | 'line'; exact: boolean } | null {
  try {
    const result = TTMLParser.parse(ttml, { domParser });
    const amll = toAmllLyrics(result);
    const lines = amll.lines
      .map((line) => normalizeAmllLine(line))
      .filter((line) => line.words.length > 0);
    if (!lines.length) return null;

    // A source is "exact" when it already carries per-character timing.
    const exact = lines.some((l) => l.words.length > 1);
    const finalLines = exact ? lines : lines.map((line) => synthesizeWordTiming(line));
    // The granularity the client should render with.
    const timing: 'word' | 'line' = finalLines.some((l) => l.words.length > 1) ? 'word' : 'line';
    return { lines: finalLines, timing, exact };
  } catch {
    return null;
  }
}

function normalizeAmllLine(line: any): LyricLine {
  const words: LyricWord[] = (line.words ?? [])
    .map((w: any): LyricWord => ({
      startTime: Math.round(Number(w.startTime ?? 0)),
      endTime: Math.round(Number(w.endTime ?? 0)),
      word: String(w.word ?? ''),
    }))
    .filter((w: LyricWord) => w.word.length > 0);

  const startTime = words.length ? words[0]!.startTime : Math.round(Number(line.startTime ?? 0));
  const endTime = words.length
    ? words[words.length - 1]!.endTime
    : Math.round(Number(line.endTime ?? 0));

  return {
    words,
    translatedLyric: String(line.translatedLyric ?? ''),
    romanLyric: String(line.romanLyric ?? ''),
    isBG: Boolean(line.isBG),
    isDuet: Boolean(line.isDuet),
    startTime,
    endTime,
    t: startTime,
    text: words.map((w) => w.word).join(''),
  };
}

/**
 * Turns a line-timed line into a word-timed one.
 *
 * Apple only gives us the line window, so the characters are distributed over
 * it. Punctuation breaks the line into blocks; a block's share of the time is
 * proportional to its character count, and 15% of every block is reserved as a
 * pause after the block's last character.
 */
export function synthesizeWordTiming(line: LyricLine): LyricLine {
  if (line.words.length > 1) return line;

  const text = line.text;
  const duration = Math.max(line.endTime - line.startTime, 0);
  if (!text || duration <= 0) return line;

  const blocks = splitIntoBlocks(text);
  if (!blocks.length) return line;

  const totalChars = blocks.reduce((sum, b) => sum + b.length, 0) || 1;
  const PAUSE_RATIO = 0.15;

  const words: LyricWord[] = [];
  let cursor = line.startTime;
  let consumed = 0;

  for (const block of blocks) {
    const remaining = totalChars - consumed;
    const share = duration * (block.length / totalChars);
    const usable = share * (1 - PAUSE_RATIO);
    const step = usable / block.length;
    for (const ch of block) {
      words.push({ startTime: Math.round(cursor), endTime: Math.round(cursor + step), word: ch });
      cursor += step;
    }
    // The reserved pause is consumed after the block so the next block starts late.
    cursor += share * PAUSE_RATIO;
    consumed += block.length;
    if (remaining <= 0) break;
  }

  // Stretch the last word to the real line end so the sweep lands exactly.
  if (words.length) {
    words[words.length - 1]!.endTime = line.endTime;
  }

  return { ...line, words, t: line.startTime };
}

/** Splits a line into blocks that end at punctuation. */
function splitIntoBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current = '';
  for (const ch of text) {
    current += ch;
    if (/[，。！？、；：,.!?;:\s]/.test(ch)) {
      blocks.push(current);
      current = '';
    }
  }
  if (current) blocks.push(current);
  return blocks.filter(Boolean);
}

/* -------------------------------------------------------------------------- */
/* Sources                                                                     */
/* -------------------------------------------------------------------------- */

/** Fetches the community word-timed TTML for a catalogue id. */
export async function fetchAmllDbTtml(catalogId: string): Promise<string | null> {
  const id = String(catalogId).replace(/^i\./, '');
  if (!/^\d+$/.test(id)) return null;
  for (const base of AMLL_DB_MIRRORS) {
    const body = await fetchText(`${base}/${id}.ttml`);
    if (body && body.includes('<tt')) return body;
  }
  return null;
}

/**
 * Fetches Apple's own lyrics for a catalogue id.
 *
 * The route is the `lyrics` relationship of the song resource; it needs an
 * account token (it answers 404 without one).
 */
export async function fetchAppleLyricsTtml(
  client: AmpClient,
  storefront: string,
  songId: string,
): Promise<string | null> {
  try {
    const res = await client.get<any>(
      `/v1/catalog/${storefront}/songs/${String(songId).replace(/^i\./, '')}/lyrics`,
    );
    const ttml = res.data?.data?.[0]?.attributes?.ttml;
    return typeof ttml === 'string' && ttml.includes('<tt') ? ttml : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the lyrics for a track, trying every source in order.
 *
 * `title`, `artist` and `duration` are only needed for the lrclib fallback.
 */
export async function resolveLyrics(
  client: AmpClient,
  storefront: string,
  songId: string,
  hint: { title?: string; artist?: string; durationMs?: number } = {},
): Promise<LyricsPayload> {
  const catalogId = String(songId).replace(/^i\./, '');

  // ① Community database — real per-character timing.
  const dbTtml = await fetchAmllDbTtml(catalogId);
  if (dbTtml) {
    const parsed = parseTtml(dbTtml);
    if (parsed?.lines.length) {
      return {
        source: 'amll-db',
        synced: true,
        timing: parsed.timing,
        exact: parsed.exact,
        ttml: dbTtml,
        lines: parsed.lines,
      };
    }
  }

  // ② Apple — line timing, synthesised into word timing.
  const appleTtml = await fetchAppleLyricsTtml(client, storefront, catalogId);
  if (appleTtml) {
    const parsed = parseTtml(appleTtml);
    if (parsed?.lines.length) {
      return {
        source: 'apple',
        synced: true,
        timing: parsed.timing,
        exact: parsed.exact,
        ttml: appleTtml,
        lines: parsed.lines,
      };
    }
  }

  // ③ lrclib — line timing only.
  if (hint.title && hint.artist && hint.durationMs) {
    const fallback = await fetchLrclibLyrics(hint.title, hint.artist, hint.durationMs);
    if (fallback) {
      return {
        source: 'lrclib',
        synced: fallback.synced,
        timing: fallback.synced ? 'word' : 'line',
        exact: false,
        lines: fallback.synced ? fallback.lines.map(synthesizeWordTiming) : fallback.lines,
        ...(fallback.plainText ? { plainText: fallback.plainText } : {}),
      };
    }
  }

  return { source: 'none', synced: false, timing: 'line', exact: false, lines: [] };
}

/* -------------------------------------------------------------------------- */
/* lrclib                                                                      */
/* -------------------------------------------------------------------------- */

export interface LrclibResult {
  synced: boolean;
  lines: LyricLine[];
  plainText?: string;
}

/**
 * Public fallback: lrclib.net serves line-synced lyrics without any
 * authentication, so the lyric panel still works when Apple refuses.
 */
export async function fetchLrclibLyrics(
  title: string,
  artist: string,
  durationMs: number,
): Promise<LrclibResult | null> {
  const duration = Math.round(durationMs / 1000);
  if (!duration) return null;
  const url = new URL('https://lrclib.net/api/get');
  url.searchParams.set('track_name', title);
  url.searchParams.set('artist_name', artist);
  url.searchParams.set('duration', String(duration));

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    const json = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };

    if (json.syncedLyrics) {
      const rawLines = json.syncedLyrics.split('\n');
      const lines: LyricLine[] = [];
      for (let i = 0; i < rawLines.length; i += 1) {
        const raw = rawLines[i] ?? '';
        const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/.exec(raw);
        if (!m) continue;
        const startTime = Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000);
        const text = (m[3] ?? '').trim();
        if (!text) continue;

        // The next timestamped line is this line's end.
        let endTime = startTime + 4000;
        for (let j = i + 1; j < rawLines.length; j += 1) {
          const next = /^\[(\d+):(\d+(?:\.\d+)?)\]/.exec(rawLines[j] ?? '');
          if (next) {
            endTime = Math.round((Number(next[1]) * 60 + Number(next[2])) * 1000);
            break;
          }
        }

        const line: LyricLine = {
          words: [{ startTime, endTime, word: text }],
          translatedLyric: '',
          romanLyric: '',
          isBG: false,
          isDuet: false,
          startTime,
          endTime,
          t: startTime,
          text,
        };
        lines.push(line);
      }
      if (lines.length) return { synced: true, lines };
    }

    if (json.plainLyrics) {
      return { synced: false, lines: [], plainText: json.plainLyrics };
    }
  } catch {
    // ignore
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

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
