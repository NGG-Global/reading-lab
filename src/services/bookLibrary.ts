import type {
  AoiSet,
  BookCloudStatus,
  BookPackage,
  PrintedLanguage,
  ReferenceImage,
  ResearchFileSnapshot,
  StimulusEdition,
  StudyDataset,
} from '../models';
import { findApprovedAoiSet } from './aoiSets';
import { findActiveCopy, storedFileOfImage } from './researchFiles';
import { listEditionSlots, planReselection, type EditionDraft, type EditionSlot, type SlotMatch, EDITION_FICTIONAL_BOOK } from './stimulusLibrary';
import type { BookPackageReview, PackageImage } from './bookPackageReader';

/* הנתונים של ספריית הספרים בענן (שלב 19A): מצב כל ספר, התאמה של חבילה למהדורה וסיכום הנפח. */

/** מצב ההעלאה של מהדורה בביקור הנוכחי. */
export type EditionUploadState = 'active' | 'failed' | null;

export interface BookSummary {
  edition: StimulusEdition;
  slots: EditionSlot[];
  cover: ReferenceImage | null;
  spreadCount: number;
  status: BookCloudStatus;
  /** `null` – המרשם טרם נקרא. */
  storedImages: number | null;
  /** הנפח של התמונות וחלקי ה-ZIP השמורים של המהדורה. `null` – לא ידוע. */
  storedImageBytes: number | null;
  storedArchiveBytes: number | null;
  missingImages: ReferenceImage[];
  /** החבילה הפעילה של הגרסאות העדכניות. */
  currentPackage: BookPackage | null;
  /** כפולות שלגרסה העדכנית שלהן יש AOI מאושר. */
  spreadsWithApprovedAoi: number;
  /** גרסאות AOI מאושרות בכל גרסאות התמונות של המהדורה. */
  approvedAoiCount: number;
  /** העדכון האחרון של ספריית הקבצים או של ה-AOI. `null` – לא ידוע. */
  lastUpdatedAt: string | null;
}

export type AoiProgress = 'none' | 'partial' | 'complete';

export function aoiProgressOf(summary: BookSummary): AoiProgress {
  if (summary.spreadsWithApprovedAoi === 0) return 'none';
  return summary.spreadsWithApprovedAoi === summary.spreadCount ? 'complete' : 'partial';
}

/** החבילה הפעילה שכוללת בדיוק את הגרסאות העדכניות של המהדורה. */
export function currentPackageOf(packages: readonly BookPackage[] | null, slots: readonly EditionSlot[]): BookPackage | null {
  const ids = new Set(slots.map((slot) => slot.current.id));
  return (
    packages
      ?.filter(
        (entry) =>
          entry.archivedAt === null &&
          entry.referenceImageIds.length === ids.size &&
          entry.referenceImageIds.every((id) => ids.has(id)),
      )
      .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null
  );
}

function cloudStatus(
  snapshot: ResearchFileSnapshot | null,
  images: readonly ReferenceImage[],
  entry: BookPackage | null,
  upload: EditionUploadState,
): BookCloudStatus {
  if (upload === 'active') return 'uploading';
  if (upload === 'failed') return 'error';
  if (snapshot === null) return 'unknown';
  const stored = images.filter((image) => storedFileOfImage(snapshot.files, image) !== null).length;
  const incomplete = entry?.status === 'incomplete' || entry?.parts.some((part) => part.uploadStatus !== 'stored') === true;
  if (stored === images.length && images.length > 0) return incomplete ? 'needs_files' : 'stored';
  const waiting = images.filter((image) => findActiveCopy(snapshot.files, 'stimulus_image', image.sha256)?.uploadStatus === 'reserved').length;
  if (waiting > 0 && stored + waiting === images.length) return 'pending_verification';
  const lost = images.some((image) => snapshot.files.some((file) => file.sha256 === image.sha256 && file.uploadStatus === 'missing'));
  if (incomplete || lost) return 'needs_files';
  return stored + waiting === 0 ? 'not_stored' : 'partial';
}

function latest(values: readonly (string | null)[]): string | null {
  return values.reduce<string | null>((max, value) => (value !== null && (max === null || value > max) ? value : max), null);
}

export function summarizeBook(
  dataset: StudyDataset,
  edition: StimulusEdition,
  snapshot: ResearchFileSnapshot | null,
  upload: EditionUploadState = null,
): BookSummary {
  const slots = listEditionSlots(dataset, edition.id);
  const current = slots.map((slot) => slot.current);
  const allImages = slots.flatMap((slot) => slot.revisions);
  const spreads = slots.filter((slot) => slot.kind === 'spread');
  const currentPackage = currentPackageOf(snapshot?.packages ?? null, slots);
  const missingImages = snapshot === null ? [] : current.filter((image) => storedFileOfImage(snapshot.files, image) === null);
  const hashes = new Set(allImages.map((image) => image.sha256));
  const files = snapshot?.files.filter((file) => file.kind === 'stimulus_image' && file.uploadStatus === 'stored' && hashes.has(file.sha256)) ?? [];
  const parts = snapshot?.packages?.filter((entry) => entry.editionId === edition.id).flatMap((entry) => entry.parts) ?? [];
  const approved = allImages.flatMap((image): AoiSet[] => {
    const set = findApprovedAoiSet(dataset, image.id);
    return set === null ? [] : [set];
  });
  return {
    edition,
    slots,
    cover: slots.find((slot) => slot.kind === 'cover')?.current ?? slots[0]?.current ?? null,
    spreadCount: spreads.length,
    status: cloudStatus(snapshot, current, currentPackage, upload),
    storedImages: snapshot === null ? null : current.length - missingImages.length,
    storedImageBytes: snapshot === null ? null : files.reduce((sum, file) => sum + file.byteSize, 0),
    storedArchiveBytes:
      snapshot?.packages == null
        ? null
        : parts.reduce((sum, part) => sum + (part.uploadStatus === 'stored' ? part.byteSize : 0), 0),
    missingImages,
    currentPackage,
    spreadsWithApprovedAoi: spreads.filter((slot) => findApprovedAoiSet(dataset, slot.current.id) !== null).length,
    approvedAoiCount: approved.length,
    lastUpdatedAt: latest([...files.map((file) => file.storedAt), ...approved.map((set) => set.approvedAt), currentPackage?.completedAt ?? null]),
  };
}

/* ---------- סינון ---------- */

export interface BookFilters {
  book: string;
  language: PrintedLanguage | '';
  status: BookCloudStatus | '';
  aoi: AoiProgress | '';
}

export const EMPTY_BOOK_FILTERS: BookFilters = { book: '', language: '', status: '', aoi: '' };

export function filterBooks(books: readonly BookSummary[], filters: BookFilters): BookSummary[] {
  return books.filter(
    (book) =>
      (filters.book === '' || (book.edition.storyId ?? EDITION_FICTIONAL_BOOK) === filters.book) &&
      (filters.language === '' || book.edition.printedLanguage === filters.language) &&
      (filters.status === '' || book.status === filters.status) &&
      (filters.aoi === '' || aoiProgressOf(book) === filters.aoi),
  );
}

/* ---------- התאמה של חבילה למהדורה ---------- */

/** התאמות של חבילה שנבדקה. התוכן אינו מוחזק בשלב זה, ולכן אין לשמור ממנה בתים. */
export type PackageMatch =
  | { kind: 'identical'; matches: SlotMatch[]; earlier: number }
  /** תמונות שונות: נדרש אישור מפורש לגרסאות חדשות. */
  | { kind: 'changed'; matches: SlotMatch[]; changed: SlotMatch[]; changedWithAoi: number }
  | { kind: 'structure_changed'; differences: { kind: 'missing_slot' | 'extra_slot' | 'kind_changed'; sequence: number }[] }
  | { kind: 'empty' };

const NO_BYTES = new Uint8Array();

export function matchPackageToEdition(
  dataset: StudyDataset,
  editionId: string,
  images: readonly PackageImage[],
): PackageMatch {
  const plan = planReselection(dataset, editionId, images.map((image) => ({ ...image, bytes: NO_BYTES })));
  if (!plan.ok) {
    return plan.reason === 'edition_empty' ? { kind: 'empty' } : { kind: 'structure_changed', differences: plan.differences };
  }
  const changed = plan.matches.filter((match) => match.status === 'changed');
  // תמונה שזהה לגרסה קודמת מצורפת לאותה גרסה, ואינה חוזרת להיות העדכנית.
  const earlier = plan.matches.filter((match) => match.status === 'matches_earlier_revision').length;
  if (changed.length === 0) return { kind: 'identical', matches: plan.matches, earlier };
  return {
    kind: 'changed',
    matches: plan.matches,
    changed,
    changedWithAoi: changed.filter((match) => findApprovedAoiSet(dataset, match.slot.current.id) !== null).length,
  };
}

/** מהדורה פעילה עם אותו ספר, שפה וקוד, ללא תלות באותיות גדולות וקטנות. */
export function findEditionByIdentity(dataset: StudyDataset, draft: EditionDraft): StimulusEdition | null {
  const storyId = draft.book === EDITION_FICTIONAL_BOOK ? null : draft.book;
  return (
    dataset.stimulusEditions.find(
      (edition) =>
        edition.archivedOn === null &&
        edition.storyId === storyId &&
        edition.printedLanguage === draft.printedLanguage &&
        edition.editionCode.toLowerCase() === draft.editionCode.trim().toLowerCase(),
    ) ?? null
  );
}

/** הנפח שיתווסף למאגר: תמונות שאין להן עותק, וה-ZIP המקורי אם נבחר. הערכה לפני ההעלאה. */
export function estimateAddedBytes(
  review: BookPackageReview,
  snapshot: ResearchFileSnapshot,
  storeOriginal: boolean,
): number {
  const images = [...new Map(review.images.map((image) => [image.sha256, image])).values()]
    .filter((image) => storedFileOfImage(snapshot.files, image) === null)
    .reduce((sum, image) => sum + image.byteSize, 0);
  const archives = storeOriginal ? review.archives.reduce((sum, archive) => sum + archive.manifest.byteSize, 0) : 0;
  return images + archives;
}

/* ---------- אחסון הספרים ---------- */

export interface BookStorageSummary {
  storedBooks: number;
  storedImages: number;
  imageBytes: number;
  /** `null` – מיגרציה 0019 לא הורצה. */
  archiveBytes: number | null;
  incompleteUploads: number;
  /** קבוצות של מהדורות פעילות עם אותו תוכן בדיוק. */
  duplicatePackages: number;
  missingFiles: number;
}

/** מדידה לפי הרשומות שבמרשם. אינה כוללת קבצים של מחקרים אחרים או קיבולת פנויה. */
export function summarizeBookStorage(snapshot: ResearchFileSnapshot, books: readonly BookSummary[]): BookStorageSummary {
  const files = snapshot.files.filter((file) => file.kind === 'stimulus_image');
  const stored = files.filter((file) => file.uploadStatus === 'stored');
  const active = snapshot.packages?.filter((entry) => entry.archivedAt === null) ?? [];
  const parts = snapshot.packages?.flatMap((entry) => entry.parts) ?? [];
  const editionsByContent = new Map<string, Set<string>>();
  for (const book of books) {
    if (book.slots.length === 0 || book.edition.archivedOn !== null) continue;
    const key = book.slots.map((slot) => `${String(slot.sequence)}:${slot.current.sha256}`).join('|');
    editionsByContent.set(key, (editionsByContent.get(key) ?? new Set()).add(book.edition.id));
  }
  return {
    storedBooks: books.filter((book) => book.edition.archivedOn === null && book.status === 'stored').length,
    storedImages: stored.length,
    imageBytes: stored.reduce((sum, file) => sum + file.byteSize, 0),
    archiveBytes:
      snapshot.packages === null
        ? null
        : parts.reduce((sum, part) => sum + (part.uploadStatus === 'stored' ? part.byteSize : 0), 0),
    incompleteUploads:
      files.filter((file) => file.uploadStatus === 'reserved' && file.archivedAt === null).length +
      active.filter((entry) => entry.status === 'incomplete').length,
    duplicatePackages: [...editionsByContent.values()].filter((editions) => editions.size > 1).length,
    missingFiles:
      files.filter((file) => file.uploadStatus === 'missing' && file.archivedAt === null).length +
      active.flatMap((entry) => entry.parts).filter((part) => part.uploadStatus === 'missing').length,
  };
}
