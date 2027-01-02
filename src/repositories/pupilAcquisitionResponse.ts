import type {
  CloudAssetIssue,
  CloudAssetReport,
  CloudEnrichment,
  CloudEnrichmentList,
  CloudFileCategory,
  CloudRecordingAssets,
  PupilServiceReason,
} from '../models';
import { DIAGNOSTIC_FILE_CATEGORIES } from './pupilDiagnosticsResponse';
import { SCOPE_FAILURE_STATES } from './pupilServiceResponses';

/*
 * קריאה קפדנית של תשובות המשיכה (שלב 18D): `pupil-recording-assets`,
 * `pupil-enrichment-import`, והסירובים של שתי פונקציות ההורדה. ערך חריג אחד פוסל את כל
 * התשובה. הטקסט היחיד שמקורו ב-Pupil Cloud הוא שם, סוג ומצב של העשרה, להצגה בלבד.
 */

/** קודי הסיבה של שלוש הפונקציות. בדיקה משווה אותם לרשימות של השרת. */
export const ACQUISITION_SERVICE_REASONS = [
  'integration_disabled',
  'missing_configuration',
  'invalid_configuration',
  'not_authenticated',
  'not_member',
  'not_writer',
  'not_admin',
  'study_archived',
  'wrong_study',
  'token_rejected',
  'project_forbidden',
  'project_not_found',
  'project_mismatch',
  'project_name_mismatch',
  'membership_unverifiable',
  'project_too_large',
  'upstream_timeout',
  'rate_limited',
  'upstream_unavailable',
  'malformed_response',
  'membership_check_unavailable',
  'synthetic_study',
  'study_not_authorized',
  'invalid_request',
  'recording_not_in_project',
  'recording_not_in_study',
  'recording_unavailable',
  'recording_trashed',
  'recording_not_uploaded',
  'recording_processing',
  'recording_processing_failed',
  'storage_disabled',
  'storage_not_ready',
  'study_data_unavailable',
  'experimental_disabled',
  'enrichment_not_in_project',
  'export_not_ready',
  'address_not_found',
  'access_denied',
  'redirected',
  'file_too_large',
  'unexpected_answer',
] as const satisfies readonly PupilServiceReason[];

export const ASSET_ISSUES = [
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'fetch_timeout',
  'fetch_failed',
  'rate_limited',
  'not_attempted',
] as const satisfies readonly CloudAssetIssue[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHECKED_AT = /^\d{4}-\d{2}-\d{2}T[\d:.]{5,15}Z$/;
const REPORTED = /^[A-Za-z][A-Za-z0-9_ -]{0,39}$/;
const REPORTED_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const CONTROL = /\p{C}/u;
const MAX_ENRICHMENTS = 1000;
const MAX_NAME = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isNullableCount(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max);
}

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

export interface AcquisitionFailure {
  kind: 'failure';
  state: (typeof SCOPE_FAILURE_STATES)[number];
  reason: PupilServiceReason;
  retryAfterSeconds: number | null;
}

/** סירוב של אחת הפונקציות. `null` – תשובה שאינה תקינה או שאינה סירוב. */
export function parseAcquisitionFailure(body: unknown): AcquisitionFailure | null {
  if (!isRecord(body)) return null;
  const { state, reason, retryAfterSeconds } = body;
  if (!isOneOf(SCOPE_FAILURE_STATES, state) || !isOneOf(ACQUISITION_SERVICE_REASONS, reason)) return null;
  return isNullableCount(retryAfterSeconds, 86_400) ? { kind: 'failure', state, reason, retryAfterSeconds } : null;
}

function readFile(value: unknown): CloudFileCategory | null {
  if (!isRecord(value)) return null;
  const { category, count, bytes } = value;
  if (!isOneOf(DIAGNOSTIC_FILE_CATEGORIES, category) || count === null || !isNullableCount(count, 100_000)) return null;
  return isNullableCount(bytes) ? { category, count, bytes } : null;
}

function readAssets(value: unknown): CloudRecordingAssets | null {
  if (!isRecord(value)) return null;
  const { recordingId, issue, processing, availability, files, eventCount } = value;
  if (typeof recordingId !== 'string' || !UUID.test(recordingId)) return null;
  if (issue !== null && !isOneOf(ASSET_ISSUES, issue)) return null;
  if (processing !== null && !isOneOf(['processed', 'processing', 'error', 'unknown'] as const, processing)) return null;
  if (availability !== null && !isOneOf(['available', 'upload_incomplete', 'trashed'] as const, availability)) return null;
  if (!isNullableCount(eventCount, 10_000_000)) return null;
  const categories = files === null ? null : readList(files, DIAGNOSTIC_FILE_CATEGORIES.length, readFile);
  if (files !== null && categories === null) return null;
  return { recordingId, issue, processing, availability, files: categories, eventCount };
}

export function parseAssetsBody(
  body: unknown,
  requested: readonly string[],
): { kind: 'report'; report: CloudAssetReport } | AcquisitionFailure | null {
  const failure = parseAcquisitionFailure(body);
  if (failure !== null || !isRecord(body)) return failure;
  const { state, reason, enrichmentAccess, retryAfterSeconds, checkedAt } = body;
  if (state !== 'ok' && state !== 'partial') return null;
  if ((state === 'ok') !== (reason === null)) return null;
  if (reason !== null && !isOneOf(ACQUISITION_SERVICE_REASONS, reason)) return null;
  if (typeof enrichmentAccess !== 'boolean' || !isNullableCount(retryAfterSeconds, 86_400)) return null;
  if (typeof checkedAt !== 'string' || !CHECKED_AT.test(checkedAt)) return null;
  const recordings = readList(body.recordings, requested.length, readAssets);
  // כל הקלטה שנשאלה מדווחת בדיוק פעם אחת, ואף הקלטה אחרת אינה מדווחת.
  if (recordings?.map((entry) => entry.recordingId).sort().join() !== requested.map((id) => id.toLowerCase()).sort().join()) {
    return null;
  }
  return {
    kind: 'report',
    report: { complete: state === 'ok', stopReason: reason, recordings, enrichmentAccess, retryAfterSeconds, checkedAt },
  };
}

function readEnrichment(value: unknown): CloudEnrichment | null {
  if (!isRecord(value)) return null;
  const { enrichmentId, name, reportedType, reportedStatus } = value;
  if (typeof enrichmentId !== 'string' || !UUID.test(enrichmentId)) return null;
  if (name !== null && (typeof name !== 'string' || [...name].length > MAX_NAME || CONTROL.test(name))) return null;
  const isReported = (text: unknown): text is string | null =>
    text === null || (typeof text === 'string' && REPORTED.test(text));
  if (!isReported(reportedType) || !isReported(reportedStatus)) return null;
  // השדות נוספו בשלב 22A: פונקציה מותקנת קודמת אינה מחזירה אותם, והם "לא דווחו".
  const { reportedCreatedAt = null, reportedUpdatedAt = null } = value;
  const isTime = (text: unknown): text is string | null => text === null || (typeof text === 'string' && REPORTED_TIME.test(text));
  if (!isTime(reportedCreatedAt) || !isTime(reportedUpdatedAt)) return null;
  return { enrichmentId, name, reportedType, reportedStatus, reportedCreatedAt, reportedUpdatedAt };
}

export function parseEnrichmentListBody(
  body: unknown,
): { kind: 'list'; list: CloudEnrichmentList } | AcquisitionFailure | null {
  const failure = parseAcquisitionFailure(body);
  if (failure !== null || !isRecord(body)) return failure;
  const { state, reason, total, checkedAt } = body;
  if (state !== 'ok' || reason !== null || total === null || !isNullableCount(total, 100_000)) return null;
  if (typeof checkedAt !== 'string' || !CHECKED_AT.test(checkedAt)) return null;
  const enrichments = readList(body.enrichments, MAX_ENRICHMENTS, readEnrichment);
  if (enrichments === null || enrichments.length > total) return null;
  return { kind: 'list', list: { enrichments, total, checkedAt } };
}
