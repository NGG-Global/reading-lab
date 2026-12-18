import { CircleCheck, CircleDashed, LoaderCircle, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { SyntheticDataNotice } from '../components/SyntheticDataNotice';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { LtrText } from '../components/ui/LtrText';
import type { StudyDataset, TaskStatus } from '../models';
import { sortTasks } from '../services/taskOverview';
import { cn } from '../utils/cn';
import { formatDate } from '../utils/format';
import { TASK_CATEGORY_LABELS, TASK_STATUS_LABELS } from '../utils/labels';

const STATUS_PRESENTATION: Record<TaskStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  open: { tone: 'neutral', icon: CircleDashed },
  in_progress: { tone: 'navy', icon: LoaderCircle },
  done: { tone: 'teal', icon: CircleCheck },
};

function TasksContent({ dataset }: { dataset: StudyDataset }) {
  const tasks = useMemo(() => sortTasks(dataset.tasks), [dataset.tasks]);

  return (
    <>
      {dataset.origin === 'synthetic' ? <SyntheticDataNotice /> : null}

      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
        {tasks.map((task) => {
          const { tone, icon: StatusIcon } = STATUS_PRESENTATION[task.status];
          return (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 md:px-5"
            >
              <div className="min-w-0 flex-1 basis-72">
                <p
                  className={cn(
                    'font-medium',
                    task.status === 'done' ? 'text-slate-600' : 'text-navy-900',
                  )}
                >
                  {task.title}
                </p>
                <p className="mt-0.5 text-sm text-slate-600">
                  {TASK_CATEGORY_LABELS[task.category]}
                  <span className="mx-2 text-slate-300" aria-hidden="true">
                    |
                  </span>
                  <LtrText>{task.id}</LtrText>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-4 text-sm">
                <span className="text-slate-600">
                  {task.dueOn ? (
                    <>
                      תאריך יעד: <LtrText>{formatDate(task.dueOn)}</LtrText>
                    </>
                  ) : (
                    'ללא תאריך יעד'
                  )}
                </span>
                <Badge tone={tone} icon={<StatusIcon size={12} aria-hidden="true" />}>
                  {TASK_STATUS_LABELS[task.status]}
                </Badge>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function TasksPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        משימות צוות המחקר, ממוינות לפי סטטוס ותאריך יעד. יצירה ועדכון של משימות ייכללו בשלב הפיתוח
        הבא.
      </PageIntro>
      <DataStatusGate emptyLead="משימות הצוות יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => <TasksContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
