import { crc32 } from '../utils/crc32';

/*
 * קריאה של ארכיון ZIP בזיכרון הדפדפן, בלי ספרייה חיצונית ובלי לכתוב דבר לדיסק.
 *
 * הקורא מחמיר במכוון: כל שם קובץ בארכיון נבדק, וארכיון שיש בו נתיב לא בטוח (נתיב
 * מוחלט, `..`, לוכסן הפוך, אות כונן או תו בקרה), קישור סמלי, הצפנה, ZIP64, ריבוי
 * דיסקים, שמות כפולים או רשומות חופפות – נדחה כולו. רק הקבצים שהמערכת צריכה נפרסים,
 * והפריסה נעצרת ברגע שהיא חורגת מהגודל שהוצהר או מהמגבלה, כך שארכיון "פצצה" אינו
 * מתרחב בזיכרון. סכום הביקורת (CRC-32) של כל קובץ שנפרס נבדק.
 */

/** סיבת הדחייה של ארכיון או של קובץ בתוכו. */
export type ZipIssue =
  | 'not_zip'
  | 'too_large'
  | 'too_many_entries'
  | 'unsafe_path'
  | 'duplicate_entry'
  | 'encrypted'
  | 'symlink'
  | 'unsupported'
  | 'corrupt'
  | 'expansion_limit'
  | 'inflate_unavailable';

/** מגבלות הקריאה. ערכים זמניים, מתועדים בשאלה הפתוחה של שלב 12. */
export interface ZipLimits {
  /** גודל הארכיון המרבי, בבתים. */
  maxArchiveBytes: number;
  /** מספר הרשומות המרבי בארכיון (כולל תיקיות וקבצים שאינם בשימוש). */
  maxEntries: number;
  /** הגודל המרבי של קובץ אחד לאחר פריסה, בבתים. */
  maxEntryBytes: number;
  /** יחס הדחיסה המרבי של קובץ שגודלו לאחר פריסה עולה על מגה-בית אחד. */
  maxCompressionRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxArchiveBytes: 512 * 1024 * 1024,
  maxEntries: 1000,
  maxEntryBytes: 50 * 1024 * 1024,
  maxCompressionRatio: 100,
};

/** רשומה במדריך המרכזי של הארכיון. */
export interface ZipEntry {
  /** השם המלא בארכיון, עם לוכסנים רגילים. */
  name: string;
  isDirectory: boolean;
  /** 0 – ללא דחיסה, 8 – deflate. שיטה אחרת נדחית בפריסה. */
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  /** תחילת הנתונים הדחוסים בארכיון (אחרי הכותרת המקומית). */
  dataOffset: number;
}

export type ZipDirectoryResult =
  | { ok: true; entries: ZipEntry[] }
  | { ok: false; issue: ZipIssue };

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_COMMENT = 0xffff;

export function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

export function u32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/**
 * שם שאינו בטוח לפריסה: ריק, ארוך מדי, מוחלט, עם אות כונן, לוכסן הפוך, תו בקרה,
 * או מקטע `.`/`..`. שם כזה נדחה גם כשהקובץ עצמו אינו בשימוש.
 */
export function isUnsafeEntryName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return true;
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\\')) return true;
  // eslint-disable-next-line no-control-regex -- תווי בקרה הם בדיוק מה שנבדק כאן.
  if (/[\u0000-\u001f\u007f]/.test(name)) return true;
  const segments = name.endsWith('/') ? name.slice(0, -1).split('/') : name.split('/');
  return segments.some((segment) => segment === '' || segment === '.' || segment === '..');
}

function decodeName(bytes: Uint8Array, utf8: boolean): string | null {
  if (utf8) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
  // ללא סימון UTF-8 השם בקידוד מקומי שאינו ידוע. השמות שהמערכת מחפשת הם ASCII בלבד,
  // ולכן כל בית מעבר ל-ASCII נשמר כתו נפרד: הבדיקות על התווים המסוכנים נשארות מדויקות.
  return String.fromCharCode(...bytes);
}

/** מאתר את רשומת הסיום של הארכיון. הערת הארכיון חייבת להסתיים בדיוק בסוף הקובץ. */
export function findEndOfCentralDirectory(bytes: Uint8Array): number | null {
  const earliest = Math.max(0, bytes.length - 22 - MAX_COMMENT);
  for (let offset = bytes.length - 22; offset >= earliest; offset -= 1) {
    if (u32(bytes, offset) === EOCD_SIGNATURE && offset + 22 + u16(bytes, offset + 20) === bytes.length) {
      return offset;
    }
  }
  return null;
}

/**
 * קורא את המדריך המרכזי ובודק כל רשומה. אינו פורס דבר. ארכיון שאינו עומד בכללים
 * נדחה כולו, עם סיבה אחת.
 */
export function readZipDirectory(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipDirectoryResult {
  const fail = (issue: ZipIssue): ZipDirectoryResult => ({ ok: false, issue });
  if (bytes.length > limits.maxArchiveBytes) return fail('too_large');
  if (bytes.length < 22) return fail('not_zip');
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd === null) return fail('not_zip');

  const diskNumber = u16(bytes, eocd + 4);
  const centralDisk = u16(bytes, eocd + 6);
  const entriesOnDisk = u16(bytes, eocd + 8);
  const totalEntries = u16(bytes, eocd + 10);
  const centralSize = u32(bytes, eocd + 12);
  const centralOffset = u32(bytes, eocd + 16);
  if (
    (eocd >= 20 && u32(bytes, eocd - 20) === ZIP64_LOCATOR_SIGNATURE) ||
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    return fail('unsupported');
  }
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== totalEntries) return fail('unsupported');
  if (totalEntries > limits.maxEntries) return fail('too_many_entries');
  // המדריך המרכזי מסתיים בדיוק ברשומת הסיום: אין נתונים מוסתרים לפניו או אחריו.
  if (centralOffset + centralSize !== eocd) return fail('corrupt');

  const entries: ZipEntry[] = [];
  const namesSeen = new Set<string>();
  const spans: { start: number; end: number }[] = [];
  let offset = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > eocd || u32(bytes, offset) !== CENTRAL_SIGNATURE) return fail('corrupt');
    const madeBy = u16(bytes, offset + 4);
    const flags = u16(bytes, offset + 8);
    const method = u16(bytes, offset + 10);
    const crc = u32(bytes, offset + 16);
    const compressedSize = u32(bytes, offset + 20);
    const uncompressedSize = u32(bytes, offset + 24);
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    const startDisk = u16(bytes, offset + 34);
    const externalAttributes = u32(bytes, offset + 38);
    const localOffset = u32(bytes, offset + 42);
    const recordEnd = offset + 46 + nameLength + extraLength + commentLength;
    if (recordEnd > eocd) return fail('corrupt');

    if (flags & 0x0001 || flags & 0x0040) return fail('encrypted');
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff ||
      startDisk !== 0
    ) {
      return fail('unsupported');
    }
    // שדה נוסף מסוג ZIP64 (0x0001) אינו נתמך.
    for (let extra = offset + 46 + nameLength; extra + 4 <= offset + 46 + nameLength + extraLength; ) {
      if (u16(bytes, extra) === 0x0001) return fail('unsupported');
      extra += 4 + u16(bytes, extra + 2);
    }
    // קישור סמלי (מערכת יוניקס): ייתכן שהוא מפנה אל מחוץ לארכיון.
    const fileType = (externalAttributes >>> 16) & 0o170000;
    if (madeBy >>> 8 === 3 && fileType === 0o120000) return fail('symlink');

    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
    const name = decodeName(nameBytes, (flags & 0x0800) !== 0);
    if (name === null || isUnsafeEntryName(name)) return fail('unsafe_path');
    // שני שמות שנבדלים רק בגודל האותיות מתנגשים במערכות קבצים רבות.
    const folded = name.toLowerCase();
    if (namesSeen.has(folded)) return fail('duplicate_entry');
    namesSeen.add(folded);

    if (localOffset + 30 > centralOffset || u32(bytes, localOffset) !== LOCAL_SIGNATURE) {
      return fail('corrupt');
    }
    const localFlags = u16(bytes, localOffset + 6);
    if (localFlags & 0x0001 || localFlags & 0x0040) return fail('encrypted');
    const localNameLength = u16(bytes, localOffset + 26);
    const localExtraLength = u16(bytes, localOffset + 28);
    if (localNameLength !== nameLength) return fail('corrupt');
    for (let byte = 0; byte < nameLength; byte += 1) {
      if (bytes[localOffset + 30 + byte] !== nameBytes[byte]) return fail('corrupt');
    }
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataOffset + compressedSize;
    if (dataEnd > centralOffset) return fail('corrupt');
    spans.push({ start: localOffset, end: dataEnd });

    entries.push({
      name,
      isDirectory: name.endsWith('/'),
      method,
      compressedSize,
      uncompressedSize,
      crc32: crc,
      dataOffset,
    });
    offset = recordEnd;
  }
  if (offset !== eocd) return fail('corrupt');

  // רשומות חופפות (טכניקה מוכרת של ארכיון "פצצה") נדחות.
  spans.sort((a, b) => a.start - b.start);
  for (let index = 1; index < spans.length; index += 1) {
    const previous = spans[index - 1];
    const current = spans[index];
    if (previous !== undefined && current !== undefined && current.start < previous.end) {
      return fail('corrupt');
    }
  }
  return { ok: true, entries };
}

export type ZipExtractResult = { ok: true; data: Uint8Array } | { ok: false; issue: ZipIssue };

/** מפרק נתוני deflate גולמיים, ונעצר ברגע שהפלט עולה על `limit` בתים. */
async function inflateRaw(input: Uint8Array, limit: number): Promise<Uint8Array | 'limit' | 'corrupt' | 'unavailable'> {
  const Decompression = (globalThis as { DecompressionStream?: typeof DecompressionStream })
    .DecompressionStream;
  if (Decompression === undefined) return 'unavailable';
  let stream: DecompressionStream;
  try {
    stream = new Decompression('deflate-raw');
  } catch {
    return 'unavailable';
  }
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const CHUNK = 1024 * 1024;
  // הכתיבה רצה במקביל לקריאה, כדי שלחץ חוזר בזרם לא יעצור אותה.
  const writing = (async () => {
    for (let start = 0; start < input.length; start += CHUNK) {
      // עותק של המקטע: הזרם מקבל רק מערך שמבוסס על ArrayBuffer רגיל.
      await writer.write(input.slice(start, Math.min(input.length, start + CHUNK)));
    }
    await writer.close();
  })().catch(() => undefined);

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        await writer.abort().catch(() => undefined);
        return 'limit';
      }
      chunks.push(value);
    }
  } catch {
    await writer.abort().catch(() => undefined);
    return 'corrupt';
  }
  await writing;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * פורס קובץ אחד מהארכיון. הגודל שהוצהר, יחס הדחיסה והמגבלה נבדקים לפני הפריסה ובמהלכה;
 * בסופה נבדקים הגודל בפועל וסכום הביקורת.
 */
export async function extractZipEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Promise<ZipExtractResult> {
  if (entry.isDirectory) return { ok: false, issue: 'corrupt' };
  if (entry.uncompressedSize > limits.maxEntryBytes) return { ok: false, issue: 'expansion_limit' };
  if (
    entry.uncompressedSize > 1024 * 1024 &&
    entry.uncompressedSize > Math.max(1, entry.compressedSize) * limits.maxCompressionRatio
  ) {
    return { ok: false, issue: 'expansion_limit' };
  }
  const raw = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) return { ok: false, issue: 'corrupt' };
    data = raw.slice();
  } else if (entry.method === 8) {
    const inflated = await inflateRaw(raw, entry.uncompressedSize);
    if (inflated === 'limit') return { ok: false, issue: 'expansion_limit' };
    if (inflated === 'corrupt') return { ok: false, issue: 'corrupt' };
    if (inflated === 'unavailable') return { ok: false, issue: 'inflate_unavailable' };
    data = inflated;
  } else {
    return { ok: false, issue: 'unsupported' };
  }
  if (data.length !== entry.uncompressedSize || crc32(data) !== entry.crc32) {
    return { ok: false, issue: 'corrupt' };
  }
  return { ok: true, data };
}
