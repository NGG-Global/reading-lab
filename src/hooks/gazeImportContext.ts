import { createContext } from 'react';
import type {
  AnalysisMeasurementSource,
  AnalysisRun,
  GazeCoordinateVerification,
  GazeImportSettings,
  GazeSectionReview,
  PupilReferenceConfirmation,
} from '../models';
import type { EffectiveRunState, RunOverrides, RunRecords } from '../services/analysisRuns';
import type { AddGazeFileOutcome, GazeSourceFile } from '../services/gazeImport';
import type { AddPupilGroupOutcome, PupilExportGroup } from '../services/pupilExport';

export interface InspectionRequest {
  groupId: string;
  /** `null` – המקטע הראשון של הייצוא. */
  recordingId: string | null;
}

/**
 * קובצי המבט שנבחרו במכשיר, המיפוי והסקירות – בזיכרון בלבד. הקבצים עצמם אינם נשמרים
 * לעולם, בשום מקום. ההחלטות (הגדרות, שיוך תוויות, אישורים, סקירות ובחירות) נשמרות
 * במחקר רק כשנפתחה ריצת ניתוח (שלב 14) ורק בלחיצה מפורשת על שמירה; אחרת הכול נמחק
 * בטעינה מחדש, בהחלפת מחקר וביציאה. דבר אינו נכתב לאחסון הדפדפן.
 *
 * כשריצה פתוחה, `settings`, `referenceConfirmations`, `sessionSelections` ו-
 * `cdiScoringVerified` הם הערכים בפועל: המצב השמור, ועליו השינויים שעדיין לא נשמרו.
 * `reviews` הן הסקירות המקומיות בלבד (שינויים שלא נשמרו); ההחלטות השמורות מגיעות
 * לחישוב דרך `persistedReviews`.
 */
export interface GazeImportValue {
  files: readonly GazeSourceFile[];
  settings: GazeImportSettings;
  /** סקירת כל מקטע לפי מפתח המקטע (`sectionKeyOf`). בריצה פתוחה – שינויים שלא נשמרו. */
  reviews: Readonly<Record<string, GazeSectionReview>>;
  /** מוסיף קובץ שנקרא. קובץ שתוכנו כבר נבחר אינו נוסף. */
  addFile: (file: GazeSourceFile) => AddGazeFileOutcome;
  /** מסיר קובץ לפי הגיבוב, עם הסקירות המקומיות של המקטעים שלו. */
  removeFile: (sha256: string) => void;
  /** תיקיות ההעשרה של ייצוא Pupil Cloud מקורי שנקראו (שלב 13B). */
  pupilGroups: readonly PupilExportGroup[];
  /** מוסיף תיקיות שנקראו. תיקייה שקובץ הקיבועים שלה כבר נבחר אינה נוספת. */
  addPupilGroups: (candidates: readonly PupilExportGroup[]) => AddPupilGroupOutcome[];
  /** מסיר תיקייה, עם השיוך המקומי שלה לתמונת ייחוס והסקירות המקומיות של המקטעים שלה. */
  removePupilGroup: (groupId: string) => void;
  /** השיוך המאושר של כל תיקייה לגרסת תמונת ייחוס, לפי מזהה התיקייה. */
  referenceConfirmations: Readonly<Record<string, PupilReferenceConfirmation>>;
  /** מאשר שיוך של תיקייה לתמונת ייחוס; `null` מבטל את האישור. */
  confirmReference: (groupId: string, confirmation: PupilReferenceConfirmation | null) => void;
  /** מקור המדידה: של הריצה הפתוחה (קבוע), או של העבודה המקומית (שלב 18B). */
  measurementSource: AnalysisMeasurementSource;
  /** משנה את מקור המדידה של העבודה המקומית. אין לו השפעה כשריצה פתוחה. */
  setMeasurementSource: (source: AnalysisMeasurementSource) => void;
  /** אימותי הקואורדינטות לפי מזהה התיקייה. */
  coordinateVerifications: Readonly<Record<string, GazeCoordinateVerification>>;
  /** רושם אימות מפורש של תיקייה; `null` מבטל את האימות. */
  verifyCoordinates: (groupId: string, verification: GazeCoordinateVerification | null) => void;
  /**
   * בקשה לפתוח את תצוגת הקיבועים של ייצוא שנפתח מהמאגר (שלב 18D). נענית בעמוד הניתוח
   * ואינה משנה שיוך, אימות או סקירה.
   */
  inspectionRequest: InspectionRequest | null;
  requestInspection: (request: InspectionRequest | null) => void;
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
  /** מסיר את כל הקבצים, המיפוי, הסקירות והבחירות מהזיכרון, וסוגר את הריצה. */
  clear: () => void;

  /* ---------- ריצת ניתוח שמורה (שלב 14) ---------- */

  /** הריצה הפתוחה. `null` – עבודה מקומית בלבד, ללא שמירה. */
  activeRun: AnalysisRun | null;
  runRecords: RunRecords | null;
  runOverrides: RunOverrides;
  effectiveRun: EffectiveRunState | null;
  /** ההחלטות השמורות של הריצה, לפי מפתח המקטע (לחישוב). */
  persistedReviews: ((key: string) => GazeSectionReview | undefined) | undefined;
  /** יש שינויים שעדיין לא נשמרו בריצה הפתוחה. */
  hasRunChanges: boolean;
  /** פותח ריצה שמורה. ההחלטות המקומיות שטרם נשמרו נמחקות. */
  openRun: (runId: string) => void;
  /** פותח ריצה שנוצרה זה עתה; ההחלטות המקומיות על מקטעים נשארות כשינויים שטרם נשמרו. */
  enterCreatedRun: (runId: string) => void;
  /** סוגר את הריצה וממשיך מקומית עם ההגדרות הנוכחיות. השמור נשאר בריצה. */
  closeRun: () => void;
  /** מבטל את השינויים שעדיין לא נשמרו בריצה. */
  discardRunChanges: () => void;
  /** לאחר שמירה מאושרת: מסיר את השינויים שנשמרו; סקירות שלא נשמרו נשארות. */
  markRunSaved: (keptReviewKeys: readonly string[]) => void;
}

export const GazeImportContext = createContext<GazeImportValue | null>(null);
