import { crc32 } from '../utils/crc32';

/* קידוד PNG אמיתי (8 סיביות, דחיסת zlib מסוג "stored"), בלי תלות ב-canvas של הדפדפן. */

function uint32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  out.set(uint32(data.length), 0);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  out.set(uint32(crc32(out, 4, 8 + data.length)), 8 + data.length);
  return out;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** עוטף נתונים בזרם zlib ללא דחיסה (בלוקים מסוג stored). */
export function zlibStored(raw: Uint8Array): Uint8Array {
  const blockCount = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let offset = 2;
  for (let block = 0; block < blockCount; block += 1) {
    const start = block * 65535;
    const length = Math.min(65535, raw.length - start);
    out[offset] = block === blockCount - 1 ? 1 : 0;
    out[offset + 1] = length & 0xff;
    out[offset + 2] = (length >>> 8) & 0xff;
    out[offset + 3] = ~length & 0xff;
    out[offset + 4] = (~length >>> 8) & 0xff;
    out.set(raw.subarray(start, start + length), offset + 5);
    offset += 5 + length;
  }
  out.set(uint32(adler32(raw)), offset);
  return out;
}

function encodePng(widthPx: number, heightPx: number, pixels: Uint8Array, channels: 3 | 4): Uint8Array {
  const stride = widthPx * channels;
  if (pixels.length !== stride * heightPx) throw new RangeError('Pixel data does not match the size');
  const raw = new Uint8Array(heightPx * (1 + stride));
  for (let row = 0; row < heightPx; row += 1) {
    // כל שורה מתחילה בבית מסנן 0 (ללא סינון).
    raw.set(pixels.subarray(row * stride, (row + 1) * stride), row * (1 + stride) + 1);
  }
  const header = new Uint8Array([...uint32(widthPx), ...uint32(heightPx), 8, channels === 3 ? 2 : 6, 0, 0, 0]);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlibStored(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** מקודד פיקסלים בפורמט RGB (שלושה בתים לפיקסל, שורה אחר שורה) לקובץ PNG. */
export function encodeRgbPng(widthPx: number, heightPx: number, rgb: Uint8Array): Uint8Array {
  return encodePng(widthPx, heightPx, rgb, 3);
}

/** כמו `encodeRgbPng`, עם ערוץ שקיפות (ארבעה בתים לפיקסל). */
export function encodeRgbaPng(widthPx: number, heightPx: number, rgba: Uint8Array): Uint8Array {
  return encodePng(widthPx, heightPx, rgba, 4);
}
