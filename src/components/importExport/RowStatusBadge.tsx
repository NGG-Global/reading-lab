import { CircleCheck, CircleX, TriangleAlert, UserCheck, type LucideIcon } from 'lucide-react';
import type { ImportRowStatus } from '../../models';
import { IMPORT_ROW_STATUS_LABELS } from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';

const PRESENTATION: Record<ImportRowStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  ready: { tone: 'teal', icon: CircleCheck },
  review: { tone: 'amber', icon: TriangleAlert },
  existing: { tone: 'neutral', icon: UserCheck },
  duplicate: { tone: 'red', icon: CircleX },
  conflict: { tone: 'red', icon: CircleX },
  invalid: { tone: 'red', icon: CircleX },
};

interface RowStatusBadgeProps {
  status: ImportRowStatus;
}

/** מצב שורה בתצוגה המקדימה של הייבוא: צבע, סמל וטקסט. */
export function RowStatusBadge({ status }: RowStatusBadgeProps) {
  const { tone, icon: Icon } = PRESENTATION[status];
  return (
    <Badge tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
      {IMPORT_ROW_STATUS_LABELS[status]}
    </Badge>
  );
}
