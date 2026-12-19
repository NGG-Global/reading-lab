/** זמינות קובץ ההקלטה. */
export type RecordingAvailability = 'available' | 'pending_transfer' | 'missing' | 'corrupted';

/** בקרת האיכות של ההקלטה. נפרדת לחלוטין מהצלחת המיפוי. */
export type QualityReviewStatus = 'not_reviewed' | 'approved' | 'requires_review' | 'unusable';

/** מיפוי נתוני המבט. הקלטה מאושרת עשויה להיכשל במיפוי, ולהפך. */
export type MappingStatus = 'not_started' | 'in_progress' | 'completed' | 'failed' | 'not_applicable';

/** סימון אזורי עניין (AOI). */
export type AoiAnnotationStatus = 'not_started' | 'in_progress' | 'completed' | 'not_applicable';

/**
 * דגל איכות מובנה. דגל מתעד ממצא לבדיקה בלבד: הוא אינו מוציא את ההקלטה מהמחקר
 * ואינו משנה את סטטוס בקרת האיכות.
 */
export type QualityFlag =
  | 'short_duration'
  | 'glasses_removed'
  | 'glasses_displaced'
  | 'book_partially_visible'
  | 'book_out_of_view'
  | 'tracking_interrupted'
  | 'recording_interrupted'
  | 'incomplete_reading'
  | 'poor_calibration'
  | 'gaze_data_loss'
  | 'scene_camera_obstructed'
  | 'manual_review_required'
  | 'other';

/**
 * קובץ הקלטה של מעקב עיניים. לתנאי ניסוי אחד יכולות להיות כמה הקלטות,
 * משום שהקלטה עשויה להיקטע ולהתחיל מחדש.
 */
export interface Recording {
  /** מזהה הקלטה מקומי, למשל RL-R-0031. */
  id: string;
  /** מזהה ההקלטה ב-Pupil Cloud. `null` – לא הועלתה או שהמזהה לא תועד. */
  pupilCloudId: string | null;
  sessionId: string;
  /** תנאי הניסוי שאליו שייכת ההקלטה. `null` – טרם שויכה לתנאי. */
  conditionId: string | null;
  /** משך בשניות. `null` – לא ידוע (למשל כאשר הקובץ חסר). */
  durationSeconds: number | null;
  /**
   * תחילת ההקלטה כפי שנמסרה מ-Pupil Cloud (RFC 3339, כולל אזור הזמן), ללא שינוי.
   * התאריך והשעה המקומיים נגזרים ממנה לפי Asia/Jerusalem. `null` – לא ידוע.
   */
  recordedAt: string | null;
  availability: RecordingAvailability;
  qualityReview: QualityReviewStatus;
  mapping: MappingStatus;
  aoiAnnotation: AoiAnnotationStatus;
  /** רשימה ריקה – לא סומנו דגלים. */
  qualityFlags: QualityFlag[];
}

/**
 * סיווג ההקלטה לתנאי ניסוי (ספר ושפה): `awaiting` – טרם שויכה לתנאי. הסיווג נעשה
 * ידנית לאחר הניסוי; הקלטה שממתינה לסיווג היא רשומה תקינה לכל דבר.
 */
export type RecordingClassification = 'classified' | 'awaiting';

/** קישור ההקלטה ל-Pupil Cloud: מזהה ההקלטה בענן תועד ברשומה, או לא. */
export type PupilCloudLinkStatus = 'linked' | 'not_linked';

/** אילו שורות מוצגות בטבלת ההקלטות: הקלטות, הקלטות צפויות חסרות, או שתיהן. */
export type RecordingRowScope = 'recordings' | 'missing' | 'all';

/** קיבוץ שורות בטבלת ההקלטות. */
export type RecordingGrouping = 'none' | 'participant' | 'condition';
