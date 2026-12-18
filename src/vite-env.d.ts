/// <reference types="vite/client" />

/** מספר הגרסה מתוך package.json, מוזרק בזמן ה-build. */
declare const __APP_VERSION__: string;

/**
 * כתובת פרויקט ה-Supabase (VITE_SUPABASE_URL), לאחר בדיקה בזמן ה-build.
 * מחרוזת ריקה – לא הוגדר חיבור, והמערכת פועלת במצב הדגמה בלבד.
 */
declare const __SUPABASE_URL__: string;

/**
 * המפתח הציבורי של Supabase (VITE_SUPABASE_PUBLISHABLE_KEY), לאחר בדיקה בזמן ה-build.
 * מפתח publishable בלבד; מחרוזת ריקה – לא הוגדר חיבור.
 */
declare const __SUPABASE_PUBLISHABLE_KEY__: string;
