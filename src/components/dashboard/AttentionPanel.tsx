import { ChevronLeft, CircleCheck, ListChecks, Users } from 'lucide-react';
import { Link } from 'react-router';
import type { AttentionKey } from '../../models';
import type { AttentionItem } from '../../services/dyadOverview';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import { ATTENTION_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';

/** בעיות הדורשות החלטה מסומנות באדום; עבודה ממתינה – בכתום; משימות – בכחול. */
const SEVERITY: Record<AttentionItem['key'], 'issue' | 'todo' | 'task'> = {
  quality_pending: 'todo',
  missing_recording: 'issue',
  quality_rejected: 'issue',
  mapping_waiting: 'todo',
  cdi_incomplete: 'todo',
  unscheduled: 'todo',
  tasks_due: 'task',
};

const SEVERITY_BAR: Record<'issue' | 'todo' | 'task', string> = {
  issue: 'bg-danger',
  todo: 'bg-warning',
  task: 'bg-info',
};

/** מצב הניווט המועבר לעמוד הנבדקים – מסנן לפי נושא פתוח. אינו כולל פרטי נבדקים. */
export interface ParticipantsNavigationState {
  attention?: AttentionKey;
}

interface AttentionPanelProps {
  items: readonly AttentionItem[];
  className?: string;
}

/** רשימת "דורש טיפול": מה פתוח עכשיו, וקישור ישיר לרשומות המסוננות. */
export function AttentionPanel({ items, className }: AttentionPanelProps) {
  const total = items.reduce((sum, item) => sum + item.count, 0);

  return (
    <Card
      headingId="attention-heading"
      title="דורש טיפול"
      description={
        items.length > 0
          ? `${formatNumber(items.length)} נושאים פתוחים · ${formatNumber(total)} רשומות`
          : 'אין נושאים פתוחים'
      }
      bodyClassName="px-2 pt-2 pb-2 md:px-2 md:pb-2"
      {...(className ? { className } : {})}
    >
      {items.length === 0 ? (
        <p className="flex items-center gap-2 px-3 py-6 text-sm text-ink-2">
          <CircleCheck size={18} className="text-success" aria-hidden="true" />
          כל הרשומות מעודכנות. אין פריטים הממתינים לטיפול.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((item) => {
            const severity = SEVERITY[item.key];
            const label = ATTENTION_LABELS[item.key];
            const isTask = item.key === 'tasks_due';
            const state: ParticipantsNavigationState | undefined = isTask
              ? undefined
              : { attention: item.key as AttentionKey };
            return (
              <li key={item.key}>
                <Link
                  to={isTask ? '/tasks' : '/participants'}
                  state={state}
                  className="group flex min-h-14 items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150 hover:bg-surface-hover"
                >
                  <span
                    aria-hidden="true"
                    className={cn('h-8 w-[3px] shrink-0 rounded-full', SEVERITY_BAR[severity])}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">{label.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                      {isTask ? (
                        <>
                          <ListChecks size={13} aria-hidden="true" />
                          מעבר לרשימת המשימות
                        </>
                      ) : (
                        <>
                          <Users size={13} aria-hidden="true" />
                          {formatNumber(item.dyads)} צמדים · הצגת הרשומות
                        </>
                      )}
                    </span>
                  </span>
                  <span className="text-end">
                    <span className="block text-xl leading-6 font-semibold text-ink-brand tabular-nums">
                      {formatNumber(item.count)}
                    </span>
                    <span className="block text-2xs text-ink-3">{label.unit}</span>
                  </span>
                  <ChevronLeft
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 text-ink-3 transition-transform duration-150 group-hover:-translate-x-0.5 group-hover:text-ink-2"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
