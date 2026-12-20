import type {
  AoiMetricsField,
  ChildParticipant,
  ExperimentalCondition,
  FixationField,
  FixationQuarantineReason,
  GazeCategory,
  GazeFileIssue,
  GazeFileKind,
  GazeImportSettings,
  GazeLabelAssignment,
  GazeReconciliationStatus,
  GazeSectionBlocker,
  GazeSectionConflict,
  GazeSectionFlag,
  GazeSectionReview,
  GazeTimeUnit,
  OnReferenceAssignment,
  PrintedLanguage,
  Recording,
  Session,
  StudyDataset,
} from '../models';
import { readFileBytes } from '../utils/files';
import { sha256Hex } from '../utils/sha256';
import { excludeArchived } from './archive';
import { parseCsv, type CsvTable } from './csv';
import { compareKnownFirst, instantOf } from './pageTurnCoding';
import { isChild } from './participants';
import {
  editionMatchesRecording,
  editionsForRecording,
  isSupersededImage,
  listActiveEditions,
  listEditionSlots,
  type EditionSlot,
} from './stimulusLibrary';

/*
 * ייבוא נתוני מבט מקבצים מקומיים ובדיקתם (שלב 13). הכול בזיכרון הדפדפן: דבר אינו
 * נשמר, נשלח או נכתב לאחסון.
 *
 * עקרונות:
 * - מבנה ייצוא Pupil Cloud לא אומת מול קבצי הפיילוט, ולכן אין כאן שמות עמודות מונחים:
 *   כל שדה ממופה במפורש לעמודה, יחידות הזמן נבחרות במפורש, וכל ערך של תווית AOI משויך
 *   במפורש לקטגוריה. הצעת מיפוי אוטומטית נעשית רק כששם העמודה זהה לשם השדה של היישום.
 * - מקור הזמנים היחיד הוא עמודת המשך של קובץ המבטים. קובץ סיכומי ה-AOI משמש להשוואה
 *   בלבד, ולעולם אינו מתווסף לסכומים.
 * - מזהה קיבוע אינו ייחודי גלובלית: קיבוע מזוהה לפי ההקלטה, ההעשרה, המקטע והמזהה.
 * - התנגשויות (קובץ כפול, הרצה חוזרת, מקטעים חופפים, כמה תוויות לקיבוע) מוכנסות להסגר
 *   ואינן נספרות. השורות המקוריות נשמרות כפי שהן, עם סיבת ההסגר.
 * - אין צירוף לציר הכפולות של שלב 12: שיוך מקטע לתמונת ייחוס נעשה במפורש בסקירה.
 */

/** גודל מרבי של קובץ מבטים או סיכומים, בבתים. מגבלה זמנית (שאלה פתוחה). */
export const MAX_GAZE_FILE_BYTES = 32 * 1024 * 1024;
/** מספר שורות הנתונים המרבי בקובץ. מגבלה זמנית (שאלה פתוחה). */
export const MAX_GAZE_ROWS = 200_000;
/** מספר הקבצים המרבי בבת אחת. */
export const MAX_GAZE_FILES = 40;

export const FIXATION_FIELDS = [
  'recording_id',
  'enrichment_id',
  'section_id',
  'fixation_id',
  'start_time',
  'duration',
  'aoi_label',
  'on_reference',
] as const satisfies readonly FixationField[];

export const REQUIRED_FIXATION_FIELDS: readonly FixationField[] = [
  'recording_id',
  'section_id',
  'fixation_id',
  'duration',
  'aoi_label',
];

export const AOI_METRICS_FIELDS = [
  'recording_id',
  'enrichment_id',
  'section_id',
  'aoi_label',
  'total_duration',
] as const satisfies readonly AoiMetricsField[];

export const REQUIRED_AOI_METRICS_FIELDS: readonly AoiMetricsField[] = [
  'recording_id',
  'section_id',
  'aoi_label',
  'total_duration',
];

export const GAZE_TIME_UNITS = ['ms', 'us', 'ns', 's'] as const satisfies readonly GazeTimeUnit[];

export const GAZE_CATEGORIES = [
  'print',
  'illustration',
  'unclassified',
  'off_book',
  'mapping_missing',
] as const satisfies readonly GazeCategory[];

export const GAZE_LABEL_ASSIGNMENTS = [
  ...GAZE_CATEGORIES,
  'multiple',
] as const satisfies readonly GazeLabelAssignment[];

export const ON_REFERENCE_ASSIGNMENTS = ['yes', 'no', 'missing'] as const satisfies readonly OnReferenceAssignment[];

/** קטגוריות "על הספר": מופו לתמונת הייחוס. */
const ON_BOOK: ReadonlySet<GazeCategory> = new Set(['print', 'illustration', 'unclassified']);

/** קוד גרסת הגדרת ה-AOI: תווי מזהה בלבד. */
export const AOI_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export function createGazeSettings(): GazeImportSettings {
  return {
    fixationColumns: {},
    durationUnit: null,
    startUnit: null,
    metricsColumns: {},
    metricsUnit: null,
    labelAssignments: {},
    onReferenceAssignments: {},
  };
}

export function createSectionReview(): GazeSectionReview {
  return { status: 'pending', referenceImageId: null, aoiVersion: '', reviewerCode: null };
}

/* ---------- קבצים ---------- */

/** קובץ שנבחר במכשיר, בזיכרון בלבד. */
export interface GazeSourceFile {
  kind: GazeFileKind;
  /** גיבוב SHA-256 של בתי הקובץ: מזהה את התוכן ומאתר ייבוא כפול. */
  sha256: string;
  /** שם הקובץ במכשיר. מוצג במסך בלבד; אינו נשמר. */
  displayName: string;
  byteSize: number;
  /** הטבלה כפי שנקראה; השורות המקוריות אינן משתנות. */
  table: CsvTable | null;
  /** בעיה שבגללה הקובץ אינו נקרא (קידוד, גודל, מבנה). */
  readIssue: GazeReadIssue | null;
}

export type GazeReadIssue = 'too_large' | 'not_utf8' | 'read_failed' | 'empty' | 'no_data_rows' | 'too_many_rows';

/** קורא טקסט CSV של קובץ מבטים או סיכומים, עם מגבלת השורות של קובצי מבט. */
export function parseGazeTable(text: string): { table: CsvTable | null; issue: GazeReadIssue | null } {
  const parsed = parseCsv(text, { maxRows: MAX_GAZE_ROWS });
  if (!parsed.ok) {
    const issue: GazeReadIssue =
      parsed.error === 'empty' || parsed.error === 'no_data_rows' || parsed.error === 'too_many_rows'
        ? parsed.error
        : 'read_failed';
    return { table: null, issue };
  }
  return { table: parsed.table, issue: null };
}

/** יוצר קובץ מקור מבתים שכבר נקראו (משמש גם לקבצים הסינתטיים של ההדגמה). */
export async function gazeFileFromBytes(
  kind: GazeFileKind,
  displayName: string,
  bytes: Uint8Array,
): Promise<GazeSourceFile> {
  const sha256 = await sha256Hex(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { kind, sha256, displayName, byteSize: bytes.byteLength, table: null, readIssue: 'not_utf8' };
  }
  const { table, issue } = parseGazeTable(text);
  return { kind, sha256, displayName, byteSize: bytes.byteLength, table, readIssue: issue };
}

/** קורא קובץ שנבחר במכשיר לזיכרון הדפדפן. הקובץ אינו נשלח ואינו נשמר. */
export async function readGazeFile(kind: GazeFileKind, file: File): Promise<GazeSourceFile> {
  const read = await readFileBytes(file, MAX_GAZE_FILE_BYTES);
  if (!read.ok) {
    return {
      kind,
      sha256: '',
      displayName: file.name,
      byteSize: file.size,
      table: null,
      readIssue: read.error,
    };
  }
  return gazeFileFromBytes(kind, file.name, read.bytes);
}

export type AddGazeFileOutcome =
  | { status: 'added'; files: GazeSourceFile[] }
  | { status: 'duplicate_file'; duplicateOf: GazeSourceFile }
  | { status: 'unreadable'; issue: GazeReadIssue }
  | { status: 'too_many_files' };

/**
 * מוסיף קובץ לרשימה. קובץ שתוכנו זהה (אותו גיבוב) לקובץ שכבר נבחר – מכל סוג – הוא ייבוא
 * כפול: הוא אינו נוסף, והמשתמש/ת מקבל/ת הודעה. קובץ שלא נקרא אינו נוסף.
 */
export function addGazeFile(
  files: readonly GazeSourceFile[],
  candidate: GazeSourceFile,
): AddGazeFileOutcome {
  if (candidate.readIssue !== null || candidate.table === null) {
    return { status: 'unreadable', issue: candidate.readIssue ?? 'read_failed' };
  }
  const duplicate = files.find((file) => file.sha256 === candidate.sha256);
  if (duplicate !== undefined) return { status: 'duplicate_file', duplicateOf: duplicate };
  if (files.length >= MAX_GAZE_FILES) return { status: 'too_many_files' };
  return { status: 'added', files: [...files, candidate] };
}

/* ---------- מיפוי עמודות ---------- */

/** כל הכותרות של קובצי סוג מסוים, לפי סדר ההופעה. */
export function listGazeHeaders(files: readonly GazeSourceFile[], kind: GazeFileKind): string[] {
  const headers: string[] = [];
  for (const file of files) {
    if (file.kind !== kind || file.table === null) continue;
    for (const header of file.table.headers) {
      if (!headers.includes(header)) headers.push(header);
    }
  }
  return headers;
}

/**
 * הצעת מיפוי: רק כשכותרת זהה בדיוק לשם השדה של היישום (למשל `recording_id`). אין כאן
 * ניחוש של שמות עמודות של Pupil Cloud.
 */
export function suggestGazeColumns<F extends string>(
  headers: readonly string[],
  fields: readonly F[],
): Partial<Record<F, string>> {
  const suggestion: Partial<Record<F, string>> = {};
  for (const field of fields) {
    if (headers.filter((header) => header === field).length === 1) suggestion[field] = field;
  }
  return suggestion;
}

export type GazeSettingsGap =
  | { kind: 'fixation_column'; field: FixationField }
  | { kind: 'duration_unit' }
  | { kind: 'start_unit' }
  | { kind: 'metrics_column'; field: AoiMetricsField }
  | { kind: 'metrics_unit' };

/** מה עוד חסר במיפוי כדי שאפשר יהיה לקרוא את הקבצים. */
export function findSettingsGaps(
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
): GazeSettingsGap[] {
  const gaps: GazeSettingsGap[] = [];
  const hasFixations = files.some((file) => file.kind === 'fixations');
  const hasMetrics = files.some((file) => file.kind === 'aoi_metrics');
  if (hasFixations) {
    for (const field of REQUIRED_FIXATION_FIELDS) {
      if (settings.fixationColumns[field] === undefined) gaps.push({ kind: 'fixation_column', field });
    }
    if (settings.durationUnit === null) gaps.push({ kind: 'duration_unit' });
    if (settings.fixationColumns.start_time !== undefined && settings.startUnit === null) {
      gaps.push({ kind: 'start_unit' });
    }
  }
  if (hasMetrics) {
    for (const field of REQUIRED_AOI_METRICS_FIELDS) {
      if (settings.metricsColumns[field] === undefined) gaps.push({ kind: 'metrics_column', field });
    }
    if (settings.metricsUnit === null) gaps.push({ kind: 'metrics_unit' });
  }
  return gaps;
}

type ColumnResolution<F extends string> =
  | { ok: true; indices: Partial<Record<F, number>> }
  | { ok: false; issue: Extract<GazeFileIssue, 'missing_column' | 'duplicate_column'>; field: F };

/** מאתר בקובץ את העמודות הממופות. עמודה חסרה או כפולה פוסלת את הקובץ כולו. */
function resolveColumns<F extends string>(
  headers: readonly string[],
  columns: Partial<Record<F, string>>,
  fields: readonly F[],
): ColumnResolution<F> {
  const indices: Partial<Record<F, number>> = {};
  for (const field of fields) {
    const header = columns[field];
    if (header === undefined) continue;
    const positions = headers.flatMap((value, index) => (value === header ? [index] : []));
    const [only] = positions;
    if (only === undefined) return { ok: false, issue: 'missing_column', field };
    if (positions.length > 1) return { ok: false, issue: 'duplicate_column', field };
    indices[field] = only;
  }
  return { ok: true, indices };
}

/* ---------- ערכים ---------- */

const NUMBER_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/** מספר בנקודה עשרונית, כפי שהופיע בתא (ללא רווחים, ללא פסיק עשרוני). `null` – לא תקין. */
export function parseGazeNumber(cell: string): number | null {
  if (!NUMBER_PATTERN.test(cell)) return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

/** ממיר ערך זמן למילישניות לפי היחידה שנבחרה. */
export function toMilliseconds(value: number, unit: GazeTimeUnit): number {
  switch (unit) {
    case 'ms':
      return value;
    case 's':
      return value * 1000;
    case 'us':
      return value / 1000;
    case 'ns':
      return value / 1_000_000;
  }
}

/** מעגל לאלפית מילישנייה, כדי להסיר רעש ייצוג של נקודה צפה בהשוואה ובתצוגה. */
export function roundMs(value: number): number {
  return Number(value.toFixed(3));
}

export interface GazeValueCount {
  value: string;
  count: number;
}

function countValues(values: Iterable<string>): GazeValueCount[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

/**
 * ערכי תווית ה-AOI ועמודת "על תמונת הייחוס" בכל הקבצים, לפי העמודות שמופו – גם לפני
 * שהמיפוי הושלם, כדי שאפשר יהיה לשייך אותם.
 */
export function collectGazeValues(
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
): { labelValues: GazeValueCount[]; onReferenceValues: GazeValueCount[] } {
  const labels: string[] = [];
  const onReference: string[] = [];
  for (const file of files) {
    if (file.table === null) continue;
    const columns = file.kind === 'fixations' ? settings.fixationColumns : settings.metricsColumns;
    const labelIndex = uniqueIndex(file.table.headers, columns.aoi_label);
    const onReferenceIndex =
      file.kind === 'fixations' ? uniqueIndex(file.table.headers, settings.fixationColumns.on_reference) : null;
    for (const row of file.table.rows) {
      if (labelIndex !== null) labels.push(row[labelIndex] ?? '');
      if (onReferenceIndex !== null) onReference.push(row[onReferenceIndex] ?? '');
    }
  }
  return { labelValues: countValues(labels), onReferenceValues: countValues(onReference) };
}

function uniqueIndex(headers: readonly string[], header: string | undefined): number | null {
  if (header === undefined) return null;
  const first = headers.indexOf(header);
  return first !== -1 && headers.lastIndexOf(header) === first ? first : null;
}

/* ---------- שורות ---------- */

/** שורה אחת של קובץ המבטים לאחר המיפוי. התאים המקוריים נשארים בטבלה כפי שהם. */
export interface FixationRecord {
  fileSha: string;
  /** מספר השורה בקובץ (החל מ-1, כולל שורת הכותרות). */
  line: number;
  /** מזהה המקטע בקובץ. `null` – חסר מפתח (ההקלטה, המקטע או מזהה הקיבוע). */
  sectionKey: string | null;
  recordingRef: string;
  enrichmentId: string | null;
  sectionId: string;
  fixationId: string;
  startMs: number | null;
  durationMs: number | null;
  labelValue: string;
  onReferenceValue: string | null;
  /** השיוך של התווית לבדה, להשוואה לקובץ הסיכומים. `null` – הערך לא שויך. */
  labelAssignment: GazeLabelAssignment | null;
  /** קטגוריית המבט. `null` – לא נקבעה (ראו `quarantine`). */
  category: GazeCategory | null;
  quarantine: FixationQuarantineReason | null;
}

interface MetricsRecord {
  fileSha: string;
  line: number;
  logicalKey: string | null;
  labelValue: string;
  totalMs: number | null;
  invalid: boolean;
}

/** מפתח של מקטע בקובץ מסוים. */
export function sectionKeyOf(
  fileSha: string,
  recordingRef: string,
  enrichmentId: string | null,
  sectionId: string,
): string {
  return JSON.stringify([fileSha, recordingRef, enrichmentId, sectionId]);
}

/** מפתח של מקטע ללא הקובץ: אותו מקטע בשני קבצים הוא הרצה חוזרת. */
function logicalKeyOf(recordingRef: string, enrichmentId: string | null, sectionId: string): string {
  return JSON.stringify([recordingRef, enrichmentId, sectionId]);
}

function cellAt(row: readonly string[], index: number | undefined): string | null {
  if (index === undefined) return null;
  return row[index] ?? '';
}

/**
 * הקטגוריה של קיבוע לפי שיוך התווית ושיוך עמודת "על תמונת הייחוס" (אם מופתה). כשהעמודה
 * מופתה היא קובעת אם הקיבוע לא מופה או מחוץ לספר, והתווית קובעת רק בקיבוע שעל הספר.
 * תווית של טקסט או איור בקיבוע שאינו על תמונת הייחוס היא סתירה.
 */
export function categorizeFixation(
  label: GazeLabelAssignment,
  onReference: OnReferenceAssignment | null,
): { category: GazeCategory } | { quarantine: FixationQuarantineReason } {
  if (label === 'multiple') return { quarantine: 'multiple_labels' };
  if (onReference === null) return { category: label };
  const labelsAoi = label === 'print' || label === 'illustration';
  switch (onReference) {
    case 'yes':
      return ON_BOOK.has(label) ? { category: label } : { quarantine: 'label_conflicts_with_mapping' };
    case 'no':
      return labelsAoi ? { quarantine: 'label_conflicts_with_mapping' } : { category: 'off_book' };
    case 'missing':
      return labelsAoi ? { quarantine: 'label_conflicts_with_mapping' } : { category: 'mapping_missing' };
  }
}

function readFixationRows(
  file: GazeSourceFile,
  table: CsvTable,
  indices: Partial<Record<FixationField, number>>,
  settings: GazeImportSettings,
): FixationRecord[] {
  const malformed = new Set(table.malformedRows);
  const durationUnit = settings.durationUnit ?? 'ms';
  return table.rows.map((row, position) => {
    const recordingRef = cellAt(row, indices.recording_id) ?? '';
    const sectionId = cellAt(row, indices.section_id) ?? '';
    const fixationId = cellAt(row, indices.fixation_id) ?? '';
    const enrichmentCell = cellAt(row, indices.enrichment_id);
    const enrichmentId = enrichmentCell === null || enrichmentCell === '' ? null : enrichmentCell;
    const durationValue = parseGazeNumber(cellAt(row, indices.duration) ?? '');
    const startCell = cellAt(row, indices.start_time);
    const startValue = startCell === null ? null : parseGazeNumber(startCell);
    const labelValue = cellAt(row, indices.aoi_label) ?? '';
    const onReferenceValue = cellAt(row, indices.on_reference);
    const labelAssignment = settings.labelAssignments[labelValue] ?? null;
    const hasKey = recordingRef !== '' && sectionId !== '' && fixationId !== '';

    let quarantine: FixationQuarantineReason | null = null;
    let category: GazeCategory | null = null;
    if (malformed.has(position)) quarantine = 'malformed_row';
    else if (!hasKey) quarantine = 'missing_key';
    else if (durationValue === null || durationValue < 0) quarantine = 'invalid_duration';
    else if (startCell !== null && startValue === null) quarantine = 'invalid_start';
    else if (labelAssignment === null) quarantine = 'label_not_assigned';
    else {
      const onReference =
        onReferenceValue === null ? null : (settings.onReferenceAssignments[onReferenceValue] ?? undefined);
      if (onReference === undefined) quarantine = 'on_reference_not_assigned';
      else {
        const result = categorizeFixation(labelAssignment, onReference);
        if ('quarantine' in result) quarantine = result.quarantine;
        else category = result.category;
      }
    }

    const durationMs =
      durationValue === null || durationValue < 0 ? null : toMilliseconds(durationValue, durationUnit);
    const startMs =
      startValue === null || settings.startUnit === null ? null : toMilliseconds(startValue, settings.startUnit);
    return {
      fileSha: file.sha256,
      line: table.lineNumbers[position] ?? position + 2,
      sectionKey: hasKey ? sectionKeyOf(file.sha256, recordingRef, enrichmentId, sectionId) : null,
      recordingRef,
      enrichmentId,
      sectionId,
      fixationId,
      startMs,
      durationMs,
      labelValue,
      onReferenceValue,
      labelAssignment,
      category,
      quarantine,
    };
  });
}

/**
 * קיבוע שמופיע ביותר משורה אחת באותו מקטע מוכנס להסגר כולו: כמה תוויות שונות – "כמה
 * תוויות לקיבוע"; שורות זהות בתווית – "שורה כפולה". אף שורה שלו אינה נספרת.
 */
function quarantineRepeatedFixations(records: FixationRecord[]): void {
  const groups = new Map<string, FixationRecord[]>();
  for (const record of records) {
    if (record.sectionKey === null) continue;
    const key = JSON.stringify([record.sectionKey, record.fixationId]);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const labels = new Set(group.map((record) => record.labelValue));
    const reason: FixationQuarantineReason = labels.size > 1 ? 'multiple_labels' : 'duplicate_fixation_row';
    for (const record of group) {
      if (record.quarantine === null || record.quarantine === 'label_not_assigned') {
        record.quarantine = reason;
        record.category = null;
      }
    }
  }
}

function readMetricsRows(
  file: GazeSourceFile,
  table: CsvTable,
  indices: Partial<Record<AoiMetricsField, number>>,
  settings: GazeImportSettings,
): MetricsRecord[] {
  const malformed = new Set(table.malformedRows);
  const unit = settings.metricsUnit ?? 'ms';
  return table.rows.map((row, position) => {
    const recordingRef = cellAt(row, indices.recording_id) ?? '';
    const sectionId = cellAt(row, indices.section_id) ?? '';
    const enrichmentCell = cellAt(row, indices.enrichment_id);
    const enrichmentId = enrichmentCell === null || enrichmentCell === '' ? null : enrichmentCell;
    const total = parseGazeNumber(cellAt(row, indices.total_duration) ?? '');
    const hasKey = recordingRef !== '' && sectionId !== '';
    const invalid = malformed.has(position) || !hasKey || total === null || total < 0;
    return {
      fileSha: file.sha256,
      line: table.lineNumbers[position] ?? position + 2,
      logicalKey: hasKey ? logicalKeyOf(recordingRef, enrichmentId, sectionId) : null,
      labelValue: cellAt(row, indices.aoi_label) ?? '',
      totalMs: invalid || total === null ? null : toMilliseconds(total, unit),
      invalid,
    };
  });
}

/* ---------- מקטעים ---------- */

export interface GazeCategoryTotal {
  count: number;
  /** סכום משכי הקיבועים, במילישניות. */
  ms: number;
}

export interface GazeReconciliation {
  status: GazeReconciliationStatus;
  /** סכום המשכים בקובץ המבטים לקטגוריה (כל השורות שמשכן תקין), במילישניות. */
  fixationMs: number;
  /** הסכום בקובץ הסיכומים. `null` – אין ערך להשוואה. */
  metricsMs: number | null;
}

export interface GazeSectionSummary {
  key: string;
  logicalKey: string;
  fileSha: string;
  fileName: string;
  recordingRef: string;
  enrichmentId: string | null;
  sectionId: string;
  recording: Recording | null;
  session: Session | null;
  condition: ExperimentalCondition | null;
  child: ChildParticipant | null;
  /** שפת ההדפסה של התנאי שאליו סווגה ההקלטה. */
  printedLanguage: PrintedLanguage | null;
  rowCount: number;
  quarantinedRowCount: number;
  /** סכומי השורות שלא הוכנסו להסגר, לפי קטגוריה. */
  totals: Record<GazeCategory, GazeCategoryTotal>;
  reconciliation: { print: GazeReconciliation; illustration: GazeReconciliation };
  conflicts: GazeSectionConflict[];
  blockers: GazeSectionBlocker[];
  flags: GazeSectionFlag[];
  review: GazeSectionReview;
  /** המקטע נספר: אושר, אין בו התנגשות ואין חסם. */
  counted: boolean;
}

export interface GazeFileSummary {
  sha256: string;
  kind: GazeFileKind;
  displayName: string;
  byteSize: number;
  rowCount: number;
  issue: GazeFileIssue | null;
  /** השדה שבגללו הקובץ נפסל (עמודה חסרה או כפולה). */
  issueField: string | null;
}

export interface GazeAnalysis {
  files: GazeFileSummary[];
  gaps: GazeSettingsGap[];
  /** ערכי תווית ה-AOI בכל הקבצים, עם מספר השורות. */
  labelValues: GazeValueCount[];
  /** ערכי עמודת "על תמונת הייחוס". */
  onReferenceValues: GazeValueCount[];
  /** כל שורות הקיבוע, כולל שורות בהסגר (השורות המקוריות נשמרות בקובץ). */
  fixations: FixationRecord[];
  sections: GazeSectionSummary[];
  /** מקטעים שמופיעים בקובץ הסיכומים בלבד. */
  metricsOnlySectionCount: number;
  /** שורות של קובץ הסיכומים שאינן תקינות. */
  invalidMetricsRowCount: number;
}

function emptyTotals(): Record<GazeCategory, GazeCategoryTotal> {
  return {
    print: { count: 0, ms: 0 },
    illustration: { count: 0, ms: 0 },
    unclassified: { count: 0, ms: 0 },
    off_book: { count: 0, ms: 0 },
    mapping_missing: { count: 0, ms: 0 },
  };
}

/**
 * מקטעים חופפים: מקטעים שונים של אותה הקלטה שמיפו לספר אותו מבט – אותו מזהה קיבוע, או
 * קיבועים שחופפים בזמן. מקטעים שנדחו אינם נבדקים, וכך דחיית אחד מהם פותרת את החפיפה.
 * שני מקטעים בעלי אותו מפתח בקבצים שונים מסומנים כהרצה חוזרת ולא נבדקים כאן.
 */
function findOverlaps(
  records: readonly FixationRecord[],
  activeSections: ReadonlySet<string>,
  logicalKeyOfSection: ReadonlyMap<string, string>,
): Set<string> {
  const overlapping = new Set<string>();
  const byRecording = new Map<string, FixationRecord[]>();
  for (const record of records) {
    if (record.sectionKey === null || !activeSections.has(record.sectionKey)) continue;
    if (record.quarantine !== null || record.category === null || !ON_BOOK.has(record.category)) continue;
    const list = byRecording.get(record.recordingRef) ?? [];
    list.push(record);
    byRecording.set(record.recordingRef, list);
  }
  const differentSections = (a: FixationRecord, b: FixationRecord): boolean =>
    a.sectionKey !== null &&
    b.sectionKey !== null &&
    a.sectionKey !== b.sectionKey &&
    logicalKeyOfSection.get(a.sectionKey) !== logicalKeyOfSection.get(b.sectionKey);
  const mark = (a: FixationRecord, b: FixationRecord) => {
    if (a.sectionKey !== null) overlapping.add(a.sectionKey);
    if (b.sectionKey !== null) overlapping.add(b.sectionKey);
  };

  for (const list of byRecording.values()) {
    const byFixation = new Map<string, FixationRecord[]>();
    for (const record of list) {
      const group = byFixation.get(record.fixationId) ?? [];
      group.push(record);
      byFixation.set(record.fixationId, group);
    }
    for (const group of byFixation.values()) {
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i];
          const b = group[j];
          if (a !== undefined && b !== undefined && differentSections(a, b)) mark(a, b);
        }
      }
    }
    const timed = list
      .filter((record) => record.startMs !== null && record.durationMs !== null)
      .sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
    let open: FixationRecord[] = [];
    for (const record of timed) {
      const start = record.startMs ?? 0;
      open = open.filter((other) => (other.startMs ?? 0) + (other.durationMs ?? 0) > start);
      for (const other of open) {
        if (differentSections(record, other)) mark(record, other);
      }
      open.push(record);
    }
  }
  return overlapping;
}

interface RecordingContext {
  recording: Recording | null;
  ambiguous: boolean;
  session: Session | null;
  condition: ExperimentalCondition | null;
  child: ChildParticipant | null;
}

function resolveRecording(dataset: StudyDataset, recordingRef: string): RecordingContext {
  const matches = dataset.recordings.filter((recording) => recording.pupilCloudId === recordingRef);
  const [recording] = matches;
  if (recording === undefined || matches.length > 1) {
    return { recording: null, ambiguous: matches.length > 1, session: null, condition: null, child: null };
  }
  const session = dataset.sessions.find((entry) => entry.id === recording.sessionId) ?? null;
  const condition =
    recording.conditionId === null
      ? null
      : (dataset.conditions.find((entry) => entry.id === recording.conditionId) ?? null);
  const participant = session === null ? undefined : dataset.participants.find((entry) => entry.id === session.childId);
  const child = participant !== undefined && isChild(participant) ? participant : null;
  return { recording, ambiguous: false, session, condition, child };
}

function sectionBlockers(
  dataset: StudyDataset,
  context: RecordingContext,
  review: GazeSectionReview,
): GazeSectionBlocker[] {
  const blockers: GazeSectionBlocker[] = [];
  const { recording, condition } = context;
  if (recording === null) {
    blockers.push(context.ambiguous ? 'recording_ambiguous' : 'recording_not_found');
  } else if (condition === null) {
    blockers.push('recording_not_classified');
  } else if (condition.printedLanguage === null) {
    blockers.push('printed_language_unknown');
  } else if (
    recording.classificationStatus === 'verified' &&
    recording.observedPrintedLanguage !== null &&
    recording.observedPrintedLanguage !== condition.printedLanguage
  ) {
    blockers.push('printed_language_deviation');
  }
  if (review.referenceImageId === null) {
    blockers.push('reference_image_missing');
  } else if (recording !== null) {
    const image = dataset.referenceImages.find((entry) => entry.id === review.referenceImageId);
    const edition =
      image === undefined
        ? undefined
        : listActiveEditions(dataset).find((entry) => entry.id === image.editionId);
    if (edition === undefined || !editionMatchesRecording(dataset, edition, recording)) {
      blockers.push('reference_image_not_matching');
    }
  }
  if (!AOI_VERSION_PATTERN.test(review.aoiVersion)) blockers.push('aoi_version_missing');
  return blockers;
}

function sectionFlags(
  dataset: StudyDataset,
  context: RecordingContext,
  review: GazeSectionReview,
): GazeSectionFlag[] {
  const flags: GazeSectionFlag[] = [];
  const { recording, condition } = context;
  if (recording !== null) {
    if (recording.classificationStatus !== 'verified') flags.push('classification_not_verified');
    if (recording.qualityReview !== 'approved') flags.push('quality_review_not_approved');
  }
  if (condition?.printedLanguage != null && condition.type !== condition.printedLanguage) {
    flags.push('condition_type_differs');
  }
  if (review.referenceImageId !== null) {
    const image = dataset.referenceImages.find((entry) => entry.id === review.referenceImageId);
    if (image !== undefined && isSupersededImage(dataset, image)) flags.push('superseded_reference');
  }
  return flags;
}

function reconcile(
  records: readonly FixationRecord[],
  metrics: readonly MetricsRecord[] | undefined,
  hasMetricsFiles: boolean,
  settings: GazeImportSettings,
): { print: GazeReconciliation; illustration: GazeReconciliation } {
  const fixationSum = (category: 'print' | 'illustration') =>
    roundMs(
      records.reduce(
        (sum, record) =>
          record.labelAssignment === category && record.durationMs !== null ? sum + record.durationMs : sum,
        0,
      ),
    );
  const build = (category: 'print' | 'illustration'): GazeReconciliation => {
    const fixationMs = fixationSum(category);
    if (!hasMetricsFiles) return { status: 'not_provided', fixationMs, metricsMs: null };
    if (metrics === undefined || metrics.length === 0) {
      return { status: 'missing_in_metrics', fixationMs, metricsMs: null };
    }
    if (new Set(metrics.map((row) => row.fileSha)).size > 1 || metrics.some((row) => row.invalid)) {
      return { status: 'ambiguous', fixationMs, metricsMs: null };
    }
    if (metrics.some((row) => settings.labelAssignments[row.labelValue] === undefined)) {
      return { status: 'label_not_assigned', fixationMs, metricsMs: null };
    }
    const metricsMs = roundMs(
      metrics.reduce(
        (sum, row) =>
          settings.labelAssignments[row.labelValue] === category && row.totalMs !== null ? sum + row.totalMs : sum,
        0,
      ),
    );
    return { status: metricsMs === fixationMs ? 'match' : 'mismatch', fixationMs, metricsMs };
  };
  return { print: build('print'), illustration: build('illustration') };
}

function compareSections(a: GazeSectionSummary, b: GazeSectionSummary): number {
  if ((a.child === null) !== (b.child === null)) return a.child === null ? 1 : -1;
  const code = (a.child?.code ?? '').localeCompare(b.child?.code ?? '', 'en');
  if (code !== 0) return code;
  const session = (a.session?.sequence ?? 0) - (b.session?.sequence ?? 0);
  if (session !== 0) return session;
  const instant = compareKnownFirst(
    instantOf(a.recording?.recordedAt ?? null),
    instantOf(b.recording?.recordedAt ?? null),
  );
  if (instant !== 0) return instant;
  if (a.recordingRef !== b.recordingRef) return a.recordingRef < b.recordingRef ? -1 : 1;
  return 0;
}

/**
 * מנתח את הקבצים שנבחרו לפי המיפוי והסקירות. פונקציה טהורה: אינה משנה את הקבצים,
 * את מערך הנתונים או את הסקירות. מקטע נספר רק כשאושר במפורש, אין בו התנגשות ואין
 * חסם; כל השאר מוצג עם הסיבה.
 */
export function analyzeGazeImport(
  source: StudyDataset,
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
  reviews: Readonly<Record<string, GazeSectionReview>>,
): GazeAnalysis {
  const dataset = excludeArchived(source);
  const gaps = findSettingsGaps(files, settings);
  const fileSummaries: GazeFileSummary[] = [];
  const fixations: FixationRecord[] = [];
  const metrics: MetricsRecord[] = [];
  const ready = gaps.length === 0;

  for (const file of files) {
    const summary: GazeFileSummary = {
      sha256: file.sha256,
      kind: file.kind,
      displayName: file.displayName,
      byteSize: file.byteSize,
      rowCount: file.table?.rows.length ?? 0,
      issue: null,
      issueField: null,
    };
    fileSummaries.push(summary);
    if (file.table === null) {
      // `addGazeFile` אינו מוסיף קובץ שלא נקרא; זהו מצב הגנתי בלבד.
      summary.issue = 'empty';
      continue;
    }
    if (!ready) continue;
    if (file.kind === 'fixations') {
      const resolved = resolveColumns(file.table.headers, settings.fixationColumns, FIXATION_FIELDS);
      if (!resolved.ok) {
        summary.issue = resolved.issue;
        summary.issueField = resolved.field;
        continue;
      }
      fixations.push(...readFixationRows(file, file.table, resolved.indices, settings));
    } else {
      const resolved = resolveColumns(file.table.headers, settings.metricsColumns, AOI_METRICS_FIELDS);
      if (!resolved.ok) {
        summary.issue = resolved.issue;
        summary.issueField = resolved.field;
        continue;
      }
      metrics.push(...readMetricsRows(file, file.table, resolved.indices, settings));
    }
  }

  quarantineRepeatedFixations(fixations);

  // מקטעים לפי סדר ההופעה בקבצים.
  const sectionRecords = new Map<string, FixationRecord[]>();
  for (const record of fixations) {
    if (record.sectionKey === null) continue;
    const list = sectionRecords.get(record.sectionKey) ?? [];
    list.push(record);
    sectionRecords.set(record.sectionKey, list);
  }
  const fileNames = new Map(files.map((file) => [file.sha256, file.displayName]));
  const reviewOf = (key: string) => reviews[key] ?? createSectionReview();

  const logicalKeyOfSection = new Map<string, string>();
  const activeSections = new Set<string>();
  const activeByLogicalKey = new Map<string, Set<string>>();
  for (const [key, records] of sectionRecords) {
    const [first] = records;
    if (first === undefined) continue;
    const logicalKey = logicalKeyOf(first.recordingRef, first.enrichmentId, first.sectionId);
    logicalKeyOfSection.set(key, logicalKey);
    if (reviewOf(key).status === 'rejected') continue;
    activeSections.add(key);
    const shas = activeByLogicalKey.get(logicalKey) ?? new Set<string>();
    shas.add(first.fileSha);
    activeByLogicalKey.set(logicalKey, shas);
  }
  const overlapping = findOverlaps(fixations, activeSections, logicalKeyOfSection);

  const metricsByKey = new Map<string, MetricsRecord[]>();
  let invalidMetricsRowCount = 0;
  for (const row of metrics) {
    if (row.invalid) invalidMetricsRowCount += 1;
    if (row.logicalKey === null) continue;
    const list = metricsByKey.get(row.logicalKey) ?? [];
    list.push(row);
    metricsByKey.set(row.logicalKey, list);
  }
  const hasMetricsFiles = fileSummaries.some((file) => file.kind === 'aoi_metrics' && file.issue === null);

  const contexts = new Map<string, RecordingContext>();
  const sections: GazeSectionSummary[] = [];
  for (const [key, records] of sectionRecords) {
    const [first] = records;
    if (first === undefined) continue;
    const logicalKey = logicalKeyOfSection.get(key) ?? key;
    let context = contexts.get(first.recordingRef);
    if (context === undefined) {
      context = resolveRecording(dataset, first.recordingRef);
      contexts.set(first.recordingRef, context);
    }
    const review = reviewOf(key);
    const totals = emptyTotals();
    let quarantinedRowCount = 0;
    for (const record of records) {
      if (record.quarantine !== null || record.category === null || record.durationMs === null) {
        quarantinedRowCount += 1;
        continue;
      }
      totals[record.category].count += 1;
      totals[record.category].ms += record.durationMs;
    }
    for (const category of GAZE_CATEGORIES) totals[category].ms = roundMs(totals[category].ms);

    const conflicts: GazeSectionConflict[] = [];
    if (review.status !== 'rejected') {
      if ((activeByLogicalKey.get(logicalKey)?.size ?? 0) > 1) conflicts.push('repeated_run');
      if (overlapping.has(key)) conflicts.push('overlapping_sections');
    }
    const blockers = sectionBlockers(dataset, context, review);
    const flags = sectionFlags(dataset, context, review);
    if (quarantinedRowCount > 0) flags.push('rows_quarantined');
    const reconciliation = reconcile(records, metricsByKey.get(logicalKey), hasMetricsFiles, settings);
    const statuses = [reconciliation.print.status, reconciliation.illustration.status];
    if (statuses.includes('mismatch')) flags.push('reconciliation_mismatch');
    if (statuses.some((status) => status === 'missing_in_metrics' || status === 'ambiguous' || status === 'label_not_assigned')) {
      flags.push('reconciliation_incomplete');
    }

    sections.push({
      key,
      logicalKey,
      fileSha: first.fileSha,
      fileName: fileNames.get(first.fileSha) ?? '',
      recordingRef: first.recordingRef,
      enrichmentId: first.enrichmentId,
      sectionId: first.sectionId,
      recording: context.recording,
      session: context.session,
      condition: context.condition,
      child: context.child,
      printedLanguage: context.condition?.printedLanguage ?? null,
      rowCount: records.length,
      quarantinedRowCount,
      totals,
      reconciliation,
      conflicts,
      blockers,
      flags,
      review,
      counted: review.status === 'approved' && conflicts.length === 0 && blockers.length === 0,
    });
  }

  const fixationLogicalKeys = new Set(logicalKeyOfSection.values());
  const { labelValues, onReferenceValues } = collectGazeValues(files, settings);
  return {
    files: fileSummaries,
    gaps,
    labelValues,
    onReferenceValues,
    fixations,
    sections: sections.sort(compareSections),
    metricsOnlySectionCount: [...metricsByKey.keys()].filter((key) => !fixationLogicalKeys.has(key)).length,
    invalidMetricsRowCount,
  };
}

/** שורות הקיבוע שהוכנסו להסגר, לפי סדר הקבצים והשורות. */
export function listQuarantinedFixations(analysis: GazeAnalysis): FixationRecord[] {
  return analysis.fixations.filter((record) => record.quarantine !== null);
}

/** ערכי תווית שעדיין לא שויכו לקטגוריה. */
export function unassignedValues(
  values: readonly GazeValueCount[],
  assignments: Readonly<Record<string, unknown>>,
): GazeValueCount[] {
  return values.filter((entry) => assignments[entry.value] === undefined);
}

/** גרסת תמונת ייחוס שאפשר לשייך אליה מקטע של ההקלטה. */
export interface GazeReferenceChoice {
  imageId: string;
  editionCode: string;
  slot: EditionSlot;
  revision: number;
  /** האם זו הגרסה העדכנית במקומה. */
  current: boolean;
}

/**
 * גרסאות תמונות הייחוס של המהדורות הפעילות שמתאימות לספר ולשפת ההדפסה של ההקלטה,
 * לפי סדר הרצף. השיוך נבחר במפורש בסקירה ואינו נגזר מזמני ציר הכפולות.
 */
export function listReferenceChoices(dataset: StudyDataset, recording: Recording): GazeReferenceChoice[] {
  return editionsForRecording(dataset, recording).matching.flatMap((edition) =>
    listEditionSlots(dataset, edition.id).flatMap((slot) =>
      slot.revisions.map((image) => ({
        imageId: image.id,
        editionCode: edition.editionCode,
        slot,
        revision: image.revision,
        current: image.id === slot.current.id,
      })),
    ),
  );
}
