// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-connection-test" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   supabase/functions/_shared/boundedFetch.ts
//   supabase/functions/_shared/connectionResult.ts
//   supabase/functions/_shared/http.ts
//   supabase/functions/_shared/validation.ts
//   supabase/functions/_shared/projectScope.ts
//   supabase/functions/_shared/pupilCloudClient.ts
//   supabase/functions/_shared/pupilSettings.ts
//   supabase/functions/_shared/studyAccess.ts
//   supabase/functions/_shared/connectionTest.ts
//   supabase/functions/pupil-connection-test/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-connection-test", replace the editor content with this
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

// ---- supabase/functions/_shared/connectionResult.ts --------------------------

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

// ---- supabase/functions/_shared/connectionTest.ts ----------------------------

// The Pupil Cloud connection test: validation only. It reads two documented
// resources (the configured workspace and the configured project), creates,
// changes and downloads nothing, and returns fixed codes only.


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

// ---- supabase/functions/pupil-connection-test/index.ts -----------------------

// Supabase Edge Function: pupil-connection-test
//
// Validates the server-side Pupil Cloud configuration for the authorized study.
// Administrators only; JWT verification stays enabled (supabase/config.toml).
// Reads the workspace and the project, nothing else, and returns fixed codes.
// Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-connection-test.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleConnectionTest(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
