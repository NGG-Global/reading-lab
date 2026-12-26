import type { IsoDate } from './common';
import type { PrintedLanguage, StoryId } from './protocol';

/*
 * ספריית הגירויים וציר הכפולות (שלב 12).
 *
 * ספר מודפס מתואר בארבעה משתנים נפרדים: הסיפור (`storyId`, מקטלוג הסיפורים), שפת
 * ההדפסה (`printedLanguage`), המהדורה (`editionCode`) ומקום התמונה ברצף שבו הילד/ה
 * פוגש/ת את התמונות (`sequence`). כריכה ועמוד שער הם סוגי תמונה נפרדים ואינם נספרים
 * בין הכפולות. מספרי העמודים המודפסים (`pageLabel`) מוצגים בלבד ולעולם אינם קובעים
 * סדר, ואין הנחה שהעימוד זהה בין השפות: לכל שפה ומהדורה רצף משלה.
 */

/** סוג תמונת הייחוס: כריכה, עמוד שער או כפולה. */
export type ReferenceImageKind = 'cover' | 'title' | 'spread';

/**
 * מהדורה מודפסת אחת של ספר בשפה אחת. מבנה הרצף שלה נקבע בייבוא הראשון.
 * מהדורה שהועברה לארכיון נשארת במערך הנתונים, עם התמונות והמקטעים שלה.
 */
export interface StimulusEdition {
  id: string;
  /** קוד הסיפור בקטלוג. `null` – רק לספר בכתב המומצא, כמו בתנאי הניסוי. */
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage;
  /** קוד המהדורה, למשל `HE-2019-HB`. תווי מזהה בלבד, ללא טקסט חופשי. */
  editionCode: string;
  archivedOn: IsoDate | null;
}

/**
 * גרסה אחת של תמונת ייחוס במקום מסוים ברצף. אינה משתנה לאחר השמירה: תמונה שהשתנתה
 * נשמרת כגרסה חדשה (`revision`) של אותו מקום, ומקטעים שסומנו על הגרסה הקודמת נשארים
 * עליה. נשמרים מטא-נתונים וגיבוב התוכן בלבד – לא התמונה, לא שם הקובץ ולא נתיבו.
 */
export interface ReferenceImage {
  id: string;
  editionId: string;
  /** המקום ברצף (`order` בקובץ האינדקס): מספר שלם חיובי, ייחודי במהדורה. */
  sequence: number;
  kind: ReferenceImageKind;
  /** מספר הגרסה של התמונה במקום זה, החל מ-1. */
  revision: number;
  /** גיבוב SHA-256 של קובץ ה-PNG, באותיות הקסדצימליות קטנות. */
  sha256: string;
  widthPx: number;
  heightPx: number;
  byteSize: number;
  /** תווית העמוד המודפסת, כפי שהופיעה באינדקס. להצגה בלבד; אינה קובעת סדר. */
  pageLabel: string | null;
}

/**
 * ציר הזמן של המקטעים: מילישניות מתחילת קובץ וידאו הסצנה של ההקלטה (זמן הנגן).
 * אינו חותמת הזמן של משקפי המעקב ואינו מדויק לרמת פריים. צירוף לנתוני מבט מחייב
 * מיפוי מאומת בין ציר זה לציר הזמן של המכשיר, שאינו קיים בשלב זה.
 */
export type SpreadTimebase = 'scene_video_ms';

/**
 * מקטע אחד שבו תמונת ייחוס הוצגה באופן יציב בווידאו של הקלטה. ביקור חוזר באותה
 * כפולה הוא מקטע נוסף. הפער בין מקטעים (למשל בזמן הדפדוף) אינו נשמר: זהו פשוט
 * היעדר מקטע.
 */
export interface SpreadSegment {
  id: string;
  /** ההקלטה שבווידאו שלה נמדדו הזמנים. */
  recordingId: string;
  /** גרסת התמונה שסומנה. אינה עוברת לבדה לגרסה חדשה של התמונה. */
  referenceImageId: string;
  /** תחילת ההצגה היציבה, במילישניות מתחילת הווידאו. */
  startMs: number;
  /** סוף ההצגה היציבה; תמיד אחרי ההתחלה. */
  endMs: number;
  timebase: SpreadTimebase;
  /** קוד החוקר/ת שסימן/ה או תיקן/ה את המקטע לאחרונה – החוקר/ת המחובר/ת. */
  reviewerId: string;
  /** מועד הסימון או התיקון האחרון (RFC 3339). במסד הנתונים נקבע בשרת. */
  reviewedAt: string | null;
  archivedOn: IsoDate | null;
}

/** עמודה מוכרת של קובץ האינדקס (`index.csv`). עמודות אחרות אינן נקראות כלל. */
export type StimulusIndexColumn = 'order' | 'kind' | 'file' | 'page_label';

/**
 * ממצא בבדיקה של סט תמונות (תיקייה מקומית או ZIP). קודים בלבד: ממצא אינו מצטט תוכן
 * מהקובץ, מלבד שם קובץ תמונה שעומד בתבנית שמות הקבצים המותרת.
 */
export type ImageSetIssueCode =
  /** ארכיון ZIP שנדחה (נתיב לא בטוח, הצפנה, קישור, ZIP64, כפילות, פגם או חריגה מהמגבלות). */
  | 'archive_rejected'
  /** שני חלקים של ספר שיש בשניהם אותו קובץ. */
  | 'parts_overlap'
  /** חלק שאין בו תיקיית References. */
  | 'part_without_images'
  /** הדפדפן אינו תומך בפריסת ZIP; אפשר לבחור את התיקייה עצמה. */
  | 'archive_unsupported_browser'
  | 'too_many_files'
  /** סך הבתים של התמונות חורג מהמגבלה. */
  | 'set_too_large'
  | 'index_missing'
  | 'index_duplicate'
  | 'index_unreadable'
  | 'index_empty'
  | 'missing_column'
  | 'duplicate_column'
  | 'too_many_rows'
  | 'malformed_row'
  | 'invalid_order'
  | 'duplicate_order'
  | 'invalid_kind'
  | 'invalid_file_name'
  | 'duplicate_file'
  | 'invalid_page_label'
  | 'no_spread'
  | 'image_missing'
  | 'image_too_large'
  | 'invalid_image';

export interface ImageSetIssue {
  code: ImageSetIssueCode;
  /** מספר השורה בקובץ האינדקס (החל מ-1, כולל שורת הכותרות). */
  line: number | null;
  column: StimulusIndexColumn | null;
  /** שם קובץ התמונה – רק כשהוא עומד בתבנית המותרת. להצגה בלבד; אינו נשמר. */
  file: string | null;
  /** פירוט טכני (קוד), למשל סיבת הדחייה של ארכיון או של PNG. */
  detail: string | null;
}
