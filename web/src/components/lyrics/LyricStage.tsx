import { useEffect, useMemo, useRef } from 'react';
import { LyricPlayer, type LyricPlayerRef } from '@applemusic-like-lyrics/react';
import type { LyricLine as AmllLyricLine } from '@applemusic-like-lyrics/core';
import '@applemusic-like-lyrics/core/style.css';
import { useAudio } from '../../audio/AudioProvider';
import { useStore } from '../../lib/store';
import type { LyricLine } from '../../lib/types';

/**
 * The lyric stage.
 *
 * Rendering is delegated to AMLL's `LyricPlayer`, which draws the Apple Music
 * style word-by-word sweep with a spring-animated scroll and blurred
 * neighbours.
 *
 * The one thing we do ourselves is the clock. AMLL accepts a `currentTime`
 * prop, but pushing it as a React prop at frame rate would re-render the whole
 * tree 60 times a second. Instead the player is driven imperatively: a local
 * `requestAnimationFrame` loop reads `audio.currentTime` and calls
 * `setCurrentTime` on the core player directly, while AMLL keeps ownership of
 * its own animation loop.
 */
export default function LyricStage({
  lines,
  compact = false,
}: {
  lines: LyricLine[];
  compact?: boolean;
}) {
  const playerRef = useRef<LyricPlayerRef>(null);
  const { audioRef } = useAudio();
  const seek = useStore((s) => s.seek);
  const isPlaying = useStore((s) => s.isPlaying);

  // The array identity must stay stable: AMLL re-lays out the whole lyric view
  // whenever the `lyricLines` prop changes identity.
  const lyricLines = useMemo(() => lines, [lines]);

  useEffect(() => {
    let raf = 0;
    const tick = (): void => {
      const el = audioRef.current;
      const player = playerRef.current?.lyricPlayer;
      if (el && player) {
        player.setCurrentTime(Math.round(el.currentTime * 1000));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [audioRef]);

  if (!lyricLines.length) {
    return (
      <div className="lyric-stage empty">
        <p>这首歌没有可用的歌词。</p>
        <p className="muted">连接 Apple Music 账号后可获取逐字歌词。</p>
      </div>
    );
  }

  return (
    <div className={compact ? 'lyric-stage compact' : 'lyric-stage'}>
      <LyricPlayer
        ref={playerRef}
        lyricLines={lyricLines as AmllLyricLine[]}
        playing={isPlaying}
        enableSpring
        enableBlur
        enableScale
        alignAnchor="center"
        alignPosition={compact ? 0.5 : 0.42}
        wordFadeWidth={0.5}
        onLyricLineClick={(event) => {
          const line = (event as unknown as { line?: { startTime?: number } }).line;
          if (line && typeof line.startTime === 'number') seek(line.startTime / 1000);
        }}
      />
    </div>
  );
}
