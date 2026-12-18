import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type BadgeTone =
  'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'pending';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-line bg-surface-sunken text-ink-2',
  accent: 'border-teal-200 bg-accent-soft text-accent-ink',
  success: 'border-[#bfe3d5] bg-success-soft text-success-ink',
  warning: 'border-warning-line bg-warning-soft text-warning-ink',
  danger: 'border-danger-line bg-danger-soft text-danger-ink',
  info: 'border-[#c9dbf2] bg-info-soft text-info-ink',
  pending: 'border-line bg-pending-soft text-pending-ink',
};

interface BadgeProps {
  tone?: BadgeTone;
  /** סמל מצב. אם לא סופק, מוצגת נקודה קטנה בצבע הגוון – הטקסט נושא את המשמעות. */
  icon?: ReactNode;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-navy-300',
  accent: 'bg-teal-500',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  pending: 'bg-pending',
};

/** תווית מצב קומפקטית. המשמעות תמיד בטקסט; הצבע והסמל משלימים אותה. */
export function Badge({ tone = 'neutral', icon, dot = false, children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-sm border px-2 text-xs leading-none font-medium whitespace-nowrap',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {icon ??
        (dot ? (
          <span
            className={cn('size-1.5 shrink-0 rounded-full', DOT_CLASSES[tone])}
            aria-hidden="true"
          />
        ) : null)}
      {children}
    </span>
  );
}
