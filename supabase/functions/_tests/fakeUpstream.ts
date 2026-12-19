// Test doubles for the Edge Function tests: a fake Supabase (Auth + Data API under
// Row Level Security) and a fake Pupil Cloud API. Every value is synthetic; no test
// sends a request to a network.

import type { FetchLike } from '../_shared/boundedFetch.ts';
import type { EnvReader } from '../_shared/pupilSettings.ts';

export const SUPABASE_URL = 'https://fake-project.supabase.test';
export const PUBLISHABLE_KEY = 'sb_publishable_TESTONLY_not_a_real_key_000';
export const PUPIL_TOKEN = 'TESTONLY-pupil-token-not-real-000001';
export const PUPIL_API = 'https://api.cloud.pupil-labs.com/v2';

export const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_WORKSPACE_ID = '66666666-6666-4666-8666-666666666666';
export const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_PROJECT_ID = '33333333-3333-4333-8333-333333333333';
export const STUDY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_STUDY_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const RECORDING_IDS = [
  '44444444-4444-4444-8444-444444444401',
  '44444444-4444-4444-8444-444444444402',
  '44444444-4444-4444-8444-444444444403',
];
export const UNRELATED_RECORDING_ID = '55555555-5555-4555-8555-555555555501';

/** Text that only unrelated studies' data contains; it must never reach a response. */
export const UNRELATED_MARKERS = [
  'Shared lab workspace',
  'other-study-project',
  'owner@example.test',
  'researcher@example.test',
  UNRELATED_RECORDING_ID,
  OTHER_PROJECT_ID,
];

export type Role = 'admin' | 'researcher' | 'viewer';

export const USERS = {
  admin: { jwt: 'testjwt.admin.signature', id: 'c0000000-0000-4000-8000-000000000001' },
  researcher: { jwt: 'testjwt.researcher.signature', id: 'c0000000-0000-4000-8000-000000000002' },
  viewer: { jwt: 'testjwt.viewer.signature', id: 'c0000000-0000-4000-8000-000000000003' },
  outsider: { jwt: 'testjwt.outsider.signature', id: 'c0000000-0000-4000-8000-000000000004' },
  suspended: { jwt: 'testjwt.suspended.signature', id: 'c0000000-0000-4000-8000-000000000005' },
  otherStudyAdmin: { jwt: 'testjwt.otheradmin.signature', id: 'c0000000-0000-4000-8000-000000000006' },
  anonymous: { jwt: 'testjwt.anonymous.signature', id: 'c0000000-0000-4000-8000-000000000007' },
} as const;

export const ALL_JWTS = Object.values(USERS).map((user) => user.jwt);

export function pupilEnvelope(result: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ code: status, result, status: 'success' }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function pupilError(status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ code: status, message: 'synthetic error', status: 'error' }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** `result` of GET /workspaces/{id}, with extra fields an unrelated study could see. */
export function workspaceResult(overrides: Record<string, unknown> = {}) {
  return {
    id: WORKSPACE_ID,
    name: 'Shared lab workspace',
    status: 'active',
    plan_id: 'synthetic-plan',
    created_by_user_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    owner_email: 'owner@example.test',
    deleted_at: null,
    ...overrides,
  };
}

/** `result` of GET /workspaces/{ws}/projects/{id} (schema `Project`). */
export function projectResult(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    name: 'daniel test',
    recording_ids: RECORDING_IDS,
    filter_ids: [],
    created_at: '2026-01-01T00:00:00Z',
    created_by_user_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    ...overrides,
  };
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
}

type Responder = (init: RequestInit) => Response | Promise<Response>;

/** Never answers; rejects when the caller aborts, like a real fetch. */
export const hang: Responder = (init) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  });

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export class FakeUpstream {
  readonly requests: RecordedRequest[] = [];
  /** `${studyId}:${userId}` → membership row. */
  readonly memberships = new Map<string, { role: Role; status: 'active' | 'suspended' }>();
  readonly studies = new Map<string, { id: string; archived_at: string | null }>();

  authUser: Responder | null = null;
  membershipQuery: Responder | null = null;
  workspace: Responder = () => pupilEnvelope(workspaceResult());
  project: Responder = () => pupilEnvelope(projectResult());

  constructor() {
    this.studies.set(STUDY_ID, { id: STUDY_ID, archived_at: null });
    this.studies.set(OTHER_STUDY_ID, { id: OTHER_STUDY_ID, archived_at: null });
    this.memberships.set(`${STUDY_ID}:${USERS.admin.id}`, { role: 'admin', status: 'active' });
    this.memberships.set(`${STUDY_ID}:${USERS.researcher.id}`, { role: 'researcher', status: 'active' });
    this.memberships.set(`${STUDY_ID}:${USERS.viewer.id}`, { role: 'viewer', status: 'active' });
    this.memberships.set(`${STUDY_ID}:${USERS.suspended.id}`, { role: 'admin', status: 'suspended' });
    this.memberships.set(`${OTHER_STUDY_ID}:${USERS.otherStudyAdmin.id}`, { role: 'admin', status: 'active' });
    this.memberships.set(`${STUDY_ID}:${USERS.anonymous.id}`, { role: 'admin', status: 'active' });
  }

  get pupilRequests(): RecordedRequest[] {
    return this.requests.filter((request) => request.url.startsWith(PUPIL_API));
  }

  get supabaseRequests(): RecordedRequest[] {
    return this.requests.filter((request) => request.url.startsWith(SUPABASE_URL));
  }

  private userForToken(headers: Record<string, string>) {
    const token = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1];
    return Object.values(USERS).find((user) => user.jwt === token) ?? null;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    this.requests.push({ url, method: init.method ?? 'GET', headers, redirect: init.redirect });
    const parsed = new URL(url);

    if (url === `${PUPIL_API}/workspaces/${WORKSPACE_ID}`) {
      if (headers['api-key'] !== PUPIL_TOKEN) return pupilError(401);
      return this.workspace(init);
    }
    if (url === `${PUPIL_API}/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}`) {
      if (headers['api-key'] !== PUPIL_TOKEN) return pupilError(401);
      return this.project(init);
    }
    if (url.startsWith(PUPIL_API)) return pupilError(404);

    if (parsed.origin !== SUPABASE_URL || headers.apikey !== PUBLISHABLE_KEY) {
      throw new TypeError('synthetic network error: unexpected destination');
    }
    const user = this.userForToken(headers);
    if (parsed.pathname === '/auth/v1/user') {
      if (this.authUser) return this.authUser(init);
      if (!user) return json({ code: 401, msg: 'invalid JWT' }, 401);
      return json({
        id: user.id,
        aud: 'authenticated',
        email: 'researcher@example.test',
        is_anonymous: user === USERS.anonymous,
      });
    }
    if (!user) return json({ message: 'JWT invalid' }, 401);
    if (parsed.pathname === '/rest/v1/study_members') {
      if (this.membershipQuery) return this.membershipQuery(init);
      const studyId = parsed.searchParams.get('study_id')?.replace(/^eq\./, '') ?? '';
      const userId = parsed.searchParams.get('user_id')?.replace(/^eq\./, '') ?? '';
      // Row Level Security: a user only ever sees their own row here.
      if (userId !== user.id) return json([]);
      const row = this.memberships.get(`${studyId}:${userId}`);
      return json(row ? [row] : []);
    }
    if (parsed.pathname === '/rest/v1/studies') {
      const studyId = parsed.searchParams.get('id')?.replace(/^eq\./, '') ?? '';
      const membership = this.memberships.get(`${studyId}:${user.id}`);
      const study = this.studies.get(studyId);
      return json(study && membership?.status === 'active' ? [study] : []);
    }
    return json({ message: 'not found' }, 404);
  };
}

/** The Edge Function secrets of a fully configured integration, with overrides. */
export function settingsEnv(overrides: Record<string, string | undefined> = {}): EnvReader {
  const values: Record<string, string | undefined> = {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
    PUPIL_INTEGRATION_ENABLED: 'true',
    PUPIL_CLOUD_TOKEN: PUPIL_TOKEN,
    PUPIL_WORKSPACE_ID: WORKSPACE_ID,
    PUPIL_PROJECT_ID: PROJECT_ID,
    PUPIL_AUTHORIZED_STUDY_ID: STUDY_ID,
    ...overrides,
  };
  return (name) => values[name];
}

interface RequestOptions {
  jwt?: string | null;
  body?: unknown;
  rawBody?: string;
  method?: string;
}

export function connectionRequest({
  jwt = USERS.admin.jwt,
  body = { studyId: STUDY_ID },
  rawBody,
  method = 'POST',
}: RequestOptions = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (jwt !== null) headers.authorization = `Bearer ${jwt}`;
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'OPTIONS') init.body = rawBody ?? JSON.stringify(body);
  return new Request('https://fake-project.supabase.test/functions/v1/pupil-connection-test', init);
}
