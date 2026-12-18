import { countImportableRows, type ImportPreview } from '../../services/importPlan';
import { formatCount, formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { WizardActions } from './WizardActions';

interface ConfirmStepProps {
  preview: ImportPreview;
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

/** שלב 4: אישור מפורש. רק לחיצה על כפתור הייבוא משנה את הנתונים. */
export function ConfirmStep({
  preview,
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
  const importable = countImportableRows(preview, { includeReviewRows });
  const included = preview.rows.filter(
    (row) => row.status === 'ready' || (row.status === 'review' && includeReviewRows),
  );
  const completedSessions = included.filter((row) => row.suggestedSession === 'completed').length;
  const questionnaires = included.filter((row) => row.questionnaire === 'completed').length;
  const skipped: { label: string; value: number }[] = [
    { label: 'נבדקים קיימים – הרשומות אינן משתנות', value: counts.existingParticipants },
    { label: 'רשומות כפולות בקובץ', value: counts.duplicates },
    { label: 'קוד שאינו חד-משמעי – נדרש בירור ידני', value: counts.conflicts },
    { label: 'חסר שדה חובה או שורה פגומה', value: counts.missingRequired },
    ...(includeReviewRows
      ? []
      : [{ label: 'רשומות שסומנו לבדיקה ולא נכללו', value: counts.review }]),
  ].filter((item) => item.value > 0);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-line bg-surface px-4 py-4">
        <p className="text-base font-semibold text-ink">
          {importable === 0
            ? 'אין רשומות חדשות לייבוא.'
            : `${formatCount(importable, 'ייווצר נבדק חדש אחד', 'נבדקים חדשים ייווצרו')}.`}
        </p>
        {importable > 0 ? (
          <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-ink-2 marker:text-ink-3">
            <li>לכל נבדק ייווצר מפגש אחד, ללא תאריך.</li>
            <li>מפגשים שהתקיימו (ההשתתפות לא ידועה): {formatNumber(completedSessions)}</li>
            <li>מפגשים מתוכננים: {formatNumber(importable - completedSessions)}</li>
            <li>רשומות שאלון CDI-III שהושלם, ללא ציונים: {formatNumber(questionnaires)}</li>
            <li>הפניות להקלטות: לא ייווצרו.</li>
          </ul>
        ) : null}
      </div>

      {counts.review > 0 ? (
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
        {isShared
          ? 'הייבוא מוסיף רשומות בלבד ואינו משנה רשומות קיימות. הרשומות יישמרו במסד הנתונים המשותף בפעולה אחת – כולן או אף אחת – ולייבוא אין ביטול.'
          : 'הייבוא מוסיף רשומות בלבד ואינו משנה רשומות קיימות. אפשר לבטל אותו מיד לאחר הביצוע.'}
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
        <Button variant="primary" disabled={importable === 0 || isBusy} onClick={onConfirm}>
          {importable === 0
            ? 'אין מה לייבא'
            : `אישור וייבוא של ${formatCount(importable, 'נבדק אחד', 'נבדקים')}`}
        </Button>
      </WizardActions>
    </div>
  );
}
