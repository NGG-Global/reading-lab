import { ScanSearch } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useBookMappingSession } from '../../hooks/useBookMappingSession';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import { useReferenceImageStore, useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import { useSceneGaze } from '../../hooks/useSceneGaze';
import type { Recording, StimulusEdition, StudyDataset } from '../../models';
import type { FrameMapping, PointOutcome } from '../../services/bookMapping';
import { parseSceneCamera } from '../../services/cameraModel';
import { fixationPointAt, gazePointAt, SCENE_SPAN_TOLERANCE_MS, type SceneGazeTrack } from '../../services/sceneGaze';
import type { ReplayRecording } from '../../services/spreadReplay';
import { listEditionSlots } from '../../services/stimulusLibrary';
import { formatNumber } from '../../utils/format';
import { formatSlotLabel, SCENE_GAZE_PROBLEM_LABELS } from '../../utils/labels';
import { FixationCanvas } from '../analysis/FixationCanvas';
import { CloudVideoControl } from '../recordings/CloudVideoControl';
import { LocalVideoPlayer, type PlayerClock } from '../recordings/LocalVideoPlayer';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { MappingCheck } from './MappingCheck';

interface Moment {
  seconds: number;
  mapping: FrameMapping | null;
  gaze: PointOutcome | null;
  fixation: PointOutcome | null;
}

const PREPARE_PROBLEMS = {
  unplayable: 'לא ניתן לקרוא פריימים מהווידאו הזה.',
  size: 'גודל הפריים אינו 1600×1200, ולכן אין לו מערכת צירים משותפת עם נתוני המבט.',
  failed: 'הכנת המיפוי נכשלה. אפשר לנסות שוב.',
} as const;

function pointText(point: PointOutcome): string {
  if (point.status === 'off_page') return 'מחוץ לתמונת הספר';
  if (point.status === 'unsupported') return 'אין די פרטים מזוהים סביבו';
  return `על התמונה, לפי ${formatNumber(point.nearbyMatches)} התאמות סביבו`;
}

const positionOf = (point: PointOutcome | null) => (point?.status === 'mapped' ? { x: point.x, y: point.y } : null);

/** ממפה את הרגע שמוצג בנגן: פעם אחת כשהוא מושהה, וברצף בזמן ניגון. */
function useLiveMapping(
  session: ReturnType<typeof useBookMappingSession>['session'],
  clock: PlayerClock | null,
  track: SceneGazeTrack | null,
  isPaused: boolean,
) {
  const [moment, setMoment] = useState<Moment | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const latest = useRef(clock);
  useEffect(() => {
    latest.current = clock;
  }, [clock]);
  const isPlaying = clock?.isPlaying === true;
  const pausedAt = clock === null || isPlaying ? null : clock.seconds;
  const isActive = session !== null && clock !== null && !isPaused;
  useEffect(() => {
    if (!isActive || session === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      do {
        const seconds = pausedAt ?? latest.current?.read() ?? 0;
        const gaze = track === null ? null : gazePointAt(track, seconds * 1000);
        const fixation = track === null ? null : fixationPointAt(track, seconds * 1000);
        const points = [gaze, fixation].filter((point) => point !== null);
        const mapping = await session.mapAt(seconds, points, signal);
        if (signal.aborted) return;
        const outcomes = [...(mapping?.points ?? [])];
        setHasFailed(false);
        setMoment({
          seconds,
          mapping,
          gaze: gaze === null ? null : (outcomes.shift() ?? null),
          fixation: fixation === null ? null : (outcomes.shift() ?? null),
        });
      } while (pausedAt === null);
    };
    run().catch(() => {
      if (!signal.aborted) setHasFailed(true);
    });
    return () => {
      controller.abort();
    };
  }, [isActive, session, track, pausedAt]);
  return { moment, hasFailed };
}

interface BookMappingPanelProps {
  dataset: StudyDataset;
  recording: Recording;
  participantCode: string;
  edition: StimulusEdition | null;
  /** המיפוי של Pupil Cloud להקלטה, מהייצואים הפתוחים. להשוואה בלבד. */
  replay: ReplayRecording | null;
}

export function BookMappingPanel({ dataset, recording, participantCode, edition, replay }: BookMappingPanelProps) {
  const { viewOf } = useRecordingViews();
  const view = viewOf(recording.id);
  const store = useReferenceImageStore();
  const [clock, setClock] = useState<PlayerClock | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const slots = useMemo(() => (edition === null ? [] : listEditionSlots(dataset, edition.id)), [dataset, edition]);
  const images = useMemo(() => slots.map((slot) => slot.current), [slots]);
  useStoredReferenceImages(images);
  const loaded = images.flatMap((image) => {
    const stored = store.get(image.sha256);
    return stored === null ? [] : [{ image, dataUrl: stored.dataUrl }];
  });
  const camera = useMemo(() => {
    const bytes = view?.data.scene_camera;
    return bytes === undefined ? null : parseSceneCamera(bytes);
  }, [view]);

  const gaze = useSceneGaze(recording, view);
  const loadGaze = gaze.load;
  const hasGaze = gaze.available;
  useEffect(() => {
    if (hasGaze) loadGaze();
  }, [hasGaze, loadGaze]);
  const duration = clock?.duration ?? null;
  const differs = gaze.track !== null && duration !== null && Math.abs(gaze.track.spanMs - duration * 1000) > SCENE_SPAN_TOLERANCE_MS;
  const track = differs ? null : gaze.track;

  const mapper = useBookMappingSession();
  // הפעלה שהוכנה לווידאו אחר אינה תקפה לזה שמוצג כעת.
  const [preparedFile, setPreparedFile] = useState<Blob | null>(null);
  const file = clock?.file ?? null;
  const session = file !== null && file === preparedFile ? mapper.session : null;
  const isPreparing = mapper.status === 'preparing';
  const { moment, hasFailed } = useLiveMapping(session, clock, track, isChecking);
  const shown = session === null ? null : moment;

  const image = images.find((entry) => entry.id === shown?.mapping?.pageId);
  const slot = slots.find((entry) => entry.current.id === image?.id);
  const picture = image === undefined ? null : store.get(image.sha256);

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section aria-label="וידאו למיפוי" className="min-w-0 space-y-3">
        <CloudVideoControl recording={recording} />
        <LocalVideoPlayer
          key={view === null ? 'local' : 'cloud'}
          recording={recording}
          recordingLabel={`נבדק ${participantCode}`}
          onClockChange={setClock}
        />
      </section>
      <section aria-label="המקום על תמונת הספר" className="min-w-0 space-y-3">
        {session === null ? (
          <div className="space-y-3 rounded-md border border-line bg-surface-sunken p-3 text-sm text-ink-2">
            <ul className="space-y-1">
              <li>
                {file !== null
                  ? 'הווידאו פתוח.'
                  : clock === null
                    ? 'יש לפתוח את הווידאו של ההקלטה.'
                    : 'הווידאו מוזרם מהמאגר. למיפוי יש לפתוח אותו מ-Pupil Cloud או מהמחשב.'}
              </li>
              <li>
                {edition === null
                  ? 'יש לבחור את הספר שבהקלטה.'
                  : `${formatNumber(loaded.length)} מתוך ${formatNumber(images.length)} תמונות הספר נטענו.`}
              </li>
              {edition !== null && loaded.length < images.length ? <li>תמונות שלא נטענו אפשר להוסיף בעמוד ספרי הניסוי.</li> : null}
            </ul>
            <Button
              variant="primary"
              icon={<ScanSearch size={16} aria-hidden="true" />}
              disabled={file === null || loaded.length === 0 || loaded.length < images.length || isPreparing}
              onClick={() => {
                if (file === null) return;
                setPreparedFile(file);
                mapper.open(file, loaded, camera);
              }}
            >
              {isPreparing ? 'מכין את תמונות הספר…' : 'התחלת המיפוי'}
            </Button>
            {mapper.status === 'failed' ? (
              <p role="alert" className="text-danger-ink">
                {PREPARE_PROBLEMS[mapper.problem]}
              </p>
            ) : null}
          </div>
        ) : (
          <>
            {image === undefined || slot === undefined ? (
              <p className="flex h-[40vh] min-h-60 items-center justify-center rounded-md border border-dashed border-line-strong bg-surface-sunken p-4 text-center text-sm text-ink-2">
                {shown === null ? 'מחשב את הפריים…' : 'אף תמונה של הספר לא זוהתה בפריים הזה. אין בכך עדות להסטת מבט.'}
              </p>
            ) : (
              <div className="h-[50vh] min-h-72">
                <FixationCanvas
                  key={image.id}
                  widthPx={image.widthPx}
                  heightPx={image.heightPx}
                  dataUrl={picture?.dataUrl ?? null}
                  label={`${formatSlotLabel(slot)}, עם מקום המבט לפי המיפוי הניסיוני`}
                  regions={[]}
                  points={[]}
                  showPath={false}
                  selectedKey={null}
                  onSelect={() => undefined}
                  gazePoint={positionOf(shown?.gaze ?? null)}
                  estimatedFixation={positionOf(shown?.fixation ?? null)}
                />
              </div>
            )}
            {shown === null ? null : (
              <div className="space-y-1 text-sm text-ink-2" data-testid="mapping-moment">
                <p>
                  הפריים בשנייה <LtrText>{shown.seconds.toFixed(2)}</LtrText>
                  {slot === undefined || shown.mapping === null
                    ? null
                    : ` · ${formatSlotLabel(slot)}, לפי ${formatNumber(shown.mapping.places)} מקומות תואמים`}
                </p>
                {shown.mapping?.isAmbiguous === true ? (
                  <p className="text-warning-ink">תמונה נוספת בספר מתאימה כמעט באותה מידה, ולכן הזיהוי אינו חד-משמעי.</p>
                ) : null}
                {shown.gaze === null ? null : <p>מבט (עיגול שחור): {pointText(shown.gaze)}</p>}
                {shown.fixation === null ? null : <p>קיבוע (עיגול מקווקו): {pointText(shown.fixation)}</p>}
                {track !== null && shown.gaze === null && shown.fixation === null && shown.mapping !== null ? (
                  <p>אין דגימת מבט ברגע הזה.</p>
                ) : null}
              </div>
            )}
            {hasFailed ? (
              <p role="alert" className="text-sm text-danger-ink">
                חישוב הפריים נכשל. מעבר לרגע אחר בווידאו ינסה שוב.
              </p>
            ) : null}
            <MappingCheck session={session} track={track} replay={replay} recording={recording} images={images} onBusyChange={setIsChecking} />
          </>
        )}
        <div className="space-y-1 text-xs leading-relaxed text-ink-2">
          {track !== null || gaze.status === 'loading' ? null : (
            <p role="status">
              {differs
                ? 'אורך הווידאו אינו תואם את נתוני המבט, ולכן יזוהה הספר בלבד.'
                : gaze.problem !== null
                  ? `${SCENE_GAZE_PROBLEM_LABELS[gaze.problem]} יזוהה הספר בלבד.`
                  : 'אין נתוני מבט גולמיים להקלטה זו, ולכן יזוהה הספר בלבד.'}
            </p>
          )}
          {file !== null && camera === null ? (
            <p>כיול המצלמה (scene_camera.json) אינו זמין, ולכן עיוות העדשה אינו מתוקן והסטייה גדלה לקראת שולי הפריים.</p>
          ) : null}
          <p>ההתאמה בין הווידאו למבט מניחה שהפריים הראשון הוא זמן אפס; ההנחה טרם אומתה על הקלטה אמיתית.</p>
        </div>
      </section>
    </div>
  );
}
