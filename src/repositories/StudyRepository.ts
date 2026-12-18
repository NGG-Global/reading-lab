import type {
  DatasetChanges,
  ExperimentalCondition,
  Participant,
  Questionnaire,
  Recording,
  RecordHistory,
  ResearchTask,
  SaveReceipt,
  Session,
  Story,
  StudyDataset,
  StudySnapshot,
  WriteEntity,
  WriteOperation,
} from '../models';

export type Unsubscribe = () => void;

/**
 * שכבת הגישה לנתוני המחקר.
 *
 * ממשק המשתמש תלוי בממשק זה בלבד ולא במימוש מסוים. שני מימושים:
 * - `InMemoryStudyRepository` – נתוני הדגמה או קובץ מקומי, בזיכרון הדפדפן בלבד (`local`).
 * - `SupabaseStudyRepository` – נתוני המחקר המשותפים במסד הנתונים (`shared`).
 *
 * הכתיבה פרטנית: יצירה, עדכון של רשומה בגרסה ידועה, או העברה לארכיון. כל פעולת משתמש
 * נשמרת כיחידה אחת (הכול או כלום). החלפה או ניקוי של כלל הנתונים קיימים במאגר המקומי
 * בלבד (`LocalStudyRepository`).
 */
export interface StudyRepository {
  /** `local` – בזיכרון הדפדפן בלבד; `shared` – מסד הנתונים המשותף של המחקר. */
  readonly storage: 'local' | 'shared';

  /**
   * תמונת המצב העדכנית, כולל גרסת כל רשומה. בקריאה הראשונה הנתונים נטענים מהמקור.
   * `null` – אין נתונים (במאגר מקומי בלבד).
   */
  getSnapshot(): Promise<StudySnapshot | null>;
  /** הנתונים בלבד, ללא הגרסאות. */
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

  /** קורא מחדש את כלל הנתונים מהמקור ומודיע למאזינים. */
  refresh(): Promise<void>;

  /**
   * שומר את פעולות הכתיבה של פעולת משתמש אחת – כולן או אף אחת.
   * נדחה ב-`WriteError`: למשל `conflict` כאשר רשומה עודכנה בינתיים על ידי אחר.
   * לאחר שמירה מוצלחת הרשומות שהשתנו נקראות מחדש, והמאזינים מקבלים הודעה.
   */
  save(operations: readonly WriteOperation[]): Promise<SaveReceipt>;

  /**
   * היסטוריית השינויים של רשומה: מי שינה, מתי ואילו שדות – ללא ערכים.
   * במסד הנתונים יומן הביקורת זמין למנהלי מחקר בלבד (`restricted` לאחרים).
   */
  getRecordHistory(entity: WriteEntity, id: string): Promise<RecordHistory>;

  /** רושם מאזין שיופעל לאחר כל שינוי בנתונים. מחזיר פונקציה לביטול הרישום. */
  subscribe(listener: () => void): Unsubscribe;
}

/**
 * מאגר מקומי (בזיכרון הדפדפן בלבד): מאפשר בנוסף להחליף ולנקות את כלל הנתונים –
 * לטעינת נתוני הדגמה, לשחזור גיבוי ולביטול השינוי האחרון. פעולות אלה אינן קיימות
 * במאגר המשותף.
 */
export interface LocalStudyRepository extends StudyRepository {
  readonly storage: 'local';
  /**
   * מחליף את כלל הנתונים בתמונת המצב שהתקבלה.
   * הנתונים נשמרים כפי שהתקבלו: בדיקות תקינות וחריגות פרוטוקול מדווחות
   * בשכבת השירותים ואינן גורמות לדחייה או לשינוי של רשומות.
   */
  replaceDataset(dataset: StudyDataset): Promise<void>;
  /** מיישם אצוות שינויים כהחלפה לפי מזהה (ללא בדיקת גרסאות). נדחה כאשר לא נטענו נתונים. */
  applyChanges(changes: DatasetChanges): Promise<void>;
  /** מוחק את כלל הנתונים מהזיכרון. */
  clear(): Promise<void>;
}

export function isLocalRepository(repository: StudyRepository): repository is LocalStudyRepository {
  return repository.storage === 'local';
}

/**
 * מאגר שנוצר לפרק זמן מוגבל – התחברות של משתמש, או כניסה למצב הדגמה.
 * בסיום (יציאה, פקיעת ההתחברות, ביטול ההרשאה או החלפת מחקר) נקרא `dispose`: המאגר
 * משחרר את הנתונים שהוא מחזיק ואת המאזינים, ואינו מוסר עוד נתונים. אין בכך מחיקה
 * של רשומות במקור.
 */
export interface SessionScopedStudyRepository extends StudyRepository {
  dispose(): void;
}
