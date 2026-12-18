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
  | 'unknown_researcher';

/** שגיאות לפי שם השדה. אובייקט ריק – הטופס תקין. */
export type ValidationErrors = Record<string, ValidationErrorCode>;
