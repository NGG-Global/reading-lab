import { ListFilter } from 'lucide-react';
import { useMemo } from 'react';
import type { StudyDataset } from '../../models';
import type { SavedSection } from '../../services/analysisRuns';
import type { FixationObservation } from '../../services/fixationDataset';
import type { FixationFilters } from '../../services/fixationQuery';
import { LOCAL_GAZE_CATEGORIES } from '../../services/localMeasurement';
import { buildRecordingQuality, mappingCoverage, qualityOf, type RecordingQuality } from '../../services/recordingQuality';
import { formatNumber, formatPercent, MISSING_VALUE } from '../../utils/format';
import { COORDINATE_STATE_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { VirtualTable } from './VirtualTable';

const CELL = 'px-3 align-middle whitespace-nowrap border-b border-line';
const HEADINGS = ['הקלטה', 'שורות', 'תקינות', 'בהסגר', 'ממופות', 'מחוץ לתמונה', 'בלי מיפוי', 'כיסוי המיפוי', 'משך שנכלל (ms)', 'משך שלא נכלל (ms)', 'קואורדינטות', 'קבצים חסרים', 'אישורים לא תקפים'];

interface Indicator {
  label: string;
  value: number;
  unit?: string;
  explanation: string;
  /** הסינון שמציג את הרשומות שמאחורי המספר. */
  filters?: Partial<FixationFilters>;
}

interface QualityTabProps {
  dataset: StudyDataset;
  observations: readonly FixationObservation[];
  saved: readonly SavedSection[] | null;
  onShow: (filters: Partial<FixationFilters>) => void;
}

function RecordingRow({ row, onShow }: { row: RecordingQuality; onShow: QualityTabProps['onShow'] }) {
  const { counts } = row;
  const number = (value: number | undefined) =>
    value === undefined ? <MissingValue label="הקבצים אינם פתוחים" /> : <LtrText>{formatNumber(value)}</LtrText>;
  const coverage = counts === null ? null : mappingCoverage(counts);
  return (
    <>
      <td className={CELL}>
        {row.recordingKey === null ? (
          'הקלטה שאינה במחקר'
        ) : counts === null ? (
          <LtrText mono>{row.recordingKey}</LtrText>
        ) : (
          <button
            type="button"
            className="min-h-10 text-accent-ink underline underline-offset-2"
            onClick={() => { onShow({ recordings: [row.recordingKey ?? ''] }); }}
          >
            <LtrText mono>{row.recordingKey}</LtrText>
          </button>
        )}
      </td>
      <td className={CELL}>{number(counts?.source)}</td>
      <td className={CELL}>{number(counts?.valid)}</td>
      <td className={CELL}>{number(counts?.quarantined)}</td>
      <td className={CELL}>{number(counts?.mapped)}</td>
      <td className={CELL}>{number(counts?.outside)}</td>
      <td className={CELL}>{number(counts?.unmapped)}</td>
      <td className={CELL}>{coverage === null ? <MissingValue label="אין מכנה תקף" /> : <LtrText>{formatPercent(coverage * 100)}</LtrText>}</td>
      <td className={CELL}>{number(counts?.includedMs)}</td>
      <td className={CELL}>{number(counts?.excludedMs)}</td>
      <td className={CELL}>{row.coordinates === null ? <MissingValue label="הקבצים אינם פתוחים" /> : COORDINATE_STATE_LABELS[row.coordinates]}</td>
      <td className={CELL}>{formatNumber(row.missingSourceSections)}</td>
      <td className={CELL}>{formatNumber(row.outdatedSections)}</td>
    </>
  );
}

/** בקרת האיכות: מה יש בקבצים, מה חסר, ומה נכלל. ספירות בלבד; דבר אינו מוחרג לפיהן. */
export function QualityTab({ dataset, observations, saved, onShow }: QualityTabProps) {
  const counts = useMemo(() => qualityOf(observations), [observations]);
  const recordings = useMemo(() => buildRecordingQuality(dataset, observations, saved), [dataset, observations, saved]);
  const flagged = useMemo(() => {
    let outdated = 0;
    let unverified = 0;
    for (const { context } of observations) {
      if (context.sectionFlags.includes('approval_outdated')) outdated += 1;
      if (context.sectionFlags.includes('coordinates_not_verified')) unverified += 1;
    }
    return { outdated, unverified };
  }, [observations]);
  const missing = recordings.reduce((sum, row) => sum + row.missingSourceSections, 0);
  const coverage = mappingCoverage(counts);
  const indicators: Indicator[] = [
    { label: 'שורות קיבועים בקבצים', value: counts.source, explanation: 'כל השורות בקובצי הקיבועים הפתוחים.', filters: {} },
    { label: 'תקינות', value: counts.valid, explanation: 'מזהים, זמנים ומשך תקינים.', filters: { categories: LOCAL_GAZE_CATEGORIES } },
    { label: 'בהסגר', value: counts.quarantined, explanation: 'נתון פגום או סותר. אינן נספרות באף סכום.', filters: { categories: ['quarantined'] } },
    { label: 'ממופות', value: counts.mapped, explanation: 'יש להן מיקום על תמונת הייחוס.', filters: { mappings: ['mapped'], categories: LOCAL_GAZE_CATEGORIES } },
    { label: 'מחוץ לתמונת הייחוס', value: counts.outside, explanation: 'המיפוי הצליח, והמבט לא היה על העמוד.', filters: { mappings: ['outside_reference'], categories: LOCAL_GAZE_CATEGORIES } },
    { label: 'בלי מיפוי', value: counts.unmapped, explanation: 'המיפוי נכשל. לא ידוע לאן כוון המבט, ואין להסיק שהמבט הוסט מהספר.', filters: { mappings: ['not_mapped'], categories: LOCAL_GAZE_CATEGORIES } },
    { label: 'סיווג לא ידוע', value: counts.unknownCategory, explanation: 'הקיבוע ממופה, ואין לפי מה לסווג אותו.', filters: { categories: ['unknown'] } },
    { label: 'תצפיות חוזרות', value: counts.repeated, explanation: 'אותו קיבוע פיזי ביותר מייצוא אחד. נספר לכל היותר פעם אחת.', filters: { flags: ['repeated_observation'] } },
    { label: 'סיווג או אישור שאינם תקפים', value: flagged.outdated, explanation: 'הגרסה, השיוך או הקובץ השתנו אחרי האישור.', filters: { flags: ['approval_outdated'] } },
    { label: 'קואורדינטות שלא אומתו', value: flagged.unverified, explanation: 'אינן מצוירות על הספר, ובמדידה מקומית אינן נספרות.', filters: { flags: ['coordinates_not_verified'] } },
    { label: 'משך שנכלל', value: counts.includedMs, unit: 'ms', explanation: 'נכנס ליחס הקשב לטקסט.', filters: { inclusion: 'included' } },
    { label: 'משך שלא נכלל', value: counts.excludedMs, unit: 'ms', explanation: 'סיבת אי-ההכללה רשומה בכל תצפית.', filters: { inclusion: 'excluded' } },
  ];
  return (
    <div className="space-y-5">
      <Card
        title="בקרת איכות"
        headingId="quality-heading"
        description="ספירות של הנתונים הפתוחים. אין כאן סף או ציון, ודבר אינו מוחרג לפיהן. בחירה במדד מציגה את התצפיות שלו."
      >
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {indicators.map(({ label, value, unit, explanation, filters }) => (
            <li key={label}>
              <button
                type="button"
                disabled={value === 0 || filters === undefined}
                onClick={() => { if (filters !== undefined) onShow(filters); }}
                className="flex h-full w-full flex-col items-start gap-1 rounded-lg border border-line bg-surface px-3 py-3 text-start enabled:hover:bg-surface-hover"
              >
                <span className="flex w-full items-center justify-between gap-2 text-sm text-ink-2">
                  {label}
                  {value === 0 ? null : <ListFilter size={15} aria-hidden="true" className="text-accent-ink" />}
                </span>
                <span className="text-xl font-semibold text-ink tabular-nums">
                  <LtrText>{`${formatNumber(value)}${unit === undefined ? '' : ` ${unit}`}`}</LtrText>
                </span>
                <span className="text-xs text-ink-2">{explanation}</span>
              </button>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="font-medium text-ink">כיסוי המיפוי:</dt>
            <dd className="text-ink-2">
              {coverage === null
                ? `${MISSING_VALUE} אין מכנה תקף: חלק מהקיבועים מופיעים בכמה ייצואים, מצב המיפוי שלהם אינו ידוע או שאין קיבועים תקינים.`
                : `${formatPercent(coverage * 100)} מהקיבועים התקינים קיבלו תוצאת מיפוי.`}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="font-medium text-ink">קובצי מקור שאינם פתוחים:</dt>
            <dd className="text-ink-2">
              {saved === null ? 'לא נבדק: לא נבחרה ריצת ניתוח.' : missing === 0 ? 'אין.' : `${formatNumber(missing)} מקטעים של הריצה, לפי הטבלה.`}
            </dd>
          </div>
          {counts.missingDuration === 0 ? null : (
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-medium text-ink">בלי משך תקין:</dt>
              <dd className="text-ink-2">{formatNumber(counts.missingDuration)} תצפיות, שאינן באף אחד מסכומי המשך.</dd>
            </div>
          )}
        </dl>
      </Card>
      <Card title="לפי הקלטה" headingId="recording-quality-heading">
        <VirtualTable
          label="טבלת איכות ההקלטות"
          rowCount={recordings.length}
          columnCount={HEADINGS.length}
          resetKey={recordings}
          head={HEADINGS.map((heading) => (
            <th key={heading} scope="col" className="px-3 py-2.5 text-start font-medium whitespace-nowrap">
              {heading}
            </th>
          ))}
          rowKey={(index) => recordings[index]?.key ?? String(index)}
          renderRow={(index) => {
            const row = recordings[index];
            return row === undefined ? null : <RecordingRow row={row} onShow={onShow} />;
          }}
        />
      </Card>
    </div>
  );
}
