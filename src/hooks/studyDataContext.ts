import { createContext } from 'react';
import type { DatasetChanges, StudyDataset } from '../models';

export type StudyDataStatus = 'loading' | 'ready' | 'error';

export interface StudyDataContextValue {
  status: StudyDataStatus;
  /** `null` כאשר לא נטענו נתונים. */
  dataset: StudyDataset | null;
  /** טעינה חוזרת של הנתונים לאחר תקלה. אינה מחליפה את מקור הנתונים. */
  retryLoad: () => void;
  /** פעולת טעינה או ניקוי נמצאת בעיצומה. */
  isBusy: boolean;
  /** הודעת שגיאה להצגה למשתמש, אם הפעולה האחרונה נכשלה. */
  actionError: string | null;
  loadDemoData: () => Promise<void>;
  clearData: () => Promise<void>;
  /**
   * מיישם אצוות שינויים ושומר את המצב הקודם לצורך ביטול.
   * מחזיר `true` אם השינוי נשמר.
   */
  applyChanges: (changes: DatasetChanges, description: string) => Promise<boolean>;
  /**
   * מיישם שינויים שנבנו בייבוא מקובץ. כאשר לא נטענו נתונים, השינויים מיושמים על
   * מערך ריק שמקורו `imported`. מחזיר `true` אם הייבוא נשמר.
   */
  importChanges: (changes: DatasetChanges, description: string) => Promise<boolean>;
  /**
   * מחליף את כלל הנתונים במערך ששוחזר מקובץ גיבוי. המצב הקודם נשמר לצורך ביטול.
   * מחזיר `true` אם השחזור בוצע.
   */
  restoreDataset: (dataset: StudyDataset, description: string) => Promise<boolean>;
  /** תיאור השינוי האחרון שניתן לבטל, או `null`. */
  lastChange: string | null;
  /** מבטל את השינוי המקומי האחרון. */
  undoLastChange: () => Promise<void>;
  /** מספר השינויים המקומיים שבוצעו מאז טעינת הנתונים. השינויים נשמרים בזיכרון בלבד. */
  localChangeCount: number;
  /** יש בזיכרון שינויים שאינם כלולים באף קובץ גיבוי שהורד. */
  hasUnexportedChanges: boolean;
  /** מסמן שהמצב הנוכחי נכלל בקובץ גיבוי מלא שהורד זה עתה. */
  markExported: () => void;
}

export const StudyDataContext = createContext<StudyDataContextValue | null>(null);
