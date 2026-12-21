import { ChevronLeft, CircleCheck, ListChecks, Users } from 'lucide-react';
import { Link } from 'react-router';
import type { AttentionKey } from '../../models';
import type { AttentionItem } from '../../services/childWorkflow';
import { cn } from '../../utils/cn';
import { formatCount, formatNumber } from '../../utils/format';
import { ATTENTION_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';

/** בעיות הדורשות החלטה מסומנות באדום; עבודה ממתינה – בכתום; משימות – בכחול. */
const SEVERITY: Record<AttentionItem['key'], 'issue' | 'todo' | 'task'> = {
  review_pending: 'todo',
  missing_recording: 'issue',
  quality_unusable: 'issue',
  mapping_failed: 'issue',
  mapping_waiting: 'todo',
  cdi_incomplete: 'todo',
  no_experiment: 'todo',
  tasks_due: 'task',
};

const SEVERITY_BAR: Record<'issue' | 'todo' | 'task', string> = {
  issue: 'bg-danger',
  todo: 'bg-warning',
  task: 'bg-info',
};

interface AttentionPanelProps {
  items: readonly AttentionItem[];
  /**
   * נקרא בבחירת נושא, לפני המעבר לטבלת הנבדקים. הסינון נשמר בזיכרון בלבד;
   * כתובת העמוד מזהה את העמוד ולא את הסינון.
   */
  onSelect: (key: AttentionKey) => void;
  className?: string;
}

/** רשימת "דורש טיפול": מה פתוח עכשיו, וקישור ישיר לרשומות המסוננות. */
export function AttentionPanel({ items, onSelect, className }: AttentionPanelProps) {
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
            const { key } = item;
            const severity = SEVERITY[key];
            const label = ATTENTION_LABELS[key];
            const isTask = key === 'tasks_due';
            return (
              <li key={key}>
                <Link
                  to={isTask ? '/tasks' : '/participants'}
                  {...(isTask
                    ? {}
                    : {
                        onClick: () => {
                          onSelect(key);
                        },
                      })}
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
                          {formatCount(item.children, 'ילד/ה אחד/ת', 'ילדים')} · הצגה בטבלת הנבדקים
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
