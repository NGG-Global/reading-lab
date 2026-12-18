/**
 * הגדרות החיבור ל-Supabase.
 *
 * שני משתנים בלבד: כתובת הפרויקט והמפתח הציבורי (publishable). הקובץ משמש גם את
 * תהליך ה-build (`vite.config.ts`) וגם את האפליקציה, כך שאותם כללים חלים בשני
 * המקומות. ערך שאינו עומד בכללים אינו מוטמע בקוד המתפרסם.
 *
 * אין לכלול כאן לעולם מפתח סודי (`sb_secret_…`), מפתח `service_role`, סיסמת מסד
 * נתונים או אסימון של Pupil Labs. הפונקציות אינן מחזירות את ערך המפתח בהודעות שגיאה.
 */

export const SUPABASE_URL_VARIABLE = 'VITE_SUPABASE_URL';
export const SUPABASE_KEY_VARIABLE = 'VITE_SUPABASE_PUBLISHABLE_KEY';

export interface SupabaseConfig {
  /** כתובת הפרויקט, ללא נתיב, למשל `https://abcd.supabase.co`. */
  url: string;
  /** המקור (scheme + host + port) – הכתובת היחידה שמדיניות האבטחה מתירה לפנות אליה. */
  origin: string;
  /** מפתח ציבורי בתבנית `sb_publishable_…`. נועד לדפדפן; ההרשאות נאכפות במסד. */
  publishableKey: string;
}

/** סיבה לכך שההגדרות אינן תקינות. הקוד אינו כולל את הערך עצמו. */
export type SupabaseConfigProblem =
  | 'url_missing'
  | 'key_missing'
  | 'url_invalid'
  | 'url_insecure'
  | 'url_has_path'
  | 'url_has_credentials'
  | 'key_secret'
  | 'key_legacy_jwt'
  | 'key_not_publishable';

export type SupabaseConfigResult =
  /** שני המשתנים חסרים: המערכת פועלת במצב הדגמה בלבד. */
  | { status: 'not_configured' }
  | { status: 'configured'; config: SupabaseConfig }
  /** משתנה אחד חסר או שערך אינו תקין: אין להפעיל את המערכת. */
  | { status: 'invalid'; problems: SupabaseConfigProblem[] };

const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]+$/;
const SECRET_KEY_PREFIX = 'sb_secret_';
const JWT_PATTERN = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
/** כתובות מקומיות (Supabase CLI) – רק בהן מותר http. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function readVariable(env: Readonly<Record<string, unknown>>, name: string): string | null {
  const value = env[name];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function checkUrl(value: string): { problem: SupabaseConfigProblem } | { url: URL } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { problem: 'url_invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: 'url_invalid' };
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) return { problem: 'url_insecure' };
  if (url.username !== '' || url.password !== '') return { problem: 'url_has_credentials' };
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    return { problem: 'url_has_path' };
  }
  return { url };
}

function checkKey(value: string): SupabaseConfigProblem | null {
  if (value.startsWith(SECRET_KEY_PREFIX)) return 'key_secret';
  // מפתחות ה-JWT הישנים (anon ו-service_role) אינם מתקבלים: אי אפשר להבחין ביניהם
  // בלי לפענח אותם, ומפתח service_role עוקף את כל כללי הגישה.
  if (JWT_PATTERN.test(value)) return 'key_legacy_jwt';
  if (!PUBLISHABLE_KEY_PATTERN.test(value)) return 'key_not_publishable';
  return null;
}

/**
 * קורא ובודק את הגדרות Supabase מתוך אוסף משתנים (process.env בזמן ה-build, או
 * הערכים שהוטמעו באפליקציה).
 */
export function parseSupabaseConfig(env: Readonly<Record<string, unknown>>): SupabaseConfigResult {
  const rawUrl = readVariable(env, SUPABASE_URL_VARIABLE);
  const rawKey = readVariable(env, SUPABASE_KEY_VARIABLE);

  if (rawUrl === null && rawKey === null) return { status: 'not_configured' };

  const problems: SupabaseConfigProblem[] = [];
  let url: URL | null = null;

  if (rawUrl === null) {
    problems.push('url_missing');
  } else {
    const checked = checkUrl(rawUrl);
    if ('problem' in checked) problems.push(checked.problem);
    else url = checked.url;
  }

  if (rawKey === null) {
    problems.push('key_missing');
  } else {
    const problem = checkKey(rawKey);
    if (problem) problems.push(problem);
  }

  if (problems.length > 0 || url === null || rawKey === null) {
    return { status: 'invalid', problems };
  }
  return {
    status: 'configured',
    config: { url: url.origin, origin: url.origin, publishableKey: rawKey },
  };
}

/** הסבר באנגלית לכל בעיה, להודעת השגיאה של תהליך ה-build. אינו כולל את הערכים. */
export const SUPABASE_CONFIG_PROBLEM_DESCRIPTIONS: Record<SupabaseConfigProblem, string> = {
  url_missing: `${SUPABASE_URL_VARIABLE} is missing while ${SUPABASE_KEY_VARIABLE} is set`,
  key_missing: `${SUPABASE_KEY_VARIABLE} is missing while ${SUPABASE_URL_VARIABLE} is set`,
  url_invalid: `${SUPABASE_URL_VARIABLE} is not a valid URL`,
  url_insecure: `${SUPABASE_URL_VARIABLE} must use https (http is accepted for localhost only)`,
  url_has_path: `${SUPABASE_URL_VARIABLE} must be the project origin only, without a path, query or fragment`,
  url_has_credentials: `${SUPABASE_URL_VARIABLE} must not contain a user name or password`,
  key_secret: `${SUPABASE_KEY_VARIABLE} holds a SECRET key (sb_secret_). Never use it in a browser; rotate it in Supabase now`,
  key_legacy_jwt: `${SUPABASE_KEY_VARIABLE} holds a legacy JWT key (anon or service_role). Use the publishable key (sb_publishable_); if this was the service_role key, rotate it now`,
  key_not_publishable: `${SUPABASE_KEY_VARIABLE} is not a publishable key (expected sb_publishable_…)`,
};
