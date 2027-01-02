import type {
  Recording,
  ReferenceImage,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileCategory,
  ResearchFileKind,
  ResearchFileSnapshot,
} from '../models';
import { isRecordingDataKind, RECORDING_DATA_KINDS, type RecordingDataKind } from '../utils/researchFileKinds';
import type { StoreFileRequest } from './researchFileStore';

/**
 * הגודל המרבי של קובץ אחד. תכנית ה-Free של Supabase מגבילה קובץ ל-50 MB, וזה גם הגבול
 * של שלושת המאגרים והמרשם (מיגרציה 0015).
 */
export const MAX_RESEARCH_FILE_BYTES = 50_000_000;

/**
 * נפח האחסון הכלול בתכנית ה-Free, לכל הפרויקטים של הארגון יחד (לפי supabase.com/pricing,
 * 23 בדצמבר 2026). להערכה בלבד: המערכת אינה יודעת איזו תכנית פעילה.
 */
export const FREE_PLAN_STORAGE_BYTES = 1_000_000_000;

export const RESEARCH_BUCKETS: Record<ResearchFileCategory, string> = {
  stimuli: 'study-stimuli',
  enrichments: 'study-enrichments',
  eye_tracking: 'study-eye-tracking',
};

export function categoryOfKind(kind: ResearchFileKind): ResearchFileCategory {
  if (kind === 'stimulus_image') return 'stimuli';
  return isRecordingDataKind(kind) ? 'eye_tracking' : 'enrichments';
}

export function emptyResearchFileSnapshot(): ResearchFileSnapshot {
  return { enabled: { stimuli: false, enrichments: false, eye_tracking: false }, files: [], enrichments: [], acquisitions: null, packages: null, collection: null };
}

/** הסוגים של ייצוא הקלטה שהמסד מקבל: לפני מיגרציה 0016 – קיבועים ומבט בלבד. */
export function storableRecordingKinds(snapshot: ResearchFileSnapshot): RecordingDataKind[] {
  return RECORDING_DATA_KINDS.filter(
    (kind) => snapshot.acquisitions !== null || kind === 'raw_fixations' || kind === 'raw_gaze',
  );
}

/** קובץ שאפשר להוריד: אושר במסד, אינו בארכיון ותוכנו לא נמצא שגוי. */
export function isAvailableFile(file: ResearchFile): boolean {
  return file.uploadStatus === 'stored' && file.archivedAt === null && file.validation !== 'invalid';
}

/**
 * העותק הפעיל (שמור או בהעלאה) של תוכן מסוג מסוים. לכל היותר אחד, לפי האינדקס במסד. עותק
 * שנמצא פגום אינו נחשב, כדי שאפשר יהיה לשמור את התוכן מחדש.
 */
export function findActiveCopy(files: readonly ResearchFile[], kind: ResearchFileKind, sha256: string): ResearchFile | null {
  return (
    files.find(
      (file) =>
        file.kind === kind &&
        file.sha256 === sha256 &&
        file.archivedAt === null &&
        file.validation !== 'invalid' &&
        (file.uploadStatus === 'stored' || file.uploadStatus === 'reserved'),
    ) ?? null
  );
}

/** הקובץ השמור של תמונת ייחוס, לפי גיבוב התוכן: תמונה זהה במקום אחר היא אותו קובץ. */
export function storedFileOfImage(files: readonly ResearchFile[], image: Pick<ReferenceImage, 'sha256'>): ResearchFile | null {
  return files.find((file) => file.kind === 'stimulus_image' && file.sha256 === image.sha256 && isAvailableFile(file)) ?? null;
}

/**
 * בקשה לשמירת תמונת ייחוס, עבור רשומה שכבר נשמרה במחקר. הגרסאות של תמונה הן הגרסאות
 * שבספריית הספרים (`ReferenceImage.revision`), ולכן קובץ של תמונה אינו "מחליף" קובץ אחר:
 * תוכן זהה בשני מקומות הוא קובץ אחד, והוא נשאר בשימוש גם כשאחד המקומות קיבל גרסה חדשה.
 */
export function stimulusImageRequest(
  image: ReferenceImage,
  bytes: Uint8Array,
  source: 'stimulus_set' | 'single_image',
): StoreFileRequest {
  return {
    kind: 'stimulus_image',
    sha256: image.sha256,
    mimeType: 'image/png',
    source,
    replacesFileId: null,
    referenceImageId: image.id,
    mapperVariant: null,
    rowCount: null,
    widthPx: image.widthPx,
    heightPx: image.heightPx,
    recordingIds: [],
    validation: 'valid',
    processing: 'processed',
    read: () => Promise.resolve(bytes),
  };
}

/** מזהי הקבצים שקובץ שמור אחר, שאינו בארכיון, החליף. */
export function replacedFileIds(files: readonly ResearchFile[]): Set<string> {
  return new Set(
    files.flatMap((file) => (file.replacesFileId !== null && isAvailableFile(file) ? [file.replacesFileId] : [])),
  );
}

export function replacedEnrichmentIds(enrichments: readonly ResearchEnrichment[]): Set<string> {
  return new Set(
    enrichments.flatMap((entry) =>
      entry.replacesEnrichmentId !== null && entry.archivedAt === null ? [entry.replacesEnrichmentId] : [],
    ),
  );
}

/**
 * גיבובי התיקיות שהוחלפו בייצוא חדש. אישור שניתן על תיקייה כזו אינו נספר עד לאישור על
 * הייצוא החדש; הרשומה השמורה עצמה אינה משתנה.
 */
export function replacedGroupShas(snapshot: ResearchFileSnapshot | null): ReadonlySet<string> {
  if (snapshot === null) return new Set();
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  return new Set(snapshot.enrichments.flatMap((entry) => (replaced.has(entry.id) ? [entry.groupSha256] : [])));
}

/** שרשרת הגרסאות של קובץ, מהחדשה לישנה. */
export function versionChain<T extends { id: string; versionNumber: number }>(
  entries: readonly T[],
  start: T,
  replacedIdOf: (entry: T) => string | null,
): T[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const chain = new Map<string, T>();
  const visit = (entry: T | undefined) => {
    if (entry === undefined || chain.has(entry.id)) return;
    chain.set(entry.id, entry);
    const previous = replacedIdOf(entry);
    if (previous !== null) visit(byId.get(previous));
    for (const next of entries) if (replacedIdOf(next) === entry.id) visit(next);
  };
  visit(start);
  return [...chain.values()].sort((a, b) => b.versionNumber - a.versionNumber);
}

/** הקבצים השמורים של ייצוא העשרה, והגיבובים שאין להם עותק זמין. */
export function filesOfEnrichment(
  files: readonly ResearchFile[],
  enrichment: ResearchEnrichment,
): { files: ResearchFile[]; missingSha256s: string[] } {
  const found: ResearchFile[] = [];
  const missingSha256s: string[] = [];
  for (const sha256 of enrichment.fileSha256s) {
    const file = files.find(
      (entry) => entry.sha256 === sha256 && categoryOfKind(entry.kind) === 'enrichments' && isAvailableFile(entry),
    );
    if (file === undefined) missingSha256s.push(sha256);
    else found.push(file);
  }
  return { files: found, missingSha256s };
}

export function filesOfRecording(files: readonly ResearchFile[], recordingId: Recording['id']): ResearchFile[] {
  return files.filter((file) => file.archivedAt === null && file.recordingIds.includes(recordingId));
}

/** נפח הקבצים שבמאגר, כולל קבצים בארכיון ובגרסאות קודמות (הם עדיין תופסים מקום). */
export function storedBytes(files: readonly ResearchFile[]): number {
  return files.reduce((sum, file) => sum + (file.uploadStatus === 'stored' ? file.byteSize : 0), 0);
}

/** נפח חלקי ה-ZIP המקוריים של ספרים (שלב 19A), כולל חבילות בארכיון. */
export function storedPackageBytes(packages: ResearchFileSnapshot['packages']): number {
  return (packages ?? [])
    .flatMap((entry) => entry.parts)
    .reduce((sum, part) => sum + (part.uploadStatus === 'stored' ? part.byteSize : 0), 0);
}
