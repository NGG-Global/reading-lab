import { useMemo } from 'react';
import type { CoverageRow, CoverageStatus } from '../../models';
import { COVERAGE_STATUSES } from '../../services/coverage';
import { formatNumber } from '../../utils/format';
import { StatusBadge } from './StatusMark';

/** מספר הכפולות בכל סטטוס. סטטוס שאין בו כפולות אינו מוצג. */
export function StatusSummary({ rows, onOpen }: { rows: readonly CoverageRow[]; onOpen: (statuses: readonly CoverageStatus[]) => void }) {
  const counts = useMemo(() => {
    const result = new Map<CoverageStatus, number>();
    for (const row of rows) for (const cell of row.cells) result.set(cell.status, (result.get(cell.status) ?? 0) + 1);
    return result;
  }, [rows]);
  if (counts.size === 0) {
    return <p className="text-sm text-ink-2">אין עדיין קריאות של ספר שיש לו מהדורה בספרייה, ולכן אין כפולות להצגה.</p>;
  }
  return (
    <ul className="space-y-0.5">
      {COVERAGE_STATUSES.filter((status) => counts.has(status)).map((status) => (
        <li key={status}>
          <button
            type="button"
            onClick={() => {
              onOpen([status]);
            }}
            className="flex min-h-10 w-full items-center justify-between gap-3 rounded-md px-2 text-start text-sm transition-colors hover:bg-surface-hover"
          >
            <StatusBadge status={status} />
            <span className="font-medium text-ink tabular-nums">{formatNumber(counts.get(status) ?? 0)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
