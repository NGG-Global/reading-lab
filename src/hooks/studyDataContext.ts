import { createContext } from 'react';
import type { DatasetChanges, StudyDataset } from '../models';

export type StudyDataStatus = 'loading' | 'ready' | 'error';

export interface StudyDataContextValue {
  status: StudyDataStatus;
  /** `null` כאשר לא נטענו נתונים. */
  dataset: StudyDataset | null;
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
  /** תיאור השינוי האחרון שניתן לבטל, או `null`. */
  lastChange: string | null;
  /** מבטל את השינוי המקומי האחרון. */
  undoLastChange: () => Promise<void>;
  /** מספר השינויים המקומיים שבוצעו מאז טעינת הנתונים. השינויים נשמרים בזיכרון בלבד. */
  localChangeCount: number;
}

export const StudyDataContext = createContext<StudyDataContextValue | null>(null);
