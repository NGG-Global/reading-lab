/*
 * מדד הקשב לטקסט וזכאות לפי השערה (שלב 13). אלה ערכים נגזרים בזיכרון בלבד: אינם נשמרים
 * במחקר, בגיבוי או במסד הנתונים.
 */

/** מצב היחס בשפה אחת. `no_approved_sections` ו-`zero_denominator` הם ערך חסר, לא 0. */
export type PaRatioStatus = 'computed' | 'no_approved_sections' | 'zero_denominator';

/** כיצד נבחר המפגש שממנו נלקחו ערכי ה-PA. לעולם אין ממוצע בין מפגשים. */
export type PaSessionBasis = 'only_session_with_data' | 'researcher_choice';

/** סיבת אי-הזכאות ל-H1 (מבחן t למדגמים מזווגים). */
export type H1ExclusionReason = 'withdrawn' | 'no_approved_gaze_data' | 'session_selection_required' | 'pa_missing';

/** סיבת אי-הזכאות ל-H2 (רגרסיה מרובה). הסיבה הראשונה שחלה; השאר בפירוט. */
export type H2ExclusionReason =
  | 'withdrawn'
  | 'pa_mean_missing'
  | 'cdi_scoring_not_verified'
  | 'cdi_missing'
  | 'cdi_multiple'
  | 'cdi_not_completed'
  | 'cdi_score_missing'
  | 'age_missing';
