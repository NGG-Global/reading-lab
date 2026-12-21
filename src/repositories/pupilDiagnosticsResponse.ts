import type {
  DiagnosticCapability,
  DiagnosticEvidence,
  DiagnosticExportFile,
  DiagnosticFileCategory,
  DiagnosticItem,
  DiagnosticNote,
  DiagnosticStatus,
  PupilDiagnostics,
  PupilServiceReason,
} from '../models';
import { SCOPE_FAILURE_STATES, SERVICE_REASONS } from './pupilServiceResponses';

/*
 * קריאה קפדנית של תשובת `pupil-data-diagnostics` (שלב 18A). מתקבלים רק מפתחות, קודים
 * ושמות עמודות מתועדים; ערך אחד חריג פוסל את כל התשובה, כך שטקסט שמקורו ב-Pupil Cloud
 * אינו יכול להגיע למסך.
 */

export const DIAGNOSTIC_CAPABILITIES = [
  'recording_processing',
  'file_manifest',
  'raw_fixations',
  'raw_gaze',
  'scene_video',
  'timeseries_export',
  'recording_events',
  'aoi_labels',
  'aoi_statistics',
  'aoi_geometry',
  'enrichment_list',
  'enrichment_export',
  'mapped_fixations',
  'aoi_fixations',
  'section_timestamps',
] as const satisfies readonly DiagnosticCapability[];

export const DIAGNOSTIC_STATUSES = [
  'available',
  'unavailable',
  'unsupported',
  'not_verified',
  'manual_export',
] as const satisfies readonly DiagnosticStatus[];

export const DIAGNOSTIC_EVIDENCE = [
  'specification',
  'official_example',
  'documentation',
] as const satisfies readonly DiagnosticEvidence[];

export const DIAGNOSTIC_NOTES = [
  'listed_in_manifest',
  'not_in_manifest',
  'manifest_unavailable',
  'archive_not_opened',
  'read_from_export',
  'export_not_mapped',
  'normalized_coordinates',
  'columns_not_recognized',
  'no_rows_for_recording',
  'none_defined',
  'not_processed',
  'processing_unknown',
  'enrichment_id_needed',
  'examples_not_requested',
  'no_documented_method',
  'address_not_found',
  'access_denied',
  'redirected',
  'too_large',
  'unexpected_answer',
  'timeout',
  'rate_limited',
  'service_error',
  'not_attempted',
] as const satisfies readonly DiagnosticNote[];

export const DIAGNOSTIC_FILE_CATEGORIES = [
  'fixations',
  'gaze',
  'scene_video',
  'eye_video',
  'eye_state',
  'blinks',
  'worn',
  'motion',
  'events',
  'calibration',
  'metadata',
  'other',
] as const satisfies readonly DiagnosticFileCategory[];

const EXPORT_KINDS = ['fixations', 'aoi_fixations', 'aoi_metrics', 'sections'] as const;
const EXPORT_STATUSES = ['read', 'too_large', 'unreadable'] as const;
const COORDINATES = ['reference_image_px', 'surface_normalized', 'scene_camera_px'] as const;

/** שם עמודה: אותיות לטיניות קטנות, רווחים ויחידה בסוגריים. אין ספרות, ולכן אין מזהים או ערכים. */
const COLUMN_NAME = /^[a-z][a-z ]{0,48}( \[[a-z]{1,12}\])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_COUNT = 10_000_000;
const MAX_COLUMNS = 40;
const MAX_ENRICHMENTS = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;
}

function isNullableCount(value: unknown): value is number | null {
  return value === null || isCount(value);
}

/** קורא רשימה שלמה: פריט אחד לא תקין פוסל אותה. */
function readList<T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const items: T[] = [];
  for (const entry of value as unknown[]) {
    const item = read(entry);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

function readItem(value: unknown): DiagnosticItem | null {
  if (!isRecord(value)) return null;
  const { capability, status, evidence, note, count } = value;
  if (!isOneOf(DIAGNOSTIC_CAPABILITIES, capability) || !isOneOf(DIAGNOSTIC_STATUSES, status)) return null;
  if (!isOneOf(DIAGNOSTIC_EVIDENCE, evidence) || !isNullableCount(count)) return null;
  if (note !== null && !isOneOf(DIAGNOSTIC_NOTES, note)) return null;
  return { capability, status, evidence, note, count };
}

function readCategory(value: unknown): { category: DiagnosticFileCategory; count: number } | null {
  if (!isRecord(value)) return null;
  const { category, count } = value;
  return isOneOf(DIAGNOSTIC_FILE_CATEGORIES, category) && isCount(count) ? { category, count } : null;
}

function readExportFile(value: unknown): DiagnosticExportFile | null {
  if (!isRecord(value)) return null;
  const { kind, status, columns, otherColumnCount, timeUnits, coordinates, recordingRows, mappedRows } = value;
  if (!isOneOf(EXPORT_KINDS, kind) || !isOneOf(EXPORT_STATUSES, status) || !isCount(otherColumnCount)) return null;
  if (!isNullableCount(recordingRows) || !isNullableCount(mappedRows)) return null;
  if (coordinates !== null && !isOneOf(COORDINATES, coordinates)) return null;
  const names = readList(columns, MAX_COLUMNS, (entry) =>
    typeof entry === 'string' && COLUMN_NAME.test(entry) ? entry : null,
  );
  const units = readList(timeUnits, 2, (entry) => (isOneOf(['ns', 'ms'] as const, entry) ? entry : null));
  if (names === null || units === null) return null;
  return { kind, status, columns: names, otherColumnCount, timeUnits: units, coordinates, recordingRows, mappedRows };
}

export type DiagnosticsResponse =
  | { kind: 'report'; report: PupilDiagnostics }
  | {
      kind: 'failure';
      state: (typeof SCOPE_FAILURE_STATES)[number];
      reason: PupilServiceReason;
      retryAfterSeconds: number | null;
    };

/** קורא תשובה של `pupil-data-diagnostics`. `null` – תשובה שאינה תקינה. */
export function parseDiagnosticsBody(body: unknown): DiagnosticsResponse | null {
  if (!isRecord(body)) return null;
  const { state, reason, hasReferenceImage, requestCount, retryAfterSeconds, checkedAt } = body;
  if (!isNullableCount(retryAfterSeconds)) return null;
  if (reason !== null && !isOneOf(SERVICE_REASONS, reason)) return null;
  if (isOneOf(SCOPE_FAILURE_STATES, state)) {
    return reason === null ? null : { kind: 'failure', state, reason, retryAfterSeconds };
  }
  if (state !== 'ok' && state !== 'partial') return null;
  if ((state === 'ok') !== (reason === null)) return null;
  if (!isCount(requestCount) || (hasReferenceImage !== null && typeof hasReferenceImage !== 'boolean')) return null;
  if (typeof checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.]{5,15}Z$/.test(checkedAt)) return null;
  const items = readList(body.items, DIAGNOSTIC_CAPABILITIES.length, readItem);
  const fileCategories = readList(body.fileCategories, DIAGNOSTIC_FILE_CATEGORIES.length, readCategory);
  const exportFiles = readList(body.exportFiles, EXPORT_KINDS.length, readExportFile);
  const enrichmentIds =
    body.enrichmentIds === null
      ? null
      : readList(body.enrichmentIds, MAX_ENRICHMENTS, (entry) =>
          typeof entry === 'string' && UUID.test(entry) ? entry : null,
        );
  if (items === null || fileCategories === null || exportFiles === null) return null;
  if (enrichmentIds === null && body.enrichmentIds !== null) return null;
  // כל יכולת מדווחת בדיוק פעם אחת: שום בדיקה אינה נעלמת מהדוח.
  if (DIAGNOSTIC_CAPABILITIES.some((capability) => items.filter((item) => item.capability === capability).length !== 1)) {
    return null;
  }
  return {
    kind: 'report',
    report: {
      complete: state === 'ok',
      stopReason: reason,
      items,
      fileCategories,
      exportFiles,
      hasReferenceImage,
      enrichmentIds,
      requestCount,
      retryAfterSeconds,
      checkedAt,
    },
  };
}
