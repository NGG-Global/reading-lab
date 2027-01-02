// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-recording-assets" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   supabase/functions/_shared/boundedFetch.ts
//   supabase/functions/_shared/boundedStream.ts
//   supabase/functions/_shared/http.ts
//   supabase/functions/_shared/validation.ts
//   supabase/functions/_shared/projectScope.ts
//   supabase/functions/_shared/pupilCloudClient.ts
//   supabase/functions/_shared/pupilSettings.ts
//   supabase/functions/_shared/studyAccess.ts
//   supabase/functions/_shared/integrationScope.ts
//   supabase/functions/_shared/acquisitionAccess.ts
//   supabase/functions/_shared/acquisitionEndpoints.ts
//   supabase/functions/_shared/enrichmentSwitch.ts
//   supabase/functions/_shared/fileCategories.ts
//   supabase/functions/_shared/recordingMetadata.ts
//   supabase/functions/_shared/recordingScope.ts
//   supabase/functions/_shared/recordingAssets.ts
//   supabase/functions/pupil-recording-assets/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-recording-assets", replace the editor content with this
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

// ---- supabase/functions/_shared/boundedStream.ts -----------------------------

// A GET request whose ZIP answer is passed on as a stream (Phase 18D), bounded in time
// and size. The archive is never collected, opened or stored on the server: an Edge
// Function has 256 MB of memory and 2 seconds of CPU time (Supabase documentation,
// "Limits" of Edge Functions, read on 23 December 2026).
//
// - Nothing is passed on before the status is 200 and the first bytes are those of a ZIP
//   archive, so an upstream error text or page never reaches the browser.
// - A redirect is reported and never followed.
// - When the reader goes away, or a limit is reached, the upstream transfer is
//   cancelled. A transfer that was cut off has no ZIP directory at its end, so the
//   browser cannot mistake it for a complete archive.


export type StreamResult =
  | { kind: 'ok'; body: ReadableStream<Uint8Array>; declaredBytes: number | null }
  | { kind: 'too_large' }
  | { kind: 'not_an_archive' }
  | { kind: 'http_error'; status: number; retryAfterSeconds: number | null }
  | { kind: 'timeout' }
  | { kind: 'cancelled' }
  | { kind: 'network_error' };

interface StreamRequest {
  fetchFn: FetchLike;
  url: string;
  token: string;
  /** Until the first bytes arrive. */
  openTimeoutMs: number;
  /** The whole transfer, the opening included. */
  totalTimeoutMs: number;
  maxBytes: number;
  /** The browser's own request; its abort stops the upstream transfer. */
  signal: AbortSignal | null;
}

function isZipStart(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

export async function openArchiveStream(request: StreamRequest): Promise<StreamResult> {
  const { fetchFn, url, token, openTimeoutMs, totalTimeoutMs, maxBytes, signal } = request;
  const controller = new AbortController();
  let timedOut = false;
  const expire = (): void => {
    timedOut = true;
    controller.abort();
  };
  const leave = (): void => {
    controller.abort();
  };
  const openTimer = setTimeout(expire, openTimeoutMs);
  const totalTimer = setTimeout(expire, totalTimeoutMs);
  signal?.addEventListener('abort', leave);
  const release = (): void => {
    clearTimeout(openTimer);
    clearTimeout(totalTimer);
    signal?.removeEventListener('abort', leave);
  };
  const stop = (result: StreamResult): StreamResult => {
    release();
    controller.abort();
    return result;
  };

  try {
    if (signal?.aborted === true) return stop({ kind: 'cancelled' });
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { 'api-key': token },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return stop({
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
      });
    }
    const header = response.headers.get('content-length');
    const declaredBytes = header !== null && /^\d{1,15}$/.test(header) ? Number(header) : null;
    if (declaredBytes !== null && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return stop({ kind: 'too_large' });
    }
    if (!response.body) return stop({ kind: 'not_an_archive' });

    const reader = response.body.getReader();
    // The first four bytes decide whether anything is passed on.
    const waiting: Uint8Array[] = [];
    let received = 0;
    while (received < 4) {
      const { done, value } = await reader.read();
      if (done) return stop({ kind: 'not_an_archive' });
      waiting.push(value);
      received += value.byteLength;
    }
    const start = new Uint8Array(4);
    let offset = 0;
    for (const chunk of waiting) {
      const part = chunk.subarray(0, 4 - offset);
      start.set(part, offset);
      offset += part.byteLength;
      if (offset === 4) break;
    }
    if (!isZipStart(start)) {
      await reader.cancel().catch(() => undefined);
      return stop({ kind: 'not_an_archive' });
    }
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return stop({ kind: 'too_large' });
    }
    clearTimeout(openTimer);

    const body = new ReadableStream<Uint8Array>({
      async pull(output) {
        const first = waiting.shift();
        if (first !== undefined) {
          output.enqueue(first);
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            release();
            output.close();
            return;
          }
          received += value.byteLength;
          if (received > maxBytes) throw new Error('limit');
          output.enqueue(value);
        } catch {
          // No detail is passed on; the browser sees an interrupted transfer.
          release();
          controller.abort();
          output.error(new Error('transfer interrupted'));
        }
      },
      cancel() {
        release();
        controller.abort();
      },
    });
    return { kind: 'ok', body, declaredBytes };
  } catch {
    const wasCancelled = signal?.aborted === true;
    release();
    if (timedOut) return { kind: 'timeout' };
    return { kind: wasCancelled ? 'cancelled' : 'network_error' };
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

// ---- supabase/functions/_shared/acquisitionAccess.ts -------------------------

// The checks shared by the acquisition functions (Phase 18D), after the integration
// scope was opened: the storage switch of the material category, and that the recording
// is registered in the study. Both are read under Row Level Security with the caller's
// JWT. Also the fixed reason codes and the answer that carries an archive.


export const ACQUISITION_REASONS = [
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
] as const;
export type AcquisitionReason = ScopeFailureReason | (typeof ACQUISITION_REASONS)[number];

export type StorageCategory = 'enrichments' | 'eye_tracking';

interface AccessRequest {
  supabase: SupabaseAccessSettings;
  accessToken: string;
  /** A validated UUID. */
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

function headersOf({ supabase, accessToken }: AccessRequest): Record<string, string> {
  return { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' };
}

const SWITCH_COLUMNS: Record<StorageCategory, string> = {
  enrichments: 'enrichment_storage_enabled',
  eye_tracking: 'eye_tracking_storage_enabled',
};

/** `null` – storing this category is allowed in the study. */
export async function checkStorageSwitch(
  request: AccessRequest,
  category: StorageCategory,
): Promise<AcquisitionReason | null> {
  const column = SWITCH_COLUMNS[category];
  const answer = await fetchJson(
    request.fetchFn,
    `${request.supabase.url}/rest/v1/studies?select=id,${column}&id=eq.${request.studyId}`,
    headersOf(request),
    request.timeoutMs,
  );
  // 400 is the answer to a column that does not exist: migration 0015 was not run.
  if (answer.kind === 'http_error' && answer.status === 400) return 'storage_not_ready';
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return 'study_data_unavailable';
  const [study] = answer.body as unknown[];
  if (answer.body.length !== 1 || !isJsonObject(study)) return 'study_data_unavailable';
  return study[column] === true ? null : 'storage_disabled';
}

/** `null` – exactly one recording of the study, not archived, carries this identifier. */
export async function checkStudyRecording(
  request: AccessRequest,
  pupilRecordingId: string,
): Promise<AcquisitionReason | null> {
  const answer = await fetchJson(
    request.fetchFn,
    `${request.supabase.url}/rest/v1/recordings?select=id,archived_at&study_id=eq.${request.studyId}` +
      `&pupil_cloud_recording_id=in.(${pupilRecordingId})`,
    headersOf(request),
    request.timeoutMs,
  );
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return 'study_data_unavailable';
  const active = (answer.body as unknown[]).filter((row) => isJsonObject(row) && row.archived_at === null);
  return active.length === 1 ? null : 'recording_not_in_study';
}

/** The code of an answer without an archive. Never "there is no data". */
export function streamFailure(answer: Exclude<StreamResult, { kind: 'ok' }>): {
  reason: AcquisitionReason;
  retryAfterSeconds: number | null;
} {
  const code = (reason: AcquisitionReason, retryAfterSeconds: number | null = null) => ({ reason, retryAfterSeconds });
  switch (answer.kind) {
    case 'too_large':
      return code('file_too_large');
    case 'not_an_archive':
      return code('unexpected_answer');
    case 'timeout':
      return code('upstream_timeout');
    case 'cancelled':
    case 'network_error':
      return code('upstream_unavailable');
    case 'http_error':
      if (answer.status === 401) return code('token_rejected');
      if (answer.status === 403) return code('access_denied');
      if (answer.status === 404 || answer.status === 405 || answer.status === 410) return code('address_not_found');
      if (answer.status === 429) return code('rate_limited', answer.retryAfterSeconds);
      // The specification gives 503 of the raw-data export as "Recording still uploading".
      if (answer.status === 503) return code('export_not_ready', answer.retryAfterSeconds);
      if (answer.status >= 300 && answer.status < 400) return code('redirected');
      return code('upstream_unavailable');
  }
}

/** The archive as a stream. No upstream header is passed on except the size. */
export function archiveResponse(body: ReadableStream<Uint8Array>, declaredBytes: number | null): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'access-control-expose-headers': 'x-archive-bytes',
      'content-type': 'application/zip',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(declaredBytes === null ? {} : { 'x-archive-bytes': String(declaredBytes) }),
    },
  });
}

/** Upper bound of one archive passed on; the browser reads it in memory. */
export const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;
/** Pupil Cloud may prepare the archive before the first byte. */
export const ARCHIVE_OPEN_TIMEOUT_MS = 60_000;
/** Below the 150 seconds a worker may live on the Supabase Free plan. */
export const ARCHIVE_TOTAL_TIMEOUT_MS = 140_000;
export const JSON_TIMEOUT_MS = 10_000;

export interface AcquisitionDependencies {
  env: (name: string) => string | undefined;
  fetchFn: FetchLike;
  now: () => Date;
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  openTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxArchiveBytes?: number;
  budgetMs?: number;
}

// ---- supabase/functions/_shared/acquisitionEndpoints.ts ----------------------

// The Pupil Cloud addresses of the research data acquisition (Phase 18D), and nothing
// else. GET only. Kept apart from pupilCloudClient.ts and diagnosticEndpoints.ts so
// that discovery, synchronisation and the connection test cannot reach a file, export
// or enrichment address. Paths are built from validated UUIDs only.
//
// Evidence (docs/pupil-cloud-api.md, section 8):
//   specification     – recording_files, recording_events and the address of
//                       timeseries_export. The value `scene_video` of `exclude` is not
//                       in the specification; it comes from a Pupil Labs example.
//   official_example  – enrichment_list and enrichment_export: published example code
//                       only. Used only while PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED is
//                       exactly `true` (enrichmentImport.ts).


export interface AcquisitionTarget {
  workspaceId: string;
  projectId: string;
}

export type AcquisitionEndpoint =
  | { kind: 'recording_files'; recordingId: string }
  | { kind: 'recording_events'; recordingId: string }
  | { kind: 'timeseries_export'; recordingId: string }
  | { kind: 'enrichment_list' }
  | { kind: 'enrichment_export'; enrichmentId: string };

function pathId(value: string): string {
  if (!isUuid(value)) throw new Error('invalid identifier');
  return value.toLowerCase();
}

/** Builds the URL of an allowed address. Throws for anything but UUIDs. */
export function acquisitionUrl(target: AcquisitionTarget, endpoint: AcquisitionEndpoint): string {
  const workspace = `${PUPIL_CLOUD_API_BASE}/workspaces/${pathId(target.workspaceId)}`;
  const project = `${workspace}/projects/${pathId(target.projectId)}`;
  switch (endpoint.kind) {
    case 'recording_files':
      return `${workspace}/recordings/${pathId(endpoint.recordingId)}/files`;
    case 'recording_events':
      return `${workspace}/recordings/${pathId(endpoint.recordingId)}/events`;
    case 'timeseries_export':
      // One recording per request, without the scene video.
      return `${workspace}/recordings:raw-data-export?ids=${pathId(endpoint.recordingId)}&exclude=scene_video`;
    case 'enrichment_list':
      return `${project}/enrichments/`;
    case 'enrichment_export':
      return `${project}/enrichments/${pathId(endpoint.enrichmentId)}/export`;
  }
}

/** GET of a JSON address; only `result` of the documented envelope is returned. */
export async function getAcquisitionJson(
  target: AcquisitionTarget,
  endpoint: AcquisitionEndpoint,
  token: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const response = await fetchJson(
    fetchFn,
    acquisitionUrl(target, endpoint),
    { 'api-key': token, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind !== 'ok') return response;
  if (!isJsonObject(response.body) || !('result' in response.body)) return { kind: 'malformed' };
  return { kind: 'ok', body: response.body.result };
}

// ---- supabase/functions/_shared/enrichmentSwitch.ts --------------------------

// The switch of the enrichment addresses (Phase 18D). They appear in example code that
// Pupil Labs publishes, not in the specification, so they are off unless an
// administrator of the Supabase project sets this secret to exactly `true`. No code
// changes it.


export const ENRICHMENT_SWITCH_NAME = 'PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED';

export function isEnrichmentAccessEnabled(env: EnvReader): boolean {
  return env(ENRICHMENT_SWITCH_NAME) === 'true';
}

// ---- supabase/functions/_shared/fileCategories.ts ----------------------------

// Categories of the native files of a recording, by documented names. Shared by the
// data diagnostic (18A) and the asset check (18D). A file name never leaves the server.

export const FILE_CATEGORIES = [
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
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

/**
 * Category of a native recording file, by the names the official library
 * pupil-labs-neon-recording reads. The names themselves are never returned; an
 * unknown name is `other`.
 */
export function categorizeFile(name: string): FileCategory {
  const lower = name.toLowerCase();
  if (/^fixations\b/.test(lower)) return 'fixations';
  if (/^gaze(_|\b)/.test(lower)) return 'gaze';
  if (/^neon scene camera\b.*\.mp4$/.test(lower)) return 'scene_video';
  if (/^neon sensor module\b.*\.mp4$/.test(lower)) return 'eye_video';
  if (/^eye_state\b/.test(lower)) return 'eye_state';
  if (/^blinks\b/.test(lower)) return 'blinks';
  if (/^worn(_|\b)/.test(lower)) return 'worn';
  if (/^(ext)?imu\b/.test(lower)) return 'motion';
  if (/^event\b/.test(lower)) return 'events';
  if (/^calibration\b/.test(lower)) return 'calibration';
  if (/^(info|template|wearer)\.json$/.test(lower)) return 'metadata';
  return 'other';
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

// ---- supabase/functions/_shared/recordingAssets.ts ---------------------------

// Which research data Pupil Cloud offers for selected recordings (Phase 18D). Reads
// the processing state, the file list and the events of each recording: codes, counts
// and sizes only. Never a file name, event name, URL or upstream answer. Nothing is
// downloaded, stored or logged. The raw time series are not asked for here: whether
// the export starts is known only when it is requested (recordingImport.ts).


/** Three requests per recording; the browser asks for a longer list in parts. */
export const MAX_ASSET_RECORDINGS = 5;
const ASSET_CONCURRENCY = 2;
/** No new recording starts after this. */
const ASSET_BUDGET_MS = 45_000;

export const ASSET_ISSUES = [
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'fetch_timeout',
  'fetch_failed',
  'rate_limited',
  'not_attempted',
] as const;
export type AssetIssue = (typeof ASSET_ISSUES)[number];

export interface AssetFileCategory {
  category: FileCategory;
  count: number;
  /** `null` – at least one size was not reported. */
  bytes: number | null;
}

export interface RecordingAssets {
  recordingId: string;
  /** Why the recording was not read. The data itself may exist. */
  issue: AssetIssue | null;
  processing: RecordingProcessing | null;
  availability: RecordingAvailability | null;
  /** The native files listed. `null` – the list was not read. */
  files: AssetFileCategory[] | null;
  /** `null` – the events were not read. */
  eventCount: number | null;
}

export interface RecordingAssetsResult {
  state: 'ok' | 'partial' | ScopeFailureState;
  reason: AcquisitionReason | null;
  recordings: RecordingAssets[];
  /** The experimental enrichment addresses are switched on (server setting). */
  enrichmentAccess: boolean | null;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export function parseAssetsRequest(body: unknown): { studyId: string; recordingIds: string[] } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingIds,studyId') return null;
  const { studyId, recordingIds } = body;
  if (!isUuid(studyId) || !Array.isArray(recordingIds)) return null;
  if (recordingIds.length < 1 || recordingIds.length > MAX_ASSET_RECORDINGS) return null;
  const ids: string[] = [];
  for (const id of recordingIds as unknown[]) {
    if (!isUuid(id) || ids.includes(id.toLowerCase())) return null;
    ids.push(id.toLowerCase());
  }
  return { studyId, recordingIds: ids };
}

function summarizeFiles(list: readonly unknown[]): AssetFileCategory[] {
  const categories = new Map<FileCategory, AssetFileCategory>();
  for (const file of list) {
    const category = isJsonObject(file) && typeof file.name === 'string' ? categorizeFile(file.name) : 'other';
    const size = isJsonObject(file) ? file.size_bytes : null;
    const bytes = typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : null;
    const entry = categories.get(category) ?? { category, count: 0, bytes: 0 };
    entry.count += 1;
    entry.bytes = entry.bytes === null || bytes === null ? null : entry.bytes + bytes;
    categories.set(category, entry);
  }
  return [...categories.values()];
}

export async function handleRecordingAssets(request: Request, deps: AcquisitionDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();
  const respond = (
    state: RecordingAssetsResult['state'],
    reason: AcquisitionReason | null,
    httpStatus: number,
    extra: Partial<RecordingAssetsResult> = {},
  ): Response => {
    const result: RecordingAssetsResult = {
      state,
      reason,
      recordings: [],
      enrichmentAccess: null,
      retryAfterSeconds: null,
      ...extra,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseAssetsRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs: deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS,
      pupilTimeoutMs,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }

    let rateLimited = false;
    let retryAfterSeconds: number | null = null;
    const noteRateLimit = (seconds: number | null): void => {
      rateLimited = true;
      retryAfterSeconds = seconds;
    };
    const results = parsed.recordingIds.map((recordingId): RecordingAssets => emptyAssets(recordingId, 'not_attempted'));
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (rateLimited || clock() - startedAt >= (deps.budgetMs ?? ASSET_BUDGET_MS)) return;
        const index = next;
        next += 1;
        const recordingId = parsed.recordingIds[index];
        if (recordingId === undefined) return;
        results[index] = await readAssets(opened.scope, recordingId, deps, pupilTimeoutMs, noteRateLimit);
      }
    };
    await Promise.all(Array.from({ length: ASSET_CONCURRENCY }, () => worker()));
    const isPartial = results.some((entry) => entry.issue === 'not_attempted' || entry.issue === 'rate_limited');
    return respond(isPartial ? 'partial' : 'ok', isPartial ? (rateLimited ? 'rate_limited' : 'upstream_timeout') : null, 200, {
      recordings: results,
      enrichmentAccess: isEnrichmentAccessEnabled(deps.env),
      retryAfterSeconds,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}

function emptyAssets(recordingId: string, issue: AssetIssue): RecordingAssets {
  return { recordingId, issue, processing: null, availability: null, files: null, eventCount: null };
}

async function readAssets(
  scope: IntegrationScope,
  recordingId: string,
  deps: AcquisitionDependencies,
  timeoutMs: number,
  noteRateLimit: (retryAfterSeconds: number | null) => void,
): Promise<RecordingAssets> {
  const { settings, project } = scope;
  if (!isRecordingInProject(project, recordingId)) return emptyAssets(recordingId, 'recording_not_in_project');
  const detail = await getPupilResource(
    { kind: 'recording', workspaceId: settings.workspaceId, recordingId },
    settings.token,
    deps.fetchFn,
    timeoutMs,
  );
  if (detail.kind !== 'ok') {
    if (detail.kind === 'timeout') return emptyAssets(recordingId, 'fetch_timeout');
    if (detail.kind !== 'http_error') return emptyAssets(recordingId, 'fetch_failed');
    if (detail.status === 429) {
      noteRateLimit(detail.retryAfterSeconds);
      return emptyAssets(recordingId, 'rate_limited');
    }
    if (detail.status === 401 || detail.status === 403) return emptyAssets(recordingId, 'access_denied');
    return emptyAssets(recordingId, detail.status === 404 || detail.status === 410 ? 'recording_not_found' : 'fetch_failed');
  }
  const checked = checkRecordingDetail(detail.body, recordingId, project, settings.workspaceId);
  if (!checked.ok || !isJsonObject(detail.body)) {
    return emptyAssets(recordingId, !checked.ok && checked.reason === 'malformed_response' ? 'fetch_failed' : 'recording_not_in_project');
  }
  const fields = readRecordingFields(detail.body);
  const assets: RecordingAssets = {
    recordingId,
    issue: null,
    processing: fields.processing,
    availability: fields.availability,
    files: null,
    eventCount: null,
  };
  for (const kind of ['recording_files', 'recording_events'] as const) {
    const answer = await getAcquisitionJson(settings, { kind, recordingId }, settings.token, deps.fetchFn, timeoutMs);
    if (answer.kind === 'http_error' && answer.status === 429) {
      noteRateLimit(answer.retryAfterSeconds);
      return { ...assets, issue: 'rate_limited' };
    }
    if (answer.kind !== 'ok' || !Array.isArray(answer.body)) continue;
    if (kind === 'recording_files') assets.files = summarizeFiles(answer.body as unknown[]);
    else assets.eventCount = answer.body.length;
  }
  return assets;
}

// ---- supabase/functions/pupil-recording-assets/index.ts ----------------------

// Supabase Edge Function: pupil-recording-assets
//
// Reports, for up to five recordings of the authorized project ("daniel test"), what
// Pupil Cloud holds: processing state, categories and sizes of the listed files, and
// the number of events. GET requests only; returns codes, counts and sizes – never
// names, URLs, media or upstream responses – and saves nothing.
// JWT verification stays enabled (supabase/config.toml).
// Setup (Hebrew): docs/phase-18d-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-recording-assets.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleRecordingAssets(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
