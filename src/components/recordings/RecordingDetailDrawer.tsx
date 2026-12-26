import { CircleCheck, Info } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { QualityFlag, QualityReviewStatus, Recording, StudyDataset } from '../../models';
import { deriveExperimentDate } from '../../services/experimentDate';
import { listChildren } from '../../services/participants';
import {
  buildQualityReviewChanges,
  createQualityReviewDraft,
  QUALITY_FLAGS,
} from '../../services/recordingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { formatDate, formatDuration, formatNumber, MISSING_VALUE } from '../../utils/format';
import { compareRecordedAt, researchLocalTime } from '../../utils/researchTime';
import { findClassificationDeviations } from '../../services/recordingClassification';
import {
  AOI_ANNOTATION_LABELS,
  CLASSIFICATION_DEVIATION_LABELS,
  CLASSIFICATION_STATUS_LABELS,
  CONDITION_TYPE_LABELS,
  MAPPING_STATUS_LABELS,
  PARTICIPATION_STATUS_LABELS,
  PRINTED_LANGUAGE_LABELS,
  PUPIL_CLOUD_LINK_LABELS,
  QUALITY_FLAG_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
} from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { toOptions } from '../participants/formHelpers';
import { PupilCloudWatchLink } from './PupilCloudWatchLink';
import { RecordingAvailability } from './RecordingAvailability';
import { RecordingClassificationForm } from './RecordingClassificationForm';
import { RecordingHistory } from './RecordingHistory';
import { RecordingResearchData } from './RecordingResearchData';
import { SceneVideoSection } from './SceneVideoSection';
import {
  AOI_TONES,
  AVAILABILITY_TONES,
  MAPPING_TONES,
  PUPIL_CLOUD_TONES,
  QUALITY_REVIEW_TONES,
} from './recordingTones';

const QUALITY_OPTIONS = toOptions<QualityReviewStatus>(QUALITY_REVIEW_LABELS, [
  'not_reviewed',
  'requires_review',
  'approved',
  'unusable',
]);
const FLAG_OPTIONS = toOptions<QualityFlag>(QUALITY_FLAG_LABELS, QUALITY_FLAGS);

interface DrawerSectionProps {
  title: string;
  children: ReactNode;
}

function DrawerSection({ title, children }: DrawerSectionProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="border-b border-line pb-5 last:border-b-0">
      <h3 id={headingId} className="text-[0.9375rem] font-semibold text-ink">
        {title}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Details({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(9rem,auto)_1fr]">
      {children}
    </dl>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

function NotRecorded({ text = 'לא תועד' }: { text?: string }) {
  return (
    <span className="text-ink-3">
      <span aria-hidden="true">{MISSING_VALUE} </span>
      {text}
    </span>
  );
}

/** מועד ההתחלה בשעון ישראל, כפי שנגזר מהמועד שהתקבל מ-Pupil Cloud. */
function StartTime({ recordedAt }: { recordedAt: string | null }) {
  const local = researchLocalTime(recordedAt);
  if (!local) return <NotRecorded text="לא ידוע" />;
  return (
    <>
      <LtrText>
        {formatDate(local.date)} {local.time}
      </LtrText>{' '}
      <span className="text-ink-2">(שעון ישראל)</span>
    </>
  );
}

interface SessionRecordingsProps {
  dataset: StudyDataset;
  recording: Recording;
}

/**
 * ההקלטות של אותו מפגש, לפי סדר תחילתן, כעזר לסיווג הידני. הסדר מוצג לעיון בלבד:
 * המערכת אינה מסיקה ממנו את התנאי.
 */
function SessionRecordings({ dataset, recording }: SessionRecordingsProps) {
  // מיון יציב: הקלטות בלי מועד התחלה נשארות בסדר שבו הן מופיעות, ולעולם לא לפי מזהה.
  const siblings = dataset.recordings
    .filter((entry) => entry.sessionId === recording.sessionId)
    .sort((a, b) => compareRecordedAt(a.recordedAt, b.recordedAt));
  if (siblings.length < 2) return null;
  const conditions = new Map(dataset.conditions.map((condition) => [condition.id, condition]));
  return (
    <div className="mt-4">
      <h4 className="text-sm font-medium text-ink">הקלטות המפגש, לפי מועד ההתחלה</h4>
      <ol className="mt-2 divide-y divide-line rounded-md border border-line text-sm">
        {siblings.map((entry) => {
          const local = researchLocalTime(entry.recordedAt);
          const condition = entry.conditionId === null ? null : conditions.get(entry.conditionId);
          const isCurrent = entry.id === recording.id;
          return (
            <li
              key={entry.id}
              aria-current={isCurrent ? 'true' : undefined}
              className={isCurrent ? 'bg-accent-soft px-3 py-2' : 'px-3 py-2'}
            >
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <LtrText mono className="text-ink">
                  {entry.id}
                </LtrText>
                <span className="text-ink-2 tabular-nums">
                  {local ? <LtrText>{local.time}</LtrText> : 'שעה לא ידועה'}
                  {' · '}
                  {entry.durationSeconds === null ? (
                    'משך לא ידוע'
                  ) : (
                    <>
                      <LtrText>{formatDuration(entry.durationSeconds)}</LtrText> דקות
                    </>
                  )}
                </span>
                <Badge tone={entry.classificationStatus === 'pending' ? 'pending' : 'neutral'} dot>
                  {CLASSIFICATION_STATUS_LABELS[entry.classificationStatus]}
                </Badge>
                {condition ? (
                  <span className="text-ink">{CONDITION_TYPE_LABELS[condition.type]}</span>
                ) : null}
                {isCurrent ? <span className="text-xs text-ink-2">(הקלטה זו)</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface QualityReviewFormProps {
  recording: Recording;
  /** מדווח לחלונית אם יש בטופס שינויים שלא נשמרו, לאזהרה לפני סגירה. */
  onDirtyChange: (isDirty: boolean) => void;
}

/**
 * עדכון בקרת האיכות: סטטוס ודגלים. נשמר כעדכון של הגרסה שעליה התבססה העריכה, כך
 * שעדכון מקביל של חבר/ת צוות אחר/ת אינו נדרס.
 */
function QualityReviewForm({ recording, onDirtyChange }: QualityReviewFormProps) {
  const { versions } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const source = useMemo(() => createQualityReviewDraft(recording), [recording]);
  const recordVersions = useMemo(
    () => pickVersions(versions, [recording.id]),
    [versions, recording.id],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [savedMessage, setSavedMessage] = useState(false);
  useReportUnsaved(isDirty);
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);
  const formId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isDirty) return;
    setSavedMessage(false);
    void save(
      withExpectedVersions(buildQualityReviewChanges(recording, draft), baseVersions),
      `עודכנה בקרת האיכות של ההקלטה ${recording.id}`,
    ).then((outcome) => {
      if (outcome.ok) {
        markSaved();
        setSavedMessage(true);
      }
    });
  };

  return (
    <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
      <SaveFeedback
        failure={failure}
        isOutdated={isOutdated}
        onReloadLatest={() => {
          setSavedMessage(false);
          reloadLatest(reset);
        }}
      />
      <Field label="סטטוס בקרת האיכות" className="max-w-sm">
        {(control) => (
          <SelectInput
            {...control}
            value={draft.qualityReview}
            options={QUALITY_OPTIONS}
            onChange={(qualityReview) => {
              setSavedMessage(false);
              setDraft({ ...draft, qualityReview });
            }}
          />
        )}
      </Field>
      <CheckboxGroup
        legend="דגלי איכות"
        options={FLAG_OPTIONS}
        values={draft.qualityFlags}
        onChange={(qualityFlags) => {
          setSavedMessage(false);
          setDraft({ ...draft, qualityFlags });
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated}
          aria-busy={isBusy}
        >
          שמירת בקרת האיכות
        </Button>
        {isDirty ? (
          <Button
            disabled={isBusy}
            onClick={() => {
              reset();
            }}
          >
            ביטול השינויים
          </Button>
        ) : null}
        <p role="status" className="text-sm text-success-ink">
          {savedMessage && !isDirty ? (
            <span className="inline-flex items-center gap-1.5">
              <CircleCheck size={16} aria-hidden="true" />
              בקרת האיכות נשמרה.
            </span>
          ) : null}
        </p>
      </div>
    </form>
  );
}

function ClassificationReadOnly({ dataset, recording }: SessionRecordingsProps) {
  const story =
    recording.observedStoryId === null
      ? null
      : (dataset.stories.find((entry) => entry.id === recording.observedStoryId) ?? null);
  const deviations = findClassificationDeviations(dataset, recording);
  return (
    <Details>
      <Detail label="תוצאת הסקירה">
        {CLASSIFICATION_STATUS_LABELS[recording.classificationStatus]}
      </Detail>
      <Detail label="הספר שנראה בקטע">
        {recording.observedPrintedLanguage === null ? (
          <NotRecorded />
        ) : recording.observedPrintedLanguage === 'fictional_script' ? (
          'הספר בכתב המומצא'
        ) : (
          `${story?.titleHe ?? MISSING_VALUE} · ${PRINTED_LANGUAGE_LABELS[recording.observedPrintedLanguage]}`
        )}
      </Detail>
      {deviations.length > 0 ? (
        <Detail label="חריגות לבדיקה">
          <span className="text-warning-ink">
            {deviations.map((deviation) => CLASSIFICATION_DEVIATION_LABELS[deviation]).join(' ')}
          </span>
        </Detail>
      ) : null}
    </Details>
  );
}

function QualityReviewReadOnly({ recording }: { recording: Recording }) {
  return (
    <Details>
      <Detail label="סטטוס בקרת האיכות">
        <Badge tone={QUALITY_REVIEW_TONES[recording.qualityReview]} dot>
          {QUALITY_REVIEW_LABELS[recording.qualityReview]}
        </Badge>
      </Detail>
      <Detail label="דגלי איכות">
        {recording.qualityFlags.length === 0 ? (
          <NotRecorded text="לא סומנו דגלים" />
        ) : (
          <span className="flex flex-wrap gap-1">
            {recording.qualityFlags.map((flag) => (
              <Badge key={flag} tone="warning">
                {QUALITY_FLAG_LABELS[flag]}
              </Badge>
            ))}
          </span>
        )}
      </Detail>
    </Details>
  );
}

interface RecordingDetailDrawerProps {
  dataset: StudyDataset;
  recordingId: string;
  onClose: () => void;
}

/**
 * פרטי הקלטה בחלונית צד רחבה: פרטי ההקלטה, שיוך לנבדק, בקרת איכות, עיבוד נתונים
 * והיסטוריית שינויים. החלונית מציגה סטטוסים כפי שתועדו בלבד – ללא מדדי מבט.
 */
export function RecordingDetailDrawer({ dataset, recordingId, onClose }: RecordingDetailDrawerProps) {
  const { versions } = useStudyData();
  const canEdit = useCanEdit();
  const [isQualityDirty, setIsQualityDirty] = useState(false);
  const [isClassificationDirty, setIsClassificationDirty] = useState(false);
  const { guard, dialog } = useUnsavedGuard(isQualityDirty || isClassificationDirty);
  const onQualityDirtyChange = useCallback((dirty: boolean) => {
    setIsQualityDirty(dirty);
  }, []);
  const onClassificationDirtyChange = useCallback((dirty: boolean) => {
    setIsClassificationDirty(dirty);
  }, []);
  const recording = dataset.recordings.find((candidate) => candidate.id === recordingId) ?? null;
  const session = recording
    ? (dataset.sessions.find((candidate) => candidate.id === recording.sessionId) ?? null)
    : null;
  const child = session
    ? (listChildren(dataset.participants).find((candidate) => candidate.id === session.childId) ??
      null)
    : null;
  // תאריך הניסוי הוא תאריך ההקלטה המוקדמת של המפגש, לא תאריך שהוזן.
  const experimentDate = session ? deriveExperimentDate(session, dataset.recordings).date : null;
  const condition =
    recording?.conditionId == null
      ? null
      : (dataset.conditions.find((candidate) => candidate.id === recording.conditionId) ?? null);
  const story =
    condition?.storyId == null
      ? null
      : (dataset.stories.find((candidate) => candidate.id === condition.storyId) ?? null);
  const version = versions[recordingId] ?? null;

  // אזהרה לפני סגירה עם שינויים שלא נשמרו בטופס הסיווג או בטופס בקרת האיכות.
  const close = () => {
    guard(onClose);
  };

  if (!recording) {
    return (
      <Modal variant="panel" title="ההקלטה אינה זמינה" onClose={onClose}>
        <p className="text-sm text-ink-2">
          ההקלטה אינה מופיעה עוד בנתונים המוצגים. ייתכן שהועברה לארכיון או שהנתונים נטענו מחדש.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      variant="panel"
      title={`הקלטה ${recording.id}`}
      description={
        child ? (
          <>
            נבדק <LtrText mono>{child.code}</LtrText>
            {condition
              ? ` · ${CONDITION_TYPE_LABELS[condition.type]}`
              : ` · ${CLASSIFICATION_STATUS_LABELS[recording.classificationStatus]}`}
          </>
        ) : undefined
      }
      onClose={close}
    >
      <div className="space-y-5">
        <DrawerSection title="פרטי ההקלטה">
          <Details>
            <Detail label="מזהה הקלטה">
              <LtrText mono>{recording.id}</LtrText>
            </Detail>
            <Detail label="קישור ל-Pupil Cloud">
              <span className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={PUPIL_CLOUD_TONES[recording.pupilCloudId === null ? 'not_linked' : 'linked']}
                  dot
                >
                  {PUPIL_CLOUD_LINK_LABELS[recording.pupilCloudId === null ? 'not_linked' : 'linked']}
                </Badge>
                {recording.pupilCloudId === null ? null : (
                  <LtrText mono className="text-ink-2">
                    {recording.pupilCloudId}
                  </LtrText>
                )}
              </span>
            </Detail>
            <Detail label="תחילת ההקלטה">
              <StartTime recordedAt={recording.recordedAt} />
            </Detail>
            <Detail label="משך">
              {recording.durationSeconds === null ? (
                <NotRecorded text="לא ידוע" />
              ) : (
                <>
                  <LtrText>{formatDuration(recording.durationSeconds)}</LtrText> דקות
                </>
              )}
            </Detail>
            <Detail label="זמינות הקובץ">
              <Badge tone={AVAILABILITY_TONES[recording.availability]} dot>
                {RECORDING_AVAILABILITY_LABELS[recording.availability]}
              </Badge>
            </Detail>
          </Details>
          <p className="mt-3 text-xs leading-relaxed text-ink-3">
            וידאו וקובצי נתונים של ההקלטה נשמרים באחסון הפרטי של המחקר רק בבחירה מפורשת. ההקלטה המקורית נשארת ב-Pupil Cloud.
          </p>
        </DrawerSection>

        <DrawerSection title="וידאו הסצנה">
          <div className="mb-4 empty:hidden">
            <PupilCloudWatchLink recording={recording} participantCode={child?.code ?? null} />
          </div>
          <SceneVideoSection
            key={recording.id}
            recording={recording}
            recordingLabel={child ? `נבדק ${child.code}` : 'הקלטה ללא נבדק'}
          />
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-3">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              אפשר לצפות גם בקובץ וידאו מהמכשיר, בלשונית "ממתינות לסיווג". קובץ כזה אינו מועלה ואינו נשמר.
            </span>
          </p>
        </DrawerSection>

        <DrawerSection title="זמינות הנתונים">
          <RecordingAvailability dataset={dataset} recording={recording} />
        </DrawerSection>

        <DrawerSection title="נתוני מחקר">
          <RecordingResearchData dataset={dataset} recording={recording} guard={guard} />
        </DrawerSection>

        <DrawerSection title="שיוך לנבדק">
          <Details>
            <Detail label="קוד נבדק">
              {child ? <LtrText mono>{child.code}</LtrText> : <NotRecorded />}
            </Detail>
            <Detail label="מפגש">
              {session ? (
                <>
                  מפגש {formatNumber(session.sequence)}
                  {' · '}
                  {experimentDate === null ? (
                    <NotRecorded text="מועד ההקלטה לא ידוע" />
                  ) : (
                    <LtrText>{formatDate(experimentDate)}</LtrText>
                  )}
                </>
              ) : (
                <NotRecorded />
              )}
            </Detail>
            <Detail label="תנאי הניסוי">
              {condition ? (
                CONDITION_TYPE_LABELS[condition.type]
              ) : (
                <Badge tone={recording.classificationStatus === 'pending' ? 'pending' : 'neutral'} dot>
                  {CLASSIFICATION_STATUS_LABELS[recording.classificationStatus]}
                </Badge>
              )}
            </Detail>
            <Detail label="ספר">{story ? story.titleHe : <NotRecorded />}</Detail>
            <Detail label="שפת הטקסט המודפס">
              {condition?.printedLanguage == null ? (
                <NotRecorded />
              ) : (
                PRINTED_LANGUAGE_LABELS[condition.printedLanguage]
              )}
            </Detail>
            <Detail label="מיקום ברצף ההצגה">
              {condition?.presentationOrder == null ? (
                <NotRecorded />
              ) : (
                <LtrText>{formatNumber(condition.presentationOrder)}</LtrText>
              )}
            </Detail>
            <Detail label="השתתפות בתנאי">
              {condition ? PARTICIPATION_STATUS_LABELS[condition.participation] : <NotRecorded />}
            </Detail>
          </Details>
        </DrawerSection>

        <DrawerSection title="סיווג לתנאי ניסוי">
          <p className="mb-4 flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-ink-2">
            <Info size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
            <span>
              הסיווג לספר ולשפה נעשה ידנית בידי הצוות, לפי מה שנראה בקטע. המערכת אינה מסווגת לפי
              משך, שעה או סדר ההקלטות. הקלטה שטרם סווגה היא רשומת מחקר תקינה. פרטי הספר והשפה של
              כל תנאי נערכים בכרטיס הנבדק, ודגלי האיכות בסעיף בקרת האיכות.
            </span>
          </p>
          {canEdit ? (
            <RecordingClassificationForm
              dataset={dataset}
              recording={recording}
              onDirtyChange={onClassificationDirtyChange}
            />
          ) : (
            <ClassificationReadOnly dataset={dataset} recording={recording} />
          )}
          <SessionRecordings dataset={dataset} recording={recording} />
        </DrawerSection>

        <DrawerSection title="בקרת איכות">
          <p className="mb-4 flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-ink-2">
            <Info size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
            <span>
              דגל מתעד ממצא לבדיקה בלבד. הוא אינו משנה את סטטוס הבקרה ואינו מוציא את ההקלטה
              מהמחקר; ההחלטה על הכללה בניתוח נשארת בידי הצוות.
            </span>
          </p>
          {canEdit ? (
            <QualityReviewForm recording={recording} onDirtyChange={onQualityDirtyChange} />
          ) : (
            <QualityReviewReadOnly recording={recording} />
          )}
        </DrawerSection>

        <DrawerSection title="עיבוד נתונים">
          <Details>
            <Detail label="מיפוי">
              <Badge tone={MAPPING_TONES[recording.mapping]} dot>
                {MAPPING_STATUS_LABELS[recording.mapping]}
              </Badge>
            </Detail>
            <Detail label="סימון אזורי עניין (AOI)">
              <Badge tone={AOI_TONES[recording.aoiAnnotation]} dot>
                {AOI_ANNOTATION_LABELS[recording.aoiAnnotation]}
              </Badge>
            </Detail>
          </Details>
          <p className="mt-3 text-xs leading-relaxed text-ink-3">
            מוצג סטטוס העבודה בלבד. המערכת אינה מחשבת ואינה מציגה מדדי מבט. עדכון סטטוס העיבוד
            נעשה בטופס ההפניה להקלטה, בכרטיס הנבדק.
          </p>
        </DrawerSection>

        <DrawerSection title="היסטוריית שינויים">
          <RecordingHistory recordingId={recording.id} version={version} />
        </DrawerSection>
      </div>
      {dialog}
    </Modal>
  );
}
