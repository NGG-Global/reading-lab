import { Database, FlaskConical } from 'lucide-react';
import type { DataOrigin } from '../models';
import { cn } from '../utils/cn';
import { DATA_CLASSIFICATION_LABELS } from '../utils/labels';

interface DataClassificationBadgeProps {
  origin: DataOrigin;
}

/** סיווג הנתונים של המחקר הפעיל במסד, בכותרת העליונה. נתונים סינתטיים מסומנים בענבר. */
export function DataClassificationBadge({ origin }: DataClassificationBadgeProps) {
  const isSynthetic = origin === 'synthetic';
  const Icon = isSynthetic ? FlaskConical : Database;
  return (
    <p
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold',
        isSynthetic
          ? 'border-warning-line bg-warning-soft text-warning-ink'
          : 'border-line-strong bg-surface text-ink-2',
      )}
    >
      <Icon size={14} aria-hidden="true" />
      {DATA_CLASSIFICATION_LABELS[origin]}
    </p>
  );
}
