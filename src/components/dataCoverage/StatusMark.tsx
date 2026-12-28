import type { CoverageStatus } from '../../models';
import { COVERAGE_TONES } from '../../services/coverage';
import { COVERAGE_STATUS_LABELS } from '../../utils/coverageLabels';
import { Badge } from '../ui/Badge';
import { BADGE_TONES, STATUS_ICONS } from './coverageStyle';

/** סטטוס של כפולה: סמל וטקסט יחד. */
export function StatusBadge({ status }: { status: CoverageStatus }) {
  const Icon = STATUS_ICONS[status];
  return (
    <Badge tone={BADGE_TONES[COVERAGE_TONES[status]]} icon={<Icon size={14} aria-hidden="true" />}>
      {COVERAGE_STATUS_LABELS[status]}
    </Badge>
  );
}
