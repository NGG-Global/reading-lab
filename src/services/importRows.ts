import { z } from 'zod';
import type {
  ColumnMapping,
  ImportedBook,
  ImportedQuestionnaire,
  ImportField,
  ImportIssueCode,
  Sex,
  Story,
} from '../models';
import { cleanText } from './importFields';
import { MAX_IDENTIFIER_LENGTH } from './validationErrors';

/**
 * קוד נבדק: מחרוזת של אותיות לטיניות, ספרות, מקף וקו תחתון. הקוד נשמר כפי שהוזן –
 * אפסים מובילים וסיומת אות (`003a`, `003b`) אינם משתנים.
 */
const participantCodeSchema = z
  .string()
  .min(1)
  .max(MAX_IDENTIFIER_LENGTH)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

/** מספר עשרוני רגיל בלבד. כתיב מדעי, פסיק עשרוני וטקסט אינם מומרים. */
const decimalTextSchema = z.string().regex(/^\d+(\.\d+)?$/);
const ageMonthsSchema = z.number().positive();
const serialNumberSchema = z.string().regex(/^\d{1,6}$/);

const SEX_VALUES: Readonly<Record<string, Sex>> = {
  בן: 'male',
  זכר: 'male',
  ז: 'male',
  male: 'male',
  m: 'male',
  בת: 'female',
  נקבה: 'female',
  נ: 'female',
  female: 'female',
  f: 'female',
};

const QUESTIONNAIRE_VALUES: Readonly<Record<string, ImportedQuestionnaire>> = {
  כן: 'completed',
  yes: 'completed',
  לא: 'not_completed',
  no: 'not_completed',
};

const PRINTED_LANGUAGES: Readonly<Record<string, 'hebrew' | 'english'>> = {
  עברית: 'hebrew',
  אנגלית: 'english',
};

/**
 * מקף, קו מפריד או מקף עברי – לבדם בתא. גרש מוביל מותר: כך נכתב מקף בקובץ
 * שיוצא מהמערכת, לאחר נטרול נוסחאות.
 */
const DASH_ONLY = /^'?[-\u2010-\u2015\u05BE\u2212]+$/;
/** שם הספר ואחריו השפה בסוגריים, למשל "לא משנה מה (אנגלית)". */
const TITLE_WITH_LANGUAGE = /^(.*?)\s*\(([^()]*)\)$/;

/** שורה מהקובץ לאחר פענוח. מכילה רק ערכים של שדות מותרים, לאחר נרמול. */
export interface ParsedImportRow {
  /** מספר השורה בקובץ, כולל שורת הכותרות. */
  lineNumber: number;
  serialNumber: string | null;
  /** קוד הנבדק כפי שהופיע בקובץ. `null` – חסר או אינו תקין. */
  code: string | null;
  /** גיל בחודשים. `null` – התא ריק או שהערך לא זוהה; לעולם לא אפס. */
  ageMonths: number | null;
  sex: Sex;
  firstBook: ImportedBook;
  secondBook: ImportedBook;
  questionnaire: ImportedQuestionnaire;
  issues: ImportIssueCode[];
}

function readCell(cells: readonly string[], mapping: ColumnMapping, field: ImportField): string {
  const column = mapping[field];
  return column === null ? '' : cleanText(cells[column] ?? '');
}

function findStoryId(stories: readonly Story[], title: string): string | null {
  const wanted = title.toLowerCase();
  return (
    stories.find(
      (story) =>
        cleanText(story.titleHe).toLowerCase() === wanted ||
        cleanText(story.titleEn).toLowerCase() === wanted,
    )?.id ?? null
  );
}

/** מפענח תא "ספר": שם הספר והשפה שבסוגריים. */
export function parseBookCell(value: string, stories: readonly Story[]): ImportedBook {
  const text = cleanText(value);
  if (text === '') return { kind: 'empty' };
  if (DASH_ONLY.test(text)) return { kind: 'dash' };

  const match = TITLE_WITH_LANGUAGE.exec(text);
  const title = cleanText(match?.[1] ?? text);
  const language = cleanText(match?.[2] ?? '');
  const storyId = findStoryId(stories, title);
  const printedLanguage = PRINTED_LANGUAGES[language] ?? null;

  if (storyId === null && printedLanguage === null) return { kind: 'unrecognized' };
  return { kind: 'book', storyId, printedLanguage };
}

function isFullyRecognized(book: ImportedBook): boolean {
  return book.kind !== 'book' || (book.storyId !== null && book.printedLanguage !== null);
}

/**
 * מפענח שורה אחת לפי מיפוי העמודות. רק עמודות שמופו לשדה מותר נקראות.
 *
 * ערך שלא זוהה אינו מנוחש: הוא נשמר כחסר ומסומן לבדיקה. הממצאים מתארים את סוג
 * הבעיה בלבד ואינם כוללים את תוכן התא.
 */
export function parseImportRow(
  cells: readonly string[],
  mapping: ColumnMapping,
  stories: readonly Story[],
  lineNumber: number,
  isMalformed = false,
): ParsedImportRow {
  const row: ParsedImportRow = {
    lineNumber,
    serialNumber: null,
    code: null,
    ageMonths: null,
    sex: 'unknown',
    firstBook: { kind: 'empty' },
    secondBook: { kind: 'empty' },
    questionnaire: 'unknown',
    issues: [],
  };
  if (isMalformed) {
    row.issues.push('malformed_row');
    return row;
  }

  const serial = serialNumberSchema.safeParse(readCell(cells, mapping, 'serialNumber'));
  row.serialNumber = serial.success ? serial.data : null;

  const codeText = readCell(cells, mapping, 'participantCode');
  const code = participantCodeSchema.safeParse(codeText);
  if (code.success) {
    row.code = code.data;
  } else {
    row.issues.push(codeText === '' ? 'missing_code' : 'invalid_code');
  }

  const ageText = readCell(cells, mapping, 'ageMonths');
  if (ageText !== '') {
    if (!decimalTextSchema.safeParse(ageText).success) {
      row.issues.push('age_not_a_number');
    } else {
      const age = ageMonthsSchema.safeParse(Number(ageText));
      if (age.success) {
        row.ageMonths = age.data;
      } else {
        row.issues.push('age_not_positive');
      }
    }
  }

  const sexText = readCell(cells, mapping, 'sex').toLowerCase();
  if (sexText !== '') {
    const sex = SEX_VALUES[sexText];
    if (sex) {
      row.sex = sex;
    } else {
      row.issues.push('sex_unrecognized');
    }
  }

  row.firstBook = parseBookCell(readCell(cells, mapping, 'firstBook'), stories);
  row.secondBook = parseBookCell(readCell(cells, mapping, 'secondBook'), stories);
  if (row.firstBook.kind === 'dash') row.issues.push('first_book_dash');
  if (row.secondBook.kind === 'dash') row.issues.push('second_book_dash');
  if (row.firstBook.kind === 'unrecognized' || !isFullyRecognized(row.firstBook)) {
    row.issues.push('first_book_unrecognized');
  }
  if (row.secondBook.kind === 'unrecognized' || !isFullyRecognized(row.secondBook)) {
    row.issues.push('second_book_unrecognized');
  }
  if (row.firstBook.kind === 'book' && row.secondBook.kind === 'book') {
    const { firstBook, secondBook } = row;
    if (firstBook.printedLanguage !== null && firstBook.printedLanguage === secondBook.printedLanguage) {
      row.issues.push('books_same_language');
    }
    if (firstBook.storyId !== null && firstBook.storyId === secondBook.storyId) {
      row.issues.push('books_same_story');
    }
  }

  const questionnaireText = readCell(cells, mapping, 'questionnaireCompleted').toLowerCase();
  if (questionnaireText !== '') {
    const questionnaire = QUESTIONNAIRE_VALUES[questionnaireText];
    if (questionnaire) {
      row.questionnaire = questionnaire;
    } else {
      row.issues.push('questionnaire_unrecognized');
    }
  }

  return row;
}

/**
 * האם יש בשורה שדה ניסוי כלשהו. כששדות הניסוי ריקים לגמרי אין ראיה לכך שהניסוי
 * התקיים, ולכן נוצר הנבדק/ת בלבד, ללא רשומת ניסוי. התאריך הנוכחי אינו משמש להסקה.
 */
export function hasExperimentData(row: ParsedImportRow): boolean {
  return (
    row.ageMonths !== null ||
    row.issues.includes('age_not_a_number') ||
    row.issues.includes('age_not_positive') ||
    row.firstBook.kind !== 'empty' ||
    row.secondBook.kind !== 'empty'
  );
}
