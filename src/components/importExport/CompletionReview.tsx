import type { Story } from '../../models';
import type { CompletionPlan, FieldCompletion } from '../../services/importReconciliation';
import { formatNumber } from '../../utils/format';
import { COMPLETION_FIELD_LABELS, COMPLETION_NOTE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';
import { describeCompletionValue } from './completionText';
import { MAX_PREVIEW_ROWS } from './PreviewTable';

interface CompletionReviewProps {
  plan: CompletionPlan;
  stories: readonly Story[];
  /** מפתחות ההתנגשויות שבהן נבחר להחליף את הערך השמור. */
  replace: ReadonlySet<string>;
  onReplaceChange: (key: string, replace: boolean) => void;
}

const HEADERS = ['מספר נבדק', 'שדה', 'ערך שמור', 'ערך בקובץ', 'מה יישמר'];

/**
 * השלמת מידע לנבדקים קיימים: שדות ריקים שיושלמו, והתנגשויות שבהן הערך השמור
 * נשמר כברירת מחדל. החלפה של ערך קיים נעשית רק בבחירה מפורשת, התנגשות אחר התנגשות.
 */
export function CompletionReview({ plan, stories, replace, onReplaceChange }: CompletionReviewProps) {
  const fields = plan.participants.flatMap((entry) => entry.fields);
  const conflicts = fields.filter((field) => field.kind === 'conflict');
  const fills = fields.filter((field) => field.kind === 'fill');
  const visibleFills = fills.slice(0, MAX_PREVIEW_ROWS);
  const withNotes = plan.participants.filter((entry) => entry.notes.length > 0);

  const summary: { label: string; value: number; hint: string }[] = [
    { label: 'שדות להשלמה', value: plan.fills, hint: 'הערך השמור ריק' },
    { label: 'התנגשויות', value: plan.conflicts, hint: 'ערך שמור שונה – נשמר אם לא נבחר אחרת' },
    { label: 'ערכים זהים', value: plan.unchanged, hint: 'אין צורך בשינוי' },
    { label: 'נבדקים עם הערות', value: plan.participantsWithNotes, hint: 'חלק מהשורה לא יושלם' },
  ];

  const row = (field: FieldCompletion) => {
    const label = COMPLETION_FIELD_LABELS[field.field];
    const isReplaced = replace.has(field.key);
    return (
      <tr key={field.key} className="align-top">
        <th scope="row" className="px-3 py-2.5 text-start font-medium text-ink">
          <LtrText mono>{field.code}</LtrText>
        </th>
        <td className="px-3 py-2.5 whitespace-nowrap">{label}</td>
        <td className="px-3 py-2.5">{describeCompletionValue(field.current, stories)}</td>
        <td className="px-3 py-2.5">{describeCompletionValue(field.incoming, stories)}</td>
        <td className="min-w-56 px-3 py-2.5">
          {field.kind === 'fill' ? (
            <Badge tone="success">יושלם מהקובץ</Badge>
          ) : (
            <div className="space-y-1.5">
              <Badge tone={isReplaced ? 'warning' : 'neutral'}>
                {isReplaced ? 'יוחלף בערך מהקובץ' : 'הערך השמור יישאר'}
              </Badge>
              <label className="flex min-h-10 items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-navy-900"
                  checked={isReplaced}
                  aria-label={`החלפה בערך מהקובץ – ${label} של נבדק ${field.code}`}
                  onChange={(event) => {
                    onReplaceChange(field.key, event.target.checked);
                  }}
                />
                <span aria-hidden="true">החלפה בערך מהקובץ</span>
              </label>
            </div>
          )}
        </td>
      </tr>
    );
  };

  return (
    <section aria-labelledby="completion-heading" className="space-y-4">
      <div>
        <h4 id="completion-heading" className="text-sm font-semibold text-ink">
          השלמת מידע לנבדקים קיימים
        </h4>
        <p className="mt-1 text-sm text-ink-2">
          ההתאמה לפי מספר נבדק זהה בדיוק, כולל אפסים מובילים, גודל אות ואות סיומת. שדה ריק
          במערכת מושלם מהקובץ. ערך שמור שונה הוא התנגשות: הערך השמור נשאר, אלא אם נבחר
          במפורש להחליף אותו.
        </p>
      </div>

      <dl aria-label="סיכום השלמת המידע" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {summary.map((item) => (
          <div key={item.label} className="rounded-lg border border-line bg-surface px-4 py-3">
            <dt className="text-sm font-medium text-ink">{item.label}</dt>
            <dd className="mt-1 text-2xl font-semibold text-ink tabular-nums">
              {formatNumber(item.value)}
            </dd>
            <dd className="mt-0.5 text-xs text-ink-2">{item.hint}</dd>
          </div>
        ))}
      </dl>

      {fields.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface px-4 py-6 text-center text-sm text-ink-2">
          אין מידע להשלמה: הערכים בקובץ זהים לערכים השמורים, השדות בקובץ ריקים, או שאין בקובץ
          נבדקים קיימים.
        </p>
      ) : (
        <div
          role="region"
          aria-label="שדות להשלמה ולהחלטה"
          tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-line bg-surface"
        >
          <table className="w-full min-w-[48rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line bg-surface-sunken text-start">
                {HEADERS.map((header) => (
                  <th
                    key={header}
                    scope="col"
                    className="px-3 py-2.5 text-start font-medium whitespace-nowrap text-ink"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {conflicts.map(row)}
              {visibleFills.map(row)}
            </tbody>
          </table>
        </div>
      )}
      {fills.length > visibleFills.length ? (
        <p className="text-sm text-ink-2">
          מוצגות כל ההתנגשויות ו-{formatNumber(visibleFills.length)} ההשלמות הראשונות מתוך{' '}
          {formatNumber(fills.length)}. כל ההשלמות ייכללו בשמירה.
        </p>
      ) : null}

      {withNotes.length > 0 ? (
        <div className="text-sm text-ink-2">
          <p className="font-medium text-ink">מידע שלא יושלם</p>
          <ul className="mt-1 list-disc space-y-1 ps-5 marker:text-ink-3">
            {withNotes.flatMap((entry) =>
              entry.notes.map((note) => (
                <li key={`${entry.code}:${note}`}>
                  נבדק <LtrText mono>{entry.code}</LtrText>: {COMPLETION_NOTE_LABELS[note]}
                </li>
              )),
            )}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
