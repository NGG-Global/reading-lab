import type { StageState } from '../../models';
import { cn } from '../../utils/cn';
import { STAGE_STATE_LABELS } from '../../utils/labels';
import { StageMarker } from './StageMarker';

const ORDER: readonly StageState[] = ['done', 'active', 'todo', 'issue', 'none'];

interface StageLegendProps {
  className?: string;
}

/** מקרא אחיד לסימני המצב. */
export function StageLegend({ className }: StageLegendProps) {
  return (
    <ul
      aria-label="מקרא מצבים"
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-2', className)}
    >
      {ORDER.map((state) => (
        <li key={state} className="inline-flex items-center gap-1.5">
          <StageMarker state={state} />
          {STAGE_STATE_LABELS[state]}
        </li>
      ))}
    </ul>
  );
}
