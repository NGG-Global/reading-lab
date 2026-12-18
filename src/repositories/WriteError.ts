import type { WriteFailureReason } from '../models';

/**
 * שמירה שנכשלה. ההודעה טכנית ואינה מוצגת; הממשק מציג הודעה לפי `reason`.
 * אין בה ערכים מהנתונים ואין בה את הודעת השרת הגולמית.
 */
export class WriteError extends Error {
  readonly reason: WriteFailureReason;
  /** הרשומה שבה נכשלה השמירה, כאשר היא ידועה (מזהה בלבד). */
  readonly recordId: string | null;

  constructor(reason: WriteFailureReason, recordId: string | null = null, message: string = reason) {
    super(message);
    this.name = 'WriteError';
    this.reason = reason;
    this.recordId = recordId;
  }
}

/** ממיר כל שגיאה בשמירה לסיבה שאפשר להציג. */
export function toWriteFailureReason(error: unknown): WriteFailureReason {
  if (error instanceof WriteError) return error.reason;
  // fetch נכשל לפני שהתקבלה תשובה.
  if (error instanceof TypeError) return 'network';
  return 'failed';
}
