import {
  CalendarDays,
  CircleCheck,
  CircleDashed,
  ListPlus,
  LoaderCircle,
  Pencil,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { DataOriginNotice } from '../components/DataOriginNotice';
import { DataStatusGate } from '../components/DataStatusGate';
import { PageIntro } from '../components/PageIntro';
import { TaskFormDialog } from '../components/tasks/TaskFormDialog';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { LtrText } from '../components/ui/LtrText';
import { useCanEdit } from '../hooks/useWorkspace';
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

interface TaskItemProps {
  task: ResearchTask;
  asOf: IsoDate;
  /** קוד הילד/ה המקושר/ת, אם יש. */
  childCode: string | null;
  onEdit: (() => void) | null;
}

function TaskItem({ task, asOf, childCode, onEdit }: TaskItemProps) {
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
          {childCode ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                ילד/ה <LtrText mono>{childCode}</LtrText>
              </span>
            </>
          ) : null}
          {task.recordingId ? (
            <>
              <span aria-hidden="true">·</span>
              <span>מקושרת להקלטה</span>
            </>
          ) : null}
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
        <span className="inline-flex items-center gap-1 text-ink-2">
          <UserRound size={14} aria-hidden="true" />
          {task.assigneeId ? (
            <>
              <span className="sr-only">אחראי/ת:</span>
              <LtrText mono>{task.assigneeId}</LtrText>
            </>
          ) : (
            'לא הוקצתה'
          )}
        </span>
        <Badge tone={tone}>{TASK_STATUS_LABELS[task.status]}</Badge>
        {onEdit ? (
          <Button
            variant="ghost"
            className="min-h-10 px-2.5"
            aria-label={`עריכת המשימה ${task.id}`}
            onClick={onEdit}
          >
            <Pencil size={16} aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

type Editor = { kind: 'new' } | { kind: 'edit'; taskId: string };

function TasksContent({ dataset }: { dataset: StudyDataset }) {
  const tasks = useMemo(() => sortTasks(dataset.tasks), [dataset.tasks]);
  const canEdit = useCanEdit();
  const [editor, setEditor] = useState<Editor | null>(null);
  const childCodes = useMemo(
    () =>
      new Map(
        dataset.participants.flatMap((participant) =>
          participant.role === 'child' ? [[participant.id, participant.code] as const] : [],
        ),
      ),
    [dataset.participants],
  );
  // המשימה הנערכת נקראת מהנתונים העדכניים, כדי שעדכון של חוקר/ת אחר/ת יזוהה בטופס.
  const editedTask =
    editor?.kind === 'edit' ? (dataset.tasks.find((task) => task.id === editor.taskId) ?? null) : null;

  return (
    <>
      <DataOriginNotice origin={dataset.origin} />

      {canEdit ? (
        <div>
          <Button
            variant="primary"
            icon={<ListPlus size={18} aria-hidden="true" />}
            onClick={() => {
              setEditor({ kind: 'new' });
            }}
          >
            משימה חדשה
          </Button>
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
          אין משימות במחקר.
        </p>
      ) : null}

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
                  <TaskItem
                    key={task.id}
                    task={task}
                    asOf={dataset.asOf}
                    childCode={task.participantId ? (childCodes.get(task.participantId) ?? null) : null}
                    onEdit={
                      canEdit
                        ? () => {
                            setEditor({ kind: 'edit', taskId: task.id });
                          }
                        : null
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {editor && (editor.kind === 'new' || editedTask) ? (
        <TaskFormDialog
          dataset={dataset}
          task={editedTask}
          onClose={() => {
            setEditor(null);
          }}
        />
      ) : null}
    </>
  );
}

export function TasksPage() {
  return (
    <div className="space-y-5 md:space-y-6">
      <PageIntro>
        משימות צוות המחקר, לפי סטטוס ותאריך יעד. משימות באיחור או בשלושת הימים הקרובים מודגשות.
        משימה מוקצית לחוקר/ת לפי קוד, ואפשר לקשר אותה לילד/ה ולהקלטה.
      </PageIntro>
      <DataStatusGate emptyLead="משימות הצוות יוצגו כאן לאחר טעינת נתונים.">
        {(dataset) => <TasksContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
