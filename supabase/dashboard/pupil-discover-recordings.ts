// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-discover-recordings" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   supabase/functions/_shared/boundedFetch.ts
//   supabase/functions/_shared/http.ts
//   supabase/functions/_shared/validation.ts
//   supabase/functions/_shared/projectScope.ts
//   supabase/functions/_shared/pupilCloudClient.ts
//   supabase/functions/_shared/pupilSettings.ts
//   supabase/functions/_shared/studyAccess.ts
//   supabase/functions/_shared/integrationScope.ts
//   supabase/functions/_shared/recordingMetadata.ts
//   supabase/functions/_shared/recordingScope.ts
//   supabase/functions/_shared/recordingReader.ts
//   supabase/functions/_shared/discovery.ts
//   supabase/functions/pupil-discover-recordings/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-discover-recordings", replace the editor content with this
// whole file, and keep JWT verification enabled.
// It contains no keys, tokens, project URLs or identifiers: every setting is an
// Edge Function secret. Instructions (Hebrew): docs/pupil-edge-functions-setup.md
// =============================================================================

// ---- supabase/functions/_shared/boundedFetch.ts ------------------------------

// GET requests with a time limit, no redirects and a size limit on the response.
// The result is a classification only: callers never see a raw upstream error.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type JsonFetchResult =
  | { kind: 'ok'; body: unknown }
  | {
      kind: 'http_error';
      status: number;
      retryAfterSeconds: number | null;
      /** Only from `postJson`: the PostgreSQL error code (SQLSTATE) of a Data API error. */
      errorCode?: string | null;
    }
  | { kind: 'timeout' }
  | { kind: 'network_error' }
  | { kind: 'malformed' };

/** Responses larger than this are not read (1 MiB). */
export const MAX_RESPONSE_BYTES = 1_048_576;

/** Upper bound for a reported `Retry-After` value, in seconds. */
const MAX_RETRY_AFTER_SECONDS = 3600;

class ResponseTooLarge extends Error {}


/** Accepts only the delay-seconds form of `Retry-After`. */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\d{1,9}$/.test(value.trim())) return null;
  return Math.min(Number(value.trim()), MAX_RETRY_AFTER_SECONDS);
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is not needed; a failure to cancel changes nothing.
  }
}

export async function readTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ResponseTooLarge();
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Sends one GET request and parses a JSON response of status 200.
 *
 * - `redirect: 'manual'`: a redirect is reported as an HTTP status and never followed,
 *   so the request cannot be moved to another host.
 * - The time limit covers the whole exchange, including reading the body.
 * - Nothing is retried: the caller decides, and the connection test never retries.
 */
export async function fetchJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'network_error' };
    }
    if (response.status !== 200) {
      await discardBody(response);
      return {
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
      };
    }
    let text: string;
    try {
      text = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'malformed' };
    }
    try {
      return { kind: 'ok', body: JSON.parse(text) as unknown };
    } catch {
      return { kind: 'malformed' };
    }
  } finally {
    clearTimeout(timer);
  }
}

// ---- supabase/functions/_shared/http.ts --------------------------------------

// Response helpers for browser-invoked Edge Functions.

/**
 * CORS for `supabase.functions.invoke` from the published site. Authorization is by
 * the bearer token, never by cookies, so the origin is not an authorization factor.
 */
export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '600',
};

export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

export function preflightResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Requests larger than this are rejected without parsing. */
export const MAX_REQUEST_BYTES = 1024;

/**
 * Reads a small JSON request body; `undefined` when it is missing, too large or
 * invalid. The limit is 1 KiB unless a function states a larger one.
 */
export async function readSmallJsonBody(
  request: Request,
  maxBytes: number = MAX_REQUEST_BYTES,
): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return undefined;
  let text: string;
  try {
    text = await request.text();
  } catch {
    return undefined;
  }
  if (text.length === 0 || new TextEncoder().encode(text).byteLength > maxBytes) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// ---- supabase/functions/_shared/validation.ts --------------------------------

// Small validation helpers shared by the Edge Functions. No I/O.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID string (any letter case). */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** UUIDs are compared case-insensitively; both values must already be valid UUIDs. */
export function sameUuid(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** A plain JSON object (not null, not an array). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---- supabase/functions/_shared/projectScope.ts ------------------------------

// Verification of the research scope: the configured workspace and the configured
// Pupil Cloud project. The project is identified by its UUID; its display name is
// compared as well, only as a guard against a UUID of another study's project
// being configured by mistake. A mismatch of either fails closed.


/** The display name of the authorized Pupil Cloud project. Not an identifier. */
export const AUTHORIZED_PROJECT_NAME = 'daniel test';

export type WorkspaceCheck =
  | { ok: true }
  | { ok: false; reason: 'workspace_mismatch' | 'workspace_not_found' | 'malformed_response' };

/** `result` of `GET /workspaces/{workspace_id}` (schema `WorkspaceResponse`). */
export function checkWorkspace(result: unknown, expectedWorkspaceId: string): WorkspaceCheck {
  if (!isJsonObject(result) || !isUuid(result.id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedWorkspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  // A deleted workspace is not a valid scope, whatever else it returns.
  if (result.deleted_at !== undefined && result.deleted_at !== null) {
    return { ok: false, reason: 'workspace_not_found' };
  }
  return { ok: true };
}

export interface VerifiedProject {
  /** Lower-case project UUID. */
  id: string;
  /** Lower-case UUIDs from `recording_ids`; `null` when the field was absent. */
  recordingIds: ReadonlySet<string> | null;
}

export type ProjectCheck =
  | { ok: true; project: VerifiedProject }
  | {
      ok: false;
      reason: 'project_mismatch' | 'project_name_mismatch' | 'project_not_found' | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/projects/{project_id}` (schema
 * `Project`). The schema has no workspace field: membership of the project in the
 * workspace rests on the workspace-scoped path, after the workspace itself was
 * verified. The name must equal `daniel test` exactly – no trimming, no case folding.
 */
export function checkProject(result: unknown, expectedProjectId: string): ProjectCheck {
  if (!isJsonObject(result) || !isUuid(result.id) || typeof result.name !== 'string') {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedProjectId)) return { ok: false, reason: 'project_mismatch' };
  if (result.deleted_by_user_id !== undefined && result.deleted_by_user_id !== null) {
    return { ok: false, reason: 'project_not_found' };
  }
  if (result.name !== AUTHORIZED_PROJECT_NAME) {
    return { ok: false, reason: 'project_name_mismatch' };
  }
  let recordingIds: Set<string> | null = null;
  if (result.recording_ids !== undefined) {
    if (!Array.isArray(result.recording_ids)) return { ok: false, reason: 'malformed_response' };
    recordingIds = new Set();
    for (const id of result.recording_ids as unknown[]) {
      if (!isUuid(id)) return { ok: false, reason: 'malformed_response' };
      recordingIds.add(id.toLowerCase());
    }
  }
  return { ok: true, project: { id: result.id.toLowerCase(), recordingIds } };
}

// ---- supabase/functions/_shared/pupilCloudClient.ts --------------------------

// Read-only access to the Pupil Cloud API. The base URL is fixed in code and the
// paths are built from validated UUIDs only; nothing here accepts a URL, a path or
// an identifier from a request.
//
// Source: the official OpenAPI (Swagger 2.0) document of the Pupil Cloud API,
// https://api.cloud.pupil-labs.com/v2/swagger.json (host api.cloud.pupil-labs.com,
// basePath /v2, API key in the `api-key` header). See docs/pupil-cloud-api.md.


export const PUPIL_CLOUD_API_BASE = 'https://api.cloud.pupil-labs.com/v2';

/**
 * The documented GET endpoints the functions use, and nothing else:
 * the workspace and the project (connection test, discovery, synchronisation), and a
 * single recording or wearer of the workspace (discovery, synchronisation – only for
 * recordings the verified project lists). The workspace recordings listing is not
 * among them and cannot be requested.
 */
export type PupilEndpoint =
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'project'; workspaceId: string; projectId: string }
  | { kind: 'recording'; workspaceId: string; recordingId: string }
  | { kind: 'wearer'; workspaceId: string; wearerId: string };

function checkedUuid(value: string, what: string): string {
  if (!isUuid(value)) throw new Error(`invalid ${what} identifier`);
  return value.toLowerCase();
}

/** Builds the URL of an allowed endpoint. Throws for anything but valid UUIDs. */
export function pupilEndpointUrl(endpoint: PupilEndpoint): string {
  const workspace = `${PUPIL_CLOUD_API_BASE}/workspaces/${checkedUuid(endpoint.workspaceId, 'workspace')}`;
  switch (endpoint.kind) {
    case 'workspace':
      return workspace;
    case 'project':
      return `${workspace}/projects/${checkedUuid(endpoint.projectId, 'project')}`;
    case 'recording':
      return `${workspace}/recordings/${checkedUuid(endpoint.recordingId, 'recording')}`;
    case 'wearer':
      return `${workspace}/wearers/${checkedUuid(endpoint.wearerId, 'wearer')}`;
  }
}

/**
 * GET of an allowed endpoint. A successful response is the documented envelope
 * `{ code, result, status }`; only `result` is returned, and only to the caller in
 * this module graph – never to the browser.
 */
export async function getPupilResource(
  endpoint: PupilEndpoint,
  token: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const response = await fetchJson(
    fetchFn,
    pupilEndpointUrl(endpoint),
    { 'api-key': token, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind !== 'ok') return response;
  if (!isJsonObject(response.body) || !('result' in response.body)) return { kind: 'malformed' };
  return { kind: 'ok', body: response.body.result };
}

// ---- supabase/functions/_shared/pupilSettings.ts -----------------------------

// Server-side settings of the Pupil Cloud integration (Supabase Edge Function secrets).
// They are read on the server only; the browser never sends or receives them.


export type EnvReader = (name: string) => string | undefined;

/** The only settings the integration reads. Nothing else selects a workspace or project. */
export const PUPIL_SETTING_NAMES = [
  'PUPIL_INTEGRATION_ENABLED',
  'PUPIL_CLOUD_TOKEN',
  'PUPIL_WORKSPACE_ID',
  'PUPIL_PROJECT_ID',
  'PUPIL_AUTHORIZED_STUDY_ID',
] as const;

export interface PupilSettings {
  token: string;
  workspaceId: string;
  projectId: string;
  authorizedStudyId: string;
}

export type PupilSettingsResult =
  | { ok: true; settings: PupilSettings }
  | { ok: false; reason: 'integration_disabled' | 'missing_configuration' | 'invalid_configuration' };

// Visible ASCII without spaces: safe as an HTTP header value. The token format itself
// is not documented, so only its length and characters are checked.
const TOKEN_PATTERN = /^[\x21-\x7e]{8,4096}$/;

/**
 * Reads and validates the settings. Fails closed: the integration is enabled only by
 * the exact value `true`, and any missing or malformed value stops the check.
 */
export function readPupilSettings(env: EnvReader): PupilSettingsResult {
  if (env('PUPIL_INTEGRATION_ENABLED') !== 'true') {
    return { ok: false, reason: 'integration_disabled' };
  }
  const token = env('PUPIL_CLOUD_TOKEN');
  const workspaceId = env('PUPIL_WORKSPACE_ID');
  const projectId = env('PUPIL_PROJECT_ID');
  const authorizedStudyId = env('PUPIL_AUTHORIZED_STUDY_ID');
  if (!token || !workspaceId || !projectId || !authorizedStudyId) {
    return { ok: false, reason: 'missing_configuration' };
  }
  if (
    !TOKEN_PATTERN.test(token) ||
    !isUuid(workspaceId) ||
    !isUuid(projectId) ||
    !isUuid(authorizedStudyId)
  ) {
    return { ok: false, reason: 'invalid_configuration' };
  }
  return { ok: true, settings: { token, workspaceId, projectId, authorizedStudyId } };
}

// ---- supabase/functions/_shared/studyAccess.ts -------------------------------

// Checks, with the caller's own session, that the caller is an active administrator
// of the requested study. Every request carries the caller's JWT and the project's
// publishable key, so Row Level Security applies exactly as in the browser. No
// service-role or secret key is used: the database decides, not the client.


export interface SupabaseAccessSettings {
  /** Project origin, e.g. https://<project-ref>.supabase.co (provided by the platform). */
  url: string;
  publishableKey: string;
}

/** Roles of an active study membership (study_members.role). */
export type StudyRole = 'admin' | 'researcher' | 'viewer';

/** Classification of a study (studies.data_origin); only `study` may hold real data. */
export type StudyDataOrigin = 'synthetic' | 'imported' | 'study';

export type MembershipFailure =
  | 'not_authenticated'
  | 'not_member'
  | 'not_admin'
  | 'not_writer'
  | 'study_archived'
  | 'membership_check_unavailable';

export type MembershipOutcome =
  | { ok: true; role: StudyRole; dataOrigin: StudyDataOrigin }
  | { ok: false; reason: MembershipFailure };

const HEADER_SAFE = /^[\x21-\x7e]{1,4096}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_JWT_LENGTH = 8192;

function usablePublishableKey(value: unknown): value is string {
  // A secret key must never be used here, even if it was stored by mistake.
  return typeof value === 'string' && HEADER_SAFE.test(value) && !value.startsWith('sb_secret_');
}

/**
 * The project URL and publishable key that the platform provides to every Edge
 * Function: `SUPABASE_PUBLISHABLE_KEYS` (JSON, key `default`), or the single-key
 * fallbacks `SUPABASE_PUBLISHABLE_KEY` and the legacy `SUPABASE_ANON_KEY`.
 */
export function readSupabaseAccessSettings(env: EnvReader): SupabaseAccessSettings | null {
  const rawUrl = env('SUPABASE_URL');
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== '/'
  ) {
    return null;
  }

  let publishableKey: string | null = null;
  const keys = env('SUPABASE_PUBLISHABLE_KEYS');
  if (keys) {
    try {
      const parsed: unknown = JSON.parse(keys);
      if (isJsonObject(parsed) && usablePublishableKey(parsed.default)) {
        publishableKey = parsed.default;
      }
    } catch {
      publishableKey = null;
    }
  }
  if (publishableKey === null) {
    for (const name of ['SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY']) {
      const value = env(name);
      if (usablePublishableKey(value)) {
        publishableKey = value;
        break;
      }
    }
  }
  return publishableKey === null ? null : { url: url.origin, publishableKey };
}

/** The caller's access token from `Authorization: Bearer <jwt>`, or `null`. */
export function readBearerToken(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_JWT_LENGTH || !JWT_PATTERN.test(token)) return null;
  return token;
}

interface StudyAccessRequest {
  settings: SupabaseAccessSettings;
  accessToken: string;
  /** A validated UUID. */
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

const STUDY_ROLES: readonly StudyRole[] = ['admin', 'researcher', 'viewer'];
const DATA_ORIGINS: readonly StudyDataOrigin[] = ['synthetic', 'imported', 'study'];

/**
 * 1. `GET /auth/v1/user` – the session is valid and belongs to a signed-in,
 *    non-anonymous user. Only the user id is read.
 * 2. `study_members` – the caller's own membership in the requested study is active
 *    and its role is one of `allowedRoles`.
 * 3. `studies` – the study is readable and not archived; its data classification is
 *    returned for the caller to decide on.
 */
export async function verifyStudyMembership(
  { settings, accessToken, studyId, fetchFn, timeoutMs }: StudyAccessRequest,
  allowedRoles: readonly StudyRole[],
  refusal: 'not_admin' | 'not_writer',
): Promise<MembershipOutcome> {
  const headers = {
    apikey: settings.publishableKey,
    authorization: `Bearer ${accessToken}`,
    accept: 'application/json',
  };
  const unavailable: MembershipOutcome = { ok: false, reason: 'membership_check_unavailable' };
  const notAuthenticated: MembershipOutcome = { ok: false, reason: 'not_authenticated' };
  const notMember: MembershipOutcome = { ok: false, reason: 'not_member' };

  const user = await fetchJson(fetchFn, `${settings.url}/auth/v1/user`, headers, timeoutMs);
  if (user.kind === 'http_error' && (user.status === 401 || user.status === 403)) {
    return notAuthenticated;
  }
  if (user.kind !== 'ok' || !isJsonObject(user.body) || !isUuid(user.body.id)) return unavailable;
  if (user.body.is_anonymous === true) return notAuthenticated;
  const userId = user.body.id;

  const members = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/study_members?select=role,status&study_id=eq.${studyId}&user_id=eq.${userId}`,
    headers,
    timeoutMs,
  );
  if (members.kind === 'http_error' && members.status === 401) return notAuthenticated;
  if (members.kind !== 'ok' || !Array.isArray(members.body)) return unavailable;
  if (members.body.length === 0) return notMember;
  const [membership] = members.body as unknown[];
  if (members.body.length > 1 || !isJsonObject(membership)) return unavailable;
  if (membership.status !== 'active') return notMember;
  const role = STUDY_ROLES.find((candidate) => candidate === membership.role);
  if (role === undefined) return unavailable;
  if (!allowedRoles.includes(role)) return { ok: false, reason: refusal };

  const studies = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/studies?select=id,archived_at,data_origin&id=eq.${studyId}`,
    headers,
    timeoutMs,
  );
  if (studies.kind === 'http_error' && studies.status === 401) return notAuthenticated;
  if (studies.kind !== 'ok' || !Array.isArray(studies.body)) return unavailable;
  if (studies.body.length === 0) return notMember;
  const [study] = studies.body as unknown[];
  if (studies.body.length > 1 || !isJsonObject(study) || !isUuid(study.id)) return unavailable;
  if (!sameUuid(study.id, studyId)) return unavailable;
  if (study.archived_at !== null) return { ok: false, reason: 'study_archived' };
  const dataOrigin = DATA_ORIGINS.find((candidate) => candidate === study.data_origin);
  if (dataOrigin === undefined) return unavailable;
  return { ok: true, role, dataOrigin };
}

/** The connection test: active administrators only. */
export function verifyStudyAdmin(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin'], 'not_admin');
}

/** Discovery and synchronisation: members who may change the study's data. */
export function verifyStudyWriter(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin', 'researcher'], 'not_writer');
}

// ---- supabase/functions/_shared/integrationScope.ts --------------------------

// The checks every Phase 10A request passes before Pupil Cloud is asked for any
// recording: the caller's session, an active admin or researcher membership of a
// non-archived study (read under Row Level Security with the caller's JWT), the
// server-side settings, the configured study, and the configured project read
// through the workspace-scoped path. Shared by discovery and synchronisation.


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

// ---- supabase/functions/_shared/recordingMetadata.ts -------------------------

// Normalisation of Pupil Cloud recording and wearer metadata (Phase 10A).
//
// Only an allowlist of fields is read from an upstream response, and every value
// is validated before it is used. Names, files, URLs, thumbnails, template data,
// device details and photographs are never read. The research participant code
// is the wearer name, accepted only when it looks like a code (see below).


/** The time zone of the laboratory: local experiment dates are derived in it. */
export const RESEARCH_TIME_ZONE = 'Asia/Jerusalem';

/**
 * A participant code as the database accepts it (participants_code_valid), and with
 * at least one digit. The second rule keeps a wearer name that is a personal name
 * ("Dana", "Lab tablet") out of every response: such a name is never returned.
 */
const PARTICIPANT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** Upper bound of `recordings.duration_seconds` (numeric(9,3)). */
const MAX_DURATION_SECONDS = 999_999.999;

/** RFC 3339 date-time with an explicit offset, as the specification's `date-time`. */
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * The research participant code stored in the wearer name, exactly as entered:
 * no trimming, no case folding, no removal of leading zeros. `null` when the name
 * is not a valid code; the name itself is then discarded.
 */
export function participantCodeFromWearerName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  if (!PARTICIPANT_CODE_PATTERN.test(name) || !/\d/.test(name)) return null;
  return name;
}

/**
 * `duration_ns` (integer nanoseconds) in seconds, rounded to milliseconds.
 * `null` when the value is missing, not a non-negative integer, or out of range.
 */
export function durationSecondsFromNs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  const seconds = Math.round(value / 1_000_000) / 1000;
  return seconds <= MAX_DURATION_SECONDS ? seconds : null;
}

export interface RecordingTime {
  /** The original `recorded_at` value, unchanged. */
  recordedAt: string;
  /** Local experiment date in Asia/Jerusalem (YYYY-MM-DD). */
  localDate: string;
  /** Local start time in Asia/Jerusalem (HH:MM:SS, 24-hour clock). */
  localTime: string;
}

const LOCAL_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: RESEARCH_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Date and time of an instant in the research time zone. */
export function toResearchLocalTime(instant: Date): { localDate: string; localTime: string } {
  const parts = new Map<string, string>(
    LOCAL_FORMAT.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  const get = (type: string) => parts.get(type) ?? '';
  return {
    localDate: `${get('year')}-${get('month')}-${get('day')}`,
    localTime: `${get('hour')}:${get('minute')}:${get('second')}`,
  };
}

/**
 * Validates `recorded_at` and derives the local date and time. The original string is
 * kept as the stored value; an invalid or implausible value gives `null`.
 */
export function normalizeRecordedAt(value: unknown): RecordingTime | null {
  if (typeof value !== 'string') return null;
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  // A day that does not exist (31 February) is rolled over by Date; reject it.
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1) return null;
  return { recordedAt: value, ...toResearchLocalTime(instant) };
}

/** Processing state from `gazepipeline_status`, or `is_processed` when it is absent. */
export type RecordingProcessing = 'processed' | 'processing' | 'error' | 'unknown';

export function processingOf(recording: Record<string, unknown>): RecordingProcessing {
  switch (recording.gazepipeline_status) {
    case 'done':
      return 'processed';
    case 'queued':
    case 'processing':
      return 'processing';
    case 'error':
      return 'error';
    default:
      return recording.is_processed === true ? 'processed' : 'unknown';
  }
}

/**
 * `available` – uploaded and not in the trash; `upload_incomplete` – the upload has
 * not finished (`is_uploaded` false); `trashed` – moved to the trash in Pupil Cloud.
 */
export type RecordingAvailability = 'available' | 'upload_incomplete' | 'trashed';

export function availabilityOf(recording: Record<string, unknown>): RecordingAvailability {
  if (recording.trashed_at !== undefined && recording.trashed_at !== null) return 'trashed';
  return recording.is_uploaded === false ? 'upload_incomplete' : 'available';
}

/** The allowlisted fields of a recording detail, already validated. */
export interface RecordingFields {
  wearerId: string | null;
  time: RecordingTime | null;
  durationSeconds: number | null;
  processing: RecordingProcessing;
  availability: RecordingAvailability;
}

/** Reads the allowlisted fields of `RecordingWithFilesResponse`. Nothing else is kept. */
export function readRecordingFields(result: Record<string, unknown>): RecordingFields {
  return {
    wearerId: isUuid(result.wearer_id) ? result.wearer_id.toLowerCase() : null,
    time: normalizeRecordedAt(result.recorded_at),
    durationSeconds: durationSecondsFromNs(result.duration_ns),
    processing: processingOf(result),
    availability: availabilityOf(result),
  };
}

export type WearerCheck =
  | { ok: true; participantCode: string | null }
  | { ok: false; reason: 'workspace_mismatch' | 'wearer_mismatch' | 'malformed_response' };

/**
 * `result` of `GET /workspaces/{ws}/wearers/{id}` (schema `Wearer`). Only `id`,
 * `workspace_id` and `name` are read; the photo and every other field are ignored.
 */
export function readWearer(result: unknown, wearerId: string, workspaceId: string): WearerCheck {
  if (!isJsonObject(result) || !isUuid(result.id) || typeof result.name !== 'string') {
    return { ok: false, reason: 'malformed_response' };
  }
  if (result.id.toLowerCase() !== wearerId.toLowerCase()) return { ok: false, reason: 'wearer_mismatch' };
  if (result.workspace_id !== undefined && result.workspace_id !== null) {
    if (!isUuid(result.workspace_id) || result.workspace_id.toLowerCase() !== workspaceId.toLowerCase()) {
      return { ok: false, reason: 'workspace_mismatch' };
    }
  }
  return { ok: true, participantCode: participantCodeFromWearerName(result.name) };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * An opaque, stable reference to a wearer within the authorized project: lets the
 * application notice two wearers with the same code without receiving a Pupil Cloud
 * identifier. 16 hexadecimal characters of SHA-256 over the project and wearer UUIDs.
 */
export async function wearerReference(projectId: string, wearerId: string): Promise<string> {
  const hash = await sha256Hex(`wearer:${projectId.toLowerCase()}:${wearerId.toLowerCase()}`);
  return hash.slice(0, 16);
}

/** A short fingerprint of the project's recording list, to notice changes between batches. */
export async function recordingListFingerprint(sortedIds: readonly string[]): Promise<string> {
  const hash = await sha256Hex(`recordings:${sortedIds.join(',')}`);
  return hash.slice(0, 16);
}

// ---- supabase/functions/_shared/recordingScope.ts ----------------------------

// Recording membership in the authorized project (Phase 10A discovery and
// synchronisation). A recording is processed only if (1) the verified project lists
// it, and (2) its own metadata names the same recording and the configured
// workspace. Anything else fails closed.


/** Gate before any request for a single recording. */
export function isRecordingInProject(project: VerifiedProject, recordingId: string): boolean {
  return (
    project.recordingIds !== null &&
    isUuid(recordingId) &&
    project.recordingIds.has(recordingId.toLowerCase())
  );
}

export type RecordingDetailCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'recording_not_in_project'
        | 'recording_mismatch'
        | 'workspace_mismatch'
        | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/recordings/{recording_id}` (schema
 * `RecordingWithFilesResponse`), checked again after the request: the same id, the
 * configured workspace, and still a member of the verified project.
 */
export function checkRecordingDetail(
  result: unknown,
  requestedId: string,
  project: VerifiedProject,
  workspaceId: string,
): RecordingDetailCheck {
  if (!isRecordingInProject(project, requestedId)) {
    return { ok: false, reason: 'recording_not_in_project' };
  }
  if (!isJsonObject(result) || !isUuid(result.id) || !isUuid(result.workspace_id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, requestedId)) return { ok: false, reason: 'recording_mismatch' };
  if (!sameUuid(result.workspace_id, workspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  return { ok: true };
}

// ---- supabase/functions/_shared/recordingReader.ts ---------------------------

// Reads the metadata of recordings of the authorized project, one recording at a
// time, with a bounded number of parallel requests and a cache of wearer lookups
// that lives for one request only. Used by discovery and by synchronisation, so
// that both apply exactly the same scope checks and the same allowlist.
//
// Requests per recording: GET /workspaces/{ws}/recordings/{rid} and, unless the
// wearer was already read in this request, GET /workspaces/{ws}/wearers/{wid}.
// A recording is requested only if the verified project lists it.


/** Why the metadata of one recording could not be used, or what is missing in it. */
export const RECORDING_ISSUES = [
  // the recording could not be read
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'scope_mismatch',
  'fetch_timeout',
  'fetch_failed',
  // read, but incomplete
  'wearer_missing',
  'wearer_unavailable',
  'wearer_name_invalid',
  'recorded_at_missing',
  'duration_missing',
] as const;
export type RecordingIssue = (typeof RECORDING_ISSUES)[number];

/** The normalised, allowlisted metadata of one project recording. */
export interface ProjectRecording {
  /** Lower-case Pupil Cloud recording UUID. */
  recordingId: string;
  /** The wearer name when it is a valid participant code; otherwise `null`. */
  participantCode: string | null;
  /** Opaque wearer reference (never the Pupil Cloud wearer identifier). */
  wearerRef: string | null;
  time: RecordingTime | null;
  durationSeconds: number | null;
  processing: RecordingProcessing;
  availability: RecordingAvailability;
  /** Missing or invalid values; the recording itself was read. */
  issues: RecordingIssue[];
}

export type RecordingReadOutcome =
  | { kind: 'retrieved'; recording: ProjectRecording }
  | { kind: 'failed'; recordingId: string; issue: RecordingIssue }
  | { kind: 'rate_limited'; recordingId: string; retryAfterSeconds: number | null };

type WearerOutcome =
  | { kind: 'ok'; participantCode: string | null }
  | { kind: 'unavailable' }
  | { kind: 'rate_limited'; retryAfterSeconds: number | null };

export interface RecordingReaderContext {
  token: string;
  workspaceId: string;
  project: VerifiedProject;
  fetchFn: FetchLike;
  timeoutMs: number;
  /** Wearer lookups of this request, by wearer UUID. Never shared between requests. */
  wearers: Map<string, Promise<WearerOutcome>>;
}

export function createReaderContext(
  options: Omit<RecordingReaderContext, 'wearers'>,
): RecordingReaderContext {
  return { ...options, wearers: new Map() };
}

function readWearerOnce(context: RecordingReaderContext, wearerId: string): Promise<WearerOutcome> {
  const cached = context.wearers.get(wearerId);
  if (cached) return cached;
  const pending = (async (): Promise<WearerOutcome> => {
    const response = await getPupilResource(
      { kind: 'wearer', workspaceId: context.workspaceId, wearerId },
      context.token,
      context.fetchFn,
      context.timeoutMs,
    );
    if (response.kind === 'http_error' && response.status === 429) {
      return { kind: 'rate_limited', retryAfterSeconds: response.retryAfterSeconds };
    }
    if (response.kind !== 'ok') return { kind: 'unavailable' };
    const wearer = readWearer(response.body, wearerId, context.workspaceId);
    return wearer.ok ? { kind: 'ok', participantCode: wearer.participantCode } : { kind: 'unavailable' };
  })();
  context.wearers.set(wearerId, pending);
  return pending;
}

/** Reads one recording of the verified project and its wearer. Never throws. */
export async function readProjectRecording(
  context: RecordingReaderContext,
  recordingId: string,
): Promise<RecordingReadOutcome> {
  const id = recordingId.toLowerCase();
  if (!isRecordingInProject(context.project, id)) {
    return { kind: 'failed', recordingId: id, issue: 'recording_not_in_project' };
  }
  const response = await getPupilResource(
    { kind: 'recording', workspaceId: context.workspaceId, recordingId: id },
    context.token,
    context.fetchFn,
    context.timeoutMs,
  );
  if (response.kind !== 'ok') {
    if (response.kind === 'http_error') {
      if (response.status === 429) {
        return { kind: 'rate_limited', recordingId: id, retryAfterSeconds: response.retryAfterSeconds };
      }
      if (response.status === 404 || response.status === 410) {
        return { kind: 'failed', recordingId: id, issue: 'recording_not_found' };
      }
      if (response.status === 401 || response.status === 403) {
        return { kind: 'failed', recordingId: id, issue: 'access_denied' };
      }
      return { kind: 'failed', recordingId: id, issue: 'fetch_failed' };
    }
    return {
      kind: 'failed',
      recordingId: id,
      issue: response.kind === 'timeout' ? 'fetch_timeout' : 'fetch_failed',
    };
  }
  const detail = checkRecordingDetail(response.body, id, context.project, context.workspaceId);
  if (!detail.ok) {
    return {
      kind: 'failed',
      recordingId: id,
      issue: detail.reason === 'malformed_response' ? 'fetch_failed' : 'scope_mismatch',
    };
  }
  // checkRecordingDetail has confirmed an object; only allowlisted fields are read.
  const fields = readRecordingFields(isJsonObject(response.body) ? response.body : {});
  const issues: RecordingIssue[] = [];
  let participantCode: string | null = null;
  let wearerRef: string | null = null;
  if (fields.wearerId === null) {
    issues.push('wearer_missing');
  } else {
    const wearer = await readWearerOnce(context, fields.wearerId);
    if (wearer.kind === 'rate_limited') {
      return { kind: 'rate_limited', recordingId: id, retryAfterSeconds: wearer.retryAfterSeconds };
    }
    if (wearer.kind === 'unavailable') {
      issues.push('wearer_unavailable');
    } else {
      wearerRef = await wearerReference(context.project.id, fields.wearerId);
      participantCode = wearer.participantCode;
      if (participantCode === null) issues.push('wearer_name_invalid');
    }
  }
  if (fields.time === null) issues.push('recorded_at_missing');
  if (fields.durationSeconds === null) issues.push('duration_missing');
  return {
    kind: 'retrieved',
    recording: {
      recordingId: id,
      participantCode,
      wearerRef,
      time: fields.time,
      durationSeconds: fields.durationSeconds,
      processing: fields.processing,
      availability: fields.availability,
      issues,
    },
  };
}

/**
 * Reads recordings with at most `concurrency` requests in flight. `shouldStart` is
 * asked before each recording (the caller's time budget). After a rate limit no
 * further recording is started. Recordings that were not started are reported as
 * `null`; nothing is retried.
 */
export async function readRecordingsBounded(
  context: RecordingReaderContext,
  recordingIds: readonly string[],
  concurrency: number,
  shouldStart: () => boolean,
): Promise<(RecordingReadOutcome | null)[]> {
  const results: (RecordingReadOutcome | null)[] = recordingIds.map(() => null);
  let next = 0;
  let rateLimited = false;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (rateLimited || !shouldStart()) return;
      const index = next;
      next += 1;
      const recordingId = recordingIds[index];
      if (recordingId === undefined) return;
      const outcome = await readProjectRecording(context, recordingId);
      if (outcome.kind === 'rate_limited') rateLimited = true;
      results[index] = outcome;
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, recordingIds.length)) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}

// ---- supabase/functions/_shared/discovery.ts ---------------------------------

// Recording discovery (Phase 10A): reads the recordings of the authorized Pupil
// Cloud project, one bounded batch per request, and returns allowlisted metadata.
// It creates, changes and downloads nothing, in Pupil Cloud or in the database.


/** Recordings read per request. 68 recordings take four requests. */
export const DISCOVERY_BATCH_SIZE = 20;
/** Parallel requests to Pupil Cloud within one batch. */
export const DISCOVERY_CONCURRENCY = 4;
/** No recording is started after this time; the rest is reported as not attempted. */
export const DISCOVERY_BUDGET_MS = 30_000;
export const DISCOVERY_SUPABASE_TIMEOUT_MS = 5_000;
export const DISCOVERY_PUPIL_TIMEOUT_MS = 8_000;

export type DiscoveryState = 'ok' | 'partial' | ScopeFailureState;
export type DiscoveryReason = ScopeFailureReason | 'invalid_request';

export interface DiscoveredItem {
  recordingId: string;
  /** `retrieved` – metadata read; `failed` – not readable; `not_attempted` – batch stopped. */
  status: 'retrieved' | 'failed' | 'not_attempted';
  issues: RecordingIssue[];
  participantCode: string | null;
  wearerRef: string | null;
  recordedAt: string | null;
  localDate: string | null;
  localTime: string | null;
  durationSeconds: number | null;
  processing: RecordingProcessing | null;
  availability: RecordingAvailability | null;
  /** Always true: only identifiers from the verified project are ever read. */
  projectVerified: true;
}

export interface DiscoveryResult {
  state: DiscoveryState;
  reason: DiscoveryReason | null;
  /** Number of recordings the verified project lists. `null` when not verified. */
  projectRecordingCount: number | null;
  /** Changes when the project's recording list changes between two batches. */
  fingerprint: string | null;
  offset: number;
  batchSize: number;
  /** Start of the next batch; `null` after the last one. */
  nextOffset: number | null;
  /** Where to continue after a stop (rate limit, time budget); `null` when complete. */
  resumeOffset: number | null;
  recordings: DiscoveredItem[];
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export interface DiscoveryDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  /** Milliseconds since an arbitrary origin, for the time budget. */
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  budgetMs?: number;
}

/** `{"studyId": "<uuid>", "offset": <integer>}` and nothing else. */
export function parseDiscoveryRequest(body: unknown): { studyId: string; offset: number } | null {
  if (!isJsonObject(body)) return null;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== 'offset' || keys[1] !== 'studyId') return null;
  const { studyId, offset } = body;
  if (!isUuid(studyId)) return null;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) {
    return null;
  }
  return { studyId, offset };
}

function emptyItem(recordingId: string, status: DiscoveredItem['status'], issues: RecordingIssue[]) {
  const item: DiscoveredItem = {
    recordingId,
    status,
    issues,
    participantCode: null,
    wearerRef: null,
    recordedAt: null,
    localDate: null,
    localTime: null,
    durationSeconds: null,
    processing: null,
    availability: null,
    projectVerified: true,
  };
  return item;
}

export async function handleDiscoverRecordings(
  request: Request,
  deps: DiscoveryDependencies,
): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();

  const respond = (
    state: DiscoveryState,
    reason: DiscoveryReason | null,
    httpStatus: number,
    extra: Partial<Omit<DiscoveryResult, 'state' | 'reason' | 'checkedAt'>> = {},
  ): Response => {
    const result: DiscoveryResult = {
      state,
      reason,
      projectRecordingCount: extra.projectRecordingCount ?? null,
      fingerprint: extra.fingerprint ?? null,
      offset: extra.offset ?? 0,
      batchSize: DISCOVERY_BATCH_SIZE,
      nextOffset: extra.nextOffset ?? null,
      resumeOffset: extra.resumeOffset ?? null,
      recordings: extra.recordings ?? [],
      retryAfterSeconds: extra.retryAfterSeconds ?? null,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseDiscoveryRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);

    const pupilTimeoutMs = deps.pupilTimeoutMs ?? DISCOVERY_PUPIL_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs: deps.supabaseTimeoutMs ?? DISCOVERY_SUPABASE_TIMEOUT_MS,
      pupilTimeoutMs,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { offset: parsed.offset, retryAfterSeconds });
    }
    const { scope } = opened;
    const total = scope.recordingIds.length;
    const fingerprint = await recordingListFingerprint(scope.recordingIds);
    const batch = scope.recordingIds.slice(parsed.offset, parsed.offset + DISCOVERY_BATCH_SIZE);
    const end = parsed.offset + batch.length;

    const context = createReaderContext({
      token: scope.settings.token,
      workspaceId: scope.settings.workspaceId,
      project: scope.project,
      fetchFn: deps.fetchFn,
      timeoutMs: pupilTimeoutMs,
    });
    const budget = deps.budgetMs ?? DISCOVERY_BUDGET_MS;
    const outcomes = await readRecordingsBounded(
      context,
      batch,
      DISCOVERY_CONCURRENCY,
      () => clock() - startedAt < budget,
    );

    let rateLimited = false;
    let retryAfterSeconds: number | null = null;
    let resumeIndex: number | null = null;
    const recordings: DiscoveredItem[] = [];
    for (const [index, recordingId] of batch.entries()) {
      const outcome = outcomes[index] ?? null;
      if (outcome === null || outcome.kind === 'rate_limited') {
        if (outcome !== null) {
          rateLimited = true;
          if (outcome.retryAfterSeconds !== null) {
            retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, outcome.retryAfterSeconds);
          }
        }
        resumeIndex ??= index;
        recordings.push(emptyItem(recordingId, 'not_attempted', []));
        continue;
      }
      if (outcome.kind === 'failed') {
        recordings.push(emptyItem(recordingId, 'failed', [outcome.issue]));
        continue;
      }
      const { recording } = outcome;
      recordings.push({
        recordingId,
        status: 'retrieved',
        issues: recording.issues,
        participantCode: recording.participantCode,
        wearerRef: recording.wearerRef,
        recordedAt: recording.time?.recordedAt ?? null,
        localDate: recording.time?.localDate ?? null,
        localTime: recording.time?.localTime ?? null,
        durationSeconds: recording.durationSeconds,
        processing: recording.processing,
        availability: recording.availability,
        projectVerified: true,
      });
    }
    // Stopped early: by a rate limit of Pupil Cloud, or by the time budget.
    const stoppedReason: DiscoveryReason | null =
      resumeIndex === null ? null : rateLimited ? 'rate_limited' : 'upstream_timeout';
    return respond(resumeIndex === null ? 'ok' : 'partial', stoppedReason, 200, {
      projectRecordingCount: total,
      fingerprint,
      offset: parsed.offset,
      nextOffset: end < total ? end : null,
      resumeOffset: resumeIndex === null ? null : parsed.offset + resumeIndex,
      recordings,
      retryAfterSeconds,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}

// ---- supabase/functions/pupil-discover-recordings/index.ts -------------------

// Supabase Edge Function: pupil-discover-recordings
//
// Reads the recordings of the authorized Pupil Cloud project ("daniel test"), in
// batches, for study administrators and researchers. Returns allowlisted metadata:
// recording identifier, participant code from the wearer name, start time with the
// local date in Asia/Jerusalem, duration, processing and availability. Reads no
// video, audio, gaze or fixation data and writes nothing. JWT verification stays
// enabled (supabase/config.toml). Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-discover-recordings.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleDiscoverRecordings(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
