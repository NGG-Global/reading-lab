import type {
  BookPackage,
  BookPackagePart,
  EnrichmentBatch,
  EnrichmentBatchItem,
  EnrichmentItemPatch,
  NewBookPackage,
  NewEnrichmentBatch,
  NewEnrichmentReferenceApproval,
  NewResearchAcquisition,
  NewResearchEnrichment,
  NewResearchFile,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileFailure,
  ResearchFilePatch,
  ResearchFileSnapshot,
} from '../models';

/** פעולה שנכשלה במאגר הקבצים. ההודעה היא הקוד בלבד; הודעת השרת אינה נשמרת ואינה מוצגת. */
export class ResearchFileError extends Error {
  readonly reason: ResearchFileFailure;

  constructor(reason: ResearchFileFailure) {
    super(reason);
    this.name = 'ResearchFileError';
    this.reason = reason;
  }
}

export function toResearchFileFailure(error: unknown): ResearchFileFailure {
  if (error instanceof ResearchFileError) return error.reason;
  if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
  if (error instanceof TypeError) return 'network';
  return 'failed';
}

export interface TransferOptions {
  signal?: AbortSignal | undefined;
  /** מספר הבתים שנשלחו עד כה. */
  onProgress?: ((sentBytes: number) => void) | undefined;
}

/**
 * הגישה למאגר הקבצים של מחקר אחד: המרשם (מיגרציה 0015) והקבצים שבמאגר הפרטי.
 *
 * - `shared` – Supabase Storage, עם ההתחברות של המשתמש/ת. `memory` – הדגמה: הקבצים
 *   נשארים בזיכרון הדפדפן ונעלמים בטעינה מחדש; דבר אינו נשלח.
 * - קובץ נרשם (`reserve`), מועלה (`upload`) ומאושר (`update`): רק המסד קובע שהקובץ
 *   נשמר. אין החלפה של קובץ קיים ואין מחיקה. סדר הפעולות נמצא ב-`services/researchFileStore.ts`.
 */
export interface ResearchFileGateway {
  readonly storage: 'shared' | 'memory';
  load(): Promise<ResearchFileSnapshot>;
  /** רושם קובץ לפני ההעלאה ומחזיר את המזהה שלו. */
  reserve(file: NewResearchFile): Promise<string>;
  /** מעלה את הבתים למיקום של רשומה שנרשמה. מיקום שכבר יש בו קובץ – `already_uploaded`. */
  upload(file: Pick<ResearchFile, 'id' | 'kind' | 'mimeType'>, bytes: Uint8Array, options?: TransferOptions): Promise<void>;
  /** הבתים כפי שהם במאגר. בדיקת הגיבוב היא באחריות הקורא/ת. */
  download(file: Pick<ResearchFile, 'id' | 'kind'>, options?: { signal?: AbortSignal | undefined }): Promise<Uint8Array>;
  update(file: ResearchFile, patch: ResearchFilePatch): Promise<void>;
  /** רושם משיכה מ-Pupil Cloud ביומן. בלי מיגרציה 0016 – `not_ready`. */
  recordAcquisition(acquisition: NewResearchAcquisition): Promise<void>;
  createEnrichment(enrichment: NewResearchEnrichment): Promise<string>;
  updateEnrichment(
    enrichment: ResearchEnrichment,
    patch: { fileSha256s?: readonly string[]; archived?: boolean },
  ): Promise<void>;
  /** פותח אצוות איסוף עם כל הפריטים שלה, בפעולה אחת. העשרה שכבר באיסוף – `duplicate`. בלי מיגרציה 0022 – `not_ready`. */
  createBatch(input: NewEnrichmentBatch): Promise<string>;
  /** מבטל אצווה. הפריטים הפתוחים נסגרים; מה שיובא נשאר. */
  cancelBatch(batch: EnrichmentBatch): Promise<void>;
  /** תופס פריט, מחדש תפיסה או מדווח תוצאה. פריט שחבר/ה אחר/ת עובד/ת עליו – `conflict`. */
  updateBatchItem(item: Pick<EnrichmentBatchItem, 'id' | 'version'>, patch: EnrichmentItemPatch): Promise<void>;
  /** רושם אישור של תמונת ייחוס, או ביטול שלו, כגרסה הבאה. */
  approveReference(input: NewEnrichmentReferenceApproval): Promise<void>;
  /** רושם חבילת ספר עם המניפסט של כל חלקיה, בפעולה אחת. בלי מיגרציה 0019 – `not_ready`. */
  reservePackage(input: NewBookPackage): Promise<string>;
  uploadPart(part: Pick<BookPackagePart, 'id'>, bytes: Uint8Array, options?: TransferOptions): Promise<void>;
  downloadPart(part: Pick<BookPackagePart, 'id'>, options?: { signal?: AbortSignal | undefined }): Promise<Uint8Array>;
  updatePart(part: BookPackagePart, status: 'stored' | 'missing'): Promise<void>;
  /** `complete` מתקבל רק כשהמסד מוצא את כל התמונות והחלקים; אחרת `incomplete`. */
  updatePackage(entry: BookPackage, patch: { complete?: true; archived?: boolean }): Promise<void>;
}
