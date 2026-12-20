import { createContext } from 'react';
import type { GazeImportSettings, GazeSectionReview } from '../models';
import type { AddGazeFileOutcome, GazeSourceFile } from '../services/gazeImport';

/**
 * קובצי המבט שנבחרו במכשיר, המיפוי והסקירות – בזיכרון בלבד. דבר מכל אלה אינו נשמר
 * במחקר, בגיבוי או באחסון הדפדפן, והכול נמחק בטעינה מחדש, בהחלפת מחקר וביציאה.
 */
export interface GazeImportValue {
  files: readonly GazeSourceFile[];
  settings: GazeImportSettings;
  /** סקירת כל מקטע לפי מפתח המקטע (`sectionKeyOf`). */
  reviews: Readonly<Record<string, GazeSectionReview>>;
  /** מוסיף קובץ שנקרא. קובץ שתוכנו כבר נבחר אינו נוסף. */
  addFile: (file: GazeSourceFile) => AddGazeFileOutcome;
  /** מסיר קובץ לפי הגיבוב, עם הסקירות של המקטעים שלו. */
  removeFile: (sha256: string) => void;
  updateSettings: (update: (current: GazeImportSettings) => GazeImportSettings) => void;
  setReviews: (update: (current: Readonly<Record<string, GazeSectionReview>>) => Record<string, GazeSectionReview>) => void;
  /** מסיר את כל הקבצים, המיפוי והסקירות מהזיכרון. */
  clear: () => void;
}

export const GazeImportContext = createContext<GazeImportValue | null>(null);
