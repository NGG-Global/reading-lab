import type {
  FixationQuarantineReason,
  GazeCategory,
  PupilFileIssue,
  PupilFileKind,
  PupilGroupIssue,
  PupilLabelAssignment,
  PupilMapperVariant,
} from '../models';
import { absNs, decimalToNs, nsToMs, parseIntegerNs } from '../utils/exactTime';
import { sha256Hex } from '../utils/sha256';
import { parseCsv, type CsvTable } from './csv';
import { readImageDimensions } from './imageDimensions';
import { pupilLogicalKey, sectionKeyOf, type FixationRecord } from './gazeRecords';
import { DEFAULT_ZIP_LIMITS, extractZipEntry, readZipDirectory, type ZipIssue, type ZipLimits } from './zipArchive';

/*
 * קריאה של ייצוא העשרה מקורי של Pupil Cloud (שלב 13B), בזיכרון הדפדפן בלבד. המבנה
 * המתועד מפורט ב-`docs/pupil-cloud-export-formats.md`; התאמה לייצוא הפיילוט טרם נבדקה.
 *
 * - קובץ מזוהה לפי הכותרות המתועדות בלבד (כולן חייבות להופיע), אחרי הסרת BOM, קיפול
 *   רווחי Unicode לרווח אחד והתעלמות מאותיות גדולות. אין ניחוש: קובץ שחסרה בו עמודה
 *   מתועדת מוצג עם העמודות החסרות ואינו נקרא.
 * - נקראות רק העמודות שברשימה; `recording name` ועמודות אחרות (למשל שמות ב-`sections.csv`)
 *   לעולם אינן נקראות. `gaze.csv`, קובצי ההקלטה הגולמיים ומדיה אינם נפתחים.
 * - הקבצים מקובצים לפי התיקייה שממנה באו (תיקיית העשרה). שם התיקייה מוצג במסך בלבד.
 * - משך הקיבוע נלקח מ-`fixations.csv` בלבד. `aoi_fixations.csv` קובע את התוויות ומושווה
 *   במשך; `aoi_metrics.csv` מושווה ברמת הקלטה × תווית. אף אחד מהם אינו מתווסף לסכום.
 * - חותמות הזמן נשמרות כמספרים שלמים מדויקים (`bigint`).
 */

/** גודל מרבי של קובץ CSV בייצוא, בבתים. מגבלה זמנית (שאלה פתוחה). */
export const MAX_PUPIL_CSV_BYTES = 32 * 1024 * 1024;
/** מספר שורות הנתונים המרבי בקובץ. */
export const MAX_PUPIL_ROWS = 200_000;
/** גודל מרבי של תמונת הייחוס שבייצוא. התמונה מגובבת ואינה נשמרת. */
export const MAX_REFERENCE_IMAGE_BYTES = 50 * 1024 * 1024;
/** גרסת הקריאה של הייצוא, נרשמת עם כל איסוף. מועלית כשמשתנה מה שנקרא או נשמר מהקבצים. */
export const PUPIL_EXPORT_PARSER_VERSION = 'pupil-export-1';
/** מספר תיקיות ההעשרה המרבי בזיכרון: ארבע מהדורות עם העשרה לכל כפולה (שלב 22A). */
export const MAX_PUPIL_GROUPS = 120;
/** מספר הקבצים המרבי בבחירה אחת (תיקייה או קבצים). */
export const MAX_PUPIL_ENTRIES = 1000;
/** ההפרש המרבי בין המשך לבין סוף פחות התחלה, בננושניות (1 ms). זמני (שאלה פתוחה). */
export const DURATION_TOLERANCE_NS = 1_000_000n;
/** ההפרש המרבי בין המשך בקובץ ה-AOI לבין המשך בקובץ הקיבועים, במילישניות. */
export const AOI_DURATION_TOLERANCE_MS = 0.001;

/* ---------- כותרות ---------- */

const SPACE_RUN = /[\s\u200B-\u200D\u2060]+/gu;
const EDGE_SPACE = /^[\s\u200B-\u200D\u2060]+|[\s\u200B-\u200D\u2060]+$/gu;

/** כותרת לצורך השוואה: ללא BOM, רווחי Unicode מקופלים לרווח אחד, ללא רווחים בקצוות, באותיות קטנות. */
export function normalizePupilHeader(header: string): string {
  return header.replace(SPACE_RUN, ' ').trim().toLowerCase();
}

/** תא של מזהה או מספר, ללא רווחי Unicode בקצוות (מזהה ומספר אינם מכילים רווח). */
export function trimPupilCell(cell: string): string {
  return cell.replace(EDGE_SPACE, '');
}

/** עמודה שהיישום קורא. */
export type PupilColumn =
  | 'section_id'
  | 'recording_id'
  | 'fixation_id'
  | 'start_ns'
  | 'end_ns'
  | 'duration_ms'
  | 'detected'
  | 'x'
  | 'y'
  | 'fixation_status'
  | 'label_id'
  | 'aoi_label'
  | 'aoi_duration_ms'
  | 'total_duration_ms'
  | 'total_fixations';

interface PupilFileSpec {
  kind: PupilFileKind;
  variant: PupilMapperVariant | null;
  /** כותרת מתועדת (מנורמלת) → העמודה שנקראת. `null` – מזהה את הקובץ בלבד ואינה נקראת. */
  columns: Readonly<Record<string, PupilColumn | null>>;
}

const FIXATION_COLUMNS = {
  'section id': 'section_id',
  'recording id': 'recording_id',
  'fixation id': 'fixation_id',
  'start timestamp [ns]': 'start_ns',
  'end timestamp [ns]': 'end_ns',
  'duration [ms]': 'duration_ms',
} as const;

/** מבני הקבצים המתועדים (`docs/pupil-cloud-export-formats.md`). */
export const PUPIL_FILE_SPECS: readonly PupilFileSpec[] = [
  {
    kind: 'fixations',
    variant: 'reference_image',
    columns: {
      ...FIXATION_COLUMNS,
      'fixation detected in reference image': 'detected',
      'fixation x [px]': 'x',
      'fixation y [px]': 'y',
    },
  },
  {
    kind: 'fixations',
    variant: 'surface',
    columns: {
      ...FIXATION_COLUMNS,
      'fixation detected on surface': 'detected',
      'fixation x [normalized]': 'x',
      'fixation y [normalized]': 'y',
    },
  },
  { kind: 'fixations', variant: 'manual', columns: { ...FIXATION_COLUMNS, 'fixation status': 'fixation_status' } },
  {
    kind: 'raw_fixations',
    variant: null,
    columns: {
      'section id': null,
      'recording id': null,
      'fixation id': null,
      'start timestamp [ns]': null,
      'end timestamp [ns]': null,
      'duration [ms]': null,
      'azimuth [deg]': null,
      'elevation [deg]': null,
    },
  },
  {
    kind: 'aoi_fixations',
    variant: null,
    columns: {
      'label id': 'label_id',
      'aoi label': 'aoi_label',
      'section id': 'section_id',
      'recording id': 'recording_id',
      'fixation id': 'fixation_id',
      'fixation duration [ms]': 'aoi_duration_ms',
    },
  },
  {
    kind: 'aoi_metrics',
    variant: null,
    columns: {
      'label id': 'label_id',
      'recording id': 'recording_id',
      'aoi label': 'aoi_label',
      'total fixation duration [ms]': 'total_duration_ms',
      'total fixations': 'total_fixations',
    },
  },
  {
    kind: 'gaze',
    variant: null,
    columns: { 'section id': null, 'recording id': null, 'timestamp [ns]': null },
  },
];

/** קבצים מוכרים בייצוא שאינם בשימוש ואינם נפתחים כלל. */
const UNUSED_FILE_NAMES: Readonly<Record<string, PupilFileKind>> = {
  'gaze.csv': 'gaze',
  'blinks.csv': 'not_used',
  'saccades.csv': 'not_used',
  'imu.csv': 'not_used',
  'events.csv': 'not_used',
  'world_timestamps.csv': 'not_used',
  '3d_eye_states.csv': 'not_used',
  'eye_states.csv': 'not_used',
  'surface_positions.csv': 'not_used',
  'face_positions.csv': 'not_used',
  'template.csv': 'not_used',
  'info.json': 'not_used',
};

const REFERENCE_IMAGE_NAME = /^reference_image\.(png|jpe?g)$/;
const SECTIONS_FILE_NAME = 'sections.csv';
/** קובצי AOI שזוהו לפי שמם כשהם ריקים לגמרי ("ריק אם לא הוגדרו AOI"). */
const EMPTY_BY_NAME: Readonly<Record<string, PupilFileKind>> = {
  'aoi_fixations.csv': 'aoi_fixations',
  'aoi_metrics.csv': 'aoi_metrics',
};

export interface PupilRecognition {
  kind: PupilFileKind;
  variant: PupilMapperVariant | null;
  columns: Partial<Record<PupilColumn, number>>;
  /** סוג הקובץ שהכותרות שלו דומות ביותר, כשהקובץ לא זוהה במלואו. */
  partialKind: PupilFileKind | null;
  /** הכותרות המתועדות שחסרות (כשהקובץ זוהה בחלקו). */
  missingColumns: string[];
  issue: PupilFileIssue | null;
}

/** מזהה קובץ לפי שורת הכותרות. רק התאמה מלאה ויחידה למבנה מתועד נחשבת. */
export function recognizePupilHeaders(headers: readonly string[]): PupilRecognition {
  const normalized = headers.map(normalizePupilHeader);
  const evaluations = PUPIL_FILE_SPECS.map((spec) => {
    const required = Object.keys(spec.columns);
    const positions = required.map((header) => normalized.flatMap((value, index) => (value === header ? [index] : [])));
    return {
      spec,
      required,
      missing: required.filter((_, index) => (positions[index]?.length ?? 0) === 0),
      duplicated: required.some((_, index) => (positions[index]?.length ?? 0) > 1),
      positions,
    };
  });
  const full = evaluations.filter((entry) => entry.missing.length === 0);
  const unrecognized = (partial: (typeof evaluations)[number] | null, issue: PupilFileIssue | null): PupilRecognition => ({
    kind: 'unrecognized',
    variant: null,
    columns: {},
    partialKind: partial?.spec.kind ?? null,
    missingColumns: partial?.missing ?? [],
    issue,
  });
  if (full.length > 1) return unrecognized(null, 'ambiguous_headers');
  const [match] = full;
  if (match !== undefined) {
    if (match.duplicated) {
      return { ...unrecognized(null, 'duplicate_columns'), partialKind: match.spec.kind };
    }
    const columns: Partial<Record<PupilColumn, number>> = {};
    match.required.forEach((header, index) => {
      const column = match.spec.columns[header];
      const position = match.positions[index]?.[0];
      if (column !== null && column !== undefined && position !== undefined) columns[column] = position;
    });
    return { kind: match.spec.kind, variant: match.spec.variant, columns, partialKind: null, missingColumns: [], issue: null };
  }
  // התאמה חלקית: לפחות שלוש כותרות ולפחות מחצית מהכותרות של מבנה מתועד.
  const partial = evaluations
    .map((entry) => ({ entry, present: entry.required.length - entry.missing.length }))
    .filter(({ entry, present }) => present >= 3 && present * 2 >= entry.required.length)
    .sort((a, b) => b.present / b.entry.required.length - a.present / a.entry.required.length)[0];
  return partial === undefined ? unrecognized(null, null) : unrecognized(partial.entry, 'missing_columns');
}

/* ---------- קבצים ותיקיות ---------- */

export type PupilEntryRead = { ok: true; data: Uint8Array } | { ok: false; issue: 'read_failed' | ZipIssue };

/** קובץ בבחירה, לפני קריאתו. `path` יחסי לשורש הבחירה, עם `/` בין רכיבים. */
export interface PupilSourceEntry {
  path: string;
  size: number;
  read: () => Promise<PupilEntryRead>;
}

/** `stored` – הקבצים הורדו ממאגר הקבצים של המחקר (שלב 18C). */
export type PupilExportSource = 'files' | 'zip' | 'folder' | 'stored';

/** קובץ בתיקיית העשרה, בזיכרון בלבד. */
export interface PupilExportFile {
  /** הנתיב בבחירה. מוצג במסך בלבד; אינו נשמר. */
  path: string;
  name: string;
  kind: PupilFileKind;
  variant: PupilMapperVariant | null;
  /** גיבוב SHA-256 של הבתים. `null` – הקובץ לא נקרא. */
  sha256: string | null;
  byteSize: number;
  table: CsvTable | null;
  columns: Partial<Record<PupilColumn, number>>;
  partialKind: PupilFileKind | null;
  missingColumns: string[];
  issue: PupilFileIssue | null;
}

export interface PupilReferenceImageFile {
  path: string;
  sha256: string;
  byteSize: number;
  format: 'png' | 'jpeg';
  /**
   * מידות התמונה לפי הכותרת שבקובץ (שלב 16), לבדיקת מערכת הצירים של הקואורדינטות.
   * `null` – הכותרת לא נקראה.
   */
  widthPx: number | null;
  heightPx: number | null;
  /**
   * תוכן התמונה, לתצוגת הקיבועים ולאימות הקואורדינטות (שלב 18B). מוחזק בזיכרון בלבד כל עוד
   * התיקייה נבחרת, ואינו נשמר או נשלח. `null` – לא זוהתה תמונה תקינה.
   */
  bytes: Uint8Array | null;
}

/** תיקיית העשרה אחת: הקבצים שבאו מאותה תיקייה (או נבחרו יחד). */
export interface PupilExportGroup {
  /** מזהה לפי גיבובי התוכן של הקבצים: אותו תוכן – אותו מזהה. */
  id: string;
  /** שם התיקייה בבחירה. מוצג במסך בלבד. ריק – קבצים שנבחרו יחד או שורש הארכיון. */
  folder: string;
  source: PupilExportSource;
  /** שם קובץ הארכיון, כשהמקור ZIP. מוצג במסך בלבד. */
  archiveName: string | null;
  files: PupilExportFile[];
  referenceImage: PupilReferenceImageFile | null;
  issues: PupilGroupIssue[];
  /** הגיבובים שמהם חושב `id`, ממוינים. נשמרים עם ייצוא שמור כדי לאמת את המזהה בפתיחה. */
  memberSha256s: string[];
  /** הקבצים שנבחרו, לקריאה חוזרת של הבתים המקוריים בשמירה למאגר. בזיכרון בלבד. */
  sources: readonly PupilSourceEntry[];
}

export interface PupilReadResult {
  groups: PupilExportGroup[];
  /** תיקיות שאין בהן קובץ העשרה (למשל תיקיית הקלטה גולמית). */
  ignoredFolders: { folder: string; fileCount: number }[];
  /** קבצי מערכת ונסתרים שלא נקראו. */
  hiddenEntryCount: number;
  issue: 'archive_rejected' | 'archive_unsupported_browser' | 'too_many_entries' | null;
  archiveIssue: ZipIssue | null;
}

const ENRICHMENT_KINDS: ReadonlySet<PupilFileKind> = new Set(['fixations', 'aoi_fixations', 'aoi_metrics', 'sections']);

function isHidden(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX');
}

function folderOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function nameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? path : path.slice(index + 1);
}

function emptyFile(path: string, kind: PupilFileKind, size: number, issue: PupilFileIssue | null = null): PupilExportFile {
  return {
    path,
    name: nameOf(path),
    kind,
    variant: null,
    sha256: null,
    byteSize: size,
    table: null,
    columns: {},
    partialKind: null,
    missingColumns: [],
    issue,
  };
}

function readIssueOf(issue: 'read_failed' | ZipIssue): PupilFileIssue {
  return issue === 'expansion_limit' || issue === 'too_large' ? 'too_large' : 'read_failed';
}

async function readCsvEntry(entry: PupilSourceEntry): Promise<PupilExportFile> {
  const name = nameOf(entry.path);
  const lower = name.toLowerCase();
  if (entry.size > MAX_PUPIL_CSV_BYTES) return emptyFile(entry.path, 'unrecognized', entry.size, 'too_large');
  const read = await entry.read();
  if (!read.ok) return emptyFile(entry.path, 'unrecognized', entry.size, readIssueOf(read.issue));
  const sha256 = await sha256Hex(read.data);
  const base = { ...emptyFile(entry.path, 'unrecognized', read.data.byteLength), sha256 };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(read.data);
  } catch {
    return { ...base, issue: 'not_utf8' };
  }
  const parsed = parseCsv(text, { maxRows: MAX_PUPIL_ROWS, allowNoDataRows: true });
  if (!parsed.ok) {
    if (parsed.error === 'empty') {
      const byName = EMPTY_BY_NAME[lower];
      return byName === undefined
        ? { ...base, issue: 'empty' }
        : { ...base, kind: byName, table: { headers: [], rows: [], lineNumbers: [], malformedRows: [] } };
    }
    return { ...base, issue: parsed.error === 'too_many_rows' ? 'too_many_rows' : 'read_failed' };
  }
  if (lower === SECTIONS_FILE_NAME) {
    // מבנה הקובץ אינו מתועד: נקראות רק העמודות `section id` ו-`recording id`, אם הן קיימות.
    const normalized = parsed.table.headers.map(normalizePupilHeader);
    const columns: Partial<Record<PupilColumn, number>> = {};
    for (const [header, column] of [
      ['section id', 'section_id'],
      ['recording id', 'recording_id'],
    ] as const) {
      const first = normalized.indexOf(header);
      if (first !== -1 && normalized.lastIndexOf(header) === first) columns[column] = first;
    }
    return { ...base, kind: 'sections', table: parsed.table, columns };
  }
  const recognition = recognizePupilHeaders(parsed.table.headers);
  return {
    ...base,
    kind: recognition.kind,
    variant: recognition.variant,
    table: recognition.kind === 'unrecognized' ? null : parsed.table,
    columns: recognition.columns,
    partialKind: recognition.partialKind,
    missingColumns: recognition.missingColumns,
    issue: recognition.issue,
  };
}

async function readReferenceEntry(entry: PupilSourceEntry): Promise<PupilReferenceImageFile | PupilExportFile> {
  if (entry.size > MAX_REFERENCE_IMAGE_BYTES) return emptyFile(entry.path, 'reference_image', entry.size, 'too_large');
  const read = await entry.read();
  if (!read.ok) return emptyFile(entry.path, 'reference_image', entry.size, readIssueOf(read.issue));
  const format = entry.path.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
  const dimensions = readImageDimensions(read.data);
  return {
    path: entry.path,
    sha256: await sha256Hex(read.data),
    byteSize: read.data.byteLength,
    format,
    widthPx: dimensions?.widthPx ?? null,
    heightPx: dimensions?.heightPx ?? null,
    bytes: dimensions === null ? null : read.data,
  };
}

/** קבצים שמשמשים לחישוב: מזוהים, ללא בעיה. */
export function usableFiles(group: PupilExportGroup, kind: PupilFileKind): PupilExportFile[] {
  return group.files.filter((file) => file.kind === kind && file.issue === null && file.table !== null);
}

/** הממצאים ברמת התיקייה, לפי הקבצים שבה. */
export function groupIssuesOf(files: readonly PupilExportFile[], referenceCount: number): PupilGroupIssue[] {
  const issues: PupilGroupIssue[] = [];
  const usable = (kind: PupilFileKind) => files.filter((file) => file.kind === kind && file.issue === null && file.table !== null);
  const fixations = usable('fixations');
  const aoi = usable('aoi_fixations');
  const metrics = usable('aoi_metrics');
  const sections = usable('sections');
  if (fixations.length === 0) issues.push('no_fixations_file');
  if ([fixations, aoi, metrics, sections].some((list) => list.length > 1) || referenceCount > 1) {
    issues.push('several_files_of_one_kind');
  }
  const [aoiFile] = aoi;
  if (aoiFile === undefined) issues.push('aoi_fixations_missing');
  else if ((aoiFile.table?.rows.length ?? 0) === 0) issues.push('aoi_fixations_empty');
  if (metrics.length === 0) issues.push('aoi_metrics_missing');
  const [sectionsFile] = sections;
  if (sectionsFile === undefined) issues.push('sections_missing');
  else if (sectionsFile.columns.section_id === undefined || sectionsFile.columns.recording_id === undefined) {
    issues.push('sections_unverified');
  }
  if (referenceCount === 0) issues.push('reference_image_missing');
  return issues;
}

/**
 * קורא קבצים שנבחרו (קבצים בודדים, תיקייה או ארכיון) ומקבץ אותם לפי התיקייה. קבצים
 * שנבחרו יחד (`files`) הם תיקייה אחת. תיקייה שאין בה קובץ העשרה מדווחת ואינה נוספת.
 */
export async function readPupilEntries(
  entries: readonly PupilSourceEntry[],
  source: PupilExportSource,
  archiveName: string | null = null,
): Promise<PupilReadResult> {
  const result: PupilReadResult = {
    groups: [],
    ignoredFolders: [],
    hiddenEntryCount: 0,
    issue: null,
    archiveIssue: null,
  };
  if (entries.length > MAX_PUPIL_ENTRIES) return { ...result, issue: 'too_many_entries' };
  const byFolder = new Map<string, PupilSourceEntry[]>();
  for (const entry of entries) {
    if (isHidden(entry.path)) {
      result.hiddenEntryCount += 1;
      continue;
    }
    const folder = source === 'files' || source === 'stored' ? '' : folderOf(entry.path);
    const list = byFolder.get(folder) ?? [];
    list.push(entry);
    byFolder.set(folder, list);
  }

  const folders = [...byFolder.keys()].sort();
  for (const folder of folders) {
    const list = byFolder.get(folder) ?? [];
    const files: PupilExportFile[] = [];
    const references: PupilReferenceImageFile[] = [];
    for (const entry of [...list].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
      const lower = nameOf(entry.path).toLowerCase();
      if (REFERENCE_IMAGE_NAME.test(lower)) {
        const read = await readReferenceEntry(entry);
        if ('format' in read) references.push(read);
        else files.push(read);
        continue;
      }
      const unused = UNUSED_FILE_NAMES[lower];
      if (unused !== undefined) {
        files.push(emptyFile(entry.path, unused, entry.size));
        continue;
      }
      if (!lower.endsWith('.csv')) {
        files.push(emptyFile(entry.path, 'not_used', entry.size));
        continue;
      }
      files.push(await readCsvEntry(entry));
    }
    const isEnrichment = files.some((file) => ENRICHMENT_KINDS.has(file.kind) || ENRICHMENT_KINDS.has(file.partialKind ?? 'not_used'));
    if (!isEnrichment) {
      result.ignoredFolders.push({ folder, fileCount: list.length });
      continue;
    }
    const shas = [
      ...files.flatMap((file) => (file.sha256 === null ? [] : [file.sha256])),
      ...references.map((reference) => reference.sha256),
    ].sort();
    const id = await sha256Hex(
      new TextEncoder().encode(JSON.stringify(shas.length > 0 ? shas : [folder, archiveName ?? ''])),
    );
    const [referenceImage = null] = references;
    result.groups.push({
      id,
      folder,
      source,
      archiveName,
      files,
      referenceImage,
      issues: groupIssuesOf(files, references.length),
      memberSha256s: shas,
      sources: list,
    });
  }
  return result;
}

/** הקבצים שבארכיון. דבר אינו נפרס לפני שהקובץ נקרא. */
export function pupilZipEntries(
  bytes: Uint8Array,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): { ok: true; entries: PupilSourceEntry[] } | { ok: false; issue: ZipIssue } {
  const directory = readZipDirectory(bytes, limits);
  if (!directory.ok) return { ok: false, issue: directory.issue };
  return {
    ok: true,
    entries: directory.entries
      .filter((entry) => !entry.isDirectory)
      .map((entry) => ({
        path: entry.name,
        size: entry.uncompressedSize,
        read: async (): Promise<PupilEntryRead> => {
          const extracted = await extractZipEntry(bytes, entry, limits);
          return extracted.ok ? { ok: true, data: extracted.data } : { ok: false, issue: extracted.issue };
        },
      })),
  };
}

/** קורא ייצוא מקובץ ZIP שנקרא לזיכרון. רק הקבצים הנחוצים נפרסים. */
export async function readPupilZip(
  bytes: Uint8Array,
  archiveName: string,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Promise<PupilReadResult> {
  const archive = pupilZipEntries(bytes, limits);
  if (!archive.ok) {
    return { groups: [], ignoredFolders: [], hiddenEntryCount: 0, issue: 'archive_rejected', archiveIssue: archive.issue };
  }
  const result = await readPupilEntries(archive.entries, 'zip', archiveName);
  const unsupported = result.groups.some((group) => group.files.some((file) => file.issue === 'read_failed'));
  if (unsupported && typeof (globalThis as { DecompressionStream?: unknown }).DecompressionStream === 'undefined') {
    return { ...result, groups: [], issue: 'archive_unsupported_browser' };
  }
  return result;
}

/* ---------- הוספה לזיכרון ---------- */

export type AddPupilGroupStatus = 'added' | 'duplicate' | 'too_many_groups';

export interface AddPupilGroupOutcome {
  group: PupilExportGroup;
  status: AddPupilGroupStatus;
  /** מספר הקבצים שתוכנם כבר נבחר ולכן אינם בשימוש. */
  duplicateFileCount: number;
}

/** קובץ שנבדק לכפילות: קובץ העשרה עם שורות נתונים (קובץ AOI ריק זהה בין העשרות). */
function checksDuplicates(file: PupilExportFile): boolean {
  return (
    file.sha256 !== null &&
    (file.kind === 'fixations' || file.kind === 'aoi_fixations' || file.kind === 'aoi_metrics') &&
    (file.table?.rows.length ?? 0) > 0
  );
}

/** גיבובי הקבצים שמשמשים לחישוב בתיקיות (לבדיקת כפילות מול קבצים אחרים). */
export function pupilFileShas(groups: readonly PupilExportGroup[]): Set<string> {
  const shas = new Set<string>();
  for (const group of groups) {
    for (const file of group.files) {
      if (checksDuplicates(file) && file.issue === null && file.sha256 !== null) shas.add(file.sha256);
    }
  }
  return shas;
}

/**
 * מוסיף תיקיות שנקראו. קובץ שתוכנו כבר נבחר (בתיקייה אחרת או במיפוי הכללי) מסומן ככפול
 * ואינו בשימוש; תיקייה שקובץ הקיבועים שלה כפול אינה נוספת.
 */
export function addPupilGroups(
  existing: readonly PupilExportGroup[],
  otherShas: ReadonlySet<string>,
  candidates: readonly PupilExportGroup[],
): { groups: PupilExportGroup[]; outcomes: AddPupilGroupOutcome[] } {
  const groups = [...existing];
  const known = new Set([...otherShas, ...pupilFileShas(existing)]);
  const outcomes: AddPupilGroupOutcome[] = [];
  for (const candidate of candidates) {
    let duplicateFileCount = 0;
    const files = candidate.files.map((file) => {
      if (checksDuplicates(file) && file.issue === null && file.sha256 !== null && known.has(file.sha256)) {
        duplicateFileCount += 1;
        return { ...file, issue: 'duplicate_file' as const };
      }
      return file;
    });
    const group: PupilExportGroup = {
      ...candidate,
      files,
      issues: groupIssuesOf(files, candidate.referenceImage === null ? 0 : 1),
    };
    const fixationsDuplicate = files.some((file) => file.kind === 'fixations' && file.issue === 'duplicate_file');
    const sameGroup = groups.some((entry) => entry.id === group.id);
    if (fixationsDuplicate || sameGroup) {
      outcomes.push({ group, status: 'duplicate', duplicateFileCount });
      continue;
    }
    if (groups.length >= MAX_PUPIL_GROUPS) {
      outcomes.push({ group, status: 'too_many_groups', duplicateFileCount });
      continue;
    }
    groups.push(group);
    for (const file of files) {
      if (checksDuplicates(file) && file.issue === null && file.sha256 !== null) known.add(file.sha256);
    }
    outcomes.push({ group, status: 'added', duplicateFileCount });
  }
  return { groups, outcomes };
}

/* ---------- ניתוח תיקייה ---------- */

/** תוויות ה-AOI בכל התיקיות: מזהה התווית, הטקסטים שלה ומספר השורות. */
export interface PupilLabelSummary {
  labelId: string;
  /** הטקסט של התווית (`aoi label`), כפי שהופיע. יותר מאחד – אי-עקביות בייצוא. */
  labelTexts: string[];
  aoiRowCount: number;
  metricsRowCount: number;
}

export interface PupilMetricsEntry {
  ms: number | null;
  count: number | null;
  rows: number;
  invalid: boolean;
}

export interface PupilSectionInfo {
  groupId: string;
  /** גיבובי הקבצים שהמקטע נשען עליהם (קיבועים, ואם יש – AOI). */
  fileShas: string[];
  /** שורות AOI של המקטע שאין להן קיבוע תואם. */
  orphanAoiRowCount: number;
  inconsistentIdentifiers: boolean;
  /** כמו `inconsistentIdentifiers`, לפי קובצי הקיבועים והמקטעים בלבד, בלי קובץ ה-AOI. */
  fixationIdentifiersInconsistent: boolean;
}

export interface PupilGroupAnalysis {
  groupId: string;
  variant: PupilMapperVariant | null;
  records: FixationRecord[];
  sections: Map<string, PupilSectionInfo>;
  /** סכומי קובץ ה-AOI לפי הקלטה ותווית (חברות ייחודית של תווית וקיבוע). */
  aoiTotals: Map<string, { ms: number; count: number }>;
  /** שורות קובץ הסיכומים לפי הקלטה ותווית. */
  metrics: Map<string, PupilMetricsEntry>;
  hasMetricsFile: boolean;
  hasAoiFile: boolean;
  labels: Map<string, { texts: Set<string>; aoiRows: number; metricsRows: number }>;
  aoiRowCount: number;
  invalidAoiRowCount: number;
  duplicateAoiRowCount: number;
  /** שורות AOI של מקטעים שאינם בקובץ הקיבועים כלל. */
  unmatchedAoiRowCount: number;
  invalidMetricsRowCount: number;
  sectionsFile: 'verified' | 'unverified' | 'missing';
  /** מקטעים בקובץ הקיבועים שאינם רשומים ב-`sections.csv`. */
  sectionsNotListed: number;
  /** הקבוצה אינה מנותחת (חסר קובץ קיבועים, או כמה קבצים מאותו סוג). */
  skipped: boolean;
}

/** מפתח של הקלטה ותווית. */
export function recordingLabelKey(recordingRef: string, labelId: string): string {
  return JSON.stringify([recordingRef, labelId]);
}

function fixationKey(recordingRef: string, sectionId: string, fixationId: string): string {
  return JSON.stringify([recordingRef, sectionId, fixationId]);
}

function sectionPairKey(recordingRef: string, sectionId: string): string {
  return JSON.stringify([recordingRef, sectionId]);
}

function cell(row: readonly string[], index: number | undefined): string {
  return index === undefined ? '' : trimPupilCell(row[index] ?? '');
}

const NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

type MappingState = 'on' | 'off' | 'missing';

/** מצב המיפוי של קיבוע לפי העמודה המתועדת של סוג ההעשרה. */
function mappingStateOf(
  variant: PupilMapperVariant | null,
  row: readonly string[],
  columns: Partial<Record<PupilColumn, number>>,
): MappingState | 'unrecognized' | 'inconsistent' {
  if (variant === 'manual') {
    const status = cell(row, columns.fixation_status).replace(/\s+/g, ' ').toLowerCase();
    if (status === 'true') return 'on';
    if (status === 'false') return 'off';
    if (status === 'not mapped') return 'missing';
    return 'unrecognized';
  }
  const detected = cell(row, columns.detected).toLowerCase();
  const x = cell(row, columns.x);
  const y = cell(row, columns.y);
  const hasX = x !== '';
  const hasY = y !== '';
  if ((hasX && !NUMBER.test(x)) || (hasY && !NUMBER.test(y)) || hasX !== hasY) return 'inconsistent';
  if (detected === 'true') return hasX ? 'on' : 'inconsistent';
  // לא על תמונת הייחוס: עם קואורדינטות – המיפוי בוצע והקיבוע מחוץ לתמונה; בלעדיהן – התמונה
  // לא אותרה בזמן הקיבוע (הסקה מהתיעוד, לבדיקה מול ייצוא אמיתי).
  if (detected === 'false') return hasX ? 'off' : 'missing';
  return 'unrecognized';
}

interface ParsedFixation {
  record: FixationRecord;
  key: string | null;
  mapping: MappingState | null;
}

/** טקסט של תווית AOI לתצוגה: רווחים מקופלים, ללא רווחים בקצוות. */
function labelTextOf(row: readonly string[], index: number | undefined): string {
  return index === undefined ? '' : (row[index] ?? '').replace(SPACE_RUN, ' ').trim();
}

/**
 * מנתח תיקיית העשרה: קורא את הקיבועים, מצרף אליהם את תוויות ה-AOI באותו היקף (הקלטה,
 * מקטע, קיבוע) וקובע את קטגוריית המבט לפי השיוך המפורש של כל תווית. פונקציה טהורה.
 */
export function analyzePupilGroup(
  group: PupilExportGroup,
  assignments: Readonly<Record<string, PupilLabelAssignment>>,
): PupilGroupAnalysis {
  const analysis: PupilGroupAnalysis = {
    groupId: group.id,
    variant: null,
    records: [],
    sections: new Map(),
    aoiTotals: new Map(),
    metrics: new Map(),
    hasMetricsFile: false,
    hasAoiFile: false,
    labels: new Map(),
    aoiRowCount: 0,
    invalidAoiRowCount: 0,
    duplicateAoiRowCount: 0,
    unmatchedAoiRowCount: 0,
    invalidMetricsRowCount: 0,
    sectionsFile: 'missing',
    sectionsNotListed: 0,
    skipped: true,
  };
  if (group.issues.includes('several_files_of_one_kind')) return analysis;
  const [fixationFile] = usableFiles(group, 'fixations');
  if (fixationFile === undefined || fixationFile.table === null || fixationFile.sha256 === null) return analysis;
  analysis.skipped = false;
  analysis.variant = fixationFile.variant;
  const fixationSha = fixationFile.sha256;
  const [aoiFile] = usableFiles(group, 'aoi_fixations');
  const [metricsFile] = usableFiles(group, 'aoi_metrics');
  const [sectionsFile] = usableFiles(group, 'sections');
  analysis.hasAoiFile = aoiFile !== undefined && (aoiFile.table?.rows.length ?? 0) > 0;
  analysis.hasMetricsFile = metricsFile !== undefined;

  const labelEntry = (labelId: string) => {
    let entry = analysis.labels.get(labelId);
    if (entry === undefined) {
      entry = { texts: new Set(), aoiRows: 0, metricsRows: 0 };
      analysis.labels.set(labelId, entry);
    }
    return entry;
  };
  const recordingsOfSection = new Map<string, Set<string>>();
  const fixationRecordingsOfSection = new Map<string, Set<string>>();
  const noteSection = (recordingRef: string, sectionId: string, fromAoiFile = false) => {
    if (recordingRef === '' || sectionId === '') return;
    for (const map of fromAoiFile ? [recordingsOfSection] : [recordingsOfSection, fixationRecordingsOfSection]) {
      const set = map.get(sectionId) ?? new Set<string>();
      set.add(recordingRef);
      map.set(sectionId, set);
    }
  };

  /* --- הקיבועים --- */
  const table = fixationFile.table;
  const columns = fixationFile.columns;
  const malformed = new Set(table.malformedRows);
  const parsed: ParsedFixation[] = table.rows.map((row, position) => {
    const recordingRef = cell(row, columns.recording_id);
    const sectionId = cell(row, columns.section_id);
    const fixationId = cell(row, columns.fixation_id);
    noteSection(recordingRef, sectionId);
    const startNs = parseIntegerNs(cell(row, columns.start_ns));
    const endNs = parseIntegerNs(cell(row, columns.end_ns));
    const durationNs = decimalToNs(cell(row, columns.duration_ms), 'ms');
    const hasKey = recordingRef !== '' && sectionId !== '' && fixationId !== '';
    const mappingState = mappingStateOf(fixationFile.variant, row, columns);
    let quarantine: FixationQuarantineReason | null = null;
    if (malformed.has(position)) quarantine = 'malformed_row';
    else if (!hasKey) quarantine = 'missing_key';
    else if (durationNs === null || durationNs < 0n) quarantine = 'invalid_duration';
    else if (startNs === null || endNs === null || endNs < startNs) quarantine = 'invalid_timestamps';
    else if (absNs(endNs - startNs - durationNs) > DURATION_TOLERANCE_NS) {
      quarantine = 'duration_inconsistent_with_timestamps';
    } else if (mappingState === 'unrecognized') quarantine = 'unrecognized_mapping_value';
    else if (mappingState === 'inconsistent') quarantine = 'inconsistent_mapping';
    const mapping = mappingState === 'unrecognized' || mappingState === 'inconsistent' ? null : mappingState;
    const record: FixationRecord = {
      origin: 'pupil',
      groupId: group.id,
      fileSha: fixationSha,
      line: table.lineNumbers[position] ?? position + 2,
      sectionKey: hasKey ? sectionKeyOf(fixationSha, recordingRef, null, sectionId) : null,
      logicalKey: hasKey ? pupilLogicalKey(recordingRef, sectionId) : null,
      recordingRef,
      enrichmentId: null,
      sectionId,
      fixationId,
      startNs,
      endNs,
      durationMs: durationNs === null || durationNs < 0n ? null : nsToMs(durationNs),
      labelValue: '',
      labelIds: [],
      onReferenceValue: null,
      labelAssignment: null,
      onBook: false,
      // קואורדינטות בתמונת הייחוס, כטקסט מדויק (שלב 16): רק ב-Reference/Auto Image Mapper,
      // ורק כשהקיבוע מופה אל התמונה. בהעשרות אחרות הקואורדינטות אינן בפיקסלים של התמונה.
      referencePoint:
        fixationFile.variant === 'reference_image' && mappingState === 'on'
          ? { x: cell(row, columns.x), y: cell(row, columns.y) }
          : null,
      mapping,
      fundamentalQuarantine: quarantine,
      category: null,
      quarantine,
    };
    return { record, key: hasKey ? fixationKey(recordingRef, sectionId, fixationId) : null, mapping };
  });

  // שורה כפולה של אותו קיבוע (אותה הקלטה, מקטע ומזהה): כל השורות בהסגר.
  const byKey = new Map<string, ParsedFixation[]>();
  for (const entry of parsed) {
    if (entry.key === null) continue;
    const list = byKey.get(entry.key) ?? [];
    list.push(entry);
    byKey.set(entry.key, list);
  }
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    for (const entry of list) {
      entry.record.quarantine ??= 'duplicate_fixation_row';
      entry.record.fundamentalQuarantine = entry.record.quarantine;
    }
  }

  /* --- תוויות ה-AOI --- */
  const memberships = new Map<string, Map<string, number>>();
  const inconsistentAoi = new Set<string>();
  const sectionsWithAoi = new Set<string>();
  const orphanBySection = new Map<string, number>();
  if (aoiFile?.table != null) {
    const aoiTable = aoiFile.table;
    const aoiColumns = aoiFile.columns;
    const aoiMalformed = new Set(aoiTable.malformedRows);
    aoiTable.rows.forEach((row, position) => {
      analysis.aoiRowCount += 1;
      const labelId = cell(row, aoiColumns.label_id);
      const labelText = labelTextOf(row, aoiColumns.aoi_label);
      const recordingRef = cell(row, aoiColumns.recording_id);
      const sectionId = cell(row, aoiColumns.section_id);
      const fixationId = cell(row, aoiColumns.fixation_id);
      const durationNs = decimalToNs(cell(row, aoiColumns.aoi_duration_ms), 'ms');
      if (
        aoiMalformed.has(position) ||
        labelId === '' ||
        recordingRef === '' ||
        sectionId === '' ||
        fixationId === '' ||
        durationNs === null ||
        durationNs < 0n
      ) {
        analysis.invalidAoiRowCount += 1;
        return;
      }
      noteSection(recordingRef, sectionId, true);
      const label = labelEntry(labelId);
      label.texts.add(labelText);
      label.aoiRows += 1;
      const key = fixationKey(recordingRef, sectionId, fixationId);
      const durationMs = nsToMs(durationNs);
      const labels = memberships.get(key) ?? new Map<string, number>();
      const previous = labels.get(labelId);
      if (previous === undefined) labels.set(labelId, durationMs);
      else if (Math.abs(previous - durationMs) > AOI_DURATION_TOLERANCE_MS) inconsistentAoi.add(key);
      else analysis.duplicateAoiRowCount += 1;
      memberships.set(key, labels);
      sectionsWithAoi.add(sectionPairKey(recordingRef, sectionId));
    });
  }
  const fixationSections = new Set(
    parsed.flatMap((entry) =>
      entry.key === null ? [] : [sectionPairKey(entry.record.recordingRef, entry.record.sectionId)],
    ),
  );
  for (const [key, labels] of memberships) {
    if (byKey.has(key)) continue;
    const [recordingRef = '', sectionId = ''] = JSON.parse(key) as string[];
    const pair = sectionPairKey(recordingRef, sectionId);
    if (fixationSections.has(pair)) orphanBySection.set(pair, (orphanBySection.get(pair) ?? 0) + labels.size);
    else analysis.unmatchedAoiRowCount += labels.size;
  }
  for (const [key, labels] of memberships) {
    const [recordingRef = ''] = JSON.parse(key) as string[];
    for (const [labelId, durationMs] of labels) {
      const totalKey = recordingLabelKey(recordingRef, labelId);
      const total = analysis.aoiTotals.get(totalKey) ?? { ms: 0, count: 0 };
      total.ms += durationMs;
      total.count += 1;
      analysis.aoiTotals.set(totalKey, total);
    }
  }

  /* --- הצירוף והקטגוריה --- */
  for (const entry of parsed) {
    const record = entry.record;
    if (entry.key === null) continue;
    const labels = memberships.get(entry.key);
    if (labels !== undefined) {
      record.labelIds = [...labels.keys()].sort();
      record.labelValue = record.labelIds
        .map((labelId) => [...(analysis.labels.get(labelId)?.texts ?? [])].join('/'))
        .join('; ');
    }
    record.onBook = entry.mapping === 'on';
    if (record.quarantine !== null) continue;
    if (inconsistentAoi.has(entry.key)) {
      record.quarantine = 'inconsistent_duration';
      continue;
    }
    if (
      labels !== undefined &&
      record.durationMs !== null &&
      [...labels.values()].some((value) => Math.abs(value - (record.durationMs ?? 0)) > AOI_DURATION_TOLERANCE_MS)
    ) {
      record.quarantine = 'inconsistent_duration';
      continue;
    }
    if (entry.mapping !== 'on') {
      if (labels !== undefined) record.quarantine = 'aoi_conflicts_with_mapping';
      else record.category = entry.mapping === 'off' ? 'off_book' : 'mapping_missing';
      continue;
    }
    if (!analysis.hasAoiFile) {
      record.category = 'unknown';
      continue;
    }
    const labelIds = record.labelIds;
    if (labelIds.some((labelId) => assignments[labelId] === undefined)) {
      record.quarantine = 'label_not_assigned';
      continue;
    }
    const categories = new Set<GazeCategory>();
    for (const labelId of labelIds) {
      const assignment = assignments[labelId];
      if (assignment !== undefined && assignment !== 'not_used') categories.add(assignment);
    }
    const [only] = categories;
    if (categories.size > 1) record.quarantine = 'ambiguous_assignment';
    else if (only !== undefined) record.category = only;
    // מחוץ לכל AOI מסווג: "בעמוד" רק כשבמקטע יש תוצאות AOI; אחרת – לא ידוע.
    else record.category = sectionsWithAoi.has(sectionPairKey(record.recordingRef, record.sectionId)) ? 'other_page' : 'unknown';
  }

  /* --- עקביות המזהים --- */
  let listed: Set<string> | null = null;
  if (sectionsFile?.table != null) {
    const sectionColumns = sectionsFile.columns;
    if (sectionColumns.section_id !== undefined && sectionColumns.recording_id !== undefined) {
      analysis.sectionsFile = 'verified';
      listed = new Set();
      for (const row of sectionsFile.table.rows) {
        const recordingRef = cell(row, sectionColumns.recording_id);
        const sectionId = cell(row, sectionColumns.section_id);
        noteSection(recordingRef, sectionId);
        listed.add(sectionPairKey(recordingRef, sectionId));
      }
    } else {
      analysis.sectionsFile = 'unverified';
    }
  }

  /* --- קובץ הסיכומים --- */
  if (metricsFile?.table != null) {
    const metricsColumns = metricsFile.columns;
    const metricsMalformed = new Set(metricsFile.table.malformedRows);
    metricsFile.table.rows.forEach((row, position) => {
      const labelId = cell(row, metricsColumns.label_id);
      const recordingRef = cell(row, metricsColumns.recording_id);
      const totalNs = decimalToNs(cell(row, metricsColumns.total_duration_ms), 'ms');
      const countText = cell(row, metricsColumns.total_fixations);
      const count = /^\d+$/.test(countText) ? Number(countText) : null;
      const invalid =
        metricsMalformed.has(position) || labelId === '' || recordingRef === '' || totalNs === null || totalNs < 0n || count === null;
      if (invalid) analysis.invalidMetricsRowCount += 1;
      if (labelId === '' || recordingRef === '') return;
      const label = labelEntry(labelId);
      label.metricsRows += 1;
      label.texts.add(labelTextOf(row, metricsColumns.aoi_label));
      const key = recordingLabelKey(recordingRef, labelId);
      const existing = analysis.metrics.get(key);
      analysis.metrics.set(key, {
        ms: invalid || totalNs === null ? null : nsToMs(totalNs),
        count,
        rows: (existing?.rows ?? 0) + 1,
        invalid: invalid || (existing?.invalid ?? false),
      });
    });
  }

  /* --- המקטעים --- */
  const severalRecordings = (map: Map<string, Set<string>>) =>
    new Set([...map.entries()].filter(([, recordings]) => recordings.size > 1).map(([sectionId]) => sectionId));
  const inconsistentSectionIds = severalRecordings(recordingsOfSection);
  const inconsistentFixationSectionIds = severalRecordings(fixationRecordingsOfSection);
  for (const entry of parsed) {
    const record = entry.record;
    if (record.sectionKey === null) continue;
    const pair = sectionPairKey(record.recordingRef, record.sectionId);
    if (!analysis.sections.has(record.sectionKey)) {
      const notListed = listed !== null && !listed.has(pair);
      if (notListed) analysis.sectionsNotListed += 1;
      analysis.sections.set(record.sectionKey, {
        groupId: group.id,
        fileShas: [fixationSha, ...(aoiFile?.sha256 == null ? [] : [aoiFile.sha256])],
        orphanAoiRowCount: orphanBySection.get(pair) ?? 0,
        inconsistentIdentifiers: inconsistentSectionIds.has(record.sectionId) || notListed,
        fixationIdentifiersInconsistent: inconsistentFixationSectionIds.has(record.sectionId) || notListed,
      });
    }
  }
  analysis.records = parsed.map((entry) => entry.record);
  return analysis;
}

/** מאחד את תוויות ה-AOI של כל התיקיות. */
export function listPupilLabels(analyses: readonly PupilGroupAnalysis[]): PupilLabelSummary[] {
  const merged = new Map<string, PupilLabelSummary>();
  for (const analysis of analyses) {
    for (const [labelId, entry] of analysis.labels) {
      const summary = merged.get(labelId) ?? { labelId, labelTexts: [], aoiRowCount: 0, metricsRowCount: 0 };
      for (const text of entry.texts) if (!summary.labelTexts.includes(text)) summary.labelTexts.push(text);
      summary.aoiRowCount += entry.aoiRows;
      summary.metricsRowCount += entry.metricsRows;
      merged.set(labelId, summary);
    }
  }
  return [...merged.values()].sort(
    (a, b) => b.aoiRowCount - a.aoiRowCount || (a.labelId < b.labelId ? -1 : a.labelId > b.labelId ? 1 : 0),
  );
}
