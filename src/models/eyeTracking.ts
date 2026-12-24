import type { LocalUnknownReason } from './aoi';
import type { FixationQuarantineReason, LocalGazeCategory } from './gaze';

/** קטגוריה של קיבוע לפי מקור המדידה. שתי הקטגוריות המקומיות קיימות רק במדידה לפי AOI מקומי. */
export type FixationCategory = LocalGazeCategory;

/**
 * מצב המיפוי של תצפית אל תמונת הייחוס: על התמונה, מחוצה לה, בלי מיפוי, או לא ידוע.
 * מיפוי חסר אינו מבט אל מחוץ לספר.
 */
export type FixationMappingStatus = 'mapped' | 'outside_reference' | 'not_mapped' | 'unknown';

/** מדוע תצפית אינה נכללת ביחס הקשב לטקסט. קוד אחד, הראשון שחל לפי הסדר המתועד. */
export type FixationExclusionReason =
  | 'quarantined'
  | 'mapping_missing'
  | 'outside_reference'
  | 'category_unknown'
  | 'category_not_counted'
  | 'section_unidentified'
  | 'section_rejected'
  | 'section_conflict'
  | 'section_blocked'
  | 'approval_outdated'
  | 'section_not_approved'
  | 'language_not_counted'
  | 'approval_not_saved'
  | 'session_not_selected';

/** דגלי איכות של תצפית. דגל מתאר ממצא ואינו מוציא תצפית מהחישוב בעצמו. */
export type FixationQualityFlag =
  | FixationQuarantineReason
  | LocalUnknownReason
  /** אותו קיבוע פיזי מופיע גם בתצפית אחרת (מיפוי חוזר או ייצוא של העשרה אחרת). */
  | 'repeated_observation'
  | 'section_in_conflict'
  | 'coordinates_not_verified'
  | 'reference_hash_differs'
  | 'approval_outdated';

/** סיבת הפער שנמצא בהתאמה בין התצפיות לסכומים המאושרים. */
export type ReconciliationCause =
  /** אותו קיבוע פיזי נכלל יותר מפעם אחת. */
  | 'double_counted'
  | 'missing_rows'
  | 'extra_rows'
  | 'duration_differs'
  | 'ratio_differs';

/** `incomplete` – יש מקטעים שנספרים לפי סכומים שמורים, והקבצים שלהם אינם פתוחים. */
export type ReconciliationStatus = 'nothing_counted' | 'reconciled' | 'incomplete' | 'discrepancy';

/** תוכן ייצוא התצפיות: מאושר לניתוח, חקרני לפי סינון, או לבקרת איכות. */
export type ObservationExportScope = 'approved' | 'exploratory' | 'quality_control';
