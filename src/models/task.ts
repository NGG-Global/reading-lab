import type { IsoDate } from './common';

export type TaskStatus = 'open' | 'in_progress' | 'done';

export type TaskCategory =
  | 'recruitment'
  | 'sessions'
  | 'questionnaires'
  | 'quality_review'
  | 'mapping';

/** משימה של צוות המחקר. */
export interface ResearchTask {
  /** מזהה משימה, למשל RL-T-003. */
  id: string;
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  dueOn: IsoDate | null;
}
