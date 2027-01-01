import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { detectKeySystem, keySystemAvailable, MsePlayer } from './mse-player';

/**
 * The single `<audio>` element of the application.
 *
 * It lives here, at the app root, rather than inside the player bar, because
 * three different surfaces need it: the mini player bar, the immersive "now
 * playing" view and the lyric stage — and the lyric stage has to read
 * `currentTime` at frame rate.
 */
interface AudioContextValue {
  audioRef: RefObject<HTMLAudioElement | null>;
  /** The URL currently loaded into the media element. */
  source: string;
}

const AudioContext = createContext<AudioContextValue>({
  audioRef: { current: null },
  source: '',
});

export function useAudio(): AudioContextValue {
  return useContext(AudioContext);
}

/** Shown when the browser cannot play the DRM protected full track. */
export const FULL_PLAYBACK_REQUIRED =
  '完整版权质受 Apple 的 DRM 保护，需要浏览器自带的 CDM 才能解密：' +
  'Chrome / Edge 用 Widevine，Safari 用 FairPlay，Edge 旧版用 PlayReady。' +
  '当前浏览器没有可用的 CDM，已切换到 30 秒试听。';

export function AudioProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [source, setSource] = useState('');
  const player = useRef<MsePlayer | null>(null);

  const current = useStore((s) => s.current);
  const isPlaying = useStore((s) => s.isPlaying);
  const volume = useStore((s) => s.volume);
  const sourceKind = useStore((s) => s.sourceKind);
  const seekToken = useStore((s) => s.seekToken);

  const setProgress = useStore((s) => s.setProgress);
  const setDuration = useStore((s) => s.setDuration);
  const setSourceKind = useStore((s) => s.setSourceKind);
  const setFullPlaybackBlocked = useStore((s) => s.setFullPlaybackBlocked);
  const next = useStore((s) => s.next);

  /* ---------------------------------------------------------------------- */
  /* Source selection                                                       */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!current) {
      setSource('');
      return;
    }

    let cancelled = false;

    const teardown = (): void => {
      player.current?.destroy();
      player.current = null;
      // Detach the previous source, otherwise the element fires an error for
      // the revoked object URL of the old track.
      if (audio.getAttribute('src')?.startsWith('blob:')) {
        audio.removeAttribute('src');
        audio.load();
      }
    };

    const usePreview = (note?: string): void => {
      if (cancelled) return;
      teardown();
      audio.removeAttribute('src');
      audio.load();
      setSource(current.previewUrl ?? '');
      setSourceKind('preview');
      setFullPlaybackBlocked(Boolean(note), note ?? '');
      if (current.previewUrl) {
        audio.src = current.previewUrl;
        audio.load();
      }
    };

    // The full-length stream is cbcs encrypted and needs a CDM. The browser
    // does not have to be Safari: Chrome and Edge ship Widevine and
    // PlayReady. Which one is available is asked of the browser itself, not
    // guessed from the user agent.
    if (!keySystemAvailable()) {
      usePreview(FULL_PLAYBACK_REQUIRED);
      return () => {
        cancelled = true;
      };
    }

    void (async () => {
      const keySystem = await detectKeySystem();
      if (cancelled) return;
      if (!keySystem) {
        usePreview(FULL_PLAYBACK_REQUIRED);
        return;
      }

      // The modern play asset first, the older `webPlayback` renditions as
      // the fallback — they only speak FairPlay, but they work where the
      // modern asset does not.
      const attempts: Array<() => Promise<void>> = [
        async () => {
          const plan = await api.playback(current.id);
          if (cancelled) return;

          // Apple offers the track in several flavours. The cheapest one is
          // HE-AAC (`mp4a.40.5`), which our SourceBuffer does not speak — so
          // pick the smallest variant that is plain AAC-LC.
          const variant = plan.variants
            .filter((item) => item.codecs.includes('mp4a.40.2'))
            .sort((a, b) => a.bandwidth - b.bandwidth)[0];
          if (!variant) throw new Error('Apple returned no playable variant');

          teardown();
          const instance = new MsePlayer(audio);
          player.current = instance;
          await instance.load(plan, variant, current.id);
          if (cancelled) {
            instance.destroy();
            return;
          }
          instance.start();
          setSource(plan.manifestUrl);
        },
        async () => {
          const plan = await api.renditions(current.id);
          if (cancelled) return;
          const rendition = plan.renditions.find(
            (item) => item.keyFormat === 'com.apple.streamingkeydelivery',
          );
          if (!rendition) throw new Error('Apple returned no FairPlay rendition');

          teardown();
          const instance = new MsePlayer(audio);
          player.current = instance;
          await instance.loadLegacy(plan, rendition, current.id);
          if (cancelled) {
            instance.destroy();
            return;
          }
          instance.start();
          setSource(rendition.mediaPlaylist);
        },
      ];

      for (const attempt of attempts) {
        try {
          await attempt();
          if (cancelled) return;
          setSourceKind('hls');
          setFullPlaybackBlocked(false, '');
          return;
        } catch (error) {
          console.warn('[audio] full-length playback failed', error);
          player.current?.destroy();
          player.current = null;
        }
      }

      usePreview('完整版初始化失败，已切换到 30 秒试听。');
    })();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [current, setSourceKind, setFullPlaybackBlocked]);

  /* ---------------------------------------------------------------------- */
  /* Transport                                                              */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) void el.play().catch(() => undefined);
    else el.pause();
  }, [isPlaying, source]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = volume;
  }, [volume]);

  // Follow explicit seeks (scrubbing, clicking a lyric line).
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const target = useStore.getState().progress;
    if (Number.isFinite(target) && Math.abs(el.currentTime - target) > 0.25) {
      el.currentTime = target;
    }
  }, [seekToken]);

  /* ---------------------------------------------------------------------- */
  /* Media events                                                           */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const onTime = (): void => setProgress(el.currentTime);
    const onMeta = (): void => setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    const onEnd = (): void => next();
    // The DRM path can still fail (no FairPlay CDM, key exchange refused).
    // Fall back to the DRM-free preview rather than leaving the player dead.
    const onError = (): void => {
      if (sourceKind !== 'hls') return;
      const track = useStore.getState().current;
      if (!track?.previewUrl) return;
      player.current?.destroy();
      player.current = null;
      el.removeAttribute('src');
      el.load();
      el.src = track.previewUrl;
      el.load();
      setSource(track.previewUrl);
      setSourceKind('preview');
      setFullPlaybackBlocked(true, '完整版解码失败，已切换到 30 秒试听。');
    };

    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('ended', onEnd);
    el.addEventListener('error', onError);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('ended', onEnd);
      el.removeEventListener('error', onError);
    };
  }, [next, setProgress, setDuration, sourceKind, setSource, setSourceKind, setFullPlaybackBlocked]);

  return (
    <AudioContext.Provider value={{ audioRef, source }}>
      <audio ref={audioRef} preload="none" />
      {children}
    </AudioContext.Provider>
  );
}
