import type { ReactNode } from 'react';
import { ScanpathMotif } from '../brand/ScanpathMotif';

interface EmptyStateProps {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  /** מצב ריק קטן בתוך משטח קיים (למשל טבלה ללא תוצאות). */
  compact?: boolean;
}

export function EmptyState({ title, description, action, compact = false }: EmptyStateProps) {
  if (compact) {
    return (
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <ScanpathMotif className="h-16" />
        <p className="mt-3 text-sm font-semibold text-ink">{title}</p>
        <p className="mt-1 max-w-sm text-[0.8125rem] leading-relaxed text-ink-3">{description}</p>
        {action ? <div className="mt-4">{action}</div> : null}
      </div>
    );
  }

  return (
    <div className="animate-enter flex flex-col items-center rounded-xl border border-line bg-surface px-6 py-12 text-center shadow-xs md:py-16">
      <ScanpathMotif />
      <h2 className="mt-5 text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-2">{description}</p>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
