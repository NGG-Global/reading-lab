/** שלבי תהליך העבודה של צמד, כפי שהם מוצגים בממשק. נגזרים מהרשומות הקיימות. */
export type WorkflowStage = 'session1' | 'session2' | 'quality' | 'mapping' | 'cdi';

/**
 * מצב אחיד לכל שלב:
 * - `done` – הושלם.
 * - `active` – בתהליך או ממתין לגורם חיצוני (מפגש מתוזמן, שאלון שנשלח להורה, מיפוי בעבודה).
 * - `todo` – ממתין לפעולה של הצוות (בקרת איכות, מיפוי שלא התחיל, שאלון שלא נשלח).
 * - `issue` – בעיה הדורשת החלטה (הקלטה שנפסלה, מפגש שבוטל).
 * - `none` – לא רלוונטי עדיין.
 */
export type StageState = 'done' | 'active' | 'todo' | 'issue' | 'none';

/** נושאים פתוחים שעשויים לדרוש טיפול של הצוות. */
export type AttentionKey =
  | 'quality_pending'
  | 'quality_rejected'
  | 'mapping_waiting'
  | 'cdi_incomplete'
  | 'unscheduled'
  | 'missing_recording';
