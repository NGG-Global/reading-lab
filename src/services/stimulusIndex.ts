import type {
  ImageSetIssue,
  ImageSetIssueCode,
  ReferenceImageKind,
  StimulusIndexColumn,
} from '../models';
import { parseCsv } from './csv';
import { MAX_IMAGES_PER_EDITION, MAX_SEQUENCE_POSITION, PAGE_LABEL_PATTERN } from './stimulusRules';

/*
 * קריאת קובץ האינדקס של סט תמונות הייחוס (`index.csv`).
 *
 * העמודות המוכרות: `order` (מקום ברצף – מספר שלם חיובי וייחודי), `kind` (`cover`,
 * `title` או `spread`), `file` (שם קובץ ה-PNG בתיקייה `References/`) ו-`page_label`
 * (רשות, להצגה בלבד). הסדר נקבע רק לפי `order`: לא לפי שם הקובץ, לא לפי סדר השורות
 * ולא לפי תווית העמוד. עמודות אחרות אינן נקראות. ממצא אינו מצטט תא מהקובץ, מלבד שם
 * קובץ שעומד בתבנית המותרת.
 */

/** הגודל המרבי של קובץ האינדקס, בבתים. */
export const MAX_INDEX_BYTES = 256 * 1024;

/** שם קובץ תמונה: תווי מזהה בלבד, עד 100 תווים, ללא נתיב, עם הסיומת `.png`. */
export const IMAGE_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.[Pp][Nn][Gg]$/;

const REQUIRED_COLUMNS: readonly StimulusIndexColumn[] = ['order', 'kind', 'file'];
const KNOWN_COLUMNS: readonly StimulusIndexColumn[] = ['order', 'kind', 'file', 'page_label'];
const KINDS: readonly ReferenceImageKind[] = ['cover', 'title', 'spread'];

/** שורה תקינה של האינדקס. */
export interface StimulusIndexEntry {
  sequence: number;
  kind: ReferenceImageKind;
  file: string;
  pageLabel: string | null;
  /** מספר השורה בקובץ (החל מ-1, כולל שורת הכותרות). */
  line: number;
}

export interface StimulusIndexResult {
  /** השורות התקינות, ממוינות לפי `sequence`. */
  entries: StimulusIndexEntry[];
  issues: ImageSetIssue[];
}

function issue(
  code: ImageSetIssueCode,
  line: number | null = null,
  column: StimulusIndexColumn | null = null,
  file: string | null = null,
): ImageSetIssue {
  return { code, line, column, file, detail: null };
}

function isKnownColumn(value: string): value is StimulusIndexColumn {
  return (KNOWN_COLUMNS as readonly string[]).includes(value);
}

function isKind(value: string): value is ReferenceImageKind {
  return (KINDS as readonly string[]).includes(value);
}

/** האם שם הקובץ עומד בתבנית שמות קובצי התמונה. */
export function isImageFileName(value: string): boolean {
  return IMAGE_FILE_NAME_PATTERN.test(value);
}

/** קורא את טקסט האינדקס. הפונקציה טהורה ואינה ניגשת לקבצים. */
export function parseStimulusIndex(text: string): StimulusIndexResult {
  const parsed = parseCsv(text);
  if (!parsed.ok) {
    return {
      entries: [],
      issues: [issue(parsed.error === 'too_many_rows' ? 'too_many_rows' : 'index_empty')],
    };
  }
  const { table } = parsed;

  const columnIndex = new Map<StimulusIndexColumn, number>();
  const issues: ImageSetIssue[] = [];
  table.headers.forEach((header, index) => {
    const name = header.trim().toLowerCase();
    if (!isKnownColumn(name)) return;
    if (columnIndex.has(name)) {
      issues.push(issue('duplicate_column', 1, name));
      return;
    }
    columnIndex.set(name, index);
  });
  for (const column of REQUIRED_COLUMNS) {
    if (!columnIndex.has(column)) issues.push(issue('missing_column', 1, column));
  }
  if (issues.length > 0) return { entries: [], issues };
  if (table.rows.length > MAX_IMAGES_PER_EDITION) {
    return { entries: [], issues: [issue('too_many_rows')] };
  }

  const cell = (row: readonly string[], column: StimulusIndexColumn): string => {
    const index = columnIndex.get(column);
    return index === undefined ? '' : (row[index] ?? '').trim();
  };

  const malformed = new Set(table.malformedRows);
  const seenOrders = new Set<number>();
  const seenFiles = new Set<string>();
  const entries: StimulusIndexEntry[] = [];

  table.rows.forEach((row, rowIndex) => {
    const line = table.lineNumbers[rowIndex] ?? rowIndex + 2;
    if (malformed.has(rowIndex)) {
      issues.push(issue('malformed_row', line));
      return;
    }
    let valid = true;

    const orderText = cell(row, 'order');
    let sequence: number | null = null;
    if (/^[1-9]\d{0,2}$/.test(orderText) && Number(orderText) <= MAX_SEQUENCE_POSITION) {
      sequence = Number(orderText);
      if (seenOrders.has(sequence)) {
        issues.push(issue('duplicate_order', line, 'order'));
        valid = false;
      }
      seenOrders.add(sequence);
    } else {
      issues.push(issue('invalid_order', line, 'order'));
      valid = false;
    }

    const kindText = cell(row, 'kind').toLowerCase();
    const kind = isKind(kindText) ? kindText : null;
    if (kind === null) {
      issues.push(issue('invalid_kind', line, 'kind'));
      valid = false;
    }

    const file = cell(row, 'file');
    if (isImageFileName(file)) {
      // מערכות קבצים רבות אינן מבחינות בין אותיות גדולות לקטנות.
      const key = file.toLowerCase();
      if (seenFiles.has(key)) {
        issues.push(issue('duplicate_file', line, 'file', file));
        valid = false;
      }
      seenFiles.add(key);
    } else {
      issues.push(issue('invalid_file_name', line, 'file'));
      valid = false;
    }

    const labelText = cell(row, 'page_label');
    const pageLabel = labelText === '' ? null : labelText;
    if (pageLabel !== null && !PAGE_LABEL_PATTERN.test(pageLabel)) {
      issues.push(issue('invalid_page_label', line, 'page_label'));
      valid = false;
    }

    if (valid && sequence !== null && kind !== null) {
      entries.push({ sequence, kind, file, pageLabel, line });
    }
  });

  if (issues.length === 0 && !entries.some((entry) => entry.kind === 'spread')) {
    issues.push(issue('no_spread'));
  }
  entries.sort((a, b) => a.sequence - b.sequence);
  return { entries, issues };
}
