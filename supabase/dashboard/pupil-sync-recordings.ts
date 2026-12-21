// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-sync-recordings" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   supabase/functions/_shared/boundedFetch.ts
//   supabase/functions/_shared/databaseWrite.ts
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
//   supabase/functions/_shared/synchronization.ts
//   supabase/functions/pupil-sync-recordings/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-sync-recordings", replace the editor content with this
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

// ---- supabase/functions/_shared/databaseWrite.ts -----------------------------

// The one write request of the integration: the Data API call of
// public.save_study_changes, made by the synchronisation with the caller's JWT.
// Part of the synchronisation function only; discovery and the connection test
// contain no write request.


/** A SQLSTATE: five digits or capital letters (e.g. 23505, RLC01). Nothing else is kept. */
const SQLSTATE = /^[0-9A-Z]{5}$/;

/** Reads only the `code` field of a Data API error body; the message is never kept. */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readTextWithLimit(response, 16_384));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const code = (parsed as Record<string, unknown>).code;
      return typeof code === 'string' && SQLSTATE.test(code) ? code : null;
    }
  } catch {
    // An unreadable error body is reported without a code.
  }
  return null;
}

/**
 * Sends one POST request with a JSON body (the Data API `rpc` call of the
 * synchronisation). Same limits as `fetchJson`: a time limit for the whole exchange,
 * no redirects, a response size limit, and no retry. A 2xx status is success; the body
 * of 204 is empty. For an error status, only the SQLSTATE in `code` is returned.
 */
export async function postJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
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
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'network_error' };
    }
    if (response.status < 200 || response.status > 299) {
      const errorCode = await readErrorCode(response);
      return {
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
        errorCode,
      };
    }
    let text: string;
    try {
      text = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'malformed' };
    }
    if (text.trim() === '') return { kind: 'ok', body: null };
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

// ---- supabase/functions/_shared/synchronization.ts ---------------------------

// Recording synchronisation (Phase 10A): saves references to recordings of the
// authorized Pupil Cloud project in the study, after explicit approval in the
// application. The browser sends only WHICH recordings go WHERE; every value taken
// from Pupil Cloud (identifier, start time, duration, availability, participant
// code) is read again here, on the server, from the verified project.
//
// Rules
//   * Only a study classified as `study` (real research data) receives real
//     recordings. A synthetic study is refused: nothing is read from the database
//     beyond the membership, and nothing is written.
//   * New participants and new sessions are created only as requested, and only as
//     the recordings show them: the code of a new participant is the wearer name of
//     its recordings, the date of a new session is the local date (Asia/Jerusalem)
//     of its recordings. Nothing is invented: sex, age, questionnaire data and the
//     condition stay unknown.
//   * Recordings are linked without a condition (awaiting book classification).
//   * Idempotent: a recording that is already referenced is skipped; repeating a
//     request creates nothing twice. A participant code or a session date that
//     already exists is reused, exactly as the application would match it.
//   * One call of public.save_study_changes with the caller's JWT: Row Level
//     Security and the write rules of the database apply; all or nothing.


export const MAX_SYNC_RECORDINGS = 25;
export const MAX_SYNC_PARTICIPANTS = 25;
export const MAX_SYNC_SESSIONS = 25;
export const MAX_SYNC_REQUEST_BYTES = 16_384;
export const SYNC_CONCURRENCY = 4;
export const SYNC_READ_BUDGET_MS = 40_000;
export const SYNC_SUPABASE_TIMEOUT_MS = 5_000;
export const SYNC_PUPIL_TIMEOUT_MS = 8_000;
export const SYNC_SAVE_TIMEOUT_MS = 15_000;

const SYNC_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SYNC_DYAD_PATTERN = /^RL-D-\d{3,9}$/;
const SYNC_REF_PATTERN = /^[ps]\d{1,4}$/;
const SYNC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type Target = { ref: string } | { id: string };

export interface SyncRequest {
  studyId: string;
  participants: { ref: string; code: string; dyadCode: string }[];
  sessions: { ref: string; participant: Target; localDate: string }[];
  recordings: { recordingId: string; session: Target; manual: boolean }[];
}

export type SyncState =
  | 'synchronized'
  | 'nothing_to_do'
  | 'refused'
  | 'conflict'
  | ScopeFailureState;

export type SyncReason =
  | ScopeFailureReason
  | 'invalid_request'
  | 'recording_refused'
  | 'metadata_unavailable'
  | 'migration_missing'
  | 'study_data_unavailable'
  | 'concurrent_change'
  | 'save_rejected'
  | 'save_outcome_unknown';

export type SyncItemIssue =
  | RecordingIssue
  | 'not_attempted'
  | 'recording_trashed'
  | 'participant_mismatch'
  | 'date_mismatch'
  | 'participant_not_found'
  | 'participant_archived'
  | 'session_not_found'
  | 'session_ambiguous'
  | 'code_conflict';

export interface SyncItemResult {
  recordingId: string;
  outcome: 'created' | 'already_synced' | 'archived_reference' | 'refused' | 'not_saved';
  issue: SyncItemIssue | null;
}

export interface SyncResult {
  state: SyncState;
  reason: SyncReason | null;
  created: { participants: number; sessions: number; recordings: number };
  items: SyncItemResult[];
  retryAfterSeconds: number | null;
  syncedAt: string;
}

export interface SyncDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  newId: () => string;
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  saveTimeoutMs?: number;
  readBudgetMs?: number;
}

// ------------------------------------------------------------------ request

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value).sort();
  const expected = [...keys].sort();
  return present.length === expected.length && present.every((key, index) => key === expected[index]);
}

function parseTarget(value: unknown, refPrefix: 'p' | 's'): Target | null {
  if (!isJsonObject(value)) return null;
  if (exactKeys(value, ['ref']) && typeof value.ref === 'string') {
    return SYNC_REF_PATTERN.test(value.ref) && value.ref.startsWith(refPrefix) ? { ref: value.ref } : null;
  }
  if (exactKeys(value, ['id']) && isUuid(value.id)) return { id: value.id.toLowerCase() };
  return null;
}

function isCalendarDate(value: string): boolean {
  if (!SYNC_DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Strict parsing: unknown keys, duplicates, unused or dangling references reject the request. */
export function parseSyncRequest(body: unknown): SyncRequest | null {
  if (!isJsonObject(body) || !exactKeys(body, ['studyId', 'participants', 'sessions', 'recordings'])) {
    return null;
  }
  const { studyId, participants, sessions, recordings } = body;
  if (!isUuid(studyId) || !Array.isArray(participants) || !Array.isArray(sessions) || !Array.isArray(recordings)) {
    return null;
  }
  if (
    participants.length > MAX_SYNC_PARTICIPANTS ||
    sessions.length > MAX_SYNC_SESSIONS ||
    recordings.length === 0 ||
    recordings.length > MAX_SYNC_RECORDINGS
  ) {
    return null;
  }

  const request: SyncRequest = { studyId, participants: [], sessions: [], recordings: [] };
  const participantRefs = new Set<string>();
  const codes = new Set<string>();
  const dyads = new Set<string>();
  for (const entry of participants as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['ref', 'code', 'dyadCode'])) return null;
    const { ref, code, dyadCode } = entry;
    if (typeof ref !== 'string' || !SYNC_REF_PATTERN.test(ref) || !ref.startsWith('p')) return null;
    if (typeof code !== 'string' || !SYNC_CODE_PATTERN.test(code)) return null;
    if (typeof dyadCode !== 'string' || !SYNC_DYAD_PATTERN.test(dyadCode)) return null;
    if (participantRefs.has(ref) || codes.has(code) || dyads.has(dyadCode)) return null;
    participantRefs.add(ref);
    codes.add(code);
    dyads.add(dyadCode);
    request.participants.push({ ref, code, dyadCode });
  }

  const sessionRefs = new Set<string>();
  const usedParticipantRefs = new Set<string>();
  for (const entry of sessions as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['ref', 'participant', 'localDate'])) return null;
    const { ref, localDate } = entry;
    const participant = parseTarget(entry.participant, 'p');
    if (typeof ref !== 'string' || !SYNC_REF_PATTERN.test(ref) || !ref.startsWith('s')) return null;
    if (typeof localDate !== 'string' || !isCalendarDate(localDate) || participant === null) return null;
    if (sessionRefs.has(ref)) return null;
    if ('ref' in participant) {
      if (!participantRefs.has(participant.ref)) return null;
      usedParticipantRefs.add(participant.ref);
    }
    sessionRefs.add(ref);
    request.sessions.push({ ref, participant, localDate });
  }
  if (usedParticipantRefs.size !== participantRefs.size) return null;

  const recordingIds = new Set<string>();
  const usedSessionRefs = new Set<string>();
  for (const entry of recordings as unknown[]) {
    if (!isJsonObject(entry) || !exactKeys(entry, ['recordingId', 'session', 'manual'])) return null;
    const { recordingId, manual } = entry;
    const session = parseTarget(entry.session, 's');
    if (!isUuid(recordingId) || typeof manual !== 'boolean' || session === null) return null;
    const id = recordingId.toLowerCase();
    if (recordingIds.has(id)) return null;
    if ('ref' in session) {
      if (!sessionRefs.has(session.ref)) return null;
      usedSessionRefs.add(session.ref);
    }
    recordingIds.add(id);
    request.recordings.push({ recordingId: id, session, manual });
  }
  if (usedSessionRefs.size !== sessionRefs.size) return null;
  return request;
}

// ------------------------------------------------------------------ database reads

interface ParticipantRow {
  id: string;
  role: string;
  participant_code: string | null;
  dyad_code: string;
  archived_at: string | null;
}

interface SessionRow {
  id: string;
  participant_id: string;
  experiment_date: string | null;
  sequence_number: number;
  archived_at: string | null;
}

interface ReferenceRow {
  pupil_cloud_recording_id: string;
  archived_at: string | null;
}

type ReadResult<T> = { ok: true; rows: T[] } | { ok: false; status: number | null };

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isParticipantRow(value: unknown): value is ParticipantRow {
  return (
    isJsonObject(value) &&
    isUuid(value.id) &&
    typeof value.role === 'string' &&
    nullableString(value.participant_code) &&
    typeof value.dyad_code === 'string' &&
    nullableString(value.archived_at)
  );
}

function isSessionRow(value: unknown): value is SessionRow {
  return (
    isJsonObject(value) &&
    isUuid(value.id) &&
    isUuid(value.participant_id) &&
    nullableString(value.experiment_date) &&
    typeof value.sequence_number === 'number' &&
    Number.isSafeInteger(value.sequence_number) &&
    nullableString(value.archived_at)
  );
}

function isReferenceRow(value: unknown): value is ReferenceRow {
  return (
    isJsonObject(value) &&
    typeof value.pupil_cloud_recording_id === 'string' &&
    nullableString(value.archived_at)
  );
}

/** `in.(a,b)` for values that were validated as UUIDs or codes (no quoting needed). */
function inList(values: Iterable<string>): string {
  return `in.(${[...values].join(',')})`;
}

async function readRows<T>(
  supabase: SupabaseAccessSettings,
  accessToken: string,
  table: string,
  params: Record<string, string>,
  isRow: (value: unknown) => value is T,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<ReadResult<T>> {
  const query = new URLSearchParams(params).toString();
  const response = await fetchJson(
    fetchFn,
    `${supabase.url}/rest/v1/${table}?${query}`,
    { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind === 'http_error') return { ok: false, status: response.status };
  if (response.kind !== 'ok' || !Array.isArray(response.body)) return { ok: false, status: null };
  const rows = response.body as unknown[];
  if (!rows.every(isRow)) return { ok: false, status: null };
  return { ok: true, rows };
}

// ------------------------------------------------------------------ handler

interface ResolvedParticipant {
  id: string;
  code: string;
  isNew: boolean;
  dyadCode: string;
}

interface ResolvedSession {
  id: string;
  childId: string;
  date: string | null;
  isNew: boolean;
  sequence: number;
}

export async function handleSyncRecordings(request: Request, deps: SyncDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();
  const noneCreated = { participants: 0, sessions: 0, recordings: 0 };

  const respond = (
    state: SyncState,
    reason: SyncReason | null,
    httpStatus: number,
    extra: Partial<Pick<SyncResult, 'created' | 'items' | 'retryAfterSeconds'>> = {},
  ): Response => {
    const result: SyncResult = {
      state,
      reason,
      created: extra.created ?? noneCreated,
      items: extra.items ?? [],
      retryAfterSeconds: extra.retryAfterSeconds ?? null,
      syncedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseSyncRequest(await readSmallJsonBody(request, MAX_SYNC_REQUEST_BYTES));
    if (parsed === null) return respond('error', 'invalid_request', 400);

    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? SYNC_SUPABASE_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? SYNC_PUPIL_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      // Real recordings never enter a study that is not classified as research data.
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }
    const { scope } = opened;

    const requestedIds = parsed.recordings.map((entry) => entry.recordingId);
    const refused = (issues: Map<string, SyncItemIssue>, reason: SyncReason, retryAfterSeconds: number | null = null) =>
      respond('refused', reason, 200, {
        items: requestedIds.map((recordingId) => {
          const issue = issues.get(recordingId) ?? null;
          return { recordingId, outcome: issue === null ? 'not_saved' : 'refused', issue };
        }),
        retryAfterSeconds,
      });

    // 1. Every recording must be listed by the verified project.
    const outside = new Map<string, SyncItemIssue>();
    for (const recordingId of requestedIds) {
      if (!scope.project.recordingIds?.has(recordingId)) outside.set(recordingId, 'recording_not_in_project');
    }
    if (outside.size > 0) return refused(outside, 'recording_refused');

    // 2. Metadata from Pupil Cloud, read again on the server.
    const context = createReaderContext({
      token: scope.settings.token,
      workspaceId: scope.settings.workspaceId,
      project: scope.project,
      fetchFn: deps.fetchFn,
      timeoutMs: pupilTimeoutMs,
    });
    const budget = deps.readBudgetMs ?? SYNC_READ_BUDGET_MS;
    const outcomes = await readRecordingsBounded(
      context,
      requestedIds,
      SYNC_CONCURRENCY,
      () => clock() - startedAt < budget,
    );
    const metadata = new Map<string, ProjectRecording>();
    const unreadable = new Map<string, SyncItemIssue>();
    let retryAfterSeconds: number | null = null;
    let rateLimited = false;
    for (const [index, recordingId] of requestedIds.entries()) {
      const outcome = outcomes[index] ?? null;
      if (outcome === null) unreadable.set(recordingId, 'not_attempted');
      else if (outcome.kind === 'rate_limited') {
        rateLimited = true;
        unreadable.set(recordingId, 'not_attempted');
        if (outcome.retryAfterSeconds !== null) {
          retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, outcome.retryAfterSeconds);
        }
      } else if (outcome.kind === 'failed') unreadable.set(recordingId, outcome.issue);
      else metadata.set(recordingId, outcome.recording);
    }
    if (unreadable.size > 0) {
      if (rateLimited) {
        return respond('error', 'rate_limited', 200, {
          items: requestedIds.map((recordingId) => ({ recordingId, outcome: 'not_saved', issue: unreadable.get(recordingId) ?? null })),
          retryAfterSeconds,
        });
      }
      return refused(unreadable, 'metadata_unavailable');
    }

    // 3. The study's current records, read under Row Level Security.
    const read = <T>(table: string, params: Record<string, string>, isRow: (value: unknown) => value is T) =>
      readRows(scope.supabase, accessToken, table, params, isRow, deps.fetchFn, supabaseTimeoutMs);
    const studyFilter = `eq.${parsed.studyId}`;
    const idVariants = requestedIds.flatMap((id) => [id, id.toUpperCase()]);
    // recorded_at is selected so that a database without migration 0007 is noticed here.
    const references = await read('recordings', {
      select: 'pupil_cloud_recording_id,archived_at,recorded_at',
      study_id: studyFilter,
      pupil_cloud_recording_id: inList(idVariants),
    }, isReferenceRow);
    if (!references.ok) {
      return respond('error', references.status === 400 ? 'migration_missing' : 'study_data_unavailable', 503);
    }
    const referenceState = new Map<string, 'active' | 'archived'>();
    for (const row of references.rows) {
      const key = row.pupil_cloud_recording_id.toLowerCase();
      if (row.archived_at === null) referenceState.set(key, 'active');
      else if (!referenceState.has(key)) referenceState.set(key, 'archived');
    }

    const sessionIds = new Set<string>();
    for (const entry of parsed.recordings) if ('id' in entry.session) sessionIds.add(entry.session.id);
    const sessionsById = new Map<string, SessionRow>();
    if (sessionIds.size > 0) {
      const rows = await read('sessions', {
        select: 'id,participant_id,experiment_date,sequence_number,archived_at',
        study_id: studyFilter,
        id: inList(sessionIds),
      }, isSessionRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      for (const row of rows.rows) sessionsById.set(row.id.toLowerCase(), row);
    }

    const participantIds = new Set<string>();
    for (const entry of parsed.sessions) if ('id' in entry.participant) participantIds.add(entry.participant.id);
    for (const row of sessionsById.values()) participantIds.add(row.participant_id.toLowerCase());
    const filters: string[] = [];
    if (participantIds.size > 0) filters.push(`id.${inList(participantIds)}`);
    if (parsed.participants.length > 0) {
      filters.push(`participant_code.${inList(parsed.participants.map((entry) => entry.code))}`);
      filters.push(`dyad_code.${inList(parsed.participants.map((entry) => entry.dyadCode))}`);
    }
    const participantRows: ParticipantRow[] = [];
    if (filters.length > 0) {
      const rows = await read('participants', {
        select: 'id,role,participant_code,dyad_code,archived_at',
        study_id: studyFilter,
        or: `(${filters.join(',')})`,
      }, isParticipantRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      participantRows.push(...rows.rows);
    }
    const participantById = new Map(participantRows.map((row) => [row.id.toLowerCase(), row]));
    const childByCode = new Map(
      participantRows
        .filter((row) => row.role === 'child' && row.participant_code !== null)
        .map((row) => [row.participant_code ?? '', row]),
    );
    const usedDyads = new Set(participantRows.map((row) => row.dyad_code));

    // 4. Resolve participants, sessions and recordings; refuse on any doubt.
    const issues = new Map<string, SyncItemIssue>();
    const callIssue = (issue: SyncItemIssue) => {
      for (const recordingId of requestedIds) if (!issues.has(recordingId)) issues.set(recordingId, issue);
    };
    const participants = new Map<string, ResolvedParticipant>();
    for (const entry of parsed.participants) {
      const existing = childByCode.get(entry.code);
      if (existing) {
        if (existing.archived_at !== null) {
          callIssue('participant_archived');
          continue;
        }
        participants.set(entry.ref, { id: existing.id.toLowerCase(), code: entry.code, isNew: false, dyadCode: existing.dyad_code });
      } else if (usedDyads.has(entry.dyadCode)) {
        callIssue('code_conflict');
      } else {
        participants.set(entry.ref, { id: deps.newId(), code: entry.code, isNew: true, dyadCode: entry.dyadCode });
      }
    }
    const existingParticipant = (id: string): ResolvedParticipant | SyncItemIssue => {
      const row = participantById.get(id);
      if (row?.role !== 'child' || row.participant_code === null) return 'participant_not_found';
      if (row.archived_at !== null) return 'participant_archived';
      return { id, code: row.participant_code, isNew: false, dyadCode: row.dyad_code };
    };

    // Sessions of the children involved: dates for reuse, sequence numbers for new ones.
    const childIds = new Set<string>();
    for (const value of participants.values()) if (!value.isNew) childIds.add(value.id);
    for (const id of participantIds) childIds.add(id);
    const sessionsOfChild = new Map<string, SessionRow[]>();
    if (childIds.size > 0) {
      const rows = await read('sessions', {
        select: 'id,participant_id,experiment_date,sequence_number,archived_at',
        study_id: studyFilter,
        participant_id: inList(childIds),
      }, isSessionRow);
      if (!rows.ok) return respond('error', 'study_data_unavailable', 503);
      for (const row of rows.rows) {
        const key = row.participant_id.toLowerCase();
        sessionsOfChild.set(key, [...(sessionsOfChild.get(key) ?? []), row]);
      }
    }

    const sessions = new Map<string, ResolvedSession>();
    const nextSequence = new Map<string, number>();
    const orderedNewSessions = [...parsed.sessions].sort(
      (a, b) => a.localDate.localeCompare(b.localDate) || a.ref.localeCompare(b.ref),
    );
    for (const entry of orderedNewSessions) {
      const participant =
        'ref' in entry.participant ? participants.get(entry.participant.ref) : existingParticipant(entry.participant.id);
      if (participant === undefined) continue; // already refused above
      if (typeof participant === 'string') {
        callIssue(participant);
        continue;
      }
      const known = sessionsOfChild.get(participant.id) ?? [];
      const onDate = known.filter((row) => row.archived_at === null && row.experiment_date === entry.localDate);
      if (!participant.isNew && onDate.length > 1) {
        callIssue('session_ambiguous');
        continue;
      }
      const [reuse] = onDate;
      if (!participant.isNew && reuse) {
        sessions.set(entry.ref, { id: reuse.id.toLowerCase(), childId: participant.id, date: entry.localDate, isNew: false, sequence: reuse.sequence_number });
        continue;
      }
      const sequence =
        nextSequence.get(participant.id) ?? Math.max(0, ...known.map((row) => row.sequence_number)) + 1;
      nextSequence.set(participant.id, sequence + 1);
      sessions.set(entry.ref, { id: deps.newId(), childId: participant.id, date: entry.localDate, isNew: true, sequence });
    }

    const participantOfChild = new Map<string, ResolvedParticipant>();
    for (const value of participants.values()) participantOfChild.set(value.id, value);
    const toCreate: { recordingId: string; session: ResolvedSession; recording: ProjectRecording }[] = [];
    const skipped = new Map<string, 'already_synced' | 'archived_reference'>();
    for (const entry of parsed.recordings) {
      const { recordingId } = entry;
      if (issues.has(recordingId)) continue;
      const recording = metadata.get(recordingId);
      if (!recording) {
        issues.set(recordingId, 'fetch_failed');
        continue;
      }
      const state = referenceState.get(recordingId);
      if (state) {
        skipped.set(recordingId, state === 'active' ? 'already_synced' : 'archived_reference');
        continue;
      }
      let session: ResolvedSession | undefined;
      if ('ref' in entry.session) {
        session = sessions.get(entry.session.ref);
      } else {
        const row = sessionsById.get(entry.session.id);
        if (row?.archived_at !== null) {
          issues.set(recordingId, 'session_not_found');
          continue;
        }
        session = { id: row.id.toLowerCase(), childId: row.participant_id.toLowerCase(), date: row.experiment_date, isNew: false, sequence: row.sequence_number };
      }
      if (!session) continue; // refused with its session
      let child = participantOfChild.get(session.childId);
      if (!child) {
        const resolved = existingParticipant(session.childId);
        if (typeof resolved === 'string') {
          issues.set(recordingId, resolved);
          continue;
        }
        child = resolved;
      }
      if (recording.availability === 'trashed') {
        issues.set(recordingId, 'recording_trashed');
        continue;
      }
      // The code of a new participant always comes from the wearer name; for an
      // existing participant, a manual decision may override the exact rule.
      if ((child.isNew || !entry.manual) && recording.participantCode !== child.code) {
        issues.set(recordingId, 'participant_mismatch');
        continue;
      }
      // The date of a new session always comes from the recordings.
      if (session.isNew || !entry.manual) {
        if (recording.time === null) {
          issues.set(recordingId, 'recorded_at_missing');
          continue;
        }
        if (session.date === null || recording.time.localDate !== session.date) {
          issues.set(recordingId, 'date_mismatch');
          continue;
        }
      }
      toCreate.push({ recordingId, session, recording });
    }
    if (issues.size > 0) return refused(issues, 'recording_refused');

    const itemResults = (createdOutcome: SyncItemResult['outcome']): SyncItemResult[] =>
      requestedIds.map((recordingId) => ({
        recordingId,
        outcome: skipped.get(recordingId) ?? createdOutcome,
        issue: null,
      }));
    if (toCreate.length === 0) return respond('nothing_to_do', null, 200, { items: itemResults('not_saved') });

    // 5. One transactional save under the caller's rights.
    const usedSessions = new Map<string, ResolvedSession>();
    for (const entry of toCreate) if (entry.session.isNew) usedSessions.set(entry.session.id, entry.session);
    const usedParticipants = new Map<string, ResolvedParticipant>();
    for (const session of usedSessions.values()) {
      const participant = participantOfChild.get(session.childId);
      if (participant?.isNew) usedParticipants.set(participant.id, participant);
    }
    const operations: Record<string, unknown>[] = [];
    for (const participant of usedParticipants.values()) {
      operations.push({
        entity: 'participant',
        kind: 'create',
        id: participant.id,
        values: {
          role: 'child',
          participant_code: participant.code,
          dyad_code: participant.dyadCode,
          family_code: null,
          sex: 'unknown',
          language_exposure: [],
          status: 'registered',
          registered_on: null,
        },
      });
      operations.push({
        entity: 'participant',
        kind: 'create',
        id: deps.newId(),
        values: {
          role: 'caregiver',
          participant_code: null,
          dyad_code: participant.dyadCode,
          family_code: null,
          sex: null,
          language_exposure: null,
          status: 'registered',
          registered_on: null,
        },
      });
    }
    for (const session of usedSessions.values()) {
      operations.push({
        entity: 'session',
        kind: 'create',
        id: session.id,
        values: {
          participant_id: session.childId,
          sequence_number: session.sequence,
          // A recording shows that the session took place; how fully is not known.
          status: 'completed',
          experiment_date: session.date,
          age_months: null,
          researcher_member_id: null,
          protocol_version: null,
          assigned_order: null,
          participation: 'unknown',
          completion_reason: null,
          interruption_reasons: [],
        },
      });
    }
    for (const { session, recording } of toCreate) {
      operations.push({
        entity: 'recording',
        kind: 'create',
        id: deps.newId(),
        values: {
          session_id: session.id,
          // Awaiting book classification: never assigned automatically.
          condition_id: null,
          pupil_cloud_recording_id: recording.recordingId,
          recorded_at: recording.time?.recordedAt ?? null,
          duration_seconds: recording.durationSeconds,
          availability: recording.availability === 'upload_incomplete' ? 'pending_transfer' : 'available',
          quality_review: 'not_reviewed',
          mapping_status: 'not_started',
          aoi_status: 'not_started',
          quality_flags: [],
        },
      });
    }

    const saved = await postJson(
      deps.fetchFn,
      `${scope.supabase.url}/rest/v1/rpc/save_study_changes`,
      {
        apikey: scope.supabase.publishableKey,
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
      { p_study_id: parsed.studyId, p_operations: operations },
      deps.saveTimeoutMs ?? SYNC_SAVE_TIMEOUT_MS,
    );
    if (saved.kind === 'ok') {
      return respond('synchronized', null, 200, {
        created: {
          participants: usedParticipants.size,
          sessions: usedSessions.size,
          recordings: toCreate.length,
        },
        items: itemResults('created'),
      });
    }
    const notSaved = itemResults('not_saved');
    if (saved.kind !== 'http_error') {
      // The request may or may not have reached the database: the application
      // reloads the study; repeating the synchronisation is safe.
      return respond('error', 'save_outcome_unknown', 200, { items: notSaved });
    }
    if (saved.status === 401) return respond('unauthorized', 'not_authenticated', 401, { items: notSaved });
    if (saved.errorCode === '42501' || saved.status === 403) {
      return respond('unauthorized', 'not_writer', 403, { items: notSaved });
    }
    if (saved.errorCode === '23505' || saved.errorCode === 'RLC01' || saved.status === 409) {
      return respond('conflict', 'concurrent_change', 409, { items: notSaved });
    }
    if (saved.errorCode === '42703') return respond('error', 'migration_missing', 503, { items: notSaved });
    return respond('refused', 'save_rejected', 200, { items: notSaved });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}

// ---- supabase/functions/pupil-sync-recordings/index.ts -----------------------

// Supabase Edge Function: pupil-sync-recordings
//
// Saves approved references to recordings of the authorized Pupil Cloud project
// ("daniel test") in the study, for study administrators and researchers. Every
// Pupil Cloud value is read again here; the browser sends only which recording goes
// to which participant and session. Real recordings are refused for a study that is
// not classified as research data. Writes through public.save_study_changes with
// the caller's own JWT. JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-sync-recordings.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleSyncRecordings(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  }),
);
