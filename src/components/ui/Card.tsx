import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface CardProps {
  title: ReactNode;
  /** מזהה ייחודי לכותרת, לקישור נגיש בין הכותרת לאזור. */
  headingId: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** סמל קטן לצד הכותרת. */
  icon?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

/** משטח תוכן: כותרת קומפקטית, קו הפרדה דק ותוכן. */
export function Card({
  title,
  headingId,
  description,
  actions,
  icon,
  className,
  bodyClassName,
  children,
}: CardProps) {
  return (
    <section
      aria-labelledby={headingId}
      className={cn('flex flex-col rounded-xl border border-line bg-surface shadow-xs', className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4 md:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          {icon ? <span className="mt-0.5 shrink-0 text-ink-3">{icon}</span> : null}
          <div className="min-w-0">
            <h2 id={headingId} className="text-[0.9375rem] leading-6 font-semibold text-ink">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-[0.8125rem] leading-5 text-ink-3">{description}</p>
            ) : null}
          </div>
        </div>
        {actions}
      </header>
      <div className={cn('flex-1 p-4 md:px-5 md:pb-5', bodyClassName)}>{children}</div>
    </section>
  );
}
