import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Empty, ErrorAlert, Section, Spinner, TrackList } from '../components/ui';
import { useStore } from '../lib/store';
import { formatDate } from '../lib/format';

export default function AlbumPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.album>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { current, setQueue } = useStore();

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    api
      .album(id)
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

  if (loading) return <Spinner label="加载专辑…" />;
  if (error) return <ErrorAlert error={error} />;
  if (!data?.album) return <Empty icon="💿" title="找不到这张专辑" />;

  const album = data.album;

  return (
    <div className="page">
      <div className="detail-head">
        <div className="detail-art">
          {album.artworkUrl ? <img src={album.artworkUrl} alt={album.name} /> : null}
        </div>
        <div className="detail-meta">
          <div className="eyebrow">专辑</div>
          <h1>{album.name}</h1>
          <div className="byline">
            {album.artistId ? (
              <Link to={`/artist/${album.artistId}`} style={{ color: 'var(--text)' }}>
                {album.artistName}
              </Link>
            ) : (
              album.artistName
            )}
            {' · '}
            {formatDate(album.releaseDate)}
            {' · '}
            {album.trackCount} 首
          </div>
          {album.genreNames.length ? (
            <div className="byline" style={{ color: 'var(--text-faint)' }}>
              {album.genreNames.join(' · ')}
            </div>
          ) : null}
          {album.copyright ? (
            <div className="byline" style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              {album.copyright}
            </div>
          ) : null}
          {album.editorialNotes ? <div className="notes">{album.editorialNotes}</div> : null}
          <div className="detail-actions">
            <button
              className="btn primary"
              onClick={() => setQueue(data.tracks, 0)}
              disabled={data.tracks.length === 0}
            >
              ▶ 播放
            </button>
          </div>
        </div>
      </div>

      <Section title="曲目">
        <TrackList
          tracks={data.tracks}
          currentId={current?.id}
          onPlay={(_track, index) => setQueue(data.tracks, index)}
        />
      </Section>
    </div>
  );
}
