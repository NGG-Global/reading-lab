import { useEffect, useState, type RefObject } from 'react';
import {
  fixationPointAt,
  gazePointAt,
  SCENE_HEIGHT_PX,
  SCENE_WIDTH_PX,
  type SceneGazeTrack,
} from '../../services/sceneGaze';

interface SceneGazeLayerProps {
  track: SceneGazeTrack;
  videoRef: RefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  /** זמן הנגן בשניות כשהווידאו מושהה. */
  elapsed: number;
}

/**
 * נקודת המבט והקיבוע של הרגע המוצג, מעל הווידאו. `viewBox` הוא התמונה של מצלמת הסצנה
 * ו-`meet` ממקם אותו כמו הדפדפן את הווידאו, ולכן אין כאן המרה של קואורדינטות.
 */
export function SceneGazeLayer({ track, videoRef, isPlaying, elapsed }: SceneGazeLayerProps) {
  const [playing, setPlaying] = useState(elapsed);
  useEffect(() => {
    if (!isPlaying || typeof requestAnimationFrame !== 'function') return undefined;
    let frame = requestAnimationFrame(function tick() {
      if (videoRef.current !== null) setPlaying(videoRef.current.currentTime);
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isPlaying, videoRef]);

  const timeMs = (isPlaying ? playing : elapsed) * 1000;
  const gaze = gazePointAt(track, timeMs);
  const fixation = fixationPointAt(track, timeMs);
  return (
    <svg
      aria-hidden="true"
      data-testid="scene-gaze-layer"
      viewBox={`0 0 ${String(SCENE_WIDTH_PX)} ${String(SCENE_HEIGHT_PX)}`}
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 h-full w-full"
      fill="none"
    >
      {fixation === null ? null : (
        <g data-mark="fixation">
          <circle cx={fixation.x} cy={fixation.y} r={56} className="stroke-navy-950" strokeWidth={14} />
          <circle cx={fixation.x} cy={fixation.y} r={56} className="stroke-warning" strokeWidth={7} />
        </g>
      )}
      {gaze === null ? null : (
        <g data-mark="gaze" transform={`translate(${String(gaze.x)} ${String(gaze.y)})`}>
          <path d="M-26 0H26M0 -26V26" className="stroke-navy-950" strokeWidth={16} />
          <path d="M-24 0H24M0 -24V24" className="stroke-surface" strokeWidth={7} />
        </g>
      )}
    </svg>
  );
}
