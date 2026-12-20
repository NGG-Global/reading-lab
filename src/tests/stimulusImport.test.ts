import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectPng } from '../services/pngImage';
import {
  findImageSetRoot,
  folderFilesToImageSet,
  readImageSet,
  readImageSetFromZip,
  type ImageSetFile,
} from '../services/stimulusImport';
import { parseStimulusIndex } from '../services/stimulusIndex';
import { buildSyntheticReferencePng, encodeRgbPng, zlibStored } from '../services/syntheticImages';
import {
  DEFAULT_ZIP_LIMITS,
  extractZipEntry,
  isUnsafeEntryName,
  readZipDirectory,
} from '../services/zipArchive';
import { crc32 } from '../utils/crc32';
import { sha256Hex, sha256HexSync } from '../utils/sha256';
import {
  PNG_SIGNATURE,
  buildZip,
  concatBytes,
  deflateRaw,
  ihdr,
  listPngChunks,
  pngChunk,
  writeU16,
  writeU32,
  type ZipFixtureEntry,
} from './zipFixture';

const text = (value: string) => new TextEncoder().encode(value);
const toHex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

function spreadPng(sequence: number, variant = 0): Uint8Array {
  return buildSyntheticReferencePng({ kind: 'spread', sequence, hue: 200, linesOnRight: true, variant });
}

const COVER = buildSyntheticReferencePng({ kind: 'cover', sequence: 1, hue: 200, linesOnRight: true });
const TITLE = buildSyntheticReferencePng({ kind: 'title', sequence: 2, hue: 200, linesOnRight: true });

const VALID_INDEX = [
  'order,kind,file,page_label,notes',
  '1,cover,cover.png,,PRIVATE-NOTE-1',
  '2,title,title.png,1,',
  '3,spread,s1.png,2-3,',
  '4,spread,s2.png,4-5,',
].join('\n');

function setEntries(index = VALID_INDEX, prefix = ''): ZipFixtureEntry[] {
  return [
    { name: `${prefix}index.csv`, data: text(index) },
    { name: `${prefix}Preview.jpg`, data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) },
    { name: `${prefix}References/cover.png`, data: COVER },
    { name: `${prefix}References/title.png`, data: TITLE },
    { name: `${prefix}References/s1.png`, data: spreadPng(3) },
    { name: `${prefix}References/s2.png`, data: spreadPng(4) },
  ];
}

function memoryFiles(entries: readonly ZipFixtureEntry[]): ImageSetFile[] & { reads: string[] } {
  const reads: string[] = [];
  const files = entries.map(
    (entry): ImageSetFile => ({
      path: entry.name,
      size: entry.data?.length ?? 0,
      read: () => {
        reads.push(entry.name);
        return Promise.resolve({ ok: true, data: entry.data ?? new Uint8Array(0) });
      },
    }),
  );
  return Object.assign(files, { reads });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hash and checksum utilities', () => {
  it('matches the published SHA-256 and CRC-32 test vectors', async () => {
    expect(sha256HexSync(text('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256HexSync(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex(text('abc'))).toBe(sha256HexSync(text('abc')));
    expect(crc32(text('123456789'))).toBe(0xcbf43926);
  });

  it('agrees with Web Crypto on every padding boundary and on a larger buffer', async () => {
    for (const length of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70_001]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 31 + length) & 0xff);
      const expected = toHex(await crypto.subtle.digest('SHA-256', bytes));
      expect(sha256HexSync(bytes)).toBe(expected);
    }
  });
});

describe('PNG inspection', () => {
  it('accepts the synthetic reference images and reads their size', () => {
    expect(inspectPng(COVER)).toEqual({ ok: true, widthPx: 96, heightPx: 60 });
    expect(inspectPng(spreadPng(5))).toEqual({ ok: true, widthPx: 96, heightPx: 60 });
  });

  it('rejects files that are not PNG, truncated, or carry a wrong checksum', () => {
    expect(inspectPng(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0]))).toEqual({
      ok: false,
      issue: 'not_png',
    });
    expect(inspectPng(COVER.subarray(0, COVER.length - 6))).toEqual({ ok: false, issue: 'truncated' });
    const corrupted = COVER.slice();
    const idat = listPngChunks(corrupted).find((chunk) => chunk.type === 'IDAT');
    if (!idat) throw new Error('fixture');
    corrupted[idat.offset + 20] = (corrupted[idat.offset + 20] ?? 0) ^ 0xff;
    expect(inspectPng(corrupted)).toEqual({ ok: false, issue: 'bad_checksum' });
  });

  it('rejects animation, trailing content, missing image data and oversized dimensions', () => {
    const chunks = listPngChunks(COVER);
    const header = chunks.find((chunk) => chunk.type === 'IHDR');
    if (!header) throw new Error('fixture');
    const afterHeader = header.offset + 12 + header.length;
    const animated = concatBytes([
      COVER.subarray(0, afterHeader),
      pngChunk('acTL', new Uint8Array(8)),
      COVER.subarray(afterHeader),
    ]);
    expect(inspectPng(animated)).toEqual({ ok: false, issue: 'animated' });
    expect(inspectPng(concatBytes([COVER, text('hidden')]))).toEqual({
      ok: false,
      issue: 'trailing_data',
    });
    const empty = concatBytes([PNG_SIGNATURE, ihdr(10, 10), pngChunk('IEND', new Uint8Array(0))]);
    expect(inspectPng(empty)).toEqual({ ok: false, issue: 'no_image_data' });
    const huge = concatBytes([
      PNG_SIGNATURE,
      ihdr(20_000, 10),
      pngChunk('IDAT', zlibStored(new Uint8Array(1))),
      pngChunk('IEND', new Uint8Array(0)),
    ]);
    expect(inspectPng(huge)).toEqual({ ok: false, issue: 'too_large' });
    const badDepth = concatBytes([
      PNG_SIGNATURE,
      ihdr(10, 10, { depth: 3 }),
      pngChunk('IDAT', zlibStored(new Uint8Array(1))),
      pngChunk('IEND', new Uint8Array(0)),
    ]);
    expect(inspectPng(badDepth)).toEqual({ ok: false, issue: 'bad_header' });
  });

  it('builds a valid PNG for any size within the limits', () => {
    const rgb = new Uint8Array(3 * 4 * 2).fill(128);
    expect(inspectPng(encodeRgbPng(4, 2, rgb))).toEqual({ ok: true, widthPx: 4, heightPx: 2 });
  });
});

describe('ZIP reader', () => {
  it('reads stored and deflated entries and checks their checksums', async () => {
    const large = new Uint8Array(4096).map((_, index) => index % 7);
    const zip = buildZip([
      { name: 'a.txt', data: text('stored content') },
      { name: 'dir/', data: new Uint8Array(0) },
      { name: 'dir/b.bin', data: large, method: 8, compressed: await deflateRaw(large) },
    ]);
    const directory = readZipDirectory(zip.bytes);
    if (!directory.ok) throw new Error(directory.issue);
    expect(directory.entries.map((entry) => [entry.name, entry.isDirectory])).toEqual([
      ['a.txt', false],
      ['dir/', true],
      ['dir/b.bin', false],
    ]);
    const [first, , third] = directory.entries;
    if (!first || !third) throw new Error('fixture');
    const stored = await extractZipEntry(zip.bytes, first);
    expect(stored.ok && new TextDecoder().decode(stored.data)).toBe('stored content');
    const inflated = await extractZipEntry(zip.bytes, third);
    expect(inflated.ok && [...inflated.data]).toEqual([...large]);
  });

  it.each([
    '../evil.png',
    '/absolute.png',
    'C:/drive.png',
    'References\\back.png',
    'References/../up.png',
    'References//double.png',
    './here.png',
    'tab\u0009name.png',
    '',
  ])('rejects the unsafe path %j', (name) => {
    expect(isUnsafeEntryName(name)).toBe(true);
    if (name !== '') {
      expect(readZipDirectory(buildZip([{ name: 'index.csv' }, { name }]).bytes)).toEqual({
        ok: false,
        issue: 'unsafe_path',
      });
    }
  });

  it('accepts ordinary nested names', () => {
    expect(isUnsafeEntryName('Book/References/s-1.png')).toBe(false);
    expect(isUnsafeEntryName('References/')).toBe(false);
  });

  it('rejects duplicates, encryption, symbolic links and ZIP64', () => {
    expect(readZipDirectory(buildZip([{ name: 'References/a.png' }, { name: 'references/A.png' }]).bytes)).toEqual(
      { ok: false, issue: 'duplicate_entry' },
    );
    expect(readZipDirectory(buildZip([{ name: 'a.png', flags: 0x0001 }]).bytes)).toEqual({
      ok: false,
      issue: 'encrypted',
    });
    expect(
      readZipDirectory(
        buildZip([{ name: 'link.png', madeBy: 0x0314, externalAttributes: (0o120777 << 16) >>> 0 }]).bytes,
      ),
    ).toEqual({ ok: false, issue: 'symlink' });
    const zip64Extra = new Uint8Array(12);
    writeU16(zip64Extra, 0, 0x0001);
    writeU16(zip64Extra, 2, 8);
    expect(readZipDirectory(buildZip([{ name: 'a.png', extra: zip64Extra }]).bytes)).toEqual({
      ok: false,
      issue: 'unsupported',
    });
    expect(readZipDirectory(buildZip([{ name: 'a.png', declaredSize: 0xffffffff }]).bytes)).toEqual({
      ok: false,
      issue: 'unsupported',
    });
  });

  it('rejects data outside the archive structure and overlapping entries', () => {
    expect(readZipDirectory(text('not an archive at all, just text'))).toEqual({ ok: false, issue: 'not_zip' });
    expect(readZipDirectory(buildZip([{ name: 'a.txt' }], { trailing: text('junk') }).bytes)).toEqual({
      ok: false,
      issue: 'not_zip',
    });
    // רשומה ראשונה שמוצהרת כמכילה גם את הרשומה השנייה – טכניקה של ארכיון "פצצה".
    const zip = buildZip([
      { name: 'a.bin', data: new Uint8Array(10) },
      { name: 'b.bin', data: new Uint8Array(10) },
    ]);
    const first = zip.centralOffsets[0] ?? 0;
    const span = zip.centralOffset - 30 - 'a.bin'.length;
    const local = zip.bytes.slice();
    writeU32(local, first + 20, span);
    writeU32(local, first + 24, span);
    expect(readZipDirectory(local)).toEqual({ ok: false, issue: 'corrupt' });
  });

  it('applies the size and entry limits before extracting anything', () => {
    const zip = buildZip([{ name: 'a.txt', data: text('x') }, { name: 'b.txt', data: text('y') }]);
    expect(readZipDirectory(zip.bytes, { ...DEFAULT_ZIP_LIMITS, maxEntries: 1 })).toEqual({
      ok: false,
      issue: 'too_many_entries',
    });
    expect(readZipDirectory(zip.bytes, { ...DEFAULT_ZIP_LIMITS, maxArchiveBytes: 50 })).toEqual({
      ok: false,
      issue: 'too_large',
    });
  });

  it('stops a decompression bomb by ratio, by declared size and while inflating', async () => {
    const zeros = new Uint8Array(3 * 1024 * 1024);
    const compressed = await deflateRaw(zeros);
    expect(compressed.length).toBeLessThan(zeros.length / 100);

    const byRatio = buildZip([{ name: 'bomb.png', data: zeros, method: 8, compressed }]);
    const ratioDirectory = readZipDirectory(byRatio.bytes);
    if (!ratioDirectory.ok) throw new Error(ratioDirectory.issue);
    const [bomb] = ratioDirectory.entries;
    if (!bomb) throw new Error('fixture');
    expect(await extractZipEntry(byRatio.bytes, bomb)).toEqual({ ok: false, issue: 'expansion_limit' });

    // גודל מוצהר קטן שמסתיר תוכן גדול: הפריסה נעצרת ברגע שהיא עוברת אותו.
    const lying = buildZip([
      { name: 'small.png', data: zeros, method: 8, compressed, declaredSize: 1000, crc: 0 },
    ]);
    const lyingDirectory = readZipDirectory(lying.bytes);
    if (!lyingDirectory.ok) throw new Error(lyingDirectory.issue);
    const [small] = lyingDirectory.entries;
    if (!small) throw new Error('fixture');
    expect(await extractZipEntry(lying.bytes, small)).toEqual({ ok: false, issue: 'expansion_limit' });

    const tooBig = buildZip([{ name: 'big.png', data: text('x'), declaredSize: 60 * 1024 * 1024 }]);
    const bigDirectory = readZipDirectory(tooBig.bytes);
    if (!bigDirectory.ok) throw new Error(bigDirectory.issue);
    const [big] = bigDirectory.entries;
    if (!big) throw new Error('fixture');
    expect(await extractZipEntry(tooBig.bytes, big)).toEqual({ ok: false, issue: 'expansion_limit' });
  });

  it('rejects a wrong checksum and an unsupported method', async () => {
    const zip = buildZip([{ name: 'a.txt', data: text('content'), crc: 12345 }]);
    const directory = readZipDirectory(zip.bytes);
    if (!directory.ok) throw new Error(directory.issue);
    const [entry] = directory.entries;
    if (!entry) throw new Error('fixture');
    expect(await extractZipEntry(zip.bytes, entry)).toEqual({ ok: false, issue: 'corrupt' });
    expect(await extractZipEntry(zip.bytes, { ...entry, method: 12 })).toEqual({ ok: false, issue: 'unsupported' });
  });
});

describe('index.csv', () => {
  it('orders by the order column only and never reads other columns', () => {
    const result = parseStimulusIndex(
      [
        '\uFEFFOrder , KIND,File,Page_Label,Secret',
        '4,spread,s2.png,4-5,SECRET-VALUE',
        '1,Cover,cover.png,,',
        '3,spread,s1.png,2–3,',
        '2,title,title.png,,',
      ].join('\r\n'),
    );
    expect(result.issues).toEqual([]);
    expect(result.entries.map((entry) => [entry.sequence, entry.kind, entry.file, entry.pageLabel])).toEqual([
      [1, 'cover', 'cover.png', null],
      [2, 'title', 'title.png', null],
      [3, 'spread', 's1.png', '2–3'],
      [4, 'spread', 's2.png', '4-5'],
    ]);
    expect(JSON.stringify(result)).not.toContain('SECRET');
  });

  it('requires the three columns and refuses a repeated column', () => {
    expect(parseStimulusIndex('order,file\n1,a.png').issues.map((issue) => [issue.code, issue.column])).toEqual([
      ['missing_column', 'kind'],
    ]);
    expect(parseStimulusIndex('order,kind,file,ORDER\n1,spread,a.png,2').issues[0]?.code).toBe('duplicate_column');
    expect(parseStimulusIndex('').issues[0]?.code).toBe('index_empty');
    expect(parseStimulusIndex('order,kind,file\n').issues[0]?.code).toBe('index_empty');
  });

  it('reports invalid and duplicate orders, kinds, files and labels by line, without quoting cells', () => {
    const result = parseStimulusIndex(
      [
        'order,kind,file,page_label',
        '1,spread,a.png,',
        '1,spread,b.png,',
        '0,spread,c.png,',
        '01,spread,d.png,',
        '1000,spread,e.png,',
        '2.5,spread,f.png,',
        '7,poster,g.png,',
        '8,spread,../h.png,',
        '9,spread,i.jpg,',
        '10,spread,A.PNG,',
        '11,spread,j.png,=HYPERLINK("x")',
      ].join('\n'),
    );
    expect(result.issues.map((issue) => [issue.code, issue.line])).toEqual([
      ['duplicate_order', 3],
      ['invalid_order', 4],
      ['invalid_order', 5],
      ['invalid_order', 6],
      ['invalid_order', 7],
      ['invalid_kind', 8],
      ['invalid_file_name', 9],
      ['invalid_file_name', 10],
      ['duplicate_file', 11],
      ['invalid_page_label', 12],
    ]);
    const serialized = JSON.stringify(result.issues);
    expect(serialized).not.toContain('HYPERLINK');
    expect(serialized).not.toContain('poster');
    expect(serialized).not.toContain('../h.png');
  });

  it('requires at least one spread and caps the number of images', () => {
    expect(parseStimulusIndex('order,kind,file\n1,cover,a.png\n2,title,b.png').issues[0]?.code).toBe('no_spread');
    const rows = Array.from({ length: 201 }, (_, index) => `${String(index + 1)},spread,p${String(index)}.png`);
    expect(parseStimulusIndex(['order,kind,file', ...rows].join('\n')).issues[0]?.code).toBe('too_many_rows');
  });
});

describe('image sets', () => {
  it('reads a folder set, ignores the preview image and unlisted files, and never reads them', async () => {
    const files = memoryFiles([...setEntries(), { name: 'References/unused.png', data: spreadPng(9) }]);
    const result = await readImageSet(files);
    expect(result.issues).toEqual([]);
    expect(result.previewIgnored).toBe(true);
    expect(result.ignoredFiles).toBe(2);
    expect(result.images.map((image) => [image.sequence, image.kind, image.pageLabel])).toEqual([
      [1, 'cover', null],
      [2, 'title', '1'],
      [3, 'spread', '2-3'],
      [4, 'spread', '4-5'],
    ]);
    expect(result.images[0]?.sha256).toBe(sha256HexSync(COVER));
    expect(files.reads).not.toContain('Preview.jpg');
    expect(files.reads).not.toContain('References/unused.png');
  });

  it('reads the same set from a ZIP, also when it is nested in one folder', async () => {
    const flat = await readImageSetFromZip(buildZip(setEntries()).bytes);
    const nested = await readImageSetFromZip(buildZip(setEntries(VALID_INDEX, 'Book A/')).bytes);
    expect(flat.issues).toEqual([]);
    expect(nested.issues).toEqual([]);
    expect(nested.images.map((image) => image.sha256)).toEqual(flat.images.map((image) => image.sha256));
  });

  it('reads deflated images from a ZIP', async () => {
    const entries = await Promise.all(
      setEntries().map(async (entry) =>
        entry.name.endsWith('.png') && entry.data
          ? { ...entry, method: 8 as const, compressed: await deflateRaw(entry.data) }
          : entry,
      ),
    );
    const result = await readImageSetFromZip(buildZip(entries).bytes);
    expect(result.issues).toEqual([]);
    expect(result.images).toHaveLength(4);
  });

  it('rejects the whole archive on one unsafe path, even outside References', async () => {
    const result = await readImageSetFromZip(buildZip([...setEntries(), { name: '../outside.txt' }]).bytes);
    expect(result.images).toEqual([]);
    expect(result.issues).toEqual([
      { code: 'archive_rejected', line: null, column: null, file: null, detail: 'unsafe_path' },
    ]);
  });

  it('reports a missing index, two possible indexes, a missing image and an invalid image', async () => {
    expect((await readImageSet(memoryFiles(setEntries().slice(1)))).issues[0]?.code).toBe('index_missing');
    expect(
      (await readImageSet(memoryFiles([...setEntries(VALID_INDEX, 'a/'), ...setEntries(VALID_INDEX, 'b/')]))).issues[0]
        ?.code,
    ).toBe('index_duplicate');

    const withoutImage = setEntries().filter((entry) => entry.name !== 'References/s2.png');
    const missing = await readImageSet(memoryFiles(withoutImage));
    expect(missing.issues.map((issue) => [issue.code, issue.file, issue.line])).toEqual([['image_missing', 's2.png', 5]]);
    expect(missing.images).toEqual([]);

    const broken = setEntries().map((entry) =>
      entry.name === 'References/s1.png' ? { ...entry, data: text('<svg></svg>') } : entry,
    );
    const invalid = await readImageSet(memoryFiles(broken));
    expect(invalid.issues.map((issue) => [issue.code, issue.file, issue.detail])).toEqual([
      ['invalid_image', 's1.png', 'not_png'],
    ]);
  });

  it('rejects a duplicate order before reading any image', async () => {
    const index = ['order,kind,file', '1,cover,cover.png', '1,spread,s1.png'].join('\n');
    const files = memoryFiles(setEntries(index));
    const result = await readImageSet(files);
    expect(result.issues.map((issue) => issue.code)).toEqual(['duplicate_order']);
    expect(files.reads).toEqual(['index.csv']);
  });

  it('rejects an index that is not UTF-8 or too large, and an oversized image without reading it', async () => {
    const latin = setEntries().map((entry) =>
      entry.name === 'index.csv' ? { ...entry, data: new Uint8Array([0x6f, 0xff, 0xfe, 0x0a]) } : entry,
    );
    expect((await readImageSet(memoryFiles(latin))).issues[0]).toMatchObject({
      code: 'index_unreadable',
      detail: 'not_utf8',
    });
    const files = memoryFiles(setEntries());
    const index = files.find((file) => file.path === 'index.csv');
    if (!index) throw new Error('fixture');
    index.size = 300 * 1024;
    expect((await readImageSet(files)).issues[0]).toMatchObject({ code: 'index_unreadable', detail: 'too_large' });

    const big = memoryFiles(setEntries());
    const s1 = big.find((file) => file.path === 'References/s1.png');
    if (!s1) throw new Error('fixture');
    s1.size = 60 * 1024 * 1024;
    expect((await readImageSet(big)).issues.map((issue) => issue.code)).toEqual(['image_too_large']);
    expect(big.reads).not.toContain('References/s1.png');
  });

  it('applies the browser decode check when one is given', async () => {
    const decode = vi.fn((bytes: Uint8Array) => Promise.resolve(sha256HexSync(bytes) !== sha256HexSync(TITLE)));
    const result = await readImageSet(memoryFiles(setEntries()), { decode });
    expect(result.issues.map((issue) => [issue.code, issue.file, issue.detail])).toEqual([
      ['invalid_image', 'title.png', 'decode_failed'],
    ]);
    expect(decode).toHaveBeenCalledTimes(4);
  });

  it('suggests choosing the folder when the browser cannot inflate a ZIP', async () => {
    const entries = await Promise.all(
      setEntries().map(async (entry) =>
        entry.name.endsWith('.png') && entry.data
          ? { ...entry, method: 8 as const, compressed: await deflateRaw(entry.data) }
          : entry,
      ),
    );
    const bytes = buildZip(entries).bytes;
    vi.stubGlobal('DecompressionStream', undefined);
    expect((await readImageSetFromZip(bytes)).issues.map((issue) => issue.code)).toEqual([
      'archive_unsupported_browser',
    ]);
  });

  it('strips the chosen folder name and leaves unsafe folder paths out of the set', async () => {
    const files = folderFilesToImageSet([
      { relativePath: 'Book/index.csv', size: 3, read: () => Promise.resolve(text('abc')) },
      { relativePath: 'Book/References/a.png', size: 1, read: () => Promise.resolve(new Uint8Array(1)) },
      { relativePath: 'Book/../escape.png', size: 1, read: () => Promise.resolve(new Uint8Array(1)) },
      { relativePath: 'loose.png', size: 1, read: () => Promise.reject(new Error('unreadable')) },
    ]);
    expect(files.map((file) => file.path)).toEqual(['index.csv', 'References/a.png', '', '']);
    expect(await files[3]?.read()).toEqual({ ok: false, detail: 'read_failed' });
    expect(findImageSetRoot(files.map((file) => file.path))).toEqual({ found: 'one', prefix: '' });
  });
});
