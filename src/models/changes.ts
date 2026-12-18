import type { DataOrigin } from './common';
import type { ExperimentalCondition } from './condition';
import type { Participant } from './participant';
import type { Questionnaire } from './questionnaire';
import type { Recording } from './recording';
import type { Session } from './session';

/**
 * אצוות שינויים במערך הנתונים, המיושמת כפעולה אחת.
 * רשומה שהמזהה שלה קיים מוחלפת; רשומה חדשה נוספת בסוף הרשימה.
 */
export interface DatasetChanges {
  /** מקור הנתונים לאחר השינוי, כאשר הוא משתנה (למשל בעקבות ייבוא מקובץ). */
  origin?: DataOrigin;
  participants?: Participant[];
  sessions?: Session[];
  conditions?: ExperimentalCondition[];
  recordings?: Recording[];
  questionnaires?: Questionnaire[];
  /** הפניות להקלטה להסרה. זוהי הסרת רשומת ההפניה בלבד, לא מחיקת קובץ. */
  removedRecordingIds?: string[];
}
