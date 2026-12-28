import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useCanEdit, useReviewerCode } from '../../hooks/useWorkspace';
import type { CoverageCell, CoverageRow, SpreadDecisionKind, SpreadDecisionReason } from '../../models';
import { buildSpreadDecisionChanges, isValidSpreadReason, reasonsFor } from '../../services/spreadDecisions';
import { SPREAD_DECISION_LABELS, SPREAD_REASON_LABELS } from '../../utils/coverageLabels';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

type Choice = Exclude<SpreadDecisionKind, 'withdrawn'>;
const CHOICES: readonly { value: Choice; label: string; hint: string }[] = [
  { value: 'presented', label: SPREAD_DECISION_LABELS.presented, hint: 'נצפתה בהקלטה, או תועדה בזמן הניסוי.' },
  { value: 'not_presented', label: SPREAD_DECISION_LABELS.not_presented, hint: 'יוצאת מהמכנה, ונספרת בנפרד.' },
  { value: 'excluded', label: SPREAD_DECISION_LABELS.excluded, hint: 'אינה משנה מקטע שכבר אושר בניתוח.' },
];

const targetOf = (cell: CoverageCell) => ({
  conditionId: cell.conditionId,
  editionId: cell.editionId,
  sequence: cell.sequence,
  baseRevision: cell.decisionRevision,
});

/**
 * תיעוד מפורש של הצגת הכפולה. כל שמירה היא רשומה חדשה עם הסיבה, החוקר/ת והמועד; החלטה
 * קודמת אינה נמחקת, ואישורי המדידה אינם משתנים.
 */
export function SpreadDecisionForm({ row, cell, hasDecisions }: { row: CoverageRow; cell: CoverageCell; hasDecisions: boolean }) {
  const canEdit = useCanEdit();
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const [choice, setChoice] = useState<Choice | ''>('');
  const [reason, setReason] = useState<SpreadDecisionReason | ''>('');
  const [isBulk, setIsBulk] = useState(false);
  const { decision } = cell;
  const unknown = row.cells.filter((entry) => entry.presentation === 'unknown' && entry.decision === null);
  const reset = () => {
    setChoice('');
    setReason('');
  };
  const submit = (cells: readonly CoverageCell[], kind: SpreadDecisionKind, code: SpreadDecisionReason | null, description: string) => {
    if (reviewer === null) return;
    void save(buildSpreadDecisionChanges(cells.map(targetOf), kind, code, reviewer, new Date()), description).then((outcome) => {
      if (outcome.ok) reset();
    });
  };
  const reasons = choice === '' ? [] : reasonsFor(choice);
  const canSave = choice !== '' && isValidSpreadReason(choice, reason === '' ? null : reason);
  return (
    <div className="space-y-3">
      {decision === null ? (
        <p className="text-sm text-ink-2">לא נרשמה החלטה על הכפולה.</p>
      ) : (
        <p className="text-sm text-ink">
          {SPREAD_DECISION_LABELS[decision.decision]}
          {decision.reason === null ? '' : `: ${SPREAD_REASON_LABELS[decision.reason]}`}. החליט/ה <LtrText mono>{decision.decidedBy}</LtrText> ב-
          {formatDateTime(decision.decidedAt)} (גרסה {formatNumber(decision.revision)}).
        </p>
      )}
      {!hasDecisions ? (
        <p className="text-sm text-ink-2">תיעוד ההצגה של כפולות טרם הוקם במסד הנתונים (מיגרציה 0020). שאר העמוד פועל כרגיל.</p>
      ) : !canEdit ? null : reviewer === null ? (
        <p className="text-sm text-warning-ink">לחברות במחקר אין קוד חוקר/ת, ולכן אי אפשר לרשום החלטה.</p>
      ) : (
        <>
          <ChoiceGroup
            legend={decision === null ? 'החלטה' : 'החלטה חדשה'}
            name={`spread-decision-${cell.key}`}
            options={CHOICES}
            value={choice}
            columns="sm:grid-cols-3"
            onChange={(value) => {
              setChoice(value);
              setReason('');
            }}
          />
          {reasons.length === 0 ? null : (
            <Field label="הסיבה" className="max-w-sm">
              {(control) => (
                <SelectInput
                  {...control}
                  value={reason}
                  options={[{ value: '' as const, label: 'יש לבחור סיבה' }, ...reasons.map((value) => ({ value, label: SPREAD_REASON_LABELS[value] }))]}
                  onChange={setReason}
                />
              )}
            </Field>
          )}
          <SaveFeedback
            // רשומה קודמת באותה גרסה פירושה שמישהו החליט בינתיים, ולא שהוזן כפול.
            failure={failure === 'duplicate' ? 'conflict' : failure}
            onReloadLatest={() => {
              reloadLatest(reset);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={!canSave || isBusy}
              onClick={() => {
                if (choice !== '') submit([cell], choice, reason === '' ? null : reason, 'נרשמה החלטה על כפולה');
              }}
            >
              רישום ההחלטה
            </Button>
            {decision === null ? null : (
              <Button
                size="sm"
                disabled={isBusy}
                onClick={() => {
                  submit([cell], 'withdrawn', null, 'בוטלה החלטה על כפולה');
                }}
              >
                ביטול ההחלטה
              </Button>
            )}
            {unknown.length > 1 ? (
              <Button
                size="sm"
                disabled={isBusy}
                onClick={() => {
                  setIsBulk(true);
                }}
              >
                {`סימון ${formatNumber(unknown.length)} הכפולות שלא נקבעו כהוצגו`}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {isBulk ? (
        <ConfirmDialog
          title="תיעוד הצגה של כמה כפולות"
          confirmLabel="רישום"
          onCancel={() => {
            setIsBulk(false);
          }}
          onConfirm={() => {
            setIsBulk(false);
            submit(unknown, 'presented', null, 'תועדה הצגה של כפולות');
          }}
        >
          <p>
            {`${formatCount(unknown.length, 'כפולה אחת', 'כפולות')} בקריאה זו של נבדק/ת ${row.child.code} יירשמו כהוצגו, בשמך. יש לאשר רק אם נצפו כולן בהקלטה או תועדו בזמן הניסוי.`}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
