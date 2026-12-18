import { useState } from 'react';
import type { Story } from '../../models';
import type { ImportPreview } from '../../services/importPlan';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { PreviewCounts } from './PreviewCounts';
import { PreviewTable } from './PreviewTable';
import { WizardActions } from './WizardActions';

interface ReviewStepProps {
  preview: ImportPreview;
  stories: readonly Story[];
  onCancel: () => void;
  onBack: () => void;
  onNext: () => void;
}

/** שלב 3: בדיקת תקינות. מציג את הסיכום ואת הרשומות; דבר אינו נשמר בשלב זה. */
export function ReviewStep({ preview, stories, onCancel, onBack, onNext }: ReviewStepProps) {
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const flaggedRows = preview.rows.filter((row) => row.status !== 'ready');
  const rows = onlyFlagged ? flaggedRows : preview.rows;

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">
        שורות נתונים שנקראו: {formatNumber(preview.counts.total)}. הבדיקה אינה משנה את הנתונים
        שבמערכת; דבר לא יישמר לפני אישור מפורש בשלב הבא.
      </p>

      <PreviewCounts counts={preview.counts} />

      <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-navy-900">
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
        <p className="rounded-lg border border-line bg-white px-4 py-6 text-center text-sm text-slate-600">
          אין שורות להצגה.
        </p>
      ) : (
        <PreviewTable rows={rows} stories={stories} />
      )}

      <ul className="list-disc space-y-1 ps-5 text-sm text-slate-600 marker:text-navy-300">
        <li>ספר שמופיע בגיליון אינו מעיד על קיום הקלטה או על איכותה; לא נוצרות הפניות להקלטות.</li>
        <li>מקף בשדה ספר אינו מפורש: ההשתתפות בתנאי נשארת "לא ידוע" והשורה מסומנת לבדיקה.</li>
        <li>שאלון שמולא אינו מעיד על הצלחת מעקב העיניים.</li>
        <li>בגיליון אין תאריכים, ולכן המפגשים נרשמים ללא תאריך. אפשר להשלים אותו בעמוד הנבדקים.</li>
      </ul>

      <WizardActions onCancel={onCancel} onBack={onBack}>
        <Button variant="primary" onClick={onNext}>
          המשך לאישור
        </Button>
      </WizardActions>
    </div>
  );
}
