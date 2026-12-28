import type { LocalAoiBasis } from './aoi';
import type { IsoDate } from './common';
import type {
  AoiMetricsField,
  FixationField,
  FixationQuarantineReason,
  GazeCategory,
  GazeLabelAssignment,
  GazeSectionFlag,
  GazeTimeUnit,
  OnReferenceAssignment,
  PupilLabelAssignment,
} from './gaze';
import type { PrintedLanguage } from './protocol';

/**
 * סביבת ניתוח שמורה (שלב 14, מיגרציה 0012).
 *
 * ריצת ניתוח היא שכבת ההחלטות השמורה של הכנת הניתוח: הגדרות הייבוא, שיוך
 * תוויות, אישור תמונות ייחוס, החלטות על מקטעים ובחירת מפגשים. קובצי המבט עצמם
 * והסרטונים אינם נשמרים לעולם: נשמרים רק גיבובי SHA-256, ספירות, הסכומים
 * המאושרים של כל מקטע וטביעות האצבע של הפירוש שעליו אושרו. שם קובץ, נתיב,
 * כותרת עמודה ותווית AOI נשמרים כגיבוב בלבד.
 */

/** גרסת מפרט הניתוח שקובצי הייצוא נבנים לפיה (`ANALYSIS_SPEC_VERSION`). */
export type AnalysisSpecVersion = 'daniel-test-analysis-1';

/**
 * מקור המדידה של ריצת ניתוח (שלב 18B): מאין נקבעת הקטגוריה של כל קיבוע.
 * `pupil_aoi` – מהשיוך של ייצוא Pupil Cloud (או ממיפוי כללי); `local_aoi` – מגרסת ה-AOI
 * המאושרת של המחקר, על הקואורדינטות הממופות של הייצוא. נבחר ביצירת הריצה ואינו משתנה.
 */
export type AnalysisMeasurementSource = 'pupil_aoi' | 'local_aoi';

export interface AnalysisRun {
  id: string;
  /** קוד הריצה, למשל `PILOT-2026-12`. ייחודי במחקר (ללא תלות באותיות). */
  code: string;
  measurementSource: AnalysisMeasurementSource;
  durationUnit: GazeTimeUnit | null;
  startUnit: GazeTimeUnit | null;
  metricsUnit: GazeTimeUnit | null;
  /** שדה האפליקציה → SHA-256 של כותרת העמודה בקובץ הקיבועים הכללי. */
  fixationColumns: Partial<Record<FixationField, string>>;
  /** שדה האפליקציה → SHA-256 של כותרת העמודה בקובץ מדדי ה-AOI הכללי. */
  metricsColumns: Partial<Record<AoiMetricsField, string>>;
  /** אישור מפורש שהשדה `vocabularyScore` הוא הציון הגולמי של אוצר המילים ההבעתי. */
  cdiScoringVerified: boolean;
  /** קוד החוקר/ת שקבע/ה את ההגדרות האחרונות. */
  decidedBy: string;
  /** מועד ההחלטה האחרונה (RFC 3339). במסד הנתונים נקבע בשרת. */
  decidedAt: string;
  archivedOn: IsoDate | null;
}

export type AnalysisSourceFileKind =
  | 'generic_fixations'
  | 'generic_aoi_metrics'
  | 'pupil_fixations'
  | 'pupil_aoi_fixations'
  | 'pupil_aoi_metrics'
  | 'pupil_sections'
  | 'pupil_reference_image';

/** קובץ מקור שנרשם בריצה: גיבוב, סוג, גודל ומספר שורות בלבד. אינו משתנה לעולם. */
export interface AnalysisSourceFile {
  id: string;
  runId: string;
  sha256: string;
  kind: AnalysisSourceFileKind;
  byteSize: number;
  rowCount: number | null;
  /** גיבוב תיקיית ההעשרה של ייצוא Pupil Cloud מקורי. `null` בקובץ כללי. */
  groupSha256: string | null;
  decidedBy: string;
  decidedAt: string;
}

export type AnalysisLabelKind = 'generic_aoi_label' | 'generic_on_reference' | 'pupil_aoi_label';

export type AnalysisLabelValue = GazeLabelAssignment | OnReferenceAssignment | PupilLabelAssignment;

/** שיוך של ערך תווית (לפי הגיבוב שלו) לקטגוריה. `null` – השיוך בוטל. */
export interface AnalysisLabelAssignment {
  id: string;
  runId: string;
  kind: AnalysisLabelKind;
  /** SHA-256 של ערך התווית כפי שהופיע בקובץ. */
  labelSha256: string;
  assignment: AnalysisLabelValue | null;
  decidedBy: string;
  decidedAt: string;
}

/** אישור תמונת הייחוס של תיקיית העשרה. `null` – האישור בוטל. */
export interface AnalysisReferenceConfirmation {
  id: string;
  runId: string;
  groupSha256: string;
  referenceImageId: string | null;
  basis: 'hash_match' | 'manual' | null;
  /** גיבוב תמונת הייחוס שבייצוא, כאשר הייתה. */
  exportImageSha256: string | null;
  decidedBy: string;
  decidedAt: string;
}

/** מבנה קובץ הקיבועים שהקואורדינטות שלו אומתו: פיקסלים של תמונת הייחוס, לעולם לא מצלמת הסצנה. */
export type CoordinateSourceFormat = 'pupil_reference_image_fixations';

/** כיווני הצירים שאומתו: ראשית בפינה השמאלית העליונה, y כלפי מטה, ביחידות פיקסל. */
export type CoordinateConvention = 'top_left_y_down_px';

/** הבדיקות שהמאמת/ת מאשר/ת. כולן נדרשות. */
export type CoordinateCheck =
  | 'source_format'
  | 'image_identity'
  | 'horizontal_orientation'
  | 'vertical_orientation'
  | 'scale';

export type ImageQuadrant = 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';

/** תוצאת הבדיקה של נקודות מוכרות ברבע של התמונה. אי-התאמה אינה נשמרת: אין אימות. */
export type KnownPointResult = 'match' | 'no_points';

/**
 * אימות מפורש שהקואורדינטות של תיקיית העשרה נמצאות על תמונת הייחוס כפי שהמערכת מניחה.
 * אינו משתנה: הוא מבוטל, ואימות חדש נרשם במקומו. אין בו קואורדינטה או תמונה.
 */
export interface AnalysisCoordinateVerification {
  id: string;
  runId: string;
  groupSha256: string;
  referenceImageId: string;
  /** גיבוב התמונה בספריית הגירויים וגיבוב התמונה שבייצוא. */
  libraryImageSha256: string;
  exportImageSha256: string;
  imageWidthPx: number;
  imageHeightPx: number;
  dimensionBasis: LocalAoiBasis;
  sourceFormat: CoordinateSourceFormat;
  convention: CoordinateConvention;
  checks: CoordinateCheck[];
  knownPoints: Record<ImageQuadrant, KnownPointResult>;
  /** המאמת/ת ומועד האימות. */
  decidedBy: string;
  decidedAt: string;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
}

/** גרסת הגדרת AOI של גרסת תמונת ייחוס. אינה משתנה; הגדרה שהשתנתה היא גרסה חדשה. */
export interface AnalysisAoiVersion {
  id: string;
  referenceImageId: string;
  code: string;
  decidedBy: string;
  decidedAt: string;
}

export type AnalysisSectionOrigin = 'generic' | 'pupil_native';

export type AnalysisSectionDecision = 'approved' | 'rejected' | 'withdrawn';

/** קוד נימוק לדחיית מקטע. אין טקסט חופשי. */
export type AnalysisRejectionReason =
  | 'repeated_run'
  | 'overlapping_sections'
  | 'mapping_quality'
  | 'wrong_recording'
  | 'wrong_reference'
  | 'protocol_deviation'
  | 'not_in_analysis'
  | 'other';

export interface AnalysisCategoryTotal {
  /** מילישניות, מעוגל ל-0.001. */
  ms: number;
  count: number;
}

/** גרסת ה-AOI המאושרת שעליה התבסס סיווג מקומי. */
export interface LocalAoiReference {
  setId: string;
  versionNumber: number;
  geometrySha256: string;
  imageSha256: string;
}

/** המקור והסכומים הנוספים של החלטה בריצת `local_aoi`. */
export interface AnalysisLocalProvenance {
  /** `null` – רק בדחייה או בביטול של מקטע שאין לו גרסה מאושרת. */
  aoi: LocalAoiReference | null;
  verificationId: string | null;
  /** גרסת אלגוריתם הסיווג (`LOCAL_CLASSIFICATION_ALGORITHM`). */
  algorithm: string;
  ignore: AnalysisCategoryTotal;
  outsideAllAois: AnalysisCategoryTotal;
}

/**
 * החלטה שמורה על מקטע מבט אחד של ריצה. נשמרים ההקשר שעליו ניתנה, הסכומים
 * לכל קטגוריית מבט מחוץ להסגר, הממצאים וטביעות האצבע – לא שורות קיבוע, זמנים,
 * שמות קבצים או טקסט חופשי.
 */
export interface AnalysisSectionReview {
  id: string;
  runId: string;
  /** SHA-256 של מפתח המקטע (קובץ, הקלטה, העשרה, מקטע). */
  sectionSha256: string;
  /** SHA-256 של המפתח הלוגי (אותו מקטע בכל קובץ). מאושר פעם אחת לכל היותר בריצה. */
  logicalSha256: string;
  origin: AnalysisSectionOrigin;
  groupSha256: string | null;
  recordingId: string;
  sessionId: string;
  conditionId: string | null;
  printedLanguage: PrintedLanguage | null;
  decision: AnalysisSectionDecision;
  reason: AnalysisRejectionReason | null;
  referenceImageId: string | null;
  aoiVersionId: string | null;
  sourceFileSha256s: string[];
  labelSha256s: string[];
  /** טביעות אצבע (SHA-256) של ההקשר, ההגדרות והנתונים שעליהם ניתנה ההחלטה. */
  contextSha256: string;
  configurationSha256: string;
  dataSha256: string;
  rowCount: number;
  quarantinedRowCount: number;
  totals: Record<GazeCategory, AnalysisCategoryTotal>;
  /** קיים רק בריצת `local_aoi`; `null` – ההחלטה התבססה על השיוך של Pupil Cloud. */
  local: AnalysisLocalProvenance | null;
  flags: GazeSectionFlag[];
  quarantineReasons: FixationQuarantineReason[];
  decidedBy: string;
  decidedAt: string;
}

/**
 * מצב קודם של החלטה על מקטע, שהוחלף או בוטל. נכתב על ידי מסד הנתונים בכל שינוי של
 * החלטה, ואינו משתנה לעולם: אישור קודם נשאר עם הסכומים והמקור שלו.
 */
export interface AnalysisReviewHistoryEntry {
  id: string;
  runId: string;
  reviewId: string;
  /** גרסת הרשומה שהוחלפה. */
  reviewVersion: number;
  review: AnalysisSectionReview;
  replacedBy: string;
  replacedAt: string;
}

/** בחירת המפגש של ילד/ה לחישוב יחסי הקשב להדפסה. `null` – הבחירה בוטלה. */
export interface AnalysisSessionChoice {
  id: string;
  runId: string;
  childId: string;
  sessionId: string | null;
  decidedBy: string;
  decidedAt: string;
}

export type AnalysisExportFileName =
  | 'H1_Paired_T_Test.csv'
  | 'H2_Multiple_Regression.csv'
  | 'H3_Binomial_Test.csv'
  | 'Daniel_Test_Master.csv'
  | 'Exclusions.csv'
  | 'Data_Dictionary.csv'
  | 'Recording_Metrics.csv'
  | 'Spread_Metrics.csv'
  | 'Fixations.csv'
  | 'AOI_Metrics.csv'
  | 'Recording_Quality.csv'
  | 'Measurement_Provenance.csv'
  | 'Fixation_Data_Dictionary.csv'
  | 'Exploratory_Fixations.csv'
  | 'Exploratory_AOI_Metrics.csv'
  | 'Exploratory_Raw_Fixations.csv'
  | 'Quality_Control_Fixations.csv'
  | 'Research_Coverage.csv'
  | 'Participant_Readiness.csv'
  | 'Enrichment_Inventory.csv'
  | 'Outstanding_Findings.csv'
  | 'Analysis_Manifest.json';

export interface AnalysisExportFile {
  name: AnalysisExportFileName;
  sha256: string;
  rowCount: number;
}

export interface AnalysisExportWarning {
  code: string;
  count: number;
}

/**
 * רישום של ייצוא ניתוח רשמי: הריצה, מצב הניתוח, הקבצים עם גיבוב ומספר שורות,
 * אזהרות נתונים חסרים, המייצא/ת והמועד. אין בו ערך מחקרי או תוכן קובץ. אינו משתנה.
 */
export interface AnalysisExportRecord {
  id: string;
  runId: string;
  analysisStateSha256: string;
  specVersion: AnalysisSpecVersion;
  files: AnalysisExportFile[];
  warnings: AnalysisExportWarning[];
  childCount: number;
  h1Count: number;
  h2Count: number;
  h3Count: number;
  exportedBy: string;
  exportedAt: string;
}

/** בעיה בקוד ריצה חדשה. */
export type RunCodeIssue = 'run_code_invalid' | 'run_code_duplicate';

/**
 * מצב החלטה שמורה על מקטע, כפי שנבדקה בביקור הנוכחי: `verified` – הקבצים נבחרו והכול
 * זהה; `stored` – הקבצים לא נבחרו, ההקשר וההגדרות זהים, והסכומים השמורים נספרים;
 * `outdated` – משהו השתנה מאז האישור; `blocked` – הקבצים נבחרו ויש כעת התנגשות או חסם.
 */
export type SavedSectionStatus = 'verified' | 'stored' | 'outdated' | 'blocked' | 'rejected' | 'withdrawn';

/** סיבה שבגללה החלטה מקומית על מקטע אינה נכללת בשמירה. */
export type SectionSaveBlocker =
  /** המקטע אינו נספר בחישוב המקומי (התנגשות, חסם או אישור שאינו תקף). */
  | 'not_countable'
  /** יש בריצה אישור שמור אחר של אותה הקלטה, שהקבצים שלו לא נבחרו: אי אפשר לבדוק חפיפה. */
  | 'other_approvals_not_loaded'
  /** אותו מקטע לוגי כבר אושר בריצה מקובץ אחר שלא נבחר. יש לבטל את האישור הקודם תחילה. */
  | 'logical_approved_elsewhere'
  | 'rejection_reason_missing'
  /** ההקלטה אינה מזוהה במחקר: אי אפשר לשמור החלטה עליה. */
  | 'recording_unresolved';
