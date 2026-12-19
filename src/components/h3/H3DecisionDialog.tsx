import { TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useReviewerCode } from '../../hooks/useWorkspace';
import type { H3DecisionReason, StudyDataset, ValidationErrors } from '../../models';
import {
  assessChildH3,
  H3_DECISION_REASONS,
  type H3ChildAssessment,
} from '../../services/h3Assessment';
import {
  buildH3DecisionChanges,
  createH3DecisionDraft,
  isDraftReasonRequired,
  validateH3DecisionDraft,
  type H3DecisionDraft,
} from '../../services/h3DecisionEditing';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import {
  FIRST_TURN_LABELS,
  H3_DECISION_REASON_LABELS,
  H3_EXCLUSION_REASON_LABELS,
  H3_FLAG_LABELS,
} from '../../utils/labels';
import { errorText, focusFirstInvalidField, toOptions, withEmptyOption } from '../participants/formHelpers';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { ObservationDetails } from './ObservationDetails';

const REASON_OPTIONS = withEmptyOption(
  toOptions<H3DecisionReason>(H3_DECISION_REASON_LABELS, H3_DECISION_REASONS),
  'ללא נימוק',
);

/** ההערכה שתתקבל אם הטיוטה תישמר: אותה פונקציה שמחשבת את המסך ואת הייצוא. */
function previewOutcome(
  dataset: StudyDataset,
  assessment: H3ChildAssessment,
  draft: H3DecisionDraft,
  reviewer: string,
): H3ChildAssessment['outcome'] | null {
  if (draft.outcome === '' || (draft.outcome === 'approved' && draft.codingId === '')) return null;
  const changes = buildH3DecisionChanges(dataset, assessment.child.id, draft, assessment.decision, {
    reviewer,
    now: new Date(),
  });
  const [decision] = changes.h3Decisions ?? [];
  if (!decision) return null;
  const others = dataset.h3Decisions.filter((entry) => entry.id !== decision.id);
  return assessChildH3({ ...dataset, h3Decisions: [...others, decision] }, assessment.child)
    .outcome;
}

interface H3DecisionDialogProps {
  dataset: StudyDataset;
  assessment: H3ChildAssessment;
  onClose: () => void;
}

/**
 * הכרעת H3 לילד/ה: בחירה מפורשת של התצפית שנכנסת לניתוח, או החרגה. אין בחירה
 * מוקדמת: גם כשיש תצפית אחת, הסוקר/ת בוחר/ת בה. כשיש דגל לבדיקה (כמה מפגשים, תצפיות
 * סותרות, פעולה ראשונה בסיוע, תחילה שלא צולמה) נדרש גם נימוק. ההכרעה נרשמת בשם
 * המשתמש/ת המחובר/ת, ומועדה נקבע בשמירה.
 */
export function H3DecisionDialog({ dataset, assessment, onClose }: H3DecisionDialogProps) {
  const { versions } = useStudyData();
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const formId = useId();
  const radioName = useId();
  const existing = assessment.decision;
  const source = useMemo(() => createH3DecisionDraft(existing), [existing]);
  const recordVersions = useMemo(
    () => (existing ? pickVersions(versions, [existing.id]) : {}),
    [versions, existing],
  );
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset } = useDraft(
    source,
    recordVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  useReportUnsaved(isDirty);
  const { guard, dialog } = useUnsavedGuard(isDirty);

  const reasonRequired = isDraftReasonRequired(draft, assessment);
  const preview = reviewer === null ? null : previewOutcome(dataset, assessment, draft, reviewer);
  const allFlags = [
    ...new Set([
      ...assessment.childFlags,
      ...assessment.observations.flatMap((observation) => observation.flags),
    ]),
  ];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateH3DecisionDraft(draft, assessment, reviewer);
    setErrors(nextErrors);
    if (hasErrors(nextErrors) || reviewer === null) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    const changes = buildH3DecisionChanges(dataset, assessment.child.id, draft, existing, {
      reviewer,
      now: new Date(),
    });
    void save(
      withExpectedVersions(changes, baseVersions),
      `הכרעת H3 לנבדק ${assessment.child.code}`,
    ).then((outcome) => {
      if (outcome.ok) onClose();
    });
  };

  const close = () => {
    guard(onClose);
  };

  return (
    <Modal
      title={`הכרעת H3 · נבדק ${assessment.child.code}`}
      description="בחירה מפורשת של התצפית שנכנסת לניתוח, או החרגה מנומקת. ההכרעה אינה משנה אף תצפית."
      onClose={close}
      footer={
        <>
          <Button onClick={close}>ביטול</Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={isBusy || isOutdated || reviewer === null}
            aria-busy={isBusy}
          >
            {existing ? 'שמירת התיקון' : 'שמירת ההכרעה'}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="space-y-5">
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

        {allFlags.length > 0 ? (
          <div className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning-ink">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert size={16} aria-hidden="true" />
              נדרשת בדיקה: המערכת אינה מכריעה במקרים אלה בעצמה.
            </p>
            <ul className="mt-1 space-y-0.5">
              {allFlags.map((flag) => (
                <li key={flag}>• {H3_FLAG_LABELS[flag]}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <fieldset
          className="min-w-0"
          aria-invalid={errors.codingId || errors.outcome ? true : undefined}
        >
          <legend className="text-sm font-medium text-ink">
            {`התצפית שתיכנס לניתוח (${formatNumber(assessment.observations.length)} תצפיות, לפי סדר המפגשים והקטעים)`}
          </legend>
          <ol className="mt-2 space-y-2">
            {assessment.observations.map((observation) => {
              const checked = draft.outcome === 'approved' && draft.codingId === observation.coding.id;
              return (
                <li key={observation.coding.id}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                      checked ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface hover:bg-surface-hover',
                    )}
                  >
                    <input
                      type="radio"
                      name={radioName}
                      checked={checked}
                      aria-invalid={errors.codingId ? true : undefined}
                      onChange={() => {
                        setDraft({ ...draft, outcome: 'approved', codingId: observation.coding.id });
                      }}
                      className="mt-1 size-4 shrink-0 accent-[var(--color-teal-700)]"
                    />
                    <span className="min-w-0 flex-1 space-y-1.5">
                      <span className="block text-sm font-medium text-ink">
                        מפגש {formatNumber(observation.session.sequence)} · תצפית{' '}
                        <LtrText mono>{observation.coding.id}</LtrText>
                      </span>
                      <ObservationDetails
                        coding={observation.coding}
                        clipPosition={observation.clipPosition}
                        clipCount={observation.clipCount}
                        flags={observation.flags}
                      />
                    </span>
                  </label>
                </li>
              );
            })}
            <li>
              <label
                className={cn(
                  'flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                  draft.outcome === 'excluded'
                    ? 'border-accent bg-accent-soft'
                    : 'border-line-strong bg-surface hover:bg-surface-hover',
                )}
              >
                <input
                  type="radio"
                  name={radioName}
                  checked={draft.outcome === 'excluded'}
                  onChange={() => {
                    setDraft({ ...draft, outcome: 'excluded', codingId: '' });
                  }}
                  className="mt-0.5 size-4 shrink-0 accent-[var(--color-teal-700)]"
                />
                <span className="text-ink">החרגת הילד/ה מ-H3 (אף תצפית אינה נכנסת לניתוח)</span>
              </label>
            </li>
          </ol>
          {errorText(errors, 'codingId') ?? errorText(errors, 'outcome') ? (
            <p className="mt-1 text-sm text-danger-ink">
              {errorText(errors, 'codingId') ?? errorText(errors, 'outcome')}
            </p>
          ) : null}
        </fieldset>

        <Field
          label={reasonRequired ? 'נימוק ההכרעה (חובה)' : 'נימוק ההכרעה (לא חובה)'}
          error={errorText(errors, 'reason')}
          hint={
            reasonRequired
              ? 'בהחרגה, וכשיש דגל לבדיקה, יש לבחור נימוק.'
              : 'אין דגל לבדיקה בתצפית שנבחרה.'
          }
        >
          {(control) => (
            <SelectInput
              {...control}
              value={draft.reason}
              options={REASON_OPTIONS}
              onChange={(reason) => {
                setDraft({ ...draft, reason });
              }}
            />
          )}
        </Field>

        <div className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm">
          <p className="font-medium text-ink">התוצאה לניתוח אם ההכרעה תישמר</p>
          {preview === null ? (
            <p className="mt-1 text-ink-2">טרם נבחרה תצפית או החרגה.</p>
          ) : preview.status === 'eligible' ? (
            <p className="mt-1 text-ink">
              <LtrText mono>{`first_turn = ${preview.firstTurn}, hebrew_consistent = ${String(preview.hebrewConsistent)}`}</LtrText>
              <span className="block text-ink-2">
                {FIRST_TURN_LABELS[preview.firstTurn]} · מוסכמה{' '}
                <LtrText mono>{preview.conventionVersion}</LtrText>
              </span>
            </p>
          ) : (
            <p className="mt-1 text-ink">
              לא ייכנס/תיכנס לקובץ הניתוח: {H3_EXCLUSION_REASON_LABELS[preview.reason]}
              <span className="block text-ink-2">
                <LtrText mono>{`hebrew_consistent = –`}</LtrText> (חסר)
              </span>
            </p>
          )}
        </div>

        <p className="text-sm text-ink-2">
          {reviewer === null ? (
            <span className="text-danger-ink">
              לחברות שלך במחקר לא הוגדר קוד חוקר/ת, ולכן אי אפשר לרשום הכרעה.
            </span>
          ) : (
            <>
              המכריע/ה: <LtrText mono className="text-ink">{reviewer}</LtrText> (המשתמש/ת
              המחובר/ת). מועד ההכרעה נקבע בשמירה.
            </>
          )}
        </p>
      </form>
      {dialog}
    </Modal>
  );
}
