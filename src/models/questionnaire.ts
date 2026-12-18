import type { IsoDate } from './common';

export type QuestionnaireType = 'CDI-III';

export type QuestionnaireStatus = 'not_sent' | 'sent' | 'completed';

/**
 * שאלון הורים על התפתחות השפה של ילד/ה (ממולא על ידי האם לאחר הניסוי).
 *
 * הציונים הם ציוני גלם כפי שהוזנו. המערכת אינה מחשבת ציונים, אינה מחילה
 * נורמות ואינה מניחה ציון מרבי. ערך שאינו זמין נשמר כ-`null` ולעולם לא כאפס.
 */
export interface Questionnaire {
  /** מזהה שאלון, למשל RL-Q-014. */
  id: string;
  /** המזהה הפנימי של הילד/ה שעליו/ה מולא השאלון. */
  childId: string;
  /** המפגש שבעקבותיו מולא השאלון. `null` – לא שויך למפגש. */
  sessionId: string | null;
  type: QuestionnaireType;
  /** גרסת השאלון. `null` – לא תועדה. */
  version: string | null;
  status: QuestionnaireStatus;
  completedOn: IsoDate | null;
  /** ציון גלם – אוצר מילים. */
  vocabularyScore: number | null;
  /** ציון גלם – מורכבות דקדוקית. */
  grammaticalComplexityScore: number | null;
  /** ציון גלם – שימוש בשפה. */
  languageUseScore: number | null;
}
