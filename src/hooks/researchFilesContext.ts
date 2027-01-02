import { createContext } from 'react';
import type {
  BookPackage,
  EnrichmentBatch,
  EnrichmentBatchItem,
  EnrichmentItemPatch,
  NewEnrichmentBatch,
  NewEnrichmentReferenceApproval,
  NewResearchAcquisition,
  NewResearchEnrichment,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileCategory,
  ResearchFileFailure,
  ResearchFileKind,
  ResearchFileSnapshot,
} from '../models';
import type { BookUploadOptions, BookUploadOutcome, BookUploadRequest } from '../services/bookPackageStore';
import type { StoreResult } from '../services/enrichmentCollector';
import type { ReviewedExport } from '../services/enrichmentImport';
import type { ReconcileOutcome, StoreFileRequest } from '../services/researchFileStore';

/** `not_ready` – מיגרציה 0015 לא הורצה; שאר המערכת פועלת כרגיל. */
export type ResearchFilesStatus = 'loading' | 'ready' | 'not_ready' | 'error';

export type UploadStatus = 'waiting' | 'uploading' | 'done' | 'failed' | 'cancelled';

/** קובץ בתור ההעלאה של הביקור. */
export interface UploadJob {
  id: string;
  /** תיאור למסך בלבד (סוג, או שם שמוצג בבחירה). אינו נשמר ואינו נשלח. */
  label: string;
  kind: ResearchFileKind;
  byteSize: number;
  sentBytes: number;
  status: UploadStatus;
  /** הקובץ כבר היה שמור, ולא הועלה שוב. */
  alreadyStored: boolean;
  failure: ResearchFileFailure | null;
}

export interface UploadItem {
  label: string;
  /** להצגת ההתקדמות. הגודל הקובע נמדד מהבתים שנקראו. */
  byteSize: number;
  request: StoreFileRequest;
}

export interface UploadBatchResult {
  stored: number;
  alreadyStored: number;
  failed: number;
  /** סיבת הכישלון הראשון. `null` – כל הקבצים נשמרו. */
  failure: ResearchFileFailure | null;
  /** כישלון של הרישום המשותף (למשל ייצוא העשרה), אחרי שכל הקבצים נשמרו. */
  recordFailure: ResearchFileFailure | null;
}

export type FileActionOutcome = { ok: true } | { ok: false; reason: ResearchFileFailure };

export interface ResearchFilesValue {
  /** `memory` – הדגמה: הקבצים בזיכרון הדפדפן בלבד. `shared` – המאגר הפרטי של המחקר. */
  storage: 'shared' | 'memory';
  status: ResearchFilesStatus;
  /** `null` עד לקריאה מוצלחת. מספרים אינם מוצגים כאפס לפני כן. */
  snapshot: ResearchFileSnapshot | null;
  /** סיבת הכישלון של הקריאה האחרונה. */
  failure: ResearchFileFailure | null;
  refresh: () => Promise<void>;
  /** האם הממשק מציע לשמור קבצים בקטגוריה: הרשאת עריכה ומתג פעיל. נאכף במסד. */
  canStore: (category: ResearchFileCategory) => boolean;
  uploads: readonly UploadJob[];
  isUploading: boolean;
  /**
   * מוסיף קבצים לתור ההעלאה (קובץ אחד בכל פעם). `record` נרשם אחרי שכל הקבצים של
   * הקבוצה נשמרו, גם אם חלקם נשמרו רק בניסיון חוזר.
   */
  upload: (items: readonly UploadItem[], record?: () => Promise<void>, signal?: AbortSignal) => Promise<UploadBatchResult>;
  cancelUpload: (jobId: string) => void;
  retryUpload: (jobId: string) => void;
  clearFinishedUploads: () => void;
  /** הורדה עם בדיקת הגיבוב. זורק `ResearchFileError`. */
  download: (file: ResearchFile, signal?: AbortSignal) => Promise<Uint8Array>;
  /** רישום ביומן המשיכות. */
  recordAcquisition: (acquisition: NewResearchAcquisition) => Promise<void>;
  createEnrichment: (enrichment: NewResearchEnrichment) => Promise<void>;
  addEnrichmentFiles: (enrichmentId: string, fileSha256s: readonly string[]) => Promise<void>;
  /** המרשם כפי שנקרא לאחרונה, למי שעובד ברצף ואינו ממתין לרינדור. */
  current: () => ResearchFileSnapshot | null;
  /** שומר ייצוא שנבדק, בתור של שאר ההעלאות, ורושם אותו אחרי שכל קבציו נשמרו. */
  storeExport: (review: ReviewedExport, replaces: ResearchEnrichment | null, signal?: AbortSignal) => Promise<StoreResult>;
  /** ארבע הפעולות של איסוף העשרות זורקות `ResearchFileError`, ואינן קוראות את המרשם מחדש. */
  createBatch: (input: NewEnrichmentBatch) => Promise<string>;
  cancelBatch: (batch: EnrichmentBatch) => Promise<void>;
  updateBatchItem: (item: Pick<EnrichmentBatchItem, 'id' | 'version'>, patch: EnrichmentItemPatch) => Promise<void>;
  approveReference: (input: NewEnrichmentReferenceApproval) => Promise<FileActionOutcome>;
  archiveFile: (file: ResearchFile, archived: boolean) => Promise<FileActionOutcome>;
  archiveEnrichment: (enrichment: ResearchEnrichment, archived: boolean) => Promise<FileActionOutcome>;
  /** העלאת ספר שלם, עבור מהדורה שכבר רשומה. אינה זורקת. מנוהלת ב-`BookUploadsProvider`. */
  storeBook: (request: BookUploadRequest, options?: BookUploadOptions) => Promise<BookUploadOutcome>;
  /** הארכיונים המקוריים של חבילה, אחרי בדיקת הגיבוב. זורק `ResearchFileError`. */
  downloadOriginals: (
    entry: BookPackage,
    options?: { signal?: AbortSignal; onProgress?: (receivedBytes: number, totalBytes: number) => void },
  ) => Promise<Uint8Array<ArrayBuffer>[]>;
  archivePackage: (entry: BookPackage, archived: boolean) => Promise<FileActionOutcome>;
  /** יישוב של העלאה שלא הושלמה, בלי הקובץ המקורי. */
  reconcile: (file: ResearchFile) => Promise<{ ok: true; outcome: ReconcileOutcome } | { ok: false; reason: ResearchFileFailure }>;
}

export const ResearchFilesContext = createContext<ResearchFilesValue | null>(null);
