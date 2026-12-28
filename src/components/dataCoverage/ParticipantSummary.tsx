import type { CoverageRow, StudyDataset } from '../../models';
import type { ChildReadiness } from '../../services/coverageReadiness';
import type { PaLanguageResult } from '../../services/printAttention';
import { FIRST_TURN_LABELS, PA_RATIO_STATUS_LABELS } from '../../utils/labels';
import { ROW_ISSUE_LABELS, storyLabel } from '../../utils/coverageLabels';
import { formatAgeMonths, formatNumber, formatRatio, MISSING_VALUE } from '../../utils/format';
import { bookOrderText } from '../participants/bookOrderText';
import { formatSeconds } from './cellFacts';
import { ReadinessBadge } from './ReadinessBadge';

interface ParticipantSummaryProps {
  dataset: StudyDataset;
  entry: ChildReadiness;
  cdiScoringVerified: boolean;
  hasMeasurement: boolean;
}

/**
 * סיכום הנבדק/ת. היחסים והסכומים הם אלה של עמוד ההכנה לניתוח ושל קובצי JASP, ממפגש אחד;
 * דבר אינו מחושב כאן מחדש.
 */
export function ParticipantSummary({ dataset, entry, cdiScoringVerified, hasMeasurement }: ParticipantSummaryProps) {
  const { analysis, rows, session } = entry;
  const { pa } = analysis;
  const own = [rows.hebrew, rows.english].flatMap((row) => (row === null ? [] : [row]));
  const countedMs = (key: 'printMs' | 'illustrationMs') =>
    pa.hebrew.sections.length + pa.english.sections.length === 0 ? MISSING_VALUE : formatSeconds((pa.hebrew[key] ?? 0) + (pa.english[key] ?? 0));
  const book = (row: CoverageRow | null) =>
    row === null ? 'לא תועד' : [storyLabel(row.storyId, dataset.stories), ...row.issues.map((issue) => ROW_ISSUE_LABELS[issue])].join(' · ');
  const recordings = (row: CoverageRow | null) => (row === null ? MISSING_VALUE : formatNumber(row.recordings.length));
  const ratio = (value: PaLanguageResult) =>
    value.ratio === null ? `${MISSING_VALUE} (${hasMeasurement ? PA_RATIO_STATUS_LABELS[value.status] : 'לא נבחרה ריצה'})` : formatRatio(value.ratio);
  const fictional = dataset.recordings.filter((recording) =>
    dataset.conditions.some((condition) => condition.id === recording.conditionId && condition.type === 'fictional_script' && condition.sessionId === session?.id),
  ).length;
  const { outcome } = analysis.h3;
  const facts: readonly (readonly [string, string])[] = [
    ['גיל בחודשים', formatAgeMonths(session?.ageMonths ?? null)],
    ['סדר הצגת הספרים', session?.assignedOrder == null ? 'לא תועד' : bookOrderText(session.assignedOrder, dataset.stories)],
    ['ספר בעברית', book(rows.hebrew)],
    ['ספר באנגלית', book(rows.english)],
    ['הקלטות: עברית, אנגלית, כתב מומצא', session === null ? MISSING_VALUE : `${recordings(rows.hebrew)}, ${recordings(rows.english)}, ${formatNumber(fictional)}`],
    ['כפולות שאושרו', !hasMeasurement ? MISSING_VALUE : `${formatNumber(entry.approvedSpreads)} מתוך ${formatNumber(own.reduce((sum, row) => sum + row.cells.length, 0))}`],
    ['כפולות פתוחות', formatNumber(entry.unresolvedSpreads)],
    ['משך מאושר על טקסט', countedMs('printMs')],
    ['משך מאושר על איור', countedMs('illustrationMs')],
    ['PA בעברית', ratio(pa.hebrew)],
    ['PA באנגלית', ratio(pa.english)],
    ['ממוצע PA', formatRatio(pa.paMean)],
    [
      'ציון CDI-III גולמי',
      analysis.cdiVocabularyRaw === null ? MISSING_VALUE : `${formatNumber(analysis.cdiVocabularyRaw)}${cdiScoringVerified ? '' : ' (הניקוד טרם אושר)'}`,
    ],
    ['דפדוף ראשון', outcome.status === 'eligible' ? FIRST_TURN_LABELS[outcome.firstTurn] : 'לא הוכרע'],
  ];
  return (
    <div className="sticky start-0 w-[100cqw] space-y-4 bg-surface-sunken p-4">
      {pa.selectionRequired ? <p className="text-sm text-warning-ink">יש נתונים מיותר ממפגש אחד. נדרשת בחירה בעמוד ההכנה לניתוח; המערכת אינה מסכמת בין מפגשים.</p> : null}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-medium text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {entry.hebrew.isPartial || entry.english.isPartial ? (
        <p className="text-sm text-warning-ink">הערכים מבוססים על חלק מהכפולות שהוצגו. הם ישתנו אם יאושרו כפולות נוספות.</p>
      ) : null}
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        {(['h1', 'h2', 'h3'] as const).map((key) => (
          <div key={key}>
            <p className="mb-1 font-medium text-ink">{key.toUpperCase()}</p>
            <ReadinessBadge cell={entry[key]} withReasons />
          </div>
        ))}
      </div>
    </div>
  );
}
