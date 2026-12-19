import type {
  PupilCheckOutcome,
  PupilCloudConnection,
  PupilCloudStatus,
  PupilConnectionCheck,
  PupilConnectionReason,
} from '../models';
import { EMPTY_PUPIL_CLOUD_STATUS } from './PupilCloudGateway';

/** תשובת קריאה לפונקציית Edge Function, ללא פרטי שגיאה של הרשת או של השרת. */
export type EdgeFunctionResponse =
  | { kind: 'response'; status: number; body: unknown }
  | { kind: 'network_error' };

/** המצבים שהשירות בצד השרת מחזיר (`supabase/functions/_shared/connectionResult.ts`). */
export const SERVER_CONNECTION_STATES = [
  'connected',
  'partial',
  'unauthorized',
  'project_not_verified',
  'not_configured',
  'error',
] as const satisfies readonly PupilCloudConnection[];

/** הקודים שהשירות בצד השרת מחזיר. בדיקה משווה אותם לרשימה של הפונקציה. */
export const SERVER_CONNECTION_REASONS = [
  'integration_disabled',
  'missing_configuration',
  'invalid_configuration',
  'not_authenticated',
  'not_member',
  'not_admin',
  'study_archived',
  'wrong_study',
  'token_rejected',
  'workspace_forbidden',
  'project_forbidden',
  'workspace_not_found',
  'workspace_mismatch',
  'project_not_found',
  'project_mismatch',
  'project_name_mismatch',
  'upstream_timeout',
  'rate_limited',
  'upstream_unavailable',
  'malformed_response',
  'membership_check_unavailable',
  'invalid_request',
] as const satisfies readonly PupilConnectionReason[];

export const PUPIL_CONNECTION_CHECKS = [
  'membership',
  'configuration',
  'study',
  'token',
  'workspace',
  'project',
] as const satisfies readonly PupilConnectionCheck[];

const CHECK_OUTCOMES = ['passed', 'failed', 'incomplete', 'not_run'] as const satisfies readonly PupilCheckOutcome[];

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readChecks(value: unknown): Record<PupilConnectionCheck, PupilCheckOutcome> | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== PUPIL_CONNECTION_CHECKS.length) return null;
  const checks = {} as Record<PupilConnectionCheck, PupilCheckOutcome>;
  for (const check of PUPIL_CONNECTION_CHECKS) {
    const outcome = value[check];
    if (!isOneOf(CHECK_OUTCOMES, outcome)) return null;
    checks[check] = outcome;
  }
  return checks;
}

function readCount(value: unknown, max: number): number | null | undefined {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max) return value;
  return undefined;
}

type ParsedResult = Pick<
  PupilCloudStatus,
  'connection' | 'reason' | 'checks' | 'projectRecordingCount' | 'retryAfterSeconds'
>;

/**
 * קורא את תשובת הפונקציה בקפדנות: רק המפתחות והקודים המוכרים. תשובה שאינה
 * עקבית – למשל "מחובר" בלי שפרויקט המחקר אומת – נדחית כבלתי תקינה, כך ש"מחובר"
 * לעולם אינו מוצג בלי אימות של הפרויקט בצד השרת.
 */
export function parseConnectionTestBody(body: unknown): ParsedResult | null {
  if (!isRecord(body)) return null;
  const { state, reason, checks, projectRecordingCount, retryAfterSeconds } = body;
  if (!isOneOf(SERVER_CONNECTION_STATES, state)) return null;
  if (reason !== null && !isOneOf(SERVER_CONNECTION_REASONS, reason)) return null;
  const parsedChecks = readChecks(checks);
  const count = readCount(projectRecordingCount, 1_000_000);
  const retryAfter = readCount(retryAfterSeconds, 3600);
  if (parsedChecks === null || count === undefined || retryAfter === undefined) return null;

  const verified = PUPIL_CONNECTION_CHECKS.every((check) => parsedChecks[check] === 'passed');
  if (state === 'connected' ? reason !== null || !verified : reason === null || count !== null) {
    return null;
  }
  return {
    connection: state,
    reason,
    checks: parsedChecks,
    projectRecordingCount: count,
    retryAfterSeconds: retryAfter,
  };
}

/** מתרגם את תשובת `pupil-connection-test` למצב שמוצג. */
export function interpretConnectionTestResponse(
  response: EdgeFunctionResponse,
  checkedAt: string,
): PupilCloudStatus {
  const status = (fields: ParsedResult): PupilCloudStatus => ({
    ...EMPTY_PUPIL_CLOUD_STATUS,
    ...fields,
    checkedAt,
  });
  const failure = (connection: PupilCloudConnection, reason: PupilConnectionReason) =>
    status({ connection, reason, checks: null, projectRecordingCount: null, retryAfterSeconds: null });

  if (response.kind === 'network_error') return failure('error', 'service_unreachable');
  const parsed = parseConnectionTestBody(response.body);
  if (parsed) return status(parsed);
  // הפונקציה לא נמצאה בפרויקט: טרם הותקנה.
  if (response.status === 404) return failure('not_configured', 'function_not_deployed');
  if (response.status === 401) return failure('unauthorized', 'not_authenticated');
  return failure('error', 'malformed_response');
}
