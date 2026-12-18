import {
  CalendarDays,
  CircleCheck,
  CircleDashed,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import { useMemo } from 'react';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { SyntheticDataNotice } from '../components/SyntheticDataNotice';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { LtrText } from '../components/ui/LtrText';
import type { IsoDate, ResearchTask, StudyDataset, TaskStatus } from '../models';
import { sortTasks } from '../services/taskOverview';
import { cn } from '../utils/cn';
import { diffInDays } from '../utils/dates';
import { formatDate, formatNumber } from '../utils/format';
import { TASK_CATEGORY_LABELS, TASK_STATUS_LABELS } from '../utils/labels';

const STATUS_PRESENTATION: Record<
  TaskStatus,
  { tone: BadgeTone; icon: LucideIcon; heading: string }
> = {
  in_progress: { tone: 'info', icon: LoaderCircle, heading: 'בטיפול' },
  open: { tone: 'pending', icon: CircleDashed, heading: 'פתוחות' },
  done: { tone: 'success', icon: CircleCheck, heading: 'הושלמו' },
};

const GROUP_ORDER: readonly TaskStatus[] = ['in_progress', 'open', 'done'];

/** מועד היעד ביחס לתאריך הנתונים: באיחור, קרוב (עד שלושה ימים) או רגיל. */
function dueState(task: ResearchTask, asOf: IsoDate): 'overdue' | 'soon' | 'normal' {
  if (task.status === 'done' || task.dueOn === null) return 'normal';
  const days = diffInDays(asOf, task.dueOn);
  if (days < 0) return 'overdue';
  if (days <= 3) return 'soon';
  return 'normal';
}

function TaskItem({ task, asOf }: { task: ResearchTask; asOf: IsoDate }) {
  const { tone, icon: StatusIcon } = STATUS_PRESENTATION[task.status];
  const due = dueState(task, asOf);
  const isDone = task.status === 'done';

  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-hover md:px-5">
      <StatusIcon
        size={18}
        strokeWidth={1.75}
        aria-hidden="true"
        className={cn(
          'shrink-0',
          isDone ? 'text-success' : task.status === 'in_progress' ? 'text-info' : 'text-ink-3',
        )}
      />
      <div className="min-w-0 flex-1 basis-60">
        <p
          className={cn(
            'text-sm font-medium',
            isDone ? 'text-ink-3 line-through decoration-line-strong' : 'text-ink',
          )}
        >
          {task.title}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
          <span>{TASK_CATEGORY_LABELS[task.category]}</span>
          <span aria-hidden="true">·</span>
          <LtrText mono>{task.id}</LtrText>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-[0.8125rem]">
        <span
          className={cn(
            'inline-flex items-center gap-1.5',
            due === 'overdue'
              ? 'font-medium text-danger-ink'
              : due === 'soon'
                ? 'font-medium text-warning-ink'
                : 'text-ink-3',
          )}
        >
          <CalendarDays size={14} aria-hidden="true" />
          {task.dueOn ? (
            <>
              <span className="sr-only">תאריך יעד:</span>
              <LtrText>{formatDate(task.dueOn)}</LtrText>
              {due === 'overdue' ? <span>· באיחור</span> : null}
              {due === 'soon' ? <span>· בקרוב</span> : null}
            </>
          ) : (
            'ללא תאריך יעד'
          )}
        </span>
        <Badge tone={tone}>{TASK_STATUS_LABELS[task.status]}</Badge>
      </div>
    </li>
  );
}

function TasksContent({ dataset }: { dataset: StudyDataset }) {
  const tasks = useMemo(() => sortTasks(dataset.tasks), [dataset.tasks]);

  return (
    <>
      {dataset.origin === 'synthetic' ? <SyntheticDataNotice /> : null}

      <div className="space-y-5">
        {GROUP_ORDER.map((status) => {
          const group = tasks.filter((task) => task.status === status);
          if (group.length === 0) return null;
          const headingId = `tasks-${status}-heading`;
          return (
            <section key={status} aria-labelledby={headingId}>
              <h2
                id={headingId}
                className="mb-2 flex items-center gap-2 px-1 text-[0.8125rem] font-semibold text-ink-2"
              >
                {STATUS_PRESENTATION[status].heading}
                <span className="rounded-xs bg-navy-100 px-1.5 text-2xs leading-5 text-ink-2 tabular-nums">
                  {formatNumber(group.length)}
                </span>
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                {group.map((task) => (
                  <TaskItem key={task.id} task={task} asOf={dataset.asOf} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}

export function TasksPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        משימות צוות המחקר, לפי סטטוס ותאריך יעד. משימות באיחור או בשלושת הימים הקרובים מודגשות.
        יצירה ועדכון של משימות ייכללו בשלב הפיתוח הבא.
      </PageIntro>
      <DataStatusGate emptyLead="משימות הצוות יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => <TasksContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
