import { crc32 } from '../utils/crc32';

/*
 * בונה ארכיוני ZIP ותמונות PNG סינתטיים בקוד הבדיקה, כדי שלא יתווסף לריפו אף קובץ
 * בינארי. הבונה מאפשר להזריק פגמים במכוון: שם לא בטוח, הצפנה, קישור סמלי, סכום
 * ביקורת שגוי, גודל מוצהר שגוי ושדה ZIP64.
 */

export interface ZipFixtureEntry {
  name: string;
  /** התוכן לאחר פריסה. ברירת מחדל: ריק. */
  data?: Uint8Array;
  /** 0 – ללא דחיסה; 8 – deflate. ברירת מחדל: 0. */
  method?: 0 | 8;
  /** נתונים דחוסים מוכנים (עבור `method: 8`). */
  compressed?: Uint8Array;
  flags?: number;
  /** גרסת היוצר (הבית העליון: 3 – יוניקס). */
  madeBy?: number;
  externalAttributes?: number;
  /** סכום ביקורת מוצהר במקום המחושב. */
  crc?: number;
  /** גודל מוצהר לאחר פריסה במקום האמיתי. */
  declaredSize?: number;
  /** שדה נוסף במדריך המרכזי. */
  extra?: Uint8Array;
}

export interface ZipFixture {
  bytes: Uint8Array;
  /** מקום כל רשומה במדריך המרכזי. */
  centralOffsets: number[];
  /** מקום הכותרת המקומית של כל רשומה. */
  localOffsets: number[];
  centralOffset: number;
}

const encoder = new TextEncoder();

export function writeU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}

export function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** דחיסת deflate גולמית דרך CompressionStream (זמין ב-Node וב-jsdom). */
export async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const writing = (async () => {
    await writer.write(data.slice());
    await writer.close();
  })();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  await writing;
  return concatBytes(chunks);
}

export function buildZip(
  entries: readonly ZipFixtureEntry[],
  options: { comment?: Uint8Array; trailing?: Uint8Array } = {},
): ZipFixture {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  const localOffsets: number[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data ?? new Uint8Array(0);
    const method = entry.method ?? 0;
    const payload = method === 8 ? (entry.compressed ?? data) : data;
    const crc = entry.crc ?? crc32(data);
    const size = entry.declaredSize ?? data.length;
    const flags = (entry.flags ?? 0) | 0x0800;

    const local = new Uint8Array(30 + name.length + payload.length);
    writeU32(local, 0, 0x04034b50);
    writeU16(local, 4, 20);
    writeU16(local, 6, flags);
    writeU16(local, 8, method);
    writeU32(local, 14, crc);
    writeU32(local, 18, payload.length);
    writeU32(local, 22, size);
    writeU16(local, 26, name.length);
    local.set(name, 30);
    local.set(payload, 30 + name.length);
    localOffsets.push(offset);
    locals.push(local);

    const extra = entry.extra ?? new Uint8Array(0);
    const central = new Uint8Array(46 + name.length + extra.length);
    writeU32(central, 0, 0x02014b50);
    writeU16(central, 4, entry.madeBy ?? 20);
    writeU16(central, 6, 20);
    writeU16(central, 8, flags);
    writeU16(central, 10, method);
    writeU32(central, 16, crc);
    writeU32(central, 20, payload.length);
    writeU32(central, 24, size);
    writeU16(central, 28, name.length);
    writeU16(central, 30, extra.length);
    writeU32(central, 38, entry.externalAttributes ?? 0);
    writeU32(central, 42, offset);
    central.set(name, 46);
    central.set(extra, 46 + name.length);
    centrals.push(central);
    offset += local.length;
  }
  const centralOffset = offset;
  const centralOffsets: number[] = [];
  let cursor = centralOffset;
  for (const central of centrals) {
    centralOffsets.push(cursor);
    cursor += central.length;
  }
  const centralSize = cursor - centralOffset;
  const comment = options.comment ?? new Uint8Array(0);
  const end = new Uint8Array(22 + comment.length);
  writeU32(end, 0, 0x06054b50);
  writeU16(end, 8, entries.length);
  writeU16(end, 10, entries.length);
  writeU32(end, 12, centralSize);
  writeU32(end, 16, centralOffset);
  writeU16(end, 20, comment.length);
  end.set(comment, 22);
  return {
    bytes: concatBytes([...locals, ...centrals, end, options.trailing ?? new Uint8Array(0)]),
    centralOffsets,
    localOffsets,
    centralOffset,
  };
}

/* ---------- PNG ---------- */

export const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  writeU32BE(out, 8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export function writeU32BE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

/** כותרת IHDR: רוחב, גובה, 8 סיביות, RGB. */
export function ihdr(widthPx: number, heightPx: number, overrides: Partial<Record<'depth' | 'colour' | 'interlace', number>> = {}): Uint8Array {
  const data = new Uint8Array(13);
  writeU32BE(data, 0, widthPx);
  writeU32BE(data, 4, heightPx);
  data[8] = overrides.depth ?? 8;
  data[9] = overrides.colour ?? 2;
  data[12] = overrides.interlace ?? 0;
  return pngChunk('IHDR', data);
}

/** מפרק PNG לקטעים (מקום, סוג). */
export function listPngChunks(bytes: Uint8Array): { offset: number; type: string; length: number }[] {
  const chunks: { offset: number; type: string; length: number }[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length =
      (((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>>
      0;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    chunks.push({ offset, type, length });
    offset += 12 + length;
  }
  return chunks;
}
