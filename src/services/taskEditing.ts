import type {
  DatasetChanges,
  ResearchTask,
  StudyDataset,
  TaskCategory,
  TaskStatus,
  ValidationErrors,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { createIdAllocator } from './ids';
import { listChildren } from './participants';
import { checkIdentifier } from './validationErrors';

/** אורך הכותרת המרבי, כמו במסד הנתונים (`tasks_title_valid`). */
export const MAX_TASK_TITLE_LENGTH = 200;

/** מצב הטופס של משימה. שדה ריק – אין ערך (`null`). */
export interface TaskDraft {
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  dueOn: string;
  assigneeId: string;
  participantId: string;
  recordingId: string;
}

export function createTaskDraft(task: ResearchTask | null): TaskDraft {
  return {
    title: task?.title ?? '',
    category: task?.category ?? 'sessions',
    status: task?.status ?? 'open',
    dueOn: task?.dueOn ?? '',
    assigneeId: task?.assigneeId ?? '',
    participantId: task?.participantId ?? '',
    recordingId: task?.recordingId ?? '',
  };
}

/** ההקלטות שאפשר לקשר למשימה: של הילד/ה שנבחר/ה, או כולן כאשר לא נבחר/ה ילד/ה. */
export function listLinkableRecordings(dataset: StudyDataset, participantId: string) {
  if (participantId === '') return dataset.recordings;
  const sessionIds = new Set(
    dataset.sessions
      .filter((session) => session.childId === participantId)
      .map((session) => session.id),
  );
  return dataset.recordings.filter((recording) => sessionIds.has(recording.sessionId));
}

/**
 * בודק טופס משימה. `allowedResearchers` – קודי החוקרים שאפשר להקצות (במסד הנתונים:
 * החוקרים הפעילים במחקר וקוד שכבר שמור במשימה); `null` – אין רשימה מחייבת.
 */
export function validateTaskDraft(
  draft: TaskDraft,
  dataset: StudyDataset,
  allowedResearchers: readonly string[] | null,
): ValidationErrors {
  const errors: ValidationErrors = {};
  const title = draft.title.trim();
  if (title === '') errors.title = 'required';
  else if (title.length > MAX_TASK_TITLE_LENGTH) errors.title = 'too_long';

  if (draft.dueOn.trim() !== '' && !isIsoDate(draft.dueOn)) errors.dueOn = 'invalid_date';

  const assignee = draft.assigneeId.trim();
  if (assignee !== '') {
    const identifierError = checkIdentifier(assignee);
    if (identifierError) errors.assigneeId = identifierError;
    else if (allowedResearchers !== null && !allowedResearchers.includes(assignee)) {
      errors.assigneeId = 'unknown_researcher';
    }
  }

  if (
    draft.participantId !== '' &&
    !listChildren(dataset.participants).some((child) => child.id === draft.participantId)
  ) {
    errors.participantId = 'required';
  }
  if (
    draft.recordingId !== '' &&
    !listLinkableRecordings(dataset, draft.participantId).some(
      (recording) => recording.id === draft.recordingId,
    )
  ) {
    errors.recordingId = 'required';
  }
  return errors;
}

export interface SavedTask {
  taskId: string;
  changes: DatasetChanges;
}

/** בונה את השינויים לשמירת משימה – חדשה (`taskId` הוא `null`) או קיימת. */
export function buildTaskChanges(
  dataset: StudyDataset,
  taskId: string | null,
  draft: TaskDraft,
): SavedTask {
  if (taskId !== null && !dataset.tasks.some((task) => task.id === taskId)) {
    throw new RangeError(`Unknown task: ${taskId}`);
  }
  const id =
    taskId ??
    createIdAllocator(
      'T',
      3,
      dataset.tasks.map((task) => task.id),
    )();
  const orNull = (value: string) => (value.trim() === '' ? null : value.trim());
  const task: ResearchTask = {
    id,
    title: draft.title.trim(),
    category: draft.category,
    status: draft.status,
    dueOn: orNull(draft.dueOn),
    assigneeId: orNull(draft.assigneeId),
    participantId: orNull(draft.participantId),
    recordingId: orNull(draft.recordingId),
  };
  return { taskId: id, changes: { tasks: [task] } };
}
