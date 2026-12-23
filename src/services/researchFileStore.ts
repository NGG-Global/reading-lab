import type { NewResearchFile, ResearchFile, ResearchFileFailure, ResearchFileSnapshot } from '../models';
import { ResearchFileError, toResearchFileFailure, type ResearchFileGateway, type TransferOptions } from '../repositories';
import { sha256Hex } from '../utils/sha256';
import { categoryOfKind, findActiveCopy, MAX_RESEARCH_FILE_BYTES } from './researchFiles';

/*
 * סדר הפעולות של שמירה וקריאה במאגר הקבצים (שלב 18C).
 *
 * שמירה: גיבוב הבתים → חיפוש עותק קיים → רישום → העלאה → אישור במסד. קובץ שהרישום שלו
 * קיים וטרם אושר (העלאה שנקטעה) מושלם באותה רשומה: אם הבתים כבר הגיעו, נשלח האישור
 * בלבד. כישלון או ביטול משאירים את הרשומה במצב `reserved`, כדי שאפשר יהיה להשלים אותה.
 *
 * קריאה: הבתים שהורדו נבדקים תמיד מול הגיבוב שבמרשם. תוכן שונה אינו מוחזר.
 */

export type StoreFileRequest = Omit<NewResearchFile, 'sha256' | 'byteSize'> & {
  /** הגיבוב שחושב בבדיקה. תוכן שהשתנה מאז נדחה. */
  sha256: string;
  read: () => Promise<Uint8Array>;
};

export type StoreFileOutcome =
  | { ok: true; status: 'stored' | 'already_stored'; fileId: string }
  | { ok: false; reason: ResearchFileFailure };

async function confirmUpload(gateway: ResearchFileGateway, fileId: string): Promise<void> {
  const { files } = await gateway.load();
  const file = files.find((entry) => entry.id === fileId);
  if (file === undefined) throw new ResearchFileError('failed');
  if (file.uploadStatus === 'stored') return;
  await gateway.update(file, { uploadStatus: 'stored', takeOver: true });
}

/** רושם את הקובץ, או מוצא את הרשומה שנוצרה בינתיים (למשל במכשיר אחר). */
async function reserveOrFind(
  gateway: ResearchFileGateway,
  file: NewResearchFile,
): Promise<{ id: string; existing: ResearchFile | null }> {
  try {
    return { id: await gateway.reserve(file), existing: null };
  } catch (error) {
    if (toResearchFileFailure(error) !== 'duplicate') throw error;
    const existing = findActiveCopy((await gateway.load()).files, file.kind, file.sha256);
    if (existing === null) throw error;
    return { id: existing.id, existing };
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new ResearchFileError('cancelled');
}

/** שומר קובץ אחד. אינו זורק: כל כישלון מוחזר כקוד. */
export async function storeResearchFile(
  gateway: ResearchFileGateway,
  snapshot: ResearchFileSnapshot,
  request: StoreFileRequest,
  options: TransferOptions = {},
): Promise<StoreFileOutcome> {
  try {
    if (!snapshot.enabled[categoryOfKind(request.kind)]) return { ok: false, reason: 'disabled' };
    let bytes: Uint8Array;
    try {
      bytes = await request.read();
    } catch {
      return { ok: false, reason: 'read_failed' };
    }
    if (bytes.byteLength > MAX_RESEARCH_FILE_BYTES) return { ok: false, reason: 'too_large' };
    if ((await sha256Hex(bytes)) !== request.sha256) return { ok: false, reason: 'hash_mismatch' };
    throwIfAborted(options.signal);

    const file: NewResearchFile = {
      kind: request.kind,
      sha256: request.sha256,
      byteSize: bytes.byteLength,
      mimeType: request.mimeType,
      source: request.source,
      replacesFileId: request.replacesFileId,
      referenceImageId: request.referenceImageId,
      mapperVariant: request.mapperVariant,
      rowCount: request.rowCount,
      widthPx: request.widthPx,
      heightPx: request.heightPx,
      recordingIds: request.recordingIds,
      validation: request.validation,
      processing: request.processing,
    };
    const known = findActiveCopy(snapshot.files, file.kind, file.sha256);
    const { id, existing } = known === null ? await reserveOrFind(gateway, file) : { id: known.id, existing: known };
    if (existing?.uploadStatus === 'stored') return { ok: true, status: 'already_stored', fileId: id };
    throwIfAborted(options.signal);
    try {
      await gateway.upload({ id, kind: file.kind, mimeType: file.mimeType }, bytes, options);
    } catch (error) {
      // הבתים כבר במאגר מהעלאה קודמת שהאישור שלה לא הגיע: נשאר לאשר.
      if (toResearchFileFailure(error) !== 'already_uploaded') throw error;
    }
    await confirmUpload(gateway, id);
    return { ok: true, status: 'stored', fileId: id };
  } catch (error) {
    return { ok: false, reason: options.signal?.aborted === true ? 'cancelled' : toResearchFileFailure(error) };
  }
}

export type ReconcileOutcome = 'completed' | 'released';

/**
 * מיישב העלאה שלא הושלמה, בלי הקובץ המקורי: אם הבתים הגיעו למאגר בגודל הנכון הרשומה
 * מאושרת; אחרת היא מסומנת כהעלאה שבוטלה, והתוכן ניתן להעלאה מחדש.
 */
export async function reconcileReservedFile(gateway: ResearchFileGateway, file: ResearchFile): Promise<ReconcileOutcome> {
  try {
    await gateway.update(file, { uploadStatus: 'stored', takeOver: true });
    return 'completed';
  } catch (error) {
    const reason = toResearchFileFailure(error);
    if (reason !== 'object_missing' && reason !== 'size_mismatch') throw error;
    await gateway.update(file, { uploadStatus: 'failed' });
    return 'released';
  }
}

/**
 * מוריד קובץ ובודק את תוכנו מול הגיבוב שבמרשם. תוכן שונה מסומן במרשם (כשההרשאה מתירה)
 * ואינו מוחזר. קובץ שאינו במאגר מסומן כחסר רק אם גם המסד אינו מוצא אותו.
 */
export async function downloadVerified(
  gateway: ResearchFileGateway,
  file: ResearchFile,
  options: { signal?: AbortSignal | undefined } = {},
): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await gateway.download(file, options);
  } catch (error) {
    if (toResearchFileFailure(error) === 'object_missing') {
      await gateway.update(file, { uploadStatus: 'missing' }).catch(() => undefined);
    }
    throw error;
  }
  if (bytes.byteLength !== file.byteSize || (await sha256Hex(bytes)) !== file.sha256) {
    await gateway.update(file, { validation: 'invalid' }).catch(() => undefined);
    throw new ResearchFileError('hash_mismatch');
  }
  return bytes;
}
