import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Empty, ErrorAlert, Section, Spinner, TrackList } from '../components/ui';
import { useStore } from '../lib/store';

export default function PlaylistPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.playlist>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { current, setQueue } = useStore();

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    api
      .playlist(id)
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

  if (loading) return <Spinner label="加载歌单…" />;
  if (error) return <ErrorAlert error={error} />;
  if (!data?.playlist) return <Empty icon="🎧" title="找不到这个歌单" />;

  const playlist = data.playlist;

  return (
    <div className="page">
      <div className="detail-head">
        <div className="detail-art">
          {playlist.artworkUrl ? <img src={playlist.artworkUrl} alt={playlist.name} /> : null}
        </div>
        <div className="detail-meta">
          <div className="eyebrow">歌单</div>
          <h1>{playlist.name}</h1>
          {playlist.curatorName ? <div className="byline">{playlist.curatorName}</div> : null}
          {playlist.description ? <div className="notes">{playlist.description}</div> : null}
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

      <Section title={`曲目 · ${data.tracks.length}`}>
        <TrackList
          tracks={data.tracks}
          currentId={current?.id}
          onPlay={(_track, index) => setQueue(data.tracks, index)}
        />
      </Section>

      <p className="muted" style={{ marginTop: 26 }}>
        在 Apple Music 中打开：
        <br />
        <Link
          to={`/playlist/${playlist.id}`}
          style={{ color: 'var(--accent)' }}
          onClick={(e) => e.stopPropagation()}
        >
          /playlist/{playlist.id}
        </Link>
      </p>
    </div>
  );
}
