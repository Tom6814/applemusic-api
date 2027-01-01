import { Suspense, lazy } from 'react';
import { useStore } from '../lib/store';

/**
 * The side lyric panel.
 *
 * AMLL's `LyricPlayer` pulls in PixiJS (through `@applemusic-like-lyrics/core`),
 * so the component is loaded on demand — the first paint of the app never has
 * to pull it in.
 */
const LyricStage = lazy(() => import('./lyrics/LyricStage'));

export default function LyricsPanel() {
  const { lyrics, lyricsOpen, current, toggleLyrics } = useStore();

  if (!lyricsOpen) return null;

  return (
    <aside className="lyrics-panel">
      <div className="spread">
        <h3>{current?.name ?? '歌词'}</h3>
        <button className="btn small ghost" onClick={toggleLyrics}>
          关闭
        </button>
      </div>
      <div className="lyrics-source">{sourceLabel(lyrics?.source, lyrics?.exact)}</div>

      <Suspense
        fallback={
          <div className="loading">
            <span className="spinner" />
            正在加载歌词组件
          </div>
        }
      >
        <LyricStage lines={lyrics?.lines ?? []} compact />
      </Suspense>
    </aside>
  );
}

function sourceLabel(source?: string, exact?: boolean): string {
  switch (source) {
    case 'amll-db':
      return '逐字歌词 · AMLL 词库';
    case 'apple':
      return exact ? '逐字歌词 · Apple Music' : '歌词 · Apple Music';
    case 'lrclib':
      return '歌词 · LRCLIB';
    default:
      return '暂无歌词';
  }
}
