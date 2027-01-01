import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Album, Artist, Playlist, Track } from '../lib/types';
import { formatDuration } from '../lib/format';

export function Artwork({
  src,
  alt,
  size = 300,
  round = false,
}: {
  src?: string;
  alt: string;
  size?: number;
  round?: boolean;
}) {
  return (
    <div className={round ? 'card-art round' : 'card-art'}>
      {src ? (
        <img src={src} alt={alt} loading="lazy" width={size} height={size} />
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            fontSize: 34,
            background: 'linear-gradient(145deg,#2a2a30,#1a1a1e)',
            color: '#55555c',
          }}
        >
          ♪
        </div>
      )}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading">
      <span className="spinner" />
      {label}
    </div>
  );
}

export function ErrorAlert({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div className="alert error">{error}</div>;
}

export function InfoAlert({ children }: { children: ReactNode }) {
  return <div className="alert info">{children}</div>;
}

export function Empty({ icon = '🗂️', title, hint }: { icon?: string; title: string; hint?: string }) {
  return (
    <div className="empty">
      <div className="big">{icon}</div>
      <div style={{ fontWeight: 600, color: 'var(--text-dim)' }}>{title}</div>
      {hint ? <div style={{ marginTop: 6, fontSize: 12.5 }}>{hint}</div> : null}
    </div>
  );
}

export function TrackRow({
  track,
  index,
  playing,
  onPlay,
}: {
  track: Track;
  index?: number;
  playing: boolean;
  onPlay: () => void;
}) {
  return (
    <div className={playing ? 'track-row playing' : 'track-row'} onClick={onPlay}>
      <div className="index">{playing ? '♪' : (index ?? '')}</div>
      <div className="art">
        {track.artworkUrl ? <img src={track.artworkUrl} alt="" loading="lazy" /> : null}
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="name">{track.name}</div>
        <div className="artist">{track.artistName}</div>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {track.isExplicit ? <span className="badge">E</span> : null}
        {track.hasTimeSyncedLyrics ? <span className="badge">歌词</span> : null}
        {track.isAppleDigitalMaster ? <span className="badge">无损</span> : null}
      </div>
      <div className="duration">{formatDuration(track.durationMs)}</div>
    </div>
  );
}

export function TrackList({
  tracks,
  currentId,
  onPlay,
  numbered = true,
}: {
  tracks: Track[];
  currentId?: string;
  onPlay: (track: Track, index: number) => void;
  numbered?: boolean;
}) {
  if (!tracks.length) return <Empty icon="🎵" title="没有曲目" />;
  return (
    <div className="track-list">
      {tracks.map((track, index) => (
        <TrackRow
          key={`${track.id}-${index}`}
          track={track}
          index={numbered ? index + 1 : undefined}
          playing={track.id === currentId}
          onPlay={() => onPlay(track, index)}
        />
      ))}
    </div>
  );
}

export function AlbumCard({ album }: { album: Album }) {
  return (
    <Link to={`/album/${album.id}`} className="card">
      <Artwork src={album.artworkUrl} alt={album.name} />
      <div className="card-title">{album.name}</div>
      <div className="card-sub">{album.artistName}</div>
    </Link>
  );
}

export function ArtistCard({ artist }: { artist: Artist }) {
  return (
    <Link to={`/artist/${artist.id}`} className="card">
      <Artwork src={artist.artworkUrl} alt={artist.name} round />
      <div className="card-title">{artist.name}</div>
      <div className="card-sub">{artist.genreNames.slice(0, 2).join(' · ') || '艺人'}</div>
    </Link>
  );
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  return (
    <Link to={`/playlist/${playlist.id}`} className="card">
      <Artwork src={playlist.artworkUrl} alt={playlist.name} />
      <div className="card-title">{playlist.name}</div>
      <div className="card-sub">{playlist.curatorName || '歌单'}</div>
    </Link>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
