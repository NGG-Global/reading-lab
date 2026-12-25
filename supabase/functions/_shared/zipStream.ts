// Reads a ZIP archive while it arrives, entry by entry, without collecting it. Used to
// take the scene video out of the export of one recording (Phase 18F).
//
// A streamed archive may state the size of an entry only after its data (general
// purpose bit 3). The end is then found by the data descriptor: its signature, the
// number of compressed bytes read so far, and the signature of the next header right
// after it must all agree. Format: APPNOTE.TXT 6.3.10, sections 4.3.7 to 4.3.16.

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const ZIP64_END_OF_DIRECTORY = 0x06064b50;
const DATA_DESCRIPTOR = 0x08074b50;
const UNKNOWN_32 = 0xffffffff;
/** Signature, CRC, two 64-bit sizes and the next signature. */
const DESCRIPTOR_LOOKAHEAD = 28;

export class ZipStreamError extends Error {
  readonly code: 'damaged' | 'unsupported';

  constructor(code: 'damaged' | 'unsupported') {
    super(code);
    this.code = code;
  }
}

export interface ZipStreamEntry {
  /** The path inside the archive. Never leaves the function. */
  path: string;
  /** The uncompressed content. Read it to its end before asking for the next entry, or not at all. */
  content: () => ReadableStream<Uint8Array>;
  /** The CRC-32 the archive states; known once the content was read. */
  statedCrc32: () => number | null;
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

function u64(bytes: Uint8Array, offset: number): number {
  return u32(bytes, offset) + u32(bytes, offset + 4) * 0x1_0000_0000;
}

export class ZipStreamReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private buffer: Uint8Array = new Uint8Array(0);
  private finished = false;
  /** The compressed content of the entry handed out last, until its end was reached. */
  private open: AsyncGenerator<Uint8Array, void> | null = null;

  constructor(archive: ReadableStream<Uint8Array>) {
    this.reader = archive.getReader();
  }

  /** `null` – the archive ended as it should. An archive that was cut off is `damaged`. */
  async next(): Promise<ZipStreamEntry | null> {
    if (this.open !== null) {
      // The rest of an entry that was not read is skipped without inflating it.
      const rest = this.open;
      while ((await rest.next()).done !== true);
      this.open = null;
    }
    if (!(await this.fill(4))) throw new ZipStreamError('damaged');
    const signature = u32(this.buffer, 0);
    if (signature === CENTRAL_HEADER || signature === END_OF_DIRECTORY) {
      await this.readToEnd();
      return null;
    }
    if (signature !== LOCAL_HEADER || !(await this.fill(30))) throw new ZipStreamError('damaged');
    const header = this.take(30);
    const flags = u16(header, 6);
    const method = u16(header, 8);
    let compressedSize = u32(header, 18);
    const nameLength = u16(header, 26);
    const extraLength = u16(header, 28);
    if (!(await this.fill(nameLength + extraLength))) throw new ZipStreamError('damaged');
    const path = new TextDecoder().decode(this.take(nameLength));
    const extra = this.take(extraLength);
    // Encrypted entries (bits 0, 6, 13) and other methods than store and deflate.
    if ((flags & 0x2041) !== 0 || (method !== 0 && method !== 8)) throw new ZipStreamError('unsupported');
    if (compressedSize === UNKNOWN_32) {
      const stated = zip64CompressedSize(extra, u32(header, 22) === UNKNOWN_32);
      if (stated !== null) compressedSize = stated;
    }
    let crc: number | null = null;
    const raw = (flags & 0x8) !== 0
      ? this.untilDescriptor((value) => { crc = value; })
      : this.exactly(compressedSize, () => { crc = u32(header, 14); });
    this.open = raw;
    return {
      path,
      statedCrc32: () => crc,
      content: () => {
        const stream = new ReadableStream<Uint8Array>({
          async pull(output) {
            const { done, value } = await raw.next();
            if (done === true) output.close();
            else output.enqueue(value);
          },
        }, { highWaterMark: 0 });
        return method === 0
          ? stream
          : stream.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
      },
    };
  }

  /** Stops reading the archive. */
  async cancel(): Promise<void> {
    await this.reader.cancel().catch(() => undefined);
  }

  private async readMore(): Promise<Uint8Array | null> {
    if (this.finished) return null;
    const { done, value } = await this.reader.read();
    if (done) {
      this.finished = true;
      return null;
    }
    return value;
  }

  private async fill(length: number): Promise<boolean> {
    if (this.buffer.length >= length) return true;
    const parts = [this.buffer];
    let total = this.buffer.length;
    while (total < length) {
      const more = await this.readMore();
      if (more === null) break;
      parts.push(more);
      total += more.length;
    }
    this.buffer = joinBytes(parts, total);
    return total >= length;
  }

  private take(length: number): Uint8Array {
    const taken = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return taken;
  }

  private async *exactly(length: number, onEnd: () => void): AsyncGenerator<Uint8Array, void> {
    let left = length;
    while (left > 0) {
      if (this.buffer.length === 0 && !(await this.fill(1))) throw new ZipStreamError('damaged');
      const part = this.take(Math.min(left, this.buffer.length));
      left -= part.length;
      yield part;
    }
    onEnd();
  }

  private async *untilDescriptor(onEnd: (crc: number) => void): AsyncGenerator<Uint8Array, void> {
    let passed = 0;
    for (;;) {
      const complete = await this.fill(DESCRIPTOR_LOOKAHEAD);
      const { buffer } = this;
      // A position closer to the end than the lookahead waits for more bytes.
      const limit = complete ? buffer.length - DESCRIPTOR_LOOKAHEAD + 1 : buffer.length;
      let at = buffer.indexOf(0x50);
      let descriptorLength = 0;
      while (at !== -1 && at < limit) {
        descriptorLength = descriptorLengthAt(buffer, at, passed + at);
        if (descriptorLength > 0) break;
        at = buffer.indexOf(0x50, at + 1);
      }
      if (descriptorLength > 0) {
        if (at > 0) yield this.take(at);
        onEnd(u32(this.take(descriptorLength), 4));
        return;
      }
      if (!complete) throw new ZipStreamError('damaged');
      passed += limit;
      yield this.take(limit);
    }
  }

  /** The directory at the end proves that the archive was not cut off. */
  private async readToEnd(): Promise<void> {
    let tail = this.buffer;
    this.buffer = new Uint8Array(0);
    for (let more = await this.readMore(); more !== null; more = await this.readMore()) {
      const joined = joinBytes([tail, more], tail.length + more.length);
      // The end record is 22 bytes and a comment of at most 65,535.
      tail = joined.subarray(Math.max(0, joined.length - 65_557));
    }
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail[at] === 0x50 && u32(tail, at) === END_OF_DIRECTORY && at + 22 + u16(tail, at + 20) === tail.length) return;
    }
    throw new ZipStreamError('damaged');
  }
}

function joinBytes(parts: readonly Uint8Array[], total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function zip64CompressedSize(extra: Uint8Array, hasSize: boolean): number | null {
  for (let at = 0; at + 4 <= extra.length;) {
    const length = u16(extra, at + 2);
    // Uncompressed size first, then the compressed one, each only when it is needed.
    const offset = at + 4 + (hasSize ? 8 : 0);
    if (u16(extra, at) === 1 && offset + 8 <= at + 4 + length && offset + 8 <= extra.length) return u64(extra, offset);
    at += 4 + length;
  }
  return null;
}

/** The length of a data descriptor at this position that agrees with everything around it; 0 for none. */
function descriptorLengthAt(bytes: Uint8Array, at: number, compressedSize: number): number {
  if (bytes[at + 1] !== 0x4b || at + 20 > bytes.length || u32(bytes, at) !== DATA_DESCRIPTOR) return 0;
  const isNextHeader = (offset: number): boolean =>
    offset + 4 <= bytes.length && [LOCAL_HEADER, CENTRAL_HEADER, ZIP64_END_OF_DIRECTORY].includes(u32(bytes, offset));
  if (u32(bytes, at + 8) === compressedSize % 0x1_0000_0000 && isNextHeader(at + 16)) return 16;
  if (at + 28 <= bytes.length && u64(bytes, at + 8) === compressedSize && isNextHeader(at + 24)) return 24;
  return 0;
}
