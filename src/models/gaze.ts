/*
 * ייבוא נתוני מבט מקבצים מקומיים (שלב 13). כל הטיפוסים כאן מתארים מצב בזיכרון הדפדפן
 * בלבד: הקבצים, המיפוי והאישורים אינם נשמרים במחקר, בגיבוי או באחסון הדפדפן, ונמחקים
 * בטעינה מחדש ובהתנתקות.
 *
 * מבנה הקבצים של ייצוא Pupil Cloud לא אומת מול קבצי הפיילוט. לכן שמות העמודות אינם
 * מונחים: כל שדה ממופה במפורש לעמודה בקובץ, וכל ערך של תווית AOI משויך במפורש לקטגוריה.
 * שמות השדות שלהלן הם שמות היישום, לא שמות של Pupil Cloud.
 */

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
 * קטגוריית המבט של קיבוע:
 * `print` / `illustration` – על הספר, בתוך AOI של טקסט / איור;
 * `unclassified` – על הספר (בתמונת הייחוס) אך מחוץ לשני ה-AOI;
 * `off_book` – המיפוי בוצע והקיבוע אינו על תמונת הייחוס;
 * `mapping_missing` – אין תוצאת מיפוי לקיבוע.
 */
export type GazeCategory = 'print' | 'illustration' | 'unclassified' | 'off_book' | 'mapping_missing';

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
}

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
  | 'duplicate_fixation_row';

/** התנגשות שמכניסה מקטע שלם להסגר. נפתרת רק בדחיית אחד המקטעים או בהסרת קובץ. */
export type GazeSectionConflict = 'repeated_run' | 'overlapping_sections';

/** סיבה שבגללה מקטע אינו יכול להיספר גם אם אושר. */
export type GazeSectionBlocker =
  | 'recording_not_found'
  | 'recording_ambiguous'
  | 'recording_not_classified'
  | 'printed_language_unknown'
  | 'printed_language_deviation'
  | 'reference_image_missing'
  | 'reference_image_not_matching'
  | 'aoi_version_missing';

/** ממצא שמוצג לסוקר/ת ואינו מונע ספירה. */
export type GazeSectionFlag =
  | 'classification_not_verified'
  | 'quality_review_not_approved'
  | 'condition_type_differs'
  | 'superseded_reference'
  | 'rows_quarantined'
  | 'reconciliation_mismatch'
  | 'reconciliation_incomplete';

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
