import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { AlbumCard, ArtistCard, Empty, ErrorAlert, PlaylistCard, Section, Spinner, TrackList } from '../components/ui';
import { useStore } from '../lib/store';

type Tab = 'songs' | 'albums' | 'artists' | 'playlists';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'songs', label: '歌曲' },
  { key: 'albums', label: '专辑' },
  { key: 'artists', label: '艺人' },
  { key: 'playlists', label: '歌单' },
];

export default function LibraryPage() {
  const [tab, setTab] = useState<Tab>('songs');
  const [songs, setSongs] = useState<Awaited<ReturnType<typeof api.librarySongs>>['tracks']>([]);
  const [albums, setAlbums] = useState<Awaited<ReturnType<typeof api.libraryAlbums>>['albums']>([]);
  const [artists, setArtists] = useState<Awaited<ReturnType<typeof api.libraryArtists>>['artists']>([]);
  const [playlists, setPlaylists] = useState<Awaited<ReturnType<typeof api.libraryPlaylists>>['playlists']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { connected, current, setQueue } = useStore();

  useEffect(() => {
    if (!connected) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [s, a, ar, p] = await Promise.all([
          api.librarySongs(),
          api.libraryAlbums(),
          api.libraryArtists(),
          api.libraryPlaylists(),
        ]);
        if (cancelled) return;
        setSongs(s.tracks);
        setAlbums(a.albums);
        setArtists(ar.artists);
        setPlaylists(p.playlists);
        setError(null);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected]);

  if (!connected) {
    return (
      <div className="page">
        <h1 className="page-title">资料库</h1>
        <Empty
          icon="🔐"
          title="尚未连接 Apple Music 账号"
          hint="登录后即可查看你的歌曲、专辑、艺人和自建歌单。"
        />
        <div style={{ textAlign: 'center' }}>
          <Link to="/login" className="btn primary">
            登录 Apple Music
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <h1 className="page-title">资料库</h1>
      <p className="page-sub">你的 Apple Music 收藏内容。</p>

      <ErrorAlert error={error} />
      {loading ? <Spinner label="加载资料库…" /> : null}

      {!loading ? (
        <>
          <div className="tabs" style={{ maxWidth: 460, marginBottom: 24 }}>
            {TABS.map((t) => (
              <button
                key={t.key}
                className={tab === t.key ? 'tab active' : 'tab'}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'songs' ? (
            <Section title={`歌曲 · ${songs.length}`}>
              <TrackList
                tracks={songs}
                currentId={current?.id}
                onPlay={(_track, index) => setQueue(songs, index)}
              />
            </Section>
          ) : null}

          {tab === 'albums' ? (
            <Section title={`专辑 · ${albums.length}`}>
              <div className="grid">
                {albums.map((album) => (
                  <AlbumCard key={album.id} album={album} />
                ))}
              </div>
            </Section>
          ) : null}

          {tab === 'artists' ? (
            <Section title={`艺人 · ${artists.length}`}>
              <div className="grid">
                {artists.map((artist) => (
                  <ArtistCard key={artist.id} artist={artist} />
                ))}
              </div>
            </Section>
          ) : null}

          {tab === 'playlists' ? (
            <Section title={`歌单 · ${playlists.length}`}>
              <div className="grid wide">
                {playlists.map((playlist) => (
                  <PlaylistCard key={playlist.id} playlist={playlist} />
                ))}
              </div>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
