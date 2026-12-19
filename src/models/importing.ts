/**
 * רשימת השדות המותרים לייבוא מקובץ. עמודה שאינה ממופה לאחד מהשדות האלה
 * אינה נקראת, אינה מוצגת ואינה נשמרת.
 */
export type ImportField =
  | 'serialNumber'
  | 'participantCode'
  | 'ageMonths'
  | 'sex'
  | 'firstBook'
  | 'secondBook'
  | 'questionnaireCompleted';

/** מיפוי העמודות: לכל שדה מותר – מספר העמודה בקובץ (החל מ-0), או `null` כשאינו ממופה. */
export type ColumnMapping = Record<ImportField, number | null>;

/** בעיה במיפוי העמודות, שמונעת את המשך הייבוא. */
export type MappingErrorCode = 'required_not_mapped' | 'column_mapped_twice';

/** סיבה לכך שקובץ אינו ניתן לקריאה כלל. */
export type ImportFileErrorCode =
  | 'not_csv'
  | 'too_large'
  | 'not_utf8'
  | 'empty'
  | 'no_data_rows'
  | 'too_many_rows'
  | 'read_failed';

/**
 * ממצא בשורה מיובאת.
 * ממצא חוסם מונע את ייבוא השורה; ממצא לבדיקה מסמן ערך שלא זוהה או שאינו חד-משמעי.
 * הממצא מתאר את סוג הבעיה בלבד, ואינו כולל את תוכן התא.
 */
export type ImportIssueCode =
  | 'malformed_row'
  | 'missing_code'
  | 'invalid_code'
  | 'duplicate_in_file'
  | 'ambiguous_code_in_file'
  | 'ambiguous_code_existing'
  | 'age_not_a_number'
  | 'age_not_positive'
  | 'sex_unrecognized'
  | 'first_book_unrecognized'
  | 'second_book_unrecognized'
  | 'first_book_dash'
  | 'second_book_dash'
  | 'books_same_language'
  | 'books_same_story'
  | 'questionnaire_unrecognized';

/**
 * מצב שורה בתצוגה המקדימה.
 * `ready` – תיובא; `review` – תיובא, וערכים שלא זוהו יישמרו כחסרים;
 * `existing` – הנבדק/ת כבר קיים/ת, הרשומה אינה משתנה;
 * `duplicate` – הקוד מופיע בשורה קודמת בקובץ; `conflict` – קוד שאינו חד-משמעי;
 * `invalid` – חסר שדה חובה או שהשורה פגומה.
 */
export type ImportRowStatus = 'ready' | 'review' | 'existing' | 'duplicate' | 'conflict' | 'invalid';

/** תוכן תא "ספר" לאחר פענוח. */
export type ImportedBook =
  | { kind: 'empty' }
  /** מקף: אינו אישור לכך שהספר לא הוצג, ואינו אישור לקיום הקלטה. */
  | { kind: 'dash' }
  | { kind: 'unrecognized' }
  | { kind: 'book'; storyId: string | null; printedLanguage: 'hebrew' | 'english' | null };

/**
 * אופן הייבוא: יצירת נבדקים חדשים בלבד, השלמת מידע חסר לנבדקים קיימים בלבד, או
 * שניהם באצווה אחת.
 */
export type ImportMode = 'create' | 'complete' | 'both';

/** שדה של נבדק/ת קיים/ת שהקובץ יכול להשלים. */
export type CompletionField = 'sex' | 'ageMonths' | 'firstBook' | 'secondBook' | 'questionnaire';

/** סיבה לכך שחלק מהשורה של נבדק/ת קיים/ת אינו מושלם. */
export type CompletionNote =
  | 'participant_archived'
  | 'no_session'
  | 'several_sessions'
  | 'several_questionnaires';

/** מצב השאלון כפי שעולה מהקובץ. `unknown` – התא ריק או שלא זוהה. */
export type ImportedQuestionnaire = 'completed' | 'not_completed' | 'unknown';

/** סיבה לדחיית קובץ גיבוי. */
export type BackupErrorCode =
  | 'too_large'
  | 'not_json'
  | 'not_a_backup'
  | 'unsupported_version'
  | 'invalid_structure';
