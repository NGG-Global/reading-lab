# מדריך פריסה – כיסוי נתוני המחקר (שלב 21A)

> **סטטוס (28 בדצמבר 2026):** נבנה ונבדק על נתונים סינתטיים, שערים מדומים ו-PostgreSQL מקומי.
> דבר לא נוסה מול פרויקט Supabase או חשבון Pupil Cloud אמיתיים.
>
> **עדכון (28 בדצמבר 2026):** לפי דיווח בעל/ת הפרויקט, 0020 הורצה, וניתנה הוראה למזג. תוצאות שאילתת
> האימות ובדיקת הקבלה לא דווחו.

| מה נדרש | |
| ------- | --- |
| מיגרציה | `0020_spread_decisions_and_operational_exports.sql`, אחרי 0001–0019 |
| Edge Function | אין פונקציה חדשה. הורדת העשרות מהענן משתמשת ב-`pupil-enrichment-import` הקיימת |
| סודות, מתגים, מאגרי קבצים | אין חדשים |
| מנוי בתשלום | לא נדרש |

הגרסה החדשה נטענת גם בלי 0020. עד להרצתה אי אפשר לרשום החלטה על כפולה או ייצוא תפעולי, והעמוד מסביר זאת.
גרסה קודמת של האתר ממשיכה לפעול אחרי 0020.

## א. הרצת 0020

1. ב-GitHub פותחים את `supabase/migrations/0020_spread_decisions_and_operational_exports.sql` ומעתיקים (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: לא מתקנים את הקובץ, ומדווחים.

אין שאילתה מקדימה, כי שום רשומה קיימת אינה משתנה.

## ב. אימות (קריאה בלבד)

```sql
select
  (select relrowsecurity from pg_class where oid = 'public.spread_decisions'::regclass) as rls_on,
  has_table_privilege('anon', 'public.spread_decisions', 'select') as anon_can_read,
  has_table_privilege('authenticated', 'public.spread_decisions', 'update') as can_update,
  has_table_privilege('authenticated', 'public.spread_decisions', 'delete') as can_delete,
  (select pg_get_constraintdef(oid) like '%Research_Coverage.csv%' from pg_constraint
     where conname = 'analysis_exports_files_valid') as operational_files,
  pg_get_functiondef('public.save_study_changes(uuid, jsonb)'::regprocedure) like '%spread_decision%' as save_function;
```

| rls_on | anon_can_read | can_update | can_delete | operational_files | save_function |
| ------ | ------------- | ---------- | ---------- | ----------------- | ------------- |
| true | false | false | false | true | true |

לאחר מכן מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md), סעיף 8.
הצפוי: 780 בדיקות, כולן `PASS` (899 בקובץ הנוכחי, שמניח גם את 0021 ו-0022), כולל הקבוצה של 0020 (2400–2429).

## ג. פרסום

המיזוג ל-`main` והפרסום נעשים רק בהוראה מפורשת. אחרי הפרסום עוברים על
[`acceptance-phase21a.md`](acceptance-phase21a.md).

## ד. הגדרות קיימות שהעמוד נשען עליהן

| יכולת בעמוד | מה צריך להיות מוגדר |
| ----------- | -------------------- |
| רשימת ההעשרות השמורות | המתג `enrichment_storage_enabled` ([`phase-18c-deployment.md`](phase-18c-deployment.md)) |
| הורדת העשרות מהענן | הפונקציה `pupil-enrichment-import` והסוד `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` ([`phase-18d-deployment.md`](phase-18d-deployment.md)) |
| ייצוא תפעולי | המתג `analysis_exports_enabled`, למנהל/ת בלבד. כבוי עד להחלטה מפורשת |

הכתובות של ההעשרות ב-Pupil Cloud מופיעות בקוד לדוגמה רשמי ולא במפרט ה-API, ולא נוסו בפיתוח מול חשבון אמיתי.
אם הן אינן פועלות, מורידים את הייצוא מ-Pupil Cloud ובוחרים את קובץ ה-ZIP באותו עמוד.
