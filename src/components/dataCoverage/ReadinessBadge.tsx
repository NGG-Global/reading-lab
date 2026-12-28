import type { ReadinessCell } from '../../models';
import { READINESS_STATUS_LABELS, readinessReasonText } from '../../utils/coverageLabels';
import { Badge } from '../ui/Badge';
import { READINESS_TONES } from './coverageStyle';

/** סטטוס מוכנות. `isPartial` – הערך מחושב, אבל יש כפולות שהוצגו וטרם אושרו. */
export function ReadinessBadge({ cell, withReasons = false }: { cell: ReadinessCell; withReasons?: boolean }) {
  return (
    <div className="min-w-0">
      <Badge tone={READINESS_TONES[cell.status]}>{READINESS_STATUS_LABELS[cell.status]}</Badge>
      {cell.isPartial ? <span className="mt-0.5 block text-xs text-warning-ink">מידע חלקי</span> : null}
      {withReasons && cell.reasons.length > 0 ? (
        <span className="mt-0.5 block text-xs leading-relaxed text-ink-2">{cell.reasons.map(readinessReasonText).join(' · ')}</span>
      ) : null}
    </div>
  );
}
