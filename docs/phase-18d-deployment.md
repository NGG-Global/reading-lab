# מדריך פריסה – משיכת נתוני מחקר מ-Pupil Cloud (שלב 18D)

כל הפעולות מתבצעות בדפדפן. **דבר אינו נפרס אוטומטית, ושום נתון אינו נמשך בלי פעולה
מפורשת של חוקר/ת.** שום פעולה במדריך אינה משנה או מוחקת דבר ב-Pupil Cloud.

> **סטטוס (25 בדצמבר 2026):** הפיתוח נבדק על נתונים סינתטיים, תשובות מדומות ו-PostgreSQL
> מקומי בלבד. לפי דיווח בעל הפרויקט, 0016 הורצה בפרויקט; תוצאות שאילתת האימות לא דווחו.
> האפליקציה מוזגה ופורסמה ב-24 בדצמבר. לפי דיווח מ-26 בדצמבר 2026, שלוש
> הפונקציות נפרסו. **תוצאות בדיקת הקבלה לא דווחו, ולא דווח על ניסיון של כתובת כלשהי בחשבון אמיתי.**
> מה זמין באמת יתברר בבדיקת הקבלה ([`acceptance-phase18d.md`](acceptance-phase18d.md)).

## מה נדרש ומה לא

| נושא | נדרש? |
| ---- | ----- |
| מיגרציה `0016_research_data_acquisition.sql` | **כן** |
| שלוש פונקציות: `pupil-recording-assets`, `pupil-import-research-data`, `pupil-enrichment-import` | **כן** |
| סוד חדש `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` | רק לייבוא העשרות מהענן. בלעדיו הגישה כבויה |
| מתגי האחסון של 18C | כן, לכל קטגוריה בנפרד: `eye_tracking_storage_enabled` לנתוני הקלטה, `enrichment_storage_enabled` להעשרות |
| פריסה מחדש של ארבע הפונקציות הקיימות | לא |
| דליים, משתנים ב-GitHub, מדיניות תוכן (CSP) | לא. אין שינוי |
| שדרוג תכנית ב-Supabase | לא מתבצע. ראו "מגבלות" |
| גרסה חדשה של האפליקציה | כן, לאחר סקירה ומיזוג בהוראה מפורשת |

**תנאי מוקדם:** 0001–0015 הורצו, בדיקת החיבור ל-Pupil Cloud הצליחה, וחלק 2 של
[`acceptance-phase18c.md`](acceptance-phase18c.md) (הרשאות Storage החי) עבר. בלי הבדיקה
האחרונה אין להפעיל את מתגי האחסון במחקר האמיתי.

## סדר הפעולות

1. מריצים את 0016 ומאמתים (סעיפים א–ב).
2. פורסים את שלוש הפונקציות ובודקים דחייה ללא התחברות (סעיפים ג–ד).
3. ממזגים ומפרסמים את האפליקציה, בהוראה מפורשת.
4. מושכים נתונים גולמיים של **הקלטה אחת** ועוברים על רשימת הקבלה.
5. רק אם יש צורך בהעשרות מהענן: מפעילים את הגישה הניסיונית (סעיף ה) ובודקים העשרה אחת.

**פער בין השלבים אינו משבית את האתר:**

- הגרסה החדשה נטענת גם בלי 0016. עד להרצתו נשמרים מהקלטה קיבועים ומבט גולמיים בלבד, ואין
  יומן משיכות.
- הגרסה החדשה נטענת גם בלי הפונקציות. המשיכה מציגה שהשירות אינו זמין.
- הגרסה הקודמת (18C) ממשיכה לפעול אחרי 0016, אבל **אחרי שנשמר קובץ מסוג חדש** (אירועים,
  מצמוצים, סקאדות או זמני פריימים) מרכז הקבצים שלה לא יצליח לקרוא את הרשימה. לכן אין
  לחזור לגרסה הקודמת אחרי שהחלה משיכה.

## א. הרצת 0016

1. ב-GitHub, בענף שאושר, פותחים את `supabase/migrations/0016_research_data_acquisition.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: אין לתקן את הקובץ ואין להמשיך.

אין שאילתה מקדימה: האילוצים המעודכנים מקבלים כל ערך שהיה תקין קודם. בפרויקט חדש
`setup.sql` כבר כולל את הקובץ, ואין להריצו בנפרד.

## ב. שאילתת אימות (קריאה בלבד)

```sql
select
  c.relrowsecurity as rls_enabled,
  (select count(*) from pg_policies as p
    where p.schemaname = 'public' and p.tablename = 'research_acquisitions') as policies,
  has_table_privilege('anon', c.oid, 'select') as anon_can_read,
  has_table_privilege('authenticated', c.oid, 'insert') as can_insert,
  has_table_privilege('authenticated', c.oid, 'update') as can_update,
  has_table_privilege('authenticated', c.oid, 'delete') as can_delete,
  (select count(*) from public.research_acquisitions) as acquisitions,
  (select pg_get_constraintdef(k.oid) like '%scene_timestamps%' from pg_constraint as k
    where k.conname = 'research_files_kind_valid') as new_kinds
from pg_class as c
where c.oid = 'public.research_acquisitions'::regclass;
```

| rls_enabled | policies | anon_can_read | can_insert | can_update | can_delete | acquisitions | new_kinds |
| ----------- | -------- | ------------- | ---------- | ---------- | ---------- | ------------ | --------- |
| true | 2 | false | true | false | false | 0 | true |

לאחר מכן מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md),
סעיף 8. הקובץ הנוכחי מניח גם את 0017 ([`phase-18e-deployment.md`](phase-18e-deployment.md)),
ולכן מריצים אותו אחריה. הצפוי: 645 בדיקות, כולן `PASS` (899 בקובץ הנוכחי, שמניח גם את 0018 עד 0022), כולל הקבוצה של 0016 (2000–2028).

## ג. פריסת שלוש הפונקציות

לכל אחת בנפרד:

| שם הפונקציה, בדיוק | הקובץ להעתקה | תפקיד |
| ------------------ | ------------ | ----- |
| `pupil-recording-assets` | `supabase/dashboard/pupil-recording-assets.ts` | בדיקה אילו נתונים זמינים, בלי הורדה |
| `pupil-import-research-data` | `supabase/dashboard/pupil-import-research-data.ts` | העברת ייצוא של הקלטה אחת, בלי וידאו |
| `pupil-enrichment-import` | `supabase/dashboard/pupil-enrichment-import.ts` | רשימת העשרות והעברת ייצוא של העשרה אחת |

1. ב-GitHub, בענף שאושר, פותחים את הקובץ ומעתיקים את **כולו** (**Copy raw file**).
2. ב-Supabase: **Edge Functions** ← **Deploy a new function** ← **Via Editor**.
3. מוחקים את קוד הדוגמה, מדביקים, מזינים את השם ולוחצים **Deploy function**.
4. בהגדרות הפונקציה מוודאים ש-**Verify JWT** **פעיל**.

הפונקציות משתמשות בחמשת הסודות הקיימים. אין להוסיף `service_role` או מפתח סודי של Supabase.
מומלץ שהאסימון יהיה של חשבון **Viewer** ב-Pupil Cloud.

## ד. בדיקת דחייה ללא משתמש מחובר

בכל אחת מהפונקציות: **Test**, ‏`POST`, המפתח הציבורי בלבד, וגוף הבקשה המתאים:

```json
{ "studyId": "00000000-0000-0000-0000-000000000000", "recordingIds": ["00000000-0000-0000-0000-000000000000"] }
```

```json
{ "studyId": "00000000-0000-0000-0000-000000000000", "recordingId": "00000000-0000-0000-0000-000000000000" }
```

```json
{ "studyId": "00000000-0000-0000-0000-000000000000", "action": "list" }
```

התוצאה הצפויה: `401`. **בכל תוצאה אחרת עוצרים.**

## ה. הפעלת הגישה הניסיונית להעשרות (רשות)

הכתובות של רשימת ההעשרות ושל ייצוא ההעשרה מופיעות בקוד דוגמה רשמי של Pupil Labs, **לא
במפרט ה-API**. הן עלולות להשתנות בלי הודעה, ולכן אין לבנות עליהן כדרך היחידה.

1. מומלץ לשאול תחילה את Pupil Labs אם מותר להשתמש בהן ([`pupil-cloud-api.md`](pupil-cloud-api.md), סעיף 8.4).
2. ב-Supabase: **Edge Functions** ← **Secrets** ← סוד חדש:
   `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` עם הערך `true` בדיוק.
3. **כיבוי:** מוחקים את הסוד או משנים את ערכו. ייבוא ידני של ZIP ממשיך לפעול תמיד.

## ו. שימוש ראשון

1. **הקלטות** ← פרטי הקלטה ← **נתוני מחקר** ← **בדיקת נתונים זמינים בענן**.
2. **משיכת נתונים**: בודקים את הסיכום ומאשרים. `gaze.csv` אינו מסומן מראש.
3. **העשרות:** **מרכז הקבצים** ← **ייבוא העשרות**: מהענן, או כמה קובצי ZIP או תיקייה מהמכשיר.
4. **לקראת מדידה** ← **צפייה בפיקסציות** או **פתיחה בעמוד הניתוח**. שיוך התמונה, אימות
   הקואורדינטות ואישור המקטעים נשארים פעולות מפורשות.

**פרטיות:** שמות אירועים (`events.csv`) מגיעים כפי שהוזנו ב-Pupil Cloud, ו-`sections.csv`
עלול להכיל שם הקלטה או שם מרכיב/ה. אם הצוות הזין שם של משתתף/ת באחד מהם, אין לשמור את
הקובץ. המערכת אינה מציגה את הערכים האלה ואינה יכולה לזהות שם.

## מגבלות

| מגבלה | ערך | מה עושים |
| ----- | --- | -------- |
| ארכיון שמועבר דרך השרת | עד 200MiB | מורידים ידנית מ-Pupil Cloud ומייבאים מהמכשיר |
| זמן העברה | עד 140 שניות (60 שניות להתחלה) | מנסים שוב, או מייבאים מהמכשיר |
| קובץ במאגר | 50MB (מגבלת הדלי) | קובץ גדול יותר אינו נשמר |
| אחסון בתכנית Free | 1GB, לפי תיעוד Supabase | עוקבים אחר "נפח שבשימוש במאגר" |
| הקלטות במקביל | אחת בכל פעם | התור נמשך כל עוד הלשונית פתוחה |

מגבלות Supabase נקראו ב-23 בדצמבר 2026
([Edge Functions](https://supabase.com/docs/guides/functions/limits),
[מחירים](https://supabase.com/pricing)) ויש לבדוק אותן שוב לפני החלטה.

## מעקב (קריאה בלבד)

```sql
select source_kind, outcome, reason_code, count(*) as pulls,
       pg_size_pretty(sum(archive_bytes)) as downloaded
from public.research_acquisitions
group by source_kind, outcome, reason_code
order by source_kind, outcome, reason_code;
```

## חזרה לאחור

- עצירת כל המשיכות: מוחקים את שלוש הפונקציות, או מכבים את מתגי האחסון. לא נדרש שינוי באתר.
- אין להסיר את הטבלה ואין למחוק רשומות. קבצים שכבר נשמרו נשארים.
- `PUPIL_INTEGRATION_ENABLED` שאינו `true` עוצר **כל** פנייה ל-Pupil Cloud, כולל הסנכרון.
