import type { DictionaryEntry } from './analysisExports';
import { FIXATION_COLUMNS, type FixationColumnId } from './fixationColumns';

/*
 * מילון הנתונים של קובצי התצפיות (שלב 18E): עמודות הקיבועים מוגדרות פעם אחת, בטבלה
 * עצמה; כאן נוספות עמודות הסיכום, האיכות, המקור והקיבועים הגולמיים.
 */

type Extra = Omit<DictionaryEntry, 'files'>;

function entry(variable: string, label: string, labelHe: string, source: string, options: Partial<Extra> = {}): Extra {
  return { variable, label, labelHe, source, unit: null, type: 'nominal text', allowedValues: null, missing: 'Never missing', ...options };
}

const COUNT: Partial<Extra> = { type: 'integer', unit: 'rows', missing: 'The source files of the recording were not open' };
const SOURCE_ROWS = 'fixations.csv of the open exports';

const EXTRA: readonly Extra[] = [
  entry('export_scope', 'Kind of export the row belongs to', 'סוג הייצוא', 'Export dialog', {
    allowedValues:
      'approved = observations of the sections counted in the analysis; exploratory = observations that passed a filter, not a primary research export; quality_control = observations that are not included or carry a finding',
  }),
  entry('fixation_count', 'Observations in the category and regions', 'קיבועים', SOURCE_ROWS, { type: 'integer', unit: 'fixations' }),
  entry('fixation_ms', 'Sum of fixation durations', 'משך', 'duration_ms', { type: 'continuous', unit: 'milliseconds', missing: 'No observation of the row has a valid duration' }),
  entry('missing_duration_count', 'Observations without a valid duration, not part of fixation_ms', 'קיבועים בלי משך', 'duration_ms', { type: 'integer', unit: 'fixations' }),
  entry('included_fixation_count', 'Observations that are part of the print-attention ratio', 'קיבועים שנכללו', 'included_in_pa', { type: 'integer', unit: 'fixations' }),
  entry('included_fixation_ms', 'Sum of the durations that are part of the ratio; 0 is a true zero', 'משך שנכלל', 'included_in_pa and duration_ms', { type: 'continuous', unit: 'milliseconds' }),
  entry('source_fixation_rows', 'Fixation rows in the open source files', 'שורות קיבועים בקבצים', SOURCE_ROWS, COUNT),
  entry('valid_rows', 'Rows that are not quarantined', 'שורות תקינות', 'Checks of the analysis page', COUNT),
  entry('quarantined_row_count', 'Quarantined rows: damaged identifiers, times, durations or assignments', 'שורות בהסגר', 'Checks of the analysis page', COUNT),
  entry('mapped_rows', 'Valid rows mapped to a point on the reference image', 'שורות ממופות', 'mapping_status', COUNT),
  entry('outside_reference_rows', 'Valid rows whose gaze was outside the reference image', 'שורות מחוץ לתמונה', 'mapping_status', COUNT),
  entry('unmapped_rows', 'Valid rows without a mapping. Missing data, never gaze away from the book', 'שורות בלי מיפוי', 'mapping_status', COUNT),
  entry('unknown_mapping_rows', 'Valid rows whose mapping state is not known', 'שורות שמצב המיפוי שלהן לא ידוע', 'mapping_status', COUNT),
  entry('unknown_category_rows', 'Rows with the category unknown', 'שורות שסיווגן לא ידוע', 'selected_aoi_category', COUNT),
  entry('repeated_observation_rows', 'Rows of a physical fixation that appears in more than one observation', 'תצפיות חוזרות', 'recording, fixation number and exact start time', COUNT),
  entry('mapping_coverage', 'Share of valid rows with a mapping result: (mapped_rows + outside_reference_rows) / valid_rows', 'כיסוי המיפוי', 'Computed', {
    type: 'continuous',
    unit: 'ratio',
    allowedValues: '0 to 1',
    missing: 'No valid denominator: no valid rows, unknown mapping states, repeated observations, or files not open',
  }),
  entry('included_rows', 'Rows that are part of the print-attention ratio', 'שורות שנכללו', 'included_in_pa', COUNT),
  entry('included_duration_ms', 'Sum of included durations', 'משך שנכלל', 'included_in_pa and duration_ms', { ...COUNT, type: 'continuous', unit: 'milliseconds' }),
  entry('excluded_duration_ms', 'Sum of durations that are not included', 'משך שלא נכלל', 'included_in_pa and duration_ms', { ...COUNT, type: 'continuous', unit: 'milliseconds' }),
  entry('unknown_duration_rows', 'Rows without a valid duration, in neither sum', 'שורות בלי משך', 'duration_ms', COUNT),
  entry('open_section_count', 'Mapped sections of the recording in the open files', 'מקטעים פתוחים', 'Open files', { type: 'integer', unit: 'sections' }),
  entry('counted_section_count', 'Sections counted in the analysis', 'מקטעים שנספרו', 'Analysis', { type: 'integer', unit: 'sections' }),
  entry('missing_source_section_count', 'Sections saved in the run whose source files are not open', 'מקטעים שקובציהם אינם פתוחים', 'Analysis run', { type: 'integer', unit: 'sections' }),
  entry('outdated_section_count', 'Sections whose approval no longer matches the data', 'מקטעים שאישורם אינו תקף', 'Analysis run', { type: 'integer', unit: 'sections' }),
  entry('coordinate_verification', 'Explicit verification of the coordinates on the reference image', 'אימות קואורדינטות', 'Coordinate verification of the export', {
    allowedValues: 'verified, partly_verified, not_verified',
    missing: 'The source files were not open',
  }),
  entry('aoi_geometry_sha256', 'SHA-256 of the local AOI geometry', 'גיבוב גאומטריית ה-AOI', 'Approved AOI version', { missing: 'The measurement source is pupil_aoi' }),
  entry('section_status', 'Whether the section is counted, or the reason it is not', 'מצב המקטע', 'Analysis', {
    allowedValues: 'counted, source_files_not_open, or a code of exclusion_reason',
  }),
  entry('counted_from', 'What the counted totals rest on', 'הבסיס לספירה', 'Analysis run', { allowedValues: 'files, stored_totals', missing: 'The section is not counted' }),
  entry('included_print_ms', 'Approved print duration of the section', 'משך טקסט מאושר', 'Section totals of the analysis', { type: 'continuous', unit: 'milliseconds', missing: 'The section is not counted' }),
  entry('included_illustration_ms', 'Approved illustration duration of the section', 'משך איור מאושר', 'Section totals of the analysis', { type: 'continuous', unit: 'milliseconds', missing: 'The section is not counted' }),
  entry('scene_x_px', 'Horizontal position in the scene camera. Not a position on the book', 'X במצלמת הסצנה', 'fixations.csv of the raw recording export', { type: 'continuous', unit: 'scene camera pixels', missing: 'Not given' }),
  entry('scene_y_px', 'Vertical position in the scene camera, downwards. Not a position on the book', 'Y במצלמת הסצנה', 'fixations.csv of the raw recording export', { type: 'continuous', unit: 'scene camera pixels', missing: 'Not given' }),
];

/** עמודה שמשמעותה בקובץ אחר רחבה יותר מאשר בטבלת הקיבועים. */
const WIDER: Partial<Record<FixationColumnId, { allowedValues: string }>> = {
  source_file_hash: { allowedValues: '64 hexadecimal characters; semicolon-separated in Measurement_Provenance.csv' },
};

export const OBSERVATION_DICTIONARY: readonly DictionaryEntry[] = [
  ...FIXATION_COLUMNS.map((column): DictionaryEntry => ({
    variable: column.id,
    files: [],
    labelHe: column.labelHe,
    ...column.dictionary,
    ...WIDER[column.id],
  })),
  ...EXTRA.map((extra): DictionaryEntry => ({ ...extra, files: [] })),
];
