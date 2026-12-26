import { ChevronLeft, ChevronRight, CircleCheck, Flag, SkipForward, Video } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import { useSceneVideoBatch } from '../../hooks/useSceneVideoBatch';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { ClassificationStatus, Recording, StudyDataset } from '../../models';
import {
  buildClassificationQueue,
  CLASSIFICATION_STATUSES,
  findClassificationDeviations,
  nextInQueue,
  previousInQueue,
  type QueueClip,
  type QueueGroup,
} from '../../services/recordingClassification';
import { matchSceneVideos } from '../../services/sceneVideoBatch';
import { cn } from '../../utils/cn';
import { formatDate, formatDuration, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  CLASSIFICATION_DEVIATION_LABELS,
  CLASSIFICATION_STATUS_LABELS,
  CONDITION_TYPE_LABELS,
  PRINTED_LANGUAGE_LABELS,
  QUALITY_FLAG_LABELS,
} from '../../utils/labels';
import { researchLocalTime } from '../../utils/researchTime';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { SegmentedControl } from '../ui/SegmentedControl';
import { PageTurnObservationPanel } from '../h3/PageTurnObservationPanel';
import { SpreadTimelinePanel } from '../stimuli/SpreadTimelinePanel';
import { CloudVideoControl } from './CloudVideoControl';
import {
  isAssociated,
  LocalVideoPlayer,
  type BatchHint,
  type VideoAssociation,
  type VideoPlayerController,
} from './LocalVideoPlayer';
import { PupilCloudWatchLink } from './PupilCloudWatchLink';
import { RecordingClassificationForm } from './RecordingClassificationForm';
import { RecordingHistory } from './RecordingHistory';
import { SceneVideoBatchCard } from './SceneVideoBatchCard';

const STATUS_TONES: Record<ClassificationStatus, 'pending' | 'success' | 'neutral' | 'warning'> = {
  pending: 'pending',
  verified: 'success',
  test_clip: 'neutral',
  cannot_determine: 'warning',
};

function ClipTiming({ recording }: { recording: Recording }) {
  const local = researchLocalTime(recording.recordedAt);
  return (
    <span className="text-ink-2 tabular-nums">
      {local ? <LtrText>{local.time}</LtrText> : 'שעה לא ידועה'}
      {' · '}
      {recording.durationSeconds === null ? (
        'משך לא ידוע'
      ) : (
        <>
          <LtrText>{formatDuration(recording.durationSeconds)}</LtrText> דקות
        </>
      )}
    </span>
  );
}

function groupTitle(group: QueueGroup): string {
  return `נבדק ${group.participantCode} · מפגש ${formatNumber(group.sessionSequence)}`;
}

function clipTitle(clip: QueueClip): string {
  return `קטע ${formatNumber(clip.positionInSession)} מתוך ${formatNumber(clip.sessionClipCount)}`;
}

interface QueueListProps {
  groups: QueueGroup[];
  activeId: string | null;
  /** קטעים שנמצא להם וידאו בתיקיית הייצוא שנבחרה. */
  withVideo: ReadonlySet<string>;
  onSelect: (id: string) => void;
}

/** רשימת הקטעים בתצוגה, מקובצים לפי ילד/ה ומפגש, בסדר הכרונולוגי של המפגש. */
function QueueList({ groups, activeId, withVideo, onSelect }: QueueListProps) {
  return (
    <ol className="space-y-3">
      {groups.map((group) => (
        <li key={group.sessionId} className="rounded-lg border border-line bg-surface">
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line px-3 py-2 text-sm">
            <span className="font-medium text-ink">
              נבדק <LtrText mono>{group.participantCode}</LtrText> · מפגש{' '}
              {formatNumber(group.sessionSequence)}
            </span>
            <span className="text-xs text-ink-2">
              {group.experimentDate === null ? (
                'מועד ההקלטה לא ידוע'
              ) : (
                <LtrText>{formatDate(group.experimentDate)}</LtrText>
              )}
            </span>
          </p>
          <ol className="divide-y divide-line">
            {group.clips.map((clip) => {
              const isActive = clip.recording.id === activeId;
              return (
                <li key={clip.recording.id}>
                  <button
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => {
                      onSelect(clip.recording.id);
                    }}
                    className={cn(
                      'flex min-h-11 w-full flex-col items-start gap-1 px-3 py-2 text-start text-sm transition-colors',
                      isActive ? 'bg-accent-soft' : 'hover:bg-surface-hover',
                    )}
                  >
                    <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn('text-ink', isActive && 'font-semibold')}>
                        {clipTitle(clip)}
                      </span>
                      <LtrText mono className="text-xs text-ink-3">
                        {clip.recording.id}
                      </LtrText>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs">
                      <ClipTiming recording={clip.recording} />
                      {withVideo.has(clip.recording.id) ? (
                        <Badge tone="success">
                          <Video size={12} aria-hidden="true" />
                          וידאו מאומת זמין
                        </Badge>
                      ) : null}
                      {clip.recording.qualityFlags.length > 0 ? (
                        <Badge tone="warning">
                          <Flag size={12} aria-hidden="true" />
                          {formatNumber(clip.recording.qualityFlags.length)} דגלים
                        </Badge>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}

interface SessionClipsProps {
  dataset: StudyDataset;
  group: QueueGroup | undefined;
  activeId: string;
}

/** כל קטעי המפגש, בכל הסטטוסים, לפי מועד ההתחלה. לעיון בלבד: הסדר אינו קובע תנאי. */
function SessionClips({ dataset, group, activeId }: SessionClipsProps) {
  if (!group || group.clips.length < 2) return null;
  const conditions = new Map(dataset.conditions.map((condition) => [condition.id, condition]));
  return (
    <div>
      <h4 className="text-sm font-medium text-ink">קטעי המפגש, לפי מועד ההתחלה</h4>
      <p className="mt-0.5 text-xs text-ink-2">
        לעיון בלבד. כמה קטעים יכולים להיות שייכים לאותו תנאי, והסדר אינו קובע את התנאי.
      </p>
      <ol className="mt-2 divide-y divide-line rounded-md border border-line text-sm">
        {group.clips.map((clip) => {
          const entry = clip.recording;
          const condition = entry.conditionId === null ? null : conditions.get(entry.conditionId);
          const isCurrent = entry.id === activeId;
          return (
            <li
              key={entry.id}
              aria-current={isCurrent ? 'true' : undefined}
              className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2', isCurrent && 'bg-accent-soft')}
            >
              <span className="text-ink">{clipTitle(clip)}</span>
              <ClipTiming recording={entry} />
              <Badge tone={STATUS_TONES[entry.classificationStatus]} dot>
                {CLASSIFICATION_STATUS_LABELS[entry.classificationStatus]}
              </Badge>
              {condition ? (
                <span className="text-ink-2">{CONDITION_TYPE_LABELS[condition.type]}</span>
              ) : null}
              {isCurrent ? <span className="text-xs text-ink-2">(הקטע הנוכחי)</span> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ReadOnlyClassification({ dataset, recording }: { dataset: StudyDataset; recording: Recording }) {
  const condition =
    recording.conditionId === null
      ? null
      : (dataset.conditions.find((entry) => entry.id === recording.conditionId) ?? null);
  const story =
    recording.observedStoryId === null
      ? null
      : (dataset.stories.find((entry) => entry.id === recording.observedStoryId) ?? null);
  const deviations = findClassificationDeviations(dataset, recording);
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(9rem,auto)_1fr]">
      <dt className="text-ink-2">תוצאת הסקירה</dt>
      <dd>
        <Badge tone={STATUS_TONES[recording.classificationStatus]} dot>
          {CLASSIFICATION_STATUS_LABELS[recording.classificationStatus]}
        </Badge>
      </dd>
      <dt className="text-ink-2">הספר שנראה בקטע</dt>
      <dd className="text-ink">
        {recording.observedPrintedLanguage === null
          ? MISSING_VALUE
          : recording.observedPrintedLanguage === 'fictional_script'
            ? 'הספר בכתב המומצא'
            : `${story?.titleHe ?? MISSING_VALUE} · ${PRINTED_LANGUAGE_LABELS[recording.observedPrintedLanguage]}`}
      </dd>
      <dt className="text-ink-2">תנאי</dt>
      <dd className="text-ink">{condition ? CONDITION_TYPE_LABELS[condition.type] : MISSING_VALUE}</dd>
      <dt className="text-ink-2">דגלי איכות</dt>
      <dd className="text-ink">
        {recording.qualityFlags.length === 0
          ? 'לא סומנו דגלים'
          : recording.qualityFlags.map((flag) => QUALITY_FLAG_LABELS[flag]).join(' · ')}
      </dd>
      {deviations.length > 0 ? (
        <>
          <dt className="text-ink-2">חריגות לבדיקה</dt>
          <dd className="text-warning-ink">
            {deviations.map((deviation) => CLASSIFICATION_DEVIATION_LABELS[deviation]).join(' ')}
          </dd>
        </>
      ) : null}
    </dl>
  );
}

interface ClassificationQueueProps {
  dataset: StudyDataset;
  /** מדווח לעמוד אם יש שינויים שלא נשמרו, לאזהרה לפני מעבר לשונית. */
  onDirtyChange: (isDirty: boolean) => void;
}

/**
 * התור "ממתינות לסיווג": קטעים לפי ילד/ה ומפגש, צפייה בווידאו מקומי וסיווג ידני. מעבר
 * לקטע הבא אחרי שמירה מתבצע רק לאחר שהשמירה אושרה. דבר אינו נגזר מסדר, ממשך או ממספר
 * הקטעים, ודגל "נקטעה" אינו מוציא קטע מהמחקר.
 */
export function ClassificationQueue({ dataset, onDirtyChange }: ClassificationQueueProps) {
  const canEdit = useCanEdit();
  const { versions } = useStudyData();
  const headingId = useId();
  const [view, setView] = useState<ClassificationStatus>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [classificationDirty, setClassificationDirty] = useState(false);
  const [observationDirty, setObservationDirty] = useState(false);
  const [timelineDirty, setTimelineDirty] = useState(false);
  const isDirty = classificationDirty || observationDirty || timelineDirty;
  // מצב הנגן נשמר עם מזהה הקטע שממנו הגיע, ונקרא רק עבור הקטע המוצג. כך זמן, שיוך או
  // שליטה מנגן של קטע קודם לעולם אינם מגיעים לטפסים של קטע אחר.
  const [associationState, setAssociationState] = useState<{ recordingId: string; value: VideoAssociation } | null>(
    null,
  );
  const [pausedState, setPausedState] = useState<{ recordingId: string; seconds: number | null } | null>(null);
  const [playerState, setPlayerState] = useState<{
    recordingId: string;
    controller: VideoPlayerController | null;
  } | null>(null);
  const sceneBatch = useSceneVideoBatch();
  const { viewOf } = useRecordingViews();
  /**
   * קטע שסווג לתנאי הכתב המומצא נשאר מוצג אחרי השמירה, לרישום תצפית הדפדוף. נשמר סדר
   * התצוגה מרגע השמירה, כדי שהמעבר לקטע הבא יהיה לפי אותו סדר.
   */
  const [stayedAfterSave, setStayedAfterSave] = useState<{ id: string; order: string[] } | null>(
    null,
  );
  const { guard, dialog } = useUnsavedGuard(isDirty);
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  const queue = useMemo(() => buildClassificationQueue(dataset, [view]), [dataset, view]);
  const sessions = useMemo(() => buildClassificationQueue(dataset, CLASSIFICATION_STATUSES), [dataset]);
  // הסדר העדכני, לחישוב הקטע הבא אחרי שמירה שהסתיימה.
  const orderRef = useRef(queue.order);
  useEffect(() => {
    orderRef.current = queue.order;
  }, [queue.order]);

  // קטע שנבחר נשאר מוצג גם אם עבר לסטטוס אחר (למשל בעדכון מקביל), כדי שטיוטה לא תאבד.
  const activeId = reachedEnd ? null : (selectedId ?? queue.order[0] ?? null);

  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      setClassificationDirty(dirty);
      // עם תחילת העריכה הקטע ננעל, כך ששינוי בראש התור לא יחליף אותו.
      if (dirty && activeId !== null) setSelectedId(activeId);
    },
    [activeId],
  );
  const handleObservationDirtyChange = useCallback(
    (dirty: boolean) => {
      setObservationDirty(dirty);
      if (dirty && activeId !== null) setSelectedId(activeId);
    },
    [activeId],
  );
  const handleTimelineDirtyChange = useCallback(
    (dirty: boolean) => {
      setTimelineDirty(dirty);
      if (dirty && activeId !== null) setSelectedId(activeId);
    },
    [activeId],
  );
  const handleControllerChange = useCallback(
    (controller: VideoPlayerController | null, recordingId: string) => {
      // ניתוק מנגן שירד מהמסך אינו מוחק את השליטה של הנגן שבא אחריו.
      setPlayerState((current) =>
        controller === null && current !== null && current.recordingId !== recordingId
          ? current
          : { recordingId, controller },
      );
    },
    [],
  );
  const handleAssociationChange = useCallback((value: VideoAssociation, recordingId: string) => {
    setAssociationState({ recordingId, value });
  }, []);
  const handlePausedTimeChange = useCallback((seconds: number | null, recordingId: string) => {
    setPausedState({ recordingId, seconds });
  }, []);
  const batchMatches = useMemo(
    () => (sceneBatch.batch === null ? null : matchSceneVideos(sceneBatch.batch, dataset)),
    [sceneBatch.batch, dataset],
  );
  const withVideo = useMemo<ReadonlySet<string>>(
    () => new Set(batchMatches === null ? [] : batchMatches.matches.keys()),
    [batchMatches],
  );
  const recording =
    activeId === null ? null : (dataset.recordings.find((entry) => entry.id === activeId) ?? null);
  const group = recording
    ? sessions.groups.find((candidate) => candidate.sessionId === recording.sessionId)
    : undefined;
  const clip = group?.clips.find((candidate) => candidate.recording.id === activeId);
  const position = activeId === null ? -1 : queue.order.indexOf(activeId);
  const stayed = stayedAfterSave?.id === activeId ? stayedAfterSave : null;
  const previousId = activeId === null ? null : previousInQueue(stayed?.order ?? queue.order, activeId);
  const nextId =
    activeId === null ? null : nextInQueue(stayed?.order ?? queue.order, queue.order, activeId);
  const fictionalCondition =
    recording === null
      ? null
      : (dataset.conditions.find(
          (condition) =>
            condition.id === recording.conditionId && condition.type === 'fictional_script',
        ) ?? null);
  const association: VideoAssociation =
    recording !== null && associationState?.recordingId === recording.id ? associationState.value : 'none';
  const pausedTime =
    recording !== null && pausedState?.recordingId === recording.id ? pausedState.seconds : null;
  const player =
    recording !== null && playerState?.recordingId === recording.id ? playerState.controller : null;
  const playerTime = isAssociated(association) ? pausedTime : null;
  const batchMatch = recording === null ? null : (batchMatches?.matches.get(recording.id) ?? null);
  const batchHint: BatchHint | null =
    sceneBatch.batch === null || recording === null || batchMatch !== null
      ? null
      : recording.pupilCloudId === null
        ? 'no_cloud_id'
        : 'not_in_batch';
  const inViewWithVideo = queue.order.filter((id) => withVideo.has(id)).length;
  const blockedByVideo =
    association === 'unconfirmed'
      ? 'יש לאשר שהווידאו שנבחר שייך להקלטה זו, או להסיר אותו, לפני השמירה.'
      : null;

  const select = (id: string | null) => {
    setClassificationDirty(false);
    setObservationDirty(false);
    setTimelineDirty(false);
    setStayedAfterSave(null);
    setReachedEnd(id === null);
    setSelectedId(id);
  };

  const navigate = (id: string | null) => {
    guard(() => {
      select(id);
    });
  };

  const changeView = (next: ClassificationStatus) => {
    guard(() => {
      setClassificationDirty(false);
      setObservationDirty(false);
      setTimelineDirty(false);
      setStayedAfterSave(null);
      setReachedEnd(false);
      setSelectedId(null);
      setView(next);
    });
  };

  const recordingLabel =
    group && clip ? `${groupTitle(group)}, ${clipTitle(clip)}` : `הקלטה ${activeId ?? ''}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <SegmentedControl
          label="סטטוס הסיווג המוצג"
          options={CLASSIFICATION_STATUSES.map((status) => ({
            value: status,
            label: CLASSIFICATION_STATUS_LABELS[status],
            count: queue.counts[status],
          }))}
          value={view}
          onChange={changeView}
          className="flex-wrap"
        />
        <p role="status" className="text-sm text-ink-2">
          {formatNumber(queue.counts.pending)} קטעים ממתינים לסיווג במחקר
        </p>
      </div>

      <SceneVideoBatchCard summary={batchMatches?.summary ?? null} inView={inViewWithVideo} />

      {queue.order.length === 0 && recording === null ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
          <p className="text-sm font-semibold text-ink">
            {view === 'pending' ? 'אין קטעים שממתינים לסיווג' : 'אין קטעים בסטטוס זה'}
          </p>
          <p className="mt-1 text-sm text-ink-2">
            {view === 'pending'
              ? 'כל הקטעים שסונכרנו או נוספו נסקרו. קטע חדש יופיע כאן עד שיסווג.'
              : 'אפשר לבחור סטטוס אחר.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[20rem_minmax(0,1fr)]">
          <section
            aria-labelledby={headingId}
            className="min-w-0 space-y-4 rounded-xl border border-line bg-surface p-4 shadow-xs md:p-5 xl:col-start-2 xl:row-start-1"
          >
            {recording === null ? (
              <div className="space-y-3 py-6 text-center">
                <h3 id={headingId} className="text-base font-semibold text-ink">
                  הגעת לסוף התצוגה
                </h3>
                <p className="text-sm text-ink-2">
                  {queue.order.length === 0
                    ? 'לא נותרו קטעים בסטטוס זה.'
                    : `נותרו ${formatNumber(queue.order.length)} קטעים בסטטוס זה.`}
                </p>
                {queue.order.length > 0 ? (
                  <Button
                    onClick={() => {
                      select(queue.order[0] ?? null);
                    }}
                  >
                    חזרה לתחילת התצוגה
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 id={headingId} className="text-base font-semibold text-ink">
                      {group ? (
                        <>
                          נבדק <LtrText mono>{group.participantCode}</LtrText> · מפגש{' '}
                          {formatNumber(group.sessionSequence)}
                          {clip ? ` · ${clipTitle(clip)}` : null}
                        </>
                      ) : (
                        <>
                          הקלטה <LtrText mono>{recording.id}</LtrText>
                        </>
                      )}
                    </h3>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <LtrText mono className="text-ink-2">
                        {recording.id}
                      </LtrText>
                      <ClipTiming recording={recording} />
                      <Badge tone={STATUS_TONES[recording.classificationStatus]} dot>
                        {CLASSIFICATION_STATUS_LABELS[recording.classificationStatus]}
                      </Badge>
                      {clip && !clip.startKnown ? (
                        <span className="text-xs text-ink-2">
                          מועד ההתחלה אינו ידוע, ולכן מקום הקטע במפגש אינו כרונולוגי.
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <p className="text-sm text-ink-2 tabular-nums">
                    {position >= 0
                      ? `${formatNumber(position + 1)} מתוך ${formatNumber(queue.order.length)} בתצוגה`
                      : 'הקטע אינו בסטטוס המוצג עוד'}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    icon={<ChevronRight size={16} aria-hidden="true" />}
                    disabled={previousId === null}
                    onClick={() => {
                      navigate(previousId);
                    }}
                  >
                    הקודמת
                  </Button>
                  <Button
                    icon={<ChevronLeft size={16} aria-hidden="true" />}
                    disabled={nextId === null}
                    onClick={() => {
                      navigate(nextId);
                    }}
                  >
                    הבאה
                  </Button>
                </div>

                <PupilCloudWatchLink recording={recording} participantCode={group?.participantCode ?? null} />

                <CloudVideoControl key={`cloud-${recording.id}`} recording={recording} />

                <LocalVideoPlayer
                  key={`video-${recording.id}-${String(sceneBatch.version)}-${viewOf(recording.id) === null ? 'local' : 'cloud'}`}
                  recording={recording}
                  recordingLabel={recordingLabel}
                  batchMatch={batchMatch}
                  batchHint={batchHint}
                  onAssociationChange={handleAssociationChange}
                  onPausedTimeChange={handlePausedTimeChange}
                  onControllerChange={handleControllerChange}
                />

                <div className="border-t border-line pt-4">
                  <h4 className="mb-3 text-[0.9375rem] font-semibold text-ink">סיווג הקטע</h4>
                  {canEdit ? (
                    <RecordingClassificationForm
                      key={`form-${recording.id}`}
                      dataset={dataset}
                      recording={recording}
                      onDirtyChange={handleDirtyChange}
                      withQualityFlags
                      saveBlockedReason={blockedByVideo}
                      submitLabel={(type) =>
                        type === 'fictional_script'
                          ? 'שמירה והמשך לתצפית הדפדוף'
                          : 'שמירה ומעבר לבאה'
                      }
                      onSaved={({ conditionId }) => {
                        const fictional = dataset.conditions.some(
                          (condition) =>
                            condition.id === conditionId && condition.type === 'fictional_script',
                        );
                        if (fictional) {
                          // הקטע נשאר מוצג (עם הווידאו) לרישום תצפית הדפדוף.
                          setSelectedId(recording.id);
                          setStayedAfterSave({ id: recording.id, order: [...queue.order] });
                          return;
                        }
                        const following = nextInQueue(queue.order, orderRef.current, recording.id);
                        select(following);
                      }}
                      extraActions={
                        <Button
                          variant="ghost"
                          icon={<SkipForward size={16} aria-hidden="true" />}
                          disabled={nextId === null}
                          onClick={() => {
                            select(nextId);
                          }}
                        >
                          דילוג ללא שמירה
                        </Button>
                      }
                    />
                  ) : (
                    <ReadOnlyClassification dataset={dataset} recording={recording} />
                  )}
                </div>

                {stayed ? (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent bg-accent-soft px-3 py-2 text-sm text-accent-ink"
                  >
                    <span>
                      הסיווג נשמר. הקטע סווג לתנאי הכתב המומצא ונשאר מוצג לרישום תצפית הדפדוף.
                    </span>
                    <Button
                      size="sm"
                      icon={<ChevronLeft size={15} aria-hidden="true" />}
                      disabled={nextId === null}
                      onClick={() => {
                        navigate(nextId);
                      }}
                    >
                      מעבר לקטע הבא
                    </Button>
                  </div>
                ) : null}

                {fictionalCondition ? (
                  <PageTurnObservationPanel
                    key={`h3-${recording.id}`}
                    dataset={dataset}
                    recording={recording}
                    condition={fictionalCondition}
                    playerTime={playerTime}
                    saveBlockedReason={blockedByVideo}
                    onDirtyChange={handleObservationDirtyChange}
                  />
                ) : null}

                {recording.conditionId !== null ? (
                  <SpreadTimelinePanel
                    key={`spreads-${recording.id}`}
                    dataset={dataset}
                    recording={recording}
                    playerTime={playerTime}
                    player={player}
                    saveBlockedReason={blockedByVideo}
                    onDirtyChange={handleTimelineDirtyChange}
                  />
                ) : null}

                <SessionClips dataset={dataset} group={group} activeId={recording.id} />

                <details className="rounded-md border border-line">
                  <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-ink">
                    היסטוריית שינויים של הקטע
                  </summary>
                  <div className="border-t border-line px-3 py-3">
                    <RecordingHistory
                      key={`history-${recording.id}`}
                      recordingId={recording.id}
                      version={versions[recording.id] ?? null}
                    />
                  </div>
                </details>
              </>
            )}
          </section>

          <section aria-label="רשימת הקטעים בתצוגה" className="min-w-0 xl:col-start-1 xl:row-start-1">
            {queue.groups.length === 0 ? (
              <p className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-3 text-sm text-ink-2">
                <CircleCheck size={16} className="text-success" aria-hidden="true" />
                אין קטעים נוספים בסטטוס זה.
              </p>
            ) : (
              <QueueList groups={queue.groups} activeId={activeId} withVideo={withVideo} onSelect={navigate} />
            )}
          </section>
        </div>
      )}
      {dialog}
    </div>
  );
}
