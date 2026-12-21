import type {
  DiscoveredAvailability,
  DiscoveredProcessing,
  DiscoveredRecording,
  DiscoveryIssue,
  PupilCloudFailure,
  PupilServiceReason,
  RecordingSyncIssue,
  RecordingSyncItemResult,
  RecordingSyncOutcome,
  RecordingSyncResult,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { recordedAtInstant } from '../utils/researchTime';
import { PupilCloudError } from './PupilCloudGateway';
import type { EdgeFunctionResponse } from './pupilConnectionResponse';

/**
 * קריאה קפדנית של תשובות `pupil-discover-recordings` ו-`pupil-sync-recordings`.
 * רק מפתחות, קודים ותבניות מוכרים מתקבלים; ערך אחד חריג פוסל את כל התשובה. אין כאן
 * דבר מתשובות Pupil Cloud עצמן: השרת מחזיר ערכים מנורמלים בלבד.
 */

export const DISCOVERY_ISSUES = [
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'scope_mismatch',
  'fetch_timeout',
  'fetch_failed',
  'wearer_missing',
  'wearer_unavailable',
  'wearer_name_invalid',
  'recorded_at_missing',
  'duration_missing',
] as const satisfies readonly DiscoveryIssue[];

/** קודי הסיבה של שני השירותים (`integrationScope.ts`, `discovery.ts`, `synchronization.ts`). */
export const SERVICE_REASONS = [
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
  'recording_refused',
  'recording_not_in_project',
  'recording_unavailable',
  'metadata_unavailable',
  'migration_missing',
  'study_data_unavailable',
  'concurrent_change',
  'save_rejected',
  'save_outcome_unknown',
] as const satisfies readonly PupilServiceReason[];

export const SCOPE_FAILURE_STATES = [
  'unauthorized',
  'not_configured',
  'project_not_verified',
  'refused',
  'error',
] as const;

const SYNC_ISSUES = [
  ...DISCOVERY_ISSUES,
  'not_attempted',
  'recording_trashed',
  'participant_mismatch',
  'date_mismatch',
  'participant_not_found',
  'participant_archived',
  'session_not_found',
  'session_ambiguous',
  'code_conflict',
] as const satisfies readonly RecordingSyncIssue[];

const SYNC_OUTCOMES = [
  'created',
  'already_synced',
  'archived_reference',
  'refused',
  'not_saved',
] as const satisfies readonly RecordingSyncOutcome[];

const PROCESSING = ['processed', 'processing', 'error', 'unknown'] as const satisfies readonly DiscoveredProcessing[];
const AVAILABILITY = ['available', 'upload_incomplete', 'trashed'] as const satisfies readonly DiscoveredAvailability[];

/** אותה תבנית כמו בשרת: קוד נבדק/ת תקין, שיש בו לפחות ספרה אחת. */
const PARTICIPANT_CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_HASH = /^[0-9a-f]{16}$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

/** גבולות התשובה, כמו בשרת. */
export const DISCOVERY_BATCH_SIZE = 20;
export const MAX_PROJECT_RECORDINGS = 2000;
const MAX_SYNC_ITEMS = 25;
const MAX_DURATION_SECONDS = 999_999.999;

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function nullableCount(value: unknown, max: number): number | null | undefined {
  if (value === null) return null;
  return isCount(value, max) ? value : undefined;
}

function readIssues<T extends string>(values: readonly T[], value: unknown): T[] | null {
  if (!Array.isArray(value) || value.length > values.length) return null;
  const issues: T[] = [];
  for (const entry of value as unknown[]) {
    if (!isOneOf(values, entry) || issues.includes(entry)) return null;
    issues.push(entry);
  }
  return issues;
}

function readDiscoveredItem(value: unknown): DiscoveredRecording | null {
  if (!isRecord(value)) return null;
  const {
    recordingId,
    status,
    issues,
    participantCode,
    wearerRef,
    recordedAt,
    localDate,
    localTime,
    durationSeconds,
    processing,
    availability,
    projectVerified,
  } = value;
  if (typeof recordingId !== 'string' || !UUID.test(recordingId)) return null;
  if (!isOneOf(['retrieved', 'failed', 'not_attempted'] as const, status)) return null;
  if (projectVerified !== true) return null;
  const parsedIssues = readIssues(DISCOVERY_ISSUES, issues);
  if (parsedIssues === null) return null;
  if (
    participantCode !== null &&
    (typeof participantCode !== 'string' ||
      !PARTICIPANT_CODE.test(participantCode) ||
      !/\d/.test(participantCode))
  ) {
    return null;
  }
  if (wearerRef !== null && (typeof wearerRef !== 'string' || !SHORT_HASH.test(wearerRef))) {
    return null;
  }
  if (
    recordedAt !== null &&
    (typeof recordedAt !== 'string' || recordedAt.length > 40 || recordedAtInstant(recordedAt) === null)
  ) {
    return null;
  }
  if (localDate !== null && (typeof localDate !== 'string' || !isIsoDate(localDate))) return null;
  if (localTime !== null && (typeof localTime !== 'string' || !LOCAL_TIME.test(localTime))) {
    return null;
  }
  if (
    durationSeconds !== null &&
    (typeof durationSeconds !== 'number' ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds < 0 ||
      durationSeconds > MAX_DURATION_SECONDS)
  ) {
    return null;
  }
  if (processing !== null && !isOneOf(PROCESSING, processing)) return null;
  if (availability !== null && !isOneOf(AVAILABILITY, availability)) return null;
  // תאריך ושעה מקומיים מגיעים רק יחד עם המועד המקורי.
  if ((recordedAt === null) !== (localDate === null) || (localDate === null) !== (localTime === null)) {
    return null;
  }
  // הקלטה שפרטיה לא נקראו אינה נושאת פרטים.
  if (
    status !== 'retrieved' &&
    [participantCode, wearerRef, recordedAt, durationSeconds, processing, availability].some(
      (field) => field !== null,
    )
  ) {
    return null;
  }
  if (status === 'retrieved' && (processing === null || availability === null)) return null;
  return {
    cloudId: recordingId.toLowerCase(),
    retrieval: status,
    issues: parsedIssues,
    participantCode,
    wearerRef,
    recordedAt,
    localDate,
    localTime,
    durationSeconds,
    processing,
    availability,
  };
}

export type DiscoveryBatch =
  | {
      kind: 'batch';
      complete: boolean;
      stopReason: 'rate_limited' | 'time_limit' | null;
      projectRecordingCount: number;
      fingerprint: string;
      offset: number;
      nextOffset: number | null;
      resumeOffset: number | null;
      recordings: DiscoveredRecording[];
      retryAfterSeconds: number | null;
    }
  | {
      kind: 'failure';
      state: (typeof SCOPE_FAILURE_STATES)[number];
      reason: PupilServiceReason;
      retryAfterSeconds: number | null;
    };

/** קורא תשובה אחת של `pupil-discover-recordings`. `null` – תשובה שאינה תקינה. */
export function parseDiscoveryBody(body: unknown): DiscoveryBatch | null {
  if (!isRecord(body)) return null;
  const {
    state,
    reason,
    projectRecordingCount,
    fingerprint,
    offset,
    nextOffset,
    resumeOffset,
    recordings,
    retryAfterSeconds,
  } = body;
  const retryAfter = nullableCount(retryAfterSeconds, 3600);
  if (retryAfter === undefined) return null;

  if (isOneOf(SCOPE_FAILURE_STATES, state)) {
    if (!isOneOf(SERVICE_REASONS, reason) || projectRecordingCount !== null) return null;
    return { kind: 'failure', state, reason, retryAfterSeconds: retryAfter };
  }
  if (state !== 'ok' && state !== 'partial') return null;
  if (!isCount(projectRecordingCount, MAX_PROJECT_RECORDINGS)) return null;
  if (typeof fingerprint !== 'string' || !SHORT_HASH.test(fingerprint)) return null;
  if (!isCount(offset, MAX_PROJECT_RECORDINGS)) return null;
  const next = nullableCount(nextOffset, MAX_PROJECT_RECORDINGS);
  const resume = nullableCount(resumeOffset, MAX_PROJECT_RECORDINGS);
  if (next === undefined || resume === undefined) return null;
  if (!Array.isArray(recordings) || recordings.length > DISCOVERY_BATCH_SIZE) return null;
  const items: DiscoveredRecording[] = [];
  for (const entry of recordings as unknown[]) {
    const item = readDiscoveredItem(entry);
    if (item === null) return null;
    items.push(item);
  }
  // עקביות: הקבוצה נמצאת בתוך הפרויקט, וההמשך אחריה.
  if (offset + items.length > projectRecordingCount) return null;
  if (next !== null && next !== offset + items.length) return null;
  if (state === 'ok') {
    if (reason !== null || resume !== null) return null;
    if (items.some((item) => item.retrieval === 'not_attempted')) return null;
  } else {
    if (reason !== 'rate_limited' && reason !== 'upstream_timeout') return null;
    if (resume === null || resume < offset || resume >= offset + items.length) return null;
  }
  return {
    kind: 'batch',
    complete: state === 'ok',
    stopReason: state === 'ok' ? null : reason === 'rate_limited' ? 'rate_limited' : 'time_limit',
    projectRecordingCount,
    fingerprint,
    offset,
    nextOffset: next,
    resumeOffset: resume,
    recordings: items,
    retryAfterSeconds: retryAfter,
  };
}

export type SyncResponse =
  | { kind: 'result'; result: RecordingSyncResult; retryAfterSeconds: number | null }
  | {
      kind: 'failure';
      state: 'unauthorized' | 'not_configured' | 'project_not_verified' | 'error';
      reason: PupilServiceReason;
      retryAfterSeconds: number | null;
    };

/** קורא תשובה של `pupil-sync-recordings`. `null` – תשובה שאינה תקינה. */
export function parseSyncBody(body: unknown, requestedIds: readonly string[]): SyncResponse | null {
  if (!isRecord(body)) return null;
  const { state, reason, created, items, retryAfterSeconds } = body;
  const retryAfter = nullableCount(retryAfterSeconds, 3600);
  if (retryAfter === undefined) return null;
  if (reason !== null && !isOneOf(SERVICE_REASONS, reason)) return null;
  if (!isRecord(created)) return null;
  const { participants, sessions, recordings } = created;
  if (
    !isCount(participants, MAX_SYNC_ITEMS) ||
    !isCount(sessions, MAX_SYNC_ITEMS) ||
    !isCount(recordings, MAX_SYNC_ITEMS)
  ) {
    return null;
  }
  if (!Array.isArray(items) || items.length > MAX_SYNC_ITEMS) return null;
  const requested = new Set(requestedIds.map((id) => id.toLowerCase()));
  const parsedItems: RecordingSyncItemResult[] = [];
  for (const entry of items as unknown[]) {
    if (!isRecord(entry)) return null;
    const { recordingId, outcome, issue } = entry;
    if (typeof recordingId !== 'string' || !requested.has(recordingId.toLowerCase())) return null;
    if (!isOneOf(SYNC_OUTCOMES, outcome)) return null;
    if (issue !== null && !isOneOf(SYNC_ISSUES, issue)) return null;
    parsedItems.push({ recordingId: recordingId.toLowerCase(), outcome, issue });
  }

  if (state === 'synchronized' || state === 'nothing_to_do' || state === 'refused' || state === 'conflict') {
    const expectsReason = state === 'refused' || state === 'conflict';
    if (expectsReason ? reason === null : reason !== null) return null;
    if (state === 'synchronized' && recordings === 0) return null;
    if (state !== 'synchronized' && (participants !== 0 || sessions !== 0 || recordings !== 0)) return null;
    // רק הקלטות שנוצרו בפועל נספרות כנוצרו.
    const createdItems = parsedItems.filter((item) => item.outcome === 'created').length;
    if (createdItems !== recordings) return null;
    return {
      kind: 'result',
      result: {
        state,
        reason: reason ?? null,
        created: { participants, sessions, recordings },
        items: parsedItems,
      },
      retryAfterSeconds: retryAfter,
    };
  }
  if (
    state === 'unauthorized' ||
    state === 'not_configured' ||
    state === 'project_not_verified' ||
    state === 'error'
  ) {
    if (reason === null) return null;
    return { kind: 'failure', state, reason, retryAfterSeconds: retryAfter };
  }
  return null;
}

function failureOf(state: string, reason: PupilServiceReason): PupilCloudFailure {
  switch (state) {
    case 'unauthorized':
      return 'unauthorized';
    case 'not_configured':
      return 'not_configured';
    case 'project_not_verified':
      return 'project_not_verified';
    case 'refused':
      return 'refused';
    default:
      return reason === 'upstream_timeout' ||
        reason === 'rate_limited' ||
        reason === 'upstream_unavailable' ||
        reason === 'membership_check_unavailable' ||
        reason === 'study_data_unavailable'
        ? 'unavailable'
        : 'failed';
  }
}

/** שגיאה מוסברת לתשובה שאינה תוצאה: מצב השירות, או תקלה ברשת או בהתקנה. */
export function serviceError(
  response: EdgeFunctionResponse,
  parsed: { state: string; reason: PupilServiceReason; retryAfterSeconds: number | null } | null,
): PupilCloudError {
  if (parsed) {
    return new PupilCloudError(failureOf(parsed.state, parsed.reason), parsed.reason, parsed.retryAfterSeconds);
  }
  if (response.kind === 'network_error') {
    return new PupilCloudError('unavailable', 'service_unreachable');
  }
  if (response.status === 404) return new PupilCloudError('not_configured', 'function_not_deployed');
  if (response.status === 401) return new PupilCloudError('unauthorized', 'not_authenticated');
  return new PupilCloudError('failed', 'malformed_response');
}
