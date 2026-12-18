import { createContext } from 'react';
import type {
  DatasetChanges,
  RecordHistory,
  RecordVersions,
  SaveOutcome,
  StudyDataset,
  SyncStatus,
  WriteEntity,
  WriteFailureReason,
} from '../models';

export type StudyDataStatus = 'loading' | 'ready' | 'error';

export interface SyncState {
  status: SyncStatus;
  /** מועד הקריאה המוצלחת האחרונה מהמקור (ISO, כולל שעה). `null` – טרם נקרא. */
  lastSyncedAt: string | null;
}

export interface StudyDataContextValue {
  status: StudyDataStatus;
  /** `null` כאשר לא נטענו נתונים. */
  dataset: StudyDataset | null;
  /** גרסת כל רשומה בתמונת המצב המוצגת. טופס שומר את הגרסאות שעליהן התבסס. */
  versions: RecordVersions;
  /** קודי החוקרים במחקר; `null` – הרשימה אינה מוגבלת (נתונים מקומיים). */
  researcherCodes: readonly string[] | null;
  /** `local` – נתונים בזיכרון הדפדפן בלבד; `shared` – מסד הנתונים המשותף. */
  storage: 'local' | 'shared';
  /** מצב הסנכרון עם מסד הנתונים (רלוונטי לנתונים משותפים). */
  sync: SyncState;
  /** קורא מחדש את הנתונים מהמקור. הנתונים המוצגים נשארים אם הקריאה נכשלה. */
  refresh: () => Promise<void>;
  /** טעינה חוזרת של הנתונים לאחר תקלה בטעינה הראשונה. אינה מחליפה את מקור הנתונים. */
  retryLoad: () => void;
  /** פעולה (שמירה, טעינה או ניקוי) נמצאת בעיצומה. כפתורי שמירה מושבתים בזמן זה. */
  isBusy: boolean;
  /** הודעת שגיאה של פעולה מקומית (טעינת נתוני הדגמה, ניקוי, שחזור, ביטול). */
  actionError: string | null;
  /** סיבת הכישלון של השמירה האחרונה, או `null`. */
  lastSaveFailure: WriteFailureReason | null;
  /** נתונים מקומיים בלבד. */
  loadDemoData: () => Promise<void>;
  /** נתונים מקומיים בלבד. */
  clearData: () => Promise<void>;
  /**
   * שומר אצוות שינויים של פעולת משתמש אחת. ההצלחה מדווחת רק לאחר שמקור הנתונים
   * אישר את השמירה. שמירה נוספת בזמן שמירה נדחית (`busy`) ואינה נשלחת.
   */
  applyChanges: (changes: DatasetChanges, description: string) => Promise<SaveOutcome>;
  /**
   * שומר רשומות חדשות שנבנו בייבוא מקובץ. בנתונים מקומיים, כאשר לא נטענו נתונים,
   * השינויים מיושמים על מערך ריק שמקורו `imported`.
   */
  importChanges: (changes: DatasetChanges, description: string) => Promise<SaveOutcome>;
  /** נתונים מקומיים בלבד: מחליף את כלל הנתונים במערך ששוחזר מקובץ גיבוי. */
  restoreDataset: (dataset: StudyDataset, description: string) => Promise<boolean>;
  /** תיאור השינוי האחרון שניתן לבטל, או `null`. בנתונים משותפים אין ביטול. */
  lastChange: string | null;
  /** נתונים מקומיים בלבד: מבטל את השינוי האחרון. */
  undoLastChange: () => Promise<void>;
  /** מספר השינויים המקומיים שבוצעו מאז טעינת הנתונים. בנתונים משותפים – 0. */
  localChangeCount: number;
  /** יש בזיכרון שינויים מקומיים שאינם כלולים באף קובץ גיבוי שהורד. */
  hasUnexportedChanges: boolean;
  /** מסמן שהמצב הנוכחי נכלל בקובץ גיבוי מלא שהורד זה עתה. */
  markExported: () => void;
  /** טופס מדווח שיש בו שינויים שלא נשמרו, כדי שהדפדפן יזהיר לפני סגירת העמוד. */
  reportUnsavedForm: (formId: string, isDirty: boolean) => void;
  /** יש טופס עם שינויים שלא נשמרו, או ששמירה מתבצעת כעת. */
  hasUnsavedWork: boolean;
  /**
   * היסטוריית השינויים של רשומה. בנתונים מקומיים – השינויים מתחילת ההפעלה; במסד
   * הנתונים – יומן הביקורת, שרק מנהלי מחקר רשאים לקרוא (אחרת `restricted`).
   */
  getRecordHistory: (entity: WriteEntity, id: string) => Promise<RecordHistory>;
}

export const StudyDataContext = createContext<StudyDataContextValue | null>(null);
