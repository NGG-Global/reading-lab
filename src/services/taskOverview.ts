import type { ResearchTask, TaskStatus } from '../models';

const STATUS_ORDER: Record<TaskStatus, number> = {
  in_progress: 0,
  open: 1,
  done: 2,
};

/** ממיין משימות: בטיפול, פתוחות ולבסוף משימות שהושלמו; בתוך כל קבוצה לפי תאריך היעד. */
export function sortTasks(tasks: readonly ResearchTask[]): ResearchTask[] {
  return [...tasks].sort((a, b) => {
    const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (byStatus !== 0) return byStatus;
    if (a.dueOn === b.dueOn) return a.id.localeCompare(b.id);
    if (a.dueOn === null) return 1;
    if (b.dueOn === null) return -1;
    return a.dueOn.localeCompare(b.dueOn);
  });
}
