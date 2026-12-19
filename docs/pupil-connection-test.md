# בדיקת החיבור ל-Pupil Cloud – תיאור טכני (שלב 9C)

המסמך מתאר את הפונקציה `pupil-connection-test` (Supabase Edge Function) ואת
הצגת התוצאה במסך "חיבורי מערכת". הוראות התקנה: [`pupil-edge-functions-setup.md`](pupil-edge-functions-setup.md).
מקורות ה-API: [`pupil-cloud-api.md`](pupil-cloud-api.md).

> **שלב 10A.** גילוי ההקלטות והסנכרון נעשים בשתי פונקציות נפרדות,
> `pupil-discover-recordings` ו-`pupil-sync-recordings`, שעוברות את אותן בדיקות
> הרשאה והיקף (`integrationScope.ts`). תיאור: [`pupil-cloud-integration.md`](pupil-cloud-integration.md);
> פריסה ובדיקה: [`pupil-recording-sync-setup.md`](pupil-recording-sync-setup.md).
> הפונקציה המתוארת כאן לא השתנתה בהתנהגותה, אבל המודולים המשותפים שלה עודכנו,
> ולכן יש לפרוס מחדש את הקובץ שלה.

## מטרה ותחום

הבדיקה עונה על שאלה אחת: האם השרת יכול לגשת, עם ההגדרות שלו, לפרויקט המחקר
`daniel test` בסביבת העבודה שהוגדרה – ורק אליו. היא אינה מגלה הקלטות, אינה
מסנכרנת, אינה מורידה קבצים ואינה משנה דבר ב-Pupil Cloud או במסד הנתונים.

**הצלחה באימות אינה הרשאה למחקר.** תשובה תקינה של Pupil Cloud לאסימון
(שלב "אסימון הגישה") אינה מספיקה כדי להציג "מחובר". המצב "מחובר" מוצג רק לאחר
שגם סביבת העבודה וגם פרויקט המחקר אומתו בנפרד, לפי מזהה, בצד השרת.

## הגדרות השרת

| סוד (Edge Function Secret) | תוכן | בדיקה |
| -------------------------- | ---- | ----- |
| `PUPIL_INTEGRATION_ENABLED` | `true` להפעלה | כל ערך אחר = כבוי; כשהשילוב כבוי לא נקרא אף סוד אחר |
| `PUPIL_CLOUD_TOKEN` | אסימון המפתח של Pupil Cloud | 8–4096 תווים מודפסים, ללא רווחים |
| `PUPIL_WORKSPACE_ID` | מזהה סביבת העבודה | UUID |
| `PUPIL_PROJECT_ID` | מזהה פרויקט המחקר | UUID |
| `PUPIL_AUTHORIZED_STUDY_ID` | מזהה המחקר ב-Supabase שמורשה להשתמש בשילוב | UUID |

בנוסף, הפונקציה קוראת את המשתנים שהפלטפורמה מגדירה בעצמה: `SUPABASE_URL` (המקור
בלבד) והמפתח הציבורי (`SUPABASE_PUBLISHABLE_KEYS` → `default`, ואם אינו קיים
`SUPABASE_PUBLISHABLE_KEY` או `SUPABASE_ANON_KEY`). מפתח שמתחיל ב-`sb_secret_`
נדחה. הפונקציה **אינה** משתמשת במפתח הסודי או במפתח `service_role`.

שם הפרויקט `daniel test` קבוע בקוד (`AUTHORIZED_PROJECT_NAME`) ומשמש בדיקת
עקביות; הזיהוי עצמו הוא לפי המזהה. אף מזהה אמיתי אינו מופיע בקוד.

## הבקשה

- `POST` לכתובת הפונקציה בפרויקט ה-Supabase, דרך `supabase.functions.invoke`.
- כותרות: `Authorization: Bearer <JWT של המשתמש המחובר>` ו-`apikey` (המפתח
  הציבורי) – נשלחות על ידי ספריית Supabase.
- גוף: `{"studyId": "<uuid>"}` בלבד. כל מפתח נוסף, גוף גדול מ-1KB או מזהה שאינו
  UUID נדחים. הדפדפן אינו יכול לשלוח מזהה סביבת עבודה, פרויקט, תגית, הקלטה או
  כתובת API.
- הדפדפן ממתין עד 30 שניות.
- `OPTIONS` (בקשת preflight של CORS) מקבל `204`.

## סדר הבדיקות

כל שלב רץ רק אם הקודם עבר. כשל עוצר את הבדיקה ("fail closed").

1. **משתמש מחובר.** כותרת `Authorization` בתבנית JWT. בנוסף לאימות ה-JWT של
   שער Supabase (`verify_jwt = true`), הפונקציה בודקת את המשתמש מול
   `/auth/v1/user`; משתמש אנונימי נדחה.
2. **מנהל פעיל במחקר.** קריאה של `study_members` (תפקיד וסטטוס) ושל `studies`
   (ארכיון) עם ה-JWT של המשתמש, תחת Row Level Security – כמו כל קריאה
   מהאפליקציה. נדרשים: חברות `active`, תפקיד `admin`, מחקר שאינו בארכיון.
   התפקיד אינו נלקח מהדפדפן.
3. **הגדרות השרת.** השילוב מופעל וכל חמשת הסודות קיימים ותקינים. בעיות הגדרה
   מדווחות רק למי שעבר את שלב 2.
4. **מחקר מורשה.** `studyId` מהבקשה זהה ל-`PUPIL_AUTHORIZED_STUDY_ID`.
5. **אסימון וסביבת עבודה.** `GET /v2/workspaces/{PUPIL_WORKSPACE_ID}`. נבדק
   שהמזהה בתשובה זהה למוגדר ושסביבת העבודה לא נמחקה.
6. **פרויקט המחקר.** `GET /v2/workspaces/{PUPIL_WORKSPACE_ID}/projects/{PUPIL_PROJECT_ID}`
   – תמיד דרך סביבת העבודה המוגדרת. נבדק שהמזהה בתשובה זהה למוגדר, שהפרויקט
   לא נמחק, ששמו בדיוק `daniel test`, ושרשימת ההקלטות שלו (אם קיימת) היא רשימת
   מזהים תקינה. מהרשימה נשמר **מספר** ההקלטות בלבד.

לכל היותר שתי בקשות ל-Pupil Cloud בכל בדיקה, ושלוש בקשות ל-Supabase.

## התשובה

```json
{
  "state": "connected",
  "reason": null,
  "checks": {
    "membership": "passed",
    "configuration": "passed",
    "study": "passed",
    "token": "passed",
    "workspace": "passed",
    "project": "passed"
  },
  "projectRecordingCount": 12,
  "retryAfterSeconds": null,
  "checkedAt": "2026-12-18T10:00:00.000Z"
}
```

(ערכים להמחשה.) אין בתשובה אסימון, מזהים, שמות, כתובות, תאריכים מ-Pupil Cloud
או קטעים מתשובות Pupil Cloud. כל שלב מקבל אחת מהתוצאות `passed` (עבר), `failed`
(נכשל), `incomplete` (לא הושלם) או `not_run` (לא נבדק).

### מצבים וסיבות

| מצב (`state`) | במסך | סיבות (`reason`) | HTTP |
| ------------- | ---- | ---------------- | ---- |
| `connected` | מחובר | – | 200 |
| `partial` | חיבור חלקי | `malformed_response`, `upstream_timeout`, `rate_limited`, `upstream_unavailable` (סביבת העבודה אומתה, הפרויקט לא הושלם; או מבנה תשובה בלתי צפוי של סביבת העבודה) | 200 |
| `unauthorized` | הרשאה חסרה | `not_authenticated` | 401 |
| | | `not_member`, `not_admin`, `study_archived`, `wrong_study` | 403 |
| | | `token_rejected`, `workspace_forbidden`, `project_forbidden` | 200 |
| `project_not_verified` | פרויקט המחקר לא אומת | `workspace_not_found`, `workspace_mismatch`, `project_not_found`, `project_mismatch`, `project_name_mismatch` | 200 |
| `not_configured` | טרם הוגדר | `integration_disabled`, `missing_configuration`, `invalid_configuration` | 200 |
| `error` | שגיאת חיבור | `upstream_timeout`, `rate_limited`, `upstream_unavailable`, `malformed_response` (בשלב סביבת העבודה) | 200 |
| | | `invalid_request` | 400 / 405 |
| | | `membership_check_unavailable` | 503 |
| | | `upstream_unavailable` (חריגה לא צפויה) | 500 |

תשובות Pupil Cloud: `401` → `token_rejected`; `403` → `workspace_forbidden` או
`project_forbidden`; `404` → `workspace_not_found` או `project_not_found`;
`429` → `rate_limited`, עם `retryAfterSeconds` מכותרת `Retry-After` (מספר שניות
בלבד, עד שעה); כל סטטוס אחר → `upstream_unavailable`. אין ניסיון חוזר אוטומטי.

### במסך "חיבורי מערכת"

- **מצבים בממשק.** נוסף על הטבלה: `טרם נבדק` (לפני הבדיקה הראשונה במסך),
  `בודק חיבור` (בזמן הבדיקה) ו`מצב הדגמה – ללא חיבור` (מצב ההדגמה).
- **פירוש תשובות שאינן מהפונקציה** (`pupilConnectionResponse.ts`): אין תשובה
  מהרשת → שגיאת חיבור (`service_unreachable`); `404` ללא גוף תקין → טרם הוגדר
  (`function_not_deployed`, כנראה שהפונקציה לא נפרסה); `401` ללא גוף תקין →
  הרשאה חסרה (`not_authenticated`, למשל דחייה בשער ה-JWT); כל גוף אחר שאינו
  בדיוק במבנה שלמעלה → שגיאת חיבור (`malformed_response`). גוף שמציין
  `connected` נדחה אם אחד השלבים לא עבר.
- **מי רואה מה.** כפתור "בדיקת חיבור" פעיל רק למנהל מחקר פעיל
  (`canTestIntegrations`). חוקרים וצופים רואים את מצב החיבור, הכפתור מושבת,
  ומוצגת ההודעה "בדיקת החיבור זמינה למנהלי המחקר בלבד". חבר/ה שאינו/ה מנהל/ת
  שפונה לפונקציה בכל זאת מקבל/ת `not_admin`. במחקר בארכיון הכפתור
  מושבת לכולם.
- **פרויקט מחקר.** המסך מציג "פרויקט מחקר: daniel test", את מצב אימות הפרויקט
  ואת מספר ההקלטות בפרויקט (רק לאחר אימות). את שלבי הבדיקה האחרונה מציג המסך
  עם סמלי השלבים הרגילים (עבר / נכשל / לא הושלם / לא נבדק).
- **גילוי וסנכרון (שלב 10A).** "חיפוש הקלטות" ו"סנכרון הקלטות" פועלים לחוקרים
  ולמנהלי מחקר דרך הפונקציות של שלב 10A, ואינם תלויים בבדיקת החיבור. מספר
  ההקלטות שהחזירה בדיקת החיבור מוצג ב"הקלטות בפרויקט" עד לגילוי הראשון.
- **מצב ההדגמה** אינו פונה לפונקציה ואינו מציג "מחובר".

## הגנות

| הגנה | מימוש |
| ---- | ----- |
| מקור API קבוע | `https://api.cloud.pupil-labs.com/v2` בקוד; המזהים נבדקים כ-UUID ומקודדים לאותיות קטנות לפני בניית הכתובת |
| זמן מוגבל | 5 שניות לכל בקשה ל-Supabase, 8 שניות לכל בקשה ל-Pupil Cloud (`AbortController`) |
| גודל מוגבל | תשובה עד 1MiB; בקשה עד 1KB |
| ללא הפניות | `redirect: 'manual'`; הפניה נחשבת לתשובה לא תקינה |
| ללא כתיבה | בקשות `GET` בלבד ל-Pupil Cloud; קריאה בלבד מ-Supabase |
| ללא רישום ביומן | אין `console` בקוד הפונקציה (נבדק אוטומטית); חריגות נבלעות ומוחזר קוד כללי |
| CORS | `Access-Control-Allow-Origin: *`, שיטות `POST, OPTIONS`. הבקשה מאומתת בכותרת `Authorization` ולא בעוגיות, ולכן המקור אינו מקנה גישה |
| ללא מטמון | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` |
| ללא מפתח מורשה | הבדיקות מול המסד רצות עם ה-JWT של המשתמש והמפתח הציבורי, תחת RLS |

## קבצים

| קובץ | תפקיד |
| ---- | ----- |
| `supabase/functions/pupil-connection-test/index.ts` | נקודת הכניסה (`Deno.serve`) |
| `supabase/functions/_shared/connectionTest.ts` | סדר הבדיקות והתשובה |
| `supabase/functions/_shared/studyAccess.ts` | משתמש, חברות ומחקר |
| `supabase/functions/_shared/pupilSettings.ts` | קריאת הסודות ובדיקתם |
| `supabase/functions/_shared/pupilCloudClient.ts` | המקור הקבוע ושתי הכתובות המותרות |
| `supabase/functions/_shared/projectScope.ts` | אימות סביבת העבודה והפרויקט |
| `supabase/functions/_shared/boundedFetch.ts` | בקשה עם זמן, גודל וללא הפניות |
| `supabase/functions/_shared/recordingScope.ts` | בדיקות לגילוי עתידי – **אינו חלק מהפונקציה** |
| `supabase/dashboard/pupil-connection-test.ts` | קובץ יחיד לפריסה מהדפדפן (נוצר ב-`npm run build:edge-functions`) |
| `supabase/config.toml` | `verify_jwt = true` לפריסה ב-CLI |
| `src/repositories/EdgeFunctionPupilCloudGateway.ts` | צד האפליקציה |
| `src/repositories/pupilConnectionResponse.ts` | בדיקה קפדנית של התשובה |

## בדיקות

| קובץ | מה נבדק |
| ---- | ------- |
| `supabase/functions/_tests/connectionTest.test.ts` | כל המקרים שנדרשו: אסימון חסר או שגוי, משתמש לא מחובר, לא-חבר, צופה, חוקר, מנהל, מחקר אחר, סביבת עבודה אחרת, פרויקט אחר, שם פרויקט שגוי (כולל `daniel test 2`, `Daniel Test` ורווחים), הגדרות חסרות, שילוב כבוי, תום זמן, `429`, תשובות פגומות, הפניות, ואי-דליפה של אסימון, מזהים והקלטות לא קשורות; וכן שאין פלט ל-`console` |
| `supabase/functions/_tests/sharedModules.test.ts` | קריאת ההגדרות, המפתח הציבורי, כותרת ההרשאה, בניית הכתובות ו-`recordingScope` |
| `scripts/edge-functions.test.mjs` | הקובץ היחיד תואם למקורות, ללא ייבוא, ללא סודות, מזהים או `console`, ומקור API יחיד |
| `src/tests/pupilConnection.test.ts` | התאמה בין קבועי הפונקציה לאפליקציה, פירוש התשובות והשער |
| `src/tests/integrationsPage.test.tsx` | המסך: מצבים, הרשאות לפי תפקיד, הפרדה בין הדגמה לחיבור חי |

כל הבדיקות רצות מול תחליפים מדומים של Supabase ו-Pupil Cloud, עם מזהים
סינתטיים. **לא בוצעה** אף בקשה ל-Pupil Cloud או לפרויקט Supabase אמיתי, והפונקציה
לא נפרסה. סוגי הקוד נבדקו גם עם Deno 2.9.9 (`deno check`), כלי שאינו חלק
מהפרויקט.

## מה לא אומת

- התנהגות שער ה-JWT של Supabase בפריסה אמיתית, והקוד שהוא מחזיר לפונקציה שלא
  נפרסה (ההנחה: `404`).
- תשובת Pupil Cloud לפרויקט שאינו בסביבת העבודה שבכתובת (המפרט מתעד 200/401/403
  בלבד לקריאת פרויקט). הבדיקה מגינה על כך בבדיקת המזהה והשם שבתשובה.
- מגבלות קצב ו-`Retry-After` (אינם מתועדים).
