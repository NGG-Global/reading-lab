import { useMemo, useState } from 'react';
import type { ImportMode, Story } from '../../models';
import type { ImportPreview } from '../../services/importPlan';
import { includesCompletion, type CompletionPlan } from '../../services/importReconciliation';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { CompletionReview } from './CompletionReview';
import { ImportModeChoice } from './ImportModeChoice';
import { PreviewCounts } from './PreviewCounts';
import { PreviewTable } from './PreviewTable';
import { WizardActions } from './WizardActions';

interface ReviewStepProps {
  preview: ImportPreview;
  stories: readonly Story[];
  mode: ImportMode;
  onModeChange: (mode: ImportMode) => void;
  plan: CompletionPlan;
  replace: ReadonlySet<string>;
  onReplaceChange: (key: string, replace: boolean) => void;
  onCancel: () => void;
  onBack: () => void;
  onNext: () => void;
}

/** שלב 3: בדיקת תקינות. מציג את הסיכום ואת הרשומות; דבר אינו נשמר בשלב זה. */
export function ReviewStep({
  preview,
  stories,
  mode,
  onModeChange,
  plan,
  replace,
  onReplaceChange,
  onCancel,
  onBack,
  onNext,
}: ReviewStepProps) {
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const flaggedRows = preview.rows.filter((row) => row.status !== 'ready');
  const rows = onlyFlagged ? flaggedRows : preview.rows;
  const completions = useMemo(
    () => new Map(plan.participants.map((entry) => [entry.lineNumber, entry])),
    [plan],
  );

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-2">
        שורות נתונים שנקראו: {formatNumber(preview.counts.total)}. הבדיקה אינה משנה את הנתונים
        שבמערכת; דבר לא יישמר לפני אישור מפורש בשלב הבא.
      </p>

      <ImportModeChoice value={mode} onChange={onModeChange} />

      <PreviewCounts counts={preview.counts} mode={mode} />

      {includesCompletion(mode) ? (
        <CompletionReview
          plan={plan}
          stories={stories}
          replace={replace}
          onReplaceChange={onReplaceChange}
        />
      ) : null}

      <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          className="size-4 accent-navy-900"
          checked={onlyFlagged}
          onChange={(event) => {
            setOnlyFlagged(event.target.checked);
          }}
        />
        הצגת השורות שלא ייובאו כמות שהן בלבד ({formatNumber(flaggedRows.length)})
      </label>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface px-4 py-6 text-center text-sm text-ink-2">
          אין שורות להצגה.
        </p>
      ) : (
        <PreviewTable rows={rows} stories={stories} mode={mode} completions={completions} />
      )}

      <ul className="list-disc space-y-1 ps-5 text-sm text-ink-2 marker:text-ink-3">
        <li>ספר שמופיע בגיליון אינו מעיד על קיום הקלטה או על איכותה; לא נוצרות הפניות להקלטות.</li>
        <li>מקף בשדה ספר אינו מפורש: ההשתתפות בתנאי נשארת "לא ידוע" והשורה מסומנת לבדיקה.</li>
        <li>שאלון שמולא אינו מעיד על הצלחת מעקב העיניים.</li>
        <li>
          בגיליון אין תאריכים. תאריך הניסוי נקבע לפי ההקלטה, כשתקושר הקלטה. שורה ללא נתוני ניסוי
          יוצרת את הנבדק/ת בלבד, ללא רשומת ניסוי.
        </li>
        {includesCompletion(mode) ? (
          <li>
            גיל וספרים מושלמים רק לנבדק/ת שתועדה לו/ה רשומת ניסוי אחת בדיוק; שאלון CDI-III שמולא נוצר רק
            כשאין שאלון רשום. ציונים ותאריכים אינם נוצרים.
          </li>
        ) : null}
      </ul>

      <WizardActions onCancel={onCancel} onBack={onBack}>
        <Button variant="primary" onClick={onNext}>
          המשך לאישור
        </Button>
      </WizardActions>
    </div>
  );
}
