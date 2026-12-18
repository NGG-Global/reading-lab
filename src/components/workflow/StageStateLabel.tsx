import type { StageState, WorkflowStage } from '../../models';
import { cn } from '../../utils/cn';
import { STAGE_STATE_DETAIL_LABELS } from '../../utils/labels';
import { StageMarker } from './StageMarker';

interface StageStateLabelProps {
  stage: WorkflowStage;
  state: StageState;
  className?: string;
}

const TEXT_CLASSES: Record<StageState, string> = {
  done: 'text-ink',
  active: 'text-ink',
  todo: 'text-warning-ink',
  issue: 'text-danger-ink',
  none: 'text-ink-3',
};

/** סימן מצב ותיאורו בהקשר השלב, למשל "ממתינה לבדיקה". */
export function StageStateLabel({ stage, state, className }: StageStateLabelProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap',
        TEXT_CLASSES[state],
        className,
      )}
    >
      <StageMarker state={state} />
      {STAGE_STATE_DETAIL_LABELS[stage][state]}
    </span>
  );
}
