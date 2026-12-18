/** תאריך בפורמט ISO‏ (YYYY-MM-DD), ללא שעה וללא אזור זמן. */
export type IsoDate = string;

/**
 * מקור הנתונים.
 * `synthetic` – נתוני הדגמה שנוצרו באופן אוטומטי.
 * `imported` – המערך כולל רשומות שיובאו מקובץ מקומי או שוחזרו מגיבוי; המערכת
 * אינה יכולה לדעת מה מקורן, ולכן אינה מציגה אותן כסינתטיות.
 * `study` – שמור לשלב שבו יחובר שרת מאובטח.
 */
export type DataOrigin = 'synthetic' | 'imported' | 'study';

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
