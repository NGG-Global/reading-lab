import type { AoiMetricRow } from '../../services/aoiMetrics';
import { formatNumber } from '../../utils/format';
import { FIXATION_CATEGORY_FILTER_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { MissingValue } from '../ui/MissingValue';
import { VirtualTable } from './VirtualTable';

const CELL = 'px-3 align-middle whitespace-nowrap border-b border-line';
const HEADINGS = ['הקלטה', 'תמונת ייחוס', 'קטגוריה', 'אזור', 'קיבועים', 'משך (ms)', 'קיבועים שנכללו', 'משך שנכלל (ms)'];

/** הסיכום לפי אזור של התצפיות המסוננות. */
export function AoiMetricsTable({ rows }: { rows: readonly AoiMetricRow[] }) {
  return (
    <VirtualTable
      label="טבלת האזורים"
      rowCount={rows.length}
      columnCount={HEADINGS.length}
      resetKey={rows}
      head={HEADINGS.map((heading) => (
        <th key={heading} scope="col" className="px-3 py-2.5 text-start font-medium whitespace-nowrap">
          {heading}
        </th>
      ))}
      rowKey={(index) => rows[index]?.key ?? String(index)}
      renderRow={(index) => {
        const row = rows[index];
        if (row === undefined) return null;
        const { recordingKey, referenceCode } = row.context;
        return (
          <>
            <td className={CELL}>{recordingKey === null ? <MissingValue label="הקלטה לא מזוהה" /> : <LtrText mono>{recordingKey}</LtrText>}</td>
            <td className={CELL}>{referenceCode === null ? <MissingValue label="אין תמונה משויכת" /> : <LtrText mono>{referenceCode}</LtrText>}</td>
            <td className={CELL}>{FIXATION_CATEGORY_FILTER_LABELS[row.category ?? 'quarantined']}</td>
            <td className={CELL}>{row.regionIds.length === 0 ? <MissingValue label="אין אזור" /> : <LtrText mono>{row.regionIds.join(', ')}</LtrText>}</td>
            <td className={CELL}>{formatNumber(row.fixationCount)}</td>
            <td className={CELL}>
              {row.missingDurationCount === row.fixationCount ? <MissingValue label="אין משך תקין" /> : <LtrText>{formatNumber(row.durationMs)}</LtrText>}
            </td>
            <td className={CELL}>{formatNumber(row.includedCount)}</td>
            <td className={CELL}>
              <LtrText>{formatNumber(row.includedMs)}</LtrText>
            </td>
          </>
        );
      }}
    />
  );
}
