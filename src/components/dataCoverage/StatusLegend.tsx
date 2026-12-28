import { useMemo, useState } from 'react';
import type { CoverageRow, CoverageStatus } from '../../models';
import { COVERAGE_STATUSES, COVERAGE_TONES } from '../../services/coverage';
import { cn } from '../../utils/cn';
import { COVERAGE_STATUS_LABELS } from '../../utils/coverageLabels';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { STATUS_ICONS, TONE_CLASSES } from './coverageStyle';

interface StatusLegendProps {
  rows: readonly CoverageRow[];
  selected: readonly CoverageStatus[];
  onChange: (statuses: readonly CoverageStatus[]) => void;
}

/** המקרא, והסינון לפי סטטוס: כל סמל הוא גם כפתור. תחילה מוצגים הסטטוסים שבשימוש. */
export function StatusLegend({ rows, selected, onChange }: StatusLegendProps) {
  const [isFull, setIsFull] = useState(false);
  const counts = useMemo(() => {
    const result = new Map<CoverageStatus, number>();
    for (const row of rows) for (const cell of row.cells) result.set(cell.status, (result.get(cell.status) ?? 0) + 1);
    return result;
  }, [rows]);
  const shown = COVERAGE_STATUSES.filter((status) => isFull || counts.has(status) || selected.includes(status));
  return (
    <div role="group" aria-label="מקרא וסינון לפי סטטוס" className="flex flex-wrap items-center gap-1.5">
      {shown.map((status) => {
        const Icon = STATUS_ICONS[status];
        const isSelected = selected.includes(status);
        return (
          <button
            key={status}
            type="button"
            aria-pressed={isSelected}
            onClick={() => {
              onChange(isSelected ? selected.filter((entry) => entry !== status) : [...selected, status]);
            }}
            className={cn(
              'flex min-h-10 items-center gap-2 rounded-md border px-2 text-xs transition-colors',
              isSelected ? 'border-accent bg-accent-soft font-medium text-accent-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-hover',
            )}
          >
            <span className={cn('flex size-6 items-center justify-center rounded border', TONE_CLASSES[COVERAGE_TONES[status]])}>
              <Icon size={14} aria-hidden="true" />
            </span>
            {COVERAGE_STATUS_LABELS[status]}
            <span className="tabular-nums">{formatNumber(counts.get(status) ?? 0)}</span>
          </button>
        );
      })}
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={isFull}
        onClick={() => {
          setIsFull(!isFull);
        }}
      >
        {isFull ? 'רק סטטוסים בשימוש' : 'המקרא המלא'}
      </Button>
    </div>
  );
}
