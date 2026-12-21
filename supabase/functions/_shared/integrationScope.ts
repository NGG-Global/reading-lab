// The checks every Phase 10A request passes before Pupil Cloud is asked for any
// recording: the caller's session, an active admin or researcher membership of a
// non-archived study (read under Row Level Security with the caller's JWT), the
// server-side settings, the configured study, and the configured project read
// through the workspace-scoped path. Shared by discovery and synchronisation.

import type { FetchLike } from './boundedFetch.ts';
import { checkProject, type VerifiedProject } from './projectScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import { readPupilSettings, type EnvReader, type PupilSettings } from './pupilSettings.ts';
import {
  readSupabaseAccessSettings,
  verifyStudyAdmin,
  verifyStudyWriter,
  type StudyDataOrigin,
  type SupabaseAccessSettings,
} from './studyAccess.ts';
import { sameUuid } from './validation.ts';

/**
 * Overall outcome of a refused scope check: the states of the connection test, and
 * `refused` for a study whose data classification does not allow the action.
 */
export type ScopeFailureState =
  | 'unauthorized'
  | 'not_configured'
  | 'project_not_verified'
  | 'refused'
  | 'error';

export const SCOPE_FAILURE_REASONS = [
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
] as const;
export type ScopeFailureReason = (typeof SCOPE_FAILURE_REASONS)[number];

export interface ScopeFailure {
  state: ScopeFailureState;
  reason: ScopeFailureReason;
  httpStatus: number;
  retryAfterSeconds: number | null;
}

export interface IntegrationScope {
  settings: PupilSettings;
  supabase: SupabaseAccessSettings;
  dataOrigin: StudyDataOrigin;
  project: VerifiedProject;
  /** The project's recording identifiers, lower case, sorted, once each. */
  recordingIds: string[];
}

export interface ScopeDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  supabaseTimeoutMs: number;
  pupilTimeoutMs: number;
  /**
   * Synchronisation only: the study must be classified as real research data
   * (`study`). Checked before any request to Pupil Cloud.
   */
  requireResearchData?: boolean;
  /** Diagnostics only (Phase 18A): administrators, not every member who may write. */
  requireAdmin?: boolean;
}

/** More recordings than this in one project are refused instead of being read in part. */
export const MAX_PROJECT_RECORDINGS = 2000;

function scopeFailure(
  state: ScopeFailureState,
  reason: ScopeFailureReason,
  httpStatus = 200,
  retryAfterSeconds: number | null = null,
): { ok: false; failure: ScopeFailure } {
  return { ok: false, failure: { state, reason, httpStatus, retryAfterSeconds } };
}

/**
 * Runs the checks in order; each runs only after the previous one passed.
 * Configuration problems are reported only to verified members who may write
 * (administrators only, when `requireAdmin` is set).
 */
export async function openIntegrationScope(
  accessToken: string,
  studyId: string,
  deps: ScopeDependencies,
): Promise<{ ok: true; scope: IntegrationScope } | { ok: false; failure: ScopeFailure }> {
  const supabase = readSupabaseAccessSettings(deps.env);
  if (supabase === null) return scopeFailure('error', 'membership_check_unavailable', 503);

  const verifyMember = deps.requireAdmin === true ? verifyStudyAdmin : verifyStudyWriter;
  const membership = await verifyMember({
    settings: supabase,
    accessToken,
    studyId,
    fetchFn: deps.fetchFn,
    timeoutMs: deps.supabaseTimeoutMs,
  });
  if (!membership.ok) {
    switch (membership.reason) {
      case 'not_authenticated':
        return scopeFailure('unauthorized', 'not_authenticated', 401);
      case 'membership_check_unavailable':
        return scopeFailure('error', 'membership_check_unavailable', 503);
      case 'not_admin':
        return scopeFailure('unauthorized', deps.requireAdmin === true ? 'not_admin' : 'not_writer', 403);
      default:
        return scopeFailure('unauthorized', membership.reason, 403);
    }
  }

  const configured = readPupilSettings(deps.env);
  if (!configured.ok) return scopeFailure('not_configured', configured.reason);
  const { settings } = configured;
  if (!sameUuid(studyId, settings.authorizedStudyId)) return scopeFailure('unauthorized', 'wrong_study', 403);
  if (deps.requireResearchData === true && membership.dataOrigin !== 'study') {
    return scopeFailure(
      'refused',
      membership.dataOrigin === 'synthetic' ? 'synthetic_study' : 'study_not_authorized',
      403,
    );
  }

  // The research scope: the configured project, read through the workspace path.
  const project = await getPupilResource(
    { kind: 'project', workspaceId: settings.workspaceId, projectId: settings.projectId },
    settings.token,
    deps.fetchFn,
    deps.pupilTimeoutMs,
  );
  if (project.kind !== 'ok') {
    if (project.kind === 'http_error') {
      if (project.status === 401) return scopeFailure('unauthorized', 'token_rejected');
      if (project.status === 403) return scopeFailure('unauthorized', 'project_forbidden');
      if (project.status === 404 || project.status === 410) {
        return scopeFailure('project_not_verified', 'project_not_found');
      }
      if (project.status === 429) {
        return scopeFailure('error', 'rate_limited', 200, project.retryAfterSeconds);
      }
      return scopeFailure('error', 'upstream_unavailable');
    }
    if (project.kind === 'timeout') return scopeFailure('error', 'upstream_timeout');
    return scopeFailure('error', project.kind === 'malformed' ? 'malformed_response' : 'upstream_unavailable');
  }
  const checked = checkProject(project.body, settings.projectId);
  if (!checked.ok) {
    return checked.reason === 'malformed_response'
      ? scopeFailure('error', 'malformed_response')
      : scopeFailure('project_not_verified', checked.reason);
  }
  if (checked.project.recordingIds === null) {
    // Without the project's list nothing can be shown to belong to the project.
    return scopeFailure('project_not_verified', 'membership_unverifiable');
  }
  if (checked.project.recordingIds.size > MAX_PROJECT_RECORDINGS) {
    return scopeFailure('error', 'project_too_large');
  }
  return {
    ok: true,
    scope: {
      settings,
      supabase,
      dataOrigin: membership.dataOrigin,
      project: checked.project,
      recordingIds: [...checked.project.recordingIds].sort(),
    },
  };
}
