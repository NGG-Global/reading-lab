import { createContext } from 'react';
import type { GazeImportSettings, GazeSectionReview, PupilReferenceConfirmation } from '../models';
import type { AddGazeFileOutcome, GazeSourceFile } from '../services/gazeImport';
import type { AddPupilGroupOutcome, PupilExportGroup } from '../services/pupilExport';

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
  /** תיקיות ההעשרה של ייצוא Pupil Cloud מקורי שנקראו (שלב 13B). */
  pupilGroups: readonly PupilExportGroup[];
  /** מוסיף תיקיות שנקראו. תיקייה שקובץ הקיבועים שלה כבר נבחר אינה נוספת. */
  addPupilGroups: (candidates: readonly PupilExportGroup[]) => AddPupilGroupOutcome[];
  /** מסיר תיקייה, עם השיוך שלה לתמונת ייחוס והסקירות של המקטעים שלה. */
  removePupilGroup: (groupId: string) => void;
  /** השיוך המאושר של כל תיקייה לגרסת תמונת ייחוס, לפי מזהה התיקייה. */
  referenceConfirmations: Readonly<Record<string, PupilReferenceConfirmation>>;
  /** מאשר שיוך של תיקייה לתמונת ייחוס; `null` מבטל את האישור. */
  confirmReference: (groupId: string, confirmation: PupilReferenceConfirmation | null) => void;
  updateSettings: (update: (current: GazeImportSettings) => GazeImportSettings) => void;
  setReviews: (update: (current: Readonly<Record<string, GazeSectionReview>>) => Record<string, GazeSectionReview>) => void;
  /** המפגש שנבחר במפורש לחישוב ה-PA של כל ילד/ה (לפי מזהה הילד/ה). */
  sessionSelections: Readonly<Record<string, string>>;
  /** בוחר מפגש לילד/ה; `null` מבטל את הבחירה. */
  selectSession: (childId: string, sessionId: string | null) => void;
  /**
   * צוות המחקר אישר במפורש ש`vocabularyScore` הוא ציון אוצר המילים ההבעתי הגולמי של
   * CDI-III ואת פרוטוקול הניקוד. ברירת המחדל: לא אושר.
   */
  cdiScoringVerified: boolean;
  setCdiScoringVerified: (verified: boolean) => void;
  /** מסיר את כל הקבצים, המיפוי, הסקירות והבחירות מהזיכרון. */
  clear: () => void;
}

export const GazeImportContext = createContext<GazeImportValue | null>(null);
