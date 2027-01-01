import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { AlbumCard, ArtistCard, Empty, ErrorAlert, Section, Spinner, TrackList } from '../components/ui';
import { useStore } from '../lib/store';

export default function ArtistPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.artist>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { current, setQueue } = useStore();

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    api
      .artist(id)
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
  }, [id]);

  if (loading) return <Spinner label="加载艺人…" />;
  if (error) return <ErrorAlert error={error} />;
  if (!data?.artist) return <Empty icon="🎤" title="找不到这位艺人" />;

  const artist = data.artist;

  return (
    <div className="page">
      <div className="detail-head">
        <div className="detail-art" style={{ borderRadius: '50%' }}>
          {artist.artworkUrl ? <img src={artist.artworkUrl} alt={artist.name} /> : null}
        </div>
        <div className="detail-meta">
          <div className="eyebrow">艺人</div>
          <h1>{artist.name}</h1>
          {artist.genreNames.length ? (
            <div className="byline">{artist.genreNames.join(' · ')}</div>
          ) : null}
          {artist.editorialNotes ? <div className="notes">{artist.editorialNotes}</div> : null}
          <div className="detail-actions">
            <button
              className="btn primary"
              onClick={() => setQueue(data.topSongs, 0)}
              disabled={data.topSongs.length === 0}
            >
              ▶ 播放热门歌曲
            </button>
          </div>
        </div>
      </div>

      {data.topSongs.length > 0 ? (
        <Section title="热门歌曲">
          <TrackList
            tracks={data.topSongs}
            currentId={current?.id}
            onPlay={(_track, index) => setQueue(data.topSongs, index)}
          />
        </Section>
      ) : null}

      {data.latestRelease.length > 0 ? (
        <Section title="最新发行">
          <div className="grid">
            {data.latestRelease.map((album) => (
              <AlbumCard key={album.id} album={album} />
            ))}
          </div>
        </Section>
      ) : null}

      {data.albums.length > 0 ? (
        <Section title="专辑">
          <div className="grid">
            {data.albums.map((album) => (
              <AlbumCard key={album.id} album={album} />
            ))}
          </div>
        </Section>
      ) : null}

      {data.similarArtists.length > 0 ? (
        <Section title="相似艺人">
          <div className="grid">
            {data.similarArtists.map((a) => (
              <ArtistCard key={a.id} artist={a} />
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
