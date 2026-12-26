import type { ArchivePurityIssue } from '../models';
import { parseCsv } from './csv';
import { findEndOfCentralDirectory, u16, u32, type ZipEntry } from './zipArchive';

/*
 * האם מותר לשמור קובץ ZIP מקורי כפי שהוא (שלב 19A).
 *
 * קריאת הסט מתעלמת מקבצים שאינם באינדקס. שמירה של הארכיון הייתה שומרת גם אותם, ולכן
 * ארכיון נשמר רק אם כל בית בו שייך לתוכן שנבדק: האינדקס, תמונות ה-PNG שהוא מונה, תמונת
 * תצוגה מקדימה תקינה ורשומות תיקייה ריקות. ארכיון אחר אינו נשמר; הספר עצמו נשמר, ו-ZIP
 * נקי עם אותם בתים של התמונות נבנה לפי בקשה.
 *
 * `readZipDirectory` כבר דחה נתיב לא בטוח, כפילות, הצפנה, קישור, ZIP64 וחפיפה.
 */

/** שדות נוספים מוכרים, שאינם נושאים תוכן: זמנים ומזהי משתמש של מערכת ההפעלה. */
const HARMLESS_EXTRA_FIELDS = new Set([0x5455, 0x7875, 0x5855, 0x000a]);
const MAX_EXTRA_BYTES = 64;
const DESCRIPTOR_SIGNATURE = 0x08074b50;

const INDEX_COLUMNS = new Set(['order', 'kind', 'file', 'page_label']);

function hasOnlyHarmlessExtra(bytes: Uint8Array, start: number, length: number): boolean {
  if (length > MAX_EXTRA_BYTES) return false;
  let offset = start;
  while (offset + 4 <= start + length) {
    if (!HARMLESS_EXTRA_FIELDS.has(u16(bytes, offset))) return false;
    offset += 4 + u16(bytes, offset + 2);
  }
  return offset === start + length;
}

/** אורך מתאר הנתונים שאחרי הרשומה (0, 12 או 16), או `null` כשהמרווח אינו מתאר תקין. */
function descriptorLength(bytes: Uint8Array, start: number, gap: number, entry: ZipEntry): number | null {
  if (gap === 0) return 0;
  const offset = gap === 16 && u32(bytes, start) === DESCRIPTOR_SIGNATURE ? start + 4 : gap === 12 ? start : null;
  if (offset === null) return null;
  return u32(bytes, offset) === entry.crc32 &&
    u32(bytes, offset + 4) === entry.compressedSize &&
    u32(bytes, offset + 8) === entry.uncompressedSize
    ? gap
    : null;
}

/** בודק שהארכיון מכוסה כולו ברשומות שלו, בלי הערות, מרווחים או שדות לא מוכרים. */
function inspectLayout(bytes: Uint8Array, entries: readonly ZipEntry[]): Set<ArchivePurityIssue> {
  const found = new Set<ArchivePurityIssue>();
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd === null) return found.add('hidden_data');
  if (u16(bytes, eocd + 20) !== 0) found.add('archive_comment');
  const centralOffset = u32(bytes, eocd + 16);

  const spans: { start: number; end: number; entry: ZipEntry }[] = [];
  let offset = centralOffset;
  for (const entry of entries) {
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    if (commentLength !== 0 || !hasOnlyHarmlessExtra(bytes, offset + 46 + nameLength, extraLength)) {
      found.add('entry_metadata');
    }
    const local = u32(bytes, offset + 42);
    if (!hasOnlyHarmlessExtra(bytes, local + 30 + u16(bytes, local + 26), u16(bytes, local + 28))) {
      found.add('entry_metadata');
    }
    if (entry.isDirectory && entry.compressedSize !== 0) found.add('hidden_data');
    spans.push({ start: local, end: entry.dataOffset + entry.compressedSize, entry });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  spans.sort((a, b) => a.start - b.start);
  if ((spans[0]?.start ?? centralOffset) !== 0) found.add('hidden_data');
  spans.forEach((span, index) => {
    const next = spans[index + 1]?.start ?? centralOffset;
    if (descriptorLength(bytes, span.end, next - span.end, span.entry) === null) found.add('hidden_data');
  });
  return found;
}

/** האם יש באינדקס עמודה שאינה מוכרת: היא הייתה נשמרת בלי שנבדקה. */
function hasUnknownIndexColumn(indexBytes: Uint8Array): boolean {
  const parsed = parseCsv(new TextDecoder().decode(indexBytes));
  if (!parsed.ok) return true;
  return (
    parsed.table.malformedRows.length > 0 ||
    parsed.table.headers.some((header) => !INDEX_COLUMNS.has(header.trim().toLowerCase()))
  );
}

/**
 * JPEG שלם שמסתיים בדיוק בסוף הקובץ: סימון פתיחה, מקטעים רצופים, נתוני סריקה וסימון סיום
 * אחד בסוף. נתונים אחרי הסיום (למשל ארכיון מוסתר) נדחים.
 */
export function isCompleteJpeg(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  let scanned = false;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return false;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xd9) return scanned && offset + 2 === bytes.length;
    if (marker < 0xc0 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) return false;
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (length < 2) return false;
    offset += 2 + length;
    if (marker !== 0xda) continue;
    scanned = true;
    // נתוני הסריקה: FF מלווה ב-00 או בסימון אתחול; כל סימון אחר מסיים אותם.
    while (offset + 1 < bytes.length) {
      const next = bytes[offset + 1] ?? 0;
      if (bytes[offset] === 0xff && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
      offset += 1;
    }
  }
  return false;
}

export interface ArchivePurityInput {
  bytes: Uint8Array;
  entries: readonly ZipEntry[];
  /** שמות הרשומות שנבדקו כתמונות של הסט, כפי שהן בארכיון. */
  imageEntries: ReadonlySet<string>;
  /** רשומת האינדקס, ותוכנה. `null` – החלק השני של ספר שנמסר בשני קבצים. */
  index: { name: string; bytes: Uint8Array } | null;
  /** תמונת התצוגה המקדימה, ואם הדפדפן פענח אותה. */
  preview: { name: string; bytes: Uint8Array; decodes: boolean } | null;
  /** תיקיות מותרות: שורש הסט ותיקיית התמונות. */
  folders: ReadonlySet<string>;
}

/** הסיבות שבגללן הארכיון אינו נשמר כפי שהוא. רשימה ריקה – הארכיון נקי. */
export function findArchiveImpurities(input: ArchivePurityInput): ArchivePurityIssue[] {
  const found = inspectLayout(input.bytes, input.entries);
  for (const entry of input.entries) {
    const known = entry.isDirectory
      ? input.folders.has(entry.name)
      : input.imageEntries.has(entry.name) || entry.name === input.index?.name || entry.name === input.preview?.name;
    if (!known) found.add('extra_files');
  }
  if (input.index !== null && hasUnknownIndexColumn(input.index.bytes)) found.add('index_columns');
  if (input.preview !== null && !(input.preview.decodes && isCompleteJpeg(input.preview.bytes))) found.add('invalid_preview');
  return [...found];
}
