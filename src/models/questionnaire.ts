import type { IsoDate } from './common';

export type QuestionnaireType = 'CDI-III';

export type QuestionnaireStatus = 'not_sent' | 'sent' | 'completed';

/** שאלון הורים עבור ילד/ה במחקר. */
export interface Questionnaire {
  /** מזהה שאלון, למשל RL-Q-014. */
  id: string;
  /** קוד המחקר של הילד/ה שעליו/ה מולא השאלון. */
  childId: string;
  type: QuestionnaireType;
  status: QuestionnaireStatus;
  completedOn: IsoDate | null;
}
