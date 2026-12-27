import {
  CloudDownload,
  Eye,
  EyeOff,
  FilePlay,
  FolderCheck,
  Maximize,
  Minimize,
  Pause,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  RotateCw,
  StepBack,
  StepForward,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import { useSceneGaze } from '../../hooks/useSceneGaze';
import { useSceneVideos } from '../../hooks/useSceneVideos';
import type { Recording, SceneVideo, SceneVideoFailure } from '../../models';
import { toSceneVideoFailure, type RecordingView } from '../../repositories';
import { sceneGazeMismatch } from '../../services/sceneGaze';
import { VIDEO_DURATION_TOLERANCE_SECONDS, type SceneVideoMatch } from '../../services/sceneVideoBatch';
import { cn } from '../../utils/cn';
import { formatDuration, formatNumber } from '../../utils/format';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { SceneGazeLayer } from './SceneGazeLayer';
import { SCENE_GAZE_MISMATCH_LABELS, SCENE_GAZE_PROBLEM_LABELS, SCENE_VIDEO_FAILURE_LABELS } from '../../utils/labels';

const SEEK_STEP_SECONDS = 5;
/**
 * צעד פריים: משך פריים נומינלי של מצלמת הסצנה של Neon, שמצלמת ב-30 Hz לפי התיעוד הרשמי
 * (https://docs.pupil-labs.com/neon/data-collection/data-streams/). הדפדפן מציג את הפריים
 * הקרוב לזמן המבוקש; הצעד אינו מבטיח דיוק לרמת פריים.
 */
const FRAME_STEP_SECONDS = 1 / 30;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * מצב השיוך של הווידאו להקלטה. `none` – לא נבחר וידאו; `unconfirmed` – נבחר ידנית וטרם
 * אושר; `confirmed` – אושר ידנית; `verified` – נטען מתיקיית הייצוא או מהעותק הפרטי, ששם
 * `info.json` נושא את מזהה ה-Pupil Cloud של ההקלטה, והמשכים תואמים.
 */
export type VideoAssociation = 'none' | 'unconfirmed' | 'confirmed' | 'verified';

/** האם מותר לקשר את הנגן לקטע: לקלוט ממנו זמן ולשמור לצדו. */
export function isAssociated(association: VideoAssociation): boolean {
  return association === 'confirmed' || association === 'verified';
}

const ASSOCIATION_LABELS: Record<Exclude<VideoAssociation, 'none'>, string> = {
  verified: 'שיוך מאומת לפי info.json',
  confirmed: 'השיוך אושר ידנית',
  unconfirmed: 'השיוך טרם אושר',
};

const ASSOCIATION_TONES: Record<Exclude<VideoAssociation, 'none'>, BadgeTone> = {
  verified: 'success',
  confirmed: 'accent',
  unconfirmed: 'warning',
};

/**
 * שליטה בנגן מרכיב אחר (ציר הכפולות). זמינה רק כשנבחר וידאו, משכו נטען והשיוך שלו
 * להקלטה אושר או אומת. הזמנים באלפיות שנייה מתחילת קובץ הווידאו.
 */
export interface VideoPlayerController {
  /** מנגן מתחילת הקטע ועוצר בסופו – להפעלה חוזרת של מקטע. */
  playRange: (startMs: number, endMs: number) => void;
  /** מעביר את הנגן לזמן מסוים ומשהה אותו. */
  seek: (ms: number) => void;
}

/** זמן בנגן בפורמט דקות:שניות.אלפיות. זמן הנגן, לא חותמת הזמן של מכשיר המעקב. */
export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '–';
  const ms = Math.round(seconds * 1000);
  const minutes = Math.floor(ms / 60_000);
  const rest = (ms % 60_000) / 1000;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(3).padStart(6, '0')}`;
}

/** למה אין וידאו מתיקיית הייצוא לקטע שמוצג, כשנבחרה תיקייה. */
export type BatchHint = 'no_cloud_id' | 'not_in_batch';

type ChosenVideo =
  | {
      file: File;
      /** שם הקובץ, להצגה בלבד בזמן הצפייה. אינו נשמר ואינו נשלח. */
      name: string;
      origin: 'batch' | 'manual';
    }
  | {
      /** העותק הפרטי של המחקר (שלב 18F). הכתובת זמנית ומוחזקת כאן בלבד. */
      origin: 'stored';
      video: SceneVideo;
      url: string;
      issuedAt: number;
    }
  | {
      /** ההקלטה כפי שנפתחה מ-Pupil Cloud, בזיכרון בלבד (שלב 19B). */
      origin: 'cloud';
      file: Blob;
      view: RecordingView;
    };

/** המצב של הנגן ברגע זה, למי שמציג נתונים לצדו. */
export interface PlayerClock {
  seconds: number;
  isPlaying: boolean;
  /** `null` – אורך הווידאו טרם ידוע. */
  duration: number | null;
  /** הזמן המדויק בזמן ניגון, בין עדכון לעדכון. */
  read: () => number;
  /** הווידאו שבזיכרון. `null` – הוא מוזרם מהמאגר, ואי אפשר לקרוא ממנו פריימים. */
  file: Blob | null;
}

/** כתובת שהונפקה לפני פחות מכך ואינה מתנגנת היא תקלה, ולא כתובת שפגה. */
const URL_RENEWAL_AGE_MS = 60_000;

interface LocalVideoPlayerProps {
  recording: Recording;
  /** תיאור ההקלטה, למשל "נבדק 027 · מפגש 2, קטע 3 מתוך 5". */
  recordingLabel: string;
  /** וידאו מתיקיית הייצוא ששויך לקטע לפי `info.json`. נקרא בטעינת הנגן. */
  batchMatch?: SceneVideoMatch<File> | null;
  /** נבחרה תיקייה ואין בה וידאו לקטע זה. */
  batchHint?: BatchHint | null;
  /** מקור אחד בלבד, בלי בחירת קובץ: העותק הפרטי, או ההקלטה שנפתחה מ-Pupil Cloud. */
  only?: 'stored' | 'cloud';
  /** שעון הנגן. `null` – אין וידאו ששיוכו להקלטה אושר או אומת. */
  onClockChange?: (clock: PlayerClock | null) => void;
  onAssociationChange?: (association: VideoAssociation, recordingId: string) => void;
  /**
   * זמן הנגן בשניות כשהווידאו מושהה, לקליטה בתצפית ובציר הכפולות. `null` – אין וידאו,
   * הווידאו מתנגן או שמשכו טרם נטען. זמן הנגן בלבד: לא חותמת זמן של משקפי המעקב.
   */
  onPausedTimeChange?: (seconds: number | null, recordingId: string) => void;
  /** מקבל את השליטה בנגן כשהיא זמינה, ו-`null` כשאינה זמינה. */
  onControllerChange?: (controller: VideoPlayerController | null, recordingId: string) => void;
}

/** עוצר הפעלה חוזרת שהגיעה לסוף המקטע ומעמיד את הנגן בדיוק על הסוף. */
function stopAtRangeEnd(player: HTMLVideoElement, stopAtRef: { current: number | null }): boolean {
  const stopAt = stopAtRef.current;
  if (stopAt === null || player.currentTime < stopAt) return false;
  stopAtRef.current = null;
  player.pause();
  player.currentTime = stopAt;
  return true;
}

function initialChoice(match: SceneVideoMatch<File> | null | undefined, view: RecordingView | null): ChosenVideo | null {
  if (view !== null) return { origin: 'cloud', file: view.video, view };
  const only = match?.videos.length === 1 ? match.videos[0] : undefined;
  return only ? { file: only.handle, name: only.name, origin: 'batch' } : null;
}

function fullscreenAvailable(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.fullscreenEnabled === true &&
    typeof HTMLElement.prototype.requestFullscreen === 'function'
  );
}

/**
 * צפייה בווידאו סצנה מהמכשיר: קובץ שנבחר ידנית, או הקובץ מתיקיית הייצוא שנבחרה, ששויך
 * לקטע לפי מזהה ההקלטה שב-`info.json`. הקובץ נקרא בזיכרון הדפדפן בלבד דרך כתובת `blob:`
 * זמנית: הוא אינו מועלה, אינו נשמר, ושמו, נתיבו וכתובתו אינם נכללים בשום שמירה. הכתובת
 * משוחררת במעבר לקטע אחר, בהחלפת הקובץ או הסרתו, ביציאה מהמערכת, בהחלפת מחקר ובסגירת
 * הרכיב. אין כאן גישה ל-Pupil Cloud.
 *
 * החל משלב 18F אפשר לצפות גם בעותק הפרטי של ההקלטה, אם נשמר: הווידאו מוזרם מהאחסון
 * הפרטי של המחקר בכתובת זמנית ואינו נשמר במחשב.
 */
export function LocalVideoPlayer({
  recording,
  recordingLabel,
  batchMatch = null,
  batchHint = null,
  only,
  onClockChange,
  onAssociationChange,
  onPausedTimeChange,
  onControllerChange,
}: LocalVideoPlayerProps) {
  const inputId = useId();
  const scrubId = useId();
  const speedId = useId();
  const sectionId = useId();
  const shortcutsId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const recordingId = recording.id;
  const { viewOf } = useRecordingViews();
  const cloudView = only === 'stored' ? null : viewOf(recordingId);
  const [chosen, setChosen] = useState<ChosenVideo | null>(() => (only === 'stored' ? null : initialChoice(batchMatch, cloudView)));
  const [fileError, setFileError] = useState<'not_video' | 'unplayable' | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [confirmed, setConfirmed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // נגן מוצמד נשאר בראש המסך בזמן הגלילה לטפסים שמתחתיו, בגודל מוקטן.
  const [pinned, setPinned] = useState(false);
  const canFullscreen = fullscreenAvailable();
  // סוף ההפעלה החוזרת של מקטע, בשניות. כל פעולה ידנית בנגן מבטלת אותו.
  const stopAtRef = useRef<number | null>(null);
  const { videoOf, playbackUrl, enabled: storageEnabled } = useSceneVideos();
  const ownCopy = videoOf(recordingId);
  const storedVideo = storageEnabled && ownCopy?.status === 'stored' ? ownCopy : null;
  const [storedLoad, setStoredLoad] = useState<{ busy: boolean; failure: SceneVideoFailure | null }>({ busy: false, failure: null });
  // המקום שבו להמשיך אחרי חידוש כתובת שפגה.
  const resumeRef = useRef<{ seconds: number; play: boolean } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const gaze = useSceneGaze(recording, chosen?.origin === 'cloud' ? chosen.view : null);
  // בהקלטה שנפתחה מ-Pupil Cloud המבט הגיע עם הווידאו, ולכן הוא מוצג מיד.
  const [showGaze, setShowGaze] = useState(chosen?.origin === 'cloud' && gaze.available);
  const loadGaze = gaze.load;
  const showsAtOnce = useRef(showGaze);
  useEffect(() => {
    if (showsAtOnce.current) loadGaze();
    showsAtOnce.current = false;
  }, [loadGaze]);
  const [frameSize, setFrameSize] = useState<{ widthPx: number; heightPx: number } | null>(null);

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

  // הכתובת הזמנית נוצרת לקובץ שנבחר ומוצמדת לנגן ישירות, ומשוחררת כשהקובץ מוחלף או
  // מוסר וכשהרכיב יורד מהמסך (מעבר קטע, יציאה, החלפת מחקר). כתובת של העותק הפרטי אינה
  // `blob:`: היא מוסרת מהנגן, והדפדפן מפסיק לקרוא ממנה.
  useEffect(() => {
    const player = videoRef.current;
    if (chosen === null || player === null) return undefined;
    if (chosen.origin === 'stored') {
      player.src = chosen.url;
      return () => {
        player.removeAttribute('src');
        player.load();
      };
    }
    const url = URL.createObjectURL(chosen.file);
    player.src = url;
    return () => {
      player.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [chosen]);

  // מסך מלא: המצב עוקב אחרי הדפדפן, ויציאה מהרכיב יוצאת גם ממסך מלא.
  const hasVideo = chosen !== null;
  useEffect(() => {
    const stage = stageRef.current;
    if (!hasVideo || stage === null) return undefined;
    const onChange = () => {
      setFullscreen(document.fullscreenElement === stage);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement === stage && typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, [hasVideo]);

  const recorded = recording.durationSeconds;
  const durationGap = duration !== null && recorded !== null ? Math.abs(duration - recorded) : null;
  const durationMismatch = durationGap !== null && durationGap > VIDEO_DURATION_TOLERANCE_SECONDS;
  const fromBatch = chosen?.origin === 'batch';
  const fromStorage = chosen?.origin === 'stored';
  const fromCloud = chosen?.origin === 'cloud';
  const infoDuration = fromCloud ? chosen.view.infoDurationSeconds : null;
  const infoMismatch =
    (fromBatch && batchMatch?.durationMismatch === true) ||
    (infoDuration !== null && recorded !== null && Math.abs(infoDuration - recorded) > VIDEO_DURATION_TOLERANCE_SECONDS);

  const association: VideoAssociation =
    chosen === null
      ? 'none'
      : (fromBatch || fromStorage || fromCloud) && !infoMismatch && !durationMismatch
        ? 'verified'
        : confirmed
          ? 'confirmed'
          : 'unconfirmed';
  useEffect(() => {
    onAssociationChange?.(association, recordingId);
  }, [association, onAssociationChange, recordingId]);

  const pausedTime = chosen === null || isPlaying || duration === null ? null : elapsed;
  useEffect(() => {
    onPausedTimeChange?.(pausedTime, recordingId);
  }, [pausedTime, onPausedTimeChange, recordingId]);

  const controllable = isAssociated(association) && duration !== null;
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
    onControllerChange?.(controller, recordingId);
  }, [controller, onControllerChange, recordingId]);
  useEffect(
    () => () => {
      onControllerChange?.(null, recordingId);
    },
    [onControllerChange, recordingId],
  );

  const playedFile = chosen === null || chosen.origin === 'stored' ? null : chosen.file;
  useEffect(() => {
    onClockChange?.(
      controllable ? { seconds: elapsed, isPlaying, duration, read: () => videoRef.current?.currentTime ?? elapsed, file: playedFile } : null,
    );
  }, [controllable, duration, elapsed, isPlaying, onClockChange, playedFile]);
  useEffect(
    () => () => {
      onClockChange?.(null);
    },
    [onClockChange],
  );

  const resetPlayback = () => {
    stopAtRef.current = null;
    setDuration(null);
    setElapsed(0);
    setIsPlaying(false);
    setConfirmed(false);
  };

  const choose = (next: ChosenVideo | null) => {
    resetPlayback();
    setFileError(null);
    resumeRef.current = null;
    setChosen(next);
  };

  // כתובת חדשה לכל צפייה. `resume` – חידוש של כתובת שפגה, בלי לאפס את הנגן.
  const openStored = (video: SceneVideo, resume: { seconds: number; play: boolean } | null) => {
    setStoredLoad({ busy: true, failure: null });
    void playbackUrl(video).then(
      (url) => {
        if (!mountedRef.current) return;
        setStoredLoad({ busy: false, failure: null });
        const next: ChosenVideo = { origin: 'stored', video, url, issuedAt: Date.now() };
        if (resume === null) {
          choose(next);
        } else {
          resumeRef.current = resume;
          setFileError(null);
          setChosen(next);
        }
      },
      (error: unknown) => {
        if (mountedRef.current) setStoredLoad({ busy: false, failure: toSceneVideoFailure(error) });
      },
    );
  };
  const openStoredRef = useRef(openStored);
  useEffect(() => {
    openStoredRef.current = openStored;
  });
  const autoOpen = only === 'stored' ? storedVideo : null;
  const autoOpenId = autoOpen?.id ?? null;
  useEffect(() => {
    if (autoOpen !== null) openStoredRef.current(autoOpen, null);
    // נפתח פעם אחת לכל עותק; רענון של המרשם אינו פותח אותו מחדש.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenId]);

  const mismatch =
    gaze.track !== null && frameSize !== null && duration !== null
      ? sceneGazeMismatch(gaze.track, { ...frameSize, durationSeconds: duration })
      : null;
  const gazeVisible = showGaze && gaze.track !== null && mismatch === null && isAssociated(association);

  const toggleGaze = () => {
    if (!showGaze) gaze.load();
    setShowGaze((value) => !value);
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // מאפשר לבחור שוב את אותו הקובץ, ואינו משאיר את הבחירה בשדה.
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      choose(null);
      setFileError('not_video');
      return;
    }
    choose({ file, name: file.name, origin: 'manual' });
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

  const stepFrame = (direction: 1 | -1) => {
    const player = element();
    if (!player) return;
    if (!player.paused) player.pause();
    seekTo(player.currentTime + direction * FRAME_STEP_SECONDS);
  };

  const toggleFullscreen = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void stage.requestFullscreen().catch(() => undefined);
    }
  };

  // קיצורי מקלדת כשהמיקוד בנגן. לפי מיקום המקש ולא לפי האות, כך שהם פועלים גם בפריסה
  // העברית. אינם פועלים בתוך תיבת בחירה או שדה טקסט.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || duration === null) return;
    const target = event.target;
    if (
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type !== 'range')
    ) {
      return;
    }
    const actions: Record<string, () => void> = {
      KeyK: togglePlay,
      KeyJ: () => {
        seekTo(elapsed - SEEK_STEP_SECONDS);
      },
      KeyL: () => {
        seekTo(elapsed + SEEK_STEP_SECONDS);
      },
      Comma: () => {
        stepFrame(-1);
      },
      Period: () => {
        stepFrame(1);
      },
    };
    const action = actions[event.code];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const batchVideos = batchMatch?.videos ?? [];
  const batchSelectable = batchVideos.length > 0;
  const elapsedMs = Math.round(elapsed * 1000);
  // ההצמדה חלה רק כשיש וידאו: בלעדיו אין נגן להצמיד, ובחירת הקובץ חייבת להיות זמינה.
  const isPinned = pinned && chosen !== null;

  return (
    <section
      aria-label="צפייה בווידאו מקומי"
      className={cn(
        'space-y-3 rounded-lg border border-line bg-surface p-3 md:p-4',
        isPinned && 'sticky top-16 z-20 max-h-[calc(100dvh-5rem)] overflow-y-auto shadow-overlay',
      )}
    >
      {/* בנגן מוצמד רק הנגן ופקדיו גלויים; כדי להחליף קובץ מבטלים את ההצמדה. */}
      <div className={cn('flex flex-wrap items-center gap-3', (isPinned || only !== undefined) && 'hidden')}>
        {storedVideo !== null && !fromStorage ? (
          <Button
            variant="primary"
            disabled={storedLoad.busy}
            icon={<CloudDownload size={16} aria-hidden="true" />}
            onClick={() => {
              openStored(storedVideo, null);
            }}
          >
            {storedLoad.busy ? 'פותח את הווידאו…' : 'צפייה בעותק השמור'}
          </Button>
        ) : null}
        <label
          htmlFor={inputId}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
        >
          <FilePlay size={16} aria-hidden="true" />
          {chosen === null || fromStorage || fromCloud ? 'בחירת קובץ וידאו מהמכשיר' : 'החלפת קובץ הווידאו'}
          <input id={inputId} type="file" accept="video/*" className="sr-only" onChange={handleFile} />
        </label>
        {cloudView !== null && !fromCloud ? (
          <Button
            icon={<CloudDownload size={16} aria-hidden="true" />}
            onClick={() => {
              choose(initialChoice(null, cloudView));
            }}
          >
            חזרה לווידאו מ-Pupil Cloud
          </Button>
        ) : null}
        {batchVideos.length === 1 && chosen?.origin !== 'batch' ? (
          <Button
            icon={<FolderCheck size={16} aria-hidden="true" />}
            onClick={() => {
              choose(initialChoice(batchMatch, null));
            }}
          >
            טעינת הווידאו מתיקיית הייצוא
          </Button>
        ) : null}
        {chosen === null ? null : (
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={15} aria-hidden="true" />}
            onClick={() => {
              choose(null);
            }}
          >
            הסרת הווידאו
          </Button>
        )}
      </div>
      {storedLoad.failure === null ? null : (
        <p role="alert" className="text-sm text-danger-ink">
          {SCENE_VIDEO_FAILURE_LABELS[storedLoad.failure]}
        </p>
      )}
      {fromStorage && !isPinned ? (
        <p className="text-xs leading-relaxed text-ink-2">
          הווידאו מוזרם מהאחסון הפרטי של המחקר ואינו נשמר במחשב. ההקלטה המקורית נשארת ב-Pupil Cloud.
        </p>
      ) : null}
      {fromCloud && !isPinned ? (
        <p className="text-xs leading-relaxed text-ink-2">
          הווידאו הועבר מ-Pupil Cloud לצפייה בביקור זה בלבד. לא נשמר ממנו עותק במערכת, והוא מוסר ביציאה או
          בטעינה מחדש.
        </p>
      ) : null}
      {isPinned || only !== undefined || fromStorage || fromCloud ? null : (
        <p className="text-xs leading-relaxed text-ink-2">
          הקובץ נפתח בדפדפן זה בלבד. הוא אינו מועלה ואינו נשמר, ושם הקובץ אינו נשמר עם הסיווג.
          במעבר לקטע אחר או ביציאה מהמערכת הווידאו מוסר.
        </p>
      )}

      {batchVideos.length > 1 && !isPinned ? (
        <div className="space-y-1.5 rounded-md border border-line px-3 py-2">
          <label htmlFor={sectionId} className="block text-sm font-medium text-ink">
            וידאו המקטע מתיקיית הייצוא
          </label>
          <p className="text-xs text-ink-2">
            בתיקייה של הקלטה זו {formatNumber(batchVideos.length)} קובצי וידאו סצנה (מקטעים). יש לבחור את
            הקובץ. מקטע שמשכו שונה ממשך ההקלטה דורש אישור ידני של השיוך.
          </p>
          <select
            id={sectionId}
            value={chosen?.origin === 'batch' ? chosen.name : ''}
            onChange={(event) => {
              const video = batchVideos.find((candidate) => candidate.name === event.target.value);
              choose(video ? { file: video.handle, name: video.name, origin: 'batch' } : null);
            }}
            className="min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
          >
            <option value="">בחירת מקטע…</option>
            {batchVideos.map((video) => (
              <option key={video.name} value={video.name}>
                {video.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {chosen === null && batchHint !== null && !batchSelectable ? (
        <p className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
          {batchHint === 'no_cloud_id'
            ? 'לקטע זה לא נשמר מזהה Pupil Cloud, ולכן אין דרך לאמת וידאו מתיקיית הייצוא. אפשר לבחור קובץ ידנית ולאשר את השיוך.'
            : 'בתיקייה שנבחרה אין וידאו סצנה שקובץ ה-info.json שלו מצביע על קטע זה. אפשר לבחור קובץ ידנית ולאשר את השיוך.'}
        </p>
      ) : null}

      {fileError === 'not_video' ? (
        <p role="alert" className="text-sm text-danger-ink">
          הקובץ שנבחר אינו קובץ וידאו. יש לבחור את וידאו הסצנה של ההקלטה.
        </p>
      ) : null}

      {chosen === null ? null : (
        <>
          <div
            ref={stageRef}
            role="group"
            aria-label={`נגן הווידאו של ${recordingLabel}`}
            aria-describedby={shortcutsId}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            className={cn(
              'space-y-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              fullscreen && 'flex flex-col justify-center overflow-auto bg-surface p-4',
            )}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-navy-950 px-3 py-2 text-sm text-navy-50">
              <span className="font-medium">מוצג כעת: {recordingLabel}</span>
              <LtrText mono className="text-xs opacity-80">
                {recording.id}
              </LtrText>
              <Badge tone={ASSOCIATION_TONES[association === 'none' ? 'unconfirmed' : association]}>
                {ASSOCIATION_LABELS[association === 'none' ? 'unconfirmed' : association]}
              </Badge>
            </div>
            <div className="relative overflow-hidden rounded-md bg-navy-950">
              <video
                ref={videoRef}
                preload="metadata"
                playsInline
                className={cn(
                  'mx-auto block w-full',
                  fullscreen ? 'max-h-[calc(100dvh-12rem)]' : isPinned ? 'max-h-[24vh]' : 'max-h-[50vh]',
                )}
                onLoadedMetadata={(event) => {
                  const value = event.currentTarget.duration;
                  setDuration(Number.isFinite(value) ? value : null);
                  event.currentTarget.playbackRate = speed;
                  setFrameSize({ widthPx: event.currentTarget.videoWidth, heightPx: event.currentTarget.videoHeight });
                  const resume = resumeRef.current;
                  resumeRef.current = null;
                  if (resume === null) return;
                  event.currentTarget.currentTime = resume.seconds;
                  if (resume.play) void event.currentTarget.play().catch(() => undefined);
                }}
                onTimeUpdate={(event) => {
                  const player = event.currentTarget;
                  stopAtRangeEnd(player, stopAtRef);
                  setElapsed(player.currentTime);
                }}
                onSeeked={(event) => {
                  setElapsed(event.currentTarget.currentTime);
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
                  if (chosen.origin === 'stored' && Date.now() - chosen.issuedAt > URL_RENEWAL_AGE_MS) {
                    openStored(chosen.video, { seconds: elapsed, play: isPlaying });
                    return;
                  }
                  setFileError('unplayable');
                }}
              />
              {gazeVisible && gaze.track !== null ? (
                <SceneGazeLayer track={gaze.track} videoRef={videoRef} isPlaying={isPlaying} elapsed={elapsed} />
              ) : null}
            </div>

            {/* ציר הזמן של הנגן מתקדם משמאל לימין, כמו בכל נגן. */}
            <div dir="ltr" className="space-y-2">
              <input
                id={scrubId}
                type="range"
                min={0}
                max={duration ?? 0}
                step={0.001}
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
                  onClick={() => {
                    seekTo(elapsed - SEEK_STEP_SECONDS);
                  }}
                  disabled={duration === null}
                  icon={<RotateCcw size={16} aria-hidden="true" />}
                  aria-label="5 שניות אחורה"
                >
                  <span aria-hidden="true">−5</span>
                </Button>
                <Button
                  onClick={() => {
                    stepFrame(-1);
                  }}
                  disabled={duration === null}
                  icon={<StepBack size={16} aria-hidden="true" />}
                  aria-label="פריים אחורה"
                />
                <Button
                  variant="primary"
                  className="min-w-28"
                  onClick={togglePlay}
                  icon={isPlaying ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                >
                  {isPlaying ? 'השהיה' : 'הפעלה'}
                </Button>
                <Button
                  onClick={() => {
                    stepFrame(1);
                  }}
                  disabled={duration === null}
                  icon={<StepForward size={16} aria-hidden="true" />}
                  aria-label="פריים קדימה"
                />
                <Button
                  onClick={() => {
                    seekTo(elapsed + SEEK_STEP_SECONDS);
                  }}
                  disabled={duration === null}
                  icon={<RotateCw size={16} aria-hidden="true" />}
                  aria-label="5 שניות קדימה"
                >
                  <span aria-hidden="true">+5</span>
                </Button>
                {fullscreen ? null : (
                  <Button
                    variant="ghost"
                    aria-pressed={isPinned}
                    onClick={() => {
                      setPinned((value) => !value);
                    }}
                    icon={isPinned ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
                  >
                    {isPinned ? 'ביטול ההצמדה' : 'הצמדת הנגן'}
                  </Button>
                )}
                {gaze.available ? (
                  <Button
                    variant="ghost"
                    aria-pressed={showGaze}
                    disabled={!isAssociated(association)}
                    onClick={toggleGaze}
                    icon={showGaze ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  >
                    {showGaze ? 'הסתרת המבט' : 'הצגת המבט'}
                  </Button>
                ) : null}
                {canFullscreen ? (
                  <Button
                    variant="ghost"
                    onClick={toggleFullscreen}
                    icon={fullscreen ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
                    aria-label={fullscreen ? 'יציאה ממסך מלא' : 'מסך מלא'}
                  />
                ) : null}
                {/* המהירות בשורת הפקדים, כדי שהנגן המוצמד יישאר נמוך. */}
                <span className="inline-flex items-center gap-2" dir="rtl">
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
                </span>
                <span className="ms-auto flex flex-col items-end text-sm tabular-nums text-ink">
                  <span role="timer" aria-label="הזמן בנגן">
                    {formatPlayerTime(elapsed)} / {duration === null ? '–' : formatPlayerTime(duration)}
                  </span>
                  <span className="text-xs text-ink-2" aria-label="זמן הנגן באלפיות שנייה">
                    {formatNumber(elapsedMs)} ms
                  </span>
                </span>
              </div>
            </div>
            <div>
              <p id={shortcutsId} className={cn('text-xs leading-relaxed text-ink-3', isPinned && 'sr-only')}>
                קיצורי מקלדת כשהמיקוד בנגן: <kbd>K</kbd> הפעלה והשהיה, <kbd>J</kbd> / <kbd>L</kbd> חמש
                שניות, <kbd>,</kbd> / <kbd>.</kbd> פריים.
              </p>
            </div>
          </div>
          {showGaze ? (
            <div role="status" className={cn('text-xs leading-relaxed text-ink-2', isPinned && 'sr-only')}>
              {gaze.status === 'loading' ? 'קורא את נתוני המבט…' : null}
              {gaze.problem === null ? null : (
                <p className="text-warning-ink">{SCENE_GAZE_PROBLEM_LABELS[gaze.problem]}</p>
              )}
              {mismatch === null ? null : <p className="text-warning-ink">{SCENE_GAZE_MISMATCH_LABELS[mismatch]}</p>}
              {gazeVisible ? (
                <p>
                  צלב – נקודת המבט ברגע המוצג; עיגול – הקיבוע שהרגע נמצא בתוכו. כשאין סימון, אין דגימה ברגע זה.
                  להמחשה בלבד: ההתאמה בין זמן הווידאו לזמן המשקפיים טרם אומתה, ודבר מהמוצג אינו נכנס למדידה.
                </p>
              ) : null}
            </div>
          ) : null}
          {fileError === 'unplayable' ? (
            <p role="alert" className="text-sm text-danger-ink">
              {fromCloud
                ? 'הדפדפן אינו מצליח לנגן את הווידאו של ההקלטה.'
                : 'הדפדפן אינו מצליח לנגן את הקובץ שנבחר. אפשר לבחור קובץ אחר.'}
            </p>
          ) : null}
          <p className={cn('text-xs leading-relaxed text-ink-3', isPinned && 'sr-only')}>
            הזמן המוצג הוא זמן הנגן בדפדפן, מתחילת קובץ הווידאו. הוא אינו חותמת הזמן של משקפי
            המעקב ואינו מדויק לרמת פריים. צעד פריים הוא 1/30 שנייה, קצב מצלמת הסצנה לפי התיעוד.
          </p>

          <div className="space-y-2 text-sm">
            {/* פרטי הקובץ נשארים לקוראי מסך גם בנגן מוצמד; אזהרת המשך נשארת גלויה תמיד. */}
            <p className={cn('text-ink-2', isPinned && 'sr-only')}>
              {chosen.origin === 'stored' ? (
                'מקור: העותק הפרטי של המחקר'
              ) : chosen.origin === 'cloud' ? (
                'מקור: Pupil Cloud, בלי עותק שמור'
              ) : (
                <>
                  קובץ: <LtrText className="break-all whitespace-normal text-ink">{chosen.name}</LtrText>
                  {fromBatch ? ' · נטען מתיקיית הייצוא שנבחרה' : ' · נבחר ידנית'}
                </>
              )}
            </p>
            <p className={cn('text-ink-2', isPinned && 'sr-only')}>
              משך הווידאו:{' '}
              <LtrText className="text-ink">{duration === null ? '–' : formatDuration(duration)}</LtrText>
              {' · '}
              משך ההקלטה שתועד:{' '}
              <LtrText className="text-ink">{recorded === null ? '–' : formatDuration(recorded)}</LtrText>
              {fromBatch && batchMatch !== null && batchMatch.infoDurationSeconds !== null ? (
                <>
                  {' · '}
                  המשך ב-info.json:{' '}
                  <LtrText className="text-ink">{formatDuration(batchMatch.infoDurationSeconds)}</LtrText>
                </>
              ) : null}
            </p>
            {fromBatch && association === 'verified' ? (
              <p className={cn('text-ink-2', isPinned && 'sr-only')}>
                השיוך אומת לפי התוכן: מזהה ההקלטה בקובץ info.json שבתיקיית הווידאו זהה למזהה ה-Pupil
                Cloud של הקטע, והמשכים תואמים. אם הווידאו אינו של הקטע, יש להסירו ולבחור קובץ ידנית.
              </p>
            ) : null}
            {durationMismatch || infoMismatch ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-warning-ink"
              >
                <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {infoMismatch
                    ? 'המשך הרשום בקובץ info.json שונה ממשך ההקלטה שתועד.'
                    : 'משך הווידאו שונה ממשך ההקלטה שתועד.'}{' '}
                  ייתכן שנבחר קובץ של הקלטה אחרת. יש לבדוק את הקובץ לפני אישור השיוך.
                </span>
              </p>
            ) : null}
          </div>

          {association === 'verified' ? null : (
            <div className={cn('rounded-md border px-3 py-2', confirmed ? 'border-accent bg-accent-soft' : 'border-line')}>
              <CheckboxField checked={confirmed} onChange={setConfirmed}>
                אישרתי שהווידאו שנבחר הוא של ההקלטה <LtrText mono>{recording.id}</LtrText> ({recordingLabel})
              </CheckboxField>
            </div>
          )}
        </>
      )}
    </section>
  );
}
