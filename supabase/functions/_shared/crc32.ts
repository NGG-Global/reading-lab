// CRC-32 as ZIP archives state it (polynomial 0xEDB88320), eight bytes at a time: a
// scene video is long, and an Edge Function has 2 seconds of CPU time per request.

const CRC_TABLES: readonly Uint32Array[] = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256));
  const [first = new Uint32Array(256)] = tables;
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    first[index] = value >>> 0;
  }
  for (let table = 1; table < 8; table += 1) {
    const previous = tables[table - 1] ?? first;
    const current = tables[table] ?? first;
    for (let index = 0; index < 256; index += 1) {
      const value = previous[index] ?? 0;
      current[index] = ((value >>> 8) ^ (first[value & 0xff] ?? 0)) >>> 0;
    }
  }
  return tables;
})();

/** Continues a CRC-32 over the next bytes; starts with 0. */
export function crc32Of(bytes: Uint8Array, previous = 0): number {
  const empty = new Uint32Array(256);
  const [t0 = empty, t1 = empty, t2 = empty, t3 = empty, t4 = empty, t5 = empty, t6 = empty, t7 = empty] = CRC_TABLES;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let crc = ~previous;
  let offset = 0;
  for (const end = bytes.length - 7; offset < end; offset += 8) {
    const low = crc ^ view.getUint32(offset, true);
    const high = view.getUint32(offset + 4, true);
    crc =
      (t7[low & 0xff] ?? 0) ^ (t6[(low >>> 8) & 0xff] ?? 0) ^ (t5[(low >>> 16) & 0xff] ?? 0) ^ (t4[low >>> 24] ?? 0) ^
      (t3[high & 0xff] ?? 0) ^ (t2[(high >>> 8) & 0xff] ?? 0) ^ (t1[(high >>> 16) & 0xff] ?? 0) ^ (t0[high >>> 24] ?? 0);
  }
  for (; offset < bytes.length; offset += 1) crc = (crc >>> 8) ^ (t0[(crc ^ (bytes[offset] ?? 0)) & 0xff] ?? 0);
  return ~crc >>> 0;
}

export function crc32Hex(value: number): string {
  return value.toString(16).padStart(8, '0');
}
