import Papa from 'papaparse';
import type { ImportFileErrorCode } from '../models';

const BYTE_ORDER_MARK = '\uFEFF';

/** מספר שורות הנתונים המרבי בקובץ ייבוא. מגן על הדפדפן מפני קובץ חריג בגודלו. */
export const MAX_IMPORT_ROWS = 5000;

/** גודל הקובץ המרבי לייבוא, בבתים. */
export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;

/** טבלה שנקראה מקובץ CSV. כל התאים הם מחרוזות, כפי שהופיעו בקובץ. */
export interface CsvTable {
  /** שורת הכותרות, כפי שהופיעה בקובץ. */
  headers: string[];
  /** שורות הנתונים. כל שורה מיושרת לאורך שורת הכותרות. */
  rows: string[][];
  /** מספרי השורות בקובץ (החל מ-1, כולל שורת הכותרות) של שורות הנתונים. */
  lineNumbers: number[];
  /** מקומות ב-`rows` של שורות שמבנה המירכאות שלהן פגום. */
  malformedRows: number[];
}

export type CsvParseResult =
  | { ok: true; table: CsvTable }
  | { ok: false; error: ImportFileErrorCode };

/**
 * קובץ שמעורבבים בו סוגי סוף שורה: בלי האחדה שורה עלולה להיבלע בסוף השורה שלפניה, ואיתה
 * גם מזהה של הקלטה אחרת.
 */
function withSingleLineBreak(content: string): string {
  const kinds = [/\r\n/, /\r(?!\n)/, /(?:^|[^\r])\n/].filter((pattern) => pattern.test(content));
  return kinds.length > 1 ? content.replace(/\r\n?/g, '\n') : content;
}

/**
 * קורא טקסט CSV לטבלה של מחרוזות.
 *
 * התאים אינם מומרים לטיפוס אחר: קוד נבדק כמו `007` נשאר מחרוזת, ותא ריק נשאר
 * מחרוזת ריקה ולא הופך לאפס. סימן BOM בתחילת הקובץ מוסר, מירכאות ופסיקים בתוך
 * ערך במירכאות נתמכים, ושורות ריקות לגמרי מדולגות. `maxRows` מחליף את מגבלת השורות
 * (ברירת המחדל: `MAX_IMPORT_ROWS`), למשל בקובצי מבטים. `allowNoDataRows` מקבל קובץ שיש
 * בו שורת כותרות בלבד (למשל קובץ AOI ריק של ייצוא Pupil Cloud).
 */
export function parseCsv(
  text: string,
  options: { maxRows?: number; allowNoDataRows?: boolean } = {},
): CsvParseResult {
  const maxRows = options.maxRows ?? MAX_IMPORT_ROWS;
  const content = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  if (content.trim() === '') return { ok: false, error: 'empty' };

  const result = Papa.parse<string[]>(withSingleLineBreak(content), {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: 'greedy',
  });

  const [headerRow, ...dataRows] = result.data;
  if (!headerRow) return { ok: false, error: 'empty' };
  if (dataRows.length === 0 && options.allowNoDataRows !== true) return { ok: false, error: 'no_data_rows' };
  if (dataRows.length > maxRows) return { ok: false, error: 'too_many_rows' };

  const width = headerRow.length;
  const malformed = new Set<number>();
  for (const error of result.errors) {
    // שגיאת מירכאות מדווחת לפי מקום השורה בתוצאה; שורה 0 היא שורת הכותרות.
    if (error.type === 'Quotes' && error.row !== undefined && error.row > 0) {
      malformed.add(error.row - 1);
    }
  }

  return {
    ok: true,
    table: {
      headers: headerRow.map((header) => header),
      // תאים שמעבר לשורת הכותרות שייכים לעמודות לא מוכרות, ואינם נשמרים.
      rows: dataRows.map((row) =>
        Array.from({ length: width }, (_, index) => row[index] ?? ''),
      ),
      lineNumbers: dataRows.map((_, index) => index + 2),
      malformedRows: [...malformed].sort((a, b) => a - b),
    },
  };
}

/** ערך של תא בקובץ מיוצא. `null` – ערך חסר, נכתב כתא ריק ולעולם לא כאפס. */
export type CsvCell = string | number | null;

/** תווים שבהם גיליון אלקטרוני מזהה תחילת נוסחה. */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/**
 * מנטרל ערך שגיליון אלקטרוני עלול לפרש כנוסחה (CSV injection).
 * לערך שמתחיל ב-`=`, `+`, `-`, `@`, טאב או CR – גם לאחר רווחים – מתווסף גרש בתחילתו,
 * כך שהוא מוצג כטקסט ואינו מחושב.
 */
export function neutralizeFormula(value: string): string {
  return FORMULA_TRIGGER.test(value.trimStart()) ? `'${value}` : value;
}

/**
 * מספר בנקודה עשרונית, לעולם לא בכתיב מדעי (למשל `0.0000001` ולא `1e-7`), כדי שתוכנות
 * ניתוח יקראו אותו כמספר רגיל. מספר שאינו סופי אינו נכתב כלל (תא ריק).
 */
export function formatCsvNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  const text = String(value);
  if (!/e/i.test(text)) return text;
  const fixed = value.toFixed(20);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

function toCellText(cell: CsvCell): string {
  if (cell === null) return '';
  // מספרים נכתבים כפי שהם; רק מחרוזות עלולות לשאת נוסחה.
  return typeof cell === 'number' ? formatCsvNumber(cell) : neutralizeFormula(cell);
}

/**
 * כותב טבלה כטקסט CSV בקידוד UTF-8 עם BOM, כדי ש-Excel יציג עברית כהלכה.
 * שורות מסתיימות ב-CRLF, וערכים הכוללים פסיק, מירכאות או שורה חדשה נעטפים במירכאות.
 */
export function toCsv(headers: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const body = Papa.unparse(
    {
      fields: headers.map(neutralizeFormula),
      data: rows.map((row) => row.map(toCellText)),
    },
    { newline: '\r\n' },
  );
  return `${BYTE_ORDER_MARK}${body}\r\n`;
}
