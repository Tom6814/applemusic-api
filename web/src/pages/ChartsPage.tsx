import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { AlbumCard, ErrorAlert, PlaylistCard, Section, Spinner, TrackList } from '../components/ui';
import { useStore } from '../lib/store';

export default function ChartsPage() {
  const [params, setParams] = useSearchParams();
  const genre = params.get('genre') ?? '';
  const [data, setData] = useState<Awaited<ReturnType<typeof api.charts>> | null>(null);
  const [genres, setGenres] = useState<Awaited<ReturnType<typeof api.genres>>['genres']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { current, setQueue } = useStore();

  useEffect(() => {
    api.genres().then((r) => setGenres(r.genres)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .charts('songs,albums,playlists', genre || undefined)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [genre]);

  return (
    <div className="page">
      <h1 className="page-title">排行榜</h1>
      <p className="page-sub">Apple Music 官方榜单{genre ? '（已按流派筛选）' : ''}。</p>

      <div className="row" style={{ marginBottom: 22 }}>
        <button
          className={genre ? 'chip' : 'chip accent'}
          onClick={() => setParams({})}
          style={{ cursor: 'pointer' }}
        >
          全部
        </button>
        {genres.map((g) => (
          <button
            key={g.id}
            className={genre === g.id ? 'chip accent' : 'chip'}
            onClick={() => setParams({ genre: g.id })}
            style={{ cursor: 'pointer' }}
          >
            {g.name}
          </button>
        ))}
      </div>

      <ErrorAlert error={error} />
      {loading ? <Spinner label="加载榜单…" /> : null}

      {data && !loading ? (
        <>
          {data.songs.length > 0 ? (
            <Section title={`热门歌曲 · ${data.songs.length}`}>
              <TrackList
                tracks={data.songs}
                currentId={current?.id}
                onPlay={(_track, index) => setQueue(data.songs, index)}
              />
            </Section>
          ) : null}

          {data.albums.length > 0 ? (
            <Section title="热门专辑">
              <div className="grid">
                {data.albums.map((album) => (
                  <AlbumCard key={album.id} album={album} />
                ))}
              </div>
            </Section>
          ) : null}

          {data.playlists.length > 0 ? (
            <Section title="热门歌单">
              <div className="grid wide">
                {data.playlists.map((playlist) => (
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
