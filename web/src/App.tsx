import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import PlayerBar from './components/PlayerBar';
import LyricsPanel from './components/LyricsPanel';
import NowPlaying from './components/NowPlaying';
import { IconSearch } from './components/Icons';
import { useStore } from './lib/store';
import { api } from './lib/api';
import { applyPalette } from './lib/palette';
import { AudioProvider } from './audio/AudioProvider';
import Browse from './pages/Browse';
import SearchPage from './pages/SearchPage';
import ChartsPage from './pages/ChartsPage';
import AlbumPage from './pages/AlbumPage';
import ArtistPage from './pages/ArtistPage';
import PlaylistPage from './pages/PlaylistPage';
import LibraryPage from './pages/LibraryPage';
import LoginPage from './pages/Login';
import AdminPage from './pages/AdminPage';

function TopBar() {
  const [term, setTerm] = useState('');
  const navigate = useNavigate();

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    const q = term.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="topbar">
      <form className="search-box" onSubmit={submit}>
        <IconSearch width={16} height={16} />
        <input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="搜索歌曲、专辑、艺人或歌单"
          aria-label="搜索"
        />
      </form>
    </div>
  );
}

export default function App() {
  const { refreshSession, current, nowPlayingOpen, closeNowPlaying, playTrack } = useStore();

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // Deep link: `?play=<songId>` starts a track right away. Useful to hand a
  // link to somebody and to open a track in another browser.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('play');
    if (!id) return;
    void api
      .song(id)
      .then(({ track }) => {
        if (track) playTrack(track);
      })
      .catch(() => undefined);
  }, [playTrack]);

  // Tint the whole UI with the current cover's Apple artwork palette.
  useEffect(() => {
    applyPalette(current?.palette);
  }, [current]);

  // Esc closes the immersive view.
  useEffect(() => {
    if (!nowPlayingOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeNowPlaying();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nowPlayingOpen, closeNowPlaying]);

  return (
    <AudioProvider>
      <div className="app">
        <Sidebar />
        <main className="main">
          <TopBar />
          <Routes>
            <Route path="/" element={<Browse />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/charts" element={<ChartsPage />} />
            <Route path="/album/:id" element={<AlbumPage />} />
            <Route path="/artist/:id" element={<ArtistPage />} />
            <Route path="/playlist/:id" element={<PlaylistPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <LyricsPanel />
        <PlayerBar />
        <NowPlaying />
      </div>
    </AudioProvider>
  );
}
