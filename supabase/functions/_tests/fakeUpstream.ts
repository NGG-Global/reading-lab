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

/** A row of the fake study tables (every row carries its study). */
export type DbRow = Record<string, unknown> & { study_id: string };

export interface RpcCall {
  studyId: unknown;
  operations: Record<string, unknown>[];
}

export class FakeUpstream {
  readonly requests: RecordedRequest[] = [];
  /** Pupil Cloud recordings of the workspace, by id (`result` of the detail endpoint). */
  readonly recordings = new Map<string, Record<string, unknown>>();
  /** Pupil Cloud wearers of the workspace, by id. */
  readonly wearers = new Map<string, Record<string, unknown>>();
  /** Per-recording or per-wearer answers that replace the default one. */
  readonly recordingResponders = new Map<string, Responder>();
  readonly wearerResponders = new Map<string, Responder>();
  /** The study tables the synchronisation reads, under a simplified RLS. */
  readonly db: { participants: DbRow[]; sessions: DbRow[]; recordings: DbRow[] } = {
    participants: [],
    sessions: [],
    recordings: [],
  };
  readonly rpcCalls: RpcCall[] = [];
  /** Replaces the default save (which applies the operations to `db`). */
  rpc: Responder | null = null;
  /** Answer of a table query, instead of the rows (e.g. a 400 for a missing column). */
  tableResponders = new Map<string, Responder>();
  private inFlight = 0;
  /** Highest number of Pupil Cloud requests in flight at the same time. */
  maxPupilInFlight = 0;
  /** `${studyId}:${userId}` → membership row. */
  readonly memberships = new Map<string, { role: Role; status: 'active' | 'suspended' }>();
  readonly studies = new Map<
    string,
    {
      id: string;
      archived_at: string | null;
      data_origin: 'synthetic' | 'imported' | 'study';
      enrichment_storage_enabled?: boolean;
      eye_tracking_storage_enabled?: boolean;
    }
  >();
  /** The storage columns do not exist: migration 0015 was not run. */
  storageColumnsMissing = false;

  authUser: Responder | null = null;
  membershipQuery: Responder | null = null;
  workspace: Responder = () => pupilEnvelope(workspaceResult());
  project: Responder = () => pupilEnvelope(projectResult());

  constructor() {
    this.studies.set(STUDY_ID, { id: STUDY_ID, archived_at: null, data_origin: 'study' });
    this.studies.set(OTHER_STUDY_ID, { id: OTHER_STUDY_ID, archived_at: null, data_origin: 'study' });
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
    const recordingMatch = new RegExp(`^${PUPIL_API}/workspaces/${WORKSPACE_ID}/recordings/([0-9a-f-]{36})$`).exec(url);
    const wearerMatch = new RegExp(`^${PUPIL_API}/workspaces/${WORKSPACE_ID}/wearers/([0-9a-f-]{36})$`).exec(url);
    if (recordingMatch?.[1] || wearerMatch?.[1]) {
      if (headers['api-key'] !== PUPIL_TOKEN) return pupilError(401);
      this.inFlight += 1;
      this.maxPupilInFlight = Math.max(this.maxPupilInFlight, this.inFlight);
      try {
        await Promise.resolve();
        if (recordingMatch?.[1]) {
          const id = recordingMatch[1];
          const responder = this.recordingResponders.get(id);
          if (responder) return await responder(init);
          const recording = this.recordings.get(id);
          return recording ? pupilEnvelope(recording) : pupilError(404);
        }
        const id = wearerMatch?.[1] ?? '';
        const responder = this.wearerResponders.get(id);
        if (responder) return await responder(init);
        const wearer = this.wearers.get(id);
        return wearer ? pupilEnvelope(wearer) : pupilError(404);
      } finally {
        this.inFlight -= 1;
      }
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
      if (this.storageColumnsMissing && parsed.search.includes('_storage_enabled')) {
        return json({ code: '42703', message: 'column does not exist' }, 400);
      }
      return json(study && membership?.status === 'active' ? [study] : []);
    }
    const table = /^\/rest\/v1\/(participants|sessions|recordings)$/.exec(parsed.pathname)?.[1];
    if (table === 'participants' || table === 'sessions' || table === 'recordings') {
      const override = this.tableResponders.get(table);
      if (override) return override(init);
      return json(this.selectRows(table, parsed.searchParams, user.id));
    }
    if (parsed.pathname === '/rest/v1/rpc/save_study_changes' && init.method === 'POST') {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as { p_study_id: unknown; p_operations: Record<string, unknown>[] };
      this.rpcCalls.push({ studyId: body.p_study_id, operations: body.p_operations });
      if (this.rpc) return this.rpc(init);
      return this.applyOperations(String(body.p_study_id), body.p_operations, user.id);
    }
    return json({ message: 'not found' }, 404);
  };

  private canRead(studyId: string, userId: string): boolean {
    return this.memberships.get(`${studyId}:${userId}`)?.status === 'active';
  }

  /** A minimal PostgREST: eq on study_id, in.(...) on columns, or=(col.in.(...),...). */
  private selectRows(table: 'participants' | 'sessions' | 'recordings', params: URLSearchParams, userId: string) {
    const studyId = params.get('study_id')?.replace(/^eq\./, '') ?? '';
    if (!this.canRead(studyId, userId)) return [];
    const inValues = (value: string) => /^in\.\((.*)\)$/.exec(value)?.[1]?.split(',') ?? [];
    const filters: [string, string[]][] = [];
    for (const [key, value] of params.entries()) {
      if (key === 'select' || key === 'study_id' || key === 'or') continue;
      filters.push([key, inValues(value)]);
    }
    const orGroups: [string, string[]][] = [];
    const or = params.get('or');
    if (or) {
      for (const match of or.matchAll(/(\w+)\.in\.\(([^)]*)\)/g)) {
        orGroups.push([match[1] ?? '', (match[2] ?? '').split(',')]);
      }
    }
    const columns = (params.get('select') ?? '').split(',');
    return this.db[table]
      .filter((row) => row.study_id === studyId)
      .filter((row) => filters.every(([column, values]) => values.includes(String(row[column]))))
      .filter((row) => orGroups.length === 0 || orGroups.some(([column, values]) => values.includes(String(row[column]))))
      .map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null])));
  }

  /** Applies create operations like save_study_changes, with the unique rules that matter here. */
  private applyOperations(studyId: string, operations: Record<string, unknown>[], userId: string): Response {
    const membership = this.memberships.get(`${studyId}:${userId}`);
    if (membership?.status !== 'active' || membership.role === 'viewer') {
      return json({ code: '42501', message: 'no write access to this study' }, 403);
    }
    const added: { participants: DbRow[]; sessions: DbRow[]; recordings: DbRow[] } = {
      participants: [],
      sessions: [],
      recordings: [],
    };
    for (const operation of operations) {
      if (operation.kind !== 'create') return json({ code: '22023', message: 'unexpected' }, 400);
      const values: DbRow = {
        ...(operation.values as Record<string, unknown>),
        id: operation.id,
        study_id: studyId,
        archived_at: null,
      };
      const entity = String(operation.entity);
      if (entity === 'participant') {
        const all = [...this.db.participants, ...added.participants];
        if (values.participant_code !== null && all.some((row) => row.participant_code === values.participant_code)) {
          return json({ code: '23505', message: 'duplicate key value violates unique constraint "x"' }, 409);
        }
        added.participants.push(values);
      } else if (entity === 'session') {
        added.sessions.push(values);
      } else if (entity === 'recording') {
        const key = String(values.pupil_cloud_recording_id).toLowerCase();
        const all = [...this.db.recordings, ...added.recordings];
        if (all.some((row) => row.archived_at === null && String(row.pupil_cloud_recording_id).toLowerCase() === key)) {
          return json({ code: '23505', message: 'duplicate key value violates unique constraint "y"' }, 409);
        }
        added.recordings.push(values);
      } else {
        return json({ code: '22023', message: 'unexpected entity' }, 400);
      }
    }
    this.db.participants.push(...added.participants);
    this.db.sessions.push(...added.sessions);
    this.db.recordings.push(...added.recordings);
    return new Response(null, { status: 204 });
  }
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

export function functionRequest(
  name: string,
  { jwt = USERS.admin.jwt, body, rawBody, method = 'POST' }: RequestOptions & { body: unknown },
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (jwt !== null) headers.authorization = `Bearer ${jwt}`;
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'OPTIONS') init.body = rawBody ?? JSON.stringify(body);
  return new Request(`https://fake-project.supabase.test/functions/v1/${name}`, init);
}

/** Synthetic wearer ids. */
export const WEARER_IDS = {
  w8775: '77777777-7777-4777-8777-000000008775',
  w0123: '77777777-7777-4777-8777-000000000123',
  w9558a: '77777777-7777-4777-8777-00000009558a',
  w9558b: '77777777-7777-4777-8777-00000009558b',
  w8775dup: '77777777-7777-4777-8777-0000000087d0',
  wName: '77777777-7777-4777-8777-0000000000aa',
} as const;

/** `result` of GET /workspaces/{ws}/wearers/{id}, with fields that must never leak. */
export function wearerResult(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    workspace_id: WORKSPACE_ID,
    photo_url: 'https://photos.example.test/wearer-photo.jpg',
    ied: 63.5,
    archived_at: null,
    created_by_user_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    ...overrides,
  };
}

/** `result` of GET /workspaces/{ws}/recordings/{id}, with fields that must never leak. */
export function recordingResult(id: string, wearerId: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    workspace_id: WORKSPACE_ID,
    wearer_id: wearerId,
    name: 'Recording of a named person',
    recorded_at: '2026-03-10T08:15:30.123456789Z',
    duration_ns: 95_500_000_000,
    is_processed: true,
    is_uploaded: true,
    gazepipeline_status: 'done',
    trashed_at: null,
    label_ids: ['eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'],
    template_data: { notes: 'free text about the child' },
    download_url: 'https://downloads.example.test/recording.zip',
    thumbnail_url: 'https://thumbs.example.test/recording.jpg',
    files: [{ name: 'gaze.csv' }],
    device_name: 'Lab device 1',
    ...overrides,
  };
}

/** Text that may appear in upstream answers and must never reach a function response. */
export const UPSTREAM_ONLY_MARKERS = [
  'Recording of a named person',
  'free text about the child',
  'downloads.example.test',
  'thumbs.example.test',
  'photos.example.test',
  'gaze.csv',
  'Lab device 1',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  ...Object.values(WEARER_IDS),
  WORKSPACE_ID,
  PROJECT_ID,
  PUPIL_TOKEN,
];
