# מדריך פריסה – תקינות נתוני המחקר (שלב 21B)

> **סטטוס (2 בינואר 2027):** נבנה ונבדק על נתונים סינתטיים, שערים מדומים ו-PostgreSQL מקומי.
> 0021 לא הורצה בפרויקט Supabase, והשלב לא מוזג ולא פורסם.

| מה נדרש | |
| ------- | --- |
| מיגרציה | `0021_edition_structures_and_integrity_decisions.sql`, אחרי 0001–0020 |
| Edge Function, סודות, מתגים, מאגרי קבצים | אין חדשים |
| מנוי בתשלום | לא נדרש |

הגרסה החדשה נטענת גם בלי 0021. עד להרצתה הממצאים והחסימה פועלים, אך אי אפשר להגדיר מבנה מחקרי או לרשום
החלטה. **לכן מומלץ להריץ את 0021 לפני הפרסום**: בלעדיה אפשר לפתור סתירה רק בתיקון המקור. גרסה קודמת של האתר
ממשיכה לפעול אחרי 0021.

## א. הרצת 0021

1. ב-GitHub פותחים את `supabase/migrations/0021_edition_structures_and_integrity_decisions.sql` ומעתיקים (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: לא מתקנים את הקובץ, ומדווחים.

אין שאילתה מקדימה, כי שום רשומה קיימת אינה משתנה.

## ב. אימות (קריאה בלבד)

```sql
select
  t.name,
  (select relrowsecurity from pg_class where oid = t.name::regclass) as rls_on,
  has_table_privilege('anon', t.name, 'select') as anon_can_read,
  has_table_privilege('authenticated', t.name, 'insert') as can_insert,
  has_table_privilege('authenticated', t.name, 'update') as can_update,
  has_table_privilege('authenticated', t.name, 'delete') as can_delete,
  (select count(*) from pg_policies
     where schemaname || '.' || tablename = t.name) as policies,
  pg_get_functiondef('public.save_study_changes(uuid, jsonb)'::regprocedure)
    like '%' || t.entity || '%' as save_function
from (values
  ('public.edition_structures', 'edition_structure'),
  ('public.integrity_decisions', 'integrity_decision')
) as t(name, entity);
```

שתי שורות, ובשתיהן:

| rls_on | anon_can_read | can_insert | can_update | can_delete | policies | save_function |
| ------ | ------------- | ---------- | ---------- | ---------- | -------- | ------------- |
| true | false | true | false | false | 2 | true |

לאחר מכן מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md), סעיף 8.
הצפוי: 835 בדיקות, כולן `PASS` (899 בקובץ הנוכחי, שמניח גם את 0022), כולל הקבוצה של 0021 (2500–2554).

## ג. פרסום

המיזוג ל-`main` והפרסום נעשים רק בהוראה מפורשת.

## ד. אחרי הפרסום, לפני ייצוא

1. מנהל/ת המחקר פותח/ת את "ספרי הניסוי" ← "מבנה מחקרי", בכל אחת מארבע המהדורות: בוחר/ת תפקיד לכל תמונה, בודק/ת
   שכפולת הסיפור הראשונה היא 1, ושומר/ת אחרי התצוגה המקדימה.
2. פותחים את "תקינות נתוני המחקר", בוחרים את ריצת הניתוח, ועוברים על הממצאים החוסמים.
3. עוברים על [`acceptance-phase21b.md`](acceptance-phase21b.md).

**שימו לב:** ייצוא שעבד בעבר עשוי להיחסם אם יש בו סתירה, למשל כפולה שהוחרגה ועדיין נספרת. המדידות עצמן לא השתנו.
