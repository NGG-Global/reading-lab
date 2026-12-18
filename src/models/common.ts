/** תאריך בפורמט ISO‏ (YYYY-MM-DD), ללא שעה וללא אזור זמן. */
export type IsoDate = string;

/**
 * מקור הנתונים. בשלב זה קיים מקור אחד בלבד – נתונים סינתטיים.
 * הערך `study` שמור לשלב שבו יחובר שרת מאובטח.
 */
export type DataOrigin = 'synthetic' | 'study';
