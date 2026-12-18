import type { IsoDate } from './common';

export type TaskStatus = 'open' | 'in_progress' | 'done';

export type TaskCategory =
  | 'recruitment'
  | 'sessions'
  | 'questionnaires'
  | 'quality_review'
  | 'mapping';

/**
 * משימה של צוות המחקר. הכותרת היא תיאור עבודה קצר בלבד, ואסור שתכלול פרטים
 * מזהים של נבדק/ת. הקישורים הם מזהים בלבד (תואמים לטבלה `tasks` במסד הנתונים).
 */
export interface ResearchTask {
  /** מזהה משימה, למשל RL-T-003. */
  id: string;
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  dueOn: IsoDate | null;
  /** קוד החוקר/ת האחראי/ת (לא שם). `null` – לא הוקצתה. */
  assigneeId: string | null;
  /** המזהה הפנימי של הילד/ה שהמשימה עוסקת בו/ה. `null` – ללא קישור. */
  participantId: string | null;
  /** מזהה ההקלטה שהמשימה עוסקת בה. `null` – ללא קישור. */
  recordingId: string | null;
}
