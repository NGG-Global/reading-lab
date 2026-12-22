import type { IsoDate } from './common';

/*
 * הגדרות אזורי עניין (AOI) על תמונות ייחוס (שלב 16, מיגרציה 0013).
 *
 * סט AOI הוא גרסה אחת של הגיאומטריה של תמונת ייחוס אחת (גרסה מסוימת של מקום ברצף).
 * הוא קשור לתמונה בשלושה ערכים שנשמרים יחד ונבדקים בכל שמירה: גיבוב ה-SHA-256 של
 * התמונה, רוחבה וגובהה בפיקסלים. התמונה עצמה אינה נשמרת לעולם.
 *
 * מערכת הקואורדינטות: הפיקסלים של התמונה המקורית. הראשית בפינה השמאלית העליונה של
 * התמונה, x גדל ימינה ו-y גדל כלפי מטה, והטווח הוא [0, רוחב] × [0, גובה]. קודקודים
 * הם מספרים שלמים על קצוות הפיקסלים (הפיקסל (i, j) הוא הריבוע [i, i+1) × [j, j+1)).
 * לצד הקואורדינטות המדויקות נשמרות קואורדינטות מנורמלות (חלוקה ברוחב ובגובה, מעוגלות
 * ל-9 ספרות), לנוחות בלבד: החישוב תמיד נעשה על הפיקסלים המדויקים.
 *
 * הקטגוריות המשורטטות הן חמש. "מחוץ לספר" ו"מיפוי חסר" הם מצבים נגזרים של המבט ולעולם
 * אינם אזורים בתמונה, וגם השטח שלא שורטט אינו מסווג אוטומטית (לא כאיור ולא כדבר אחר).
 */

/**
 * קטגוריה של אזור משורטט.
 * `print` – טקסט הסיפור. `other_print` – טקסט שמשולב באיור (שלט, אריזה, כתב מעוטר).
 * `other_page` – שטח אחר של העמוד שהצוות בחר לסמן. `ignore` – שטח שאינו נספר
 * (למשל מספר עמוד), ומבט עליו אינו משויך לשום קטגוריה.
 */
export type AoiCategory = 'print' | 'illustration' | 'other_print' | 'other_page' | 'ignore';

/** צורת אזור: מלבן מקביל לצירים, או מצולע פשוט. */
export type AoiShape = 'rectangle' | 'polygon';

/** נקודה במערכת הקואורדינטות של התמונה. */
export interface AoiPoint {
  x: number;
  y: number;
}

/**
 * אזור אחד. לקטגוריה יכולים להיות כמה אזורים נפרדים. מלבן נשמר בשתי פינות – השמאלית
 * העליונה והימנית התחתונה – ומצולע ברשימת קודקודיו לפי הסדר (ללא חזרה על הראשון).
 */
export interface AoiRegion {
  /** מזהה ייחודי בתוך הסט, למשל `R3`. העורך אינו מחזיר לשימוש מזהה של אזור שנמחק. */
  id: string;
  category: AoiCategory;
  shape: AoiShape;
  /** הקואורדינטות המדויקות, בפיקסלים שלמים של התמונה המקורית. */
  points: AoiPoint[];
  /** אותן נקודות לאחר חלוקה ברוחב ובגובה, מעוגלות ל-9 ספרות אחרי הנקודה. */
  normalized: AoiPoint[];
}

/**
 * הכרעה מפורשת בחפיפה בין שני אזורים מקטגוריות שונות: בשטח המשותף חל האזור המנצח.
 * `regionA` קודם ל-`regionB` לפי המספר שבמזהה (`R2` לפני `R10`), כדי שלכל זוג תהיה
 * הכרעה אחת לכל היותר.
 */
export interface AoiOverlapResolution {
  regionA: string;
  regionB: string;
  /** `regionA` או `regionB`. */
  winner: string;
}

/**
 * מצב הגרסה. `draft` – בעריכה. `reviewed` – נבדקה ומוכנה לאישור; שינוי בגיאומטריה
 * מחזיר אותה לטיוטה. `approved` – מאושרת; הגיאומטריה שלה אינה משתנה עוד. `superseded`
 * – הוחלפה בגרסה מאושרת חדשה יותר של אותה תמונה; נשמרת כפי שהייתה.
 */
export type AoiSetStatus = 'draft' | 'reviewed' | 'approved' | 'superseded';

export interface AoiSet {
  id: string;
  /** גרסת תמונת הייחוס (`ReferenceImage.id`) שעליה שורטטו האזורים. */
  referenceImageId: string;
  /** מספר הגרסה של הגדרות ה-AOI של התמונה, החל מ-1, ברצף. */
  versionNumber: number;
  status: AoiSetStatus;
  /** גיבוב התמונה, רוחבה וגובהה – זהים לגרסת התמונה; נבדקים בכל שמירה. */
  imageSha256: string;
  imageWidthPx: number;
  imageHeightPx: number;
  regions: AoiRegion[];
  resolutions: AoiOverlapResolution[];
  /** SHA-256 של הייצוג הקנוני של הגיאומטריה (`aoiGeometrySha256`). */
  geometrySha256: string;
  /** הגרסה שממנה הועתקה הגיאומטריה בתחילת העריכה. `null` – גרסה שהתחילה ריקה או מייבוא. */
  basedOnSetId: string | null;
  /** קוד החוקר/ת שיצר/ה את הגרסה ומועד היצירה (RFC 3339, נקבע בשרת). */
  createdBy: string;
  createdAt: string | null;
  /** מי שינה/תה את הגיאומטריה לאחרונה ומתי. */
  editedBy: string;
  editedAt: string | null;
  /** מי סימן/ה את הגרסה כנבדקת ומתי. `null` כל עוד לא נבדקה (או חזרה לטיוטה). */
  reviewedBy: string | null;
  reviewedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** הגרסה המאושרת שהחליפה גרסה זו. */
  supersededBySetId: string | null;
  supersededAt: string | null;
  /** טיוטה או גרסה נבדקת שהועברה לארכיון. גרסה מאושרת אינה מועברת לארכיון. */
  archivedOn: IsoDate | null;
}

/** ממצא בבדיקת הגיאומטריה. קודים בלבד. */
export type AoiGeometryIssueCode =
  | 'image_dimensions_invalid'
  | 'image_hash_invalid'
  | 'too_many_regions'
  | 'region_id_invalid'
  | 'region_id_duplicate'
  | 'category_invalid'
  | 'shape_invalid'
  | 'point_count_invalid'
  | 'coordinate_not_integer'
  | 'coordinate_out_of_bounds'
  | 'normalized_mismatch'
  | 'rectangle_corners_invalid'
  | 'polygon_repeated_vertex'
  | 'polygon_self_intersecting'
  | 'polygon_zero_area'
  | 'resolution_invalid'
  | 'resolution_duplicate'
  | 'resolution_not_overlapping'
  | 'resolution_cycle'
  | 'overlap_unresolved';

export interface AoiGeometryIssue {
  code: AoiGeometryIssueCode;
  /** האזור (או שני האזורים) שהממצא נוגע להם. */
  regionIds: string[];
}

/** חפיפה בשטח חיובי בין שני אזורים. */
export interface AoiOverlap {
  regionA: string;
  regionB: string;
  /** שני האזורים מקטגוריות שונות, ולכן נדרשת הכרעה. */
  incompatible: boolean;
  /** האזור המנצח לפי ההכרעה. `null` – אין הכרעה (או שאין צורך בה). */
  winner: string | null;
}

/** ממצא בשלמות של גרסה שמורה מול גרסת התמונה שלה. */
export type AoiSetIntegrityIssue = 'image_hash_mismatch' | 'image_dimensions_mismatch' | 'geometry_hash_mismatch';

/** תוצאת סיווג של נקודה מול סט (`createAoiClassifier`). */
export type AoiPointOutcomeKind = 'category' | 'ignored' | 'none' | 'unresolved' | 'outside_image';

/** סיבה לדחיית קובץ גיאומטריה (JSON) בייבוא. */
export type AoiFileError =
  | 'not_json'
  | 'unsupported_format'
  | 'invalid_structure'
  | 'image_hash_mismatch'
  | 'image_dimensions_mismatch'
  | 'geometry_hash_mismatch'
  | 'geometry_invalid'
  | 'too_large'
  | 'not_utf8'
  | 'read_failed';

/* ---------- סיווג מקומי והשוואה ל-Pupil Cloud (שלב 16, בזיכרון בלבד) ---------- */

/** תוצאת הסיווג המקומי של קיבוע מול גרסת AOI מאושרת. `none` – בשום אזור, לעולם לא איור. */
export type LocalAoiOutcome =
  | Exclude<AoiCategory, 'ignore'>
  | 'ignored'
  | 'none'
  | 'unresolved'
  | 'outside_image';

/** קיבוע שלא סווג מקומית: לא מופה אל תמונת הייחוס, או שהמיקום שבקובץ אינו מספר תקין. */
export type LocalAoiSkip = 'not_mapped' | 'invalid_coordinates';

/** מדוע הקטגוריה המקומית של קיבוע אינה ידועה (שלב 18B). */
export type LocalUnknownReason = 'outside_image' | 'unresolved_overlap' | 'invalid_coordinates' | 'not_classified';

/** הסיבה שמקטע לא סווג מקומית. */
export type LocalAoiSectionBlocker =
  | 'not_native_export'
  | 'mapper_without_image_coordinates'
  | 'reference_not_confirmed'
  | 'no_approved_aoi'
  | 'aoi_integrity_failed'
  | 'export_image_missing'
  | 'export_image_dimensions_unknown'
  | 'dimensions_mismatch';

/**
 * הבסיס להחלת ההגדרה על הקואורדינטות שבייצוא: `content` – תמונת הייחוס שבייצוא זהה
 * בתוכנה לגרסה שבספרייה; `confirmed_dimensions` – תוכן שונה, שיוך מפורש ומידות זהות.
 */
export type LocalAoiBasis = 'content' | 'confirmed_dimensions';
