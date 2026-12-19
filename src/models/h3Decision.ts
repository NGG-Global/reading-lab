import type { IsoDate } from './common';

/**
 * הכרעה לגבי השערה H3 עבור ילד/ה אחד/ת: איזו תצפית היא תצפית הפרוטוקול
 * שנכנסת לניתוח, או החרגה מנומקת. לכל ילד/ה הכרעה פעילה אחת לכל היותר, כך
 * שכמה קטעים או כמה מפגשים לעולם אינם יוצרים כמה תוצאות.
 */
export type H3DecisionOutcome = 'approved' | 'excluded';

/** קודי נימוק להכרעה. אין טקסט חופשי. */
export type H3DecisionReason =
  | 'first_observed_turn'
  | 'start_verified'
  | 'presentation_verified'
  | 'first_independent_after_assisted'
  | 'consensus_review'
  | 'protocol_session'
  | 'protocol_deviation'
  | 'video_insufficient'
  | 'other';

/** סיבה לבדיקה של צוות המחקר לפני שאפשר לאשר תצפית. */
export type H3Flag =
  | 'assisted_first_action'
  | 'start_not_captured'
  | 'chronology_uncertain'
  | 'later_clip'
  | 'non_standard_presentation'
  | 'multiple_sessions'
  | 'conflicting_observations'
  | 'multiple_decisions';

/** קוד החרגה בדוח ההחרגות של H3. */
export type H3ExclusionReason =
  /** הילד/ה פרש/ה מהמחקר (`status = withdrawn`). כלל זמני, שאלה פתוחה 30. */
  | 'withdrawn'
  | 'not_reviewed'
  | 'pending_approval'
  | 'needs_adjudication'
  | 'decision_outdated'
  | 'excluded_by_decision'
  | 'no_turn'
  | 'assisted'
  | 'unclear'
  | 'assistance_unknown'
  | 'unknown_convention';

export interface H3Decision {
  /** מזהה ההכרעה, למשל RL-H3-001. */
  id: string;
  /** הילד/ה שההכרעה חלה עליו/ה. */
  childId: string;
  outcome: H3DecisionOutcome;
  /** התצפית (קידוד הדפדוף) שאושרה. `null` בהחרגה. */
  codingId: string | null;
  /** קוד הנימוק. חובה בהחרגה ובכל הכרעה שיש בה דגל לבדיקה. */
  reason: H3DecisionReason | null;
  /** קוד החוקר/ת שהכריע/ה – החוקר/ת המחובר/ת בזמן השמירה. */
  decidedBy: string;
  /** מועד ההכרעה (RFC 3339). במסד הנתונים נקבע בשרת. */
  decidedAt: string;
  archivedOn: IsoDate | null;
}
