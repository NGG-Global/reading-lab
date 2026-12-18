/** זמינות קובץ ההקלטה. */
export type RecordingAvailability = 'available' | 'pending_transfer' | 'missing' | 'corrupted';

/** בקרת האיכות של ההקלטה. נפרדת לחלוטין מהצלחת המיפוי. */
export type QualityReviewStatus = 'not_reviewed' | 'approved' | 'requires_review' | 'unusable';

/** מיפוי נתוני המבט. הקלטה מאושרת עשויה להיכשל במיפוי, ולהפך. */
export type MappingStatus = 'not_started' | 'in_progress' | 'completed' | 'failed' | 'not_applicable';

/** סימון אזורי עניין (AOI). */
export type AoiAnnotationStatus = 'not_started' | 'in_progress' | 'completed' | 'not_applicable';

/** דגל איכות מובנה. */
export type QualityFlag =
  | 'poor_calibration'
  | 'gaze_data_loss'
  | 'glasses_displaced'
  | 'scene_camera_obstructed'
  | 'book_out_of_view'
  | 'recording_interrupted'
  | 'short_duration'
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
  availability: RecordingAvailability;
  qualityReview: QualityReviewStatus;
  mapping: MappingStatus;
  aoiAnnotation: AoiAnnotationStatus;
  /** רשימה ריקה – לא סומנו דגלים. */
  qualityFlags: QualityFlag[];
}
