import type { CompletionField, ImportMode, Story } from '../../models';
import { countImportableRows, type ImportPreview } from '../../services/importPlan';
import {
  includesCompletion,
  includesCreation,
  selectAppliedCompletions,
  type CompletionPlan,
} from '../../services/importReconciliation';
import { formatCount, formatNumber } from '../../utils/format';
import { COMPLETION_FIELD_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { describeCompletionValue } from './completionText';
import { WizardActions } from './WizardActions';

interface ConfirmStepProps {
  preview: ImportPreview;
  stories: readonly Story[];
  mode: ImportMode;
  plan: CompletionPlan;
  replace: ReadonlySet<string>;
  includeReviewRows: boolean;
  onIncludeReviewRowsChange: (include: boolean) => void;
  isBusy: boolean;
  /** ייבוא למסד הנתונים המשותף: ללא ביטול, ובאישור נוסף. */
  isShared?: boolean;
  error: string | null;
  onCancel: () => void;
  onBack: () => void;
  onConfirm: () => void;
}

const FIELD_ORDER: readonly CompletionField[] = [
  'sex',
  'ageMonths',
  'firstBook',
  'secondBook',
  'questionnaire',
];

/** "לנבדק אחד" / "ל-3 נבדקים". */
function toCount(count: number, one: string, many: string): string {
  return count === 1 ? `ל${one}` : `ל-${formatNumber(count)} ${many}`;
}

function confirmLabel(mode: ImportMode, created: number, completed: number): string {
  if (created === 0 && completed === 0) return 'אין מה לייבא';
  if (mode === 'create') return `אישור וייבוא של ${formatCount(created, 'נבדק אחד', 'נבדקים')}`;
  const completion = `השלמת מידע ${toCount(completed, 'נבדק קיים אחד', 'נבדקים קיימים')}`;
  if (mode === 'complete') return `אישור ו${completion}`;
  return `אישור: ${formatCount(created, 'נבדק חדש אחד', 'נבדקים חדשים')} ו${completion}`;
}

/** שלב 4: אישור מפורש. רק לחיצה על כפתור הייבוא משנה את הנתונים. */
export function ConfirmStep({
  preview,
  stories,
  mode,
  plan,
  replace,
  includeReviewRows,
  onIncludeReviewRowsChange,
  isBusy,
  isShared = false,
  error,
  onCancel,
  onBack,
  onConfirm,
}: ConfirmStepProps) {
  const { counts } = preview;
  const creates = includesCreation(mode);
  const completes = includesCompletion(mode);
  const importable = creates ? countImportableRows(preview, { includeReviewRows }) : 0;
  const included = preview.rows.filter(
    (row) => row.status === 'ready' || (row.status === 'review' && includeReviewRows),
  );
  const completedSessions = included.filter((row) => row.suggestedSession === 'completed').length;
  const questionnaires = included.filter((row) => row.questionnaire === 'completed').length;

  const applied = completes ? selectAppliedCompletions(plan, replace) : [];
  const fills = applied.filter((field) => field.kind === 'fill');
  const replaced = applied.filter((field) => field.kind === 'conflict');
  const completedParticipants = new Set(applied.map((field) => field.childId)).size;
  const keptConflicts = completes ? plan.conflicts - replaced.length : 0;
  const fillsByField = FIELD_ORDER.map((field) => ({
    field,
    count: fills.filter((fill) => fill.field === field).length,
  })).filter((item) => item.count > 0);

  const skipped: { label: string; value: number }[] = [
    ...(completes
      ? [
          {
            label: 'נבדקים קיימים שלא ישתנו',
            value: counts.existingParticipants - completedParticipants,
          },
        ]
      : [{ label: 'נבדקים קיימים – הרשומות אינן משתנות', value: counts.existingParticipants }]),
    ...(creates
      ? []
      : [{ label: 'נבדקים חדשים – לא ייווצרו באופן הייבוא שנבחר', value: counts.newParticipants }]),
    { label: 'רשומות כפולות בקובץ', value: counts.duplicates },
    { label: 'קוד שאינו חד-משמעי – נדרש בירור ידני', value: counts.conflicts },
    { label: 'חסר שדה חובה או שורה פגומה', value: counts.missingRequired },
    ...(includeReviewRows || !creates
      ? []
      : [{ label: 'רשומות שסומנו לבדיקה ולא נכללו', value: counts.review }]),
  ].filter((item) => item.value > 0);

  const nothingToSave = importable === 0 && applied.length === 0;

  return (
    <div className="space-y-5">
      {creates ? (
        <div className="rounded-lg border border-line bg-surface px-4 py-4">
          <p className="text-base font-semibold text-ink">
            {importable === 0
              ? 'אין רשומות חדשות לייבוא.'
              : `${formatCount(importable, 'ייווצר נבדק חדש אחד', 'נבדקים חדשים ייווצרו')}.`}
          </p>
          {importable > 0 ? (
            <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-ink-2 marker:text-ink-3">
              <li>
                ניסויים שהתקיימו (ההשתתפות לא ידועה): {formatNumber(completedSessions)}. תאריך הניסוי
                ייקבע לפי ההקלטה.
              </li>
              <li>
                נבדקים ללא נתוני ניסוי – ללא רשומת ניסוי: {formatNumber(importable - completedSessions)}
              </li>
              <li>רשומות שאלון CDI-III שהושלם, ללא ציונים: {formatNumber(questionnaires)}</li>
              <li>הפניות להקלטות: לא ייווצרו.</li>
            </ul>
          ) : null}
        </div>
      ) : null}

      {completes ? (
        <div className="rounded-lg border border-line bg-surface px-4 py-4">
          <p className="text-base font-semibold text-ink">
            {applied.length === 0
              ? 'אין מידע להשלמה לנבדקים קיימים.'
              : `${formatCount(completedParticipants, 'יעודכן נבדק קיים אחד', 'נבדקים קיימים יעודכנו')}.`}
          </p>
          {fillsByField.length > 0 ? (
            <div className="mt-2 text-sm text-ink-2">
              <p>שדות ריקים שיושלמו מהקובץ:</p>
              <ul className="mt-1 list-disc space-y-1 ps-5 marker:text-ink-3">
                {fillsByField.map((item) => (
                  <li key={item.field}>
                    {COMPLETION_FIELD_LABELS[item.field]}: {formatNumber(item.count)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {replaced.length > 0 ? (
            <div className="mt-3 text-sm text-ink-2">
              <p className="font-medium text-ink">
                ערכים קיימים שיוחלפו לפי בחירתך ({formatNumber(replaced.length)}):
              </p>
              <ul aria-label="ערכים קיימים שיוחלפו" className="mt-1 list-disc space-y-1 ps-5 marker:text-ink-3">
                {replaced.map((field) => (
                  <li key={field.key}>
                    נבדק <LtrText mono>{field.code}</LtrText>, {COMPLETION_FIELD_LABELS[field.field]}{' '}
                    – ערך שמור: {describeCompletionValue(field.current, stories)}; ערך חדש מהקובץ:{' '}
                    {describeCompletionValue(field.incoming, stories)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {keptConflicts > 0 ? (
            <p className="mt-3 text-sm text-ink-2">
              התנגשויות שבהן יישמר הערך הקיים: {formatNumber(keptConflicts)}
            </p>
          ) : null}
        </div>
      ) : null}

      {creates && counts.review > 0 ? (
        <label className="flex min-h-11 items-start gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-navy-900"
            checked={includeReviewRows}
            onChange={(event) => {
              onIncludeReviewRowsChange(event.target.checked);
            }}
          />
          <span>
            לייבא גם רשומות שסומנו לבדיקה ({formatNumber(counts.review)}). ערכים שלא זוהו יישמרו
            כחסרים, ולא יוחלפו בערך משוער.
          </span>
        </label>
      ) : null}

      {skipped.length > 0 ? (
        <div className="text-sm text-ink-2">
          <p className="font-medium text-ink">שורות שלא ייובאו</p>
          <ul className="mt-1 list-disc space-y-1 ps-5 marker:text-ink-3">
            {skipped.map((item) => (
              <li key={item.label}>
                {item.label}: {formatNumber(item.value)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="text-sm text-ink-2">
        {completes
          ? 'השמירה משלימה רק את השדות שפורטו כאן, וערך קיים מוחלף רק במקום שבו נבחר במפורש. כל עדכון נשמר רק אם הרשומה לא השתנתה מאז שנטענה. '
          : 'הייבוא מוסיף רשומות בלבד ואינו משנה רשומות קיימות. '}
        {isShared
          ? 'הרשומות יישמרו במסד הנתונים המשותף בפעולה אחת – כולן או אף אחת – ולייבוא אין ביטול.'
          : 'אפשר לבטל אותו מיד לאחר הביצוע.'}
      </p>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
        >
          {error}
        </p>
      ) : null}

      <WizardActions onCancel={onCancel} onBack={onBack} isBusy={isBusy}>
        <Button variant="primary" disabled={nothingToSave || isBusy} onClick={onConfirm}>
          {confirmLabel(mode, importable, completedParticipants)}
        </Button>
      </WizardActions>
    </div>
  );
}
