import type { ObservationExportScope, StudyDataset } from '../models';
import {
  analysisIdOf,
  DICTIONARY_HEADERS,
  recordingKeyFor,
  referenceCode,
  type AnalysisExportTable,
  type DictionaryEntry,
} from './analysisExports';
import type { SavedSection } from './analysisRuns';
import { AOI_METRICS_HEADERS, aoiMetricCells, buildAoiMetrics } from './aoiMetrics';
import type { CsvCell } from './csv';
import { orderedColumns, sessionCodeOf, type FixationColumnId, type RecordingStarts } from './fixationColumns';
import { isIncluded, observationFlags, type FixationObservation, type ObservationContext } from './fixationDataset';
import type { FixationReconciliation } from './fixationReconciliation';
import { countActiveFilters, filterObservations, type FixationFilters } from './fixationQuery';
import { OBSERVATION_DICTIONARY } from './observationDictionary';
import type { RawSamples } from './rawEyeTracking';
import { buildRecordingQuality, RECORDING_QUALITY_HEADERS, recordingQualityCells } from './recordingQuality';
import { sha256Text } from '../utils/sha256';

/*
 * קובצי הייצוא ברמת התצפית (שלב 18E). שלושה תכנים, שלעולם אינם מתערבבים באותו ייצוא:
 *  - `approved` – כל התצפיות של המקטעים שנספרו בניתוח, אחרי התאמה מלאה לסכומים המאושרים.
 *  - `exploratory` – התצפיות שעברו את הסינון שעל המסך. שם הקובץ מתחיל ב-Exploratory.
 *  - `quality_control` – תצפיות שאינן נכללות או שיש עליהן דגל.
 * כל שורת תצפית נושאת את התוכן שלה בעמודה `export_scope`.
 */

export type ExportSelection = { kind: 'all' } | { kind: 'participants' | 'recordings'; values: readonly string[] };

export const FIXATIONS_FILENAMES: Record<ObservationExportScope, string> = {
  approved: 'Fixations.csv',
  exploratory: 'Exploratory_Fixations.csv',
  quality_control: 'Quality_Control_Fixations.csv',
};
export const OBSERVATION_DICTIONARY_FILENAME = 'Fixation_Data_Dictionary.csv';
export const RAW_FIXATIONS_FILENAME = 'Exploratory_Raw_Fixations.csv';

/** עמודות שנכללות תמיד: בלעדיהן אי אפשר לזהות שורה או להבחין בין סוגי הייצוא. */
export const REQUIRED_EXPORT_COLUMNS: readonly FixationColumnId[] = [
  'observation_id',
  'analysis_participant_id',
  'recording_id',
  'fixation_id',
  'included_in_pa',
];

export type ObservationExportBlocker = 'integrity_conflict' | 'nothing_selected' | 'not_reconciled' | 'files_missing' | 'nothing_counted';

export interface ObservationExportInput {
  dataset: StudyDataset;
  scope: ObservationExportScope;
  observations: readonly FixationObservation[];
  saved: readonly SavedSection[] | null;
  reconciliation: FixationReconciliation;
  /** הסינון שעל המסך. נוגע לתוכן החקרני בלבד. */
  filters: FixationFilters;
  selection: ExportSelection;
  columns: readonly FixationColumnId[];
  starts: RecordingStarts;
  /** הקיבועים הגולמיים הפתוחים, כשביקשו לצרף אותם לייצוא חקרני. */
  raw: RawSamples | null;
}

function inSelection(context: ObservationContext, selection: ExportSelection): boolean {
  if (selection.kind === 'all') return true;
  const value = selection.kind === 'participants' ? context.participantCode : context.recordingKey;
  return value !== null && selection.values.includes(value);
}

export function selectExportRows(
  input: Pick<ObservationExportInput, 'scope' | 'observations' | 'filters' | 'selection'>,
): readonly FixationObservation[] {
  const { scope, observations, filters, selection } = input;
  const base = scope === 'exploratory' ? filterObservations(observations, filters) : observations;
  return base.filter(
    (entry) =>
      inSelection(entry.context, selection) &&
      (scope !== 'approved' || entry.context.countedInAnalysis) &&
      (scope !== 'quality_control' || !isIncluded(entry) || observationFlags(entry).length > 0),
  );
}

/** מדוע אי אפשר לייצא כעת. ייצוא מאושר נחסם גם על פער וגם על קבצים שאינם פתוחים. */
export function exportBlockerOf(
  scope: ObservationExportScope,
  rowCount: number,
  reconciliation: FixationReconciliation,
  /** יש סתירה מהותית פתוחה בנתונים שנספרים (שלב 21B). */
  hasOpenConflict = false,
): ObservationExportBlocker | null {
  if (scope === 'approved') {
    if (hasOpenConflict) return 'integrity_conflict';
    if (reconciliation.status === 'discrepancy') return 'not_reconciled';
    if (reconciliation.status === 'incomplete') return 'files_missing';
    if (reconciliation.status === 'nothing_counted') return 'nothing_counted';
  }
  return rowCount === 0 ? 'nothing_selected' : null;
}

/** שמות השדות שסוננו, למניפסט. ערך החיפוש החופשי אינו נכתב. */
export function filteredFields(filters: FixationFilters): string[] {
  if (countActiveFilters(filters) === 0) return [];
  const active = Object.entries(filters).filter(([key, value]) => {
    if (key === 'inclusion') return value !== 'all';
    if (Array.isArray(value)) return value.length > 0;
    return value !== null && value !== '';
  });
  return active.map(([key]) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)).sort();
}

export const PROVENANCE_FILENAME = 'Measurement_Provenance.csv';
export const PROVENANCE_HEADERS = [
  'analysis_participant_id',
  'session_id',
  'recording_id',
  'enrichment_id',
  'section_id',
  'printed_language',
  'reference_image_id',
  'selected_measurement_source',
  'aoi_version',
  'aoi_geometry_sha256',
  'classification_algorithm_version',
  'coordinate_verification',
  'source_file_hash',
  'section_status',
  'counted_from',
  'included_print_ms',
  'included_illustration_ms',
  'analysis_run_id',
] as const;

/** שורה לכל מקטע: מקורו, גרסת ה-AOI והאלגוריתם, ומה שנספר ממנו. */
function provenanceRows(input: ObservationExportInput): CsvCell[][] {
  const { dataset, observations, saved, selection, scope } = input;
  const contexts = new Map<ObservationContext, FixationObservation>();
  for (const entry of observations) if (!contexts.has(entry.context)) contexts.set(entry.context, entry);
  const rows: CsvCell[][] = [];
  for (const [context, first] of contexts) {
    if (!inSelection(context, selection) || (scope === 'approved' && !context.countedInAnalysis)) continue;
    const { section } = context;
    rows.push([
      context.analysisParticipantId,
      sessionCodeOf(context),
      context.recordingKey,
      context.enrichmentCode,
      context.sectionCode,
      context.printedLanguage,
      context.referenceCode,
      context.measurementSource,
      context.aoiVersion,
      section?.local?.aoi?.geometrySha256 ?? null,
      context.algorithm,
      context.coordinatesVerified ? 'verified' : 'not_verified',
      section === null ? first.record.fileSha : section.sourceFileShas.join(';'),
      context.countedInAnalysis ? 'counted' : (context.sectionReason ?? 'not_counted'),
      context.countedInAnalysis ? 'files' : null,
      context.countedInAnalysis ? (section?.totals.print.ms ?? null) : null,
      context.countedInAnalysis ? (section?.totals.illustration.ms ?? null) : null,
      context.analysisRunCode,
    ]);
  }
  // מקטעים ששמורים בריצה בלי הקבצים: רשומים, ואין מהם תצפיות. רק מחוץ לייצוא מאושר.
  for (const entry of scope === 'approved' ? [] : (saved ?? [])) {
    const { countable } = entry;
    if (entry.loaded !== null || countable?.recording == null || countable.child === null) continue;
    const recordingKey = recordingKeyFor(dataset, countable.recording);
    const code = countable.child.code;
    if (selection.kind !== 'all' && !selection.values.includes(selection.kind === 'participants' ? code : (recordingKey ?? ''))) continue;
    rows.push([
      analysisIdOf(code),
      countable.session === null ? null : `${code}-S${String(countable.session.sequence)}`,
      recordingKey,
      entry.review.groupSha256 === null ? null : `E_${entry.review.groupSha256.slice(0, 12)}`,
      `S_${sha256Text(countable.key).slice(0, 12)}`,
      countable.printedLanguage,
      referenceCode(dataset, countable.referenceImageId),
      countable.measurementSource,
      countable.aoiVersion === '' ? null : countable.aoiVersion,
      countable.local?.aoi?.geometrySha256 ?? null,
      countable.local?.algorithm ?? null,
      null,
      countable.sourceFileShas.join(';'),
      'source_files_not_open',
      'stored_totals',
      countable.totals.print.ms,
      countable.totals.illustration.ms,
      null,
    ]);
  }
  return rows;
}

const RAW_HEADERS = [
  'export_scope',
  'analysis_participant_id',
  'recording_id',
  'fixation_id',
  'start_timestamp_ns',
  'end_timestamp_ns',
  'duration_ms',
  'recording_relative_start_ms',
  'scene_x_px',
  'scene_y_px',
  'source_file_hash',
] as const;

const finite = (value: number | undefined): number | null => (value === undefined || !Number.isFinite(value) ? null : value);

/** הקיבועים הגולמיים, בקואורדינטות של מצלמת הסצנה, בקובץ נפרד מהתצפיות הממופות. */
function rawTable(raw: RawSamples, starts: RecordingStarts): AnalysisExportTable {
  const begin = starts.get(raw.recordingRef) ?? null;
  return {
    filename: RAW_FIXATIONS_FILENAME,
    headers: RAW_HEADERS,
    rows: Array.from({ length: raw.count }, (_, index): CsvCell[] => {
      const start = raw.startNs[index] ?? 0n;
      return [
        'exploratory',
        raw.participantCode === null ? null : analysisIdOf(raw.participantCode),
        raw.recordingKey,
        raw.fixationIds[index] ?? null,
        start.toString(),
        raw.endNs?.[index]?.toString() ?? null,
        finite(raw.durationMs?.[index]),
        begin === null ? null : Number(start - begin) / 1e6,
        finite(raw.sceneX[index]),
        finite(raw.sceneY[index]),
        raw.sha256,
      ];
    }),
  };
}

/** העמודות בפועל: אלה שנבחרו, ואלה שנכללות תמיד. */
export function exportColumns(selected: readonly FixationColumnId[]) {
  return orderedColumns([...new Set([...REQUIRED_EXPORT_COLUMNS, ...selected])]);
}

export function fixationTable(
  scope: ObservationExportScope,
  rows: readonly FixationObservation[],
  columns: readonly FixationColumnId[],
  starts: RecordingStarts,
): AnalysisExportTable {
  const list = exportColumns(columns);
  return {
    filename: FIXATIONS_FILENAMES[scope],
    headers: ['export_scope', ...list.map((column) => column.id)],
    rows: rows.map((entry) => [scope, ...list.map((column) => column.value(entry, starts))]),
  };
}

function dictionaryTable(tables: readonly AnalysisExportTable[]): AnalysisExportTable {
  const rows = OBSERVATION_DICTIONARY.flatMap((entry: DictionaryEntry): CsvCell[][] => {
    const files = tables.filter((table) => table.headers.includes(entry.variable)).map((table) => table.filename);
    return files.length === 0
      ? []
      : [[entry.variable, files.join(';'), entry.label, entry.labelHe, entry.unit, entry.type, entry.allowedValues, entry.missing, entry.source]];
  });
  return { filename: OBSERVATION_DICTIONARY_FILENAME, headers: DICTIONARY_HEADERS, rows };
}

/** כל הקבצים של ייצוא אחד. `rows` – התוצאה של `selectExportRows`. */
export function buildObservationTables(input: ObservationExportInput, rows: readonly FixationObservation[]): AnalysisExportTable[] {
  const { scope, dataset, saved, selection } = input;
  const tables = [fixationTable(scope, rows, input.columns, input.starts)];
  if (scope !== 'quality_control') {
    tables.push({
      filename: scope === 'approved' ? 'AOI_Metrics.csv' : 'Exploratory_AOI_Metrics.csv',
      headers: ['export_scope', ...AOI_METRICS_HEADERS],
      rows: buildAoiMetrics(rows).map((row) => [scope, ...aoiMetricCells(row)]),
    });
  }
  if (scope !== 'exploratory') {
    const inScope = input.observations.filter((entry) => inSelection(entry.context, selection));
    tables.push(
      {
        filename: 'Recording_Quality.csv',
        headers: RECORDING_QUALITY_HEADERS,
        rows: buildRecordingQuality(dataset, inScope, selection.kind === 'all' ? saved : null).map(recordingQualityCells),
      },
      { filename: PROVENANCE_FILENAME, headers: PROVENANCE_HEADERS, rows: provenanceRows(input) },
    );
  }
  if (scope === 'exploratory' && input.raw?.kind === 'raw_fixations') tables.push(rawTable(input.raw, input.starts));
  return [...tables, dictionaryTable(tables)];
}
