import { FilePlay, Pause, Play, RotateCcw, RotateCw, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Recording } from '../../models';
import { cn } from '../../utils/cn';
import { formatDuration } from '../../utils/format';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';

/**
 * הפער המרבי (בשניות) בין משך הווידאו שנבחר למשך ההקלטה שתועד, שמעבר לו מוצגת אזהרה.
 * ערך זמני: וידאו הסצנה עשוי להתחיל מעט אחרי תחילת ההקלטה. האזהרה אינה חוסמת,
 * והשיוך מאושר תמיד ידנית.
 */
export const VIDEO_DURATION_TOLERANCE_SECONDS = 2;

const SEEK_STEP_SECONDS = 5;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** מצב השיוך של הווידאו המקומי להקלטה. `none` – לא נבחר וידאו. */
export type VideoAssociation = 'none' | 'unconfirmed' | 'confirmed';

/**
 * שליטה בנגן מרכיב אחר (ציר הכפולות). זמינה רק כשנבחר וידאו, משכו נטען והשיוך שלו
 * להקלטה אושר. הזמנים באלפיות שנייה מתחילת קובץ הווידאו.
 */
export interface VideoPlayerController {
  /** מנגן מתחילת הקטע ועוצר בסופו – להפעלה חוזרת של מקטע. */
  playRange: (startMs: number, endMs: number) => void;
  /** מעביר את הנגן לזמן מסוים ומשהה אותו. */
  seek: (ms: number) => void;
}

/** זמן בנגן בפורמט דקות:שניות.עשיריות. זמן הנגן, לא חותמת הזמן של מכשיר המעקב. */
export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '–';
  const tenths = Math.floor(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
}

interface LocalVideo {
  url: string;
  /** שם הקובץ, להצגה בלבד בזמן הצפייה. אינו נשמר ואינו נשלח. */
  name: string;
}

interface LocalVideoPlayerProps {
  recording: Recording;
  /** תיאור ההקלטה לאישור השיוך, למשל "נבדק 027, מפגש 2, קטע 3". */
  recordingLabel: string;
  onAssociationChange: (association: VideoAssociation) => void;
  /**
   * זמן הנגן בשניות כשהווידאו מושהה, לקליטה בתצפית הדפדוף. `null` – אין וידאו, הווידאו
   * מתנגן או שמשכו טרם נטען. זמן הנגן בלבד: לא חותמת זמן של משקפי המעקב.
   */
  onPausedTimeChange?: (seconds: number | null) => void;
  /** מקבל את השליטה בנגן כשהיא זמינה, ו-`null` כשאינה זמינה. */
  onControllerChange?: (controller: VideoPlayerController | null) => void;
}

/**
 * צפייה בווידאו סצנה שנבחר ידנית מהמכשיר. הקובץ נקרא בזיכרון הדפדפן בלבד דרך כתובת
 * `blob:` זמנית: הוא אינו מועלה, אינו נשמר, ושמו, נתיבו וכתובתו אינם נכללים בשום
 * שמירה. הכתובת משוחררת במעבר לקטע אחר, בהסרת הקובץ, ביציאה מהמערכת, בהחלפת מחקר
 * ובסגירת הרכיב. אין כאן גישה ל-Pupil Cloud.
 */
/** עוצר הפעלה חוזרת שהגיעה לסוף המקטע ומעמיד את הנגן בדיוק על הסוף. */
function stopAtRangeEnd(player: HTMLVideoElement, stopAtRef: { current: number | null }): boolean {
  const stopAt = stopAtRef.current;
  if (stopAt === null || player.currentTime < stopAt) return false;
  stopAtRef.current = null;
  player.pause();
  player.currentTime = stopAt;
  return true;
}

export function LocalVideoPlayer({
  recording,
  recordingLabel,
  onAssociationChange,
  onPausedTimeChange,
  onControllerChange,
}: LocalVideoPlayerProps) {
  const inputId = useId();
  const scrubId = useId();
  const speedId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [video, setVideo] = useState<LocalVideo | null>(null);
  const [fileError, setFileError] = useState<'not_video' | 'unplayable' | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [confirmed, setConfirmed] = useState(false);
  // סוף ההפעלה החוזרת של מקטע, בשניות. כל פעולה ידנית בנגן מבטלת אותו.
  const stopAtRef = useRef<number | null>(null);

  // timeupdate מגיע בערך כל רבע שנייה; בזמן ניגון סוף המקטע נבדק בכל פריים, כדי שההפעלה
  // החוזרת לא תמשיך אל הדפדוף שאחריו.
  useEffect(() => {
    if (!isPlaying || typeof requestAnimationFrame !== 'function') return undefined;
    let frame = requestAnimationFrame(function tick() {
      const player = videoRef.current;
      if (player && stopAtRangeEnd(player, stopAtRef)) return;
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isPlaying]);

  // הכתובת הזמנית משוחררת כשהיא מוחלפת וכשהרכיב יורד מהמסך (מעבר קטע, יציאה, החלפת מחקר).
  useEffect(() => {
    if (video === null) return undefined;
    return () => {
      URL.revokeObjectURL(video.url);
    };
  }, [video]);

  const association: VideoAssociation = video === null ? 'none' : confirmed ? 'confirmed' : 'unconfirmed';
  useEffect(() => {
    onAssociationChange(association);
  }, [association, onAssociationChange]);

  const pausedTime = video === null || isPlaying || duration === null ? null : elapsed;
  useEffect(() => {
    onPausedTimeChange?.(pausedTime);
  }, [pausedTime, onPausedTimeChange]);

  const controllable = association === 'confirmed' && duration !== null;
  const controller = useMemo<VideoPlayerController | null>(() => {
    if (!controllable) return null;
    const place = (seconds: number) => {
      const player = videoRef.current;
      if (!player) return null;
      const target = Math.min(Math.max(seconds, 0), duration);
      player.currentTime = target;
      setElapsed(target);
      return player;
    };
    return {
      playRange: (startMs, endMs) => {
        const player = place(startMs / 1000);
        if (!player) return;
        stopAtRef.current = Math.min(endMs / 1000, duration);
        player.playbackRate = speed;
        void player.play().catch(() => {
          stopAtRef.current = null;
          setIsPlaying(false);
        });
      },
      seek: (ms) => {
        stopAtRef.current = null;
        const player = place(ms / 1000);
        player?.pause();
      },
    };
  }, [controllable, duration, speed]);
  useEffect(() => {
    onControllerChange?.(controller);
  }, [controller, onControllerChange]);
  useEffect(
    () => () => {
      onControllerChange?.(null);
    },
    [onControllerChange],
  );

  const resetPlayback = () => {
    stopAtRef.current = null;
    setDuration(null);
    setElapsed(0);
    setIsPlaying(false);
    setConfirmed(false);
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // מאפשר לבחור שוב את אותו הקובץ, ואינו משאיר את הבחירה בשדה.
    event.target.value = '';
    if (!file) return;
    resetPlayback();
    if (!file.type.startsWith('video/')) {
      setVideo(null);
      setFileError('not_video');
      return;
    }
    setFileError(null);
    setVideo({ url: URL.createObjectURL(file), name: file.name });
  };

  const removeVideo = () => {
    resetPlayback();
    setFileError(null);
    setVideo(null);
  };

  const element = () => videoRef.current;

  const togglePlay = () => {
    const player = element();
    if (!player) return;
    stopAtRef.current = null;
    if (player.paused) {
      player.playbackRate = speed;
      void player.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      player.pause();
    }
  };

  const seekTo = (seconds: number) => {
    const player = element();
    if (!player) return;
    stopAtRef.current = null;
    const limit = duration ?? Number.POSITIVE_INFINITY;
    const target = Math.min(Math.max(seconds, 0), limit);
    player.currentTime = target;
    setElapsed(target);
  };

  const recorded = recording.durationSeconds;
  const durationGap =
    duration !== null && recorded !== null ? Math.abs(duration - recorded) : null;
  const durationMismatch = durationGap !== null && durationGap > VIDEO_DURATION_TOLERANCE_SECONDS;

  return (
    <section aria-label="צפייה בווידאו מקומי" className="space-y-3 rounded-lg border border-line bg-surface p-3 md:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={inputId}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
        >
          <FilePlay size={16} aria-hidden="true" />
          {video === null ? 'בחירת קובץ וידאו מהמכשיר' : 'החלפת קובץ הווידאו'}
          <input
            id={inputId}
            type="file"
            accept="video/*"
            className="sr-only"
            onChange={handleFile}
          />
        </label>
        {video === null ? null : (
          <Button size="sm" variant="ghost" icon={<X size={15} aria-hidden="true" />} onClick={removeVideo}>
            הסרת הווידאו
          </Button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-ink-2">
        הקובץ נפתח בדפדפן זה בלבד. הוא אינו מועלה ואינו נשמר, ושם הקובץ אינו נשמר עם הסיווג.
        במעבר לקטע אחר או ביציאה מהמערכת הווידאו מוסר.
      </p>
      {fileError === 'not_video' ? (
        <p role="alert" className="text-sm text-danger-ink">
          הקובץ שנבחר אינו קובץ וידאו. יש לבחור את וידאו הסצנה של ההקלטה.
        </p>
      ) : null}

      {video === null ? null : (
        <>
          <p className="text-sm text-ink-2">
            קובץ שנבחר: <LtrText className="break-all text-ink">{video.name}</LtrText>
          </p>
          <div className="overflow-hidden rounded-md bg-navy-950">
            <video
              ref={videoRef}
              src={video.url}
              preload="metadata"
              playsInline
              className="mx-auto block max-h-[50vh] w-full"
              onLoadedMetadata={(event) => {
                const value = event.currentTarget.duration;
                setDuration(Number.isFinite(value) ? value : null);
                event.currentTarget.playbackRate = speed;
              }}
              onTimeUpdate={(event) => {
                const player = event.currentTarget;
                stopAtRangeEnd(player, stopAtRef);
                setElapsed(player.currentTime);
              }}
              onPlay={() => {
                setIsPlaying(true);
              }}
              onPause={() => {
                setIsPlaying(false);
              }}
              onEnded={() => {
                setIsPlaying(false);
              }}
              onError={() => {
                setFileError('unplayable');
              }}
            />
          </div>
          {fileError === 'unplayable' ? (
            <p role="alert" className="text-sm text-danger-ink">
              הדפדפן אינו מצליח לנגן את הקובץ שנבחר. אפשר לבחור קובץ אחר.
            </p>
          ) : null}

          {/* ציר הזמן של הנגן מתקדם משמאל לימין, כמו בכל נגן. */}
          <div dir="ltr" className="space-y-2">
            <input
              id={scrubId}
              type="range"
              min={0}
              max={duration ?? 0}
              step={0.1}
              value={Math.min(elapsed, duration ?? 0)}
              disabled={duration === null}
              aria-label="מיקום בווידאו"
              aria-valuetext={`${formatPlayerTime(elapsed)} מתוך ${duration === null ? 'משך לא ידוע' : formatPlayerTime(duration)}`}
              onChange={(event) => {
                seekTo(Number(event.target.value));
              }}
              className="block h-11 w-full cursor-pointer accent-[var(--color-teal-700)]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() => {
                  seekTo(elapsed - SEEK_STEP_SECONDS);
                }}
                icon={<RotateCcw size={15} aria-hidden="true" />}
                aria-label="5 שניות אחורה"
              >
                <span aria-hidden="true">−5</span>
              </Button>
              <Button
                variant="primary"
                className="min-w-24"
                onClick={togglePlay}
                icon={isPlaying ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              >
                {isPlaying ? 'השהיה' : 'הפעלה'}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  seekTo(elapsed + SEEK_STEP_SECONDS);
                }}
                icon={<RotateCw size={15} aria-hidden="true" />}
                aria-label="5 שניות קדימה"
              >
                <span aria-hidden="true">+5</span>
              </Button>
              <span className="ms-auto text-sm tabular-nums text-ink" role="timer" aria-label="הזמן בנגן">
                {formatPlayerTime(elapsed)} / {duration === null ? '–' : formatPlayerTime(duration)}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label htmlFor={speedId} className="text-sm text-ink">
              מהירות
            </label>
            <select
              id={speedId}
              value={speed}
              onChange={(event) => {
                const next = Number(event.target.value);
                setSpeed(next);
                const player = element();
                if (player) player.playbackRate = next;
              }}
              className="min-h-11 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
            >
              {SPEEDS.map((value) => (
                <option key={value} value={value}>
                  ×{value}
                </option>
              ))}
            </select>
            <p className="text-xs leading-relaxed text-ink-3">
              הזמן המוצג הוא זמן הנגן בדפדפן, מתחילת קובץ הווידאו. הוא אינו חותמת הזמן של משקפי
              המעקב ואינו מדויק לרמת פריים.
            </p>
          </div>

          <div className="text-sm">
            <p className="text-ink-2">
              משך הווידאו:{' '}
              <LtrText className="text-ink">{duration === null ? '–' : formatDuration(duration)}</LtrText>
              {' · '}
              משך ההקלטה שתועד:{' '}
              <LtrText className="text-ink">{recorded === null ? '–' : formatDuration(recorded)}</LtrText>
            </p>
            {durationMismatch ? (
              <p
                role="alert"
                className="mt-2 flex items-start gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-warning-ink"
              >
                <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  משך הווידאו שונה ממשך ההקלטה שתועד. ייתכן שנבחר קובץ של הקלטה אחרת. יש לבדוק
                  את הקובץ לפני אישור השיוך.
                </span>
              </p>
            ) : null}
          </div>

          <div className={cn('rounded-md border px-3 py-2', confirmed ? 'border-accent bg-accent-soft' : 'border-line')}>
            <CheckboxField checked={confirmed} onChange={setConfirmed}>
              אישרתי שהווידאו שנבחר הוא של ההקלטה <LtrText mono>{recording.id}</LtrText> (
              {recordingLabel})
            </CheckboxField>
          </div>
        </>
      )}
    </section>
  );
}
