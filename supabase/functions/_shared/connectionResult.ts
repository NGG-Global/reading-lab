// The sanitized result of the Pupil Cloud connection test: fixed codes only.
// It never contains a token, a Pupil Cloud identifier, a name, an e-mail address
// or any part of an upstream response.

/** Overall outcome. `connected` only when the research project itself was verified. */
export const CONNECTION_STATES = [
  'connected',
  'partial',
  'unauthorized',
  'project_not_verified',
  'not_configured',
  'error',
] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export const CONNECTION_REASONS = [
  // not_configured
  'integration_disabled',
  'missing_configuration',
  'invalid_configuration',
  // unauthorized
  'not_authenticated',
  'not_member',
  'not_admin',
  'study_archived',
  'wrong_study',
  'token_rejected',
  'workspace_forbidden',
  'project_forbidden',
  // project_not_verified
  'workspace_not_found',
  'workspace_mismatch',
  'project_not_found',
  'project_mismatch',
  'project_name_mismatch',
  // error, or partial when the workspace was already verified
  'upstream_timeout',
  'rate_limited',
  'upstream_unavailable',
  'malformed_response',
  'membership_check_unavailable',
  'invalid_request',
] as const;
export type ConnectionReason = (typeof CONNECTION_REASONS)[number];

/** The individual checks, in the order they run. */
export const CONNECTION_CHECKS = [
  'membership',
  'configuration',
  'study',
  'token',
  'workspace',
  'project',
] as const;
export type ConnectionCheck = (typeof CONNECTION_CHECKS)[number];

/** `incomplete`: the check was attempted but no definite answer arrived (time-out, limit, error). */
export const CHECK_OUTCOMES = ['passed', 'failed', 'incomplete', 'not_run'] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

export type ConnectionChecks = Record<ConnectionCheck, CheckOutcome>;

export interface ConnectionTestResult {
  state: ConnectionState;
  /** `null` only when `state` is `connected`. */
  reason: ConnectionReason | null;
  checks: ConnectionChecks;
  /** Number of recordings in the verified project; `null` unless `connected`. */
  projectRecordingCount: number | null;
  /** From a `Retry-After` header in seconds, when Pupil Cloud limited the request. */
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export function initialChecks(): ConnectionChecks {
  return {
    membership: 'not_run',
    configuration: 'not_run',
    study: 'not_run',
    token: 'not_run',
    workspace: 'not_run',
    project: 'not_run',
  };
}
