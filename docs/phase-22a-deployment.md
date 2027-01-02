# מדריך פריסה – ניהול העשרות (שלב 22A)

> **סטטוס (2 בינואר 2027):** 0022 לא הורצה, הפונקציה המעודכנת לא נפרסה, והשלב לא מוזג ולא פורסם.

| מה נדרש | |
| ------- | --- |
| מיגרציות | `0021_…` (שלב 21B, אם טרם הורצה), ואחריה `0022_enrichment_collection.sql` |
| Edge Function | גרסה מעודכנת של `pupil-enrichment-import`. אין פונקציה חדשה. |
| סוד | `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` מ-18D. בלעדיו האיסוף מהענן כבוי. |
| מתג | `enrichment_storage_enabled` מ-18C |
| מאגרי קבצים, מנוי בתשלום | אין |

**סדר הפעולות:** מיגרציות ← פרסום האתר ← פריסת הפונקציה. גרסה קודמת של האתר קוראת רשימה של עד 200
העשרות בלבד; עם הפונקציה המעודכנת, פרויקט גדול יותר לא ייטען בה. גרסת האתר החדשה פועלת גם עם הפונקציה הישנה, בלי מועדי יצירה ועדכון.

## א. המיגרציות

1. אם 0021 טרם הורצה, מריצים אותה קודם לפי [`phase-21b-deployment.md`](phase-21b-deployment.md).
2. מעתיקים מ-GitHub את `supabase/migrations/0022_enrichment_collection.sql` (**Copy raw file**).
3. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
4. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: לא מתקנים את הקובץ, ומדווחים.

אין שאילתה מקדימה, ושום רשומה קיימת אינה משתנה. בלי 0022 האתר נטען, והאיסוף המרוכז מוחלף בהסבר; הייבוא הידני פועל.

## ב. אימות (קריאה בלבד)

```sql
select
  t.name,
  (select relrowsecurity from pg_class where oid = t.name::regclass) as rls_on,
  has_table_privilege('anon', t.name, 'select') as anon_can_read,
  has_table_privilege('authenticated', t.name, 'insert') as can_insert,
  has_table_privilege('authenticated', t.name, 'delete') as can_delete,
  (select count(*) from pg_policies
     where schemaname || '.' || tablename = t.name) as policies
from (values
  ('public.enrichment_batches'),
  ('public.enrichment_batch_items'),
  ('public.enrichment_reference_approvals')
) as t(name);
```

| name | rls_on | anon_can_read | can_insert | can_delete | policies |
| ---- | ------ | ------------- | ---------- | ---------- | -------- |
| enrichment_batches | true | false | true | false | 3 |
| enrichment_batch_items | true | false | true | false | 3 |
| enrichment_reference_approvals | true | false | true | false | 2 |

לאחר מכן מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md), סעיף 8.
הצפוי: 899 בדיקות, כולן `PASS`, כולל הקבוצה של 0022 (2600–2657).

## ג. פרסום האתר

המיזוג ל-`main` והפרסום נעשים רק בהוראה מפורשת. המיזוג יכלול גם את שלב 21B, שעדיין אינו ב-`main`.

## ד. הפונקציה

1. ב-Supabase: **Edge Functions** ← `pupil-enrichment-import` ← עריכת הקוד.
2. מחליפים את **כל** הקוד בתוכן של `supabase/dashboard/pupil-enrichment-import.ts`.
3. מוודאים ש-**Verify JWT** דלוק, ופורסים.

השינוי: הרשימה עד 1,000 העשרות עם מועדים אם דווחו, וייצוא רק של העשרה שמופיעה ברשימת הפרויקט המאומת. בקבצים
של שאר הפונקציות נוסף קוד סיבה לרשימה משותפת בלבד, ואין צורך לפרוס אותן מחדש.

## ה. בדיקה ראשונה

עוברים על [`acceptance-phase22a.md`](acceptance-phase22a.md), ומתחילים ב**העשרה אחת**. איסוף של הכול – רק אחרי שהיא
נקלטה, ואחרי שבדקתם את גודלה.
