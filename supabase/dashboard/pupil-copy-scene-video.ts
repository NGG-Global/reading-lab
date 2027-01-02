// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-copy-scene-video" as a single file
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
//   supabase/functions/_shared/crc32.ts
//   supabase/functions/_shared/recordingScope.ts
//   supabase/functions/_shared/recordingMetadata.ts
//   supabase/functions/_shared/sceneVideoSource.ts
//   supabase/functions/_shared/databaseWrite.ts
//   supabase/functions/_shared/sceneVideoStore.ts
//   supabase/functions/_shared/zipStream.ts
//   supabase/functions/_shared/sceneVideoCopy.ts
//   supabase/functions/pupil-copy-scene-video/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-copy-scene-video", replace the editor content with this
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

// ---- supabase/functions/_shared/crc32.ts -------------------------------------

// CRC-32 as ZIP archives state it (polynomial 0xEDB88320), eight bytes at a time: a
// scene video is long, and an Edge Function has 2 seconds of CPU time per request.

const CRC_TABLES: readonly Uint32Array[] = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256));
  const [first = new Uint32Array(256)] = tables;
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    first[index] = value >>> 0;
  }
  for (let table = 1; table < 8; table += 1) {
    const previous = tables[table - 1] ?? first;
    const current = tables[table] ?? first;
    for (let index = 0; index < 256; index += 1) {
      const value = previous[index] ?? 0;
      current[index] = ((value >>> 8) ^ (first[value & 0xff] ?? 0)) >>> 0;
    }
  }
  return tables;
})();

/** Continues a CRC-32 over the next bytes; starts with 0. */
export function crc32Of(bytes: Uint8Array, previous = 0): number {
  const empty = new Uint32Array(256);
  const [t0 = empty, t1 = empty, t2 = empty, t3 = empty, t4 = empty, t5 = empty, t6 = empty, t7 = empty] = CRC_TABLES;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let crc = ~previous;
  let offset = 0;
  for (const end = bytes.length - 7; offset < end; offset += 8) {
    const low = crc ^ view.getUint32(offset, true);
    const high = view.getUint32(offset + 4, true);
    crc =
      (t7[low & 0xff] ?? 0) ^ (t6[(low >>> 8) & 0xff] ?? 0) ^ (t5[(low >>> 16) & 0xff] ?? 0) ^ (t4[low >>> 24] ?? 0) ^
      (t3[high & 0xff] ?? 0) ^ (t2[(high >>> 8) & 0xff] ?? 0) ^ (t1[(high >>> 16) & 0xff] ?? 0) ^ (t0[high >>> 24] ?? 0);
  }
  for (; offset < bytes.length; offset += 1) crc = (crc >>> 8) ^ (t0[(crc ^ (bytes[offset] ?? 0)) & 0xff] ?? 0);
  return ~crc >>> 0;
}

export function crc32Hex(value: number): string {
  return value.toString(16).padStart(8, '0');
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

// ---- supabase/functions/_shared/sceneVideoSource.ts --------------------------

// The export of ONE recording that holds its scene video: the request, the address and
// the checks before it is asked for. Shared by the private copy (Phase 18F) and by
// watching without a copy (Phase 19B).


/** The export holds the video and its data files. */
export const MAX_VIDEO_ARCHIVE_BYTES = 2_500_000_000;

export function parseSceneVideoRequest(body: unknown): { studyId: string; recordingId: string } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingId,studyId') return null;
  const { studyId, recordingId } = body;
  return isUuid(studyId) && isUuid(recordingId)
    ? { studyId: studyId.toLowerCase(), recordingId: recordingId.toLowerCase() }
    : null;
}

/** The one address with a scene video. It is left in the export on purpose. */
export function sceneVideoExportUrl(workspaceId: string, recordingId: string): string {
  if (!isUuid(workspaceId) || !isUuid(recordingId)) throw new Error('invalid identifier');
  return `${PUPIL_CLOUD_API_BASE}/workspaces/${workspaceId.toLowerCase()}/recordings:raw-data-export?ids=${recordingId.toLowerCase()}`;
}

export interface SourceRefusal {
  state: ScopeFailureState;
  reason: AcquisitionReason;
  httpStatus: number;
  retryAfterSeconds: number | null;
}

/** `null` – the recording belongs to the verified project and its processing has ended. */
export async function checkSceneVideoSource(
  recordingId: string,
  scope: { settings: { workspaceId: string; token: string }; project: VerifiedProject },
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<SourceRefusal | null> {
  const refuse = (
    state: ScopeFailureState,
    reason: AcquisitionReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): SourceRefusal => ({ state, reason, httpStatus, retryAfterSeconds });
  const { workspaceId, token } = scope.settings;
  const detail = await getPupilResource({ kind: 'recording', workspaceId, recordingId }, token, fetchFn, timeoutMs);
  if (detail.kind !== 'ok') {
    if (detail.kind === 'timeout') return refuse('error', 'upstream_timeout');
    if (detail.kind === 'http_error' && detail.status === 429) {
      return refuse('error', 'rate_limited', 200, detail.retryAfterSeconds);
    }
    return refuse('error', 'recording_unavailable');
  }
  const checked = checkRecordingDetail(detail.body, recordingId, scope.project, workspaceId);
  if (!checked.ok || !isJsonObject(detail.body)) return refuse('refused', 'recording_not_in_project', 403);
  const { availability, processing } = readRecordingFields(detail.body);
  if (availability === 'trashed') return refuse('refused', 'recording_trashed');
  if (availability === 'upload_incomplete') return refuse('refused', 'recording_not_uploaded');
  if (processing === 'processing') return refuse('refused', 'recording_processing');
  if (processing === 'error') return refuse('refused', 'recording_processing_failed');
  return null;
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

// ---- supabase/functions/_shared/sceneVideoStore.ts ---------------------------

// The private copy of a scene video in the study's own Supabase project (Phase 18F):
// the registry (public.scene_videos, migration 0018) and the object in the bucket
// study-recordings. Everything runs with the caller's JWT under Row Level Security;
// the function holds no key that could do more than the caller.


export const SCENE_VIDEO_STORE_REASONS = [
  'storage_disabled',
  'storage_not_ready',
  'study_data_unavailable',
  'recording_not_in_study',
  'already_stored',
  'copy_in_progress',
  'participant_withdrawn',
  'not_permitted',
  'storage_refused',
  'storage_quota',
  'file_too_large',
  'storage_unavailable',
] as const;
export type SceneVideoStoreReason = (typeof SCENE_VIDEO_STORE_REASONS)[number];

export interface SceneVideoStoreAccess {
  supabase: SupabaseAccessSettings;
  accessToken: string;
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

/** A reservation older than this belongs to a copy that ended without a word. */
export const STALE_RESERVATION_MS = 15 * 60 * 1000;
const SCENE_VIDEO_BUCKET = 'study-recordings';

function storeHeaders({ supabase, accessToken }: SceneVideoStoreAccess): Record<string, string> {
  return { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' };
}

async function readStoreRows(access: SceneVideoStoreAccess, query: string): Promise<Record<string, unknown>[] | 'missing' | null> {
  const answer = await fetchJson(access.fetchFn, `${access.supabase.url}/rest/v1/${query}`, storeHeaders(access), access.timeoutMs);
  // 400 or 404: the column or the table does not exist, so migration 0018 was not run.
  if (answer.kind === 'http_error' && (answer.status === 400 || answer.status === 404)) return 'missing';
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return null;
  const rows = (answer.body as unknown[]).filter(isJsonObject);
  return rows.length === answer.body.length ? rows : null;
}

async function saveStoreRow(access: SceneVideoStoreAccess, operation: Record<string, unknown>): Promise<string | null> {
  const saved = await postJson(
    access.fetchFn,
    `${access.supabase.url}/rest/v1/rpc/save_study_changes`,
    storeHeaders(access),
    { p_study_id: access.studyId, p_operations: [{ entity: 'scene_video', ...operation }] },
    access.timeoutMs,
  );
  if (saved.kind === 'ok') return null;
  return saved.kind === 'http_error' ? (saved.errorCode ?? 'unknown') : 'unknown';
}

/**
 * The switch, the recording in the study and earlier copies. Returns the internal
 * identifier of the recording. A reservation left behind by an interrupted copy is
 * closed as failed, so that it does not block a new attempt for good.
 */
export async function prepareSceneVideoCopy(
  access: SceneVideoStoreAccess,
  pupilRecordingId: string,
  now: Date,
): Promise<{ ok: true; recordingId: string } | { ok: false; reason: SceneVideoStoreReason }> {
  const stop = (reason: SceneVideoStoreReason) => ({ ok: false, reason }) as const;
  const studies = await readStoreRows(access, `studies?select=id,video_storage_enabled&id=eq.${access.studyId}`);
  if (studies === 'missing') return stop('storage_not_ready');
  if (studies?.length !== 1) return stop('study_data_unavailable');
  if (studies[0]?.video_storage_enabled !== true) return stop('storage_disabled');

  const recordings = await readStoreRows(
    access,
    `recordings?select=id,archived_at&study_id=eq.${access.studyId}&pupil_cloud_recording_id=in.(${pupilRecordingId})`,
  );
  if (recordings === null || recordings === 'missing') return stop('study_data_unavailable');
  const active = recordings.filter((row) => row.archived_at === null);
  const recordingId = active[0]?.id;
  if (active.length !== 1 || !isUuid(recordingId)) return stop('recording_not_in_study');

  const copies = await readStoreRows(
    access,
    `scene_videos?select=id,upload_status,reserved_at,archived_at,version&study_id=eq.${access.studyId}&recording_id=in.(${recordingId})`,
  );
  if (copies === 'missing') return stop('storage_not_ready');
  if (copies === null) return stop('study_data_unavailable');
  for (const copy of copies) {
    if (copy.archived_at !== null) continue;
    if (copy.upload_status === 'stored') return stop('already_stored');
    if (copy.upload_status !== 'reserved') continue;
    const age = now.getTime() - Date.parse(String(copy.reserved_at));
    if (!(age > STALE_RESERVATION_MS)) return stop('copy_in_progress');
    if (!(await failSceneVideo(access, String(copy.id), Number(copy.version)))) return stop('study_data_unavailable');
  }
  return { ok: true, recordingId };
}

export async function reserveSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  recordingId: string,
): Promise<SceneVideoStoreReason | null> {
  const code = await saveStoreRow(access, { kind: 'create', id: videoId, values: { recording_id: recordingId } });
  switch (code) {
    case null:
      return null;
    case '23505':
      return 'copy_in_progress';
    case 'RLV01':
      return 'participant_withdrawn';
    case '42501':
      return 'not_permitted';
    default:
      return 'study_data_unavailable';
  }
}

/** The database checks that the object exists and has this size. */
export async function confirmSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  content: { byteSize: number; crc32: string },
): Promise<boolean> {
  const code = await saveStoreRow(access, {
    kind: 'update',
    id: videoId,
    version: 1,
    values: { upload_status: 'stored', byte_size: content.byteSize, crc32: content.crc32, archived: false },
  });
  return code === null;
}

export async function failSceneVideo(access: SceneVideoStoreAccess, videoId: string, version = 1): Promise<boolean> {
  return (
    (await saveStoreRow(access, {
      kind: 'update',
      id: videoId,
      version,
      values: { upload_status: 'failed', archived: false },
    })) === null
  );
}

/**
 * Sends the video as one streamed upload, never replacing an object. Supabase accepts
 * standard uploads up to 5 GB or the limit of the project; it recommends resumable
 * uploads above 6 MB, which need the size in advance (docs/scene-video-storage.md).
 */
export async function uploadSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  content: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<SceneVideoStoreReason | null> {
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      ...storeHeaders(access),
      'content-type': 'video/mp4',
      'cache-control': 'no-store',
      'x-upsert': 'false',
    },
    body: content,
    duplex: 'half',
    redirect: 'manual',
    signal,
  };
  let response: Response;
  try {
    response = await access.fetchFn(
      `${access.supabase.url}/storage/v1/object/${SCENE_VIDEO_BUCKET}/${access.studyId}/${videoId}`,
      init,
    );
  } catch {
    return 'storage_unavailable';
  }
  let stated = '';
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    if (isJsonObject(body)) stated = `${String(body.statusCode)} ${String(body.code)} ${String(body.error)}`;
  } else {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const is = (status: number, word: RegExp) => response.status === status || word.test(stated);
  if (is(413, /\b413\b|EntityTooLarge|Payload too large/i)) return 'file_too_large';
  if (is(402, /\b402\b/)) return 'storage_quota';
  if (response.status >= 500 || response.status === 429) return 'storage_unavailable';
  return 'storage_refused';
}

// ---- supabase/functions/_shared/zipStream.ts ---------------------------------

// Reads a ZIP archive while it arrives, entry by entry, without collecting it. Used to
// take the scene video out of the export of one recording (Phase 18F).
//
// A streamed archive may state the size of an entry only after its data (general
// purpose bit 3). The end is then found by the data descriptor: its signature, the
// number of compressed bytes read so far, and the signature of the next header right
// after it must all agree. Format: APPNOTE.TXT 6.3.10, sections 4.3.7 to 4.3.16.

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const ZIP64_END_OF_DIRECTORY = 0x06064b50;
const DATA_DESCRIPTOR = 0x08074b50;
const UNKNOWN_32 = 0xffffffff;
/** Signature, CRC, two 64-bit sizes and the next signature. */
const DESCRIPTOR_LOOKAHEAD = 28;

export class ZipStreamError extends Error {
  readonly code: 'damaged' | 'unsupported';

  constructor(code: 'damaged' | 'unsupported') {
    super(code);
    this.code = code;
  }
}

export interface ZipStreamEntry {
  /** The path inside the archive. Never leaves the function. */
  path: string;
  /** The uncompressed content. Read it to its end before asking for the next entry, or not at all. */
  content: () => ReadableStream<Uint8Array>;
  /** The CRC-32 the archive states; known once the content was read. */
  statedCrc32: () => number | null;
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

function u64(bytes: Uint8Array, offset: number): number {
  return u32(bytes, offset) + u32(bytes, offset + 4) * 0x1_0000_0000;
}

export class ZipStreamReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private buffer: Uint8Array = new Uint8Array(0);
  private finished = false;
  /** The compressed content of the entry handed out last, until its end was reached. */
  private open: AsyncGenerator<Uint8Array, void> | null = null;

  constructor(archive: ReadableStream<Uint8Array>) {
    this.reader = archive.getReader();
  }

  /** `null` – the archive ended as it should. An archive that was cut off is `damaged`. */
  async next(): Promise<ZipStreamEntry | null> {
    if (this.open !== null) {
      // The rest of an entry that was not read is skipped without inflating it.
      const rest = this.open;
      while ((await rest.next()).done !== true);
      this.open = null;
    }
    if (!(await this.fill(4))) throw new ZipStreamError('damaged');
    const signature = u32(this.buffer, 0);
    if (signature === CENTRAL_HEADER || signature === END_OF_DIRECTORY) {
      await this.readToEnd();
      return null;
    }
    if (signature !== LOCAL_HEADER || !(await this.fill(30))) throw new ZipStreamError('damaged');
    const header = this.take(30);
    const flags = u16(header, 6);
    const method = u16(header, 8);
    let compressedSize = u32(header, 18);
    const nameLength = u16(header, 26);
    const extraLength = u16(header, 28);
    if (!(await this.fill(nameLength + extraLength))) throw new ZipStreamError('damaged');
    const path = new TextDecoder().decode(this.take(nameLength));
    const extra = this.take(extraLength);
    // Encrypted entries (bits 0, 6, 13) and other methods than store and deflate.
    if ((flags & 0x2041) !== 0 || (method !== 0 && method !== 8)) throw new ZipStreamError('unsupported');
    if (compressedSize === UNKNOWN_32) {
      const stated = zip64CompressedSize(extra, u32(header, 22) === UNKNOWN_32);
      if (stated !== null) compressedSize = stated;
    }
    let crc: number | null = null;
    const raw = (flags & 0x8) !== 0
      ? this.untilDescriptor((value) => { crc = value; })
      : this.exactly(compressedSize, () => { crc = u32(header, 14); });
    this.open = raw;
    return {
      path,
      statedCrc32: () => crc,
      content: () => {
        const stream = new ReadableStream<Uint8Array>({
          async pull(output) {
            const { done, value } = await raw.next();
            if (done === true) output.close();
            else output.enqueue(value);
          },
        }, { highWaterMark: 0 });
        return method === 0
          ? stream
          : stream.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
      },
    };
  }

  /** Stops reading the archive. */
  async cancel(): Promise<void> {
    await this.reader.cancel().catch(() => undefined);
  }

  private async readMore(): Promise<Uint8Array | null> {
    if (this.finished) return null;
    const { done, value } = await this.reader.read();
    if (done) {
      this.finished = true;
      return null;
    }
    return value;
  }

  private async fill(length: number): Promise<boolean> {
    if (this.buffer.length >= length) return true;
    const parts = [this.buffer];
    let total = this.buffer.length;
    while (total < length) {
      const more = await this.readMore();
      if (more === null) break;
      parts.push(more);
      total += more.length;
    }
    this.buffer = joinBytes(parts, total);
    return total >= length;
  }

  private take(length: number): Uint8Array {
    const taken = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return taken;
  }

  private async *exactly(length: number, onEnd: () => void): AsyncGenerator<Uint8Array, void> {
    let left = length;
    while (left > 0) {
      if (this.buffer.length === 0 && !(await this.fill(1))) throw new ZipStreamError('damaged');
      const part = this.take(Math.min(left, this.buffer.length));
      left -= part.length;
      yield part;
    }
    onEnd();
  }

  private async *untilDescriptor(onEnd: (crc: number) => void): AsyncGenerator<Uint8Array, void> {
    let passed = 0;
    for (;;) {
      const complete = await this.fill(DESCRIPTOR_LOOKAHEAD);
      const { buffer } = this;
      // A position closer to the end than the lookahead waits for more bytes.
      const limit = complete ? buffer.length - DESCRIPTOR_LOOKAHEAD + 1 : buffer.length;
      let at = buffer.indexOf(0x50);
      let descriptorLength = 0;
      while (at !== -1 && at < limit) {
        descriptorLength = descriptorLengthAt(buffer, at, passed + at);
        if (descriptorLength > 0) break;
        at = buffer.indexOf(0x50, at + 1);
      }
      if (descriptorLength > 0) {
        if (at > 0) yield this.take(at);
        onEnd(u32(this.take(descriptorLength), 4));
        return;
      }
      if (!complete) throw new ZipStreamError('damaged');
      passed += limit;
      yield this.take(limit);
    }
  }

  /** The directory at the end proves that the archive was not cut off. */
  private async readToEnd(): Promise<void> {
    let tail = this.buffer;
    this.buffer = new Uint8Array(0);
    for (let more = await this.readMore(); more !== null; more = await this.readMore()) {
      const joined = joinBytes([tail, more], tail.length + more.length);
      // The end record is 22 bytes and a comment of at most 65,535.
      tail = joined.subarray(Math.max(0, joined.length - 65_557));
    }
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail[at] === 0x50 && u32(tail, at) === END_OF_DIRECTORY && at + 22 + u16(tail, at + 20) === tail.length) return;
    }
    throw new ZipStreamError('damaged');
  }
}

function joinBytes(parts: readonly Uint8Array[], total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function zip64CompressedSize(extra: Uint8Array, hasSize: boolean): number | null {
  for (let at = 0; at + 4 <= extra.length;) {
    const length = u16(extra, at + 2);
    // Uncompressed size first, then the compressed one, each only when it is needed.
    const offset = at + 4 + (hasSize ? 8 : 0);
    if (u16(extra, at) === 1 && offset + 8 <= at + 4 + length && offset + 8 <= extra.length) return u64(extra, offset);
    at += 4 + length;
  }
  return null;
}

/** The length of a data descriptor at this position that agrees with everything around it; 0 for none. */
function descriptorLengthAt(bytes: Uint8Array, at: number, compressedSize: number): number {
  if (bytes[at + 1] !== 0x4b || at + 20 > bytes.length || u32(bytes, at) !== DATA_DESCRIPTOR) return 0;
  const isNextHeader = (offset: number): boolean =>
    offset + 4 <= bytes.length && [LOCAL_HEADER, CENTRAL_HEADER, ZIP64_END_OF_DIRECTORY].includes(u32(bytes, offset));
  if (u32(bytes, at + 8) === compressedSize % 0x1_0000_0000 && isNextHeader(at + 16)) return 16;
  if (at + 28 <= bytes.length && u64(bytes, at + 8) === compressedSize && isNextHeader(at + 24)) return 24;
  return 0;
}

// ---- supabase/functions/_shared/sceneVideoCopy.ts ----------------------------

// Copies the scene video of ONE recording from Pupil Cloud into the private storage of
// the study (Phase 18F). Watching without a copy is a separate function (recordingView.ts).
//
// Pupil Cloud is read with one GET request: the raw-data export of the recording, the
// download "Timeseries Data + Scene Video". Nothing there is changed or deleted. The
// export is read while it arrives; only the video is passed on, and nothing is kept.
//
// The video is identified by content, never by a guess: the export must hold exactly
// one info.json, whose recording_id is the requested recording, and exactly one file
// with the documented name of a scene video, in the same folder. The end of the video is
// held back until the whole archive confirmed this, so a wrong or damaged video never
// becomes a complete object. The bytes must have the CRC-32 the archive states.
//
// Two locks, both off: the secret PUPIL_VIDEO_COPY_ENABLED (exactly `true`) and the
// study's switch video_storage_enabled.


export const VIDEO_COPY_SWITCH_NAME = 'PUPIL_VIDEO_COPY_ENABLED';

export const SCENE_VIDEO_REASONS = [
  'video_copy_disabled',
  'video_not_found',
  'several_videos',
  'recording_mismatch',
  'archive_damaged',
  'archive_unsupported',
  'time_limit',
  'not_confirmed',
] as const;
export type SceneVideoReason =
  | ScopeFailureReason
  | AcquisitionReason
  | SceneVideoStoreReason
  | (typeof SCENE_VIDEO_REASONS)[number];

/** One line of the answer. The last line is always a result; without it the copy was interrupted. */
export type SceneVideoMessage =
  | { type: 'progress'; bytes: number }
  | { type: 'result'; ok: true; bytes: number }
  | { type: 'result'; ok: false; reason: SceneVideoReason; retryAfterSeconds: number | null };

export const MAX_SCENE_VIDEO_BYTES = 2_000_000_000;
/** Below the 400 seconds of a worker on the Supabase Pro plan; the Free plan stops it at 150. */
export const VIDEO_TOTAL_TIMEOUT_MS = 380_000;
const MAX_INFO_BYTES = 1_048_576;
const PROGRESS_STEP_BYTES = 4 * 1024 * 1024;
/** `<beginning of section ID>_<section start>-<section end>.mp4` (Pupil Labs, "Recording Format"). Published exports state the times with decimals. */
const SCENE_VIDEO_FILE = /^[0-9a-f]+(?:-[0-9a-f]+)*_[0-9]+(?:\.[0-9]+)?-[0-9]+(?:\.[0-9]+)?\.mp4$/i;

export interface SceneVideoDependencies extends AcquisitionDependencies {
  newId: () => string;
}

class CopyStop extends Error {
  readonly reason: SceneVideoReason;

  constructor(reason: SceneVideoReason) {
    super(reason);
    this.reason = reason;
  }
}

function splitPath(path: string): { folder: string; file: string } {
  const at = path.lastIndexOf('/');
  return { folder: path.slice(0, at + 1), file: path.slice(at + 1) };
}

async function readRecordingIdOfInfo(content: ReadableStream<Uint8Array>): Promise<string | null> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const reader = content.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_INFO_BYTES) throw new CopyStop('recording_mismatch');
    text += decoder.decode(value, { stream: true });
  }
  try {
    const parsed: unknown = JSON.parse(text + decoder.decode());
    // One field is read; names in the file are never looked at.
    return isJsonObject(parsed) && isUuid(parsed.recording_id) ? parsed.recording_id.toLowerCase() : null;
  } catch {
    return null;
  }
}

interface CopyRequest {
  access: SceneVideoStoreAccess;
  archive: ReadableStream<Uint8Array>;
  /** Identifier in Pupil Cloud, and in the study. */
  pupilRecordingId: string;
  recordingId: string;
  videoId: string;
  signal: AbortSignal;
  onProgress: (bytes: number) => void;
}

/** Reads the archive, uploads its video and confirms the copy. Returns the number of bytes. */
async function copyVideoOfArchive(request: CopyRequest): Promise<number> {
  const { access, pupilRecordingId, videoId } = request;
  const zip = new ZipStreamReader(request.archive);
  const uploadControl = new AbortController();
  const signal = AbortSignal.any([request.signal, uploadControl.signal]);
  let infoFolder: string | null = null;
  let videoFolder: string | null = null;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let upload: Promise<SceneVideoStoreReason | null> | null = null;
  let held: Uint8Array | null = null;
  let bytes = 0;
  let crc = 0;
  let reserved = false;

  const send = async (part: Uint8Array): Promise<void> => {
    if (writer === null || upload === null) throw new CopyStop('storage_unavailable');
    // An upload that ended early (refused, too large) ends the copy with its reason.
    const early = await Promise.race([
      writer.write(part).then(() => undefined, () => undefined),
      upload.then((reason) => ({ reason })),
    ]);
    if (early !== undefined) throw new CopyStop(early.reason ?? 'storage_unavailable');
  };

  try {
    for (let entry = await zip.next(); entry !== null; entry = await zip.next()) {
      const { folder, file } = splitPath(entry.path);
      if (file === 'info.json') {
        if (infoFolder !== null || (await readRecordingIdOfInfo(entry.content())) !== pupilRecordingId) {
          throw new CopyStop('recording_mismatch');
        }
        infoFolder = folder;
        continue;
      }
      if (!SCENE_VIDEO_FILE.test(file)) continue;
      if (videoFolder !== null) throw new CopyStop('several_videos');
      videoFolder = folder;

      const refused = await reserveSceneVideo(access, videoId, request.recordingId);
      if (refused !== null) throw new CopyStop(refused);
      reserved = true;
      const pipe = new TransformStream<Uint8Array, Uint8Array>();
      writer = pipe.writable.getWriter();
      writer.closed.catch(() => undefined);
      upload = uploadSceneVideo(access, videoId, pipe.readable, signal);

      const reader = entry.content().getReader();
      let reported = 0;
      let head: number[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.length === 0) continue;
        // The first bytes of the video may arrive in several parts.
        if (head.length < 8) {
          head = [...head, ...value.subarray(0, 8 - head.length)];
          if (head.length === 8 && !isMp4Start(head)) throw new CopyStop('unexpected_answer');
        }
        bytes += value.length;
        if (bytes > MAX_SCENE_VIDEO_BYTES) throw new CopyStop('file_too_large');
        crc = crc32Of(value, crc);
        if (held !== null) await send(held);
        held = value;
        if (bytes - reported >= PROGRESS_STEP_BYTES) {
          reported = bytes;
          request.onProgress(bytes);
        }
      }
      if (held !== null && head.length < 8) throw new CopyStop('unexpected_answer');
      if (held === null || entry.statedCrc32() !== crc) throw new CopyStop('archive_damaged');
    }
    // The whole archive was read: only now is the last part of the video sent.
    if (held === null || writer === null || upload === null) throw new CopyStop('video_not_found');
    if (infoFolder === null || infoFolder !== videoFolder) throw new CopyStop('recording_mismatch');
    await send(held);
    void writer.close().catch(() => undefined);
    const reason = await upload;
    if (reason !== null) throw new CopyStop(reason);
    if (!(await confirmSceneVideo(access, videoId, { byteSize: bytes, crc32: crc32Hex(crc) }))) {
      throw new CopyStop('not_confirmed');
    }
    return bytes;
  } catch (error) {
    // The upload ends without its last part, so no complete object is left.
    uploadControl.abort();
    void writer?.abort().catch(() => undefined);
    await upload;
    await zip.cancel();
    if (reserved) await failSceneVideo(access, videoId);
    throw error;
  }
}

/** An MP4 file starts with a `ftyp` box. */
function isMp4Start(head: readonly number[]): boolean {
  return String.fromCharCode(...head.slice(4, 8)) === 'ftyp';
}

export async function handleSceneVideoCopy(request: Request, deps: SceneVideoDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const refuse = (
    state: ScopeFailureState,
    reason: SceneVideoReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): Response => jsonResponse({ state, reason, retryAfterSeconds, checkedAt: deps.now().toISOString() }, httpStatus);
  try {
    if (request.method !== 'POST') return refuse('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return refuse('unauthorized', 'not_authenticated', 401);
    const parsed = parseSceneVideoRequest(await readSmallJsonBody(request));
    if (parsed === null) return refuse('error', 'invalid_request', 400);
    const { studyId, recordingId: pupilRecordingId } = parsed;
    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return refuse(state, reason, httpStatus, retryAfterSeconds);
    }
    if (deps.env(VIDEO_COPY_SWITCH_NAME) !== 'true') return refuse('not_configured', 'video_copy_disabled');
    const { settings, project, supabase } = opened.scope;
    if (!isRecordingInProject(project, pupilRecordingId)) return refuse('refused', 'recording_not_in_project', 403);
    const access: SceneVideoStoreAccess = { supabase, accessToken, studyId, fetchFn: deps.fetchFn, timeoutMs: supabaseTimeoutMs };
    const prepared = await prepareSceneVideoCopy(access, pupilRecordingId, deps.now());
    if (!prepared.ok) {
      return prepared.reason === 'study_data_unavailable'
        ? refuse('error', prepared.reason, 503)
        : refuse('refused', prepared.reason);
    }

    const source = await checkSceneVideoSource(pupilRecordingId, { settings, project }, deps.fetchFn, pupilTimeoutMs);
    if (source !== null) return refuse(source.state, source.reason, source.httpStatus, source.retryAfterSeconds);

    return streamCopy(request, deps, access, {
      url: sceneVideoExportUrl(settings.workspaceId, pupilRecordingId),
      token: settings.token,
      pupilRecordingId,
      recordingId: prepared.recordingId,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return refuse('error', 'upstream_unavailable', 500);
  }
}

/** Answers at once and reports the copy line by line, so that a long copy is not cut off as idle. */
function streamCopy(
  request: Request,
  deps: SceneVideoDependencies,
  access: SceneVideoStoreAccess,
  source: { url: string; token: string; pupilRecordingId: string; recordingId: string },
): Response {
  const encoder = new TextEncoder();
  const leaving = new AbortController();
  request.signal.addEventListener('abort', () => {
    leaving.abort();
  });
  const totalTimeoutMs = deps.totalTimeoutMs ?? VIDEO_TOTAL_TIMEOUT_MS;
  let timedOut = false;
  // Also ends an upload that no longer accepts anything.
  const timer = setTimeout(() => {
    timedOut = true;
    leaving.abort();
  }, totalTimeoutMs);
  const body = new ReadableStream<Uint8Array>({
    async start(output) {
      const report = (message: SceneVideoMessage): void => {
        try {
          output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
        } catch {
          // The browser went away; the copy is being stopped.
        }
      };
      const fail = (reason: SceneVideoReason, retryAfterSeconds: number | null = null): void => {
        report({ type: 'result', ok: false, reason, retryAfterSeconds });
      };
      report({ type: 'progress', bytes: 0 });
      try {
        const archive = await openArchiveStream({
          fetchFn: deps.fetchFn,
          url: source.url,
          token: source.token,
          // Pupil Cloud may prepare a large export before the first byte.
          openTimeoutMs: deps.openTimeoutMs ?? totalTimeoutMs,
          totalTimeoutMs,
          maxBytes: deps.maxArchiveBytes ?? MAX_VIDEO_ARCHIVE_BYTES,
          signal: leaving.signal,
        });
        if (archive.kind !== 'ok') {
          const { reason, retryAfterSeconds } = streamFailure(archive);
          fail(reason, retryAfterSeconds);
        } else {
          const bytes = await copyVideoOfArchive({
            access,
            archive: archive.body,
            pupilRecordingId: source.pupilRecordingId,
            recordingId: source.recordingId,
            videoId: deps.newId(),
            signal: leaving.signal,
            onProgress: (sent) => {
              report({ type: 'progress', bytes: sent });
            },
          });
          report({ type: 'result', ok: true, bytes });
        }
      } catch (error) {
        if (timedOut) fail('time_limit');
        else if (error instanceof CopyStop) fail(error.reason);
        else if (error instanceof ZipStreamError) fail(error.code === 'damaged' ? 'archive_damaged' : 'archive_unsupported');
        else fail('upstream_unavailable');
      }
      clearTimeout(timer);
      try {
        output.close();
      } catch {
        // Already closed by the browser.
      }
    },
    cancel() {
      leaving.abort();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

// ---- supabase/functions/pupil-copy-scene-video/index.ts ----------------------

// Supabase Edge Function: pupil-copy-scene-video
//
// Copies the scene video of one recording of the authorized project into the private
// bucket study-recordings, for a researcher or administrator of the study. Pupil Cloud
// is only read. Off unless the secret PUPIL_VIDEO_COPY_ENABLED is exactly `true` and the
// study's switch video_storage_enabled is on. JWT verification stays enabled
// (supabase/config.toml). Setup (Hebrew): docs/phase-18f-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-copy-scene-video.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleSceneVideoCopy(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  }),
);
