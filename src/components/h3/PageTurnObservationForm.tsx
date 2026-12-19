import { Clock, Info } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useReviewerCode } from '../../hooks/useWorkspace';
import type {
  ExperimentalCondition,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  Recording,
  StartCaptured,
  StudyDataset,
  TurnAssistance,
  ValidationErrors,
} from '../../models';
import {
  formatRecordingTime,
  listCodableRecordings,
  OBSERVED_DIRECTIONS,
} from '../../services/pageTurnCoding';
import {
  buildPageTurnCodingChanges,
  createPageTurnCodingDraft,
  validatePageTurnCodingDraft,
  type PageTurnCodingDraft,
} from '../../services/pageTurnCodingEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import {
  OPEN_AT_MIDDLE_LABELS,
  PAGE_TURN_DIRECTION_OPTION_LABELS,
  START_CAPTURED_LABELS,
  TURN_ASSISTANCE_LABELS,
} from '../../utils/labels';
import { errorText, focusFirstInvalidField, withEmptyOption } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const DIRECTION_HINTS: Partial<Record<PageTurnDirection, string>> = {
  left_to_right: 'הגיליון הפיזי נע מהצד השמאלי של הילד/ה אל הצד הימני שלו/ה.',
  right_to_left: 'הגיליון הפיזי נע מהצד הימני של הילד/ה אל הצד השמאלי שלו/ה.',
  no_turn: 'בקטע זה לא הופך אף דף.',
  unclear: 'למשל כשהידיים מסתירות את הדף או שהספר יוצא מהתמונה.',
};

const DIRECTION_CHOICES = OBSERVED_DIRECTIONS.map((value) => ({
  value,
  label: PAGE_TURN_DIRECTION_OPTION_LABELS[value],
  ...(DIRECTION_HINTS[value] ? { hint: DIRECTION_HINTS[value] } : {}),
}));
const ASSISTANCE_CHOICES = (['independent', 'assisted', 'unknown'] as const).map((value) => ({
  value,
  label: TURN_ASSISTANCE_LABELS[value],
}));
const START_CHOICES = (['yes', 'no', 'unknown'] as const).map((value) => ({
  value,
  label: START_CAPTURED_LABELS[value],
}));
const OPEN_AT_MIDDLE_CHOICES = (['yes', 'no', 'unknown'] as const).map((value) => ({
  value,
  label: OPEN_AT_MIDDLE_LABELS[value],
}));

interface PageTurnObservationFormProps {
  dataset: StudyDataset;
  /** תנאי הכתב המומצא של המפגש. */
  condition: ExperimentalCondition;
  /** הקטע שבו נצפתה הפעולה, כשהוא קבוע (בתור הסיווג). `null` – בחירה מתוך קטעי התנאי. */
  fixedRecording: Recording | null;
  /** `null` – תצפית חדשה. אחרת – תיקון של תצפית קיימת של הסוקר/ת. */
  coding: PageTurnCoding | null;
  /**
   * זמן הנגן המושהה, בשניות, לקליטה בלחיצה. `null` – הנגן אינו מושהה או שהווידאו לא
   * אושר כשייך לקטע. `undefined` – אין נגן בהקשר זה (הזמן מוזן ידנית).
   */
  playerTime?: number | null;
  /** סיבה שבגללה אי אפשר לשמור כעת. */
  saveBlockedReason?: string | null;
  onDirtyChange?: (isDirty: boolean) => void;
  /** נקרא רק לאחר שהשמירה אושרה במאגר. */
  onSaved?: () => void;
  /** פעולות נוספות בשורת הכפתורים, למשל ביטול. */
  extraActions?: ReactNode;
}

/**
 * תצפית על הפעולה הראשונה בספר בכתב המומצא (גרסת קידוד 2). הכיוון הוא התנועה הפיזית
 * של הגיליון מנקודת המבט של הילד/ה, והסיוע ותחילת ההצגה נרשמים בנפרד. הסוקר/ת הוא/היא
 * החוקר/ת המחובר/ת, ומועד הסקירה נקבע בשמירה. הזמן הוא זמן הנגן בווידאו, לא חותמת זמן
 * של משקפי המעקב, ואינו מדויק לרמת פריים.
 */
export function PageTurnObservationForm({
  dataset,
  condition,
  fixedRecording,
  coding,
  playerTime,
  saveBlockedReason = null,
  onDirtyChange,
  onSaved,
  extraActions,
}: PageTurnObservationFormProps) {
  const { versions } = useStudyData();
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const formId = useId();
  const nameId = useId();
  const source = useMemo(
    () => createPageTurnCodingDraft(coding, { recordingId: fixedRecording?.id ?? null }),
    [coding, fixedRecording],
  );
  const recordVersions = useMemo(
    () => (coding ? pickVersions(versions, [coding.id]) : {}),
    [versions, coding],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [savedMessage, setSavedMessage] = useState(false);
  useReportUnsaved(isDirty);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const recordings = useMemo(
    () => listCodableRecordings(dataset, condition.id),
    [dataset, condition.id],
  );
  // קטע שכבר שמור בתצפית נשאר ברשימה גם אם סווג מחדש, כדי שהערך לא יאבד בשקט.
  const recordingIds = useMemo(() => {
    const ids = recordings.map((recording) => recording.id);
    for (const id of [fixedRecording?.id, coding?.recordingId]) {
      if (id && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }, [recordings, fixedRecording, coding]);
  const recordingOptions = withEmptyOption(
    recordingIds.map((id) => ({ value: id, label: id })),
    'לא צוין קטע',
  );

  const update = (next: Partial<PageTurnCodingDraft>) => {
    setSavedMessage(false);
    setDraft({ ...draft, ...next });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saveBlockedReason !== null) return;
    const nextErrors = validatePageTurnCodingDraft(draft, { recordingIds, reviewer });
    setErrors(nextErrors);
    if (hasErrors(nextErrors) || reviewer === null) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    const changes = buildPageTurnCodingChanges(dataset, condition.id, draft, coding, {
      reviewer,
      now: new Date(),
    });
    const id = changes.pageTurnCodings?.[0]?.id ?? '';
    setSavedMessage(false);
    void save(
      withExpectedVersions(changes, baseVersions),
      coding ? `תוקנה תצפית הדפדוף ${id}` : `נרשמה תצפית דפדוף ${id}`,
    ).then((outcome) => {
      // בכישלון הטופס נשאר כפי שהוזן.
      if (!outcome.ok) return;
      markSaved();
      setErrors({});
      setSavedMessage(true);
      onSaved?.();
    });
  };

  const noTurn = draft.direction === 'no_turn';
  const canCapture = playerTime !== undefined && playerTime !== null && !noTurn;

  return (
    <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
      {hasErrors(errors) ? (
        <p
          role="alert"
          className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
        >
          לא ניתן לשמור: יש לתקן את השדות המסומנים.
        </p>
      ) : null}
      <SaveFeedback
        failure={failure}
        isOutdated={isOutdated}
        onReloadLatest={() => {
          setErrors({});
          reloadLatest(reset);
        }}
      />

      <ChoiceGroup<PageTurnDirection>
        legend="תנועת הגיליון בפעולה הראשונה, מנקודת המבט של הילד/ה"
        name={`${nameId}-direction`}
        options={DIRECTION_CHOICES}
        value={draft.direction === 'assisted' ? '' : draft.direction}
        error={errorText(errors, 'direction')}
        onChange={(direction) => {
          update({
            direction,
            ...(direction === 'no_turn' ? { assistance: '', firstTurnTime: '' } : {}),
          });
        }}
      />

      {noTurn ? null : (
        <ChoiceGroup<TurnAssistance>
          legend="מי הפך/ה את הדף"
          name={`${nameId}-assistance`}
          options={ASSISTANCE_CHOICES}
          value={draft.assistance}
          error={errorText(errors, 'assistance')}
          columns="sm:grid-cols-3"
          onChange={(assistance) => {
            update({ assistance });
          }}
        />
      )}

      <ChoiceGroup<StartCaptured>
        legend="האם הקטע מתעד את תחילת ההצגה של הספר?"
        name={`${nameId}-start`}
        options={START_CHOICES}
        value={draft.startCaptured}
        columns="sm:grid-cols-3"
        onChange={(startCaptured) => {
          update({ startCaptured });
        }}
      />

      <ChoiceGroup<OpenAtMiddle>
        legend="האם הספר הוגש לילד/ה פתוח באמצע?"
        name={`${nameId}-middle`}
        options={OPEN_AT_MIDDLE_CHOICES}
        value={draft.presentedOpenAtMiddle}
        columns="grid-cols-3"
        onChange={(presentedOpenAtMiddle) => {
          update({ presentedOpenAtMiddle });
        }}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        {fixedRecording ? (
          <div className="text-sm">
            <p className="font-medium text-ink">הקטע שנצפה</p>
            <p className="mt-1.5 text-ink-2">
              <LtrText mono className="text-ink">
                {fixedRecording.id}
              </LtrText>{' '}
              (הקטע המוצג)
            </p>
          </div>
        ) : (
          <Field
            label="הקטע שנצפה"
            error={errorText(errors, 'recordingId')}
            hint={
              recordings.length === 0
                ? 'אין קטע שסווג לתנאי זה. הסיווג נעשה בעמוד ההקלטות.'
                : 'מוצגים הקטעים שסווגו לתנאי הכתב המומצא, לפי מועד ההתחלה.'
            }
          >
            {(control) => (
              <SelectInput
                {...control}
                dir="ltr"
                value={draft.recordingId}
                options={recordingOptions}
                onChange={(recordingId) => {
                  update({ recordingId });
                }}
              />
            )}
          </Field>
        )}

        <Field
          label="זמן הפעולה בווידאו (לא חובה)"
          error={errorText(errors, 'firstTurnTime')}
          hint="זמן הנגן מתחילת קובץ הווידאו: שניות (12.5) או דקות:שניות (1:05.250). ריק – לא ידוע."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              disabled={noTurn}
              value={draft.firstTurnTime}
              onChange={(event) => {
                update({ firstTurnTime: event.target.value });
              }}
              className={INPUT_CLASS}
            />
          )}
        </Field>
      </div>

      {playerTime === undefined ? null : (
        <div className="space-y-1.5">
          <Button
            icon={<Clock size={16} aria-hidden="true" />}
            disabled={!canCapture}
            onClick={() => {
              if (playerTime === null) return;
              update({ firstTurnTime: formatRecordingTime(Math.round(playerTime * 1000)) });
            }}
          >
            קליטת הזמן מהנגן המושהה
          </Button>
          <p className="text-xs leading-relaxed text-ink-2">
            {noTurn
              ? 'כשלא היה דפדוף אין זמן לרשום.'
              : canCapture
                ? 'הזמן נקלט מהנגן, ואפשר לתקן אותו ידנית לפני השמירה.'
                : 'הקליטה זמינה כשהווידאו אושר כשייך לקטע והנגן מושהה ברגע הפעולה.'}
          </p>
        </div>
      )}

      <p className="flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-ink-2">
        <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          הזמן הוא זמן הנגן בדפדפן מתחילת קובץ הווידאו של הקטע. הוא אינו חותמת הזמן של משקפי
          המעקב, ואינו מדויק לרמת פריים.
        </span>
      </p>

      <p className="text-sm text-ink-2">
        {reviewer === null ? (
          <span className="text-danger-ink">
            לחברות שלך במחקר לא הוגדר קוד חוקר/ת, ולכן אי אפשר לרשום תצפית.
          </span>
        ) : (
          <>
            הסוקר/ת: <LtrText mono className="text-ink">{reviewer}</LtrText> (המשתמש/ת המחובר/ת).
            מועד הסקירה נקבע בשמירה.
          </>
        )}
      </p>
      {errorText(errors, 'coderId') ? (
        <p className="text-sm text-danger-ink">{errorText(errors, 'coderId')}</p>
      ) : null}

      {saveBlockedReason !== null ? (
        <p className="text-sm text-warning-ink">{saveBlockedReason}</p>
      ) : null}
      {savedMessage && !isDirty ? (
        <p role="status" className="text-sm text-success-ink">
          התצפית נשמרה.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated || saveBlockedReason !== null || reviewer === null}
          aria-busy={isBusy}
        >
          {coding ? 'שמירת התיקון' : 'שמירת התצפית'}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
