import { create } from 'zustand';
import { api } from './api';
import type { AccountSession, LyricsPayload, Track } from './types';

export type SourceKind = 'preview' | 'hls';

interface PlayerState {
  // --- account ------------------------------------------------------------
  connected: boolean;
  session: AccountSession | null;
  sessions: AccountSession[];
  refreshSession: () => Promise<void>;

  // --- player -------------------------------------------------------------
  queue: Track[];
  current: Track | null;
  isPlaying: boolean;
  /** Playback position in seconds. Updated a few times per second. */
  progress: number;
  /** Track length in seconds, as reported by the media element. */
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  lyrics: LyricsPayload | null;
  lyricsOpen: boolean;
  nowPlayingOpen: boolean;
  /** Whether the current source is the full-length stream or the preview. */
  sourceKind: SourceKind;
  /**
   * Set when the browser cannot play the FairPlay protected full-length
   * stream, so the UI can explain why only the preview is heard.
   */
  fullPlaybackBlocked: boolean;
  /** Human readable explanation for the blocked full-length playback. */
  fullPlaybackNote: string;
  /** Bumped on every explicit seek so the audio element can follow. */
  seekToken: number;

  setQueue: (tracks: Track[], startIndex?: number) => void;
  playTrack: (track: Track, queue?: Track[]) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setProgress: (seconds: number) => void;
  setDuration: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  loadLyrics: (track: Track | null) => Promise<void>;
  toggleLyrics: () => void;
  openNowPlaying: () => void;
  closeNowPlaying: () => void;
  toggleNowPlaying: () => void;
  setSourceKind: (kind: SourceKind) => void;
  setFullPlaybackBlocked: (blocked: boolean, note?: string) => void;
}

export const useStore = create<PlayerState>((set, get) => ({
  connected: false,
  session: null,
  sessions: [],

  refreshSession: async () => {
    try {
      const state = await api.session();
      set({ connected: state.connected, session: state.session, sessions: state.sessions });
    } catch {
      set({ connected: false, session: null, sessions: [] });
    }
  },

  queue: [],
  current: null,
  isPlaying: false,
  progress: 0,
  duration: 0,
  volume: 0.8,
  shuffle: false,
  repeat: 'off',
  lyrics: null,
  lyricsOpen: false,
  nowPlayingOpen: false,
  sourceKind: 'preview',
  fullPlaybackBlocked: false,
  fullPlaybackNote: '',
  seekToken: 0,

  setQueue: (tracks, startIndex = 0) => {
    set({ queue: tracks });
    const first = tracks[startIndex];
    if (first) get().playTrack(first, tracks);
  },

  playTrack: (track, queue) => {
    if (queue && queue.length) set({ queue });
    set({ current: track, isPlaying: true, progress: 0, duration: 0, seekToken: get().seekToken + 1 });
    void get().loadLyrics(track);
  },

  toggle: () => {
    const { current, isPlaying } = get();
    if (!current) return;
    set({ isPlaying: !isPlaying });
  },

  next: () => {
    const { queue, current, repeat } = get();
    if (!queue.length) return;
    if (repeat === 'one' && current) {
      set({ progress: 0, seekToken: get().seekToken + 1 });
      return;
    }
    const index = queue.findIndex((t) => t.id === current?.id);
    const nextIndex = index >= 0 ? index + 1 : 0;
    if (nextIndex >= queue.length) {
      if (repeat === 'all') {
        const first = queue[0];
        if (first) get().playTrack(first, queue);
        return;
      }
      set({ isPlaying: false, progress: 0 });
      return;
    }
    const track = queue[nextIndex];
    if (track) get().playTrack(track, queue);
  },

  prev: () => {
    const { queue, current, progress } = get();
    if (!queue.length) return;
    // Restart the track first, like every other music player.
    if (progress > 3) {
      set({ progress: 0, seekToken: get().seekToken + 1 });
      return;
    }
    const index = queue.findIndex((t) => t.id === current?.id);
    const prevIndex = index > 0 ? index - 1 : queue.length - 1;
    const track = queue[prevIndex];
    if (track) get().playTrack(track, queue);
  },

  seek: (seconds) => set((s) => ({ progress: seconds, seekToken: s.seekToken + 1 })),
  setProgress: (seconds) => set({ progress: seconds }),
  setDuration: (seconds) => set({ duration: seconds }),
  setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),
  toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle })),
  cycleRepeat: () =>
    set((s) => ({
      repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off',
    })),

  loadLyrics: async (track) => {
    if (!track) {
      set({ lyrics: null });
      return;
    }
    try {
      const lyrics = await api.lyrics(track.id, {
        title: track.name,
        artist: track.artistName,
        duration: track.durationMs,
      });
      set({ lyrics });
    } catch {
      set({ lyrics: null });
    }
  },

  toggleLyrics: () => set((s) => ({ lyricsOpen: !s.lyricsOpen })),
  openNowPlaying: () => set({ nowPlayingOpen: true }),
  closeNowPlaying: () => set({ nowPlayingOpen: false }),
  toggleNowPlaying: () => set((s) => ({ nowPlayingOpen: !s.nowPlayingOpen })),
  setSourceKind: (kind) => set({ sourceKind: kind }),
  setFullPlaybackBlocked: (blocked, note = '') => set({ fullPlaybackBlocked: blocked, fullPlaybackNote: note }),
}));
