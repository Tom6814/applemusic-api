import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import {
  AlbumCard,
  ArtistCard,
  Empty,
  ErrorAlert,
  PlaylistCard,
  Section,
  Spinner,
  TrackList,
} from '../components/ui';
import { IconSearch } from '../components/Icons';
import { useStore } from '../lib/store';

type Type = 'all' | 'songs' | 'albums' | 'artists' | 'playlists';

const TYPES: Array<{ key: Type; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'songs', label: '歌曲' },
  { key: 'albums', label: '专辑' },
  { key: 'artists', label: '艺人' },
  { key: 'playlists', label: '歌单' },
];

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const term = params.get('q') ?? '';
  const [draft, setDraft] = useState(term);
  const [type, setType] = useState<Type>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.search>>['results'] | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const { current, setQueue } = useStore();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDraft(term), [term]);

  useEffect(() => {
    if (!term) {
      setResults(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await api.search(term);
        if (!cancelled) {
          setResults(res.results);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [term]);

  // Live suggestions, debounced.
  useEffect(() => {
    const q = draft.trim();
    if (!q || q === term) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .suggestions(q)
        .then((res) => setSuggestions(res.suggestions.slice(0, 8)))
        .catch(() => setSuggestions([]));
    }, 220);
    return () => clearTimeout(timer);
  }, [draft, term]);

  // Close the suggestion list when clicking away.
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!boxRef.current?.contains(e.target as Node)) setSuggestOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const submit = (q: string): void => {
    const value = q.trim();
    if (!value) return;
    setSuggestOpen(false);
    setParams({ q: value });
  };

  const show = (key: Type): boolean => type === 'all' || type === key;
  const empty =
    results &&
    !results.songs.length &&
    !results.albums.length &&
    !results.artists.length &&
    !results.playlists.length;

  return (
    <div className="page">
      <div ref={boxRef} style={{ position: 'relative', maxWidth: 560, marginBottom: 20 }}>
        <form
          className="search-box"
          style={{ width: '100%', height: 40 }}
          onSubmit={(e) => {
            e.preventDefault();
            submit(draft);
          }}
        >
          <IconSearch width={17} height={17} />
          <input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSuggestOpen(true);
            }}
            onFocus={() => setSuggestOpen(true)}
            placeholder="搜索歌曲、专辑、艺人或歌单"
            aria-label="搜索"
          />
        </form>
        {suggestOpen && suggestions.length > 0 ? (
          <div className="panel" style={{ position: 'absolute', top: 46, left: 0, right: 0, zIndex: 30, padding: 8 }}>
            {suggestions.map((s) => (
              <button
                key={s}
                className="nav-item"
                style={{ width: '100%' }}
                onClick={() => submit(s)}
              >
                <IconSearch width={14} height={14} />
                <span>{s}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="search-types">
        {TYPES.map((t) => (
          <button
            key={t.key}
            className={type === t.key ? 'chip accent' : 'chip'}
            onClick={() => setType(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <ErrorAlert error={error} />
      {loading ? <Spinner label="搜索中…" /> : null}

      {!loading && term && results ? (
        <>
          {show('songs') && results.songs.length > 0 ? (
            <Section title={`歌曲 · ${results.songs.length}`}>
              <TrackList
                tracks={results.songs}
                currentId={current?.id}
                onPlay={(_track, index) => setQueue(results.songs, index)}
              />
            </Section>
          ) : null}

          {show('albums') && results.albums.length > 0 ? (
            <Section title={`专辑 · ${results.albums.length}`}>
              <div className="grid">
                {results.albums.map((album) => (
                  <AlbumCard key={album.id} album={album} />
                ))}
              </div>
            </Section>
          ) : null}

          {show('artists') && results.artists.length > 0 ? (
            <Section title={`艺人 · ${results.artists.length}`}>
              <div className="grid">
                {results.artists.map((artist) => (
                  <ArtistCard key={artist.id} artist={artist} />
                ))}
              </div>
            </Section>
          ) : null}

          {show('playlists') && results.playlists.length > 0 ? (
            <Section title={`歌单 · ${results.playlists.length}`}>
              <div className="grid wide">
                {results.playlists.map((playlist) => (
                  <PlaylistCard key={playlist.id} playlist={playlist} />
                ))}
              </div>
            </Section>
          ) : null}

          {empty ? <Empty icon="🔍" title="没有找到匹配的内容" hint="换个关键词试试。" /> : null}
        </>
      ) : null}

      {!term ? <Empty icon="🔍" title="搜索 Apple Music" hint="歌曲、专辑、艺人和歌单都可以搜。" /> : null}
    </div>
  );
}
