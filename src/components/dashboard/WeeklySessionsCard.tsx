import { lazy, Suspense, useState } from 'react';
import type { WeeklySessionCount } from '../../models';
import { formatDate, formatNumber } from '../../utils/format';
import { Card } from '../ui/Card';
import { Skeleton } from '../ui/Skeleton';
import { LtrText } from '../ui/LtrText';
import { SegmentedControl } from '../ui/SegmentedControl';

const WeeklySessionsChart = lazy(() => import('./WeeklySessionsChart'));

type ViewMode = 'chart' | 'table';

const VIEW_OPTIONS = [
  { value: 'chart', label: 'תרשים' },
  { value: 'table', label: 'טבלה' },
] as const;

interface WeeklySessionsCardProps {
  weeks: readonly WeeklySessionCount[];
  className?: string;
}

/** ניסויים שתועדו בכל שבוע, לפי תאריך ההקלטה – כתרשים עמודות או כטבלה מקבילה. */
export function WeeklySessionsCard({ weeks, className }: WeeklySessionsCardProps) {
  const [view, setView] = useState<ViewMode>('chart');
  const total = weeks.reduce((sum, week) => sum + week.count, 0);

  return (
    <Card
      headingId="weekly-sessions-heading"
      title="ניסויים לפי שבוע"
      description={`${formatNumber(weeks.length)} השבועות האחרונים · לפי תאריך ההקלטה · ציר הזמן לפי תאריך תחילת השבוע (יום ראשון)`}
      actions={
        <SegmentedControl
          label="אופן הצגת הנתונים"
          options={VIEW_OPTIONS}
          value={view}
          onChange={setView}
        />
      }
      {...(className ? { className } : {})}
    >
      {view === 'chart' ? (
        <figure>
          <figcaption className="sr-only">
            תרשים עמודות: מספר הניסויים שתועדו בכל שבוע, לפי תאריך ההקלטה. סך הכול {formatNumber(total)} ניסויים.
            הנתונים המלאים זמינים בתצוגת הטבלה.
          </figcaption>
          <Suspense fallback={<Skeleton className="h-60 w-full" />}>
            <WeeklySessionsChart weeks={weeks} />
          </Suspense>
        </figure>
      ) : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full border-collapse text-[0.8125rem]">
            <thead>
              <tr className="border-b border-line-strong text-ink-2">
                <th scope="col" className="py-2 ps-1 pe-3 text-start font-medium">
                  תחילת השבוע
                </th>
                <th scope="col" className="py-2 ps-3 pe-1 text-start font-medium">
                  ניסויים
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {weeks.map((week) => (
                <tr key={week.weekStart}>
                  <td className="py-1.5 ps-1 pe-3">
                    <LtrText>{formatDate(week.weekStart)}</LtrText>
                  </td>
                  <td className="py-1.5 ps-3 pe-1 tabular-nums">{formatNumber(week.count)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line-strong font-semibold text-ink">
                <th scope="row" className="py-2 ps-1 pe-3 text-start">
                  סך הכול
                </th>
                <td className="py-2 ps-3 pe-1 tabular-nums">{formatNumber(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}
