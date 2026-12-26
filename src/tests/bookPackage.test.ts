import { beforeEach, describe, expect, it } from 'vitest';
import type { ReferenceImage, ResearchFileFailure, StudyRole } from '../models';
import { InMemoryResearchFileGateway, ResearchFileError, ResearchFileMemory, type TransferOptions } from '../repositories';
import { buildBookArchive } from '../services/bookArchive';
import { filterBooks, EMPTY_BOOK_FILTERS, estimateAddedBytes, matchPackageToEdition, summarizeBook, summarizeBookStorage } from '../services/bookLibrary';
import {
  ARCHIVE_PART_BYTES,
  bookContentSha256,
  canStoreOriginal,
  inspectBookPackage,
  openBookPackage,
  type BookPackageInput,
} from '../services/bookPackageReader';
import { downloadOriginalArchives, findActivePackage, storeBookPackage, type BookUploadProgress, type BookUploadRequest } from '../services/bookPackageStore';
import { crc32 } from '../utils/crc32';
import { sha256HexSync } from '../utils/sha256';
import { bookSlots, bookZip, indexCsv, largeBookZip, picked, slotPng, type BookSlot } from './bookFixtures';
import { at, datasetOf, present, stimulusEdition } from './fixtures';

/* קריאת חבילת ספר ושמירתה (שלב 19A). המאגר בזיכרון אינו הוכחה להתנהגות של Supabase Storage. */

const SLOTS = bookSlots(200);
const zipInput = (...archives: Uint8Array[]): BookPackageInput => ({
  source: archives.length === 1 ? 'single_zip' : 'complementary_zips',
  files: archives.map((bytes, index) => picked(bytes, `part-${String(index)}.zip`)),
});

function imagesOf(slots: readonly BookSlot[], editionId = 'ED-1', revision = 1): ReferenceImage[] {
  return slots.map((slot) => {
    const bytes = slotPng(slot);
    return {
      id: `${editionId}-IMG-${String(slot.sequence)}-${String(revision)}`,
      editionId,
      sequence: slot.sequence,
      kind: slot.kind,
      revision,
      sha256: sha256HexSync(bytes),
      widthPx: 96,
      heightPx: 60,
      byteSize: bytes.length,
      pageLabel: slot.pageLabel,
    };
  });
}

async function requestFor(slots: readonly BookSlot[], archives: Uint8Array[], editionId = 'ED-1'): Promise<BookUploadRequest> {
  const images = imagesOf(slots, editionId);
  return {
    editionId,
    source: archives.length > 1 ? 'complementary_zips' : 'single_zip',
    contentSha256: await bookContentSha256(images),
    images: images.map((image, index) => ({ image, bytes: slotPng(at(slots, index)) })),
    archives,
  };
}

class FlakyGateway extends InMemoryResearchFileGateway {
  /** כישלונות לפי הסדר; `null` – הצלחה. */
  partFailures: (ResearchFileFailure | null)[] = [];
  imageFailures: (ResearchFileFailure | null)[] = [];
  /** הבתים הגיעו, והתשובה אבדה. */
  loseAnswerOfPart = false;
  beforeReserve: (() => Promise<unknown>) | null = null;
  partUploads = 0;
  imageUploads = 0;

  override async reservePackage(...args: Parameters<InMemoryResearchFileGateway['reservePackage']>) {
    const before = this.beforeReserve;
    this.beforeReserve = null;
    await before?.();
    return super.reservePackage(...args);
  }
  override async upload(file: Parameters<InMemoryResearchFileGateway['upload']>[0], bytes: Uint8Array, options?: TransferOptions) {
    this.imageUploads += 1;
    const reason = this.imageFailures.shift() ?? null;
    if (reason !== null) throw new ResearchFileError(reason);
    await super.upload(file, bytes, options);
  }
  override async uploadPart(part: Parameters<InMemoryResearchFileGateway['uploadPart']>[0], bytes: Uint8Array, options?: TransferOptions) {
    this.partUploads += 1;
    const reason = this.partFailures.shift() ?? null;
    if (reason !== null) throw new ResearchFileError(reason);
    await super.uploadPart(part, bytes, options);
    if (this.loseAnswerOfPart) {
      this.loseAnswerOfPart = false;
      throw new ResearchFileError('network');
    }
  }
}

let memory: ResearchFileMemory;
const open = (role: StudyRole = 'researcher', memberCode = 'RA-01') => new FlakyGateway(memory, () => ({ role, memberCode }));
const quick = { wait: () => Promise.resolve() };
beforeEach(() => {
  memory = new ResearchFileMemory({ stimuli: true, enrichments: false, eye_tracking: false });
});

/** מוסיף ל-PNG קטע פרטי תקין לפני IEND, עד לגודל המבוקש. */
function padPng(png: Uint8Array, size: number, seed: number): Uint8Array {
  const end = png.length - 12;
  const data = new Uint8Array(size - png.length - 12);
  let state = seed * 2654435761;
  for (let index = 0; index < data.length; index += 64) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[index] = state & 0xff;
  }
  const chunk = new Uint8Array(12 + data.length);
  new DataView(chunk.buffer).setUint32(0, data.length);
  chunk.set(new TextEncoder().encode('teSt'), 4);
  chunk.set(data, 8);
  new DataView(chunk.buffer).setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, end));
  out.set(chunk, end);
  out.set(png.subarray(end), end + chunk.length);
  return out;
}

describe('reading a book package', () => {
  it('reads Hebrew, English and invented-script books alike, in the order of the index', async () => {
    for (const hue of [20, 140, 260]) {
      // הרצף נקבע מהאינדקס בלבד, גם כששמות הקבצים הפוכים.
      const slots = bookSlots(hue).map((slot, index, all) => ({ ...slot, file: `p-${String(all.length - index)}.png` }));
      const review = await inspectBookPackage(zipInput(bookZip(slots)));
      expect(review.issues).toEqual([]);
      expect(review.images.map((image) => [image.sequence, image.kind, image.pageLabel, image.sha256])).toEqual(
        slots.map((slot) => [slot.sequence, slot.kind, slot.pageLabel, sha256HexSync(slotPng(slot))]),
      );
      expect(review.cover?.sha256).toBe(review.images[0]?.sha256);
      expect(canStoreOriginal(review)).toBe(true);
    }
  });

  it('validates two complementary parts as one edition, in either order', async () => {
    const first = bookZip(SLOTS.slice(0, 3), [], SLOTS);
    const second = bookZip(SLOTS.slice(3), [], null);
    const whole = await inspectBookPackage(zipInput(bookZip(SLOTS)));
    for (const parts of [[first, second], [second, first]]) {
      const review = await inspectBookPackage(zipInput(...parts));
      expect(review.issues).toEqual([]);
      expect(review.contentSha256).toBe(whole.contentSha256);
      expect(review.archives).toHaveLength(2);
      expect(canStoreOriginal(review)).toBe(true);
    }
    // כל חלק לבדו אינו ספר שלם.
    expect((await inspectBookPackage(zipInput(first))).issues.map((issue) => issue.code)).toContain('image_missing');
    expect((await inspectBookPackage(zipInput(second))).issues.map((issue) => issue.code)).toContain('index_missing');
  });

  it('refuses parts that hold the same files, as two separate books do', async () => {
    const review = await inspectBookPackage(zipInput(bookZip(SLOTS), bookZip(bookSlots(20))));
    expect(review.issues.map((issue) => issue.code)).toEqual(['parts_overlap']);
    expect(review.images).toEqual([]);
  });

  it('gives a folder and a ZIP of the same book the same content identity', async () => {
    const files = [
      { relativePath: 'Book/index.csv', bytes: indexCsv(SLOTS) },
      ...SLOTS.map((slot) => ({ relativePath: `Book/References/${slot.file}`, bytes: slotPng(slot) })),
    ].map(({ relativePath, bytes }) => ({ relativePath, size: bytes.length, read: () => Promise.resolve(bytes) }));
    const folder = await inspectBookPackage({ source: 'folder', files });
    expect(folder.issues).toEqual([]);
    expect(folder.contentSha256).toBe((await inspectBookPackage(zipInput(bookZip(SLOTS)))).contentSha256);
    expect(canStoreOriginal(folder)).toBe(false);
  });

  it('refuses a bad index, a missing image, a corrupted PNG and unsafe paths', async () => {
    const codes = async (bytes: Uint8Array) => (await inspectBookPackage(zipInput(bytes))).issues.map((issue) => issue.code);
    expect((await codes(bookZip(SLOTS, [], [...SLOTS, ...SLOTS.slice(2, 3)]))).length).toBeGreaterThan(0);
    expect(await codes(bookZip(SLOTS.slice(0, 4), [], SLOTS))).toContain('image_missing');
    expect((await codes(bookZip(SLOTS, [{ name: '../evil.png', data: new Uint8Array(4) }]))).length).toBeGreaterThan(0);
    expect((await codes(bookZip(SLOTS, [{ name: '/etc/evil', data: new Uint8Array(4) }]))).length).toBeGreaterThan(0);
    const damaged = bookZip(SLOTS);
    // שינוי בית אחד בתוך תמונה: סכום הביקורת אינו תואם.
    const png = slotPng(at(SLOTS, 3));
    const offset = Buffer.from(damaged).indexOf(Buffer.from(png)) + png.length - 40;
    damaged[offset] = (damaged[offset] ?? 0) ^ 0xff;
    expect((await codes(damaged)).length).toBeGreaterThan(0);
  });

  it('keeps a valid book, but never its original archive, when the archive holds unchecked content', async () => {
    const impure = async (bytes: Uint8Array) => {
      const review = await inspectBookPackage(zipInput(bytes));
      expect(review.issues).toEqual([]);
      expect(canStoreOriginal(review)).toBe(false);
      return review.archives[0]?.impurities;
    };
    expect(await impure(bookZip(SLOTS, [{ name: 'Book/participants.csv', data: new TextEncoder().encode('x') }]))).toContain('extra_files');
    expect(await impure(bookZip(SLOTS, [{ name: 'Book/Preview.jpg', data: new TextEncoder().encode('not a jpeg') }]))).toContain('invalid_preview');
    // נתונים בין הרשומות: לפני הארכיון, עם תיקון ההיסטים.
    const clean = bookZip(SLOTS);
    const comment = new Uint8Array(clean.length + 5);
    comment.set(clean);
    comment[clean.length - 2] = 5;
    expect(await impure(comment)).toContain('archive_comment');
  });

  it('rebuilds a downloadable ZIP with the exact PNG bytes, which reads back as the same book', async () => {
    const images = imagesOf(SLOTS).map((image, index) => ({ image, bytes: slotPng(at(SLOTS, index)) }));
    const opened = await openBookPackage(zipInput(buildBookArchive([...images].reverse())));
    expect(opened.issues).toEqual([]);
    expect(opened.images.map((image) => Buffer.from(image.bytes).equals(Buffer.from(slotPng(at(SLOTS, image.sequence - 1)))))).toEqual(
      SLOTS.map(() => true),
    );
    expect(await bookContentSha256(opened.images)).toBe(await bookContentSha256(images.map(({ image }) => image)));
    expect(opened.archives[0]?.impurities).toEqual([]);
  });
});

describe('storing a book package', () => {
  it('stores each image and the original archive, completes the package, and skips everything next time', async () => {
    const gateway = open();
    const archive = bookZip(SLOTS);
    const request = await requestFor(SLOTS, [archive]);
    const seen: BookUploadProgress[] = [];
    expect(await storeBookPackage(gateway, request, { ...quick, onProgress: (progress) => seen.push(progress) })).toEqual({
      ok: true,
      uploadedImages: 5,
      alreadyStoredImages: 0,
      original: 'stored',
    });
    const last = seen.at(-1);
    expect(last?.sentBytes).toBe(last?.totalBytes);
    expect(last?.totalBytes).toBe(archive.length + request.images.reduce((sum, { bytes }) => sum + bytes.length, 0));
    expect(seen.every((progress, index) => progress.sentBytes >= (seen[index - 1]?.sentBytes ?? 0))).toBe(true);
    // כל קובץ נשמר עם אותם בתים בדיוק.
    expect([...memory.objects.values()].map(sha256HexSync)).toEqual(request.images.map(({ image }) => image.sha256));
    expect(memory.packages).toMatchObject([{ status: 'complete', versionNumber: 1, archiveCount: 1, createdBy: 'RA-01' }]);
    expect(JSON.stringify([memory.packages, memory.files])).not.toMatch(/\.png|\.zip|Book/);

    const again = open('researcher', 'RA-02');
    expect(await storeBookPackage(again, request, quick)).toMatchObject({ ok: true, uploadedImages: 0, alreadyStoredImages: 5, original: 'stored' });
    expect([again.imageUploads, again.partUploads]).toEqual([0, 0]);
    expect(memory.packages).toHaveLength(1);
  });

  it('retries a transient failure, and confirms a part whose answer was lost', async () => {
    const gateway = open();
    gateway.imageFailures = [null, 'network', 'rate_limited'];
    gateway.loseAnswerOfPart = true;
    const waits: number[] = [];
    const outcome = await storeBookPackage(gateway, await requestFor(SLOTS, [bookZip(SLOTS)]), {
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    expect(outcome).toMatchObject({ ok: true, original: 'stored' });
    expect(waits).toEqual([1000, 4000, 1000]);
    expect(memory.packages?.[0]?.status).toBe('complete');
  });

  it('stops after repeated failures, never reports a partial book as complete, and resumes where it stopped', async () => {
    const gateway = open();
    gateway.imageFailures = [null, null, 'network', 'network', 'network'];
    const request = await requestFor(SLOTS, [bookZip(SLOTS)]);
    expect(await storeBookPackage(gateway, request, quick)).toEqual({ ok: false, reason: 'network', uploadedImages: 2, alreadyStoredImages: 0 });
    expect(memory.packages?.[0]).toMatchObject({ status: 'incomplete', completedAt: null });

    const resumed = open();
    expect(await storeBookPackage(resumed, request, quick)).toMatchObject({ ok: true, uploadedImages: 3, alreadyStoredImages: 2 });
    expect(resumed.imageUploads).toBe(3);
    expect(memory.packages).toMatchObject([{ status: 'complete' }]);
  });

  it('stops when cancelled, and keeps what was already stored', async () => {
    const controller = new AbortController();
    const outcome = await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), {
      ...quick,
      signal: controller.signal,
      onProgress: ({ sentBytes }) => {
        if (sentBytes > 0) controller.abort();
      },
    });
    expect(outcome).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(memory.files.filter((file) => file.uploadStatus === 'stored')).toHaveLength(1);
    expect(memory.packages?.[0]?.status).toBe('incomplete');
  });

  it('keeps one package when two researchers upload the same book together', async () => {
    const request = await requestFor(SLOTS, [bookZip(SLOTS)]);
    const outcomes = await Promise.all([storeBookPackage(open('researcher', 'RA-01'), request, quick), storeBookPackage(open('researcher', 'RA-02'), request, quick)]);
    // מי שנחסם באמצע ממשיך בניסיון נוסף; הרשומות אינן מוכפלות בשום מקרה.
    for (const outcome of outcomes) if (!outcome.ok) expect(await storeBookPackage(open(), request, quick)).toMatchObject({ ok: true });
    expect(memory.packages).toHaveLength(1);
    expect(memory.packages?.[0]?.status).toBe('complete');
    const active = memory.files.filter((file) => file.archivedAt === null && file.uploadStatus === 'stored');
    expect(active).toHaveLength(5);
    expect(new Set(active.map((file) => file.sha256)).size).toBe(5);
  });

  it('joins a package that another researcher registered in between', async () => {
    const request = await requestFor(SLOTS, [bookZip(SLOTS)]);
    const gateway = open();
    gateway.beforeReserve = () => storeBookPackage(open('researcher', 'RA-02'), request, quick);
    expect(await storeBookPackage(gateway, request, quick)).toMatchObject({ ok: true, uploadedImages: 0 });
    expect(memory.packages).toHaveLength(1);
  });

  it('stores images only when the original is not wanted, or when migration 0019 is missing', async () => {
    expect(await storeBookPackage(open(), await requestFor(SLOTS, []), quick)).toMatchObject({ ok: true, original: 'not_requested' });
    expect(memory.packages).toMatchObject([{ status: 'complete', archiveCount: 0 }]);
    memory = new ResearchFileMemory({ stimuli: true, enrichments: false, eye_tracking: false });
    memory.packages = null;
    expect(await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), quick)).toMatchObject({ ok: true, uploadedImages: 5, original: 'not_available' });
  });

  it('reports a different archive of the same images instead of replacing the stored one', async () => {
    await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), quick);
    const other = bookZip([...SLOTS].reverse(), [], SLOTS);
    const before = structuredClone(memory.packages);
    expect(await storeBookPackage(open(), await requestFor(SLOTS, [other]), quick)).toMatchObject({ ok: true, original: 'different' });
    expect(memory.packages).toEqual(before);
  });

  it('refuses a disabled study, a viewer, and bytes that do not match their record', async () => {
    const request = await requestFor(SLOTS, [bookZip(SLOTS)]);
    expect(await storeBookPackage(open('viewer'), request, quick)).toMatchObject({ ok: false, reason: 'forbidden' });
    memory.enabled.stimuli = false;
    expect(await storeBookPackage(open(), request, quick)).toMatchObject({ ok: false, reason: 'disabled' });
    memory.enabled.stimuli = true;
    const wrong = { ...request, images: request.images.map((item, index) => (index === 1 ? { ...item, bytes: slotPng(at(bookSlots(20), 1)) } : item)) };
    expect(await storeBookPackage(open(), wrong, quick)).toMatchObject({ ok: false, reason: 'hash_mismatch', uploadedImages: 1 });
    expect(memory.packages?.[0]?.status).toBe('incomplete');
  });

  it('refuses an original whose stored part was damaged, and reports a part that disappeared', async () => {
    await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), quick);
    const entry = memory.packages?.[0];
    const part = entry?.parts[0];
    if (!entry || !part) throw new Error('package expected');
    const stored = present(memory.partObjects.get(part.id));
    memory.partObjects.set(part.id, stored.map((byte, index) => (index === 100 ? byte ^ 1 : byte)));
    await expect(downloadOriginalArchives(open(), entry)).rejects.toMatchObject({ reason: 'hash_mismatch' });
    memory.partObjects.delete(part.id);
    await expect(downloadOriginalArchives(open(), entry)).rejects.toMatchObject({ reason: 'object_missing' });
    expect(memory.packages?.[0]?.parts[0]?.uploadStatus).toBe('missing');
    // בחירה חוזרת של הקובץ משלימה את החלק החסר בלבד.
    const repair = open();
    expect(await storeBookPackage(repair, await requestFor(SLOTS, [bookZip(SLOTS)]), quick)).toMatchObject({ ok: true });
    expect([repair.imageUploads, repair.partUploads]).toEqual([0, 1]);
  });

  it('splits a book above 100 MB, resumes after an interruption, and restores the exact archive', { timeout: 60_000 }, async () => {
    const slots = bookSlots(200, 5);
    const archive = largeBookZip(slots, 15_200_000, padPng);
    expect(archive.length).toBeGreaterThan(100_000_000);
    const opened = await openBookPackage(zipInput(archive));
    expect(opened.issues).toEqual([]);
    expect(opened.archives[0]?.impurities).toEqual([]);
    const images = opened.images.map((image) => ({
      image: { ...image, id: `IMG-${String(image.sequence)}`, editionId: 'ED-1', revision: 1 },
      bytes: image.bytes,
    }));
    const request: BookUploadRequest = {
      editionId: 'ED-1',
      source: 'single_zip',
      contentSha256: await bookContentSha256(opened.images),
      images,
      archives: [archive],
    };
    const gateway = open();
    gateway.partFailures = [null, null, null, 'network', 'network', 'network'];
    expect(await storeBookPackage(gateway, request, quick)).toMatchObject({ ok: false, reason: 'network', uploadedImages: 7 });
    const resumed = open();
    expect(await storeBookPackage(resumed, request, quick)).toMatchObject({ ok: true, uploadedImages: 0, original: 'stored' });
    const parts = memory.packages?.[0]?.parts ?? [];
    expect(parts).toHaveLength(Math.ceil(archive.length / ARCHIVE_PART_BYTES));
    expect(resumed.partUploads).toBe(parts.length - 3);
    expect(Math.max(...[...memory.partObjects.values(), ...memory.objects.values()].map((bytes) => bytes.length))).toBeLessThan(20_000_000);
    const entry = findActivePackage(await open('viewer').load(), 'ED-1', request.contentSha256);
    expect(entry).toBeNull();
    const [restored] = await downloadOriginalArchives(open(), present(memory.packages?.[0]));
    expect(Buffer.from(present(restored)).equals(Buffer.from(archive))).toBe(true);
  });
});

describe('the cloud state of the library', () => {
  const dataset = () =>
    datasetOf({
      stimulusEditions: [stimulusEdition('ED-1', { editionCode: 'A-1' }), stimulusEdition('ED-2', { editionCode: 'A-2' })],
      referenceImages: [...imagesOf(SLOTS), ...imagesOf(bookSlots(20), 'ED-2')],
    });
  const summaryOf = async (editionId: string, upload: 'active' | 'failed' | null = null) => {
    const data = dataset();
    const edition = data.stimulusEditions.find((entry) => entry.id === editionId);
    if (!edition) throw new Error('edition expected');
    return summarizeBook(data, edition, await open().load(), upload);
  };

  it('goes from not stored through partial to stored, and never calls a partial book stored', async () => {
    expect((await summaryOf('ED-1')).status).toBe('not_stored');
    memory.packages = null;
    const gateway = open();
    gateway.imageFailures = [null, 'quota'];
    await storeBookPackage(gateway, await requestFor(SLOTS, []), quick);
    expect(await summaryOf('ED-1')).toMatchObject({ status: 'partial', storedImages: 1 });
    memory.packages = [];
    await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), quick);
    const done = await summaryOf('ED-1');
    expect(done).toMatchObject({ status: 'stored', storedImages: 5, spreadCount: 3, spreadsWithApprovedAoi: 0, missingImages: [] });
    expect(done.storedArchiveBytes).toBe(bookZip(SLOTS).length);
    expect((await summaryOf('ED-1', 'active')).status).toBe('uploading');
    expect((await summaryOf('ED-1', 'failed')).status).toBe('error');
    expect((await summaryOf('ED-2')).status).toBe('not_stored');
  });

  it('asks for files when an open package or a lost object needs them, and says unknown before reading', async () => {
    const gateway = open();
    gateway.partFailures = ['network', 'network', 'network'];
    await storeBookPackage(gateway, await requestFor(SLOTS, [bookZip(SLOTS)]), quick);
    expect((await summaryOf('ED-1')).status).toBe('needs_files');
    const data = dataset();
    const [edition] = data.stimulusEditions;
    if (!edition) throw new Error('edition expected');
    expect(summarizeBook(data, edition, null)).toMatchObject({ status: 'unknown', storedImages: null, storedImageBytes: null });
  });

  it('filters books and measures storage from the registry only', async () => {
    await storeBookPackage(open(), await requestFor(SLOTS, [bookZip(SLOTS)]), quick);
    const books = [await summaryOf('ED-1'), await summaryOf('ED-2')];
    expect(filterBooks(books, { ...EMPTY_BOOK_FILTERS, status: 'stored' }).map((book) => book.edition.id)).toEqual(['ED-1']);
    expect(filterBooks(books, { ...EMPTY_BOOK_FILTERS, aoi: 'none' })).toHaveLength(2);
    expect(summarizeBookStorage(await open().load(), books)).toEqual({
      storedBooks: 1,
      storedImages: 5,
      imageBytes: imagesOf(SLOTS).reduce((sum, image) => sum + image.byteSize, 0),
      archiveBytes: bookZip(SLOTS).length,
      incompleteUploads: 0,
      duplicatePackages: 0,
      missingFiles: 0,
    });
  });

  it('matches a package to an edition by content, and asks before a new revision', async () => {
    const data = dataset();
    const imagesIn = async (slots: readonly BookSlot[]) => (await inspectBookPackage(zipInput(bookZip(slots)))).images;
    expect(matchPackageToEdition(data, 'ED-1', await imagesIn(SLOTS))).toMatchObject({ kind: 'identical', earlier: 0 });
    const changed = SLOTS.map((slot) => (slot.sequence === 4 ? { ...slot, variant: 1 } : slot));
    const match = matchPackageToEdition(data, 'ED-1', await imagesIn(changed));
    expect(match.kind === 'changed' && match.changed.map((entry) => entry.slot.sequence)).toEqual([4]);
    expect(matchPackageToEdition(data, 'ED-1', await imagesIn(bookSlots(200, 4))).kind).toBe('structure_changed');
    const review = await inspectBookPackage(zipInput(bookZip(SLOTS)));
    const snapshot = await open().load();
    expect(estimateAddedBytes(review, snapshot, true) - estimateAddedBytes(review, snapshot, false)).toBe(bookZip(SLOTS).length);
  });
});

