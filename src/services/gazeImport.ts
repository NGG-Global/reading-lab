import type {
  AnalysisLocalProvenance,
  AnalysisMeasurementSource,
  AoiMetricsField,
  ApprovalPart,
  ChildParticipant,
  ExperimentalCondition,
  FixationField,
  FixationQuarantineReason,
  GazeCategory,
  GazeCoordinateVerification,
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
  LocalAoiBasis,
  LocalUnknownReason,
  OnReferenceAssignment,
  PrintedLanguage,
  PupilLabelAssignment,
  PupilReferenceConfirmation,
  Recording,
  ReferenceImage,
  Session,
  StudyDataset,
} from '../models';
import { decimalToNs, msToNs } from '../utils/exactTime';
import { readFileBytes } from '../utils/files';
import { createFingerprint } from '../utils/fingerprint';
import { sha256Hex, sha256Text } from '../utils/sha256';
import { excludeArchived } from './archive';
import { parseCsv, type CsvTable } from './csv';
import {
  mappedLogicalKey,
  ON_BOOK_CATEGORIES,
  sectionKeyOf,
  type FixationRecord,
} from './gazeRecords';
import {
  aoiReferenceOf,
  applicableVerification,
  classifierOf,
  classifyLocally,
  LOCAL_CLASSIFICATION_ALGORITHM,
  localAoiLabel,
  localConfigurationDigest,
  localContextDigest,
  localDataDigest,
  localTotalsEqual,
  resolveLocalSetup,
  verificationSubjectOf,
  type LocalFixation,
} from './localMeasurement';
import { compareKnownFirst, instantOf } from './pageTurnCoding';
import {
  changedParts,
  contextDigest,
  dataDigest,
  genericConfigurationDigest,
  pupilConfigurationDigest,
  sectionLabelSha256s,
} from './sectionDigests';
import { isChild } from './participants';
import {
  analyzePupilGroup,
  listPupilLabels,
  recordingLabelKey,
  type PupilExportGroup,
  type PupilGroupAnalysis,
  type PupilLabelSummary,
  type PupilSectionInfo,
} from './pupilExport';
import {
  editionMatchesRecording,
  editionsForRecording,
  isSupersededImage,
  listActiveEditions,
  listEditionSlots,
  type EditionSlot,
} from './stimulusLibrary';

export { sectionKeyOf, type FixationRecord } from './gazeRecords';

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
 * - שלב 13B: ייצוא Pupil Cloud מקורי (`pupilExport.ts`) נכנס לאותו מסלול של מקטעים,
 *   התנגשויות, חסמים וסקירה. המיפוי הכללי נשאר כחלופה.
 * - אישור של מקטע נשען על טביעת הפרשנות שלו: כל שינוי במיפוי, ביחידות, בשיוך התוויות,
 *   בקבצים, בתמונת הייחוס, בגרסת ה-AOI או בשיוך ההקלטה מבטל את תוקף האישור.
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
  'other_print',
  'other_page',
  'off_book',
  'mapping_missing',
  'unknown',
] as const satisfies readonly GazeCategory[];

export const GAZE_LABEL_ASSIGNMENTS = [
  ...GAZE_CATEGORIES,
  'multiple',
] as const satisfies readonly GazeLabelAssignment[];

/** שיוכים אפשריים לתווית AOI של ייצוא מקורי. */
export const PUPIL_LABEL_ASSIGNMENTS = [
  'print',
  'illustration',
  'other_print',
  'other_page',
  'unknown',
  'not_used',
] as const satisfies readonly PupilLabelAssignment[];

export const ON_REFERENCE_ASSIGNMENTS = ['yes', 'no', 'missing'] as const satisfies readonly OnReferenceAssignment[];

/** תוויות שמסמנות AOI: אינן יכולות להופיע בקיבוע שאינו על תמונת הייחוס. */
const AOI_CATEGORIES: ReadonlySet<GazeLabelAssignment> = new Set(['print', 'illustration', 'other_print']);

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
    pupilLabelAssignments: {},
  };
}

export function createSectionReview(): GazeSectionReview {
  return {
    status: 'pending',
    referenceImageId: null,
    aoiVersion: '',
    reviewerCode: null,
    approvedFingerprint: null,
    rejectionReason: null,
    persisted: null,
  };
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
  | { status: 'duplicate_of_export' }
  | { status: 'unreadable'; issue: GazeReadIssue }
  | { status: 'too_many_files' };

/**
 * מוסיף קובץ לרשימה. קובץ שתוכנו זהה (אותו גיבוב) לקובץ שכבר נבחר – מכל סוג – הוא ייבוא
 * כפול: הוא אינו נוסף, והמשתמש/ת מקבל/ת הודעה. קובץ שלא נקרא אינו נוסף.
 */
export function addGazeFile(
  files: readonly GazeSourceFile[],
  candidate: GazeSourceFile,
  exportShas: ReadonlySet<string> = new Set(),
): AddGazeFileOutcome {
  if (candidate.readIssue !== null || candidate.table === null) {
    return { status: 'unreadable', issue: candidate.readIssue ?? 'read_failed' };
  }
  const duplicate = files.find((file) => file.sha256 === candidate.sha256);
  if (duplicate !== undefined) return { status: 'duplicate_file', duplicateOf: duplicate };
  // אותו תוכן כבר נקרא כקובץ של ייצוא מקורי.
  if (exportShas.has(candidate.sha256)) return { status: 'duplicate_of_export' };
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

interface MetricsRecord {
  fileSha: string;
  line: number;
  logicalKey: string | null;
  labelValue: string;
  totalMs: number | null;
  invalid: boolean;
}

function cellAt(row: readonly string[], index: number | undefined): string | null {
  if (index === undefined) return null;
  return row[index] ?? '';
}

/**
 * הקטגוריה של קיבוע לפי שיוך התווית ושיוך עמודת "על תמונת הייחוס" (אם מופתה). כשהעמודה
 * מופתה היא קובעת אם הקיבוע לא מופה או מחוץ לספר, והתווית קובעת רק בקיבוע שעל הספר.
 * תווית של AOI (טקסט, איור, טקסט אחר) בקיבוע שאינו על תמונת הייחוס, ותווית "מחוץ לספר"
 * או "ללא מיפוי" בקיבוע שעל תמונת הייחוס – סתירה.
 */
export function categorizeFixation(
  label: GazeLabelAssignment,
  onReference: OnReferenceAssignment | null,
): { category: GazeCategory } | { quarantine: FixationQuarantineReason } {
  if (label === 'multiple') return { quarantine: 'multiple_labels' };
  if (onReference === null) return { category: label };
  switch (onReference) {
    case 'yes':
      return label === 'off_book' || label === 'mapping_missing'
        ? { quarantine: 'label_conflicts_with_mapping' }
        : { category: label };
    case 'no':
      return AOI_CATEGORIES.has(label) ? { quarantine: 'label_conflicts_with_mapping' } : { category: 'off_book' };
    case 'missing':
      return AOI_CATEGORIES.has(label) ? { quarantine: 'label_conflicts_with_mapping' } : { category: 'mapping_missing' };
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
    // זמן ההתחלה נקרא במדויק לננושניות, בלי לעבור דרך `number`.
    const startValue =
      startCell === null || settings.startUnit === null ? null : decimalToNs(startCell, settings.startUnit);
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
    const endNs = startValue === null || durationMs === null ? null : startValue + msToNs(durationMs);
    return {
      origin: 'mapped' as const,
      groupId: null,
      fileSha: file.sha256,
      line: table.lineNumbers[position] ?? position + 2,
      sectionKey: hasKey ? sectionKeyOf(file.sha256, recordingRef, enrichmentId, sectionId) : null,
      logicalKey: hasKey ? mappedLogicalKey(recordingRef, enrichmentId, sectionId) : null,
      recordingRef,
      enrichmentId,
      sectionId,
      fixationId,
      startNs: startValue,
      endNs,
      durationMs,
      labelValue,
      labelIds: [],
      onReferenceValue,
      labelAssignment,
      onBook: category !== null && ON_BOOK_CATEGORIES.has(category),
      // במיפוי הכללי אין עמודת מיקום: אין סיווג מקומי מול AOI.
      referencePoint: null,
      mapping: null,
      fundamentalQuarantine: quarantine,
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
        record.fundamentalQuarantine = reason;
        record.category = null;
        record.onBook = false;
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
      logicalKey: hasKey ? mappedLogicalKey(recordingRef, enrichmentId, sectionId) : null,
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
  /**
   * רמת ההשוואה: `section` – מקטע (מיפוי כללי); `recording` – הקלטה × תווית בתוך תיקיית
   * ההעשרה (ייצוא מקורי, כי בקובץ `aoi_metrics.csv` אין עמודת מקטע).
   */
  level: 'section' | 'recording';
  /**
   * הסכום בצד הנבדק, במילישניות: במיפוי הכללי – קובץ המבטים (כל השורות שמשכן תקין);
   * בייצוא מקורי – קובץ ה-AOI (`aoi_fixations.csv`) של ההקלטה.
   */
  fixationMs: number;
  /** הסכום בקובץ הסיכומים. `null` – אין ערך להשוואה. */
  metricsMs: number | null;
}

/** פרטי הסיווג המקומי של מקטע, לתצוגה ולקובצי האיכות. */
export interface LocalSectionDetail {
  basis: LocalAoiBasis | null;
  /** האימות התקף כעת. `null` – אין, או שהוא מתייחס לתמונה או לייצוא אחרים. */
  verification: GazeCoordinateVerification | null;
  unknownReasons: Partial<Record<LocalUnknownReason, number>>;
}

export interface GazeSectionSummary {
  key: string;
  logicalKey: string;
  origin: 'mapped' | 'pupil';
  /** מקור המדידה שלפיו חושבו הסכומים, ההסגר והטביעות (שלב 18B). */
  measurementSource: AnalysisMeasurementSource;
  /** מקור `local_aoi`: גרסת ה-AOI, האימות והסכומים הנוספים. `null` במקור `pupil_aoi`. */
  local: AnalysisLocalProvenance | null;
  localDetail: LocalSectionDetail | null;
  /** תיקיית ההעשרה של ייצוא מקורי. */
  groupId: string | null;
  groupFolder: string | null;
  fileSha: string;
  fileName: string;
  /**
   * גיבובי קובצי המקור שהמקטע נשען עליהם, לעקיבות: קובץ המבטים במיפוי הכללי; קובץ
   * הקיבועים ו(אם יש) קובץ ה-AOI בייצוא מקורי.
   */
  sourceFileShas: string[];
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
  /**
   * תמונת הייחוס שהמקטע נשען עליה: במיפוי הכללי – מהסקירה של המקטע; בייצוא מקורי –
   * מהשיוך המאושר של תיקיית ההעשרה.
   */
  referenceImageId: string | null;
  /** שורות AOI של המקטע שאין להן קיבוע תואם (ייצוא מקורי). */
  orphanAoiRowCount: number;
  /** גרסת הגדרת ה-AOI של הסקירה. */
  aoiVersion: string;
  /** סיבות ההסגר של שורות המקטע, ייחודיות וממוינות. */
  quarantineReasons: FixationQuarantineReason[];
  /** טביעת הפרשנות הנוכחית של המקטע. */
  fingerprint: string;
  /** גיבובי ערכי התוויות שבמקטע (שלב 14). */
  labelSha256s: string[];
  /** טביעות SHA-256 של ההקשר וההגדרות של המקטע (שלב 14). */
  contextSha256: string;
  configurationSha256: string;
  /** טביעת SHA-256 של שורות המקטע כפי שפורשו. `null` – לא חושבה (מקטע ממתין). */
  dataSha256: string | null;
  /** אישור שמור: החלקים שהשתנו מאז. ריק – האישור תקף או שאינו שמור. */
  outdatedParts: ApprovalPart[];
  /** המקטע אושר, אך הפרשנות השתנתה מאז: האישור אינו תקף עד לאישור מחדש. */
  approvalOutdated: boolean;
  /** המקטע נספר: אושר על הפרשנות הנוכחית, אין בו התנגשות ואין חסם. */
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

/** התאמת הקלטה של ייצוא מקורי להקלטה במחקר. */
export interface PupilRecordingMatch {
  recordingRef: string;
  status: 'matched' | 'not_found' | 'ambiguous';
  child: ChildParticipant | null;
  session: Session | null;
  printedLanguage: PrintedLanguage | null;
  sectionCount: number;
}

/** דוח הייבוא של תיקיית העשרה אחת. */
export interface PupilGroupReport {
  group: PupilExportGroup;
  analysis: PupilGroupAnalysis;
  recordings: PupilRecordingMatch[];
  /** גרסאות תמונת הייחוס בספרייה שתוכנן זהה לתמונה שבייצוא (הצעה בלבד). */
  referenceMatches: GazeReferenceChoice[];
  confirmation: PupilReferenceConfirmation | null;
  /** הגרסה שאושרה, כפי שהיא בספרייה. `null` – לא אושרה, או שאינה קיימת עוד. */
  confirmedChoice: GazeReferenceChoice | null;
  /** שורות הקיבוע בהסגר לפי סיבה. */
  quarantineCounts: { reason: FixationQuarantineReason; count: number }[];
  sectionCount: number;
  countedSectionCount: number;
}

/** ייבוא מקורי שבזיכרון: התיקיות והשיוך המאושר של כל אחת לתמונת ייחוס. */
export interface PupilImportState {
  groups: readonly PupilExportGroup[];
  confirmations: Readonly<Record<string, PupilReferenceConfirmation>>;
}

export const EMPTY_PUPIL_IMPORT: PupilImportState = { groups: [], confirmations: {} };

/** מקור המדידה הפעיל, ואימותי הקואורדינטות לפי מזהה התיקייה (שלב 18B). */
export interface MeasurementState {
  source: AnalysisMeasurementSource;
  verifications: Readonly<Record<string, GazeCoordinateVerification>>;
}

export const PUPIL_MEASUREMENT: MeasurementState = { source: 'pupil_aoi', verifications: {} };

export interface GazeAnalysis {
  measurementSource: AnalysisMeasurementSource;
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
  /** שורות לא תקינות של קובץ הסיכומים. */
  invalidMetricsRowCount: number;
  /** דוח הייבוא של כל תיקיית העשרה של ייצוא מקורי. */
  pupilGroups: PupilGroupReport[];
  /** תוויות ה-AOI של הייצוא המקורי, לשיוך מפורש. */
  pupilLabels: PupilLabelSummary[];
}

function emptyTotals(): Record<GazeCategory, GazeCategoryTotal> {
  return {
    print: { count: 0, ms: 0 },
    illustration: { count: 0, ms: 0 },
    other_print: { count: 0, ms: 0 },
    other_page: { count: 0, ms: 0 },
    off_book: { count: 0, ms: 0 },
    mapping_missing: { count: 0, ms: 0 },
    unknown: { count: 0, ms: 0 },
  };
}

/**
 * מקטעים חופפים: מקטעים שונים של אותה הקלטה שמיפו לספר אותו מבט – אותו מזהה קיבוע, או
 * קיבועים שחופפים בזמן (בננושניות מדויקות). מקטעים שנדחו אינם נבדקים, וכך דחיית אחד
 * מהם פותרת את החפיפה. שני מקטעים בעלי אותו מפתח לוגי בקבצים שונים מסומנים כהרצה חוזרת
 * ולא נבדקים כאן. `isUsable` – הקיבוע אינו בהסגר לפי מקור המדידה.
 */
function findOverlaps(
  records: readonly FixationRecord[],
  activeSections: ReadonlySet<string>,
  isUsable: (record: FixationRecord) => boolean,
): Set<string> {
  const overlapping = new Set<string>();
  const byRecording = new Map<string, FixationRecord[]>();
  for (const record of records) {
    if (record.sectionKey === null || !activeSections.has(record.sectionKey)) continue;
    if (!isUsable(record) || !record.onBook) continue;
    const list = byRecording.get(record.recordingRef) ?? [];
    list.push(record);
    byRecording.set(record.recordingRef, list);
  }
  const differentSections = (a: FixationRecord, b: FixationRecord): boolean =>
    a.sectionKey !== null && b.sectionKey !== null && a.sectionKey !== b.sectionKey && a.logicalKey !== b.logicalKey;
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
      .filter((record) => record.startNs !== null && record.endNs !== null)
      .sort((a, b) => {
        const left = a.startNs ?? 0n;
        const right = b.startNs ?? 0n;
        return left < right ? -1 : left > right ? 1 : 0;
      });
    let open: FixationRecord[] = [];
    for (const record of timed) {
      const start = record.startNs ?? 0n;
      open = open.filter((other) => (other.endNs ?? 0n) > start);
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
  referenceImageId: string | null,
  /** `null` – הגרסה נקבעת מספריית הגירויים (מקור `local_aoi`) ואינה מוזנת ידנית. */
  aoiVersion: string | null,
  origin: 'mapped' | 'pupil',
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
  if (referenceImageId === null) {
    blockers.push(origin === 'pupil' ? 'reference_association_missing' : 'reference_image_missing');
  } else if (recording !== null) {
    const image = dataset.referenceImages.find((entry) => entry.id === referenceImageId);
    const edition =
      image === undefined
        ? undefined
        : listActiveEditions(dataset).find((entry) => entry.id === image.editionId);
    if (edition === undefined || !editionMatchesRecording(dataset, edition, recording)) {
      blockers.push('reference_image_not_matching');
    }
  }
  if (aoiVersion !== null && !AOI_VERSION_PATTERN.test(aoiVersion)) blockers.push('aoi_version_missing');
  return blockers;
}

function sectionFlags(
  dataset: StudyDataset,
  context: RecordingContext,
  referenceImageId: string | null,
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
  if (referenceImageId !== null) {
    const image = dataset.referenceImages.find((entry) => entry.id === referenceImageId);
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
    const result = (status: GazeReconciliationStatus, metricsMs: number | null = null): GazeReconciliation => ({
      status,
      level: 'section',
      fixationMs,
      metricsMs,
    });
    if (!hasMetricsFiles) return result('not_provided');
    if (metrics === undefined || metrics.length === 0) return result('missing_in_metrics');
    if (new Set(metrics.map((row) => row.fileSha)).size > 1 || metrics.some((row) => row.invalid)) {
      return result('ambiguous');
    }
    if (metrics.some((row) => settings.labelAssignments[row.labelValue] === undefined)) {
      return result('label_not_assigned');
    }
    const metricsMs = roundMs(
      metrics.reduce(
        (sum, row) =>
          settings.labelAssignments[row.labelValue] === category && row.totalMs !== null ? sum + row.totalMs : sum,
        0,
      ),
    );
    return result(metricsMs === fixationMs ? 'match' : 'mismatch', metricsMs);
  };
  return { print: build('print'), illustration: build('illustration') };
}

/**
 * השוואה של ייצוא מקורי לקובץ הסיכומים, ברמה היחידה שהקובץ מאפשר: הקלטה × תווית בתוך
 * תיקיית ההעשרה. בכל תווית שמשויכת לקטגוריה מושווים סך המשך ומספר הקיבועים של קובץ
 * ה-AOI לשורה של קובץ הסיכומים. הסכומים אינם מתווספים זה לזה ואינם משנים את החישוב.
 */
function reconcilePupil(
  recordingRef: string,
  group: PupilGroupAnalysis,
  assignments: Readonly<Record<string, PupilLabelAssignment>>,
): { print: GazeReconciliation; illustration: GazeReconciliation } {
  const labelIdsOf = (source: Map<string, unknown>) =>
    [...source.keys()].flatMap((key) => {
      const [ref = '', labelId = ''] = JSON.parse(key) as string[];
      return ref === recordingRef ? [labelId] : [];
    });
  const aoiLabels = labelIdsOf(group.aoiTotals);
  const metricsLabels = labelIdsOf(group.metrics);
  const build = (category: 'print' | 'illustration'): GazeReconciliation => {
    const labels = [...new Set([...aoiLabels, ...metricsLabels])].filter((labelId) => assignments[labelId] === category);
    const fixationMs = roundMs(
      labels.reduce((sum, labelId) => sum + (group.aoiTotals.get(recordingLabelKey(recordingRef, labelId))?.ms ?? 0), 0),
    );
    const result = (status: GazeReconciliationStatus, metricsMs: number | null = null): GazeReconciliation => ({
      status,
      level: 'recording',
      fixationMs,
      metricsMs,
    });
    if (!group.hasMetricsFile) return result('not_provided');
    if (metricsLabels.length === 0) return result('missing_in_metrics');
    if (metricsLabels.some((labelId) => assignments[labelId] === undefined)) return result('label_not_assigned');
    const entries = labels.map((labelId) => ({
      aoi: group.aoiTotals.get(recordingLabelKey(recordingRef, labelId)) ?? { ms: 0, count: 0 },
      metrics: group.metrics.get(recordingLabelKey(recordingRef, labelId)),
    }));
    if (entries.some((entry) => entry.metrics !== undefined && (entry.metrics.rows > 1 || entry.metrics.invalid))) {
      return result('ambiguous');
    }
    if (entries.some((entry) => entry.metrics === undefined && entry.aoi.count > 0)) return result('missing_in_metrics');
    const metricsMs = roundMs(entries.reduce((sum, entry) => sum + (entry.metrics?.ms ?? 0), 0));
    const matches = entries.every(
      (entry) =>
        roundMs(entry.aoi.ms) === roundMs(entry.metrics?.ms ?? 0) && entry.aoi.count === (entry.metrics?.count ?? 0),
    );
    return result(matches ? 'match' : 'mismatch', metricsMs);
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
  if (a.sectionId !== b.sectionId) return a.sectionId < b.sectionId ? -1 : 1;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** רשומות לפי סדר, כטקסט יציב לטביעה. */
function fingerprintRecords(add: (part: string) => void, records: readonly FixationRecord[]) {
  for (const record of [...records].sort((a, b) => a.line - b.line)) {
    add(
      [
        String(record.line),
        record.fixationId,
        record.category ?? '',
        record.quarantine ?? '',
        record.durationMs === null ? '' : String(record.durationMs),
        record.startNs === null ? '' : record.startNs.toString(),
        record.endNs === null ? '' : record.endNs.toString(),
        record.labelValue,
        record.labelIds.join(','),
        record.onReferenceValue ?? '',
      ].join('|'),
    );
  }
}

/**
 * טביעת הפרשנות של מקטע: מה שקובע איך הוא נספר. כוללת את שיוך ההקלטה במחקר (ילד/ה, מפגש,
 * תנאי ושפה), תמונת הייחוס ותוכנה, גרסת ה-AOI, המיפוי והיחידות (במיפוי הכללי), שיוך
 * התוויות, הקבצים, ולכל קיבוע – הקטגוריה, סיבת ההסגר, המשך והזמנים.
 */
function sectionFingerprint(
  dataset: StudyDataset,
  key: string,
  origin: 'mapped' | 'pupil',
  context: RecordingContext,
  referenceImageId: string | null,
  aoiVersion: string,
  settings: GazeImportSettings,
  records: readonly FixationRecord[],
  pupilInfo: PupilSectionInfo | undefined,
): string {
  const print = createFingerprint();
  const add = (part: string) => {
    print.add(part);
  };
  add('gaze-section-fingerprint-1');
  add(origin);
  add(key);
  add(context.recording?.id ?? '');
  add(context.session?.id ?? '');
  add(context.condition?.id ?? '');
  add(context.condition?.printedLanguage ?? '');
  add(context.child?.id ?? '');
  add(referenceImageId ?? '');
  add(dataset.referenceImages.find((image) => image.id === referenceImageId)?.sha256 ?? '');
  add(aoiVersion);
  if (origin === 'mapped') {
    add(settings.durationUnit ?? '');
    add(settings.startUnit ?? '');
    add(JSON.stringify(Object.entries(settings.fixationColumns).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
    const labels = [...new Set(records.map((record) => record.labelValue))].sort();
    add(JSON.stringify(labels.map((label) => [label, settings.labelAssignments[label] ?? null])));
    const references = [...new Set(records.map((record) => record.onReferenceValue ?? ''))].sort();
    add(JSON.stringify(references.map((value) => [value, settings.onReferenceAssignments[value] ?? null])));
  } else {
    add(pupilInfo?.groupId ?? '');
    add((pupilInfo?.fileShas ?? []).join(','));
    const labelIds = [...new Set(records.flatMap((record) => record.labelIds))].sort();
    add(JSON.stringify(labelIds.map((labelId) => [labelId, settings.pupilLabelAssignments[labelId] ?? null])));
  }
  fingerprintRecords(add, records);
  return print.digest();
}

/**
 * ניתוח של תיקייה תלוי בתוכנה ובשיוך התוויות בלבד, ואינו משתנה אחרי שחושב. לכן הוא נשמר
 * כל עוד התיקייה בזיכרון, ואישור של מקטע אינו קורא מחדש מאות אלפי שורות. המפתח חלש:
 * הסרת התיקייה, יציאה והחלפת מחקר משחררות גם את הניתוח.
 */
const groupAnalyses = new WeakMap<
  PupilExportGroup,
  { assignments: GazeImportSettings['pupilLabelAssignments']; analysis: PupilGroupAnalysis }
>();

/** השוואת תוכן: פתיחת ריצה ושמירה בונות אובייקט חדש עם אותם שיוכים. */
function sameAssignments(
  a: GazeImportSettings['pupilLabelAssignments'],
  b: GazeImportSettings['pupilLabelAssignments'],
): boolean {
  const keys = Object.keys(a);
  return a === b || (keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]));
}

function cachedGroupAnalysis(
  group: PupilExportGroup,
  assignments: GazeImportSettings['pupilLabelAssignments'],
): PupilGroupAnalysis {
  const cached = groupAnalyses.get(group);
  if (cached !== undefined && sameAssignments(cached.assignments, assignments)) return cached.analysis;
  const analysis = analyzePupilGroup(group, assignments);
  groupAnalyses.set(group, { assignments, analysis });
  return analysis;
}

/**
 * מנתח את הקבצים שנבחרו לפי המיפוי והסקירות. פונקציה טהורה: אינה משנה את הקבצים,
 * את מערך הנתונים או את הסקירות. מקטע נספר רק כשאושר במפורש על הפרשנות הנוכחית, אין
 * בו התנגשות ואין חסם; כל השאר מוצג עם הסיבה.
 */
export function analyzeGazeImport(
  source: StudyDataset,
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
  reviews: Readonly<Record<string, GazeSectionReview>>,
  pupil: PupilImportState = EMPTY_PUPIL_IMPORT,
  /**
   * ההחלטות השמורות בריצת הניתוח שנבחרה (שלב 14), לפי מפתח המקטע. סקירה מקומית
   * (`reviews`) גוברת עליהן: היא שינוי שעדיין לא נשמר.
   */
  persistedReviews?: (key: string) => GazeSectionReview | undefined,
  /** מקור המדידה. ברירת המחדל – השיוך של Pupil Cloud; המקור לעולם אינו מוחלף מעצמו. */
  measurement: MeasurementState = PUPIL_MEASUREMENT,
): GazeAnalysis {
  const isLocal = measurement.source === 'local_aoi';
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
      for (const record of readFixationRows(file, file.table, resolved.indices, settings)) fixations.push(record);
    } else {
      const resolved = resolveColumns(file.table.headers, settings.metricsColumns, AOI_METRICS_FIELDS);
      if (!resolved.ok) {
        summary.issue = resolved.issue;
        summary.issueField = resolved.field;
        continue;
      }
      for (const row of readMetricsRows(file, file.table, resolved.indices, settings)) metrics.push(row);
    }
  }

  quarantineRepeatedFixations(fixations);

  // ייצוא מקורי: כל תיקיית העשרה מנותחת בנפרד, והשורות מצטרפות לאותו מסלול.
  const pupilAnalyses = pupil.groups.map((group) => cachedGroupAnalysis(group, settings.pupilLabelAssignments));
  const pupilSectionInfo = new Map<string, PupilSectionInfo>();
  const pupilAnalysisById = new Map<string, PupilGroupAnalysis>();
  for (const analysis of pupilAnalyses) {
    pupilAnalysisById.set(analysis.groupId, analysis);
    // לא `push(...records)`: קובץ של יותר מכ-120,000 קיבועים חורג ממחסנית הקריאות.
    for (const record of analysis.records) fixations.push(record);
    for (const [key, info] of analysis.sections) pupilSectionInfo.set(key, info);
  }
  const groupById = new Map(pupil.groups.map((group) => [group.id, group]));

  // מקטעים לפי סדר ההופעה בקבצים.
  const sectionRecords = new Map<string, FixationRecord[]>();
  for (const record of fixations) {
    if (record.sectionKey === null) continue;
    const list = sectionRecords.get(record.sectionKey) ?? [];
    list.push(record);
    sectionRecords.set(record.sectionKey, list);
  }
  const fileNames = new Map(files.map((file) => [file.sha256, file.displayName]));
  for (const group of pupil.groups) {
    for (const file of group.files) if (file.sha256 !== null) fileNames.set(file.sha256, file.path);
  }
  const reviewOf = (key: string) => reviews[key] ?? persistedReviews?.(key) ?? createSectionReview();

  const activeSections = new Set<string>();
  const activeByLogicalKey = new Map<string, Set<string>>();
  for (const [key, records] of sectionRecords) {
    const [first] = records;
    if (first?.logicalKey == null) continue;
    if (reviewOf(key).status === 'rejected') continue;
    activeSections.add(key);
    const shas = activeByLogicalKey.get(first.logicalKey) ?? new Set<string>();
    shas.add(first.fileSha);
    activeByLogicalKey.set(first.logicalKey, shas);
  }
  const overlapping = findOverlaps(fixations, activeSections, (record) =>
    isLocal ? record.fundamentalQuarantine === null : record.quarantine === null,
  );

  // התנאים לסיווג מקומי זהים לכל המקטעים של תיקייה, ולכן נבדקים פעם אחת לכל תיקייה.
    const localGroupOf = (groupId: string) => {
    const group = groupById.get(groupId);
    const setup = resolveLocalSetup(
      dataset,
      pupilAnalysisById.get(groupId)?.variant ?? null,
      pupil.confirmations[groupId]?.imageId ?? null,
      group?.referenceImage ?? null,
    );
    const subject = verificationSubjectOf(groupId, setup.image, group?.referenceImage?.sha256 ?? null);
    return {
      setup,
      classifier: classifierOf(setup.set),
      verification: applicableVerification(measurement.verifications[groupId], subject),
      exportImageSha256: group?.referenceImage?.sha256 ?? null,
    };
  };
  const localGroups = new Map(isLocal ? pupil.groups.map((group) => [group.id, localGroupOf(group.id)]) : []);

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
  const contextOf = (recordingRef: string) => {
    let context = contexts.get(recordingRef);
    if (context === undefined) {
      context = resolveRecording(dataset, recordingRef);
      contexts.set(recordingRef, context);
    }
    return context;
  };
  // השיוכים לפי גיבוב הערך, לטביעות ההגדרות (שלב 14).
  const bySha = <V>(source: Readonly<Record<string, V>>) =>
    new Map(Object.entries(source).map(([value, assignment]) => [sha256Text(value), assignment]));
  const labelAssignmentBySha = bySha(settings.labelAssignments);
  const onReferenceAssignmentBySha = bySha(settings.onReferenceAssignments);
  const pupilAssignmentBySha = bySha(settings.pupilLabelAssignments);
  const fixationColumnShas = Object.fromEntries(
    Object.entries(settings.fixationColumns).flatMap(([field, header]) =>
      header === undefined ? [] : [[field, sha256Text(header)]],
    ),
  ) as Partial<Record<FixationField, string>>;
  const sections: GazeSectionSummary[] = [];
  for (const [key, records] of sectionRecords) {
    const [first] = records;
    if (first === undefined) continue;
    const logicalKey = first.logicalKey ?? key;
    const context = contextOf(first.recordingRef);
    const review = reviewOf(key);
    const pupilInfo = first.origin === 'pupil' ? pupilSectionInfo.get(key) : undefined;
    const groupId = pupilInfo?.groupId ?? null;
    const group = groupId === null ? undefined : groupById.get(groupId);
    const confirmation = groupId === null ? undefined : pupil.confirmations[groupId];
    const referenceImageId =
      first.origin === 'pupil' ? (confirmation?.imageId ?? null) : review.referenceImageId;

    const localGroup = groupId === null ? undefined : localGroups.get(groupId);
    const localFixations = new Map<FixationRecord, LocalFixation>();
    const localOf = (record: FixationRecord): LocalFixation => {
      let local = localFixations.get(record);
      if (local === undefined) {
        local = classifyLocally(record, localGroup?.classifier ?? null);
        localFixations.set(record, local);
      }
      return local;
    };
    const totals = emptyTotals();
    const localTotals = { ignore: { count: 0, ms: 0 }, outside_all_aois: { count: 0, ms: 0 } };
    const unknownReasons: Partial<Record<LocalUnknownReason, number>> = {};
    let quarantinedRowCount = 0;
    for (const record of records) {
      if (isLocal) {
        const { category, unknownReason } = localOf(record);
        if (category === null || record.durationMs === null) {
          quarantinedRowCount += 1;
          continue;
        }
        const total =
          category === 'ignore' || category === 'outside_all_aois' ? localTotals[category] : totals[category];
        total.count += 1;
        total.ms += record.durationMs;
        if (unknownReason !== null) unknownReasons[unknownReason] = (unknownReasons[unknownReason] ?? 0) + 1;
        continue;
      }
      if (record.quarantine !== null || record.category === null || record.durationMs === null) {
        quarantinedRowCount += 1;
        continue;
      }
      totals[record.category].count += 1;
      totals[record.category].ms += record.durationMs;
    }
    for (const category of GAZE_CATEGORIES) totals[category].ms = roundMs(totals[category].ms);
    for (const total of Object.values(localTotals)) total.ms = roundMs(total.ms);
    const localAoi = localGroup?.setup.approved ?? null;
    const local: AnalysisLocalProvenance | null = isLocal
      ? {
          aoi: localAoi === null ? null : aoiReferenceOf(localAoi),
          verificationId: localGroup?.verification?.recordId ?? null,
          algorithm: LOCAL_CLASSIFICATION_ALGORITHM,
          ignore: localTotals.ignore,
          outsideAllAois: localTotals.outside_all_aois,
        }
      : null;

    const conflicts: GazeSectionConflict[] = [];
    if (review.status !== 'rejected') {
      if ((activeByLogicalKey.get(logicalKey)?.size ?? 0) > 1) conflicts.push('repeated_run');
      if (overlapping.has(key)) conflicts.push('overlapping_sections');
      // בעיה בקובץ ה-AOI של Pupil אינה פוסלת מדידה מקומית, שאינה נשענת עליו.
      if (!isLocal && (pupilInfo?.orphanAoiRowCount ?? 0) > 0) conflicts.push('unverified_join');
      const inconsistent = isLocal ? pupilInfo?.fixationIdentifiersInconsistent : pupilInfo?.inconsistentIdentifiers;
      if (inconsistent === true) conflicts.push('inconsistent_identifiers');
    }
    const blockers = sectionBlockers(dataset, context, referenceImageId, isLocal ? null : review.aoiVersion, first.origin);
    if (isLocal) {
      if (localGroup === undefined) blockers.push('not_native_export');
      else {
        for (const blocker of localGroup.setup.blockers) {
          // השיוך החסר כבר מדווח כ-`reference_association_missing`.
          if (blocker !== 'reference_not_confirmed') blockers.push(blocker);
        }
        if (localGroup.verification === null) blockers.push('coordinates_not_verified');
      }
    }
    const flags = sectionFlags(dataset, context, referenceImageId);
    if (quarantinedRowCount > 0) flags.push('rows_quarantined');
    if (totals.unknown.count > 0) flags.push('unknown_gaze');
    if (first.origin === 'pupil' && referenceImageId !== null && group?.referenceImage != null) {
      const image: ReferenceImage | undefined = dataset.referenceImages.find((entry) => entry.id === referenceImageId);
      if (image !== undefined && image.sha256 !== group.referenceImage.sha256) flags.push('reference_hash_differs');
    }
    const pupilAnalysis = groupId === null ? undefined : pupilAnalysisById.get(groupId);
    const reconciliation =
      pupilAnalysis === undefined
        ? reconcile(records, metricsByKey.get(logicalKey), hasMetricsFiles, settings)
        : reconcilePupil(first.recordingRef, pupilAnalysis, settings.pupilLabelAssignments);
    const statuses = [reconciliation.print.status, reconciliation.illustration.status];
    // קובץ הסיכומים מתאר את ה-AOI של Pupil Cloud, ואינו בודק מדידה מקומית.
    if (!isLocal && statuses.includes('mismatch')) flags.push('reconciliation_mismatch');
    if (!isLocal && statuses.some((status) => status === 'missing_in_metrics' || status === 'ambiguous' || status === 'label_not_assigned')) {
      flags.push('reconciliation_incomplete');
    }

    const pupilFingerprint = () => sectionFingerprint(
      dataset,
      key,
      first.origin,
      context,
      referenceImageId,
      review.aoiVersion,
      settings,
      records,
      pupilInfo,
    );
    const labelSha256s = isLocal ? [] : sectionLabelSha256s(first.origin, records);
    const referenceImage =
      referenceImageId === null ? undefined : dataset.referenceImages.find((image) => image.id === referenceImageId);
    const localContextSha256 = localContextDigest({
      recordingId: context.recording?.id ?? null,
      sessionId: context.session?.id ?? null,
      conditionId: context.condition?.id ?? null,
      printedLanguage: context.condition?.printedLanguage ?? null,
      childId: context.child?.id ?? null,
      classificationStatus: context.recording?.classificationStatus ?? null,
      observedPrintedLanguage: context.recording?.observedPrintedLanguage ?? null,
      referenceImageId,
      referenceImageSha256: referenceImage?.sha256 ?? null,
      verification: localGroup?.verification ?? null,
    });
    const contextSha256 = isLocal ? localContextSha256 : contextDigest({
      origin: first.origin,
      recordingId: context.recording?.id ?? null,
      sessionId: context.session?.id ?? null,
      conditionId: context.condition?.id ?? null,
      printedLanguage: context.condition?.printedLanguage ?? null,
      childId: context.child?.id ?? null,
      classificationStatus: context.recording?.classificationStatus ?? null,
      observedPrintedLanguage: context.recording?.observedPrintedLanguage ?? null,
      referenceImageId,
      referenceImageSha256: referenceImage?.sha256 ?? null,
      aoiVersion: review.aoiVersion,
    });
    const sourceFileShas =
      isLocal && localGroup !== undefined
        ? [first.fileSha, ...(localGroup.exportImageSha256 === null ? [] : [localGroup.exportImageSha256])]
        : (pupilInfo?.fileShas ?? [first.fileSha]);
    const configurationSha256 = isLocal
      ? localConfigurationDigest({ groupSha256: groupId, fileSha256s: sourceFileShas, aoi: local?.aoi ?? null })
      : first.origin === 'pupil'
        ? pupilConfigurationDigest({
            groupSha256: groupId ?? '',
            fileSha256s: sourceFileShas,
            labelSha256s,
            assignmentOf: (sha) => pupilAssignmentBySha.get(sha) ?? null,
          })
        : genericConfigurationDigest({
            durationUnit: settings.durationUnit,
            startUnit: settings.startUnit,
            fixationColumnShas: fixationColumnShas,
            labelSha256s,
            aoiAssignmentOf: (sha) => labelAssignmentBySha.get(sha) ?? null,
            onReferenceAssignmentOf: (sha) => onReferenceAssignmentBySha.get(sha) ?? null,
          });
    // הטביעה של מקטע מקומי היא שלוש הטביעות שלו, ולכן אישור שניתן במקור אחר לעולם אינו תקף.
    const localDataSha256 = isLocal ? localDataDigest(key, sourceFileShas, records, localOf) : null;
    const fingerprint =
      localDataSha256 === null
        ? pupilFingerprint()
        : JSON.stringify(['local_aoi', contextSha256, configurationSha256, localDataSha256]);
    const dataSha256 =
      localDataSha256 ??
      (review.status === 'pending' ? null : dataDigest(first.origin, key, sourceFileShas, records));
    let outdatedParts: ApprovalPart[] = [];
    let approvalOutdated: boolean;
    if (review.status === 'approved' && review.persisted !== null) {
      outdatedParts = changedParts(review.persisted, { contextSha256, configurationSha256, dataSha256, totals });
      const savedLocal = review.persisted.local;
      const sameLocalTotals = savedLocal === null || local === null ? savedLocal === local : localTotalsEqual(savedLocal, local);
      if (!sameLocalTotals && !outdatedParts.includes('totals')) outdatedParts.push('totals');
      approvalOutdated = outdatedParts.length > 0;
    } else {
      approvalOutdated = review.status === 'approved' && review.approvedFingerprint !== fingerprint;
    }
    const quarantineReasons = [
      ...new Set(
        records.flatMap((record) => {
          const reason = quarantineReasonOf(measurement.source, record);
          return reason === null ? [] : [reason];
        }),
      ),
    ].sort();
    sections.push({
      key,
      logicalKey,
      origin: first.origin,
      measurementSource: measurement.source,
      local,
      localDetail: isLocal
        ? { basis: localGroup?.setup.basis ?? null, verification: localGroup?.verification ?? null, unknownReasons }
        : null,
      groupId,
      groupFolder: group?.folder ?? null,
      fileSha: first.fileSha,
      fileName: fileNames.get(first.fileSha) ?? '',
      sourceFileShas,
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
      referenceImageId,
      orphanAoiRowCount: pupilInfo?.orphanAoiRowCount ?? 0,
      aoiVersion: local === null ? review.aoiVersion : localAoiLabel(local.aoi),
      quarantineReasons,
      fingerprint,
      labelSha256s,
      contextSha256,
      configurationSha256,
      dataSha256,
      outdatedParts,
      approvalOutdated,
      counted:
        review.status === 'approved' && !approvalOutdated && conflicts.length === 0 && blockers.length === 0,
    });
  }
  sections.sort(compareSections);

  const pupilGroups: PupilGroupReport[] = pupil.groups.flatMap((group) => {
    const analysis = pupilAnalysisById.get(group.id);
    if (analysis === undefined) return [];
    const groupSections = sections.filter((section) => section.groupId === group.id);
    const refs = [...new Set(analysis.records.map((record) => record.recordingRef).filter((ref) => ref !== ''))];
    const recordings = refs.map((recordingRef): PupilRecordingMatch => {
      const context = contextOf(recordingRef);
      return {
        recordingRef,
        status: context.recording !== null ? 'matched' : context.ambiguous ? 'ambiguous' : 'not_found',
        child: context.child,
        session: context.session,
        printedLanguage: context.condition?.printedLanguage ?? null,
        sectionCount: groupSections.filter((section) => section.recordingRef === recordingRef).length,
      };
    });
    const counts = new Map<FixationQuarantineReason, number>();
    for (const record of analysis.records) {
      const reason = quarantineReasonOf(measurement.source, record);
      if (reason !== null) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    const confirmation = pupil.confirmations[group.id] ?? null;
    const choices = listAllReferenceChoices(dataset);
    return [
      {
        group,
        analysis,
        recordings,
        referenceMatches:
          group.referenceImage === null ? [] : findReferenceMatches(dataset, group.referenceImage.sha256),
        confirmation,
        confirmedChoice:
          confirmation === null ? null : (choices.find((choice) => choice.imageId === confirmation.imageId) ?? null),
        quarantineCounts: [...counts.entries()].map(([reason, count]) => ({ reason, count })),
        sectionCount: groupSections.length,
        countedSectionCount: groupSections.filter((section) => section.counted).length,
      },
    ];
  });

  const fixationLogicalKeys = new Set(sections.map((section) => section.logicalKey));
  const { labelValues, onReferenceValues } = collectGazeValues(files, settings);
  return {
    measurementSource: measurement.source,
    files: fileSummaries,
    gaps,
    labelValues,
    onReferenceValues,
    fixations,
    sections,
    metricsOnlySectionCount: [...metricsByKey.keys()].filter((key) => !fixationLogicalKeys.has(key)).length,
    invalidMetricsRowCount,
    pupilGroups,
    pupilLabels: listPupilLabels(pupilAnalyses),
  };
}

/** סיבת ההסגר של קיבוע לפי מקור המדידה: במדידה מקומית תוויות של Pupil Cloud אינן פוסלות. */
export function quarantineReasonOf(
  source: AnalysisMeasurementSource,
  record: FixationRecord,
): FixationQuarantineReason | null {
  return source === 'local_aoi' ? record.fundamentalQuarantine : record.quarantine;
}

/** שורות הקיבוע שהוכנסו להסגר, לפי סדר הקבצים והשורות. */
export function listQuarantinedFixations(analysis: GazeAnalysis): FixationRecord[] {
  return analysis.fixations.filter((record) => quarantineReasonOf(analysis.measurementSource, record) !== null);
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

/** כל גרסאות תמונות הייחוס של המהדורות הפעילות (לבחירה ידנית של שיוך תיקיית העשרה). */
export function listAllReferenceChoices(dataset: StudyDataset): GazeReferenceChoice[] {
  return listActiveEditions(dataset).flatMap((edition) =>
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

/**
 * גרסאות תמונת הייחוס בספרייה שתוכנן זהה (גיבוב SHA-256) לתמונה שבייצוא. התאמה היא הצעה
 * בלבד ודורשת אישור מפורש; היעדר התאמה אינו מוכיח דבר, כי Pupil Cloud עשוי לקודד מחדש.
 */
export function findReferenceMatches(dataset: StudyDataset, sha256: string): GazeReferenceChoice[] {
  const ids = new Set(dataset.referenceImages.filter((image) => image.sha256 === sha256).map((image) => image.id));
  return listAllReferenceChoices(dataset).filter((choice) => ids.has(choice.imageId));
}
