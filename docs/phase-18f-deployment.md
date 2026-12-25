# מדריך פריסה – צפייה בווידאו עם מבט וקיבועים (שלב 18F)

כל הפעולות מתבצעות בדפדפן בידי הצוות, ודבר אינו נפרס או מופעל אוטומטית. ההקלטות ב-Pupil Cloud
נקראות בלבד: השלב אינו משנה ואינו מוחק בהן דבר.

> **סטטוס (25 בדצמבר 2026):** נבנה ונבדק על נתונים סינתטיים, תשובות מדומות, PostgreSQL מקומי
> וסרטון סינתטי ב-Chromium. דבר לא נוסה מול חשבון או פרויקט אמיתיים.

## לפני הכול: שלוש החלטות

1. [x] **אישור:** ב-25 בדצמבר 2026 דיווח/ה בעל/ת הפרויקט שהמעבדה נתנה את אישורה. המאגר אינו מחזיק
       עותק של האישור.
   - [ ] טרם דווח: מי רשאי/ת לצפות, כמה זמן העותק נשמר, ומה קורה כשמשפחה פורשת.
2. [ ] **מדידה:** בודקים ב-Pupil Cloud את הגודל והמשך של הקלטה אחת.
3. [ ] **תוכנית Supabase:** בתוכנית החינמית המגבלה היא 50MB לקובץ וכ-1GB בסך הכול, ולכן סביר
       שלא תספיק. יש לבדוק מחיר ומגבלות בעמוד התמחור של Supabase לפני החלטה. המערכת אינה משדרגת
       מנוי.

בעל/ת הפרויקט אישר/ה ב-25 בדצמבר 2026 שני שינויים בכללי האבטחה: שימוש בכתובת צפייה זמנית (30 דקות, לסרטון
אחד), והיתר לנגן וידאו מהמאגר הפרטי בלבד. לפי Supabase אי אפשר לבטל כתובת בודדת לפני שפגה.

## סדר הפעולות

1. פורסים את שלב 18D ובודקים את הרשאות האחסון, אם טרם נעשה
   ([`phase-18d-deployment.md`](phase-18d-deployment.md),
   [`acceptance-phase18c.md`](acceptance-phase18c.md), חלק 2). המבט והקיבועים נשמרים דרך 18D.
2. מריצים את 0018 ומאמתים (סעיפים א–ב).
3. פורסים את הפונקציה (סעיף ג).
4. מיזוג ופרסום: אושרו ב-25 בדצמבר 2026. הגרסה המפורסמת פועלת גם לפני שלבים 1–3.
5. מעלים את מגבלת גודל הקובץ (סעיף ד), ורק אז מפעילים (סעיף ה).
6. עוברים על [`acceptance-phase18f.md`](acceptance-phase18f.md).

הגרסה החדשה נטענת גם בלי 0018, ומציגה שהאחסון טרם הוגדר. גרסה קודמת ממשיכה לפעול אחרי 0018.

## א. הרצת 0018

1. ב-GitHub פותחים את `supabase/migrations/0018_scene_video_copies.sql` ומעתיקים (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: אין לתקן את הקובץ ואין להמשיך.

אין שאילתה מקדימה, כי שום רשומה קיימת אינה משתנה.

## ב. שאילתת אימות (קריאה בלבד)

```sql
select
  (select public from storage.buckets where id = 'study-recordings') as bucket_public,
  (select count(*) from public.studies where video_storage_enabled) as studies_with_video_on,
  (select relrowsecurity from pg_class where oid = 'public.scene_videos'::regclass) as rls_on,
  has_table_privilege('anon', 'public.scene_videos', 'select') as anon_can_read,
  has_table_privilege('authenticated', 'public.scene_videos', 'delete') as can_delete,
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'reading_lab_scene_videos_%') as storage_policies;
```

| bucket_public | studies_with_video_on | rls_on | anon_can_read | can_delete | storage_policies |
| ------------- | --------------------- | ------ | ------------- | ---------- | ---------------- |
| false | 0 | true | false | false | 2 |

לאחר מכן מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md),
סעיף 8. הצפוי: 690 בדיקות, כולן `PASS`, כולל הקבוצה של 0018 (מ-2200).

## ג. פריסת הפונקציה

לפי [`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md): יוצרים פונקציה בשם
`pupil-copy-scene-video`, מדביקים את `supabase/dashboard/pupil-copy-scene-video.ts`, ומוודאים
שאימות JWT פעיל. הסודות הקיימים של Pupil Cloud משמשים גם אותה. **אין להוסיף עדיין את סוד ההפעלה.**

## ד. מגבלת גודל קובץ

בהגדרות **Storage** של הפרויקט יש מגבלה כללית לגודל קובץ. מעלים אותה לפי המדידה, עם מרווח סביר.
מגבלת המאגר עצמו היא 2GB. סרטון גדול יותר נדחה ודבר אינו נשמר.

## ה. הפעלה, רק אחרי שלוש ההחלטות

1. מוסיפים לסודות הפונקציות `PUPIL_VIDEO_COPY_ENABLED` עם הערך `true` בדיוק.
2. ב-SQL Editor, למחקר אחד שמסווג `study`:

```sql
update public.studies set video_storage_enabled = true where id = '<מזהה המחקר>';
```

**כיבוי:** אותה פקודה עם `false` חוסמת מיד העתקות חדשות והנפקת כתובות צפייה חדשות. כתובת שכבר הונפקה עשויה לפעול עד
שתפוג, לכל היותר 30 דקות.

## ו. מה טרם ידוע

- האם הייצוא של הקלטה ארוכה מסתיים במגבלות הזמן והמעבד של Supabase. נמדד במחשב פיתוח בלבד.
- האם אפשר לדלג בסרטון ארוך: Supabase אינה מתעדת קריאה של חלק מקובץ פרטי.
- האם פריים ראשון הוא זמן אפס של נתוני המבט. עד לבדיקה, הסימון על הווידאו הוא להמחשה בלבד.
- האם ביטול בדפדפן עוצר את ההעתקה בשרת מיד. אם לא, היא עשויה להסתיים, והעותק יופיע כשמור.
