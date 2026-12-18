import { ListOrdered, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import type {
  CounterbalancingOrder,
  InterruptionReason,
  ParticipationStatus,
  PrintedLanguage,
  SessionCompletionReason,
  SessionStatus,
  StudyDataset,
  ValidationErrors,
} from '../../models';
import {
  applyAssignedOrder,
  buildSessionChanges,
  getSessionWarnings,
  validateSessionDraft,
  type ConditionDraft,
  type SessionDraft,
  type SessionWarning,
} from '../../services/sessionEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import {
  CONDITION_TYPE_LABELS,
  COUNTERBALANCING_ORDER_LABELS,
  INTERRUPTION_REASON_LABELS,
  PARTICIPATION_STATUS_LABELS,
  PRINTED_LANGUAGE_LABELS,
  PROTOCOL_DEVIATION_LABELS,
  SESSION_COMPLETION_REASON_LABELS,
  SESSION_STATUS_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';
import { ExperimentSequence } from './ExperimentSequence';
import { FormActions } from './FormActions';
import { ReadOnlyFieldset } from './ReadOnlyFieldset';
import { errorText, focusFirstInvalidField, toOptions, withEmptyOption } from './formHelpers';

const INTERRUPTION_ORDER: readonly InterruptionReason[] = [
  'refused_glasses',
  'removed_glasses',
  'child_distress',
  'child_fatigue',
  'loss_of_interest',
  'caregiver_request',
  'technical_failure',
  'time_limit',
  'other',
];

const STATUS_OPTIONS = toOptions<SessionStatus>(SESSION_STATUS_LABELS, [
  'scheduled',
  'completed',
  'cancelled',
]);
const PARTICIPATION_OPTIONS = toOptions<ParticipationStatus>(PARTICIPATION_STATUS_LABELS, [
  'unknown',
  'none',
  'partial',
  'full',
]);
const ORDER_OPTIONS = withEmptyOption(
  toOptions<CounterbalancingOrder>(COUNTERBALANCING_ORDER_LABELS, ['A', 'B', 'C', 'D']),
  'טרם נקבע',
);
const COMPLETION_OPTIONS = withEmptyOption(
  toOptions<SessionCompletionReason>(SESSION_COMPLETION_REASON_LABELS, [
    'protocol_completed',
    'ended_early',
    'not_started',
    'no_show',
    'illness',
    'family_cancelled',
    'lab_cancelled',
  ]),
  'לא תועד',
);
const INTERRUPTION_OPTIONS = toOptions(INTERRUPTION_REASON_LABELS, INTERRUPTION_ORDER);
const CONDITION_INTERRUPTION_OPTIONS = withEmptyOption(INTERRUPTION_OPTIONS, 'ללא הפסקה');
const LANGUAGE_OPTIONS = withEmptyOption(
  toOptions<PrintedLanguage>(PRINTED_LANGUAGE_LABELS, ['fictional_script', 'hebrew', 'english']),
  'לא תועד',
);
const POSITION_OPTIONS: { value: ConditionDraft['presentationOrder']; label: string }[] = [
  { value: '', label: 'לא תועד / לא הוצג' },
  { value: '1', label: 'ראשון' },
  { value: '2', label: 'שני' },
  { value: '3', label: 'שלישי' },
];

function warningText(warning: SessionWarning): string {
  switch (warning.kind) {
    case 'deviation':
      return `חריגה מהפרוטוקול: ${PROTOCOL_DEVIATION_LABELS[warning.code]}.`;
    case 'participation_differs_from_conditions':
      return `מידת ההשתתפות במפגש אינה תואמת את שלושת התנאים (לפי התנאים: ${PARTICIPATION_STATUS_LABELS[warning.derived]}).`;
    case 'participation_without_completed_session':
      return 'נרשמה השתתפות במפגש שאינו מסומן כמפגש שהושלם.';
  }
}

interface SessionFormProps {
  dataset: StudyDataset;
  childId: string;
  /** `null` – מפגש חדש. */
  sessionId: string | null;
  source: SessionDraft;
  researcherIds: readonly string[];
  onSaved: (sessionId: string) => void;
  /** ביטול יצירת מפגש חדש. */
  onDiscardNew?: () => void;
  onDirtyChange: (isDirty: boolean) => void;
}

/** טופס מפגש: פרטי המפגש, מידת ההשתתפות ושלושת תנאי הניסוי. */
export function SessionForm({
  dataset,
  childId,
  sessionId,
  source,
  researcherIds,
  onSaved,
  onDiscardNew,
  onDirtyChange,
}: SessionFormProps) {
  const { versions, researcherCodes } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  // המפגש ושלוש רשומות התנאי שלו נשמרים יחד, ולכן כולם נבדקים בשמירה.
  const recordVersions = useMemo(
    () =>
      sessionId === null
        ? {}
        : pickVersions(versions, [
            sessionId,
            ...dataset.conditions
              .filter((condition) => condition.sessionId === sessionId)
              .map((condition) => condition.id),
          ]),
    [versions, dataset.conditions, sessionId],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  const isNew = sessionId === null;
  const needsSaving = isDirty || isNew;
  useReportUnsaved(isDirty);
  // במסד הנתונים: קודי החוקרים הפעילים במחקר, וקוד שכבר שמור במפגש.
  const researcherOptions = researcherCodes ?? researcherIds;
  const allowedResearchers = useMemo(
    () => (researcherCodes ? [...researcherCodes, source.researcherId] : null),
    [researcherCodes, source.researcherId],
  );

  useEffect(() => {
    onDirtyChange(needsSaving);
    return () => {
      onDirtyChange(false);
    };
  }, [needsSaving, onDirtyChange]);

  const warnings = useMemo(() => getSessionWarnings(dataset, draft), [dataset, draft]);
  const derivedParticipation = warnings.find(
    (warning) => warning.kind === 'participation_differs_from_conditions',
  );

  const updateCondition = (type: ConditionDraft['type'], patch: Partial<ConditionDraft>) => {
    setDraft({
      ...draft,
      conditions: draft.conditions.map((condition) =>
        condition.type === type ? { ...condition, ...patch } : condition,
      ),
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateSessionDraft(draft, allowedResearchers);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }

    const saved = buildSessionChanges(dataset, childId, sessionId, draft);
    void save(
      withExpectedVersions(saved.changes, baseVersions),
      isNew ? 'נוסף מפגש' : 'עודכנו פרטי המפגש',
    ).then((outcome) => {
      if (!outcome.ok) return;
      markSaved();
      onSaved(outcome.createdIds[saved.sessionId] ?? saved.sessionId);
    });
  };

  const storyOptions = [
    { value: '', label: 'לא תועד' },
    ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe })),
  ];

  return (
    <form noValidate onSubmit={handleSubmit}>
      <ReadOnlyFieldset className="space-y-6">
        <ExperimentSequence draft={draft} stories={dataset.stories} />

        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-ink">פרטי המפגש</legend>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              label="תאריך הניסוי"
              error={errorText(errors, 'experimentDate')}
              hint="שדה ריק – התאריך לא תועד או טרם נקבע."
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={draft.experimentDate}
                  onChange={(event) => {
                    setDraft({ ...draft, experimentDate: event.target.value });
                  }}
                  className={INPUT_CLASS}
                />
              )}
            </Field>
            <Field label="סטטוס המפגש">
              {(control) => (
                <SelectInput
                  {...control}
                  value={draft.status}
                  options={STATUS_OPTIONS}
                  onChange={(status) => {
                    setDraft({ ...draft, status });
                  }}
                />
              )}
            </Field>
            <Field
              label="גיל בחודשים ביום הניסוי"
              error={errorText(errors, 'ageMonths')}
              hint="אפשר להזין ערך עשרוני, למשל 33.4. שדה ריק – הגיל לא תועד."
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={draft.ageMonths}
                  onChange={(event) => {
                    setDraft({ ...draft, ageMonths: event.target.value });
                  }}
                  className={INPUT_CLASS}
                />
              )}
            </Field>
            <Field
              label="מזהה חוקר/ת"
              error={errorText(errors, 'researcherId')}
              hint="מזהה בלבד, ללא שם."
            >
              {(control) => (
                <>
                  <input
                    {...control}
                    type="text"
                    dir="ltr"
                    autoComplete="off"
                    list="session-form-researchers"
                    value={draft.researcherId}
                    onChange={(event) => {
                      setDraft({ ...draft, researcherId: event.target.value });
                    }}
                    className={INPUT_CLASS}
                  />
                  <datalist id="session-form-researchers">
                    {researcherOptions.map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <Field label="גרסת הפרוטוקול" error={errorText(errors, 'protocolVersion')}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  value={draft.protocolVersion}
                  onChange={(event) => {
                    setDraft({ ...draft, protocolVersion: event.target.value });
                  }}
                  className={INPUT_CLASS}
                />
              )}
            </Field>
            <Field label="מידת ההשתתפות במפגש">
              {(control) => (
                <SelectInput
                  {...control}
                  value={draft.participation}
                  options={PARTICIPATION_OPTIONS}
                  onChange={(participation) => {
                    setDraft({ ...draft, participation });
                  }}
                />
              )}
            </Field>
            <Field label="אופן סיום המפגש">
              {(control) => (
                <SelectInput
                  {...control}
                  value={draft.completionReason}
                  options={COMPLETION_OPTIONS}
                  onChange={(completionReason) => {
                    setDraft({ ...draft, completionReason });
                  }}
                />
              )}
            </Field>
          </div>
          <div className="mt-4">
            <CheckboxGroup
              legend="סיבות להפסקת הניסוי"
              options={INTERRUPTION_OPTIONS}
              values={draft.interruptionReasons}
              onChange={(interruptionReasons) => {
                setDraft({ ...draft, interruptionReasons });
              }}
            />
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold text-ink">סדר הספרים ושפת ההדפסה</legend>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="סדר האיזון שהוקצה" className="w-44">
              {(control) => (
                <SelectInput
                  {...control}
                  value={draft.assignedOrder}
                  options={ORDER_OPTIONS}
                  onChange={(assignedOrder) => {
                    setDraft({ ...draft, assignedOrder });
                  }}
                />
              )}
            </Field>
            <Button
              icon={<ListOrdered size={16} aria-hidden="true" />}
              disabled={draft.assignedOrder === ''}
              onClick={() => {
                setDraft(applyAssignedOrder(draft));
              }}
            >
              מילוי התנאים לפי הסדר שהוקצה
            </Button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-2">
            המילוי קובע את הספר, שפת ההדפסה וסדר ההצגה בשלושת התנאים. מידת ההשתתפות אינה משתנה,
            ואפשר לתקן כל ערך ידנית כאשר המפגש התנהל אחרת.
          </p>

          <div className="mt-4 space-y-4">
            {draft.conditions.map((condition) => {
              const prefix = `conditions.${condition.type}`;
              return (
                <fieldset
                  key={condition.type}
                  className="min-w-0 rounded-lg border border-line p-3 md:p-4"
                >
                  <legend className="px-1 text-sm font-semibold text-ink">
                    {CONDITION_TYPE_LABELS[condition.type]}
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {condition.type === 'fictional_script' ? null : (
                      <Field label="הספר שהוצג">
                        {(control) => (
                          <SelectInput
                            {...control}
                            value={condition.storyId}
                            options={
                              storyOptions.some((option) => option.value === condition.storyId)
                                ? storyOptions
                                : [
                                    ...storyOptions,
                                    { value: condition.storyId, label: condition.storyId },
                                  ]
                            }
                            onChange={(storyId) => {
                              updateCondition(condition.type, { storyId });
                            }}
                          />
                        )}
                      </Field>
                    )}
                    <Field label="שפת ההדפסה">
                      {(control) => (
                        <SelectInput
                          {...control}
                          value={condition.printedLanguage}
                          options={LANGUAGE_OPTIONS}
                          onChange={(printedLanguage) => {
                            updateCondition(condition.type, { printedLanguage });
                          }}
                        />
                      )}
                    </Field>
                    <Field label="מקום בסדר ההצגה">
                      {(control) => (
                        <SelectInput
                          {...control}
                          value={condition.presentationOrder}
                          options={POSITION_OPTIONS}
                          onChange={(presentationOrder) => {
                            updateCondition(condition.type, { presentationOrder });
                          }}
                        />
                      )}
                    </Field>
                    <Field label="מידת ההשתתפות בתנאי">
                      {(control) => (
                        <SelectInput
                          {...control}
                          value={condition.participation}
                          options={PARTICIPATION_OPTIONS}
                          onChange={(participation) => {
                            updateCondition(condition.type, { participation });
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      label="מספר הכפולות שהוצגו"
                      error={errorText(errors, `${prefix}.spreadsPresented`)}
                      hint="שדה ריק – לא תועד. אפס – לא הוצגה אף כפולה."
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          value={condition.spreadsPresented}
                          onChange={(event) => {
                            updateCondition(condition.type, {
                              spreadsPresented: event.target.value,
                            });
                          }}
                          className={INPUT_CLASS}
                        />
                      )}
                    </Field>
                    <Field label="סיבת ההפסקה בתנאי">
                      {(control) => (
                        <SelectInput
                          {...control}
                          value={condition.interruptionReason}
                          options={CONDITION_INTERRUPTION_OPTIONS}
                          onChange={(interruptionReason) => {
                            updateCondition(condition.type, { interruptionReason });
                          }}
                        />
                      )}
                    </Field>
                  </div>
                </fieldset>
              );
            })}
          </div>
        </fieldset>

        {warnings.length > 0 ? (
          <section
            aria-label="נקודות לבדיקה"
            className="rounded-lg border border-warning-line bg-warning-soft p-3 text-[0.8125rem] leading-5 text-[#5c3a0a]"
          >
            <p className="flex items-center gap-2 font-semibold">
              <TriangleAlert size={16} className="text-warning" aria-hidden="true" />
              נקודות לבדיקה
            </p>
            <ul className="mt-1.5 list-disc space-y-1 ps-6">
              {warnings.map((warning) => (
                <li key={warning.kind === 'deviation' ? warning.code : warning.kind}>
                  {warningText(warning)}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-relaxed">
              הנקודות אינן מונעות שמירה. הנתונים נשמרים כפי שהוזנו.
            </p>
            {derivedParticipation?.kind === 'participation_differs_from_conditions' ? (
              <Button
                className="mt-2"
                onClick={() => {
                  setDraft({ ...draft, participation: derivedParticipation.derived });
                }}
              >
                עדכון מידת ההשתתפות לפי התנאים
              </Button>
            ) : null}
          </section>
        ) : null}

        <FormActions
          isDirty={needsSaving}
          isBusy={isBusy}
          hasErrors={hasErrors(errors)}
          failure={failure}
          isOutdated={isOutdated}
          onReloadLatest={() => {
            setErrors({});
            reloadLatest(reset);
          }}
          saveLabel={isNew ? 'שמירת המפגש החדש' : 'שמירת המפגש'}
          onCancel={() => {
            setErrors({});
            if (isNew && onDiscardNew) {
              onDiscardNew();
            } else {
              reset();
            }
          }}
        />
      </ReadOnlyFieldset>
    </form>
  );
}
