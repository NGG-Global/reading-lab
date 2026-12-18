/** סוג השינוי ברשומה, כפי שהוא נרשם ביומן הביקורת. */
export type HistoryAction = 'insert' | 'update' | 'archive' | 'restore';

/**
 * רשומה אחת בהיסטוריית השינויים. ההיסטוריה מתעדת מי שינה, מתי ואילו שדות –
 * לעולם לא את הערכים עצמם.
 */
export interface RecordHistoryEntry {
  /** מועד השינוי (ISO, כולל שעה). */
  at: string;
  action: HistoryAction;
  /** שמות השדות שהשתנו, לפי המודל של האפליקציה. רשימה ריקה בהוספה ובארכיון. */
  fields: string[];
  /** קוד החוקר/ת שביצע/ה את השינוי. `null` – לא ידוע, או שינוי ישיר במסד הנתונים. */
  actor: string | null;
  /** גרסת הרשומה לאחר השינוי. `null` – לא ידועה. */
  version: number | null;
}

/**
 * היסטוריית השינויים של רשומה.
 *
 * `session` – שינויים שבוצעו מאז שנטענו הנתונים (מצב הדגמה, בזיכרון בלבד).
 * `audit_log` – יומן הביקורת של מסד הנתונים.
 * `restricted` – התפקיד אינו מתיר לקרוא את יומן הביקורת (מנהלי מחקר בלבד).
 */
export type RecordHistory =
  | { status: 'available'; source: 'session' | 'audit_log'; entries: RecordHistoryEntry[] }
  | { status: 'restricted' };
