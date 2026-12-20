/*
 * מידות של תמונת ייחוס מתוך הכותרת בלבד, בלי לפענח פיקסלים (שלב 16): ב-PNG – קטע IHDR;
 * ב-JPEG – קטע ה-SOF הראשון. נדרש כדי לבדוק שהקואורדינטות שבייצוא Pupil Cloud נמדדו
 * באותה מערכת צירים כמו הגדרת ה-AOI. כיוון EXIF אינו מוחל: המידות הן של הפיקסלים כפי
 * שנשמרו בקובץ (שאלה פתוחה, לבדיקה מול ייצוא אמיתי).
 */

export interface ImageDimensions {
  widthPx: number;
  heightPx: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** גבול סביר לצד של תמונה (פיקסלים); מעבר לו המידות אינן מתקבלות. */
const MAX_SIDE_PX = 65_535;

function uint16(bytes: Uint8Array, offset: number): number | null {
  const high = bytes[offset];
  const low = bytes[offset + 1];
  return high === undefined || low === undefined ? null : (high << 8) | low;
}

function uint32(bytes: Uint8Array, offset: number): number | null {
  const high = uint16(bytes, offset);
  const low = uint16(bytes, offset + 2);
  return high === null || low === null ? null : high * 65_536 + low;
}

function valid(widthPx: number | null, heightPx: number | null): ImageDimensions | null {
  if (widthPx === null || heightPx === null) return null;
  if (widthPx < 1 || heightPx < 1 || widthPx > MAX_SIDE_PX || heightPx > MAX_SIDE_PX) return null;
  return { widthPx, heightPx };
}

function pngDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  // הקטע הראשון חייב להיות IHDR באורך 13.
  if (uint32(bytes, 8) !== 13) return null;
  const type = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (type !== 'IHDR') return null;
  return valid(uint32(bytes, 16), uint32(bytes, 20));
}

/** סמני SOF (תחילת מסגרת) של JPEG: C0–CF, מלבד DHT (C4), JPG (C8) ו-DAC (CC). */
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function jpegDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    // בתי מילוי 0xFF לפני הסמן.
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    if (marker === undefined) return null;
    offset += 1;
    // סמנים ללא אורך.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    // סוף התמונה או תחילת הנתונים לפני מסגרת – אין מידות.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = uint16(bytes, offset);
    if (length === null || length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (length < 7) return null;
      return valid(uint16(bytes, offset + 5), uint16(bytes, offset + 3));
    }
    offset += length;
  }
  return null;
}

/**
 * מידות התמונה לפי תוכן הקובץ (לא לפי הסיומת): PNG או JPEG. `null` – הקובץ אינו אחד מהם,
 * או שהכותרת אינה תקינה.
 */
export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  return pngDimensions(bytes) ?? jpegDimensions(bytes);
}
