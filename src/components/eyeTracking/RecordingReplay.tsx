import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useMappedGaze } from '../../hooks/useMappedGaze';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import { useSceneStart } from '../../hooks/useSceneStart';
import type { Recording } from '../../models';
import { SCENE_SPAN_TOLERANCE_MS } from '../../services/sceneGaze';
import { atSeconds, mappedGazeAt, replayMoment, trackAt, type ReplayRecording } from '../../services/spreadReplay';
import { imageDataUrl } from '../../utils/dataUrl';
import { formatCount, formatNumber } from '../../utils/format';
import { LOCAL_GAZE_CATEGORY_LABELS } from '../../utils/labels';
import { FixationCanvas } from '../analysis/FixationCanvas';
import { CloudVideoControl } from '../recordings/CloudVideoControl';
import { LocalVideoPlayer, type PlayerClock } from '../recordings/LocalVideoPlayer';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const secondsBetween = (from: bigint, to: bigint) => Number(to - from) / 1e9;

/** זמן הנגן, בקצב של התצוגה בזמן ניגון ולא רק בעדכוני הנגן (כארבעה בשנייה). */
function useLiveSeconds(clock: PlayerClock | null): number {
  const [live, setLive] = useState(0);
  const isPlaying = clock?.isPlaying === true;
  const read = clock?.read;
  useEffect(() => {
    if (!isPlaying || read === undefined) return;
    let frame = requestAnimationFrame(function step() {
      setLive(read());
      frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isPlaying, read]);
  return isPlaying ? live : (clock?.seconds ?? 0);
}

interface RecordingReplayProps {
  replay: ReplayRecording;
  recording: Recording;
}

export function RecordingReplay({ replay, recording }: RecordingReplayProps) {
  const { viewOf } = useRecordingViews();
  const [clock, setClock] = useState<PlayerClock | null>(null);
  const [ownSeconds, setOwnSeconds] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [groupId, setGroupId] = useState('');
  const [showRegions, setShowRegions] = useState(false);
  const [showGaze, setShowGaze] = useState(true);
  const scene = useSceneStart(recording, clock !== null);
  const gaze = useMappedGaze(replay);
  const videoSeconds = useLiveSeconds(clock);

  const spanMs = scene.timestamps === null ? null : Number(scene.timestamps.lastNs - scene.timestamps.firstNs) / 1e6;
  const duration = clock?.duration ?? null;
  const differs = spanMs !== null && duration !== null && Math.abs(spanMs - duration * 1000) > SCENE_SPAN_TOLERANCE_MS;
  // הווידאו מוביל רק כשידוע מתי צולם הפריים הראשון שלו. אחרת לתצוגת הספר יש שעון משלה.
  const zeroNs = clock === null || differs || duration === null ? null : (scene.timestamps?.firstNs ?? null);
  const isLinked = zeroNs !== null;
  const lastSeconds = secondsBetween(replay.firstNs, replay.lastNs);
  const atNs = isLinked ? atSeconds(zeroNs, videoSeconds) : atSeconds(replay.firstNs, ownSeconds);

  const isOwnPlaying = isPlaying && !isLinked;
  useEffect(() => {
    if (!isOwnPlaying) return;
    let previous: number | null = null;
    let frame = requestAnimationFrame(function step(now) {
      const passed = previous === null ? 0 : (now - previous) / 1000;
      previous = now;
      setOwnSeconds((current) => Math.min(lastSeconds, current + passed));
      frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isOwnPlaying, lastSeconds]);
  const isAtEnd = ownSeconds >= lastSeconds;

  const starts = useMemo(
    () =>
      replay.tracks
        .flatMap((track) => track.points.map((entry) => secondsBetween(replay.firstNs, entry.startNs)))
        .sort((a, b) => a - b),
    [replay],
  );
  const jump = (to: number | undefined) => {
    if (to === undefined) return;
    setIsPlaying(false);
    setOwnSeconds(to);
  };

  const automatic = trackAt(replay.tracks, atNs);
  const track = replay.tracks.find((entry) => entry.groupId === groupId) ?? automatic.track;
  const picture = track?.view.picture;
  const dataUrl = useMemo(
    () => (picture?.bytes == null ? null : imageDataUrl(picture.bytes, picture.format === 'png' ? 'image/png' : 'image/jpeg')),
    [picture],
  );
  if (track === null) return null;
  const { points, current } = replayMoment(track, atNs);
  const samples = gaze.byGroup.get(track.groupId);
  const gazePoint = showGaze && samples !== undefined ? mappedGazeAt(samples, atNs) : null;
  const { image, aoiSet } = track.view;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section aria-label="וידאו" className="min-w-0 space-y-3">
        <CloudVideoControl recording={recording} />
        <LocalVideoPlayer
          key={viewOf(recording.id) === null ? 'local' : 'cloud'}
          recording={recording}
          recordingLabel={replay.participantCode === null ? 'הקלטה ללא נבדק' : `נבדק ${replay.participantCode}`}
          onClockChange={setClock}
        />
      </section>
      <section aria-label="תמונת הספר" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="תמונת ייחוס" className="w-full sm:w-72">
            {(control) => (
              <SelectInput
                {...control}
                value={groupId}
                options={[
                  { value: '', label: `לפי הזמן (כעת ${automatic.track?.view.code ?? '–'})` },
                  ...replay.tracks.map((entry) => ({ value: entry.groupId, label: entry.view.code })),
                ]}
                onChange={setGroupId}
              />
            )}
          </Field>
          <CheckboxField checked={showRegions} disabled={aoiSet === null} onChange={setShowRegions}>
            גבולות האזורים
          </CheckboxField>
        </div>
        <div className="h-[50vh] min-h-72">
          <FixationCanvas
            key={image.id}
            widthPx={image.widthPx}
            heightPx={image.heightPx}
            dataUrl={dataUrl}
            label={`${formatNumber(points.length)} הקיבועים האחרונים על תמונת הספר`}
            regions={showRegions ? (aoiSet?.regions ?? []) : []}
            points={points}
            showPath
            selectedKey={current?.key ?? null}
            onSelect={() => undefined}
            gazePoint={gazePoint}
          />
        </div>
        <p className="text-sm text-ink-2" data-testid="replay-moment">
          <LtrText>{(isLinked ? videoSeconds : ownSeconds).toFixed(2)}</LtrText> שניות{' '}
          {isLinked ? 'בווידאו' : 'מהקיבוע הראשון'} ·{' '}
          {current === null
            ? 'אין ברגע זה קיבוע ממופה בתמונה זו'
            : `קיבוע: ${current.category === null ? 'בהסגר' : LOCAL_GAZE_CATEGORY_LABELS[current.category]}, ${formatNumber(Math.round(current.record.durationMs ?? 0))} ms`}
        </p>
        {automatic.ambiguous && groupId === '' ? (
          <p className="text-sm text-warning-ink">
            ברגע זה מופו קיבועים ביותר מייצוא אחד, ולכן הבחירה לפי הזמן אינה חד-משמעית. אפשר לבחור תמונה ברשימה.
          </p>
        ) : null}

        {isLinked ? null : (
          <div role="group" aria-label="ניגון הקיבועים" className="space-y-2 rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                icon={isOwnPlaying && !isAtEnd ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                onClick={() => {
                  if (isAtEnd) setOwnSeconds(0);
                  setIsPlaying(isAtEnd || !isPlaying);
                }}
              >
                {isOwnPlaying && !isAtEnd ? 'השהיה' : 'ניגון הקיבועים'}
              </Button>
              <Button
                variant="ghost"
                icon={<SkipBack size={16} aria-hidden="true" />}
                onClick={() => {
                  jump(starts.filter((start) => start < ownSeconds).at(-1));
                }}
              >
                הקיבוע הקודם
              </Button>
              <Button
                variant="ghost"
                icon={<SkipForward size={16} aria-hidden="true" />}
                onClick={() => {
                  jump(starts.find((start) => start > ownSeconds));
                }}
              >
                הקיבוע הבא
              </Button>
            </div>
            <input
              type="range"
              dir="ltr"
              aria-label="מיקום ברצף הקיבועים"
              aria-valuetext={`${ownSeconds.toFixed(1)} שניות`}
              min={0}
              max={lastSeconds}
              step={0.01}
              value={ownSeconds}
              onChange={(event) => {
                jump(Number(event.target.value));
              }}
              className="h-10 w-full accent-[var(--dt-accent)]"
            />
          </div>
        )}

        <div className="space-y-1">
          {gaze.status === 'ready' && gaze.byGroup.size > 0 ? (
            <CheckboxField checked={showGaze} onChange={setShowGaze}>
              נקודת המבט (הדגימה הקרובה, עד 25 ms)
            </CheckboxField>
          ) : (
            <Button size="sm" variant="ghost" disabled={gaze.status === 'loading'} onClick={gaze.load}>
              {gaze.status === 'loading' ? 'קורא את נתוני המבט…' : 'הוספת נקודת המבט'}
            </Button>
          )}
          {gaze.status === 'ready' && gaze.missing > 0 ? (
            <p role="status" className="text-sm text-ink-2">
              {`ב-${formatCount(gaze.missing, 'ייצוא אחד', 'ייצואים')} אין קובץ מבט (gaze.csv) שניתן לקרוא. הקיבועים מוצגים כרגיל.`}
            </p>
          ) : null}
        </div>

        <p role="status" className="text-xs leading-relaxed text-ink-2">
          {isLinked
            ? 'הספר מתקדם עם הווידאו. ההתאמה מניחה שהפריים הראשון הוא זמן אפס; ההנחה טרם אומתה על הקלטה אמיתית.'
            : clock === null
              ? 'אין וידאו פתוח ששיוכו להקלטה אומת או אושר, ולכן הקיבועים מתקדמים בשעון משלהם.'
              : scene.status === 'loading'
                ? 'קורא את זמני הווידאו…'
                : differs
                  ? 'אורך הווידאו אינו תואם את זמני ההקלטה, ולכן הקיבועים אינם מחוברים אליו.'
                  : 'חסר קובץ הזמנים של הווידאו (world_timestamps.csv), ולכן הקיבועים אינם מחוברים אליו.'}
        </p>
      </section>
    </div>
  );
}
