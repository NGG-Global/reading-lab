// The Pupil Cloud connection test: validation only. It reads two documented
// resources (the configured workspace and the configured project), creates,
// changes and downloads nothing, and returns fixed codes only.

import type { FetchLike, JsonFetchResult } from './boundedFetch.ts';
import {
  initialChecks,
  type ConnectionReason,
  type ConnectionState,
  type ConnectionTestResult,
} from './connectionResult.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { checkProject, checkWorkspace } from './projectScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import { readPupilSettings, type EnvReader } from './pupilSettings.ts';
import { readBearerToken, readSupabaseAccessSettings, verifyStudyAdmin } from './studyAccess.ts';
import { isJsonObject, isUuid, sameUuid } from './validation.ts';

export interface ConnectionTestDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
}

/** Per request to Supabase (session, membership, study). */
export const SUPABASE_TIMEOUT_MS = 5_000;
/** Per request to Pupil Cloud. Two requests at most, so the test ends well within 30 s. */
export const PUPIL_TIMEOUT_MS = 8_000;

/** The only accepted body: `{"studyId": "<uuid>"}`. Any other key rejects the request. */
export function parseConnectionTestRequest(body: unknown): string | null {
  if (!isJsonObject(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'studyId' || !isUuid(body.studyId)) return null;
  return body.studyId;
}

type UpstreamFailure = Exclude<JsonFetchResult, { kind: 'ok' }>;

function transientReason(failure: UpstreamFailure): ConnectionReason {
  switch (failure.kind) {
    case 'timeout':
      return 'upstream_timeout';
    case 'malformed':
      return 'malformed_response';
    case 'network_error':
      return 'upstream_unavailable';
    case 'http_error':
      return failure.status === 429 ? 'rate_limited' : 'upstream_unavailable';
  }
}

function retryAfterOf(failure: UpstreamFailure): number | null {
  return failure.kind === 'http_error' && failure.status === 429 ? failure.retryAfterSeconds : null;
}

/**
 * Order of checks (each one only after the previous passed):
 * 1. the caller's session (bearer token) and request body;
 * 2. active `admin` membership in the requested study, read with the caller's JWT;
 * 3. server-side settings (enabled flag, token, workspace, project, study);
 * 4. the requested study is the configured study;
 * 5. `GET /workspaces/{PUPIL_WORKSPACE_ID}` – token accepted, workspace verified;
 * 6. `GET /workspaces/{PUPIL_WORKSPACE_ID}/projects/{PUPIL_PROJECT_ID}` – project verified.
 * Configuration problems are reported only to verified administrators.
 */
export async function handleConnectionTest(
  request: Request,
  deps: ConnectionTestDependencies,
): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();

  const checks = initialChecks();
  const finish = (
    state: ConnectionState,
    reason: ConnectionReason | null,
    status = 200,
    extra: { projectRecordingCount?: number | null; retryAfterSeconds?: number | null } = {},
  ): Response => {
    const result: ConnectionTestResult = {
      state,
      reason,
      checks: { ...checks },
      projectRecordingCount: extra.projectRecordingCount ?? null,
      retryAfterSeconds: extra.retryAfterSeconds ?? null,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, status);
  };

  try {
    if (request.method !== 'POST') return finish('error', 'invalid_request', 405);

    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return finish('unauthorized', 'not_authenticated', 401);
    const studyId = parseConnectionTestRequest(await readSmallJsonBody(request));
    if (studyId === null) return finish('error', 'invalid_request', 400);

    const supabase = readSupabaseAccessSettings(deps.env);
    if (supabase === null) return finish('error', 'membership_check_unavailable', 503);

    const membership = await verifyStudyAdmin({
      settings: supabase,
      accessToken,
      studyId,
      fetchFn: deps.fetchFn,
      timeoutMs: deps.supabaseTimeoutMs ?? SUPABASE_TIMEOUT_MS,
    });
    if (!membership.ok) {
      switch (membership.reason) {
        case 'not_authenticated':
          return finish('unauthorized', 'not_authenticated', 401);
        case 'membership_check_unavailable':
          checks.membership = 'incomplete';
          return finish('error', 'membership_check_unavailable', 503);
        default:
          checks.membership = 'failed';
          // verifyStudyAdmin refuses other roles as not_admin; not_writer cannot occur here.
          return finish(
            'unauthorized',
            membership.reason === 'not_writer' ? 'not_admin' : membership.reason,
            403,
          );
      }
    }
    checks.membership = 'passed';

    const configured = readPupilSettings(deps.env);
    if (!configured.ok) {
      checks.configuration = 'failed';
      return finish('not_configured', configured.reason);
    }
    checks.configuration = 'passed';
    const { settings } = configured;

    if (!sameUuid(studyId, settings.authorizedStudyId)) {
      checks.study = 'failed';
      return finish('unauthorized', 'wrong_study', 403);
    }
    checks.study = 'passed';

    const pupilTimeoutMs = deps.pupilTimeoutMs ?? PUPIL_TIMEOUT_MS;

    // 5. Workspace: the token is accepted and the configured workspace is reachable.
    const workspace = await getPupilResource(
      { kind: 'workspace', workspaceId: settings.workspaceId },
      settings.token,
      deps.fetchFn,
      pupilTimeoutMs,
    );
    if (workspace.kind !== 'ok') {
      if (workspace.kind === 'http_error' && workspace.status === 401) {
        checks.token = 'failed';
        return finish('unauthorized', 'token_rejected');
      }
      if (workspace.kind === 'http_error' && workspace.status === 403) {
        checks.token = 'passed';
        checks.workspace = 'failed';
        return finish('unauthorized', 'workspace_forbidden');
      }
      if (workspace.kind === 'http_error' && workspace.status === 404) {
        checks.workspace = 'failed';
        return finish('project_not_verified', 'workspace_not_found');
      }
      checks.token = 'incomplete';
      checks.workspace = 'incomplete';
      return finish('error', transientReason(workspace), 200, {
        retryAfterSeconds: retryAfterOf(workspace),
      });
    }
    checks.token = 'passed';
    const workspaceCheck = checkWorkspace(workspace.body, settings.workspaceId);
    if (!workspaceCheck.ok) {
      if (workspaceCheck.reason === 'malformed_response') {
        checks.workspace = 'incomplete';
        return finish('partial', 'malformed_response');
      }
      checks.workspace = 'failed';
      return finish('project_not_verified', workspaceCheck.reason);
    }
    checks.workspace = 'passed';

    // 6. Project: read through the workspace-scoped path only.
    const project = await getPupilResource(
      { kind: 'project', workspaceId: settings.workspaceId, projectId: settings.projectId },
      settings.token,
      deps.fetchFn,
      pupilTimeoutMs,
    );
    if (project.kind !== 'ok') {
      if (project.kind === 'http_error' && project.status === 401) {
        checks.token = 'failed';
        return finish('unauthorized', 'token_rejected');
      }
      if (project.kind === 'http_error' && project.status === 403) {
        checks.project = 'failed';
        return finish('unauthorized', 'project_forbidden');
      }
      if (project.kind === 'http_error' && project.status === 404) {
        checks.project = 'failed';
        return finish('project_not_verified', 'project_not_found');
      }
      checks.project = 'incomplete';
      return finish('partial', transientReason(project), 200, {
        retryAfterSeconds: retryAfterOf(project),
      });
    }
    const projectCheck = checkProject(project.body, settings.projectId);
    if (!projectCheck.ok) {
      if (projectCheck.reason === 'malformed_response') {
        checks.project = 'incomplete';
        return finish('partial', 'malformed_response');
      }
      checks.project = 'failed';
      return finish('project_not_verified', projectCheck.reason);
    }
    checks.project = 'passed';
    return finish('connected', null, 200, {
      projectRecordingCount: projectCheck.project.recordingIds?.size ?? null,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return finish('error', 'upstream_unavailable', 500);
  }
}
