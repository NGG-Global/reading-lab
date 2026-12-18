import type { ReactNode } from 'react';
import { cn } from '../utils/cn';

interface PageIntroProps {
  children: ReactNode;
  /** פעולות עמוד ראשיות, מוצגות בקצה השורה. */
  actions?: ReactNode;
  className?: string;
}

/** משפט פתיחה קצר המסביר את מטרת העמוד. כותרת העמוד עצמה מוצגת בכותרת העליונה. */
export function PageIntro({ children, actions, className }: PageIntroProps) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-3', className)}>
      <p className="max-w-3xl text-sm leading-relaxed text-ink-2">{children}</p>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
