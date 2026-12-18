import type {
  DatasetChanges,
  ExperimentalCondition,
  Participant,
  Questionnaire,
  Recording,
  ResearchTask,
  Session,
  Story,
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

  /** קטלוג ספרי הסיפור של המחקר. */
  listStories(): Promise<Story[]>;
  /** ילדים והורים מלווים. הילדים בלבד הם נבדקי המחקר. */
  listParticipants(): Promise<Participant[]>;
  listSessions(): Promise<Session[]>;
  /** תנאי הניסוי של כל המפגשים, כולל תנאים צפויים שלא הוצגו. */
  listConditions(): Promise<ExperimentalCondition[]>;
  listRecordings(): Promise<Recording[]>;
  listQuestionnaires(): Promise<Questionnaire[]>;
  listTasks(): Promise<ResearchTask[]>;

  /**
   * מחליף את כלל הנתונים בתמונת המצב שהתקבלה.
   * הנתונים נשמרים כפי שהתקבלו: בדיקות תקינות וחריגות פרוטוקול מדווחות
   * בשכבת השירותים ואינן גורמות לדחייה או לשינוי של רשומות.
   */
  replaceDataset(dataset: StudyDataset): Promise<void>;

  /**
   * מיישם אצוות שינויים (הוספה ועדכון של רשומות) כפעולה אחת.
   * נדחה כאשר לא נטענו נתונים.
   */
  applyChanges(changes: DatasetChanges): Promise<void>;

  /** מוחק את כלל הנתונים. */
  clear(): Promise<void>;

  /** רושם מאזין שיופעל לאחר כל שינוי בנתונים. מחזיר פונקציה לביטול הרישום. */
  subscribe(listener: () => void): Unsubscribe;
}

/**
 * מאגר שנוצר לפרק זמן מוגבל – התחברות של משתמש, או כניסה למצב הדגמה.
 * בסיום (יציאה, פקיעת ההתחברות או ביטול ההרשאה) נקרא `dispose`: המאגר משחרר את
 * הנתונים שהוא מחזיק ואת המאזינים, ואינו מוסר עוד נתונים. אין בכך מחיקה של רשומות במקור.
 */
export interface SessionScopedStudyRepository extends StudyRepository {
  dispose(): void;
}
