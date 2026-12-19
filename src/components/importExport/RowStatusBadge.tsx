import {
  CircleCheck,
  CircleMinus,
  CircleX,
  TriangleAlert,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import type { ImportMode, ImportRowStatus } from '../../models';
import {
  IMPORT_ROW_STATUS_LABELS,
  IMPORT_ROW_STATUS_LABELS_COMPLETION_ONLY,
  IMPORT_ROW_STATUS_LABELS_WITH_COMPLETION,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';

const PRESENTATION: Record<ImportRowStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  ready: { tone: 'success', icon: CircleCheck },
  review: { tone: 'warning', icon: TriangleAlert },
  existing: { tone: 'neutral', icon: UserCheck },
  duplicate: { tone: 'danger', icon: CircleX },
  conflict: { tone: 'danger', icon: CircleX },
  invalid: { tone: 'danger', icon: CircleX },
};

interface RowStatusBadgeProps {
  status: ImportRowStatus;
  /** אופן הייבוא שנבחר; קובע מה ייעשה בנבדקים חדשים ובנבדקים קיימים. */
  mode?: ImportMode;
}

/** מצב שורה בתצוגה המקדימה של הייבוא: צבע, סמל וטקסט. */
export function RowStatusBadge({ status, mode = 'create' }: RowStatusBadgeProps) {
  const skippedNew = mode === 'complete' && (status === 'ready' || status === 'review');
  const { tone, icon: Icon } = skippedNew
    ? { tone: 'neutral' as const, icon: CircleMinus }
    : PRESENTATION[status];
  const label =
    (mode === 'complete'
      ? IMPORT_ROW_STATUS_LABELS_COMPLETION_ONLY[status]
      : mode === 'both'
        ? IMPORT_ROW_STATUS_LABELS_WITH_COMPLETION[status]
        : undefined) ?? IMPORT_ROW_STATUS_LABELS[status];
  return (
    <Badge tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
      {label}
    </Badge>
  );
}
