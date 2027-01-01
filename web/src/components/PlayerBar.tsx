import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';
import { formatDuration } from '../lib/format';
import {
  IconExpand,
  IconLyrics,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconVolume,
} from './Icons';

/**
 * The mini player.
 *
 * All playback lives in the `AudioProvider`, so this component only renders
 * state and forwards intent.
 */
export default function PlayerBar() {
  const {
    current,
    isPlaying,
    progress,
    duration,
    volume,
    shuffle,
    repeat,
    sourceKind,
    fullPlaybackBlocked,
    fullPlaybackNote,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    toggleLyrics,
    toggleNowPlaying,
  } = useStore();

  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!current) {
    return (
      <div className="player-bar idle">
        <div className="player-idle-hint">选择一首歌开始播放</div>
      </div>
    );
  }

  const total = duration || current.durationMs / 1000;

  /** Copies the address so it can be opened in a browser that has a CDM. */
  const copyAddress = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="player-bar">
      <div className="pb-track">
        <button className="pb-art" onClick={toggleNowPlaying} title="展开正在播放">
          {current.artworkUrl ? <img src={current.artworkUrl} alt="" /> : null}
          <span className="pb-art-badge">
            <IconExpand width={13} height={13} />
          </span>
        </button>
        <div className="pb-text">
          <div className="pb-name">{current.name}</div>
          <div className="pb-artist">{current.artistName}</div>
          {fullPlaybackBlocked ? (
            <button className="pb-source warn" onClick={copyAddress} title={fullPlaybackNote}>
              {copied ? '已复制地址，换个浏览器打开可听完整版' : '试听 30 秒 · 此浏览器缺少 DRM 解密器'}
            </button>
          ) : (
            <div className="pb-source">{sourceKind === 'hls' ? '完整版' : '试听 30 秒'}</div>
          )}
        </div>
      </div>

      <div className="pb-center">
        <div className="pb-controls">
          <button
            className={shuffle ? 'icon-btn active' : 'icon-btn'}
            onClick={toggleShuffle}
            title="随机播放"
          >
            <IconShuffle width={15} height={15} />
          </button>
          <button className="icon-btn" onClick={prev} title="上一首">
            <IconPrev width={17} height={17} />
          </button>
          <button className="icon-btn play" onClick={toggle} title={isPlaying ? '暂停' : '播放'}>
            {isPlaying ? <IconPause width={16} height={16} /> : <IconPlay width={16} height={16} />}
          </button>
          <button className="icon-btn" onClick={next} title="下一首">
            <IconNext width={17} height={17} />
          </button>
          <button
            className={repeat !== 'off' ? 'icon-btn active' : 'icon-btn'}
            onClick={cycleRepeat}
            title={repeat === 'one' ? '单曲循环' : repeat === 'all' ? '列表循环' : '不循环'}
          >
            {repeat === 'one' ? (
              <IconRepeatOne width={15} height={15} />
            ) : (
              <IconRepeat width={15} height={15} />
            )}
          </button>
        </div>

        <div className="pb-progress">
          <span className="pb-time">{formatDuration(progress * 1000)}</span>
          <input
            type="range"
            min={0}
            max={total || 1}
            step={0.1}
            value={Math.min(progress, total || 1)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="播放进度"
          />
          <span className="pb-time">-{formatDuration(Math.max(0, (total - progress) * 1000))}</span>
        </div>
      </div>

      <div className="pb-right">
        <button className="icon-btn" onClick={toggleLyrics} title="歌词">
          <IconLyrics width={17} height={17} />
        </button>
        <button className="icon-btn" onClick={toggleNowPlaying} title="展开正在播放">
          <IconExpand width={17} height={17} />
        </button>
        <IconVolume width={16} height={16} />
        <input
          className="volume"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          aria-label="音量"
        />
      </div>
    </div>
  );
}
