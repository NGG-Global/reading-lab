/** קודי שגיאה של בדיקת טפסים. הטקסט העברי מוגדר ב-`utils/labels.ts`. */
export type ValidationErrorCode =
  | 'required'
  | 'invalid_identifier'
  | 'too_long'
  | 'duplicate_code'
  | 'ambiguous_code'
  | 'invalid_date'
  | 'invalid_number'
  | 'must_be_positive'
  | 'must_not_be_negative'
  | 'must_be_whole'
  | 'percent_out_of_range'
  | 'percent_total'
  | 'duplicate_language'
  /** קוד חוקר/ת שאינו חבר/ת צוות במחקר. */
  | 'unknown_researcher'
  /** הקלטה שאינה מסווגת לתנאי שמקודד. */
  | 'recording_not_in_condition'
  /** מועד בתוך הקלטה שאינו בפורמט מוכר. */
  | 'invalid_time'
  /** מועד אירוע כשלא היה דפדוף. */
  | 'time_not_applicable'
  /** מועד אירוע ללא ההקלטה שממנה הוא נמדד. */
  | 'time_requires_recording'
  /** אין קוד חוקר/ת לחשבון המחובר, ולכן אי אפשר לזהות את הסוקר/ת. */
  | 'reviewer_unknown'
  /** תצפית שאינה עוד מתצפיות הילד/ה. */
  | 'observation_not_available'
  /** הכרעה שנדרש לה קוד נימוק. */
  | 'reason_required'
  /** סוף שאינו אחרי ההתחלה. */
  | 'end_before_start'
  /** זמן בתוך הווידאו שאינו בפורמט מוכר או חורג מ-24 שעות (מקטע בציר הכפולות). */
  | 'segment_time_invalid'
  /** סימון חדש על גרסת תמונה שנשמרה אחריה גרסה חדשה. */
  | 'image_not_current';

/** שגיאות לפי שם השדה. אובייקט ריק – הטופס תקין. */
export type ValidationErrors = Record<string, ValidationErrorCode>;
