import { BackgroundRender } from '@applemusic-like-lyrics/react';

/**
 * The fluid background.
 *
 * AMLL renders an Apple-Music-style flowing mesh gradient out of the album
 * artwork, reacting to the low-frequency volume and to whether lyrics are
 * showing. PixiJS is heavy, so this component is only ever mounted inside the
 * immersive "now playing" view and that view is loaded lazily — the first
 * paint of the app never pulls Pixi in.
 */
export default function FluidBackground({
  artworkUrl,
  playing,
  hasLyric,
  volume,
}: {
  artworkUrl?: string;
  playing: boolean;
  hasLyric: boolean;
  volume: number;
}) {
  return (
    <div className="fluid-bg">
      <BackgroundRender
        album={artworkUrl}
        albumIsVideo={false}
        playing={playing}
        hasLyric={hasLyric}
        lowFreqVolume={Math.max(0.05, Math.min(1, volume))}
        fps={30}
        flowSpeed={2}
        renderScale={0.5}
      />
      <div className="fluid-scrim" />
    </div>
  );
}
