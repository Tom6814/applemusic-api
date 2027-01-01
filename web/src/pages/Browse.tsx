import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { AlbumCard, ArtistCard, ErrorAlert, PlaylistCard, Section, Spinner } from '../components/ui';
import { IconPlay } from '../components/Icons';
import { useStore } from '../lib/store';
import type { Album, Artist, Genre, Playlist } from '../lib/types';

export default function Browse() {
  const [genres, setGenres] = useState<Genre[]>([]);
  const [songs, setSongs] = useState<Awaited<ReturnType<typeof api.charts>>['songs']>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [artists, setArtists] = useState<Artist[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { setQueue } = useStore();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        // Apple only publishes charts for songs, albums and playlists, so the
        // artist shelf is derived from the artists behind the top songs.
        const [genreRes, songRes, albumRes, playlistRes] = await Promise.all([
          api.genres(),
          api.charts('songs'),
          api.charts('albums'),
          api.charts('playlists'),
        ]);
        if (cancelled) return;

        const seen = new Map<string, Artist>();
        for (const song of songRes.songs) {
          if (!song.artistId || seen.has(song.artistId)) continue;
          seen.set(song.artistId, {
            id: song.artistId,
            name: song.artistName,
            artworkUrl: song.artworkUrl,
            palette: song.palette,
            genreNames: song.genreNames,
          });
        }

        setGenres(genreRes.genres);
        setSongs(songRes.songs);
        setAlbums(albumRes.albums.slice(0, 12));
        setArtists([...seen.values()].slice(0, 12));
        setPlaylists(playlistRes.playlists.slice(0, 12));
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
  }, []);

  // The hero promotes the number one song of the chart.
  const hero = useMemo(() => songs[0] ?? null, [songs]);
  const heroAlbum = useMemo(
    () => albums.find((a) => a.id === hero?.albumId) ?? albums[0] ?? null,
    [albums, hero],
  );

  if (loading) return <Spinner label="正在加载 Apple Music 目录…" />;

  return (
    <div className="page">
      <ErrorAlert error={error} />

      {hero ? (
        <div className="browse-hero">
          <div
            className="hero-bg"
            style={hero.artworkUrl ? { backgroundImage: `url(${hero.artworkUrl})` } : undefined}
          />
          <div className="hero-body">
            <div className="kicker">Apple Music 热门</div>
            <h1>{hero.name}</h1>
            <p>
              {hero.artistName}
              {hero.albumName ? ` · ${hero.albumName}` : ''}
            </p>
            <div className="hero-cta">
              <button className="play-all" onClick={() => setQueue(songs, 0)}>
                <IconPlay width={15} height={15} />
                播放热门
              </button>
              {heroAlbum ? (
                <Link className="btn" to={`/album/${heroAlbum.id}`}>
                  查看专辑
                </Link>
              ) : null}
            </div>
          </div>
          {heroAlbum?.artworkUrl || hero.artworkUrl ? (
            <div className="hero-cover">
              <img src={heroAlbum?.artworkUrl ?? hero.artworkUrl} alt="" />
            </div>
          ) : null}
        </div>
      ) : null}

      {genres.length > 0 ? (
        <Section title="流派">
          <div className="row">
            {genres.map((genre) => (
              <Link key={genre.id} className="chip" to={`/charts?genre=${genre.id}`}>
                {genre.name}
              </Link>
            ))}
          </div>
        </Section>
      ) : null}

      {albums.length > 0 ? (
        <Section title="热门专辑">
          <div className="grid">
            {albums.map((album) => (
              <AlbumCard key={album.id} album={album} />
            ))}
          </div>
        </Section>
      ) : null}

      {artists.length > 0 ? (
        <Section title="热门艺人">
          <div className="grid">
            {artists.map((artist) => (
              <ArtistCard key={artist.id} artist={artist} />
            ))}
          </div>
        </Section>
      ) : null}

      {playlists.length > 0 ? (
        <Section title="热门歌单">
          <div className="grid wide">
            {playlists.map((playlist) => (
              <PlaylistCard key={playlist.id} playlist={playlist} />
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
