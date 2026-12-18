import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface CardProps {
  title: string;
  /** מזהה ייחודי לכותרת, לקישור נגיש בין הכותרת לאזור. */
  headingId: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** משטח תוכן לבן עם כותרת. */
export function Card({ title, headingId, description, actions, className, children }: CardProps) {
  return (
    <section
      aria-labelledby={headingId}
      className={cn('rounded-lg border border-line bg-white', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4 md:px-5 md:pt-5">
        <div className="min-w-0">
          <h2 id={headingId} className="text-base font-semibold text-navy-900">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-sm text-slate-600">{description}</p> : null}
        </div>
        {actions}
      </div>
      <div className="p-4 md:p-5">{children}</div>
    </section>
  );
}
