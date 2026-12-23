/*
 * ייבוא נתוני מבט מקבצים מקומיים (שלבים 13 ו-13B). כל הטיפוסים כאן מתארים מצב בזיכרון
 * הדפדפן בלבד: הקבצים, המיפוי והאישורים אינם נשמרים במחקר, בגיבוי או באחסון הדפדפן,
 * ונמחקים בטעינה מחדש ובהתנתקות.
 *
 * שתי דרכי ייבוא:
 * - מיפוי כללי (שלב 13): כל שדה ממופה במפורש לעמודה בקובץ, וכל ערך של תווית AOI משויך
 *   במפורש לקטגוריה. שמות השדות כאן הם שמות היישום.
 * - ייצוא Pupil Cloud מקורי (שלב 13B): קבצים שזוהו לפי הכותרות המתועדות
 *   (`docs/pupil-cloud-export-formats.md`). התאמה לייצוא הפיילוט טרם נבדקה.
 */

import type { AnalysisCoordinateVerification, AnalysisLocalProvenance, AnalysisRejectionReason } from './analysisRun';
import type { LocalAoiSectionBlocker } from './aoi';

/** סוג קובץ: קובץ המבטים (מקור הזמנים היחיד) או קובץ סיכומי AOI (להשוואה בלבד). */
export type GazeFileKind = 'fixations' | 'aoi_metrics';

/** יחידת הזמן של עמודה, כפי שנבחרה במפורש במיפוי. */
export type GazeTimeUnit = 'ms' | 'us' | 'ns' | 's';

/** שדה של קובץ המבטים. */
export type FixationField =
  | 'recording_id'
  | 'enrichment_id'
  | 'section_id'
  | 'fixation_id'
  | 'start_time'
  | 'duration'
  | 'aoi_label'
  | 'on_reference';

/** שדה של קובץ סיכומי ה-AOI. */
export type AoiMetricsField =
  | 'recording_id'
  | 'enrichment_id'
  | 'section_id'
  | 'aoi_label'
  | 'total_duration';

/**
 * קטגוריית המבט של קיבוע. רק `print` ו-`illustration` נכנסים ליחס הקשב לטקסט.
 * `print` / `illustration` – על הספר, בתוך AOI של הטקסט / האיור;
 * `other_print` – על הספר, בתוך AOI של טקסט מודפס אחר (למשל מספר עמוד);
 * `other_page` – על הספר (בתמונת הייחוס), מחוץ לכל AOI מסווג;
 * `off_book` – המיפוי בוצע והקיבוע מחוץ לתמונת הייחוס;
 * `mapping_missing` – אין תוצאת מיפוי לקיבוע;
 * `unknown` – לא ניתן לקבוע (למשל אין קובץ AOI, או תווית ששויכה ל"לא ידוע").
 * קיבוע ללא תווית אינו איור, וקיבוע שאינו בייצוא אינו "מחוץ לספר".
 */
export type GazeCategory =
  | 'print'
  | 'illustration'
  | 'other_print'
  | 'other_page'
  | 'off_book'
  | 'mapping_missing'
  | 'unknown';

/** קטגוריות המבט של מדידה מקומית (שלב 18B): שבע הקטגוריות, ושתיים שקיימות רק בה. */
export type LocalGazeCategory = GazeCategory | 'ignore' | 'outside_all_aois';

/** שיוך ערך של תווית AOI: קטגוריה, או "כמה תוויות" (הקיבוע מוסגר). */
export type GazeLabelAssignment = GazeCategory | 'multiple';

/** שיוך ערך של עמודת "על תמונת הייחוס": כן, לא, או אין תוצאת מיפוי. */
export type OnReferenceAssignment = 'yes' | 'no' | 'missing';

/** מצב הסקירה של מקטע מיפוי, כפי שנקבע במפורש במסך (בזיכרון בלבד). */
export type GazeSectionReviewStatus = 'pending' | 'approved' | 'rejected';

/** בחירות המיפוי של הייבוא. ערך חסר – טרם נבחר. */
export interface GazeImportSettings {
  /** שם העמודה בקובץ לכל שדה של קובץ המבטים. */
  fixationColumns: Partial<Record<FixationField, string>>;
  /** יחידת עמודת המשך. חובה. */
  durationUnit: GazeTimeUnit | null;
  /** יחידת עמודת ההתחלה. חובה כשעמודת ההתחלה ממופה. */
  startUnit: GazeTimeUnit | null;
  metricsColumns: Partial<Record<AoiMetricsField, string>>;
  /** יחידת עמודת הסכום בקובץ סיכומי ה-AOI. */
  metricsUnit: GazeTimeUnit | null;
  /** שיוך כל ערך של תווית AOI (הערך המדויק, כולל ריק) לקטגוריה. */
  labelAssignments: Readonly<Record<string, GazeLabelAssignment>>;
  /** שיוך כל ערך של עמודת "על תמונת הייחוס". */
  onReferenceAssignments: Readonly<Record<string, OnReferenceAssignment>>;
  /** שיוך כל תווית AOI של ייצוא Pupil Cloud, לפי `label id`, לקטגוריה (שלב 13B). */
  pupilLabelAssignments: Readonly<Record<string, PupilLabelAssignment>>;
}

/** סקירה של מקטע מיפוי אחד (בזיכרון בלבד). */
export interface GazeSectionReview {
  status: GazeSectionReviewStatus;
  /** גרסת תמונת הייחוס (`ReferenceImage.id`) שהמקטע מופה אליה. */
  referenceImageId: string | null;
  /** גרסת הגדרת ה-AOI, כקוד מזהה. */
  aoiVersion: string;
  /** קוד החוקר/ת שקבע/ה את מצב הסקירה. */
  reviewerCode: string | null;
  /**
   * טביעת הפרשנות של המקטע ברגע האישור (`GazeSectionSummary.fingerprint`). כשהפרשנות
   * משתנה – מיפוי עמודות, יחידות, שיוך תוויות, קבצים, תמונת ייחוס, גרסת AOI או שיוך
   * ההקלטה – האישור אינו תקף עוד, והמקטע אינו נספר עד לאישור מחדש.
   */
  approvedFingerprint: string | null;
  /** קוד הנימוק לדחייה (שלב 14). נדרש לשמירת דחייה בריצת ניתוח. */
  rejectionReason: AnalysisRejectionReason | null;
  /**
   * ההחלטה השמורה בריצת הניתוח שהסקירה נגזרת ממנה, כפי שנקראה מהמחקר (שלב 14). `null` –
   * סקירה מקומית, או שהסוקר/ת שינה/תה אותה ועדיין לא נשמרה. אישור שמור נבדק מול טביעות
   * ה-SHA-256 שלו ולא מול `approvedFingerprint`.
   */
  persisted: PersistedSectionRef | null;
}

/**
 * אימות הקואורדינטות של תיקיית העשרה כפי שהוא משמש בחישוב (שלב 18B): מקומי, או הרשומה
 * הפעילה של הריצה. אימות שבוטל אינו מגיע לכאן.
 */
export interface GazeCoordinateVerification
  extends Omit<
    AnalysisCoordinateVerification,
    'id' | 'runId' | 'decidedBy' | 'decidedAt' | 'withdrawnBy' | 'withdrawnAt'
  > {
  verifiedBy: string | null;
  /** `null` – טרם נשמר בריצה; המועד נקבע במסד הנתונים. */
  verifiedAt: string | null;
  /** הרשומה השמורה בריצה. `null` – אימות מקומי שטרם נשמר. */
  recordId: string | null;
}

/** מה מונע אימות של קואורדינטות (שלב 18B). */
export type VerificationProblem = 'mismatch' | 'unanswered_points' | 'opposite_points_missing' | 'checks_missing';

/** ההחלטה השמורה על מקטע, כפי שנדרש לבדיקה שהאישור עדיין תקף. */
export interface PersistedSectionRef {
  id: string;
  contextSha256: string;
  configurationSha256: string;
  dataSha256: string;
  totals: Readonly<Record<GazeCategory, { ms: number; count: number }>>;
  /** המקור והסכומים הנוספים של החלטה בריצת `local_aoi`. */
  local: AnalysisLocalProvenance | null;
}

/** החלק של פרשנות המקטע שהשתנה מאז האישור השמור. */
export type ApprovalPart = 'context' | 'configuration' | 'data' | 'totals' | 'source';

/** סיבה להסגר של שורת קיבוע. השורה המקורית נשמרת כפי שהיא. */
export type FixationQuarantineReason =
  | 'malformed_row'
  | 'missing_key'
  | 'invalid_duration'
  | 'invalid_start'
  | 'label_not_assigned'
  | 'on_reference_not_assigned'
  | 'label_conflicts_with_mapping'
  | 'multiple_labels'
  | 'duplicate_fixation_row'
  // ייצוא Pupil Cloud מקורי (שלב 13B):
  | 'invalid_timestamps'
  | 'duration_inconsistent_with_timestamps'
  | 'unrecognized_mapping_value'
  | 'inconsistent_mapping'
  | 'aoi_conflicts_with_mapping'
  | 'ambiguous_assignment'
  | 'inconsistent_duration';

/** התנגשות שמכניסה מקטע שלם להסגר. נפתרת רק בדחיית אחד המקטעים או בהסרת קובץ. */
export type GazeSectionConflict =
  | 'repeated_run'
  | 'overlapping_sections'
  /** שורת AOI שאין לה קיבוע תואם באותו היקף (העשרה, הקלטה, מקטע). */
  | 'unverified_join'
  /** מזהי מקטע והקלטה שאינם עקביים בין קובצי ההעשרה. */
  | 'inconsistent_identifiers';

/** סיבה שבגללה מקטע אינו יכול להיספר גם אם אושר. */
export type GazeSectionBlocker =
  | 'recording_not_found'
  | 'recording_ambiguous'
  | 'recording_not_classified'
  | 'printed_language_unknown'
  | 'printed_language_deviation'
  | 'reference_image_missing'
  | 'reference_image_not_matching'
  | 'aoi_version_missing'
  /** ייצוא מקורי: השיוך של ההעשרה לתמונת ייחוס טרם אושר במפורש. */
  | 'reference_association_missing'
  /** ריצת `local_aoi`: התנאים לסיווג מקומי אינם מתקיימים. */
  | Exclude<LocalAoiSectionBlocker, 'reference_not_confirmed'>
  /** ריצת `local_aoi`: מערכת הצירים של התיקייה טרם אומתה מול תמונת הייחוס. */
  | 'coordinates_not_verified';

/** ממצא שמוצג לסוקר/ת ואינו מונע ספירה. */
export type GazeSectionFlag =
  | 'classification_not_verified'
  | 'quality_review_not_approved'
  | 'condition_type_differs'
  | 'superseded_reference'
  | 'rows_quarantined'
  | 'reconciliation_mismatch'
  | 'reconciliation_incomplete'
  /** יש במקטע קיבועים שקטגוריית המבט שלהם אינה ידועה. */
  | 'unknown_gaze'
  /** תמונת הייחוס שאושרה אינה זהה בתוכנה לתמונה שבייצוא. */
  | 'reference_hash_differs';

/** תוצאת ההשוואה לקובץ סיכומי ה-AOI, לכל קטגוריה של טקסט ואיור. */
export type GazeReconciliationStatus =
  | 'not_provided'
  | 'match'
  | 'mismatch'
  | 'missing_in_metrics'
  | 'ambiguous'
  | 'label_not_assigned';

/** בעיה בקובץ שלם. קובץ עם בעיה כזו אינו נקרא. */
export type GazeFileIssue =
  | 'missing_column'
  | 'duplicate_column'
  | 'empty'
  | 'no_data_rows'
  | 'too_many_rows';

/* ---------- ייצוא Pupil Cloud מקורי (שלב 13B) ---------- */

/** שיוך תווית AOI (לפי `label id`) לקטגוריה. `not_used` – התווית אינה קובעת קטגוריה. */
export type PupilLabelAssignment = 'print' | 'illustration' | 'other_print' | 'other_page' | 'unknown' | 'not_used';

/**
 * סוג קובץ בייצוא. `fixations` – קיבועים שמופו להעשרה; `raw_fixations` – קיבועים גולמיים
 * של ההקלטה (לא ממופים, אינם בשימוש); `gaze` ו-`not_used` – קבצים מוכרים שאינם נקראים.
 */
export type PupilFileKind =
  | 'fixations'
  | 'aoi_fixations'
  | 'aoi_metrics'
  | 'sections'
  | 'reference_image'
  | 'raw_fixations'
  | 'gaze'
  | 'not_used'
  | 'unrecognized';

/** העמודה שקובעת אם הקיבוע מופה: Reference/Auto Image Mapper, Marker Mapper או Manual Mapper. */
export type PupilMapperVariant = 'reference_image' | 'surface' | 'manual';

/** בעיה בקובץ של הייצוא. קובץ עם בעיה אינו נקרא לחישוב. */
export type PupilFileIssue =
  | 'empty'
  | 'too_large'
  | 'not_utf8'
  | 'read_failed'
  | 'too_many_rows'
  | 'missing_columns'
  | 'duplicate_columns'
  | 'ambiguous_headers'
  | 'duplicate_file';

/** ממצא ברמת תיקיית ההעשרה. */
export type PupilGroupIssue =
  | 'no_fixations_file'
  | 'several_files_of_one_kind'
  | 'aoi_fixations_missing'
  | 'aoi_fixations_empty'
  | 'aoi_metrics_missing'
  | 'sections_missing'
  | 'sections_unverified'
  | 'reference_image_missing';

/** שיוך מאושר של תיקיית העשרה לגרסת תמונת ייחוס (בזיכרון בלבד). */
export interface PupilReferenceConfirmation {
  /** `ReferenceImage.id` של הגרסה. */
  imageId: string;
  /** לפי התאמת גיבוב התוכן, או בחירה ידנית. בשני המקרים – באישור מפורש. */
  basis: 'hash_match' | 'manual';
  confirmedBy: string | null;
}
