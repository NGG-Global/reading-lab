import type { BookPackage, BookPackagePart, BookPackageSource, ReferenceImage, ResearchFileFailure, ResearchFileSnapshot } from '../models';
import { ResearchFileError, toResearchFileFailure, type ResearchFileGateway } from '../repositories';
import { sha256Hex } from '../utils/sha256';
import { buildArchiveManifest } from './bookPackageReader';
import { stimulusImageRequest, storedFileOfImage } from './researchFiles';
import { storeResearchFile } from './researchFileStore';

/*
 * העלאה של ספר לענן (שלב 19A), עבור מהדורה שכבר רשומה בספרייה.
 *
 * רישום החבילה → התמונות (קובץ לכל תמונה, כמו בשלב 18C) → חלקי ה-ZIP המקורי, אם נבחר →
 * אישור השלמות במסד. כל תמונה וכל חלק מאושרים בנפרד, ולכן אחרי הפרעה, או במכשיר אחר,
 * בחירה חוזרת של אותו קובץ ממשיכה מהמקום שנעצר. דבר אינו מוחלף ואינו נמחק.
 */

/** ניסיונות חוזרים אוטומטיים אחרי תקלת רשת או עומס, לפני שההעלאה נעצרת. */
const RETRY_DELAYS_MS = [1_000, 4_000];
const TRANSIENT: readonly ResearchFileFailure[] = ['network', 'rate_limited'];

export interface BookUploadProgress {
  sentBytes: number;
  totalBytes: number;
  /** התמונה או החלק שנשלחים כעת. */
  current: { kind: 'image'; image: ReferenceImage } | { kind: 'part'; archive: number; part: number; count: number } | null;
}

export interface BookUploadRequest {
  editionId: string;
  source: BookPackageSource;
  contentSha256: string;
  /** תמונות המהדורה לפי הרצף, עם התוכן שנבדק. */
  images: readonly { image: ReferenceImage; bytes: Uint8Array }[];
  /** ארכיונים מקוריים נקיים לשמירה. ריק – לא נשמר ZIP מקורי. */
  archives: readonly Uint8Array[];
}

export interface BookUploadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: BookUploadProgress) => void;
  /** מוזרק בבדיקות. */
  wait?: (ms: number) => Promise<void>;
}

/** מה קרה ל-ZIP המקורי. `different` – לחבילה רשום ארכיון אחר עם אותן תמונות. */
export type OriginalOutcome = 'not_requested' | 'stored' | 'different' | 'not_available';

export type BookUploadOutcome =
  | { ok: true; uploadedImages: number; alreadyStoredImages: number; original: OriginalOutcome }
  | { ok: false; reason: ResearchFileFailure; uploadedImages: number; alreadyStoredImages: number };

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function findActivePackage(snapshot: ResearchFileSnapshot, editionId: string, contentSha256: string): BookPackage | null {
  return (
    snapshot.packages?.find(
      (entry) => entry.editionId === editionId && entry.contentSha256 === contentSha256 && entry.archivedAt === null,
    ) ?? null
  );
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new ResearchFileError('cancelled');
}

async function withRetry<T>(action: () => Promise<T>, options: BookUploadOptions): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await action();
    } catch (error) {
      if (!TRANSIENT.includes(toResearchFileFailure(error)) || options.signal?.aborted === true) throw error;
      await (options.wait ?? defaultWait)(delay);
      throwIfAborted(options.signal);
    }
  }
  return action();
}

/** רושם את החבילה, או מצטרף לזו שחוקר/ת אחר/ת רשם/ה בינתיים. `null` – מיגרציה 0019 לא הורצה. */
async function reserveOrJoin(
  gateway: ResearchFileGateway,
  snapshot: ResearchFileSnapshot,
  request: BookUploadRequest,
): Promise<BookPackage | null> {
  if (snapshot.packages === null) return null;
  const known = findActivePackage(snapshot, request.editionId, request.contentSha256);
  if (known !== null) return known;
  const archives = [];
  for (const bytes of request.archives) archives.push(await buildArchiveManifest(bytes));
  try {
    await gateway.reservePackage({
      editionId: request.editionId,
      source: request.source,
      contentSha256: request.contentSha256,
      referenceImageIds: request.images.map(({ image }) => image.id),
      archives,
    });
  } catch (error) {
    if (toResearchFileFailure(error) !== 'duplicate') throw error;
  }
  const saved = findActivePackage(await gateway.load(), request.editionId, request.contentSha256);
  if (saved === null) throw new ResearchFileError('failed');
  return saved;
}

/** לכל ארכיון שבחבילה, הארכיון שנבחר ותוכנו זהה. `null` – לפחות אחד שונה. */
async function matchArchives(
  entry: BookPackage,
  archives: readonly Uint8Array[],
): Promise<Map<number, Uint8Array> | null> {
  const bySha = new Map<string, Uint8Array>();
  for (const bytes of archives) bySha.set(await sha256Hex(bytes), bytes);
  const result = new Map<number, Uint8Array>();
  for (const part of entry.parts) {
    const bytes = bySha.get(part.archiveSha256);
    if (bytes === undefined) return null;
    result.set(part.archiveNumber, bytes);
  }
  return result;
}

async function confirmPart(gateway: ResearchFileGateway, part: BookPackagePart): Promise<void> {
  try {
    await gateway.updatePart(part, 'stored');
  } catch (error) {
    if (toResearchFileFailure(error) !== 'conflict') throw error;
    // חוקר/ת אחר/ת אישר/ה את אותו חלק בינתיים.
    const { packages } = await gateway.load();
    const latest = packages?.flatMap((entry) => entry.parts).find((candidate) => candidate.id === part.id);
    if (latest?.uploadStatus !== 'stored') throw error;
  }
}

/** המקום של כל חלק בארכיון, לפי הגדלים הרשומים. */
export function partOffsets(parts: readonly BookPackagePart[]): Map<string, number> {
  const offsets = new Map<string, number>();
  const next = new Map<number, number>();
  for (const part of [...parts].sort((a, b) => a.partNumber - b.partNumber)) {
    const offset = next.get(part.archiveNumber) ?? 0;
    offsets.set(part.id, offset);
    next.set(part.archiveNumber, offset + part.byteSize);
  }
  return offsets;
}

/** מעלה ספר. אינו זורק: כל כישלון מוחזר כקוד, ומה שכבר נשמר נשאר שמור. */
export async function storeBookPackage(
  gateway: ResearchFileGateway,
  request: BookUploadRequest,
  options: BookUploadOptions = {},
): Promise<BookUploadOutcome> {
  let uploadedImages = 0;
  let alreadyStoredImages = 0;
  try {
    let snapshot = await withRetry(() => gateway.load(), options);
    if (!snapshot.enabled.stimuli) throw new ResearchFileError('disabled');
    const entry = await withRetry(() => reserveOrJoin(gateway, snapshot, request), options);
    snapshot = await withRetry(() => gateway.load(), options);

    const unique = [...new Map(request.images.map((item) => [item.image.sha256, item])).values()];
    const pendingImages = unique.filter(({ image }) => storedFileOfImage(snapshot.files, image) === null);
    alreadyStoredImages = unique.length - pendingImages.length;

    const wantsOriginal = request.archives.length > 0;
    const matched = entry === null || entry.parts.length === 0 ? null : await matchArchives(entry, request.archives);
    const pendingParts = matched === null || entry === null ? [] : entry.parts.filter((part) => part.uploadStatus !== 'stored');

    let sent = 0;
    const totalBytes =
      pendingImages.reduce((sum, { bytes }) => sum + bytes.length, 0) +
      pendingParts.reduce((sum, part) => sum + part.byteSize, 0);
    const report = (current: BookUploadProgress['current'], partial = 0) => {
      options.onProgress?.({ sentBytes: Math.min(totalBytes, sent + partial), totalBytes, current });
    };

    for (const { image, bytes } of pendingImages) {
      throwIfAborted(options.signal);
      report({ kind: 'image', image });
      await withRetry(async () => {
        const outcome = await storeResearchFile(gateway, snapshot, stimulusImageRequest(image, bytes, 'stimulus_set'), {
          signal: options.signal,
          onProgress: (partial) => {
            report({ kind: 'image', image }, Math.min(partial, bytes.length));
          },
        });
        if (!outcome.ok) throw new ResearchFileError(outcome.reason);
      }, options);
      uploadedImages += 1;
      sent += bytes.length;
      report({ kind: 'image', image });
    }

    const offsets = partOffsets(entry?.parts ?? []);
    for (const part of pendingParts) {
      throwIfAborted(options.signal);
      const current = { kind: 'part' as const, archive: part.archiveNumber, part: part.partNumber, count: part.partCount };
      report(current);
      const archive = matched?.get(part.archiveNumber);
      const start = offsets.get(part.id) ?? 0;
      const bytes = archive?.subarray(start, start + part.byteSize);
      if (bytes === undefined || (await sha256Hex(bytes)) !== part.sha256) throw new ResearchFileError('hash_mismatch');
      await withRetry(async () => {
        try {
          await gateway.uploadPart(part, bytes, {
            signal: options.signal,
            onProgress: (partial) => {
              report(current, Math.min(partial, bytes.length));
            },
          });
        } catch (error) {
          // הבתים כבר במאגר מהעלאה קודמת שהאישור שלה לא הגיע: נשאר לאשר.
          if (toResearchFileFailure(error) !== 'already_uploaded') throw error;
        }
        await confirmPart(gateway, part);
      }, options);
      sent += part.byteSize;
      report(current);
    }

    const original: OriginalOutcome =
      entry === null
        ? wantsOriginal
          ? 'not_available'
          : 'not_requested'
        : matched !== null
          ? 'stored'
          : wantsOriginal
            ? 'different'
            : 'not_requested';
    if (entry !== null && entry.status !== 'complete' && (entry.parts.length === 0 || matched !== null)) {
      await withRetry(() => completePackage(gateway, entry.id), options);
    }
    report(null);
    return { ok: true, uploadedImages, alreadyStoredImages, original };
  } catch (error) {
    return {
      ok: false,
      reason: options.signal?.aborted === true ? 'cancelled' : toResearchFileFailure(error),
      uploadedImages,
      alreadyStoredImages,
    };
  }
}

/** מבקש מהמסד לאשר שהחבילה שלמה. רק המסד קובע זאת. */
export async function completePackage(gateway: ResearchFileGateway, packageId: string): Promise<void> {
  const find = async () => (await gateway.load()).packages?.find((entry) => entry.id === packageId);
  const entry = await find();
  if (entry === undefined) throw new ResearchFileError('failed');
  if (entry.status === 'complete') return;
  try {
    await gateway.updatePackage(entry, { complete: true });
  } catch (error) {
    if (toResearchFileFailure(error) !== 'conflict' || (await find())?.status !== 'complete') throw error;
  }
}

/** האם אפשר להוריד את ה-ZIP המקורי: כל החלקים שלו שמורים. */
export function hasStoredOriginal(entry: BookPackage | null): entry is BookPackage {
  const parts = entry?.parts ?? [];
  return parts.length > 0 && parts.every((part) => part.uploadStatus === 'stored');
}

/**
 * מוריד את הארכיונים המקוריים ומרכיב אותם מחדש. כל חלק נבדק בגיבוב שלו, והקובץ השלם
 * בגיבוב הכולל: קובץ שאינו זהה למקור אינו מוחזר.
 */
export async function downloadOriginalArchives(
  gateway: ResearchFileGateway,
  entry: BookPackage,
  options: { signal?: AbortSignal; onProgress?: (receivedBytes: number, totalBytes: number) => void } = {},
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (!hasStoredOriginal(entry)) throw new ResearchFileError('incomplete');
  const totalBytes = entry.parts.reduce((sum, part) => sum + part.byteSize, 0);
  const offsets = partOffsets(entry.parts);
  const archives: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (let number = 1; number <= entry.archiveCount; number += 1) {
    const parts = entry.parts.filter((part) => part.archiveNumber === number);
    const [first] = parts;
    if (parts.length !== first?.partCount) throw new ResearchFileError('incomplete');
    const archive = new Uint8Array(first.archiveByteSize);
    for (const part of parts) {
      let bytes: Uint8Array;
      try {
        bytes = await gateway.downloadPart(part, { signal: options.signal });
      } catch (error) {
        if (toResearchFileFailure(error) === 'object_missing') {
          await gateway.updatePart(part, 'missing').catch(() => undefined);
        }
        throw error;
      }
      if (bytes.length !== part.byteSize || (await sha256Hex(bytes)) !== part.sha256) {
        throw new ResearchFileError('hash_mismatch');
      }
      archive.set(bytes, offsets.get(part.id) ?? 0);
      received += bytes.length;
      options.onProgress?.(received, totalBytes);
    }
    if ((await sha256Hex(archive)) !== first.archiveSha256) throw new ResearchFileError('hash_mismatch');
    archives.push(archive);
  }
  return archives;
}
