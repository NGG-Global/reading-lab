import { crc32 } from '../utils/crc32';

/**
 * כותב ארכיון ZIP ללא דחיסה, בזיכרון. משמש להורדת ספר שנבנה מהתמונות
 * השמורות (שלב 19A) ולארכיוני ההדגמה הסינתטיים.
 */
export function buildStoredZip(entries: readonly { path: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const files = entries.map((entry) => ({ name: encoder.encode(entry.path), data: entry.data, crc: crc32(entry.data) }));
  const localSize = files.reduce((sum, file) => sum + 30 + file.name.length + file.data.length, 0);
  const centralSize = files.reduce((sum, file) => sum + 46 + file.name.length, 0);
  const bytes = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(bytes.buffer);
  /** השדות המשותפים לכותרת המקומית ולמדריך: גרסה, UTF-8, שיטה 0, זמן, סכום ביקורת וגדלים. */
  const common = (offset: number, file: (typeof files)[number]) => {
    view.setUint16(offset, 20, true);
    view.setUint16(offset + 2, 0x0800, true);
    view.setUint32(offset + 10, file.crc, true);
    view.setUint32(offset + 14, file.data.length, true);
    view.setUint32(offset + 18, file.data.length, true);
    view.setUint16(offset + 22, file.name.length, true);
  };
  let local = 0;
  let central = localSize;
  for (const file of files) {
    view.setUint32(local, 0x04034b50, true);
    common(local + 4, file);
    bytes.set(file.name, local + 30);
    bytes.set(file.data, local + 30 + file.name.length);
    view.setUint32(central, 0x02014b50, true);
    view.setUint16(central + 4, 20, true);
    common(central + 6, file);
    view.setUint32(central + 42, local, true);
    bytes.set(file.name, central + 46);
    local += 30 + file.name.length + file.data.length;
    central += 46 + file.name.length;
  }
  view.setUint32(central, 0x06054b50, true);
  view.setUint16(central + 8, files.length, true);
  view.setUint16(central + 10, files.length, true);
  view.setUint32(central + 12, centralSize, true);
  view.setUint32(central + 16, localSize, true);
  return bytes;
}
