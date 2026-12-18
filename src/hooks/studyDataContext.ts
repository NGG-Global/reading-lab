import { createContext } from 'react';
import type { StudyDataset } from '../models';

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
}

export const StudyDataContext = createContext<StudyDataContextValue | null>(null);
