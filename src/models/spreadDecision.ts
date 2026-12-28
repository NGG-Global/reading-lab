/*
 * החלטות כפולה (שלב 21A): האם כפולה מסוימת הוצגה לילד/ה בתנאי ניסוי מסוים.
 *
 * החלטה היא תיעוד מפורש של חוקר/ת, ואינה נגזרת מהיעדר נתונים: העשרה שחסרה אינה
 * הוכחה שהכפולה לא הוצגה. ההחלטות אינן משתנות ואינן נמחקות – שינוי הוא גרסה חדשה,
 * והגרסה הגבוהה היא הקובעת. החלטה אינה משנה סכום, אישור או כשירות להשערה.
 */

/** `withdrawn` – ההחלטה הקודמת בוטלה, והכפולה חוזרת למצב שטרם נקבע. */
export type SpreadDecisionKind = 'presented' | 'not_presented' | 'excluded' | 'withdrawn';

export type NotPresentedReason = 'reading_ended_early' | 'pages_turned_together' | 'spread_skipped' | 'other';
export type SpreadExclusionReason = 'recording_fault' | 'mapping_not_possible' | 'protocol_deviation' | 'other';
export type SpreadDecisionReason = NotPresentedReason | SpreadExclusionReason;

export interface SpreadDecision {
  id: string;
  /** תנאי הקריאה המשותפת (עברית או אנגלית). */
  conditionId: string;
  editionId: string;
  /** מקום הכפולה ברצף המהדורה (`ReferenceImage.sequence`). */
  sequence: number;
  /** 1, 2, ... לכל כפולה בתנאי. הגרסה הגבוהה היא הקובעת. */
  revision: number;
  decision: SpreadDecisionKind;
  /** נדרש כאשר הכפולה לא הוצגה או הוחרגה, ואסור אחרת. */
  reason: SpreadDecisionReason | null;
  /** קוד החוקר/ת המחובר/ת. */
  decidedBy: string;
  /** מועד ההחלטה (RFC 3339). במסד הנתונים נקבע בשרת. */
  decidedAt: string;
}
