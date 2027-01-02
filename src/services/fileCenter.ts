import type {
  PrintedLanguage,
  Recording,
  ReferenceImageKind,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileCategory,
  ResearchFileSnapshot,
  ResearchFileUploadStatus,
  ResearchFileValidation,
  StructureRole,
  StudyDataset,
} from '../models';
import { deriveExperimentDate } from './experimentDate';
import { isChild } from './participants';
import {
  categoryOfKind,
  filesOfEnrichment,
  isAvailableFile,
  replacedEnrichmentIds,
  replacedFileIds,
  storedBytes,
  storedFileOfImage,
  storedPackageBytes,
} from './researchFiles';
import { listActiveEditions, listEditionSlots, recordingBook, type EditionSlot } from './stimulusLibrary';

/*
 * מרכז הקבצים (שלב 18C.4). פונקציות טהורות: שורות, מונים, סינון ואפשרויות סינון. המידע על
 * הנבדק/ת, הספר והכפולה נגזר מהקישורים שבמרשם ואינו נשמר ברשומת הקובץ.
 */

export type FileCondition =
  | 'incomplete'
  | 'missing'
  | 'unmatched'
  | 'error'
  | 'duplicate'
  | 'replaced'
  | 'archived';

/** מקום בספר: כריכה, עמוד שער או כפולה לפי מספרה. */
export type FilePlace = 'cover' | 'title' | `spread:${number}` | `role:${StructureRole}`;

export interface FileBook {
  storyId: string | null;
  printedLanguage: PrintedLanguage;
}

export interface FileRow {
  file: ResearchFile;
  category: ResearchFileCategory;
  recordings: Recording[];
  sessionIds: string[];
  participants: { id: string; code: string }[];
  books: FileBook[];
  places: { place: FilePlace; kind: ReferenceImageKind; ordinal: number | null; research: EditionSlot['research'] }[];
  conditions: FileCondition[];
}

/** מקום בספר לסינון: לפי המספר המחקרי או התפקיד כשהוגדרו, כמו התווית שמוצגת. */
function placeOf({ kind, ordinal, research }: Pick<EditionSlot, 'kind' | 'ordinal' | 'research'>): FilePlace {
  if (research?.researchNumber === null) return `role:${research.role}`;
  return kind === 'spread' ? `spread:${research?.researchNumber ?? ordinal ?? 0}` : kind;
}

/** התמונות שאושרו לתיקיות ההעשרה, בכל הריצות. */
function confirmedImages(dataset: StudyDataset): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const entry of dataset.analysisReferenceConfirmations) {
    if (entry.referenceImageId === null) continue;
    const images = result.get(entry.groupSha256) ?? new Set<string>();
    images.add(entry.referenceImageId);
    result.set(entry.groupSha256, images);
  }
  return result;
}

export function buildFileRows(dataset: StudyDataset, snapshot: ResearchFileSnapshot): FileRow[] {
  const recordings = new Map(dataset.recordings.map((entry) => [entry.id, entry]));
  const sessions = new Map(dataset.sessions.map((entry) => [entry.id, entry]));
  const children = new Map(dataset.participants.filter(isChild).map((entry) => [entry.id, entry]));
  const editions = new Map(dataset.stimulusEditions.map((entry) => [entry.id, entry]));
  const imageInfo = new Map<string, { editionId: string; kind: ReferenceImageKind; ordinal: number | null; research: EditionSlot['research'] }>();
  for (const edition of dataset.stimulusEditions) {
    for (const slot of listEditionSlots(dataset, edition.id)) {
      for (const image of slot.revisions) imageInfo.set(image.id, { editionId: edition.id, kind: slot.kind, ordinal: slot.ordinal, research: slot.research });
    }
  }
  const imagesOfGroup = confirmedImages(dataset);
  const activeEnrichments = snapshot.enrichments.filter((entry) => entry.archivedAt === null);
  const replaced = replacedFileIds(snapshot.files);
  // תמונת הייצוא זהה בדרך כלל לתמונה שבספריית הספרים. זה המצב התקין, ולא כפילות.
  const copyKey = (file: ResearchFile) => `${file.kind === 'stimulus_image' ? 'library' : 'data'}:${file.sha256}`;
  const copies = new Map<string, number>();
  for (const file of snapshot.files) {
    if (isAvailableFile(file)) copies.set(copyKey(file), (copies.get(copyKey(file)) ?? 0) + 1);
  }

  return snapshot.files.map((file) => {
    const category = categoryOfKind(file.kind);
    const enrichments = category === 'enrichments' ? activeEnrichments.filter((entry) => entry.fileSha256s.includes(file.sha256)) : [];
    // תמונת הייצוא ומדדי ה-AOI אינם נושאים הקלטות משלהם: הן נלקחות מהייצוא שהקובץ שייך אליו.
    const recordingIds = new Set(file.recordingIds);
    if (recordingIds.size === 0) {
      for (const entry of enrichments) {
        for (const member of filesOfEnrichment(snapshot.files, entry).files) for (const id of member.recordingIds) recordingIds.add(id);
      }
    }
    const linked = [...recordingIds].flatMap((id) => recordings.get(id) ?? []);
    const sessionIds = [...new Set(linked.map((entry) => entry.sessionId))];
    const participants = [...new Set(sessionIds.flatMap((id) => sessions.get(id)?.childId ?? []))].flatMap((id) => {
      const child = children.get(id);
      return child === undefined ? [] : [{ id, code: child.code }];
    });

    const imageIds =
      category === 'stimuli'
        ? dataset.referenceImages.filter((image) => image.id === file.referenceImageId || image.sha256 === file.sha256).map((image) => image.id)
        : enrichments.flatMap((entry) => [...(imagesOfGroup.get(entry.groupSha256) ?? [])]);
    const books = new Map<string, FileBook>();
    const places = new Map<FilePlace, FileRow['places'][number]>();
    const addBook = (book: FileBook | null) => {
      if (book !== null) books.set(bookKey(book), { storyId: book.storyId, printedLanguage: book.printedLanguage });
    };
    for (const id of imageIds) {
      const info = imageInfo.get(id);
      if (info === undefined) continue;
      addBook(editions.get(info.editionId) ?? null);
      const place = placeOf(info);
      places.set(place, { place, kind: info.kind, ordinal: info.ordinal, research: info.research });
    }
    for (const recording of linked) addBook(recordingBook(dataset, recording));

    const conditions: FileCondition[] = [];
    const isCurrent = file.archivedAt === null && file.uploadStatus !== 'failed';
    if (file.archivedAt !== null) conditions.push('archived');
    if (replaced.has(file.id)) conditions.push('replaced');
    if (isCurrent) {
      if (file.uploadStatus === 'reserved') conditions.push('incomplete');
      if (file.uploadStatus === 'missing') conditions.push('missing');
      if (file.validation === 'invalid' || file.processing === 'failed') conditions.push('error');
      const isUnmatched =
        category === 'stimuli'
          ? imageIds.length === 0
          : category === 'enrichments'
            ? enrichments.length === 0 && !replaced.has(file.id)
            : linked.length === 0;
      if (file.uploadStatus === 'stored' && (isUnmatched || linked.length < file.recordingIds.length)) conditions.push('unmatched');
      if (isAvailableFile(file) && (copies.get(copyKey(file)) ?? 0) > 1) conditions.push('duplicate');
    }
    return { file, category, recordings: linked, sessionIds, participants, books: [...books.values()], places: [...places.values()], conditions };
  });
}

export function bookKey(book: FileBook): string {
  return book.printedLanguage === 'fictional_script' ? 'fictional_script' : (book.storyId ?? 'unknown');
}

/* ---------- מונים ---------- */

export interface FileCenterSummary {
  storedFiles: number;
  /** הנפח של כל הקבצים שבמאגר, כולל גרסאות קודמות וארכיון. */
  usedBytes: number;
  referenceImages: number;
  /** גרסאות נוכחיות של תמונות בספרים הפעילים שאין להן קובץ זמין. */
  imagesWithoutFile: number;
  /** `null` – קובצי מעקב אינם מוצגים לתפקיד זה, ולכן אינם נספרים כאפס. */
  rawFiles: number | null;
  mappedFixations: number | null;
  enrichments: number | null;
  /** ייצואים פעילים שאחד הקבצים הרשומים בהם אינו זמין. */
  incompleteEnrichments: number | null;
  conditions: Record<FileCondition, number>;
}

export function summarizeFiles(
  dataset: StudyDataset,
  snapshot: ResearchFileSnapshot,
  rows: readonly FileRow[],
  canSeeRawFiles: boolean,
): FileCenterSummary {
  const available = rows.filter((row) => isAvailableFile(row.file));
  const raw = (count: number) => (canSeeRawFiles ? count : null);
  const active = snapshot.enrichments.filter((entry) => entry.archivedAt === null);
  const conditions: Record<FileCondition, number> = {
    incomplete: 0,
    missing: 0,
    unmatched: 0,
    error: 0,
    duplicate: 0,
    replaced: 0,
    archived: 0,
  };
  for (const row of rows) for (const condition of row.conditions) conditions[condition] += 1;
  return {
    storedFiles: available.length,
    usedBytes: storedBytes(snapshot.files) + storedPackageBytes(snapshot.packages),
    referenceImages: available.filter((row) => row.file.kind === 'stimulus_image').length,
    imagesWithoutFile: listActiveEditions(dataset)
      .flatMap((edition) => listEditionSlots(dataset, edition.id))
      .filter((slot) => storedFileOfImage(snapshot.files, slot.current) === null).length,
    rawFiles: raw(available.filter((row) => row.category === 'eye_tracking').length),
    mappedFixations: raw(available.filter((row) => row.file.kind === 'mapped_fixations').length),
    enrichments: raw(active.length),
    incompleteEnrichments: raw(active.filter((entry) => filesOfEnrichment(snapshot.files, entry).missingSha256s.length > 0).length),
    conditions,
  };
}

/* ---------- סינון ---------- */

export type FileTypeFilter = 'all' | ResearchFileCategory | 'mapped_fixations';

export interface FileFilters {
  search: string;
  type: FileTypeFilter;
  participantId: string;
  sessionId: string;
  recordingId: string;
  book: string;
  printedLanguage: PrintedLanguage | '';
  place: FilePlace | '';
  uploadStatus: ResearchFileUploadStatus | '';
  validation: ResearchFileValidation | '';
  condition: FileCondition | '';
  runId: string;
  /** גרסאות קודמות, קבצים בארכיון והעלאות שבוטלו מוצגים רק לפי בקשה. */
  includeInactive: boolean;
}

export const EMPTY_FILE_FILTERS: FileFilters = {
  search: '',
  type: 'all',
  participantId: '',
  sessionId: '',
  recordingId: '',
  book: '',
  printedLanguage: '',
  place: '',
  uploadStatus: '',
  validation: '',
  condition: '',
  runId: '',
  includeInactive: false,
};

export function countActiveFileFilters(filters: FileFilters): number {
  return (Object.keys(EMPTY_FILE_FILTERS) as (keyof FileFilters)[]).filter((key) => filters[key] !== EMPTY_FILE_FILTERS[key]).length;
}

function isInactive(row: FileRow): boolean {
  return row.file.uploadStatus === 'failed' || row.conditions.includes('archived') || row.conditions.includes('replaced');
}

function matchesSearch(row: FileRow, search: string): boolean {
  const term = search.trim().toLowerCase();
  if (term === '') return true;
  return (
    row.participants.some((entry) => entry.code.toLowerCase().includes(term)) ||
    row.recordings.some((entry) => entry.id.toLowerCase().includes(term)) ||
    row.file.sha256.startsWith(term)
  );
}

/** הקבצים שעונים על כל המסננים, מהחדש לישן. */
export function filterFileRows(dataset: StudyDataset, rows: readonly FileRow[], filters: FileFilters): FileRow[] {
  const runShas =
    filters.runId === ''
      ? null
      : new Set(dataset.analysisSourceFiles.filter((entry) => entry.runId === filters.runId).map((entry) => entry.sha256));
  const showsInactive =
    filters.includeInactive ||
    filters.condition === 'archived' ||
    filters.condition === 'replaced' ||
    filters.uploadStatus === 'failed' ||
    runShas !== null;
  return rows
    .filter(
      (row) =>
        (showsInactive || !isInactive(row)) &&
        matchesSearch(row, filters.search) &&
        (filters.type === 'all' || filters.type === row.category || filters.type === row.file.kind) &&
        (filters.participantId === '' || row.participants.some((entry) => entry.id === filters.participantId)) &&
        (filters.sessionId === '' || row.sessionIds.includes(filters.sessionId)) &&
        (filters.recordingId === '' || row.recordings.some((entry) => entry.id === filters.recordingId)) &&
        (filters.book === '' || row.books.some((entry) => bookKey(entry) === filters.book)) &&
        (filters.printedLanguage === '' || row.books.some((entry) => entry.printedLanguage === filters.printedLanguage)) &&
        (filters.place === '' || row.places.some((entry) => entry.place === filters.place)) &&
        (filters.uploadStatus === '' || row.file.uploadStatus === filters.uploadStatus) &&
        (filters.validation === '' || row.file.validation === filters.validation) &&
        (filters.condition === '' || row.conditions.includes(filters.condition)) &&
        (runShas === null || runShas.has(row.file.sha256)),
    )
    .sort((a, b) => (a.file.reservedAt < b.file.reservedAt ? 1 : a.file.reservedAt > b.file.reservedAt ? -1 : 0));
}

export interface FileFilterOptions {
  participants: { id: string; code: string }[];
  sessions: { id: string; code: string; date: string | null; sequence: number }[];
  recordings: string[];
  books: { key: string; storyId: string | null }[];
  places: FileRow['places'];
}

/** אפשרויות הסינון: רק ערכים שיש להם קובץ. הניסוי וההקלטה מצטמצמים לנבדק/ת שנבחר/ה. */
export function fileFilterOptions(dataset: StudyDataset, rows: readonly FileRow[], filters: FileFilters): FileFilterOptions {
  const participants = new Map<string, string>();
  const books = new Map<string, { key: string; storyId: string | null }>();
  const places = new Map<FilePlace, FileRow['places'][number]>();
  const sessionIds = new Set<string>();
  const recordings = new Map<string, Recording>();
  for (const row of rows) {
    for (const entry of row.participants) participants.set(entry.id, entry.code);
    for (const entry of row.books) books.set(bookKey(entry), { key: bookKey(entry), storyId: entry.storyId });
    for (const entry of row.places) places.set(entry.place, entry);
    for (const id of row.sessionIds) sessionIds.add(id);
    for (const entry of row.recordings) recordings.set(entry.id, entry);
  }
  const sessions = dataset.sessions
    .filter((entry) => sessionIds.has(entry.id) && (filters.participantId === '' || entry.childId === filters.participantId))
    .map((entry) => ({
      id: entry.id,
      code: participants.get(entry.childId) ?? '',
      date: deriveExperimentDate(entry, dataset.recordings).date,
      sequence: entry.sequence,
    }));
  const allowedSessions = new Set(filters.sessionId === '' ? sessions.map((entry) => entry.id) : [filters.sessionId]);
  const byCode = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const kinds: Record<ReferenceImageKind, number> = { cover: 0, title: 1, spread: 2 };
  return {
    participants: [...participants].map(([id, code]) => ({ id, code })).sort((a, b) => byCode(a.code, b.code)),
    sessions: sessions.sort((a, b) => byCode(a.code, b.code) || a.sequence - b.sequence),
    recordings: [...recordings.values()].filter((entry) => allowedSessions.has(entry.sessionId)).map((entry) => entry.id).sort(byCode),
    books: [...books.values()],
    places: [...places.values()].sort((a, b) => kinds[a.kind] - kinds[b.kind] || (a.ordinal ?? 0) - (b.ordinal ?? 0)),
  };
}

/* ---------- ייצואים ---------- */

export interface EnrichmentRow {
  enrichment: ResearchEnrichment;
  isReplaced: boolean;
  missingFiles: number;
  participantCodes: string[];
}

export function buildEnrichmentRows(snapshot: ResearchFileSnapshot, rows: readonly FileRow[]): EnrichmentRow[] {
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  const byFile = new Map(rows.map((row) => [row.file.id, row]));
  return snapshot.enrichments
    .map((enrichment) => {
      const { files, missingSha256s } = filesOfEnrichment(snapshot.files, enrichment);
      const codes = new Set(files.flatMap((file) => (byFile.get(file.id)?.participants ?? []).map((entry) => entry.code)));
      return {
        enrichment,
        isReplaced: replaced.has(enrichment.id),
        missingFiles: missingSha256s.length,
        participantCodes: [...codes].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
      };
    })
    .sort((a, b) => (a.enrichment.storedAt < b.enrichment.storedAt ? 1 : a.enrichment.storedAt > b.enrichment.storedAt ? -1 : 0));
}
