import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type BadgeTone = 'neutral' | 'navy' | 'teal' | 'amber' | 'red';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-slate-200 bg-slate-50 text-slate-700',
  navy: 'border-navy-200 bg-navy-50 text-navy-800',
  teal: 'border-teal-200 bg-teal-50 text-teal-800',
  amber: 'border-amber-300 bg-amber-50 text-amber-900',
  red: 'border-red-200 bg-red-50 text-red-800',
};

interface BadgeProps {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', icon, children }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE_CLASSES[tone],
      )}
    >
      {icon}
      {children}
    </span>
  );
}
