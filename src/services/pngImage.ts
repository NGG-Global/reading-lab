import { crc32 } from '../utils/crc32';
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE_PX } from './stimulusRules';

/*
 * בדיקת מבנה של קובץ PNG, ללא פענוח הפיקסלים: חתימה, כותרת IHDR תקינה, סכומי ביקורת
 * של כל הקטעים, נתוני תמונה (IDAT) רצופים, וסיום ב-IEND ללא תוכן אחריו. תמונה מונפשת
 * (APNG) אינה תמונת ייחוס ונדחית. הבדיקה מגינה על הדפדפן מפני קובץ חריג לפני הצגתו.
 */

/** סיבת הדחייה של קובץ שאינו PNG תקין. */
export type PngIssue =
  | 'not_png'
  | 'truncated'
  | 'bad_header'
  | 'bad_checksum'
  | 'too_large'
  | 'animated'
  | 'no_image_data'
  | 'trailing_data';

export type PngInspection =
  | { ok: true; widthPx: number; heightPx: number }
  | { ok: false; issue: PngIssue };

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** עומקי הצבע המותרים לכל סוג צבע, לפי תקן PNG. */
const BIT_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function chunkType(bytes: Uint8Array, offset: number): string | null {
  let type = '';
  for (let index = 0; index < 4; index += 1) {
    const code = bytes[offset + index] ?? 0;
    const isLetter = (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
    if (!isLetter) return null;
    type += String.fromCharCode(code);
  }
  return type;
}

/** בודק את מבנה קובץ ה-PNG ומחזיר את מידותיו. אינו משנה את הקלט. */
export function inspectPng(bytes: Uint8Array): PngInspection {
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, issue: 'too_large' };
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((value, index) => bytes[index] !== value)) {
    return { ok: false, issue: 'not_png' };
  }

  let offset = SIGNATURE.length;
  let widthPx = 0;
  let heightPx = 0;
  let colourType = -1;
  let sawHeader = false;
  let sawPalette = false;
  let imageDataState: 'none' | 'open' | 'closed' = 'none';

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return { ok: false, issue: 'truncated' };
    const length = readUint32(bytes, offset);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) {
      return { ok: false, issue: 'truncated' };
    }
    const type = chunkType(bytes, offset + 4);
    if (type === null) return { ok: false, issue: 'bad_header' };
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (crc32(bytes, offset + 4, dataEnd) !== readUint32(bytes, dataEnd)) {
      return { ok: false, issue: 'bad_checksum' };
    }

    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13) return { ok: false, issue: 'bad_header' };
      widthPx = readUint32(bytes, dataStart);
      heightPx = readUint32(bytes, dataStart + 4);
      const bitDepth = bytes[dataStart + 8] ?? 0;
      colourType = bytes[dataStart + 9] ?? -1;
      const compression = bytes[dataStart + 10];
      const filter = bytes[dataStart + 11];
      const interlace = bytes[dataStart + 12];
      if (widthPx === 0 || heightPx === 0) return { ok: false, issue: 'bad_header' };
      if (!(BIT_DEPTHS[colourType] ?? []).includes(bitDepth)) return { ok: false, issue: 'bad_header' };
      if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) {
        return { ok: false, issue: 'bad_header' };
      }
      if (
        widthPx > MAX_IMAGE_SIDE_PX ||
        heightPx > MAX_IMAGE_SIDE_PX ||
        widthPx * heightPx > MAX_IMAGE_PIXELS
      ) {
        return { ok: false, issue: 'too_large' };
      }
      sawHeader = true;
    } else if (type === 'IHDR') {
      return { ok: false, issue: 'bad_header' };
    } else if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      return { ok: false, issue: 'animated' };
    } else if (type === 'PLTE') {
      if (imageDataState !== 'none') return { ok: false, issue: 'bad_header' };
      sawPalette = true;
    } else if (type === 'IDAT') {
      if (imageDataState === 'closed') return { ok: false, issue: 'bad_header' };
      if (colourType === 3 && !sawPalette) return { ok: false, issue: 'bad_header' };
      imageDataState = 'open';
    } else if (type === 'IEND') {
      if (length !== 0) return { ok: false, issue: 'bad_header' };
      if (imageDataState === 'none') return { ok: false, issue: 'no_image_data' };
      // דבר אינו מותר אחרי סוף הקובץ: תוכן מוסתר אינו נכנס לספרייה.
      if (dataEnd + 4 !== bytes.length) return { ok: false, issue: 'trailing_data' };
      return { ok: true, widthPx, heightPx };
    } else if (imageDataState === 'open') {
      imageDataState = 'closed';
    }
    offset = dataEnd + 4;
  }
  return { ok: false, issue: sawHeader ? 'truncated' : 'bad_header' };
}
