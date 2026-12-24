import type {
  NewResearchEnrichment,
  PupilMapperVariant,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileKind,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { isRecordingDataKind, RECORDING_DATA_KINDS, type RecordingDataKind } from '../utils/researchFileKinds';
import { sha256Hex } from '../utils/sha256';
import { excludeArchived } from './archive';
import { parseCsv } from './csv';
import type { GazeAnalysis } from './gazeImport';
import {
  normalizePupilHeader,
  readPupilEntries,
  recognizePupilHeaders,
  trimPupilCell,
  type PupilExportGroup,
  type PupilSourceEntry,
} from './pupilExport';
import {
  filesOfEnrichment,
  findActiveCopy,
  isAvailableFile,
  MAX_RESEARCH_FILE_BYTES,
  replacedEnrichmentIds,
  replacedFileIds,
} from './researchFiles';
import type { StoreFileRequest } from './researchFileStore';

/*
 * שמירה קבועה של קובצי Pupil Cloud ופתיחתם מהמאגר (שלב 18C.3).
 *
 * - נשמרים רק קבצים מוכרים, לפי בחירה מפורשת. קבצים אחרים שבארכיון אינם מוצעים כלל.
 * - קובץ שיש בו הקלטה שאינה במחקר (או שאינה מזוהה חד-משמעית) אינו נשמר: הבתים המקוריים
 *   נשמרים כמות שהם, ולכן אי אפשר להשמיט ממנו את ההקלטה הזו.
 * - מהעמודות נקראים כאן רק הכותרות ו-`recording id`.
 * - פתיחה מהמאגר עוברת באותו מסלול קריאה של קובץ מהמכשיר (`readPupilEntries`), אחרי בדיקת
 *   הגיבוב של כל קובץ. התיקייה מקבלת את המזהה המקורי שלה, כך שההחלטות השמורות חלות עליה.
 */

/** קובץ שאפשר לשמור, אחרי זיהוי. */
export interface StorableFile {
  sha256: string;
  kind: ResearchFileKind;
  byteSize: number;
  mimeType: 'text/csv' | 'image/png' | 'image/jpeg';
  mapperVariant: PupilMapperVariant | null;
  rowCount: number | null;
  widthPx: number | null;
  heightPx: number | null;
  /** מזהי ההקלטות ב-Pupil Cloud שבקובץ, כפי שהופיעו. */
  recordingRefs: string[];
  validation: 'valid' | 'unverified';
  processing: 'processed' | 'not_processed';
  read: () => Promise<Uint8Array>;
}

export type StorageBlocker =
  | 'too_large'
  | 'recordings_missing'
  | 'unmatched_recording'
  | 'ambiguous_recording';

async function bytesOf(entry: PupilSourceEntry): Promise<Uint8Array> {
  const read = await entry.read();
  if (!read.ok) throw new Error(read.issue);
  return read.data;
}

function distinct(values: Iterable<string>): string[] {
  return [...new Set(values)].filter((value) => value !== '').sort();
}

/* ---------- זיהוי ---------- */

export type GazeFileType = 'mapped' | 'raw' | null;

/** מבט ממופה (ייצוא העשרה) או מבט גולמי (ייצוא הקלטה), לפי הכותרות המתועדות בלבד. */
export function gazeFileTypeOf(headers: readonly string[]): GazeFileType {
  const known = new Set(headers.map(normalizePupilHeader));
  if (!['section id', 'recording id', 'timestamp [ns]'].every((header) => known.has(header))) return null;
  if ([...known].some((header) => header.startsWith('gaze detected '))) return 'mapped';
  return known.has('gaze x [px]') && known.has('gaze y [px]') ? 'raw' : null;
}

interface RecordingColumnScan {
  headers: string[];
  recordingRefs: string[];
  rowCount: number;
}

/**
 * סורק קובץ CSV גדול: הכותרות, מספר השורות והערכים של `recording id`. קובץ בלי מירכאות
 * (כך בייצוא המתועד: מזהים ומספרים) נסרק שורה-שורה, בלי לבנות את כל התאים בזיכרון.
 */
export function scanRecordingColumn(text: string): RecordingColumnScan | null {
  if (text.includes('"') || /\r(?!\n)/.test(text)) {
    const parsed = parseCsv(text, { maxRows: 1_000_000, allowNoDataRows: true });
    if (!parsed.ok) return null;
    const { headers, rows } = parsed.table;
    const index = headers.map(normalizePupilHeader).indexOf('recording id');
    return {
      headers,
      recordingRefs: index === -1 ? [] : distinct(rows.map((row) => trimPupilCell(row[index] ?? ''))),
      rowCount: rows.length,
    };
  }
  let position = 0;
  let headers: string[] | null = null;
  let index = -1;
  let rowCount = 0;
  const refs = new Set<string>();
  while (position < text.length) {
    const newline = text.indexOf('\n', position);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(position, end).replace(/\r$/, '');
    position = end + 1;
    if (line.trim() === '') continue;
    const cells = line.split(',');
    if (headers === null) {
      headers = cells.map((cell) => cell.replace(/^\uFEFF/, ''));
      index = headers.map(normalizePupilHeader).indexOf('recording id');
      continue;
    }
    rowCount += 1;
    if (index !== -1) refs.add(trimPupilCell(cells[index] ?? ''));
  }
  return headers === null ? null : { headers, recordingRefs: distinct(refs), rowCount };
}

function decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** קורא קובץ CSV לצורך שמירה בלבד: הכותרות ומזהי ההקלטות. הוא אינו משמש לחישוב. */
async function inspectCsv(
  entry: PupilSourceEntry,
  kind: ResearchFileKind,
  isRecognized: (headers: readonly string[]) => boolean,
): Promise<StorableFile | null> {
  if (entry.size > MAX_RESEARCH_FILE_BYTES) return null;
  const bytes = await bytesOf(entry).catch(() => null);
  const text = bytes === null ? null : decode(bytes);
  const scan = text === null ? null : scanRecordingColumn(text);
  if (bytes === null || scan === null || !isRecognized(scan.headers)) return null;
  return {
    sha256: await sha256Hex(bytes),
    kind,
    byteSize: bytes.byteLength,
    mimeType: 'text/csv',
    mapperVariant: null,
    rowCount: scan.rowCount,
    widthPx: null,
    heightPx: null,
    recordingRefs: scan.recordingRefs,
    validation: 'unverified',
    processing: 'not_processed',
    read: () => bytesOf(entry),
  };
}

/** קובץ המבט הממופה של ייצוא העשרה. */
export function inspectMappedGaze(entry: PupilSourceEntry): Promise<StorableFile | null> {
  return inspectCsv(entry, 'mapped_gaze', (headers) => gazeFileTypeOf(headers) === 'mapped');
}

const ENRICHMENT_FILE_KINDS = {
  fixations: 'mapped_fixations',
  aoi_fixations: 'aoi_fixations',
  aoi_metrics: 'aoi_metrics',
  sections: 'sections',
} as const satisfies Record<string, ResearchFileKind>;

/** הקבצים של תיקיית העשרה שאפשר לשמור, בלי `gaze.csv` (שנקרא רק כשמבקשים אותו). */
export function storableFilesOf(group: PupilExportGroup): StorableFile[] {
  const entries = new Map(group.sources.map((entry) => [entry.path, entry]));
  const variant = group.files.find((file) => file.kind === 'fixations' && file.table !== null)?.variant ?? null;
  const files: StorableFile[] = [];
  for (const file of group.files) {
    const kind = file.kind in ENRICHMENT_FILE_KINDS ? ENRICHMENT_FILE_KINDS[file.kind as keyof typeof ENRICHMENT_FILE_KINDS] : null;
    const entry = entries.get(file.path);
    if (kind === null || entry === undefined || file.sha256 === null || file.table === null) continue;
    if (file.issue !== null && file.issue !== 'duplicate_file') continue;
    const column = file.columns.recording_id;
    files.push({
      sha256: file.sha256,
      kind,
      byteSize: file.byteSize,
      mimeType: 'text/csv',
      mapperVariant: variant,
      rowCount: file.table.rows.length,
      widthPx: null,
      heightPx: null,
      recordingRefs: column === undefined ? [] : distinct(file.table.rows.map((row) => trimPupilCell(row[column] ?? ''))),
      // המבנה של `sections.csv` אינו מתועד: נבדקים בו מזהים בלבד.
      validation: kind === 'sections' ? 'unverified' : 'valid',
      processing: 'processed',
      read: () => bytesOf(entry),
    });
  }
  const reference = group.referenceImage;
  const entry = reference === null ? undefined : entries.get(reference.path);
  if (reference !== null && entry !== undefined && reference.widthPx !== null && reference.heightPx !== null) {
    files.push({
      sha256: reference.sha256,
      kind: 'export_reference_image',
      byteSize: reference.byteSize,
      mimeType: reference.format === 'png' ? 'image/png' : 'image/jpeg',
      mapperVariant: variant,
      rowCount: null,
      widthPx: reference.widthPx,
      heightPx: reference.heightPx,
      recordingRefs: [],
      validation: 'valid',
      processing: 'processed',
      read: () => bytesOf(entry),
    });
  }
  return files;
}

/** קובץ המבט הממופה של התיקייה, אם נבחר. לא נקרא עדיין. */
export function gazeEntryOf(group: PupilExportGroup): PupilSourceEntry | null {
  const file = group.files.find((entry) => entry.kind === 'gaze');
  return file === undefined ? null : (group.sources.find((entry) => entry.path === file.path) ?? null);
}

export interface RawExportRead {
  files: StorableFile[];
  /** קבצים בשם מוכר שהמבנה שלהם אינו של ייצוא הקלטה גולמי (למשל ייצוא העשרה). */
  unrecognized: number;
  /** קבצים אחרים בבחירה. לא נקראו. */
  ignored: number;
}

/** הקבצים של ייצוא הקלטה: שם הקובץ המתועד והכותרות שבלעדיהן הוא אינו מזוהה. */
const RECORDING_FILES: Record<string, { kind: RecordingDataKind; headers: readonly string[] | null }> = {
  'fixations.csv': { kind: 'raw_fixations', headers: null },
  'gaze.csv': { kind: 'raw_gaze', headers: null },
  'events.csv': { kind: 'raw_events', headers: ['recording id', 'timestamp [ns]', 'name', 'type'] },
  'blinks.csv': {
    kind: 'raw_blinks',
    headers: ['section id', 'recording id', 'blink id', 'start timestamp [ns]', 'end timestamp [ns]', 'duration [ms]'],
  },
  'saccades.csv': {
    kind: 'raw_saccades',
    headers: ['section id', 'recording id', 'saccade id', 'start timestamp [ns]', 'end timestamp [ns]', 'duration [ms]'],
  },
  'world_timestamps.csv': { kind: 'scene_timestamps', headers: ['section id', 'recording id', 'timestamp [ns]'] },
};

function isRecordingFile(kind: RecordingDataKind, required: readonly string[] | null, headers: readonly string[]): boolean {
  if (kind === 'raw_fixations') return recognizePupilHeaders(headers).kind === 'raw_fixations';
  if (kind === 'raw_gaze') return gazeFileTypeOf(headers) === 'raw';
  const known = new Set(headers.map(normalizePupilHeader));
  return (required ?? []).every((header) => known.has(header));
}

/**
 * מזהה את הקבצים של ייצוא הקלטה ("Timeseries Data") מהסוגים שהתבקשו. רק הם נפתחים, ומהם
 * נקראים הכותרות ומזהה ההקלטה; וידאו ושאר הקבצים אינם נפתחים, ושמות התיקיות (שכוללים את
 * שם ההקלטה) אינם מוצגים ואינם נשמרים.
 */
export async function readRawRecordingExport(
  entries: readonly PupilSourceEntry[],
  kinds: readonly RecordingDataKind[] = RECORDING_DATA_KINDS,
): Promise<RawExportRead> {
  const result: RawExportRead = { files: [], unrecognized: 0, ignored: 0 };
  const known = new Set<string>();
  for (const entry of entries) {
    const name = entry.path.slice(entry.path.lastIndexOf('/') + 1).toLowerCase();
    const type = Object.hasOwn(RECORDING_FILES, name) ? RECORDING_FILES[name] : undefined;
    if (type === undefined || !kinds.includes(type.kind)) {
      result.ignored += 1;
      continue;
    }
    const file = await inspectCsv(entry, type.kind, (headers) => isRecordingFile(type.kind, type.headers, headers));
    if (file === null) result.unrecognized += 1;
    else if (!known.has(`${file.kind}:${file.sha256}`)) {
      known.add(`${file.kind}:${file.sha256}`);
      result.files.push(file);
    }
  }
  return result;
}

/* ---------- שיוך להקלטות ובקשות שמירה ---------- */

export interface StorageMatch {
  recordingIds: string[];
  /** מזהי Pupil Cloud שאין להם הקלטה אחת במחקר. */
  unmatchedRefs: string[];
  blocker: StorageBlocker | null;
}

/** משייך את ההקלטות שבקובץ להקלטות במחקר, לפי מזהה Pupil Cloud זהה בלבד. */
export function matchStorage(source: StudyDataset, file: StorableFile): StorageMatch {
  const { recordings } = excludeArchived(source);
  const recordingIds: string[] = [];
  const unmatchedRefs: string[] = [];
  let ambiguous = false;
  for (const ref of file.recordingRefs) {
    const matches = recordings.filter((recording) => recording.pupilCloudId === ref);
    const [match] = matches;
    if (matches.length === 1 && match !== undefined) recordingIds.push(match.id);
    else {
      unmatchedRefs.push(ref);
      if (matches.length > 1) ambiguous = true;
    }
  }
  const needsRecordings = file.kind === 'mapped_fixations' || file.kind === 'mapped_gaze' || isRecordingDataKind(file.kind);
  const blocker: StorageBlocker | null =
    file.byteSize > MAX_RESEARCH_FILE_BYTES
      ? 'too_large'
      : unmatchedRefs.length > 0
        ? ambiguous
          ? 'ambiguous_recording'
          : 'unmatched_recording'
        : needsRecordings && recordingIds.length === 0
          ? 'recordings_missing'
          : null;
  return { recordingIds, unmatchedRefs, blocker };
}

/**
 * הקובץ שהקובץ החדש מחליף: אותו סוג בייצוא שהוחלף, כשהתוכן שונה והקובץ הישן טרם הוחלף.
 * קובץ שמשותף לייצואים אחרים נשאר ללא שינוי.
 */
function replacedFileOf(
  snapshot: ResearchFileSnapshot,
  replaces: ResearchEnrichment | null,
  file: StorableFile,
): ResearchFile | null {
  if (replaces === null) return null;
  const already = replacedFileIds(snapshot.files);
  const previous = filesOfEnrichment(snapshot.files, replaces).files.filter((entry) => entry.kind === file.kind);
  const [only] = previous;
  if (previous.length !== 1 || only === undefined || only.sha256 === file.sha256 || already.has(only.id)) return null;
  const shared = snapshot.enrichments.some(
    (entry) => entry.id !== replaces.id && entry.archivedAt === null && entry.fileSha256s.includes(only.sha256),
  );
  return shared ? null : only;
}

export function storageRequest(
  file: StorableFile,
  recordingIds: readonly string[],
  context: { snapshot: ResearchFileSnapshot; replaces: ResearchEnrichment | null },
): StoreFileRequest {
  return {
    kind: file.kind,
    sha256: file.sha256,
    mimeType: file.mimeType,
    source: isRecordingDataKind(file.kind) ? 'pupil_recording_export' : 'pupil_enrichment_export',
    replacesFileId: replacedFileOf(context.snapshot, context.replaces, file)?.id ?? null,
    referenceImageId: null,
    mapperVariant: file.mapperVariant,
    rowCount: file.rowCount,
    widthPx: file.widthPx,
    heightPx: file.heightPx,
    recordingIds,
    validation: file.validation,
    processing: file.processing,
    read: file.read,
  };
}

/**
 * הקובץ הגולמי השמור שקובץ חדש עשוי להחליף: אותו סוג, אותן הקלטות בדיוק, תוכן שונה, וטרם
 * הוחלף. הצעה בלבד; ההחלפה נעשית בבחירה מפורשת, והקובץ הקודם נשאר במאגר.
 */
export function rawReplacementOf(
  snapshot: ResearchFileSnapshot,
  file: Pick<StorableFile, 'kind' | 'sha256'>,
  recordingIds: readonly string[],
): ResearchFile | null {
  const already = replacedFileIds(snapshot.files);
  const wanted = [...recordingIds].sort().join('|');
  const matches = snapshot.files.filter(
    (entry) =>
      entry.kind === file.kind &&
      entry.sha256 !== file.sha256 &&
      isAvailableFile(entry) &&
      !already.has(entry.id) &&
      [...entry.recordingIds].sort().join('|') === wanted,
  );
  const [only] = matches;
  return matches.length === 1 && only !== undefined ? only : null;
}

/** הייצוא השמור (הפעיל) של תיקייה, לפי המזהה שלה. */
export function storedEnrichmentOf(snapshot: ResearchFileSnapshot | null, groupSha256: string): ResearchEnrichment | null {
  return snapshot?.enrichments.find((entry) => entry.groupSha256 === groupSha256 && entry.archivedAt === null) ?? null;
}

/** ההקלטות של ייצוא שמור, לפי הקבצים שלו. */
export function recordingIdsOfEnrichment(snapshot: ResearchFileSnapshot, enrichment: ResearchEnrichment): string[] {
  return [...new Set(filesOfEnrichment(snapshot.files, enrichment).files.flatMap((file) => file.recordingIds))];
}

/**
 * ייצואים שמורים שהייצוא החדש עשוי להחליף: פעילים, טרם הוחלפו, ומשותפת להם הקלטה אחת
 * לפחות. זו רשימה לבחירה בלבד; דבר אינו מוחלף בלי בחירה מפורשת.
 */
export function replacementCandidates(
  snapshot: ResearchFileSnapshot,
  groupSha256: string,
  recordingIds: readonly string[],
): ResearchEnrichment[] {
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  const wanted = new Set(recordingIds);
  return snapshot.enrichments.filter(
    (entry) =>
      entry.archivedAt === null &&
      entry.groupSha256 !== groupSha256 &&
      !replaced.has(entry.id) &&
      recordingIdsOfEnrichment(snapshot, entry).some((id) => wanted.has(id)),
  );
}

export function newEnrichmentRecord(
  group: PupilExportGroup,
  fileSha256s: readonly string[],
  replaces: ResearchEnrichment | null,
): NewResearchEnrichment {
  return {
    groupSha256: group.id,
    memberSha256s: group.memberSha256s,
    fileSha256s: [...new Set(fileSha256s)],
    mapperVariant: group.files.find((file) => file.kind === 'fixations' && file.table !== null)?.variant ?? null,
    replacesEnrichmentId: replaces?.id ?? null,
  };
}

export function isStoredContent(snapshot: ResearchFileSnapshot, file: Pick<StorableFile, 'kind' | 'sha256'>): boolean {
  const copy = findActiveCopy(snapshot.files, file.kind, file.sha256);
  return copy !== null && isAvailableFile(copy);
}

/* ---------- פתיחה מהמאגר ---------- */

const STORED_NAMES: Partial<Record<ResearchFileKind, string>> = {
  mapped_fixations: 'fixations.csv',
  aoi_fixations: 'aoi_fixations.csv',
  aoi_metrics: 'aoi_metrics.csv',
  sections: 'sections.csv',
  export_reference_image: 'reference_image',
};

export type OpenStoredResult =
  | { ok: true; group: PupilExportGroup; missingFiles: number }
  | { ok: false; reason: 'fixations_missing' | 'identity_mismatch' | 'unreadable' };

/**
 * בונה תיקיית העשרה מהקבצים השמורים. `download` חייב לבדוק את הגיבוב. קובץ המבט אינו
 * מורד: הוא אינו משמש לחישוב.
 */
export async function openStoredEnrichment(
  snapshot: ResearchFileSnapshot,
  enrichment: ResearchEnrichment,
  download: (file: ResearchFile) => Promise<Uint8Array>,
): Promise<OpenStoredResult> {
  const { files, missingSha256s } = filesOfEnrichment(snapshot.files, enrichment);
  if (!files.some((file) => file.kind === 'mapped_fixations')) return { ok: false, reason: 'fixations_missing' };
  const entries: PupilSourceEntry[] = [];
  for (const file of files) {
    const base = STORED_NAMES[file.kind];
    if (base === undefined) continue;
    const bytes = await download(file);
    const path = file.kind === 'export_reference_image' ? `${base}.${file.mimeType === 'image/png' ? 'png' : 'jpeg'}` : base;
    entries.push({ path, size: bytes.byteLength, read: () => Promise.resolve({ ok: true, data: bytes }) });
  }
  // המזהה המקורי מתקבל רק אם הוא אכן נגזר מהגיבובים הרשומים, וכל קובץ שנפתח הוא אחד מהם.
  const identity = await sha256Hex(new TextEncoder().encode(JSON.stringify([...enrichment.memberSha256s].sort())));
  const { groups } = await readPupilEntries(entries, 'stored');
  const [group] = groups;
  if (group === undefined) return { ok: false, reason: 'unreadable' };
  const members = new Set(enrichment.memberSha256s);
  if (identity !== enrichment.groupSha256 || !group.memberSha256s.every((sha256) => members.has(sha256))) {
    return { ok: false, reason: 'identity_mismatch' };
  }
  return {
    ok: true,
    group: { ...group, id: enrichment.groupSha256, memberSha256s: enrichment.memberSha256s },
    missingFiles: missingSha256s.length,
  };
}

/* ---------- ייצוא שהוחלף ---------- */

/**
 * מקטעים של ייצוא שהוחלף בגרסה חדשה אינם נספרים, ואישור שניתן עליהם אינו תקף. הנתונים,
 * הסכומים והרשומות השמורות אינם משתנים.
 */
export function markReplacedSources(analysis: GazeAnalysis, replaced: ReadonlySet<string>): GazeAnalysis {
  if (!analysis.pupilGroups.some((report) => replaced.has(report.group.id))) return analysis;
  return {
    ...analysis,
    sections: analysis.sections.map((section) =>
      section.groupId === null || !replaced.has(section.groupId)
        ? section
        : {
            ...section,
            counted: false,
            approvalOutdated: section.review.status === 'approved',
            outdatedParts:
              section.review.status === 'approved' ? [...new Set([...section.outdatedParts, 'source' as const])] : [],
          },
    ),
    pupilGroups: analysis.pupilGroups.map((report) =>
      replaced.has(report.group.id) ? { ...report, countedSectionCount: 0 } : report,
    ),
  };
}
