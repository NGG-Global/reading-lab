import type { CsvCell } from './csv';
import {
  isIncluded,
  mappingStatusOf,
  observationFlags,
  type FixationObservation,
  type ObservationContext,
} from './fixationDataset';
import { LOCAL_GAZE_CATEGORIES } from './localMeasurement';

/*
 * העמודות של מערך התצפיות, במקום אחד: הטבלה בעמוד "נתוני מבט", קובצי הייצוא ומילון
 * הנתונים נבנים מאותה הגדרה, כדי שערך שמוצג וערך שיוצא לא יוכלו להיות שונים.
 */

export type FixationColumnGroup = 'identity' | 'stimulus' | 'time' | 'position' | 'classification' | 'inclusion' | 'provenance';

/** זמן ההתחלה של כל הקלטה, מקובץ האירועים המקורי שלה. הקלטה שאינה כאן – לא ידוע. */
export type RecordingStarts = ReadonlyMap<string, bigint>;
export const NO_RECORDING_STARTS: RecordingStarts = new Map();

interface ColumnDictionary {
  label: string;
  unit: string | null;
  type: string;
  allowedValues: string | null;
  missing: string | null;
  source: string;
}

export interface FixationColumn {
  /** שם המשתנה בקובץ המיוצא. */
  id: FixationColumnId;
  labelHe: string;
  group: FixationColumnGroup;
  /** מוצגת ונבחרת לייצוא כברירת מחדל. */
  isDefault: boolean;
  value: (observation: FixationObservation, starts: RecordingStarts) => CsvCell;
  dictionary: ColumnDictionary;
}

const FIXATION_COLUMN_IDS = [
  'observation_id',
  'analysis_participant_id',
  'session_id',
  'recording_id',
  'condition',
  'presentation_order',
  'counterbalancing_group',
  'book_id',
  'edition_id',
  'printed_language',
  'spread_id',
  'research_spread_number',
  'reference_image_id',
  'enrichment_id',
  'section_id',
  'fixation_id',
  'chronological_order',
  'start_timestamp_ns',
  'end_timestamp_ns',
  'duration_ms',
  'recording_relative_start_ms',
  'reference_x_px',
  'reference_y_px',
  'mapping_status',
  'coordinates_verified',
  'pupil_aoi_category',
  'local_aoi_category',
  'selected_measurement_source',
  'selected_aoi_category',
  'aoi_region_id',
  'aoi_version',
  'classification_algorithm_version',
  'included_in_pa',
  'exclusion_reason',
  'quality_flags',
  'source_file_hash',
  'source_row_number',
  'analysis_run_id',
] as const;

export type FixationColumnId = (typeof FIXATION_COLUMN_IDS)[number];

/** רשימה בתא אחד. נקודה-פסיק, כמו בשאר הקבצים. */
function listCell(values: readonly string[]): string | null {
  return values.length === 0 ? null : values.join(';');
}

/** קואורדינטה כמספר. הטקסט המדויק של הקובץ נשאר ברשומה. */
function coordinate(text: string | undefined): number | null {
  if (text === undefined || text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** מזהה קריא ויציב של תצפית: 12 התווים הראשונים של גיבוב הקובץ ומספר השורה בו. */
export function observationIdOf(observation: Pick<FixationObservation, 'record'>): string {
  return `${observation.record.fileSha.slice(0, 12)}-${String(observation.record.line)}`;
}

export function sessionCodeOf(context: ObservationContext): string | null {
  return context.participantCode === null || context.sessionNumber === null
    ? null
    : `${context.participantCode}-S${String(context.sessionNumber)}`;
}

export function spreadCodeOf(context: ObservationContext): string | null {
  return context.editionCode === null || context.spreadNumber === null
    ? null
    : `${context.editionCode}/spread-${String(context.spreadNumber)}`;
}

/** מילישניות מתחילת ההקלטה. `null` כשאין קובץ אירועים שממנו ידוע זמן ההתחלה. */
export function relativeStartMs(observation: FixationObservation, starts: RecordingStarts): number | null {
  const start = starts.get(observation.record.recordingRef);
  const { startNs } = observation.record;
  return start === undefined || startNs === null ? null : Number(startNs - start) / 1e6;
}

const CATEGORIES = LOCAL_GAZE_CATEGORIES.join(', ');
const NEVER = 'Never missing';
const UNIDENTIFIED = 'The recording of the row is not registered in the study';
const MAPPED_FILE = 'fixations.csv of the enrichment export';

type Definition = Omit<FixationColumn, 'id' | 'isDefault'> & { isDefault?: boolean };

function text(
  label: string,
  source: string,
  options: { missing?: string; allowed?: string; type?: string; unit?: string } = {},
): ColumnDictionary {
  return {
    label,
    unit: options.unit ?? null,
    type: options.type ?? 'nominal text',
    allowedValues: options.allowed ?? null,
    missing: options.missing ?? NEVER,
    source,
  };
}

const DEFINITIONS: Record<FixationColumnId, Definition> = {
  observation_id: {
    labelHe: 'מזהה התצפית',
    group: 'provenance',
    value: (entry) => observationIdOf(entry),
    dictionary: text('Identifier of the observation: one row of one source file', 'First 12 characters of source_file_hash and source_row_number'),
  },
  analysis_participant_id: {
    labelHe: 'נבדק/ת',
    group: 'identity',
    isDefault: true,
    value: (entry) => entry.context.analysisParticipantId,
    dictionary: text('Participant identifier that no program can read as a number', 'P_ followed by the participant code', { missing: UNIDENTIFIED }),
  },
  session_id: {
    labelHe: 'מפגש',
    group: 'identity',
    value: (entry) => sessionCodeOf(entry.context),
    dictionary: text('Session key: participant code and session number', 'Session record of the study', { missing: UNIDENTIFIED }),
  },
  recording_id: {
    labelHe: 'הקלטה',
    group: 'identity',
    isDefault: true,
    value: (entry) => entry.context.recordingKey,
    dictionary: text('Readable recording key, identical to recording_key in Recording_Metrics.csv', 'Participant code, session number, language and clip number; not a Pupil Cloud identifier', { missing: UNIDENTIFIED }),
  },
  condition: {
    labelHe: 'תנאי',
    group: 'stimulus',
    value: (entry) => entry.context.conditionType,
    dictionary: text('Experimental condition of the recording', 'Classification of the recording', { allowed: 'fictional_script, hebrew, english', missing: 'The recording is not classified to a condition' }),
  },
  presentation_order: {
    labelHe: 'מקום בסדר ההצגה',
    group: 'stimulus',
    value: (entry) => entry.context.presentationOrder,
    dictionary: text('Position of the condition in the session', 'Condition record of the study', { type: 'ordinal', allowed: '1-3', missing: 'Unknown order' }),
  },
  counterbalancing_group: {
    labelHe: 'סדר ספרים',
    group: 'stimulus',
    value: (entry) => entry.context.counterbalancingOrder,
    dictionary: text('Assigned book order', 'Session record of the study', { allowed: 'A, B, C, D', missing: 'Not assigned' }),
  },
  book_id: {
    labelHe: 'ספר',
    group: 'stimulus',
    isDefault: true,
    value: (entry) => entry.context.storyId,
    dictionary: text('Story identity, independent of the printed language', 'Condition record of the study', { missing: 'The recording is not classified to a condition' }),
  },
  edition_id: {
    labelHe: 'מהדורה',
    group: 'stimulus',
    value: (entry) => entry.context.editionCode,
    dictionary: text('Edition code of the printed book', 'Stimulus library', { missing: 'No confirmed reference image' }),
  },
  printed_language: {
    labelHe: 'שפת הדפוס',
    group: 'stimulus',
    isDefault: true,
    value: (entry) => entry.context.printedLanguage,
    dictionary: text('Printed language of the book', 'Condition record of the study', { allowed: 'fictional_script, hebrew, english', missing: 'The recording is not classified to a condition' }),
  },
  spread_id: {
    labelHe: 'כפולה',
    group: 'stimulus',
    isDefault: true,
    value: (entry) => spreadCodeOf(entry.context),
    dictionary: text('Edition code and spread number among the spreads', 'Stimulus library', { missing: 'Cover or title page, or no confirmed reference image' }),
  },
  research_spread_number: {
    labelHe: 'מספר מחקרי',
    group: 'stimulus',
    isDefault: true,
    value: (entry) => entry.context.researchSpreadNumber,
    dictionary: {
      label: 'Research number of the story spread, defined by the study for the edition',
      unit: null,
      type: 'integer',
      allowedValues: '1 or more',
      missing: 'No research structure defined, or not a story spread',
      source: 'Research structure of the edition',
    },
  },
  reference_image_id: {
    labelHe: 'תמונת ייחוס',
    group: 'stimulus',
    value: (entry) => entry.context.referenceCode,
    dictionary: text('Edition, position and revision of the confirmed reference image', 'Reference confirmation of the export', { missing: 'No confirmed reference image' }),
  },
  enrichment_id: {
    labelHe: 'העשרה',
    group: 'provenance',
    value: (entry) => entry.context.enrichmentCode,
    dictionary: text('Pseudonymous identifier of the enrichment export', 'First 12 characters of a SHA-256 hash; not a Pupil Cloud identifier', { missing: 'The source file names no enrichment' }),
  },
  section_id: {
    labelHe: 'מקטע',
    group: 'provenance',
    value: (entry) => entry.context.sectionCode,
    dictionary: text('Pseudonymous identifier of the mapped section', 'First 12 characters of a SHA-256 hash; not a Pupil Cloud identifier', { missing: 'The row has no usable identifiers' }),
  },
  fixation_id: {
    labelHe: 'קיבוע',
    group: 'identity',
    isDefault: true,
    value: (entry) => (entry.record.fixationId === '' ? null : entry.record.fixationId),
    dictionary: text('Fixation number as written in the export. Unique only within one recording', MAPPED_FILE, { missing: 'Empty in the source file' }),
  },
  chronological_order: {
    labelHe: 'מקום ברצף',
    group: 'time',
    isDefault: true,
    value: (entry) => entry.order,
    dictionary: text('Position of the observation in its section by start time, mapped or not', 'Computed from start_timestamp_ns', { type: 'ordinal' }),
  },
  start_timestamp_ns: {
    labelHe: 'תחילה (ns)',
    group: 'time',
    value: (entry) => entry.record.startNs?.toString() ?? null,
    dictionary: text('Exact start of the fixation (UTC, Unix epoch). Read as text: it exceeds the exact range of a floating-point number', MAPPED_FILE, { type: 'integer as text', unit: 'nanoseconds', missing: 'Not given or not valid' }),
  },
  end_timestamp_ns: {
    labelHe: 'סיום (ns)',
    group: 'time',
    value: (entry) => entry.record.endNs?.toString() ?? null,
    dictionary: text('Exact end of the fixation (UTC, Unix epoch). Read as text', MAPPED_FILE, { type: 'integer as text', unit: 'nanoseconds', missing: 'Not given or not valid' }),
  },
  duration_ms: {
    labelHe: 'משך (ms)',
    group: 'time',
    isDefault: true,
    value: (entry) => entry.record.durationMs,
    dictionary: text('Fixation duration', MAPPED_FILE, { type: 'continuous', unit: 'milliseconds', missing: 'Not given or not valid' }),
  },
  recording_relative_start_ms: {
    labelHe: 'מתחילת ההקלטה (ms)',
    group: 'time',
    value: relativeStartMs,
    dictionary: text('Start of the fixation relative to the start of the recording', 'start_timestamp_ns minus the recording.begin event of events.csv', { type: 'continuous', unit: 'milliseconds', missing: 'events.csv of the recording was not opened' }),
  },
  reference_x_px: {
    labelHe: 'X בתמונת הייחוס',
    group: 'position',
    isDefault: true,
    value: (entry) => coordinate(entry.record.referencePoint?.x),
    dictionary: text('Horizontal position on the reference image, from the left edge', MAPPED_FILE, { type: 'continuous', unit: 'reference image pixels', missing: 'Not mapped, outside the reference image, or not given' }),
  },
  reference_y_px: {
    labelHe: 'Y בתמונת הייחוס',
    group: 'position',
    isDefault: true,
    value: (entry) => coordinate(entry.record.referencePoint?.y),
    dictionary: text('Vertical position on the reference image, from the top edge downwards', MAPPED_FILE, { type: 'continuous', unit: 'reference image pixels', missing: 'Not mapped, outside the reference image, or not given' }),
  },
  mapping_status: {
    labelHe: 'מצב המיפוי',
    group: 'position',
    isDefault: true,
    value: (entry) => mappingStatusOf(entry),
    dictionary: text('Mapping of the fixation to the reference image. not_mapped is missing mapping, never gaze away from the book', MAPPED_FILE, { allowed: 'mapped, outside_reference, not_mapped, unknown' }),
  },
  coordinates_verified: {
    labelHe: 'קואורדינטות אומתו',
    group: 'position',
    value: (entry) => (entry.context.coordinatesVerified ? 1 : 0),
    dictionary: text('The coordinates of the export were verified explicitly on the reference image', 'Coordinate verification of the export', { type: 'binary (0/1)', allowed: '0, 1' }),
  },
  pupil_aoi_category: {
    labelHe: 'סיווג לפי Pupil Cloud',
    group: 'classification',
    value: (entry) => (entry.record.quarantine === null ? entry.record.category : null),
    dictionary: text('Category from the AOI labels of Pupil Cloud. unknown when the export holds no label for the fixation', 'aoi_fixations.csv and the explicit label assignment', { allowed: 'print, illustration, other_print, other_page, off_book, mapping_missing, unknown', missing: 'Quarantined under the Pupil Cloud source' }),
  },
  local_aoi_category: {
    labelHe: 'סיווג לפי AOI מקומי',
    group: 'classification',
    value: (entry) => entry.localCategory,
    dictionary: text('Category from the approved local AOI version of the reference image', 'reference_x_px, reference_y_px and the approved AOI version', { allowed: CATEGORIES, missing: 'No applicable approved AOI version, or a damaged row' }),
  },
  selected_measurement_source: {
    labelHe: 'מקור המדידה',
    group: 'classification',
    value: (entry) => entry.context.measurementSource,
    dictionary: text('Source of selected_aoi_category', 'Analysis run', { allowed: 'pupil_aoi, local_aoi' }),
  },
  selected_aoi_category: {
    labelHe: 'סיווג',
    group: 'classification',
    isDefault: true,
    value: (entry) => entry.category,
    dictionary: text('Category under the measurement source of the run', 'pupil_aoi_category or local_aoi_category', { allowed: CATEGORIES, missing: 'The observation is quarantined' }),
  },
  aoi_region_id: {
    labelHe: 'אזור AOI',
    group: 'classification',
    value: (entry) => listCell(entry.regionIds),
    dictionary: text('Regions of the approved local AOI version that contain the fixation', 'Approved AOI version of the stimulus library', { allowed: 'Semicolon-separated region codes', missing: 'In no region, or no applicable approved AOI version' }),
  },
  aoi_version: {
    labelHe: 'גרסת AOI',
    group: 'classification',
    value: (entry) => entry.context.aoiVersion,
    dictionary: text('AOI version of the selected classification', 'Section review (pupil_aoi) or approved AOI version (local_aoi)', { missing: 'Not recorded' }),
  },
  classification_algorithm_version: {
    labelHe: 'גרסת אלגוריתם הסיווג',
    group: 'classification',
    value: (entry) => entry.context.algorithm,
    dictionary: text('Version of the local classification rule', 'Application', { missing: 'selected_measurement_source is pupil_aoi' }),
  },
  included_in_pa: {
    labelHe: 'נכללת ב-PA',
    group: 'inclusion',
    isDefault: true,
    value: (entry) => (isIncluded(entry) ? 1 : 0),
    dictionary: text('The duration of the observation is part of the print-attention ratio', 'Approved sections of the analysis and selected_aoi_category', { type: 'binary (0/1)', allowed: '0 = not part of the ratio, 1 = part of the ratio' }),
  },
  exclusion_reason: {
    labelHe: 'סיבת אי-הכללה',
    group: 'inclusion',
    isDefault: true,
    value: (entry) => entry.exclusion,
    dictionary: text('First applicable reason for not being part of the ratio', 'Same rules as the analysis page', {
      allowed: 'quarantined, mapping_missing, outside_reference, category_unknown, category_not_counted, section_unidentified, section_rejected, section_conflict, section_blocked, approval_outdated, section_not_approved, language_not_counted, approval_not_saved, session_not_selected',
      missing: 'included_in_pa is 1',
    }),
  },
  quality_flags: {
    labelHe: 'דגלי איכות',
    group: 'inclusion',
    value: (entry) => listCell(observationFlags(entry)),
    dictionary: text('Findings about the observation or its section. A flag excludes nothing by itself', 'Checks of the analysis page', { allowed: 'Semicolon-separated codes', missing: 'No finding' }),
  },
  source_file_hash: {
    labelHe: 'גיבוב קובץ המקור',
    group: 'provenance',
    value: (entry) => entry.record.fileSha,
    dictionary: text('SHA-256 of the source file', 'Computed from the bytes of the file', { allowed: '64 hexadecimal characters' }),
  },
  source_row_number: {
    labelHe: 'שורה בקובץ המקור',
    group: 'provenance',
    value: (entry) => entry.record.line,
    dictionary: text('Line of the source file, counting the header as line 1', 'Source file', { type: 'integer' }),
  },
  analysis_run_id: {
    labelHe: 'ריצת ניתוח',
    group: 'provenance',
    value: (entry) => entry.context.analysisRunCode,
    dictionary: text('Code of the saved analysis run', 'Analysis run', { missing: 'No saved run is open' }),
  },
};

export const FIXATION_COLUMNS: readonly FixationColumn[] = FIXATION_COLUMN_IDS.map((id) => ({
  ...DEFINITIONS[id],
  id,
  isDefault: DEFINITIONS[id].isDefault === true,
}));

export const DEFAULT_FIXATION_COLUMNS: readonly FixationColumnId[] = FIXATION_COLUMNS.filter(
  (column) => column.isDefault,
).map((column) => column.id);

export function fixationColumn(id: FixationColumnId): FixationColumn {
  return { ...DEFINITIONS[id], id, isDefault: DEFINITIONS[id].isDefault === true };
}

/** העמודות שנבחרו, תמיד בסדר הקבוע ולא בסדר הבחירה. */
export function orderedColumns(ids: readonly FixationColumnId[]): FixationColumn[] {
  const wanted = new Set(ids);
  return FIXATION_COLUMNS.filter((column) => wanted.has(column.id));
}
