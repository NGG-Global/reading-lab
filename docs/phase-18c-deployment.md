# מדריך פריסה – אחסון קבוע של קובצי מחקר (שלב 18C)

המדריך מתאר את העדכון של מסד הנתונים, של Supabase Storage ושל האפליקציה. כל הפעולות
מתבצעות בדפדפן. **דבר אינו נפרס אוטומטית, ושמירת קבצים כבויה עד שמפעילים אותה ידנית.**

> **סטטוס (23 בדצמבר 2026):** בעל הפרויקט אישר לשמור ב-Supabase עותקים של חומרי המחקר,
> בתנאי שדבר לא יימחק מ-Pupil Cloud. לפי דיווחו, 0015 הורץ בפרויקט באותו יום; תוצאות
> שאילתות האימות לא דווחו. הפיתוח נבדק על קבצים סינתטיים ועל PostgreSQL מקומי
> עם תחליף לסכמת `storage`. **בדיקות אלה אינן מוכיחות כיצד Supabase Storage אוכף את
> ההרשאות בפרויקט החי.** לכן חלק 2 של [`acceptance-phase18c.md`](acceptance-phase18c.md)
> הוא תנאי להעלאת חומר אמיתי.

## מה נדרש ומה לא

| נושא | נדרש? |
| ---- | ----- |
| מיגרציה `0015_research_file_storage.sql` | **כן** |
| יצירת דליים (buckets) ידנית | לא. המיגרציה יוצרת שלושה דליים פרטיים; סעיף ג מאמת אותם |
| שאילתה מקדימה | לא. אף רשומה קיימת אינה משתנה |
| Edge Functions, סודות או משתנים ב-GitHub | לא. אין שינוי |
| שדרוג תכנית ב-Supabase | לא. ראו "נפח" בסעיף ה |
| גרסה חדשה של האפליקציה | כן, לאחר סקירה ומיזוג בהוראה מפורשת |
| פעולה כלשהי ב-Pupil Cloud | לא. המערכת אינה משנה ואינה מוחקת שם דבר |

**תנאי מוקדם:** 0001–0014 הורצו.

## סדר הפעולות

1. מריצים את 0015 (סעיף א) ומאמתים (סעיפים ב–ג).
2. ממזגים ומפרסמים את האפליקציה, בהוראה מפורשת (סעיף ד). המתגים עדיין כבויים.
3. מבצעים את בדיקות ההרשאות מול Storage החי במחקר **סינתטי** נפרד (רשימת הקבלה, חלק 2).
4. רק אם כל הבדיקות עברו: מפעילים את המתג של "תמונות הספרים" במחקר האמיתי (סעיף ה).
5. מודדים את גודלו של ייצוא אמיתי אחד, ורק אז מחליטים על שני המתגים האחרים.

**פער בין השלבים אינו משבית את האתר:** הגרסה הנוכחית ממשיכה לפעול אחרי 0015. הגרסה החדשה
נטענת גם בלי 0015, ומרכז הקבצים מציג שהאחסון עדיין לא הוגדר.

## א. הרצת 0015

1. ב-GitHub, בענף שאושר, פותחים את `supabase/migrations/0015_research_file_storage.sql`
   ומעתיקים אותו (**Copy raw file**).
2. ב-Supabase: **SQL Editor** ← שאילתה חדשה ← הדבקה ← **Run**.
3. הקובץ רץ כטרנזקציה אחת. אם מופיעה שגיאה, דבר לא השתנה: אין לתקן את הקובץ ואין להמשיך.

> **נקודה לא מאומתת:** הקובץ יוצר מדיניות על `storage.objects` ושורות ב-`storage.buckets`.
> Supabase מתעד את שתי הפעולות ב-SQL, אבל הן לא נוסו בפרויקט הזה. אם מתקבלת שגיאת הרשאה
> כגון `must be owner of table objects`, עוצרים ומדווחים את נוסח השגיאה בלבד. אין ליצור
> את המדיניות ידנית ואין להפוך דלי לציבורי.

בפרויקט חדש `setup.sql` כבר כולל את הקובץ, ואין להריצו בנפרד.

## ב. שאילתות אימות – מסד הנתונים (קריאה בלבד)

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
  has_table_privilege('authenticated', c.oid, 'update') as can_update,
  (has_table_privilege('authenticated', c.oid, 'delete')
    or has_table_privilege('authenticated', c.oid, 'truncate')) as can_delete
from pg_class as c
where c.oid in (
  'public.research_files'::regclass,
  'public.research_file_recordings'::regclass,
  'public.research_enrichments'::regclass)
order by c.relname;
```

| table_name | rls_enabled | policies | triggers | anon_can_read | can_insert | can_update | can_delete |
| ---------- | ----------- | -------- | -------- | ------------- | ---------- | ---------- | ---------- |
| `research_enrichments` | true | 3 | 5 | false | true | true | false |
| `research_file_recordings` | true | 2 | 4 | false | true | false | false |
| `research_files` | true | 3 | 5 | false | true | true | false |

### ב.2 כל המתגים כבויים, ואין עדיין קבצים

```sql
select
  (select count(*) from public.studies
    where stimulus_storage_enabled or enrichment_storage_enabled or eye_tracking_storage_enabled) as studies_with_storage,
  (select count(*) from public.research_files) as files,
  (select count(*) from public.research_enrichments) as exports,
  (select prosecdef from pg_proc
    where oid = 'public.save_study_changes(uuid, jsonb)'::regprocedure) as security_definer;
```

הצפוי מיד אחרי ההרצה: `0`, `0`, `0`, `false`.

## ג. שאילתות אימות – Storage (קריאה בלבד)

### ג.1 הדליים פרטיים

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('study-stimuli', 'study-enrichments', 'study-eye-tracking')
order by id;
```

| id | public | file_size_limit | allowed_mime_types |
| -- | ------ | --------------- | ------------------ |
| `study-enrichments` | **false** | 50000000 | `{text/csv,image/png,image/jpeg}` |
| `study-eye-tracking` | **false** | 50000000 | `{text/csv}` |
| `study-stimuli` | **false** | 50000000 | `{image/png}` |

אפשר לראות את אותם דליים גם במסך **Storage**. אין לשנות בו את ההגדרות. לדלי
`study-recordings` (וידאו) אין מקום בשלב זה, ואין ליצור אותו.

### ג.2 המדיניות על הקבצים

```sql
select policyname, cmd, roles::text as roles
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
```

הצפוי: `reading_lab_research_objects_insert` (`INSERT`) ו-`reading_lab_research_objects_select`
(`SELECT`), שתיהן ל-`{authenticated}` בלבד. **אם מופיעה מדיניות נוספת** שחלה על כל הדליים,
היא עלולה לפתוח גישה לקבצים. אין להפעיל את המתגים לפני שהיא נבדקת.

```sql
select c.relrowsecurity as rls_enabled
from pg_class as c
where c.oid = 'storage.objects'::regclass;
```

הצפוי: `true`.

### ג.3 בדיקות האבטחה

מריצים את `supabase/tests/rls-tests.sql` לפי [`supabase-setup.md`](supabase-setup.md),
סעיף 8. הצפוי: 598 בדיקות, כולן `PASS`, כולל הקבוצה של 0015 (1900–1979). הבדיקות מבוטלות
בסופן ואינן משאירות רשומות. הן בודקות את כללי המסד; את Storage עצמו בודקים בדפדפן.

> **נקודה לא מאומתת:** הבדיקות כותבות באופן זמני ל-`storage.objects`. אם Supabase חוסם זאת
> ב-SQL Editor, הקובץ נעצר ומתבטל כולו. במקרה כזה מדווחים את נוסח השגיאה, ומסתמכים על
> חלק 2 של רשימת הקבלה לבדיקת הקבצים.

## ד. פרסום האפליקציה (GitHub Pages)

1. מוודאים שבדיקות ה-CI של הענף ירוקות.
2. ממזגים ל-`main`, בהוראה מפורשת בלבד. ה-workflow **pages.yml** בונה, בודק ומפרסם.
3. בלשונית **Actions** מוודאים שהבנייה והפריסה הסתיימו.
4. כל המשתמשים טוענים את העמוד מחדש ומתחברים.
5. בעמוד **מרכז הקבצים** שלוש הקטגוריות מוצגות "השמירה כבויה", והרשימה ריקה.

אין משתנה חדש ב-GitHub. מדיניות התוכן של האתר (CSP) לא השתנתה: ההעלאה וההורדה עוברות
דרך כתובת הפרויקט שכבר מותרת.

## ה. הפעלת השמירה (ידנית, לכל קטגוריה בנפרד)

לפני ההפעלה: חלק 2 של רשימת הקבלה עבר, והמחקר מסווג נכון (`study` לנתונים אמיתיים).

1. מאתרים את מזהה המחקר:

   ```sql
   select id, name, data_origin, stimulus_storage_enabled,
          enrichment_storage_enabled, eye_tracking_storage_enabled
   from public.studies
   where archived_at is null;
   ```

2. מפעילים קטגוריה **אחת**, לאחר החלפת `<STUDY_UUID>`:

   | קטגוריה | עמודה |
   | ------- | ----- |
   | תמונות הספרים | `stimulus_storage_enabled` |
   | ייצוא העשרות (קיבועים ממופים, AOI, מקטעים, תמונת ייחוס) | `enrichment_storage_enabled` |
   | נתוני מעקב גולמיים (קיבועים ומבט) | `eye_tracking_storage_enabled` |

   ```text
   update public.studies
   set stimulus_storage_enabled = true
   where id = '<STUDY_UUID>';
   ```

   הצפוי: `UPDATE 1`.
3. בודקים בשאילתה הראשונה שרק המחקר והקטגוריה הנכונים הופעלו.
4. באתר: **מרכז הקבצים** ← **רענון הרשימה**.

**כיבוי:** אותה פקודה עם `false`. הוא חוסם העלאות חדשות; קבצים שמורים נשארים ונפתחים
כרגיל. שינוי המתג דרך האפליקציה או ה-API נחסם במסד, גם למנהל/ת מחקר.

### נפח

לפי תיעוד Supabase מ-23 בדצמבר 2026 (יש לבדוק שוב לפני החלטה): בתכנית Free 1GB אחסון,
5GB תעבורה יוצאת בחודש ועוד 5GB מהמטמון, 50MB לקובץ, השהיית פרויקט אחרי שבוע ללא פעילות,
וללא גיבויים אוטומטיים ([pricing](https://supabase.com/pricing)).

ההערכות ב-[`research-file-storage.md`](research-file-storage.md) הן חישוב מהנחות, לא
מדידה. לפיהן תמונות הספרים, הקיבועים וקובצי ה-AOI של 60 ילדים נכנסים בתכנית Free, אבל
**קובצי `gaze.csv` אינם נכנסים**. לכן הם אינם מסומנים מראש לשמירה. השימוש בפועל מוצג
ב-Supabase במסך השימוש של הארגון.

## ו. מעקב שוטף (קריאה בלבד)

```sql
select file_kind, upload_status, validation_status,
       count(*) as files, pg_size_pretty(sum(byte_size)) as registered_size
from public.research_files
group by file_kind, upload_status, validation_status
order by file_kind, upload_status, validation_status;
```

קובץ שנשמר ואין לו רישום מתאים, או רישום "שמור" בלי קובץ:

```sql
select 'object without a stored row' as finding, count(*) as items
from storage.objects as o
left join public.research_files as f
  on f.bucket_id = o.bucket_id and f.object_path = o.name and f.upload_status = 'stored'
where o.bucket_id in ('study-stimuli', 'study-enrichments', 'study-eye-tracking') and f.id is null
union all
select 'stored row without an object', count(*)
from public.research_files as f
left join storage.objects as o on o.bucket_id = f.bucket_id and o.name = f.object_path
where f.upload_status = 'stored' and o.id is null;
```

הצפוי: `0` ו-`0`. קובץ בלי רישום יכול להישאר אחרי העלאה שנקטעה: פותחים אותו במרכז הקבצים
(סינון "מצב ההעלאה") ולוחצים **יישוב ההעלאה**. קובץ חסר מתגלה גם ב**בדיקת הקובץ במאגר**,
ואפשר לשמור אותו שוב מהמקור.

## ז. ארכיון, פרישה ומחיקה מאושרת

- **ארכיון** (מנהל/ת מחקר, באתר): הקובץ יוצא משימוש. הוא אינו נמחק ועדיין תופס מקום.
- **פרישה של ילד/ה** אינה מוחקת קבצים. תקופת השמירה והטיפול בקבצים אחרי פרישה נקבעים בידי
  הצוות, לפי טופס ההסכמה והאישורים.
- **מחיקה** של עותק ב-Supabase היא פעולה ידנית ובלתי הפיכה, רק אחרי החלטה כתובה של הגורם
  המוסמך. המקור ב-Pupil Cloud אינו נוגע לה ואין למחוק אותו.

סדר המחיקה:

1. מעבירים את הקבצים לארכיון באתר.
2. מאתרים את המיקומים, לאחר החלפת `<PARTICIPANT_CODE>` ו-`<STUDY_UUID>`. העמודה
   `children` מראה כמה ילדים יש בקובץ. קובץ עם יותר מילד/ה אחד/ת אין למחוק לפני שנשמר
   ייצוא חלופי בלעדיו/ה.

   ```sql
   select f.bucket_id, f.object_path, f.file_kind, f.archived_at is not null as archived,
          (select count(distinct s.participant_id)
           from public.research_file_recordings as x
           join public.recordings as r on r.study_id = x.study_id and r.id = x.recording_id
           join public.sessions as s on s.study_id = r.study_id and s.id = r.session_id
           where x.study_id = f.study_id and x.file_id = f.id) as children
   from public.research_files as f
   where f.study_id::text = '<STUDY_UUID>'
     and f.id in (
       select x.file_id
       from public.research_file_recordings as x
       join public.recordings as r on r.study_id = x.study_id and r.id = x.recording_id
       join public.sessions as s on s.study_id = r.study_id and s.id = r.session_id
       join public.participants as p on p.study_id = s.study_id and p.id = s.participant_id
       where p.study_id = f.study_id and p.participant_code = '<PARTICIPANT_CODE>')
   order by f.bucket_id, f.object_path;
   ```

3. במסך **Storage** פותחים את הדלי, את התיקייה (מזהה המחקר) ואת הקובץ לפי המיקום, ומוחקים
   אותו. **אין למחוק שורות מ-`storage.objects` ב-SQL**: לפי Supabase הקובץ עצמו נשאר
   ([תיעוד](https://supabase.com/docs/guides/storage/management/delete-objects)).
4. באתר: פותחים את הקובץ (סינון "הצגת גרסאות קודמות, קבצים בארכיון"), מחזירים אותו
   מהארכיון, ולוחצים **בדיקת הקובץ במאגר**. הרישום מסומן "חסר במאגר". אחר כך מעבירים שוב
   לארכיון. הרישום עצמו נשמר לצורך תיעוד.

גיבויי מסד הנתונים אינם כוללים את הקבצים. המקור הוא Pupil Cloud והייצואים שבידי הצוות.

## ח. חזרה לאחור

- מכבים את המתגים (סעיף ה). זה עוצר כל העלאה חדשה.
- אין להסיר טבלאות או דליים ואין למחוק רשומות.
- הגרסה הקודמת של האפליקציה ממשיכה לפעול אחרי 0015, בלי מרכז הקבצים. האישורים והריצות
  השמורים אינם משתנים.
