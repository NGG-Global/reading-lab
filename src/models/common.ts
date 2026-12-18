/** תאריך בפורמט ISO‏ (YYYY-MM-DD), ללא שעה וללא אזור זמן. */
export type IsoDate = string;

/**
 * מקור הנתונים. בשלב זה קיים מקור אחד בלבד – נתונים סינתטיים.
 * הערך `study` שמור לשלב שבו יחובר שרת מאובטח.
 */
export type DataOrigin = 'synthetic' | 'study';

/**
 * מידת ההשתתפות בפועל – במפגש כולו או בתנאי ניסוי בודד.
 * `unknown` פירושו שהמידע טרם תועד; אין לפרש אותו כ"לא השתתף".
 */
export type ParticipationStatus = 'unknown' | 'none' | 'partial' | 'full';

/** סיבה מובנית להפסקה או להפרעה במהלך המפגש. אין שדה טקסט חופשי, כדי שלא יתועד מידע מזהה. */
export type InterruptionReason =
  | 'refused_glasses'
  | 'removed_glasses'
  | 'child_distress'
  | 'child_fatigue'
  | 'loss_of_interest'
  | 'caregiver_request'
  | 'technical_failure'
  | 'time_limit'
  | 'other';
