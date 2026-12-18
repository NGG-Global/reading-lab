import type {
  Participant,
  Questionnaire,
  Recording,
  ResearchTask,
  Session,
  StudyDataset,
} from '../models';

export type Unsubscribe = () => void;

/**
 * שכבת הגישה לנתוני המחקר.
 *
 * ממשק המשתמש תלוי בממשק זה בלבד ולא במימוש מסוים. בשלב הנוכחי המימוש
 * הוא בזיכרון (`InMemoryStudyRepository`); בהמשך יוחלף במימוש הפונה לשרת
 * מאובטח, ללא שינוי בקוד התצוגה.
 *
 * כל הפעולות אסינכרוניות כדי שהחלפת המימוש לא תחייב שינוי בחתימות.
 */
export interface StudyRepository {
  /** מחזיר תמונת מצב מלאה, או `null` כאשר אין נתונים. */
  getDataset(): Promise<StudyDataset | null>;

  listParticipants(): Promise<Participant[]>;
  listSessions(): Promise<Session[]>;
  listRecordings(): Promise<Recording[]>;
  listQuestionnaires(): Promise<Questionnaire[]>;
  listTasks(): Promise<ResearchTask[]>;

  /** מחליף את כלל הנתונים בתמונת המצב שהתקבלה. */
  replaceDataset(dataset: StudyDataset): Promise<void>;

  /** מוחק את כלל הנתונים. */
  clear(): Promise<void>;

  /** רושם מאזין שיופעל לאחר כל שינוי בנתונים. מחזיר פונקציה לביטול הרישום. */
  subscribe(listener: () => void): Unsubscribe;
}
