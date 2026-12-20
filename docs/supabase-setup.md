# הקמת מסד הנתונים ב-Supabase – מדריך התקנה

המדריך מתאר, צעד אחר צעד, כיצד להקים את מסד הנתונים של Reading Lab בפרויקט
Supabase חדש. כל הפעולות מתבצעות בדפדפן, ואפשר לבצע את כולן מטאבלט.

תיאור המבנה, ההרשאות ויומן הביקורת (באנגלית): [`database-schema.md`](database-schema.md).

## לפני שמתחילים

1. **נתונים אמיתיים רק במחקר שמסווג `study`.** לפי דיווח בעל הפרויקט, מנהל
   המעבדה אישר ב-19 בדצמבר 2026 עבודה עם נתוני מחקר אמיתיים. מחקר נוצר עם הסיווג
   `synthetic`, ואי אפשר לשנות אותו דרך האפליקציה; הצוות משנה אותו ידנית. אין
   להזין פרטים מזהים של נבדקים (שמות, פרטי קשר) בשום מקרה.
2. **סיסמאות ומפתחות אינם עוזבים את מנהל הסיסמאות.** אין להדביק סיסמת מסד
   נתונים, מפתח סודי (`sb_secret_…` או `service_role`) או מחרוזת חיבור בצ'אט,
   בדוא"ל, ב-GitHub או בקוד. אף אחד מהשלבים במדריך אינו דורש להעביר אותם למישהו.
3. **האפליקציה מתחברת למסד רק לאחר הגדרה מפורשת (סעיף 10).** עד שמוגדרים שני
   המשתנים ב-GitHub, האתר ממשיך לפעול עם נתוני הדגמה בזיכרון הדפדפן. סעיפים 1–9
   מקימים ובודקים את המסד בלבד. חיבור האפליקציה מותנה בבדיקת האבטחה והאתיקה
   שנדרשת ב-`CLAUDE.md`.
4. **מי שיש לו גישה ל-SQL Editor עוקף את כל ההרשאות.** יש לצמצם את מספר בעלי
   הגישה לארגון ב-Supabase ולהפעיל אימות דו-שלבי בחשבונות שלהם.

### סדר הפעולות בקצרה

| # | פעולה | קובץ |
| - | ----- | ---- |
| 1 | יצירת פרויקט Supabase חדש | – |
| 2 | סגירת הרשמה עצמית והתחברות אנונימית | – |
| 3 | הרצת סקריפט ההתקנה | `supabase/setup.sql` |
| 4 | בדיקת ההתקנה | שאילתות בסעיף 4 |
| 5 | בדיקת הגדרות ה-Data API | – |
| 6 | יצירת המשתמש הראשון | – |
| 7 | יצירת המחקר ומינוי המנהל הראשון | `supabase/bootstrap-admin.example.sql` |
| 8 | הרצת בדיקות האבטחה | `supabase/tests/rls-tests.sql` |
| 9 | בדיקת Security Advisor | – |
| 10 | חיבור האפליקציה | משתני GitHub |
| 11 | שמירת נתונים מהאפליקציה (שלב 8) | `0004_transactional_writes.sql` |
| 12 | דגלי איכות נוספים להקלטות (שלב 9B) | `0005_recording_quality_flags.sql` |
| 13 | ייחודיות מזהי Pupil Cloud (שלב 9C) | `supabase/preflight/0006_…sql`, `0006_unique_pupil_recording_ids.sql` |
| 14 | מועד ההקלטה וסיווג ידני לתנאי (שלב 10A) | `0007_recording_start_and_classification.sql` |
| 15 | קידוד דפדוף (שלב 11, H3) | `0008_page_turn_coding.sql` |
| 16 | סקירת הסיווג של הקלטות (שלב 10B.1) | `0009_recording_classification_review.sql` |
| 17 | תצפיות דפדוף והכרעת H3 (שלב 10C) | `supabase/preflight/0010_…sql`, `0010_h3_observations_and_decisions.sql` |

יש להריץ את `setup.sql` **או** את קובצי ה-migrations לפי הסדר – לעולם לא את
שניהם. המדריך משתמש ב-`setup.sql`, שכולל את עשרת הקבצים. בפרויקט שכבר הותקן
לפני שלב 8 מריצים את `0004_transactional_writes.sql` (סעיף 11), אחריו את
`0005_recording_quality_flags.sql` (סעיף 12), אחריו את בדיקת הכפילויות ואת
`0006_unique_pupil_recording_ids.sql` (סעיף 13), ואחריו את
`0007_recording_start_and_classification.sql` (סעיף 14). בפרויקט שכבר הריץ את 0004
מתחילים ב-0005, בפרויקט שכבר הריץ את 0005 – בסעיף 13, בפרויקט שכבר הריץ את 0006
– בסעיף 14, בפרויקט שכבר הריץ את 0007 – בסעיף 15, ובפרויקט שכבר הריץ את 0008 –
בסעיף 16 בלבד.

> **הערה על שמות בממשק.** ממשק הניהול של Supabase מתעדכן לעיתים קרובות, וחלק
> מהמסכים מופעלים בהדרגה. שמות התפריטים במדריך נבדקו מול התיעוד הרשמי וקוד המקור
> של הממשק ב-18 בדצמבר 2026. אם שם שונה מעט ממה שמופיע על המסך, יש לחפש את
> ההגדרה לפי תיאורה.

### העתקת קובץ מ-GitHub בטאבלט

1. פותחים את הקובץ במאגר ב-GitHub.
2. לוחצים על כפתור ההעתקה שבראש תצוגת הקובץ (**Copy raw file**). הכפתור מעתיק
   את הקובץ כולו; אין צורך לסמן טקסט ידנית.
3. ב-Supabase פותחים את **SQL Editor**, יוצרים שאילתה חדשה, מדביקים ולוחצים **Run**.

מומלץ לפתוח את GitHub ואת Supabase בשתי לשוניות.

---

## 1. יצירת פרויקט

1. נכנסים ל-<https://supabase.com/dashboard> ובוחרים **New project**.
2. שם הפרויקט: `Daniel Test`.
3. **Database password** – יוצרים סיסמה באמצעות מחולל הסיסמאות ושומרים אותה
   במנהל הסיסמאות של הארגון. אין בה צורך בהמשך המדריך.
4. **Region** – לא ניתן לשנות את האזור לאחר יצירת הפרויקט. יש לבחור אותו לפי
   מדיניות אבטחת המידע של המוסד, כאילו הפרויקט ישמש בעתיד לנתונים אמיתיים.
5. אם מוצג בטופס החלק **Data access**:
   - **Enable Data API** – מסומן.
   - **Grant API access to new tables automatically** – **לא** מסומן.
   - **Enable RLS on new tables automatically** – מסומן.

   סקריפט ההתקנה מגדיר בעצמו את כל ההרשאות ומפעיל RLS בכל טבלה, כך שההתקנה
   תקינה גם אם האפשרויות האלה נבחרו אחרת או אינן מוצגות. הבדיקה בסעיף 4 מאמתת זאת.
6. ממתינים עד שהפרויקט מוכן.

## 2. סגירת הרשמה עצמית והתחברות אנונימית

את השלב הזה מבצעים **לפני** יצירת המשתמשים. ההרשאות במסד אינן תלויות בו – משתמש
שנרשם בעצמו אינו רואה דבר – אך אין סיבה לאפשר יצירת חשבונות לא מבוקרת.

1. **Authentication** ← **Sign In / Providers**, החלק **User Signups**.
2. מכבים את **Allow new users to sign up**.
3. מוודאים ש-**Allow anonymous sign-ins** כבוי. (לפי התיעוד נדרשת הפעלה יזומה,
   אך יש לבדוק את המתג בפועל.)
4. שומרים.

מעתה משתמשים נוצרים רק על ידי מנהל הפרויקט, דרך מסך המשתמשים.

## 3. הרצת סקריפט ההתקנה

1. מעתיקים את `supabase/setup.sql` (ראו "העתקת קובץ מ-GitHub בטאבלט").
2. **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. התוצאה הצפויה: `Success. No rows returned`.

דברים שכדאי לדעת:

- הקובץ הוא טרנזקציה אחת. אם מתקבלת שגיאה, **דבר לא הותקן** ואפשר לתקן ולהריץ
  שוב. את הודעת השגיאה אפשר להעביר למפתח – היא אינה מכילה נתונים.
- הרצה שנייה לאחר התקנה מוצלחת נכשלת בהודעה `already exists` ואינה משנה דבר.
- העורך עשוי להציג לפני ההרצה חלון **Potential issue detected**. אפשר לאשר
  (**Run query**): הקובץ יוצר טבלאות, הרשאות וטריגרים בפרויקט חדש ואינו מוחק
  דבר. אם החלון מציע **Run and enable RLS** או **Run without RLS**, שתי
  האפשרויות תקינות – הקובץ מפעיל RLS בכל טבלה בעצמו, והבדיקה בסעיף 4 מאמתת זאת.
- הקובץ אינו מכיל נתונים, משתמשים, סיסמאות או מפתחות.

## 4. בדיקת ההתקנה

### 4.1 בדיקה מסכמת

מריצים ב-SQL Editor:

```sql
select
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r') as tables,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity) as tables_with_rls,
  (select count(*) from pg_policies where schemaname = 'public') as policies,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate')) as tables_open_to_anon,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and (has_table_privilege('authenticated', c.oid, 'delete, truncate')
        or has_table_privilege('service_role', c.oid, 'delete, truncate'))) as tables_with_delete,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private') as private_functions,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute')) as functions_open_to_anon,
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and not t.tgisinternal and t.tgname like '%\_audit') as audit_triggers,
  (select count(*) from pg_trigger t
    where t.tgrelid = 'auth.users'::regclass
      and t.tgname = 'reading_lab_on_auth_user_created') as profile_trigger;
```

התוצאה הצפויה – שורה אחת:

| עמודה | ערך צפוי | משמעות |
| ----- | :------: | ------ |
| `tables` | 11 | כל הטבלאות נוצרו |
| `tables_with_rls` | 11 | Row Level Security פעיל בכל טבלה |
| `policies` | 27 | כל כללי הגישה נוצרו |
| `tables_open_to_anon` | 0 | אין גישה אנונימית לאף טבלה |
| `tables_with_delete` | 0 | אין הרשאת מחיקה פיזית דרך ה-API |
| `private_functions` | 14 | פונקציות העזר נוצרו |
| `functions_open_to_anon` | 0 | משתמש אנונימי אינו יכול להפעיל אותן |
| `audit_triggers` | 9 | יומן הביקורת מחובר לכל הטבלאות המבוקרות |
| `profile_trigger` | 1 | פרופיל נוצר אוטומטית לכל משתמש חדש |

אם ערך שונה מהצפוי, עוצרים כאן ואין ממשיכים לשלבים הבאים. (הערכים 11 ו-27
מתייחסים לפרויקט חדש שאין בו טבלאות אחרות בסכמה `public`.)

### 4.2 פירוט לפי טבלה (רשות)

```sql
select c.relname as table_name,
       c.relrowsecurity as rls,
       (select count(*) from pg_policies p
         where p.schemaname = 'public' and p.tablename = c.relname) as policies,
       concat_ws(', ',
         case when has_table_privilege('authenticated', c.oid, 'select') then 'select' end,
         case when has_table_privilege('authenticated', c.oid, 'insert') then 'insert' end,
         case when has_table_privilege('authenticated', c.oid, 'update') then 'update' end,
         case when has_table_privilege('authenticated', c.oid, 'delete') then 'DELETE' end
       ) as authenticated_may,
       has_table_privilege('anon', c.oid, 'select, insert, update, delete') as anon_has_access
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by c.relname;
```

התוצאה הצפויה:

| table_name | rls | policies | authenticated_may | anon_has_access |
| ---------- | :-: | :------: | ----------------- | :-------------: |
| audit_log | true | 1 | select | false |
| experimental_conditions | true | 2 | select, update | false |
| participants | true | 3 | select, insert, update | false |
| profiles | true | 1 | select | false |
| questionnaires | true | 3 | select, insert, update | false |
| recordings | true | 3 | select, insert, update | false |
| sessions | true | 3 | select, insert, update | false |
| stories | true | 3 | select, insert, update | false |
| studies | true | 2 | select, update | false |
| study_members | true | 3 | select, insert, update | false |
| tasks | true | 3 | select, insert, update | false |

המילה `DELETE` אינה אמורה להופיע באף שורה.

### 4.3 פונקציות העזר (רשות)

```sql
select p.proname as function,
       p.prosecdef as security_definer,
       p.proconfig as settings,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_may_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'private'
order by 1;
```

צפויות 14 שורות. בכולן העמודה `settings` מכילה `search_path=""`. הערך
`authenticated_may_execute` הוא `true` בחמש פונקציות בלבד: `admin_study_ids`,
`is_study_admin`, `is_valid_language_exposure`, `readable_study_ids`,
`writable_study_ids`.

### 4.4 פונקציית השמירה

```sql
select n.nspname as schema,
       p.proname as function,
       p.prosecdef as security_definer,
       p.proconfig as settings,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_may_execute,
       has_function_privilege('anon', p.oid, 'execute') as anon_may_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by 2;
```

צפויה שורה אחת בלבד: `save_study_changes`, עם `security_definer = false`,
`settings` שמכיל `search_path=""`, `authenticated_may_execute = true` ו-
`anon_may_execute = false`. זו הפונקציה היחידה בסכמה `public`: היא פועלת
בהרשאות המשתמש המחובר, ולכן כל כללי הגישה חלים עליה. (בפרויקט שיש בו פונקציות
אחרות בסכמה `public` יופיעו גם הן; הן אינן חלק מ-Reading Lab.)

## 5. בדיקת הגדרות ה-Data API

הסכמה `private` מכילה את פונקציות העזר, ואסור לחשוף אותה דרך ה-API.

1. **Integrations** ← **Data API** ← **Settings**. (בגרסאות קודמות של הממשק ההגדרה
   הופיעה תחת Project Settings ← API.)
2. תחת **Exposed schemas** מוודאים שהסכמה `private` **אינה** ברשימה. אין להוסיף
   אותה גם בעתיד.
3. אם מוצג המתג **Automatically expose new tables**, משאירים אותו כבוי.
4. אין לשנות מהמסך הזה את הגישה לטבלאות של Reading Lab (**Exposed tables**):
   ההרשאות נקבעות בסקריפט ההתקנה. אם שונתה הגדרה בטעות, מריצים שוב את הבדיקה
   בסעיף 4.1; הערכים `tables_open_to_anon` ו-`tables_with_delete` חייבים להישאר 0.

## 6. יצירת המשתמש הראשון

1. **Authentication** ← **Users** ← **Add user** ← **Create new user**.
2. מזינים את כתובת הדוא"ל של מי שישמש מנהל המחקר, וסיסמה חזקה ממנהל הסיסמאות.
3. מוודאים ש-**Auto confirm user?** מסומן ולוחצים **Create user**.
4. ברשימת המשתמשים מעתיקים את ה-**User UID** של המשתמש (מזהה בצורת
   `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). הוא נדרש בשלב הבא.

כתובת הדוא"ל נשמרת במערכת האימות של Supabase בלבד. בטבלאות המחקר אין שמות
ואין כתובות; חברי הצוות מזוהים בהן בקוד חוקר (למשל `RA-01`).

בדיקה – לכל משתמש נוצר פרופיל:

```sql
select
  (select count(*) from auth.users) as users,
  (select count(*) from public.profiles) as profiles;
```

שני המספרים צריכים להיות זהים.

## 7. יצירת המחקר ומינוי המנהל הראשון

1. מעתיקים את `supabase/bootstrap-admin.example.sql` ומדביקים ב-SQL Editor.
2. מחליפים את `<ADMIN_USER_UUID>` – מופיע בשורת קוד אחת – ב-User UID שהועתק
   בשלב 6. המירכאות נשארות:

   ```sql
   c_admin_user_id constant text := '<ADMIN_USER_UUID>';
   ```

3. לוחצים **Run**.

התוצאה הצפויה – שורה אחת:

| study | data_origin | role | status | researcher_code | stories |
| ----- | ----------- | ---- | ------ | --------------- | :-----: |
| Daniel Test | synthetic | admin | active | AD-01 | 2 |

הסקריפט יוצר את המחקר "Daniel Test", מוסיף את שני הספרים לקטלוג הסיפורים
וממנה את המשתמש למנהל הראשון. הוא אינו יוצר משתמשים ואינו משנה תפקידים: אם
למחקר כבר יש חברים, הוא נעצר.

| הודעה | משמעות |
| ----- | ------ |
| `Replace the placeholder <ADMIN_USER_UUID> …` | ה-UID לא הוחלף, או שאינו בצורה תקינה |
| `No user with this UID exists …` | ה-UID אינו שייך למשתמש קיים; חוזרים לשלב 6 |
| `The study "Daniel Test" already has members …` | המחקר כבר הוקם; אין צורך להריץ שוב |

**אין לשמור ב-GitHub עותק של הקובץ עם UID אמיתי.**

## 8. הרצת בדיקות האבטחה

הקובץ `supabase/tests/rls-tests.sql` מריץ 303 בדיקות: חסימת גישה אנונימית,
חסימת משתמש מחובר שאינו חבר במחקר, חסימת כתיבה לצופה, הרשאות החוקר, הפרדה בין
מחקרים, מניעת שינוי תפקיד עצמי, הגנת יומן הביקורת, קשרים לא תקינים בין רשומות,
שמירה דרך `save_study_changes`, דגלי האיכות של ההקלטות, ייחודיות מזהי Pupil
Cloud, מועד ההקלטה והסיווג הידני לתנאי, קידוד הדפדוף, סקירת הסיווג, ותצפיות
הדפדוף והכרעות H3. הקובץ מניח שכל עשרת קובצי ה-migrations הותקנו; בפרויקט שעדיין
לא הריץ את 0008 או את 0010 הוא ייעצר בהודעה `The tests could not run`, ובפרויקט
שלא הריץ את 0009 ייכשלו בדיקות הקבוצה "13. Recording classification review". אין
בכך תקלה באבטחה.

הבדיקות יוצרות משתמשים ורשומות בדויים, ומבטלות את כולם בסיומן. הן אינן משנות
נתונים קיימים ואינן משאירות דבר במסד.

1. מעתיקים את הקובץ, מדביקים ב-SQL Editor ולוחצים **Run**.
2. אם מוצג החלון **Potential issue detected** (הקובץ מכיל פקודות `delete`,
   `truncate` ו-`update` ללא תנאי – אלה פעולות שהבדיקות מוודאות שהן **נחסמות**),
   מאשרים ב-**Run query**. הקובץ כולו הוא טרנזקציה שמסתיימת ב-`rollback`.
3. בודקים את השורה הראשונה בתוצאה:

   | area | test | result |
   | ---- | ---- | ------ |
   | SUMMARY | 303 tests: 303 passed, 0 failed, 0 not run. Fixtures were rolled back. | PASS |

4. שורות שנכשלו מוצגות מיד אחרי שורת הסיכום. **כל השורות צריכות להיות `PASS`.**
   העורך עשוי להציג רק את השורות הראשונות של התוצאה; שורת הסיכום והכישלונות
   מופיעים תמיד בראשה.

אם מופיעה שורת `FAIL` או `SKIP`: עוצרים, אין מזינים נתונים, ומעבירים למפתח את
השורות שנכשלו (העמודות `test`, `expected`, `actual`). הן אינן מכילות נתונים.
`SKIP` פירושו שבדיקה לא הורצה, ולא שעברה.

בדיקה שלא נשאר דבר במסד:

```sql
select
  (select count(*) from auth.users where email like 'rls-test-%') as test_users,
  (select count(*) from public.studies where name like 'rls-test-%') as test_studies;
```

שני המספרים צריכים להיות `0`.

> בדיקות אלה הורצו בהצלחה על PostgreSQL 16 מקומי עם תחליף לרכיבי Supabase. הן
> **לא** הורצו על פרויקט Supabase אמיתי, ולא על PostgreSQL 17 – הגרסה שבה, ככל
> הידוע, נוצרים פרויקטים חדשים. ההרצה בשלב זה היא האימות בפועל של ההתקנה. את
> גרסת המסד אפשר לראות בהרצת `select version();`.

## 9. Security Advisor

1. **Advisors** ← **Security Advisor**, ומרעננים את הבדיקה. (בחלק מהחשבונות
   הפריט בתפריט הצד נקרא **Issues**.)
2. לא אמורות להופיע שגיאות על טבלאות ללא RLS או על פונקציות ללא `search_path`
   קבוע. אם מופיעה התראה הנוגעת לטבלאות או לפונקציות של Reading Lab, מעבירים
   אותה למפתח לפני שממשיכים.

---

## 10. חיבור האפליקציה (שלב 7)

> **סטטוס (19 בדצמבר 2026, מעודכן):** בדיקת האבטחה והאתיקה **טרם אושרה**. ההערה
> הקודמת בסעיף זה, שלפיה אושר חיבור האתר המפורסם, בוטלה לבקשת בעל/ת הפרויקט.
> צוות המחקר מטפל באישור המוסדי בנפרד. עד שיאשר בכתב שהאישור חל על הארכיטקטורה
> הזו: **אין להגדיר** את שני המשתנים בסעיף 10.2 (האתר המפורסם נשאר גרסת הדגמה),
> השילוב עם Pupil Cloud נשאר כבוי, וסיווג המחקר (`data_origin`) אינו משתנה. גרסה
> מחוברת של 10A תתפרסם רק אחרי הרצת 0007 (סעיף 14).

לפני שמתחילים: מוודאים שבדיקת האבטחה והאתיקה אושרה, ושבמסד יש נתונים סינתטיים
בלבד. מאז שלב 8 האפליקציה גם **כותבת** למסד, לפי התפקיד (סעיף 11), ולכן יש
להשלים את סעיף 11 לפני הגדרת המשתנים. פירוט טכני (באנגלית):
[`authentication.md`](authentication.md), [`shared-data.md`](shared-data.md).

### 10.1 איסוף שני הערכים

1. **כתובת הפרויקט** – בצורה `https://<project-ref>.supabase.co`. מזהה הפרויקט
   (`project-ref`) מופיע בכתובת לוח הבקרה, אחרי `/project/`. ללא `/` או נתיב בסוף.
2. **המפתח הציבורי** – **Settings** ← **API Keys**, המפתח מסוג **Publishable**
   (מתחיל ב-`sb_publishable_`).

> **אסור** להשתמש במפתח הסודי (`sb_secret_…`) או במפתח הישן `service_role` /
> `anon` (מחרוזת ארוכה שמתחילה ב-`eyJ`). תהליך ה-build נעצר אם הוזן אחד מהם. אם
> מפתח סודי הוזן בטעות במשתנה ב-GitHub, יש להחליף אותו מיד ב-Supabase: ערכי
> משתנים מוצגים ביומני ההרצה.

### 10.2 הגדרת המשתנים ב-GitHub

1. במאגר ב-GitHub: **Settings** ← **Secrets and variables** ← **Actions**.
2. בלשונית **Variables** (לא Secrets) ← **New repository variable**.
3. יוצרים שני משתנים:

   | Name | Value |
   | ---- | ----- |
   | `VITE_SUPABASE_URL` | כתובת הפרויקט |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | המפתח הציבורי |

4. מפעילים מחדש את תהליך **Pages** (דחיפה ל-`main`, או **Run workflow** בלשונית
   Actions).

יש להגדיר את שני המשתנים יחד. משתנה אחד בלבד, או ערך שגוי, עוצר את ה-build עם
הסבר – והאתר הקודם נשאר באוויר. כדי לחזור לגרסת הדגמה בלבד מוחקים את שני המשתנים
ומפעילים מחדש.

### 10.3 משתמשים והרשאות

- אין הרשמה עצמית. כל משתמש נוצר ידנית (סעיף 6), ומקבל גישה רק כאשר יש לו שורת
  חברות **פעילה** במחקר (סעיף "הוספת חברי צוות" למטה).
- משתמש בלי חברות פעילה רואה את המסך "אין הרשאת גישה למחקר", ואינו מקבל נתונים.
- השעיית חברות או שינוי תפקיד נקלטים באפליקציה בטעינה הבאה, כשהלשונית חוזרת
  לפוקוס, ולכל המאוחר בתוך חמש דקות. הנתונים נמחקים אז מהזיכרון.
- בכותרת מוצגים קוד החוקר, שם המחקר והתפקיד (מנהל מחקר / חוקר / צופה). שמות
  וכתובות דוא"ל אינם מוצגים.
- איפוס סיסמה אינו זמין מתוך האפליקציה בגרסה זו; מנהל/ת הפרויקט מטפל/ת בכך
  בממשק Supabase.

### 10.4 בדיקה לאחר הפריסה

1. פותחים את האתר. מוצג מסך הכניסה "Daniel Test".
2. נכנסים עם משתמש **ללא** חברות – מוצג "אין הרשאת גישה למחקר".
3. נכנסים עם חבר צוות פעיל – מוצגים נתוני המחקר, עם ההודעה על נתונים סינתטיים
   ממסד הנתונים, מצב החיבור "מחובר" ושעת הסנכרון האחרון. לצד התפקיד מוצגת
   ההרשאה: "קריאה בלבד" (צופה), "יצירה ועדכון" (חוקר) או "יצירה, עדכון והעברה
   לארכיון" (מנהל מחקר).
4. לוחצים **יציאה** – חוזרים למסך הכניסה, עם ההודעה שהנתונים נמחקו מהזיכרון.
5. מרעננים את העמוד – נדרשת כניסה מחדש. זו התנהגות מכוונת: ההתחברות נשמרת בזיכרון
   בלבד.

## 11. שמירת נתונים מהאפליקציה (שלב 8)

בשלב 8 חוקרים ומנהלי מחקר יוצרים ומעדכנים רשומות מתוך האפליקציה. כל פעולה של
משתמש נשמרת בקריאה אחת לפונקציה `public.save_study_changes`, כטרנזקציה אחת:
כל השינויים נשמרים, או ששום דבר אינו נשמר. הפונקציה פועלת בהרשאות המשתמש
המחובר, כך שכללי ה-RLS, ההרשאות והטריגרים חלים עליה במלואם.

### 11.1 פרויקט שהותקן לפני שלב 8

1. ב-GitHub פותחים את `supabase/migrations/0004_transactional_writes.sql` ומעתיקים
   אותו (**Copy raw file**).
2. ב-**SQL Editor** יוצרים שאילתה חדשה, מדביקים ולוחצים **Run**. הקובץ רץ
   כטרנזקציה אחת ואינו משנה טבלאות, כללי גישה או הרשאות קיימים.
3. מריצים את השאילתה בסעיף 4.4 ומוודאים את התוצאה.
4. מריצים את `0005_recording_quality_flags.sql` (סעיף 12), את 0006 (סעיף 13), את
   0007 (סעיף 14), את 0008 (סעיף 15), את 0009 (סעיף 16) ואת 0010 (סעיף 17), ואחריהם
   את בדיקות האבטחה (סעיף 8). בפרויקט מעודכן צפויות 303 בדיקות, כולן `PASS`, כולל
   הקבוצה "10. Saving changes".

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

אין צורך בהגדרה נוספת בממשק Supabase: הפונקציה נמצאת בסכמה `public`, שחשופה
כבר לקריאת הטבלאות, והרשאת ההפעלה שלה מוגדרת בקובץ עצמו (`authenticated` בלבד).
התיעוד של Supabase שנבדק אינו מזכיר הגדרה נפרדת לחשיפת פונקציות, אך הדבר לא
נבדק על פרויקט אמיתי. השאילתה בסעיף 4.4 ובדיקת הקבלה בסעיף 11.4 מאמתות זאת.

> אם האפליקציה מציגה בעת שמירה "מסד הנתונים אינו מוכן עדיין לשמירה (פונקציית
> השמירה לא הותקנה)", הקובץ לא הורץ בפרויקט, או שהפונקציה אינה זמינה דרך
> ה-Data API. בודקים את סעיף 4.4 ואת סעיף 5.

### 11.2 תפקידים והרשאות בשמירה

| תפקיד | מה מותר באפליקציה |
| ----- | ------------------ |
| צופה (`viewer`) | קריאה בלבד |
| חוקר (`researcher`) | יצירה ועדכון של נבדקים, מפגשים, תנאי ניסוי, הקלטות, שאלוני CDI-III ומשימות; ייבוא רשומות חדשות מקובץ CSV |
| מנהל מחקר (`admin`) | כל אלה, וגם העברה לארכיון ושחזור מהארכיון |

במחקר שהועבר לארכיון כל החברים קוראים בלבד. התפקיד נקבע לפי שורת החברות במסד
בלבד; האפליקציה רק מסתירה פעולות שאינן מותרות. ייצוא, גיבוי ושחזור של נתוני
המסד אינם זמינים באפליקציה בגרסה זו.

### 11.3 עריכה במקביל

לכל רשומה יש מספר גרסה. שמירה נשלחת עם הגרסה שממנה התחילה העריכה; אם חוקר אחר
שמר בינתיים, השמירה נדחית, שום דבר אינו נדרס, והאפליקציה מציגה הודעה עם
האפשרות לטעון את הגרסה העדכנית. השינויים של חוקר אחר מוצגים אחרי לחיצה על כפתור
הרענון בכותרת, אחרי שמירה, או כשהחיבור חוזר. אין רענון אוטומטי תקופתי.

### 11.4 בדיקת קבלה

לפני שמסתמכים על השמירה עוברים על רשימת הבדיקות
[`acceptance-phase8.md`](acceptance-phase8.md), עם שני חשבונות נפרדים
(חוקר ומנהל מחקר, ורצוי גם צופה) באותו מחקר סינתטי.

## 12. דגלי איכות נוספים להקלטות (שלב 9B)

בשלב 9B נוסף מסך ניהול ההקלטות, ובו סימון דגלי איכות מובנים. חמישה דגלים
נוספו לרשימה המותרת: הקלטה שבה הוסרו המשקפיים, ספר שנראה באופן חלקי, הפסקה
במעקב העיניים, קריאה שלא הושלמה ובקשה לבדיקה ידנית. הקובץ משנה אילוץ בדיקה
אחד בטבלה `recordings` בלבד: אין בו טבלאות, עמודות, כללי גישה, הרשאות או
פונקציות חדשים, והוא אינו משנה נתונים קיימים.

1. ב-GitHub פותחים את `supabase/migrations/0005_recording_quality_flags.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-**SQL Editor** יוצרים שאילתה חדשה, מדביקים ולוחצים **Run**. הקובץ רץ
   כטרנזקציה אחת. אם מוצג החלון **Potential issue detected** (הקובץ מסיר אילוץ
   ומוסיף אותו מחדש), מאשרים ב-**Run query**.
3. ממשיכים לסעיפים 13 ו-14 ורק אחריהם מריצים את בדיקות האבטחה (סעיף 8): הגרסה
   הנוכחית של קובץ הבדיקות מניחה שגם 0006 ו-0007 הורצו.

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

> אם שמירה של בקרת איכות עם אחד הדגלים החדשים נכשלת בהודעה "מסד הנתונים דחה
> את אחד הערכים, והשינויים לא נשמרו", ככל הנראה הקובץ לא הורץ בפרויקט.

**היסטוריית שינויים.** מגירת ההקלטה מציגה למנהלי מחקר את רשומות יומן הביקורת
של ההקלטה (פעולה, מועד, גרסה, קוד החוקר ושמות השדות שעודכנו – ללא ערכים).
צופים וחוקרים רואים את מספר הגרסה בלבד, בהתאם לכלל הקיים שרק מנהלים קוראים את
היומן. לא נדרשת הגדרה נוספת.

**Pupil Cloud.** אסימון API של Pupil Labs אינו מוזן לעולם באפליקציה, במשתני
GitHub או בטבלאות. מקומו היחיד הוא **Edge Function Secrets** ב-Supabase, לאחר
אישור בדיקת האבטחה והאתיקה – ראו סעיף 13 ו-
[`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md).

## 13. ייחודיות מזהי Pupil Cloud (שלב 9C)

`0006_unique_pupil_recording_ids.sql` מונע ששתי הפניות פעילות להקלטה באותו מחקר
ישאו את אותו מזהה הקלטה של Pupil Cloud. הקובץ יוצר אינדקס ייחודי אחד בטבלה
`recordings`, ואינו משנה, מוחק או ממזג נתונים.

- ההשוואה אינה מבחינה בין אותיות גדולות לקטנות (המזהים הם UUID).
- הפניות בלי מזהה (`NULL`) אינן מוגבלות.
- הפניות בארכיון אינן נספרות; החזרת הפניה מהארכיון נדחית אם המזהה שלה כבר
  בשימוש בהפניה פעילה.
- מזהי Pupil Cloud הם UUID ייחודיים, ולכן מזהה סביבת העבודה אינו חלק מהכלל.
- במחקרים שונים אותו מזהה מותר.

### 13.1 בדיקת כפילויות קיימות (קריאה בלבד)

1. ב-GitHub פותחים את `supabase/preflight/0006_duplicate_pupil_recording_ids.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. זו שאילתת `select` אחת; היא
   אינה משנה דבר.
3. התוצאה:
   - **אין שורות** – אין כפילויות; ממשיכים ל-13.2.
   - **שורה עם `blocks_0006 = true`** – שתי הפניות פעילות או יותר נושאות את אותו
     מזהה. ההרצה של 0006 תיכשל עד שהצוות יכריע. העמודות מציגות מזהים פנימיים
     בלבד, ללא קודי נבדקים.
   - **שורה עם `blocks_0006 = false`** – המזהה חוזר רק בהפניות בארכיון. מוצג
     לידיעה, ואינו מונע את ההרצה.

**הכרעה בכפילות** היא החלטה מחקרית: מחפשים את המזהה במסך **הקלטות** באפליקציה
(החיפוש כולל את מזהה Pupil Cloud), מחליטים איזו הפניה נכונה, ומתקנים או מוחקים
את המזהה בהפניה השנייה מכרטיס הנבדק. **אין למחוק או למזג רשומות.** לאחר מכן
מריצים שוב את הבדיקה עד שאין שורות עם `true`.

### 13.2 הרצת 0006

1. מעתיקים את `supabase/migrations/0006_unique_pupil_recording_ids.sql`.
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. הקובץ רץ כטרנזקציה אחת.
3. אם מופיעה השגיאה `could not create unique index` (קוד `23505`), נותרה
   כפילות: דבר לא השתנה. חוזרים ל-13.1.
4. ממשיכים לסעיף 14, ורק אחריו מריצים שוב את בדיקות האבטחה (סעיף 8).

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

> אם לאחר ההרצה שמירה של הפניה להקלטה נכשלת בהודעה "רשומה עם קוד זהה או עם
> מזהה Pupil Cloud זהה כבר קיימת במחקר", מזהה ה-Pupil Cloud כבר משויך להפניה
> פעילה אחרת. זו ההתנהגות הרצויה.

### 13.3 פונקציית בדיקת החיבור

התקנת הפונקציה `pupil-connection-test` והגדרת הסודות מתוארות בנפרד, בעברית:
[`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md). אין להזין את
אסימון Pupil Cloud ואין להפעיל את השילוב לפני אישור בדיקת האבטחה והאתיקה.

## 14. מועד ההקלטה וסיווג ידני לתנאי (שלב 10A)

בשלב 10A הקלטות מסונכרנות מ-Pupil Cloud ומשויכות קודם לנבדק/ת ולמפגש, **ללא**
ספר ושפה ("ממתינה לסיווג ספר"). הסיווג לתנאי ניסוי נעשה אחר כך, ידנית, בעמוד
**הקלטות**. `0007_recording_start_and_classification.sql`:

- מוסיף לטבלה `recordings` את העמודה `recorded_at` – מועד תחילת ההקלטה כפי
  שדווח ב-Pupil Cloud (`NULL` כשאינו ידוע). המועד נרשם ביצירת ההפניה ואינו
  משתנה אחר כך.
- מעדכן את `save_study_changes` (אותה חתימה ואותו מודל אבטחה כמו ב-0004): יצירת
  הקלטה כותבת גם את המועד, ועדכון הקלטה כותב גם את התנאי – וחייב לציין אותו
  במפורש (`NULL` הוא ערך תקין: "ממתינה לסיווג"). מפתח זר מורכב מבטיח שהתנאי שייך
  לאותו מפגש של ההקלטה, כך שאי אפשר להעביר הקלטה למפגש אחר או למחקר אחר.

הקובץ אינו יוצר טבלאות, כללי גישה או הרשאות, ואינו משנה רשומות קיימות.

> **סדר חשוב:** מריצים את 0007 **לפני** פרסום גרסת 10A של האפליקציה ולפני פריסת
> פונקציות הגילוי והסנכרון. גרסת 10A קוראת את העמודה `recorded_at`; בלעדיה
> נתוני המחקר לא ייטענו ("לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים").

1. ב-GitHub פותחים את `supabase/migrations/0007_recording_start_and_classification.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. הקובץ רץ כטרנזקציה אחת.
3. בדיקה (קריאה בלבד):

   ```sql
   select
     exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'recordings'
               and column_name = 'recorded_at') as recorded_at_column,
     (select prosecdef from pg_proc
       where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
   ```

   התוצאה הצפויה: `recorded_at_column = true`, `security_definer = false`.
4. בדיקות האבטחה (סעיף 8) בגרסה הנוכחית מניחות גם את 0008 ואת 0009; מריצים
   אותן לאחר סעיף 16.

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

פריסת הפונקציות `pupil-discover-recordings` ו-`pupil-sync-recordings`, בדיקת
הגילוי והסנכרון ושינוי סיווג המחקר מתוארים בעברית ב-
[`pupil-recording-sync-setup.md`](pupil-recording-sync-setup.md).

## 15. קידוד דפדוף (שלב 11, H3)

> **סטטוס:** הקובץ פותח ונבדק על נתונים סינתטיים ועל PostgreSQL מקומי. לפי דיווח
> בעל הפרויקט, הוא הורץ בפרויקט Supabase ב-19 בדצמבר 2026. הוא אינו משנה את
> סיווג המחקר ואינו מחייב חיבור ל-Pupil Cloud.

`0008_page_turn_coding.sql` מוסיף את הקידוד הגולמי של השערה H3: כיוון הדפדוף
העצמאי הראשון של הילד/ה בספר הכתב המומצא, מנקודת המבט של הילד/ה. הקובץ:

- יוצר את הטבלה `page_turn_codings`, עם Row Level Security, כללי גישה (קריאה לכל
  חברי המחקר, יצירה ועדכון לחוקרים ולמנהלים), הרשאות `SELECT`/`INSERT`/`UPDATE`
  בלבד, ללא מחיקה וללא גישה אנונימית, ותיעוד ביומן הביקורת.
- מוודא שהקידוד שייך לתנאי הכתב המומצא, ושההקלטה (אם צוינה) שייכת לאותו מפגש.
- מונע שינוי של התנאי ושל גרסת הקידוד לאחר היצירה. העברה לארכיון – למנהלים
  בלבד, כמו בשאר הרשומות.
- מעדכן את `save_study_changes` (אותה חתימה ואותו מודל אבטחה) כך שתקבל קידודי
  דפדוף.

הקובץ אינו משנה רשומות קיימות ואינו שומר ערך נגזר: `hebrew_consistent` מחושב
באפליקציה לפי גרסת הקידוד.

> **סדר חשוב:** מריצים את 0008 **לפני** שימוש בגרסה מוגדרת (מחוברת למסד) של
> שלב 11. גרסה זו קוראת את הטבלה `page_turn_codings`; בלעדיה נתוני המחקר לא
> ייטענו, גם באתר המפורסם כשהוא מחובר למסד.

1. ב-GitHub פותחים את `supabase/migrations/0008_page_turn_coding.sql` ומעתיקים
   אותו (**Copy raw file**).
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. הקובץ רץ כטרנזקציה אחת.
3. בדיקה (קריאה בלבד):

   ```sql
   select
     (select relrowsecurity from pg_class
       where oid = 'public.page_turn_codings'::regclass) as rls_enabled,
     has_table_privilege('anon', 'public.page_turn_codings', 'select') as anon_can_read,
     (select prosecdef from pg_proc
       where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
   ```

   התוצאה הצפויה: `rls_enabled = true`, `anon_can_read = false`,
   `security_definer = false`.
4. בדיקות האבטחה (סעיף 8) בגרסה הנוכחית מניחות גם את 0009 ואת 0010; מריצים
   אותן לאחר סעיף 17.

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

## 16. סקירת הסיווג של הקלטות (שלב 10B.1)

> **סטטוס:** הקובץ פותח ונבדק על נתונים סינתטיים ועל PostgreSQL מקומי (בהתקנה
> מקובצי ה-migrations, בהתקנה מ-`setup.sql` ועם נתונים קיימים). לפי דיווח בעל
> הפרויקט מ-20 בדצמבר 2026, הוא הורץ בפרויקט Supabase. תוצאות שאילתת האימות
> שבהמשך לא דווחו.

בשלב 10B.1 הצוות מסווג את קטעי ההקלטה אחרי המפגש, בצפייה בווידאו, בלשונית
**ממתינות לסיווג** בעמוד **הקלטות**. `0009_recording_classification_review.sql`:

- מוסיף לטבלה `recordings` שלוש עמודות: `classification_status` (תוצאת הסקירה:
  `pending` – ממתינה, ברירת המחדל; `verified` – סווגה ואומתה; `test_clip` – קטע
  בדיקה; `cannot_determine` – לא ניתן לקבוע), `observed_story_id` (הסיפור שנראה
  בקטע; ריק בספר בכתב המומצא) ו-`observed_printed_language` (שפת ההדפסה שנראתה).
- מוסיף ארבעה אילוצים: ערכים מותרים, סיפור מאותו מחקר, והתאמה בין התוצאה לשדות
  (קטע מאומת משויך לתנאי ומתעד שפה; קטע ממתין אינו מתעד תצפית; קטע בדיקה וקטע
  שאי אפשר לקבוע אינם משויכים לתנאי).
- מעדכן את `save_study_changes` (אותה חתימה ואותו מודל אבטחה): הסקירה, התצפית,
  השיוך לתנאי ודגלי האיכות נשמרים בעדכון אחד עם בדיקת גרסה. עדכון שאינו מציין את
  הסקירה (גרסה קודמת של האפליקציה) משאיר אותה כפי שהיא, והקלטה חדשה שנוצרת בלי
  סקירה (פונקציית הסנכרון הקיימת) נשמרת כממתינה.

הקובץ אינו יוצר טבלאות, כללי גישה או הרשאות, **ואינו משנה ערכים קיימים**: כל
הקלטה קיימת מסומנת "ממתינה לסיווג". הקלטה שסווגה לתנאי בשלב 10A שומרת את השיוך
שלה, ומוצגת בתור כקטע שטרם אומת בצפייה. אין צורך בשאילתת בדיקה מקדימה ואין צורך
לפרוס מחדש את פונקציות ה-Edge.

> **סדר חשוב:** מריצים את 0009 **לפני** פרסום גרסה מוגדרת (מחוברת למסד) של שלב
> 10B.1. גרסה זו קוראת את העמודות החדשות; בלעדיהן נתוני המחקר לא ייטענו ("לא ניתן
> היה לטעון את נתוני המחקר ממסד הנתונים"). גרסה קודמת של האפליקציה ממשיכה לעבוד
> אחרי הרצת 0009.

1. ב-GitHub פותחים את `supabase/migrations/0009_recording_classification_review.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. הקובץ רץ כטרנזקציה אחת.
3. בדיקה (קריאה בלבד):

   ```sql
   select
     (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'recordings'
         and column_name in ('classification_status', 'observed_story_id',
                             'observed_printed_language')) as new_columns,
     (select count(*) from public.recordings
       where classification_status <> 'pending') as reviewed_recordings,
     (select prosecdef from pg_proc
       where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
   ```

   התוצאה הצפויה: `new_columns = 3`, `reviewed_recordings = 0` (מיד אחרי ההרצה),
   `security_definer = false`.
4. בדיקות האבטחה (סעיף 8) בגרסה הנוכחית מניחות גם את 0010; מריצים אותן לאחר
   סעיף 17.
5. בדיקת הקבלה של הממשק: [`acceptance-phase10b1.md`](acceptance-phase10b1.md).

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

## 17. תצפיות דפדוף והכרעת H3 (שלב 10C)

> **סטטוס:** הקובץ פותח ונבדק על נתונים סינתטיים ועל PostgreSQL מקומי בלבד (303
> בדיקות אבטחה, בהתקנה מקובצי ה-migrations, בהתקנה מ-`setup.sql` ועם נתונים
> קיימים). לפי דיווח בעל הפרויקט מ-20 בדצמבר 2026, הוא הורץ בפרויקט Supabase אחרי
> 0009 (סעיף 16). תוצאות השאילתה המקדימה, שאילתת האימות ובדיקות האבטחה בפרויקט לא
> דווחו.

בשלב 10C תצפית הדפדוף של השערה H3 נרשמת בזמן הצפייה בקטע, בתור הסיווג בעמוד
**הקלטות**, וההחלטה איזו תצפית נכנסת לניתוח מתקבלת בלשונית **הכרעת H3**.
`0010_h3_observations_and_decisions.sql`:

- מוסיף לטבלה `page_turn_codings` שלוש עמודות: `start_captured` (האם הקטע מתעד את
  תחילת ההצגה של הספר), `assistance` (מי הפך/ה את הדף: עצמאי, בסיוע, לא ניתן
  לקבוע) ו-`reviewed_at` (מועד הסקירה, נקבע במסד בכל יצירה ובכל שינוי של התצפית).
- מגדיר את גרסת הקידוד 2: הכיוון הוא התנועה הפיזית של הגיליון מנקודת המבט של
  הילד/ה בלבד, והסיוע נרשם בעמודה נפרדת. מגרסה 2 המסד מקבל תצפית רק בשם החבר/ה
  המחובר/ת, ורק הסוקר/ת שרשם/ה תצפית יכול/ה לתקן אותה. קידודים בגרסה 1 (שלב 11)
  נשמרים כפי שהם.
- יוצר את הטבלה `h3_decisions`: לכל ילד/ה הכרעה פעילה אחת לכל היותר – אישור של
  תצפית אחת כתצפית הפרוטוקול, או החרגה מ-H3, עם קוד נימוק. המכריע/ה הוא/היא
  המשתמש/ת המחובר/ת, והמועד נקבע במסד. הטבלה כוללת Row Level Security, כללי גישה
  (קריאה לכל חברי המחקר, יצירה ועדכון לחוקרים ולמנהלים, העברה לארכיון למנהלים
  בלבד), הרשאות `SELECT`/`INSERT`/`UPDATE` בלבד, ללא מחיקה וללא גישה אנונימית,
  ותיעוד ביומן הביקורת (שמות עמודות בלבד).
- מוודא שתצפית שאושרה שייכת לאותו/ה ילד/ה, לתנאי הכתב המומצא, ואינה בארכיון.
- מעדכן את `save_study_changes` (אותה חתימה ואותו מודל אבטחה) כך שתקבל את השדות
  החדשים ואת ההכרעות.

הקובץ **אינו משנה רשומות קיימות** ואינו שומר ערך נגזר: `hebrew_consistent`
והזכאות לניתוח מחושבים באפליקציה. לקידודים קיימים `reviewed_at` נשאר ריק.

> **סדר חשוב:** מריצים את 0010 **לפני** פרסום גרסה מוגדרת (מחוברת למסד) של שלב
> 10C. גרסה זו קוראת את העמודות ואת הטבלה החדשות; בלעדיהן נתוני המחקר לא ייטענו.
> גרסה קודמת של האפליקציה ממשיכה לקרוא את הנתונים אחרי הרצת 0010.

### 17.1 בדיקה מקדימה (קריאה בלבד)

1. ב-GitHub פותחים את `supabase/preflight/0010_page_turn_coding_versions.sql`
   ומעתיקים אותו.
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. השאילתה היא `select` אחת ואינה
   משנה דבר.
3. התוצאה הצפויה: **אין שורות**. שורה ברשימה היא קידוד בגרסה שאינה 1, שאין לו
   ערכי תחילת הצגה וסיוע. במקרה כזה **לא מריצים** את 0010, לא מוחקים ולא משנים את
   השורה, ופונים לצוות הפיתוח עם מזהי השורות בלבד.

### 17.2 הרצת 0010

1. ב-GitHub פותחים את `supabase/migrations/0010_h3_observations_and_decisions.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-**SQL Editor**: שאילתה חדשה, הדבקה, **Run**. הקובץ רץ כטרנזקציה אחת: אם
   משהו נכשל, דבר לא משתנה.
3. בדיקה (קריאה בלבד):

   ```sql
   select
     (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'page_turn_codings'
         and column_name in ('start_captured', 'assistance', 'reviewed_at')) as new_columns,
     (select relrowsecurity from pg_class
       where oid = 'public.h3_decisions'::regclass) as decisions_rls_enabled,
     has_table_privilege('anon', 'public.h3_decisions', 'select') as anon_can_read,
     has_table_privilege('authenticated', 'public.h3_decisions', 'delete') as can_delete,
     (select count(*) from public.h3_decisions) as decisions,
     (select prosecdef from pg_proc
       where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
   ```

   התוצאה הצפויה: `new_columns = 3`, `decisions_rls_enabled = true`,
   `anon_can_read = false`, `can_delete = false`, `decisions = 0` (מיד אחרי ההרצה),
   `security_definer = false`.
4. מריצים את בדיקות האבטחה (סעיף 8): 303 בדיקות, כולן `PASS`, כולל הקבוצה
   "14. H3 observations and decisions (0010)".
5. בדיקת הקבלה של הממשק: [`acceptance-phase10c.md`](acceptance-phase10c.md).

### 17.3 קוד חוקר/ת לכל מי שרושם/ת תצפית או הכרעה

תצפית והכרעה נרשמות בשם החבר/ה המחובר/ת, לפי קוד החוקר/ת שלו/ה. חבר/ה שבשורת
החברות שלו/ה אין `researcher_code` יראה/תראה את הנתונים, אבל לא יוכל/תוכל לרשום
תצפית או הכרעה. הקוד נקבע בשורת `study_members` (ראו "הוספת חברי צוות" בהמשך).

בפרויקט חדש, `setup.sql` כבר כולל את הקובץ הזה ואין להריצו בנפרד.

## לאחר ההתקנה

### הוספת חברי צוות

ניהול משתמשים מתוך האפליקציה אינו קיים בגרסה זו. חברי צוות מתווספים מה-SQL Editor:

1. יוצרים את המשתמש כמו בשלב 6 ומעתיקים את ה-User UID שלו.
2. מריצים, לאחר החלפת שלושת הערכים:

   ```sql
   insert into public.study_members (study_id, user_id, role, researcher_code)
   select s.id, '<USER_UUID>'::uuid, 'researcher', 'RA-01'
   from public.studies as s
   where s.name = 'Daniel Test';
   ```

   התפקיד (`role`) הוא `admin`, `researcher` או `viewer`. קוד החוקר ייחודי בתוך
   המחקר ואינו שם.

השעיית חבר צוות (הגישה נחסמת מיד, הרשומות שיצר נשמרות):

```sql
update public.study_members as m
set status = 'suspended'
from public.studies as s
where s.id = m.study_id
  and s.name = 'Daniel Test'
  and m.user_id = '<USER_UUID>'::uuid;
```

חברות אינה נמחקת, אלא מושעית. כל שינוי כזה נרשם ביומן הביקורת.

### צפייה ביומן הביקורת

```sql
select occurred_at, actor_id, actor_db_role, action, entity_type, record_id, changed_columns
from public.audit_log
order by occurred_at desc
limit 50;
```

היומן מציג מי שינה, מתי, איזו רשומה ואילו עמודות – ללא ערכי הנתונים עצמם.
לא ניתן לעדכן או למחוק רשומות ביומן.

### מה אסור לעשות

- להזין נתוני מחקר אמיתיים או פרטים מזהים של נבדקים.
- להשתמש במפתח הסודי (`sb_secret_…`, או המפתח הישן `service_role`) בדפדפן,
  באפליקציה, במשתנה ב-GitHub או בקוד שנשמר ב-GitHub. המפתח עוקף את כל כללי הגישה.
  המפתחות מוצגים תחת **Settings** ← **API Keys**; האפליקציה זקוקה למפתח הציבורי
  (Publishable) בלבד.
- להוסיף את הסכמה `private` ל-Exposed schemas.
- לכבות Row Level Security בטבלה, או להוסיף policy מממשק הטבלאות ללא בדיקה.
- למחוק רשומות מחקר מה-SQL Editor. רשומות מועברות לארכיון.
- לערוך את `setup.sql` או migration שכבר הורץ. שינוי במבנה נעשה ב-migration חדש.

### תקלות נפוצות

| תופעה | הסבר ופעולה |
| ----- | ----------- |
| `already exists` בהרצת `setup.sql` | ההתקנה כבר בוצעה. אין להריץ שוב; ממשיכים לסעיף 4 |
| `relation "public.studies" does not exist` | `setup.sql` לא הורץ או נכשל. חוזרים לסעיף 3 |
| שגיאה בעת יצירת משתמש (`Database error`) | בודקים את `profile_trigger` בסעיף 4.1 ומעבירים את ההודעה למפתח |
| שורת הסיכום בבדיקות מציגה `The tests could not run` | ההודעה כוללת את הסיבה; לרוב ההתקנה לא הושלמה |
| בבדיקות מופיע `SKIP` | התפקיד שמריץ את ה-SQL Editor אינו יכול לפעול בשם תפקידי ה-API; מעבירים את השורות למפתח |
| ה-build נכשל עם `Supabase configuration is invalid` | אחד המשתנים חסר או שגוי (סעיף 10.2). ההודעה מפרטת את הבעיה בלי להציג את הערך |
| באתר מוצג "הגדרות החיבור למסד הנתונים שגויות" | כנ"ל; מתקנים את המשתנים ומפעילים מחדש |
| הכניסה נכשלת תמיד, גם עם סיסמה נכונה | המשתמש לא אושר (**Auto confirm user?**), או שהכתובת שגויה. ההודעה כללית במכוון |
| "אין הרשאת גישה למחקר" למשתמש שאמור לקבל גישה | אין לו שורה ב-`study_members` עם `status = 'active'` במחקר |
| "מסד הנתונים אינו מוכן עדיין לשמירה" בעת שמירה | `0004_transactional_writes.sql` לא הורץ (סעיף 11.1) |
| שמירת בקרת איכות עם דגל חדש נכשלת | `0005_recording_quality_flags.sql` לא הורץ (סעיף 12) |
| `0006` נכשל ב-`could not create unique index` | קיימת כפילות של מזהה Pupil Cloud; דבר לא השתנה. סעיף 13.1 |
| "לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים" אחרי עדכון האפליקציה לשלב 10A | `0007_recording_start_and_classification.sql` לא הורץ (סעיף 14) |
| בדיקות 1100–1112 נכשלות בסעיף 8 | כנ"ל |
| "לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים" אחרי עדכון האפליקציה לשלב 10B.1 | `0009_recording_classification_review.sql` לא הורץ (סעיף 16) |
| בדיקות 1300–1318 נכשלות בסעיף 8 | כנ"ל |
| "לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים" אחרי עדכון האפליקציה לשלב 10C | `0010_h3_observations_and_decisions.sql` לא הורץ (סעיף 17) |
| `0010` נכשל ב-`page_turn_codings_observation_complete` | קיים קידוד בגרסה שאינה 1; דבר לא השתנה. סעיף 17.1 |
| "התפקיד שלך במחקר אינו מתיר פעולה זו" בשמירת תצפית או הכרעה | לחברות אין קוד חוקר/ת, או שנעשה ניסיון לתקן תצפית של סוקר/ת אחר/ת (סעיף 17) |
| "התפקיד שלך במחקר אינו מתיר פעולה זו" | התפקיד בשורת החברות אינו מתיר את הפעולה, או שהמחקר בארכיון |

### מה לא נכלל בשלב זה

- ייצוא, גיבוי ושחזור של נתוני המסד מתוך האפליקציה, וביטול (undo) של שמירה.
- העברה לארכיון של משימות, מפגשים ושאלונים מתוך האפליקציה (המסד תומך בכך למנהלים).
- ניהול משתמשים, הזמנות ואיפוס סיסמה מתוך האפליקציה.
- גיבויים, שחזור ומדיניות שמירת נתונים – באחריות הצוות, לצד העבודה בנתונים
  אמיתיים במחקר שמסווג `study`.
- ייבוא הקלטות אמיתיות מ-Pupil Cloud למחקר שמסווג כסינתטי: חסום בשרת ובממשק.
  הגילוי (קריאה בלבד) פועל; הייבוא נפתח רק אחרי שהצוות משנה את סיווג המחקר
  ([`pupil-recording-sync-setup.md`](pupil-recording-sync-setup.md), סעיף ח).
- הורדה או הזרמה של וידאו, נתוני מבט או פיקסציות מ-Pupil Cloud. בשלב 10B.1 אפשר
  לצפות רק בקובץ וידאו שנבחר מהמכשיר, והוא אינו מועלה ואינו נשמר. צפייה מרחוק
  נבחנת ב-[`phase-10b2-remote-playback.md`](phase-10b2-remote-playback.md).

## מקורות

ההנחיות נבדקו מול התיעוד הרשמי של Supabase (18 בדצמבר 2026):

- Row Level Security: <https://supabase.com/docs/guides/database/postgres/row-level-security>
- אבטחת ה-Data API והרשאות ברירת המחדל: <https://supabase.com/docs/guides/api/securing-your-api>
- שינוי ברירת המחדל של חשיפת טבלאות (אפריל 2026):
  <https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically>
- בדיקת Row Level Security: <https://supabase.com/docs/guides/database/postgres/testing-row-level-security>
- טריגר על `auth.users`: <https://supabase.com/docs/guides/auth/managing-user-data>
- התחברות אנונימית והרשאות: <https://supabase.com/docs/guides/auth/auth-anonymous/access-control>
- מפתחות API: <https://supabase.com/docs/guides/getting-started/api-keys>
- הגדרות אימות: <https://supabase.com/docs/guides/auth/general-configuration>
- Advisors: <https://supabase.com/docs/guides/observability/advisors>

שמות הכפתורים במסך יצירת המשתמש, בטופס יצירת הפרויקט ובחלון האזהרה של ה-SQL Editor
אינם מתועדים; הם נלקחו מקוד המקור הפתוח של הממשק (`supabase/supabase`) ועשויים
להשתנות.
