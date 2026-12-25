/** תחילת הכתובות הזמניות של עותקי הווידאו הפרטיים. הלוכסן בסוף מגביל לנתיבים שמתחתיו. */
export const SCENE_VIDEO_MEDIA_PATH = '/storage/v1/object/sign/study-recordings/';

/**
 * מדיניות אבטחת התוכן (Content-Security-Policy) של גרסת ה-build.
 *
 * הדפדפן חוסם כל תקשורת עם מקור אחר. החריג היחיד הוא מקור פרויקט ה-Supabase
 * שהוגדר במפורש – ורק עבור בקשות רשת (`connect-src`), לא עבור סקריפטים, גופנים,
 * תמונות או טפסים. ללא הגדרת Supabase המדיניות זהה לזו של שלבי ההדגמה.
 *
 * `media-src 'self' blob:` (שלב 10B.1): נגן הסיווג מציג קובץ וידאו שהמשתמש/ת בחר/ה
 * מהמכשיר, דרך כתובת `blob:` בזיכרון הדפדפן בלבד. `blob:` אינו מותר בשום הנחיה
 * אחרת, ו-`connect-src` אינו מורחב: הקובץ אינו נשלח לשום מקום.
 *
 * שלב 18F: בגרסה עם הגדרת Supabase, `media-src` מתיר גם כתובת אחת – כתובות צפייה זמניות
 * של המאגר הפרטי `study-recordings` באותו פרויקט. שום מאגר, נתיב או מקור אחר אינו מותר.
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
    supabaseOrigin
      ? `media-src 'self' blob: ${supabaseOrigin}${SCENE_VIDEO_MEDIA_PATH}`
      : "media-src 'self' blob:",
    supabaseOrigin ? `connect-src 'self' ${supabaseOrigin}` : "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}
