import type { DataOrigin, IsoDate } from './common';
import type { Participant } from './participant';
import type { Questionnaire } from './questionnaire';
import type { Recording } from './recording';
import type { Session } from './session';
import type { ResearchTask } from './task';

/** תמונת מצב מלאה של נתוני המחקר. */
export interface StudyDataset {
  origin: DataOrigin;
  /** התאריך שביחס אליו נוצרו או עודכנו הנתונים. */
  asOf: IsoDate;
  participants: Participant[];
  sessions: Session[];
  recordings: Recording[];
  questionnaires: Questionnaire[];
  tasks: ResearchTask[];
}

/** מדדי הסיכום המוצגים בעמוד הסקירה הכללית. */
export interface StudySummary {
  participants: {
    /** כלל הנבדקים הרשומים – ילדים והורים מלווים. */
    registered: number;
    children: number;
    caregivers: number;
  };
  /** ילדים שהשלימו מפגש אחד לפחות. */
  participatingChildren: number;
  sessions: {
    completed: number;
    scheduled: number;
    cancelled: number;
  };
  cdi: {
    completed: number;
    total: number;
  };
  recordings: {
    total: number;
    pendingReview: number;
    approved: number;
    rejected: number;
  };
  mapping: {
    /** הקלטות מאושרות שמיפוין הושלם. */
    completed: number;
    inProgress: number;
    notStarted: number;
    /** הקלטות שאושרו בבקרת האיכות – הבסיס לחישוב ההתקדמות. */
    eligible: number;
    /** אחוז שלם בין 0 ל-100. */
    percent: number;
  };
}

/** מספר המפגשים שהושלמו בשבוע נתון (שבוע מתחיל ביום ראשון). */
export interface WeeklySessionCount {
  weekStart: IsoDate;
  count: number;
}

export type RecordingStage =
  | 'pending_review'
  | 'awaiting_mapping'
  | 'mapping_in_progress'
  | 'mapped'
  | 'rejected';

export interface RecordingStageCount {
  stage: RecordingStage;
  count: number;
}
