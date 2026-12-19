import type { PrintedLanguage, StoryId } from './protocol';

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
 * תוצאת סקירת הסיווג הידנית של הקלטה (שלב 10B.1), לאחר צפייה בווידאו:
 * `pending` – טרם נסקרה; `verified` – נצפו הספר ושפת ההדפסה, וההקלטה שויכה לתנאי
 * של המפגש שלה; `test_clip` – קטע בדיקה או כיול שאינו שייך לאף תנאי;
 * `cannot_determine` – אי אפשר היה לקבוע איזה ספר הוצג.
 * אף ערך אינו נגזר מסדר, ממשך או ממספר הקטעים.
 */
export type ClassificationStatus = 'pending' | 'verified' | 'test_clip' | 'cannot_determine';

/**
 * הבדל בין מה שנראה בקטע לבין מה שתועד לתנאי שאליו שויך. נשמר ומוצג לבדיקה; אינו
 * מתוקן ואינו משנה את רשומת התנאי.
 */
export type ClassificationDeviation =
  | 'story_differs'
  | 'printed_language_differs'
  | 'condition_not_documented';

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
  /** תוצאת סקירת הסיווג. נפרדת משיוך התנאי: הקלטה ממתינה יכולה כבר להיות משויכת. */
  classificationStatus: ClassificationStatus;
  /**
   * הספר שנצפה בקטע, כמזהה בקטלוג. `null` – הספר בכתב המומצא (אין לו רשומה בקטלוג),
   * או שהסיווג לא אומת. נשמר גם כשהוא שונה מהספר שתועד לתנאי – זו חריגה לבדיקה.
   */
  observedStoryId: StoryId | null;
  /** שפת ההדפסה שנצפתה בקטע. `null` – הסיווג לא אומת. */
  observedPrintedLanguage: PrintedLanguage | null;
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
