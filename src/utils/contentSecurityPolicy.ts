/**
 * מדיניות אבטחת התוכן (Content-Security-Policy) של גרסת ה-build.
 *
 * הדפדפן חוסם כל תקשורת עם מקור אחר. החריג היחיד הוא מקור פרויקט ה-Supabase
 * שהוגדר במפורש – ורק עבור בקשות רשת (`connect-src`), לא עבור סקריפטים, גופנים,
 * תמונות או טפסים. ללא הגדרת Supabase המדיניות זהה לזו של שלבי ההדגמה.
 */
export function buildContentSecurityPolicy(supabaseOrigin: string | null): string {
  if (supabaseOrigin !== null && !/^https?:\/\/[A-Za-z0-9.[\]:-]+$/.test(supabaseOrigin)) {
    // הגנה נוספת: רק מקור תקני (ללא נתיב, רווחים או תווים מיוחדים) נכנס למדיניות.
    throw new Error('Invalid Supabase origin for the Content-Security-Policy.');
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    supabaseOrigin ? `connect-src 'self' ${supabaseOrigin}` : "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}
