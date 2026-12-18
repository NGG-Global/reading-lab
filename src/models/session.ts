import type { InterruptionReason, IsoDate, ParticipationStatus } from './common';
import type { CounterbalancingOrder } from './protocol';

/** סטטוס התור במעבדה. תור שהתקיים (`completed`) אינו מעיד שהילד/ה השתתף/ה בפועל. */
export type SessionStatus = 'scheduled' | 'completed' | 'cancelled';

/** הסיבה המובנית לאופן שבו הסתיים התור. */
export type SessionCompletionReason =
  | 'protocol_completed'
  | 'ended_early'
  | 'not_started'
  | 'no_show'
  | 'illness'
  | 'family_cancelled'
  | 'lab_cancelled';

/** מפגש ניסוי של ילד/ה במעבדה. לילד/ה יכולים להיות כמה מפגשים. */
export interface Session {
  /** מזהה מפגש, למשל RL-S-0031. */
  id: string;
  /** המזהה הפנימי של הילד/ה. הצמד נגזר מרשומת הילד/ה. */
  childId: string;
  /** מספר סידורי של המפגש עבור הילד/ה (1, 2, ...). */
  sequence: number;
  status: SessionStatus;
  /**
   * תאריך הניסוי; במפגש מתוכנן – התאריך המתוכנן.
   * `null` – התאריך לא תועד או טרם נקבע. אין להסיק אותו מתאריך אחר.
   */
  experimentDate: IsoDate | null;
  /** גיל בחודשים בתאריך הניסוי, בדיוק עשרוני. `null` – לא תועד. */
  ageMonths: number | null;
  /** מזהה החוקר/ת שהעביר/ה את המפגש (לא שם). `null` – לא תועד. */
  researcherId: string | null;
  protocolVersion: string | null;
  /** סדר האיזון שהוקצה למפגש. הסדר שנצפה בפועל נגזר מתנאי הניסוי. */
  assignedOrder: CounterbalancingOrder | null;
  /** מידת ההשתתפות של הילד/ה בפועל, בנפרד מסטטוס התור. */
  participation: ParticipationStatus;
  completionReason: SessionCompletionReason | null;
  /** הפרעות והפסקות במהלך המפגש. רשימה ריקה – לא תועדו. */
  interruptionReasons: InterruptionReason[];
}
