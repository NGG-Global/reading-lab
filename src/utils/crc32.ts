/*
 * CRC-32 (IEEE 802.3, הפולינום ההפוך 0xEDB88320), כפי שהוא מוגדר בתקני PNG ו-ZIP.
 * משמש לבדיקת שלמות של קטעי PNG ושל קבצים בארכיון ZIP, ולבניית תמונות סינתטיות.
 */

const TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** ממשיך חישוב CRC-32 מערך קודם (`0` בתחילת החישוב). */
export function updateCrc32(crc: number, bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = ~crc >>> 0;
  for (let index = start; index < end; index += 1) {
    c = (TABLE[(c ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return ~c >>> 0;
}

/** CRC-32 של רצף בתים, כמספר לא שלילי של 32 סיביות. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  return updateCrc32(0, bytes, start, end);
}
