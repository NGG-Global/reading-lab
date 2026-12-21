/**
 * שלבי תהליך העבודה של ילד/ה, כפי שהם מוצגים בממשק. נגזרים מהרשומות הקיימות:
 * מפגש הניסוי, קובצי ההקלטה, בקרת האיכות, המיפוי ושאלון ההורים.
 */
export type WorkflowStage = 'session' | 'recordings' | 'quality' | 'mapping' | 'cdi';

/**
 * מצב אחיד לכל שלב:
 * - `done` – הושלם.
 * - `active` – בתהליך או ממתין לגורם חיצוני (מפגש מתוכנן, שאלון שנשלח להורה, מיפוי בעבודה).
 * - `todo` – ממתין לפעולה של הצוות (תיאום מפגש, בקרת איכות, מיפוי שלא התחיל, שאלון שלא נשלח).
 * - `issue` – בעיה הדורשת החלטה (מפגש ללא השתתפות, הקלטה חסרה, מיפוי שנכשל).
 * - `none` – לא רלוונטי עדיין.
 */
export type StageState = 'done' | 'active' | 'todo' | 'issue' | 'none';

/** נושאים פתוחים שעשויים לדרוש טיפול של הצוות. */
export type AttentionKey =
  | 'review_pending'
  | 'missing_recording'
  | 'quality_unusable'
  | 'mapping_failed'
  | 'mapping_waiting'
  | 'cdi_incomplete'
  | 'no_experiment';
