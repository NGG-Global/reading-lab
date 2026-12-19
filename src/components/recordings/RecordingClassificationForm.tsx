import { CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import type {
  ClassificationStatus,
  ExperimentalCondition,
  QualityFlag,
  Recording,
  StudyDataset,
} from '../../models';
import {
  buildClassificationChanges,
  CLASSIFICATION_STATUSES,
  createClassificationDraft,
  findClassificationDeviations,
  FICTIONAL_BOOK,
  isReopening,
  resolveDraftCondition,
  STORYBOOK_LANGUAGES,
  validateClassificationDraft,
  type ClassificationDraft,
} from '../../services/recordingClassification';
import { listClassificationTargets, QUALITY_FLAGS } from '../../services/recordingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import {
  CLASSIFICATION_DEVIATION_LABELS,
  CLASSIFICATION_STATUS_HINTS,
  CLASSIFICATION_STATUS_LABELS,
  CONDITION_TYPE_LABELS,
  PRINTED_LANGUAGE_LABELS,
  QUALITY_FLAG_LABELS,
} from '../../utils/labels';
import { errorText, focusFirstInvalidField, toOptions } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

const FLAG_OPTIONS = toOptions<QualityFlag>(QUALITY_FLAG_LABELS, QUALITY_FLAGS);

/** תווית לתנאי: סוג התנאי, הספר והשפה כפי שתועדו במפגש, ומספר ההקלטות שכבר שויכו אליו. */
export function conditionLabel(
  condition: ExperimentalCondition,
  dataset: StudyDataset,
  recordingId: string,
): string {
  const story = dataset.stories.find((entry) => entry.id === condition.storyId)?.titleHe;
  const language =
    condition.printedLanguage === null ? null : PRINTED_LANGUAGE_LABELS[condition.printedLanguage];
  const others = dataset.recordings.filter(
    (entry) => entry.conditionId === condition.id && entry.id !== recordingId,
  ).length;
  const parts = [
    CONDITION_TYPE_LABELS[condition.type],
    condition.type === 'fictional_script' ? null : (story ?? 'הספר לא תועד'),
    language ?? 'השפה לא תועדה',
  ].filter((part): part is string => part !== null);
  const suffix = others > 0 ? ` (${formatNumber(others)} הקלטות נוספות משויכות)` : '';
  return `${parts.join(' · ')}${suffix}`;
}

/** מהדורה בקטלוג: הספר בכתב המומצא, או ספר סיפור ושפת ההדפסה שלו. */
interface Edition {
  value: string;
  label: string;
  book: string;
  printedLanguage: ClassificationDraft['printedLanguage'];
}

function listEditions(dataset: StudyDataset): Edition[] {
  return [
    {
      value: FICTIONAL_BOOK,
      label: 'הספר בכתב המומצא',
      book: FICTIONAL_BOOK,
      printedLanguage: '',
    },
    ...dataset.stories.flatMap((story) =>
      STORYBOOK_LANGUAGES.map((language) => ({
        value: `${story.id}|${language}`,
        label: `${story.titleHe} · מודפס ב${language === 'hebrew' ? 'עברית' : 'אנגלית'}`,
        book: story.id,
        printedLanguage: language,
      })),
    ),
  ];
}

function editionValue(draft: ClassificationDraft): string {
  if (draft.book === FICTIONAL_BOOK) return FICTIONAL_BOOK;
  if (draft.book === '' || draft.printedLanguage === '') return '';
  return `${draft.book}|${draft.printedLanguage}`;
}

interface ChoiceGroupProps<T extends string> {
  legend: string;
  name: string;
  options: readonly { value: T; label: string; hint?: string }[];
  value: T | '';
  onChange: (value: T) => void;
  error?: string | null;
  columns?: string;
}

/** בחירה יחידה בכפתורי רדיו גדולים, נוחים למגע. הבחירה מסומנת בעיגול מלא ולא בצבע בלבד. */
function ChoiceGroup<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
  columns = 'sm:grid-cols-2',
}: ChoiceGroupProps<T>) {
  const errorId = useId();
  return (
    <fieldset
      className="min-w-0"
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <div className={cn('mt-1.5 grid grid-cols-1 gap-2', columns)}>
        {options.map((option) => {
          const isChecked = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                isChecked
                  ? 'border-accent bg-accent-soft text-accent-ink'
                  : 'border-line-strong bg-surface text-ink hover:bg-surface-hover',
                error && !isChecked && 'border-danger',
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={isChecked}
                aria-invalid={error ? true : undefined}
                onChange={() => {
                  onChange(option.value);
                }}
                className="mt-0.5 size-4 shrink-0 accent-[var(--color-teal-700)]"
              />
              <span className="min-w-0">
                <span className={cn('block', isChecked && 'font-medium')}>{option.label}</span>
                {option.hint ? (
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-2">
                    {option.hint}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      {error ? (
        <p id={errorId} className="mt-1 text-sm text-danger-ink">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function Note({ tone, children }: { tone: 'info' | 'warning'; children: ReactNode }) {
  const Icon = tone === 'warning' ? TriangleAlert : Info;
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-sm leading-relaxed',
        tone === 'warning'
          ? 'border-warning-line bg-warning-soft text-warning-ink'
          : 'border-line bg-surface-sunken text-ink-2',
      )}
    >
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

interface RecordingClassificationFormProps {
  dataset: StudyDataset;
  recording: Recording;
  /** מדווח לרכיב המכיל אם יש בטופס שינויים שלא נשמרו, לאזהרה לפני מעבר או סגירה. */
  onDirtyChange: (isDirty: boolean) => void;
  /** בתור הסיווג: גם דגלי האיכות נערכים כאן ונשמרים באותה פעולה. */
  withQualityFlags?: boolean;
  /** סיבה שבגללה אי אפשר לשמור כעת (למשל וידאו שטרם אושר כשייך להקלטה). */
  saveBlockedReason?: string | null;
  /** נקרא רק לאחר שהשמירה אושרה במאגר. */
  onSaved?: () => void;
  submitLabel?: string;
  /** פעולות נוספות בשורת הכפתורים, למשל דילוג בתור. */
  extraActions?: ReactNode;
}

/**
 * סקירת הסיווג של קטע: תוצאת הסקירה, הספר ושפת ההדפסה שנראו בווידאו, והשיוך לתנאי
 * של המפגש. השיוך נקבע רק כשתנאי אחד בדיוק תועד עם אותו ספר ואותה שפה; אחרת הסוקר/ת
 * בוחר/ת במפורש. דבר אינו נגזר מסדר, ממשך או ממספר הקטעים. הכול נשמר כעדכון אחד של
 * ההקלטה, בגרסה שעליה התבססה העריכה.
 */
export function RecordingClassificationForm({
  dataset,
  recording,
  onDirtyChange,
  withQualityFlags = false,
  saveBlockedReason = null,
  onSaved,
  submitLabel = 'שמירת הסיווג',
  extraActions,
}: RecordingClassificationFormProps) {
  const { versions } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const source = useMemo(() => createClassificationDraft(recording), [recording]);
  const recordVersions = useMemo(
    () => pickVersions(versions, [recording.id]),
    [versions, recording.id],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [savedMessage, setSavedMessage] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  useReportUnsaved(isDirty);
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);
  const formId = useId();
  const radioName = useId();

  const targets = listClassificationTargets(dataset, recording);
  const editions = useMemo(() => listEditions(dataset), [dataset]);
  const errors = validateClassificationDraft(dataset, recording, draft);
  const visibleErrors = showErrors ? errors : {};
  const resolved = resolveDraftCondition(dataset, recording, draft);
  const currentCondition =
    recording.conditionId === null
      ? null
      : (targets.find((condition) => condition.id === recording.conditionId) ?? null);

  const update = (next: Partial<ClassificationDraft>) => {
    setSavedMessage(false);
    setDraft({ ...draft, ...next });
  };

  // השיוך שיישמר, כדי להציג מראש ביטול או החלפה של שיוך קיים.
  const resultingConditionId =
    draft.status === 'verified'
      ? resolved.conditionId
      : draft.status === 'pending' && !isReopening(recording, draft)
        ? recording.conditionId
        : null;
  const resultingCondition =
    resultingConditionId === null
      ? null
      : (targets.find((condition) => condition.id === resultingConditionId) ?? null);
  const deviations =
    draft.status === 'verified' && resolved.observation !== null && resolved.conditionId !== null
      ? findClassificationDeviations(dataset, {
          ...recording,
          classificationStatus: 'verified',
          conditionId: resolved.conditionId,
          observedStoryId: resolved.observation.storyId,
          observedPrintedLanguage: resolved.observation.printedLanguage,
        })
      : [];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isDirty || saveBlockedReason !== null) return;
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    setSavedMessage(false);
    void save(
      withExpectedVersions(buildClassificationChanges(dataset, recording, draft), baseVersions),
      `סקירת הסיווג של ההקלטה ${recording.id}: ${CLASSIFICATION_STATUS_LABELS[draft.status]}`,
    ).then((outcome) => {
      if (!outcome.ok) return;
      markSaved();
      setShowErrors(false);
      setSavedMessage(true);
      onSaved?.();
    });
  };

  if (targets.length === 0) {
    return (
      <p className="text-sm text-ink-2">
        למפגש של הקלטה זו לא נמצאו תנאי ניסוי, ולכן אי אפשר לסווג אותה כאן.
      </p>
    );
  }

  const explicitOptions =
    resolved.match?.kind === 'several' ? resolved.match.conditions : targets;

  return (
    <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-4">
      <SaveFeedback
        failure={failure}
        isOutdated={isOutdated}
        onReloadLatest={() => {
          setSavedMessage(false);
          setShowErrors(false);
          reloadLatest(reset);
        }}
      />

      <ChoiceGroup<ClassificationStatus>
        legend="תוצאת הסקירה"
        name={`${radioName}-status`}
        options={CLASSIFICATION_STATUSES.map((status) => ({
          value: status,
          label: CLASSIFICATION_STATUS_LABELS[status],
          hint: CLASSIFICATION_STATUS_HINTS[status],
        }))}
        value={draft.status}
        onChange={(status) => {
          update({ status });
        }}
      />

      {draft.status === 'verified' ? (
        <>
          <ChoiceGroup
            legend="הספר שנראה בקטע"
            name={`${radioName}-edition`}
            options={editions.map(({ value, label }) => ({ value, label }))}
            value={editionValue(draft)}
            error={errorText(visibleErrors, 'book') ?? errorText(visibleErrors, 'printedLanguage')}
            onChange={(value) => {
              const edition = editions.find((entry) => entry.value === value);
              if (edition) {
                update({
                  book: edition.book,
                  printedLanguage: edition.printedLanguage,
                  conditionId: '',
                });
              }
            }}
          />
          <p className="text-xs leading-relaxed text-ink-2">
            מתועדת שפת הטקסט המודפס בספר. ההקראה בשני תנאי הקריאה המשותפת היא בעברית, בכל
            מהדורה.
          </p>

          {resolved.match?.kind === 'exact' ? (
            <Note tone="info">
              הקטע ישויך לתנאי שתועד במפגש עם ספר ושפה אלה:{' '}
              <span className="font-medium text-ink">
                {conditionLabel(resolved.match.condition, dataset, recording.id)}
              </span>
            </Note>
          ) : null}
          {resolved.match !== null && resolved.match.kind !== 'exact' ? (
            <>
              <Note tone="warning">
                {resolved.match.kind === 'none'
                  ? 'הספר והשפה שנבחרו אינם תואמים אף תנאי שתועד במפגש. יש לבחור את התנאי במפורש. ההבדל יישמר כחריגה מהפרוטוקול לבדיקה, ותיעוד התנאי לא ישתנה.'
                  : 'כמה תנאים במפגש תועדו עם ספר ושפה אלה. יש לבחור את התנאי במפורש.'}
              </Note>
              <Field
                label="התנאי שאליו שייך הקטע"
                error={errorText(visibleErrors, 'conditionId')}
                className="max-w-xl"
              >
                {(control) => (
                  <SelectInput
                    {...control}
                    value={draft.conditionId}
                    options={[
                      { value: '', label: 'יש לבחור תנאי' },
                      ...explicitOptions.map((condition) => ({
                        value: condition.id,
                        label: conditionLabel(condition, dataset, recording.id),
                      })),
                    ]}
                    onChange={(conditionId) => {
                      update({ conditionId });
                    }}
                  />
                )}
              </Field>
            </>
          ) : null}
          {deviations.length > 0 ? (
            <Note tone="warning">
              <p className="font-medium">חריגה מהפרוטוקול, תישמר לבדיקה:</p>
              <ul className="mt-1 list-disc space-y-0.5 ps-5">
                {deviations.map((deviation) => (
                  <li key={deviation}>{CLASSIFICATION_DEVIATION_LABELS[deviation]}</li>
                ))}
              </ul>
            </Note>
          ) : null}
        </>
      ) : null}

      {currentCondition !== null && resultingConditionId !== recording.conditionId ? (
        <Note tone="warning">
          השיוך הנוכחי של הקטע לתנאי{' '}
          <span className="font-medium">{CONDITION_TYPE_LABELS[currentCondition.type]}</span>
          {resultingCondition === null
            ? ' יבוטל בשמירה.'
            : ` יוחלף בשמירה בתנאי ${CONDITION_TYPE_LABELS[resultingCondition.type]}.`}
        </Note>
      ) : null}
      {draft.status === 'pending' && currentCondition !== null && !isReopening(recording, draft) ? (
        <p className="text-xs leading-relaxed text-ink-2">
          הקטע משויך לתנאי {CONDITION_TYPE_LABELS[currentCondition.type]} מסיווג קודם, וטרם אומת
          בצפייה. שמירה כממתינה משאירה את השיוך.
        </p>
      ) : null}

      {withQualityFlags ? (
        <div className="space-y-1.5">
          <CheckboxGroup
            legend="דגלי איכות"
            options={FLAG_OPTIONS}
            values={draft.qualityFlags}
            onChange={(qualityFlags) => {
              update({ qualityFlags });
            }}
          />
          <p className="text-xs leading-relaxed text-ink-2">
            דגל מתעד ממצא לבדיקה בלבד. הקלטה שנקטעה אינה מוצאת מהמחקר, וההחלטה נשארת בידי
            הצוות.
          </p>
        </div>
      ) : null}

      {saveBlockedReason !== null ? (
        <p className="text-sm text-warning-ink">{saveBlockedReason}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          type="submit"
          disabled={!isDirty || isBusy || isOutdated || saveBlockedReason !== null}
          aria-busy={isBusy}
        >
          {submitLabel}
        </Button>
        {isDirty ? (
          <Button
            disabled={isBusy}
            onClick={() => {
              setShowErrors(false);
              reset();
            }}
          >
            ביטול השינויים
          </Button>
        ) : null}
        {extraActions}
        <p role="status" className="text-sm text-success-ink">
          {savedMessage && !isDirty ? (
            <span className="inline-flex items-center gap-1.5">
              <CircleCheck size={16} aria-hidden="true" />
              הסיווג נשמר.
            </span>
          ) : null}
        </p>
      </div>
    </form>
  );
}
