import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../lib/store';
import { formatDuration } from '../lib/format';
import {
  IconChevronDown,
  IconExpand,
  IconLyrics,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconVolume,
} from './Icons';

/**
 * The immersive "now playing" view.
 *
 * The layout follows the two-column shape of the Apple Music iPad player and
 * of Mengobs/MusicPlayer: the artwork and the transport controls on the left,
 * the scrolling lyrics on the right, with the whole thing floating over a
 * fluid background generated from the cover.
 */
const FluidBackground = lazy(() => import('./lyrics/FluidBackground'));
// AMLL's `LyricPlayer` lives in the same package as the PixiJS-based
// background renderer, so it is loaded on demand too — otherwise Pixi would
// end up in the first-paint bundle.
const LyricStage = lazy(() => import('./lyrics/LyricStage'));

export default function NowPlaying() {
  const {
    current,
    lyrics,
    isPlaying,
    progress,
    duration,
    volume,
    shuffle,
    repeat,
    sourceKind,
    fullPlaybackBlocked,
    fullPlaybackNote,
    nowPlayingOpen,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    closeNowPlaying,
  } = useStore();

  if (!nowPlayingOpen || !current) return null;

  const total = duration || current.durationMs / 1000;
  const artwork = current.artworkUrl;

  return (
    <div className="now-playing" role="dialog" aria-label="正在播放">
      <Suspense
        fallback={
          <div
            className="fluid-bg fallback"
            style={artwork ? { backgroundImage: `url(${artwork})` } : undefined}
          />
        }
      >
        <FluidBackground
          artworkUrl={artwork}
          playing={isPlaying}
          hasLyric={Boolean(lyrics?.lines.length)}
          volume={volume}
        />
      </Suspense>

      <header className="np-head">
        <button className="np-icon-btn" onClick={closeNowPlaying} title="收起 (Esc)">
          <IconChevronDown width={20} height={20} />
        </button>
        <div className="np-head-title">
          <div className="np-head-label">正在播放</div>
          <div className="np-head-name">{current.albumName || current.name}</div>
        </div>
        <Link
          to={`/album/${current.albumId ?? ''}`}
          className="np-icon-btn"
          title="查看专辑"
          onClick={closeNowPlaying}
        >
          <IconQueue width={20} height={20} />
        </Link>
      </header>

      <div className="np-body">
        <section className="np-left">
          <div className="np-art-wrap">
            {artwork ? <img className="np-art" src={artwork} alt={current.albumName} /> : null}
          </div>

          <div className="np-meta">
            <div className="np-title">{current.name}</div>
            <div className="np-artist">{current.artistName}</div>
            {sourceKind === 'hls' ? (
              <span className="np-badge">完整版</span>
            ) : (
              <span className="np-badge muted-badge">试听 30 秒</span>
            )}
          </div>

          {fullPlaybackBlocked ? (
            <div className="np-notice">
              <strong>为什么只有 30 秒？</strong>
              <p>{fullPlaybackNote}</p>
              <p className="np-notice-hint">
                换用 Chrome / Edge（Widevine）或 macOS / iOS 的 Safari（FairPlay）打开本页（
                {window.location.host}），即可播放完整版。
              </p>
            </div>
          ) : null}

          <div className="np-progress">
            <input
              type="range"
              min={0}
              max={total || 1}
              step={0.1}
              value={Math.min(progress, total || 1)}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="播放进度"
            />
            <div className="np-times">
              <span>{formatDuration(progress * 1000)}</span>
              <span>-{formatDuration(Math.max(0, (total - progress) * 1000))}</span>
            </div>
          </div>

          <div className="np-controls">
            <button
              className={shuffle ? 'np-icon-btn active' : 'np-icon-btn'}
              onClick={toggleShuffle}
              title="随机播放"
            >
              <IconShuffle width={18} height={18} />
            </button>
            <button className="np-icon-btn" onClick={prev} title="上一首">
              <IconPrev width={22} height={22} />
            </button>
            <button className="np-play" onClick={toggle} title={isPlaying ? '暂停' : '播放'}>
              {isPlaying ? <IconPause width={22} height={22} /> : <IconPlay width={22} height={22} />}
            </button>
            <button className="np-icon-btn" onClick={next} title="下一首">
              <IconNext width={22} height={22} />
            </button>
            <button
              className={repeat !== 'off' ? 'np-icon-btn active' : 'np-icon-btn'}
              onClick={cycleRepeat}
              title={repeat === 'one' ? '单曲循环' : repeat === 'all' ? '列表循环' : '不循环'}
            >
              {repeat === 'one' ? (
                <IconRepeatOne width={18} height={18} />
              ) : (
                <IconRepeat width={18} height={18} />
              )}
            </button>
          </div>

          <div className="np-volume">
            <IconVolume width={16} height={16} />
            <input
              type="range"
              className="volume"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="音量"
            />
          </div>
        </section>

        <section className="np-right">
          <Suspense
            fallback={
              <div className="loading">
                <span className="spinner" />
                正在加载歌词组件
              </div>
            }
          >
            <LyricStage lines={lyrics?.lines ?? []} />
          </Suspense>
          {lyrics?.plainText ? (
            <div className="np-plain">
              <p>{lyrics.plainText}</p>
            </div>
          ) : null}
          <div className="np-lyric-source">
            <span className="np-chip static">
              <IconLyrics width={14} height={14} />
              {lyricsSourceLabel(lyrics?.source, lyrics?.exact)}
            </span>
            <button className="np-chip" onClick={closeNowPlaying}>
              <IconExpand width={14} height={14} />
              回到迷你播放
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

function lyricsSourceLabel(source?: string, exact?: boolean): string {
  switch (source) {
    case 'amll-db':
      return '逐字歌词 · 词库';
    case 'apple':
      return exact ? '逐字歌词 · Apple Music' : '歌词 · Apple Music';
    case 'lrclib':
      return '歌词 · LRCLIB';
    default:
      return '暂无歌词';
  }
}
