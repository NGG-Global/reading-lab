# מדריך פריסה – מדידה לפי AOI מקומי (שלב 18B)

המדריך מתאר את העדכון של מסד הנתונים ושל האפליקציה. כל הפעולות מתבצעות בדפדפן.
**דבר אינו נפרס אוטומטית.**

> **סטטוס:** הפיתוח נבדק על נתונים סינתטיים ועל PostgreSQL מקומי בלבד. לפי
> דיווח בעל הפרויקט מ-23 בדצמבר 2026, 0014 הורץ ואומת בפרויקט Supabase, והאפליקציה
> פורסמה באותו יום. המדידה טרם נבדקה על ייצוא אמיתי של Pupil Cloud, ולכן אין להשתמש
> בערכיה למחקר.

## מה נדרש ומה לא

| נושא | נדרש? |
| ---- | ----- |
| מיגרציה `0014_local_aoi_measurement_source.sql` | **כן**, לפני פרסום האפליקציה |
| שאילתה מקדימה | לא. הקובץ אינו משנה ערך קיים; ריצות והחלטות קיימות מסומנות `pupil_aoi` |
| Edge Functions או סודות | לא. אין שינוי |
| גרסה חדשה של האפליקציה | כן, לאחר סקירה ומיזוג בהוראה מפורשת |
| הפעלת מתג הייצוא של המחקר | לא. המתג נשאר כפי שהוא |

**תנאי מוקדם:** 0001–0013 הורצו.

## סדר הפעולות

1. מתאמים עם הצוות הפסקה קצרה בעבודה על ריצות ניתוח.
2. מריצים את 0014 (סעיף א) ומאמתים (סעיף ב).
3. ממזגים ומפרסמים את האפליקציה, בהוראה מפורשת.
4. כל המשתמשים טוענים את העמוד מחדש.

> **מה קורה בין שלב 2 לשלב 3:** הגרסה הקודמת של האפליקציה ממשיכה לטעון את המחקר
> ולשמור נתונים אחרים, אבל **יצירת ריצת ניתוח ושמירת החלטה חדשה על מקטע נדחות**, כי
> המסד דורש כעת לציין את מקור המדידה. בסדר ההפוך המצב חמור יותר: הגרסה החדשה אינה
> יכולה לטעון את המחקר בלי 0014.

## א. הרצת 0014

1. ב-GitHub, בענף שאושר, פותחים את
   `supabase/migrations/0014_local_aoi_measurement_source.sql` ומעתיקים אותו
   (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: אין לתקן את הקובץ ואין
   להמשיך לשלב הבא.

בפרויקט חדש `setup.sql` כבר כולל את הקובץ, ואין להריצו בנפרד.

## ב. שאילתות אימות (קריאה בלבד)

### ב.1 הטבלאות, ההרשאות והטריגרים

```sql
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  (select count(*) from pg_policies as p
    where p.schemaname = 'public' and p.tablename = c.relname) as policies,
  (select count(*) from pg_trigger as t
    where t.tgrelid = c.oid and not t.tgisinternal) as triggers,
  has_table_privilege('anon', c.oid, 'select') as anon_can_read,
  has_table_privilege('authenticated', c.oid, 'insert') as can_insert,
  (has_table_privilege('authenticated', c.oid, 'delete')
    or has_table_privilege('authenticated', c.oid, 'truncate')) as can_delete
from pg_class as c
where c.oid in (
  'public.analysis_coordinate_verifications'::regclass,
  'public.analysis_section_review_history'::regclass)
order by c.relname;
```

| table_name | rls_enabled | policies | triggers | anon_can_read | can_insert | can_delete |
| ---------- | ----------- | -------- | -------- | ------------- | ---------- | ---------- |
| `analysis_coordinate_verifications` | true | 3 | 4 | false | true | false |
| `analysis_section_review_history` | true | 1 | 2 | false | false | false |

### ב.2 מקור המדידה חובה, וללא ברירת מחדל

```sql
select table_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and column_name = 'measurement_source'
  and table_name in ('analysis_runs', 'analysis_section_reviews')
order by table_name;
```

הצפוי: שתי שורות, `is_nullable = NO`, ו-`column_default` ריק.

### ב.3 הריצות הקיימות לא השתנו

```sql
select
  (select count(*) from public.analysis_runs where measurement_source <> 'pupil_aoi') as local_runs,
  (select count(*) from public.analysis_section_reviews where measurement_source <> 'pupil_aoi') as local_reviews,
  (select count(*) from public.analysis_coordinate_verifications) as verifications,
  (select count(*) from public.analysis_section_review_history) as history_rows,
  (select prosecdef from pg_proc
    where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
```

הצפוי מיד אחרי ההרצה: `0`, `0`, `0`, `0`, `false`.

### ב.4 בדיקות האבטחה

מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md),
סעיף 8. הצפוי: 512 בדיקות, כולן `PASS`, כולל הקבוצה "18. Local AOI measurement (0014)"
(1800–1852). הבדיקות מבוטלות בסופן ואינן משאירות רשומות.

## ג. בדיקה ראשונה באפליקציה

1. נכנסים כחוקר/ת, ופותחים את **הכנה לניתוח**.
2. בכרטיס "ריצת ניתוח שמורה" מוצג מקור המדידה, ואין בחירה מראש ביצירת ריצה.
3. ריצות קיימות מסומנות "AOI של Pupil Cloud", והערכים שלהן לא השתנו.
4. ממשיכים לפי [`acceptance-phase18b.md`](acceptance-phase18b.md). חלק 1 נעשה בגרסת
   ההדגמה בלבד.

**אין להפיק ערכים מחקריים מריצה מקומית לפני השלמת חלק 3 של רשימת הקבלה.**

## ד. חזרה לאחור

- אין להסיר עמודות או טבלאות ואין למחוק רשומות.
- אם נמצאה בעיה באפליקציה, מפרסמים תיקון. חזרה לגרסה קודמת אפשרית לקריאה, אבל היא לא
  תאפשר ליצור ריצות או לשמור החלטות חדשות על מקטעים.
- ריצה מקומית שגויה מועברת לארכיון. ההחלטות וההיסטוריה שלה נשמרות.
