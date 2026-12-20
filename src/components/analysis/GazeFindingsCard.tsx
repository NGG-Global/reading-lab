import type { FixationQuarantineReason } from '../../models';
import { listQuarantinedFixations, type GazeAnalysis } from '../../services/gazeImport';
import { formatNumber } from '../../utils/format';
import { FIXATION_QUARANTINE_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';

/** מספר השורות בהסגר שמוצגות בטבלה. הספירה המלאה מוצגת תמיד. */
const SHOWN_ROWS = 50;

/**
 * סיכום הממצאים: שורות בהסגר לפי סיבה, מקטעים לפי מצב, ושורות לדוגמה. השורות המקוריות
 * אינן משתנות; ההסגר רק מוציא אותן מהחישוב, עם הסיבה.
 */
export function GazeFindingsCard({ analysis }: { analysis: GazeAnalysis }) {
  if (analysis.fixations.length === 0) return null;
  const quarantined = listQuarantinedFixations(analysis);
  const byReason = new Map<FixationQuarantineReason, number>();
  for (const row of quarantined) {
    if (row.quarantine !== null) byReason.set(row.quarantine, (byReason.get(row.quarantine) ?? 0) + 1);
  }
  const fileNames = new Map(analysis.files.map((file) => [file.sha256, file.displayName]));
  const sections = analysis.sections;
  const summary: [string, number][] = [
    ['שורות קיבוע שנקראו', analysis.fixations.length],
    ['שורות בהסגר', quarantined.length],
    ['מקטעים', sections.length],
    ['מקטעים שנספרים', sections.filter((section) => section.counted).length],
    ['מקטעים בהסגר (הרצה חוזרת או חפיפה)', sections.filter((section) => section.conflicts.length > 0).length],
    ['מקטעים שממתינים לסקירה', sections.filter((section) => section.review.status === 'pending').length],
    ['מקטעים שנדחו', sections.filter((section) => section.review.status === 'rejected').length],
    ['מקטעים בקובץ הסיכומים בלבד', analysis.metricsOnlySectionCount],
    ['שורות לא תקינות בקובץ הסיכומים', analysis.invalidMetricsRowCount],
  ];

  return (
    <Card
      title="ממצאי הבדיקה"
      headingId="gaze-findings-heading"
      description="שורה בהסגר אינה נמחקת ואינה מתוקנת: היא נשארת בקובץ כפי שהיא ופשוט אינה נספרת."
    >
      <div className="space-y-4">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {summary.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 border-b border-line pb-1.5">
              <dt className="text-sm text-ink-2">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>

        {byReason.size > 0 ? (
          <section aria-labelledby="gaze-findings-reasons" className="space-y-2">
            <h3 id="gaze-findings-reasons" className="text-sm font-semibold text-ink">
              סיבות ההסגר
            </h3>
            <ul className="space-y-1 text-sm">
              {[...byReason.entries()].map(([reason, count]) => (
                <li key={reason} className="flex justify-between gap-3">
                  <span>{FIXATION_QUARANTINE_LABELS[reason]}</span>
                  <span className="tabular-nums">{formatNumber(count)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {quarantined.length > 0 ? (
          <div
            role="region"
            aria-label="שורות בהסגר"
            tabIndex={0}
            className="relative overflow-x-auto rounded-lg border border-line"
          >
            <table className="w-full min-w-[44rem] border-collapse text-[0.8125rem]">
              <caption className="px-3 py-2 text-start text-sm text-ink-2">
                {quarantined.length > SHOWN_ROWS
                  ? `${formatNumber(SHOWN_ROWS)} השורות הראשונות מתוך ${formatNumber(quarantined.length)}`
                  : 'השורות בהסגר'}
              </caption>
              <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
                <tr>
                  {['קובץ', 'שורה', 'הקלטה', 'מקטע', 'קיבוע', 'סיבה'].map((heading) => (
                    <th key={heading} scope="col" className="px-3 py-2 text-start font-semibold">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {quarantined.slice(0, SHOWN_ROWS).map((row) => (
                  <tr key={`${row.fileSha}-${String(row.line)}`}>
                    <td className="px-3 py-2">
                      <LtrText>{fileNames.get(row.fileSha) ?? ''}</LtrText>
                    </td>
                    <td className="px-3 py-2 tabular-nums">{formatNumber(row.line)}</td>
                    <td className="px-3 py-2">
                      <LtrText mono>{row.recordingRef}</LtrText>
                    </td>
                    <td className="px-3 py-2">
                      <LtrText mono>{row.sectionId}</LtrText>
                    </td>
                    <td className="px-3 py-2">
                      <LtrText mono>{row.fixationId}</LtrText>
                    </td>
                    <td className="px-3 py-2">{row.quarantine === null ? '' : FIXATION_QUARANTINE_LABELS[row.quarantine]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
