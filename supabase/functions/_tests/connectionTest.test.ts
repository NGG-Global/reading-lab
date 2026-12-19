// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RESPONSE_BYTES } from '../_shared/boundedFetch.ts';
import { CONNECTION_CHECKS, type ConnectionTestResult } from '../_shared/connectionResult.ts';
import { handleConnectionTest } from '../_shared/connectionTest.ts';
import type { EnvReader } from '../_shared/pupilSettings.ts';
import {
  ALL_JWTS,
  connectionRequest,
  FakeUpstream,
  hang,
  OTHER_PROJECT_ID,
  OTHER_STUDY_ID,
  OTHER_WORKSPACE_ID,
  PROJECT_ID,
  projectResult,
  PUBLISHABLE_KEY,
  PUPIL_API,
  PUPIL_TOKEN,
  pupilEnvelope,
  pupilError,
  RECORDING_IDS,
  settingsEnv,
  STUDY_ID,
  SUPABASE_URL,
  UNRELATED_MARKERS,
  USERS,
  WORKSPACE_ID,
  workspaceResult,
} from './fakeUpstream.ts';

const NOW = new Date('2026-12-18T10:00:00.000Z');
const WORKSPACE_URL = `${PUPIL_API}/workspaces/${WORKSPACE_ID}`;
const PROJECT_URL = `${PUPIL_API}/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}`;

let upstream: FakeUpstream;
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  upstream = new FakeUpstream();
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    consoleSpies.push(vi.spyOn(console, method));
  }
});

afterEach(() => {
  // Credentials and participant information are never logged: nothing is logged at all.
  for (const spy of consoleSpies.splice(0)) expect(spy).not.toHaveBeenCalled();
});

async function run(options: { env?: EnvReader; request?: Request } = {}) {
  const response = await handleConnectionTest(options.request ?? connectionRequest(), {
    env: options.env ?? settingsEnv(),
    fetchFn: upstream.fetch,
    now: () => NOW,
    supabaseTimeoutMs: 40,
    pupilTimeoutMs: 40,
  });
  const text = await response.text();
  const result = JSON.parse(text) as ConnectionTestResult;
  return { status: response.status, headers: response.headers, text, result };
}

/** Nothing secret or unrelated in a response body. */
function expectNoLeak(text: string) {
  const forbidden = [
    PUPIL_TOKEN,
    PUBLISHABLE_KEY,
    ...ALL_JWTS,
    WORKSPACE_ID,
    PROJECT_ID,
    STUDY_ID,
    ...RECORDING_IDS,
    ...UNRELATED_MARKERS,
    'daniel test',
    'supabase.test',
    'pupil-labs.com',
    'synthetic error',
  ];
  for (const value of forbidden) expect(text).not.toContain(value);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(parsed).sort()).toEqual(
    ['checkedAt', 'checks', 'projectRecordingCount', 'reason', 'retryAfterSeconds', 'state'].sort(),
  );
}

describe('pupil-connection-test – administrator, fully configured', () => {
  it('verifies workspace and project and reports connected with a count only', async () => {
    const { status, result, text, headers } = await run();
    expect(status).toBe(200);
    expect(result).toEqual({
      state: 'connected',
      reason: null,
      checks: {
        membership: 'passed',
        configuration: 'passed',
        study: 'passed',
        token: 'passed',
        workspace: 'passed',
        project: 'passed',
      },
      projectRecordingCount: RECORDING_IDS.length,
      retryAfterSeconds: null,
      checkedAt: NOW.toISOString(),
    });
    expectNoLeak(text);
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('access-control-allow-origin')).toBe('*');
  });

  it('sends exactly two documented GET requests to the fixed Pupil Cloud origin', async () => {
    await run();
    expect(upstream.pupilRequests.map((request) => request.url)).toEqual([WORKSPACE_URL, PROJECT_URL]);
    for (const request of upstream.pupilRequests) {
      expect(request.method).toBe('GET');
      expect(request.redirect).toBe('manual');
      expect(request.headers['api-key']).toBe(PUPIL_TOKEN);
      // The caller's JWT and the publishable key never go to Pupil Cloud.
      expect(request.headers.authorization).toBeUndefined();
      expect(request.headers.apikey).toBeUndefined();
    }
    // No listing of workspaces, projects, labels or recordings, and no profile request.
    expect(upstream.requests.some((request) => /\/(labels|recordings|profile)\b/.test(request.url))).toBe(false);
    expect(upstream.requests.some((request) => request.url.endsWith('/projects/'))).toBe(false);
  });

  it('checks membership with the caller’s JWT and the publishable key only', async () => {
    await run();
    const urls = upstream.supabaseRequests.map((request) => request.url);
    expect(urls).toEqual([
      `${SUPABASE_URL}/auth/v1/user`,
      `${SUPABASE_URL}/rest/v1/study_members?select=role,status&study_id=eq.${STUDY_ID}&user_id=eq.${USERS.admin.id}`,
      `${SUPABASE_URL}/rest/v1/studies?select=id,archived_at,data_origin&id=eq.${STUDY_ID}`,
    ]);
    for (const request of upstream.supabaseRequests) {
      expect(request.headers.authorization).toBe(`Bearer ${USERS.admin.jwt}`);
      expect(request.headers.apikey).toBe(PUBLISHABLE_KEY);
      expect(request.headers['api-key']).toBeUndefined();
    }
  });

  it('reports a project without a recording list as connected with an unknown count', async () => {
    const withoutList: Record<string, unknown> = projectResult();
    delete withoutList.recording_ids;
    upstream.project = () => pupilEnvelope(withoutList);
    const { result } = await run();
    expect(result.state).toBe('connected');
    expect(result.projectRecordingCount).toBeNull();
  });

  it('accepts configured identifiers in upper case and still calls the canonical paths', async () => {
    const { result } = await run({
      env: settingsEnv({
        PUPIL_WORKSPACE_ID: WORKSPACE_ID.toUpperCase(),
        PUPIL_PROJECT_ID: PROJECT_ID.toUpperCase(),
        PUPIL_AUTHORIZED_STUDY_ID: STUDY_ID.toUpperCase(),
      }),
    });
    expect(result.state).toBe('connected');
    expect(upstream.pupilRequests.map((request) => request.url)).toEqual([WORKSPACE_URL, PROJECT_URL]);
  });
});

describe('authentication and study membership', () => {
  it('rejects a request without authentication before any request', async () => {
    const { status, result } = await run({ request: connectionRequest({ jwt: null }) });
    expect(status).toBe(401);
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'not_authenticated' });
    expect(upstream.requests).toHaveLength(0);
  });

  it('rejects a bearer value that is not a JWT, such as the publishable key', async () => {
    const { status } = await run({ request: connectionRequest({ jwt: PUBLISHABLE_KEY }) });
    expect(status).toBe(401);
    expect(upstream.requests).toHaveLength(0);
  });

  it('rejects an expired or invalid session', async () => {
    const { status, result } = await run({ request: connectionRequest({ jwt: 'testjwt.expired.signature' }) });
    expect(status).toBe(401);
    expect(result.reason).toBe('not_authenticated');
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('rejects an anonymous user', async () => {
    const { status, result } = await run({ request: connectionRequest({ jwt: USERS.anonymous.jwt }) });
    expect(status).toBe(401);
    expect(result.reason).toBe('not_authenticated');
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it.each([
    ['a non-member', USERS.outsider.jwt, 'not_member'],
    ['a suspended administrator', USERS.suspended.jwt, 'not_member'],
    ['a viewer', USERS.viewer.jwt, 'not_admin'],
    ['a researcher', USERS.researcher.jwt, 'not_admin'],
  ] as const)('rejects %s without contacting Pupil Cloud', async (_name, jwt, reason) => {
    const { status, result, text } = await run({ request: connectionRequest({ jwt }) });
    expect(status).toBe(403);
    expect(result).toMatchObject({ state: 'unauthorized', reason });
    expect(result.checks.membership).toBe('failed');
    expect(result.checks.configuration).toBe('not_run');
    expect(upstream.pupilRequests).toHaveLength(0);
    expectNoLeak(text);
  });

  it('does not reveal the configuration to a viewer, even when it is incomplete', async () => {
    const { result } = await run({
      request: connectionRequest({ jwt: USERS.viewer.jwt }),
      env: settingsEnv({ PUPIL_CLOUD_TOKEN: undefined }),
    });
    expect(result.reason).toBe('not_admin');
  });

  it('rejects an administrator of an archived study', async () => {
    upstream.studies.set(STUDY_ID, {
      id: STUDY_ID,
      archived_at: '2026-06-01T00:00:00Z',
      data_origin: 'study',
    });
    const { status, result } = await run();
    expect(status).toBe(403);
    expect(result.reason).toBe('study_archived');
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('binds access to the configured study: an administrator of another study is refused', async () => {
    const { status, result } = await run({
      request: connectionRequest({ jwt: USERS.otherStudyAdmin.jwt, body: { studyId: OTHER_STUDY_ID } }),
    });
    expect(status).toBe(403);
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'wrong_study' });
    expect(result.checks).toMatchObject({ membership: 'passed', configuration: 'passed', study: 'failed' });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('does not let a member of the configured study claim another study', async () => {
    const { status, result } = await run({ request: connectionRequest({ body: { studyId: OTHER_STUDY_ID } }) });
    expect(status).toBe(403);
    expect(result.reason).toBe('not_member');
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('reports an unavailable membership check without contacting Pupil Cloud', async () => {
    upstream.membershipQuery = hang;
    const { status, result } = await run();
    expect(status).toBe(503);
    expect(result).toMatchObject({ state: 'error', reason: 'membership_check_unavailable' });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('treats an unexpected membership response as unavailable, not as access', async () => {
    upstream.membershipQuery = () =>
      new Response(JSON.stringify({ role: 'admin', status: 'active' }), { status: 200 });
    const { result } = await run();
    expect(result.reason).toBe('membership_check_unavailable');
    expect(upstream.pupilRequests).toHaveLength(0);
  });
});

describe('request validation – identifiers come from server settings only', () => {
  it.each([
    ['a workspace identifier', { studyId: STUDY_ID, workspaceId: OTHER_WORKSPACE_ID }],
    ['a project identifier', { studyId: STUDY_ID, projectId: OTHER_PROJECT_ID }],
    ['an API URL', { studyId: STUDY_ID, apiUrl: 'https://attacker.example.test' }],
    ['a role', { studyId: STUDY_ID, role: 'admin' }],
    ['no study', {}],
    ['a study that is not a UUID', { studyId: 'daniel test' }],
    ['an array', [STUDY_ID]],
  ])('rejects a body with %s', async (_name, body) => {
    const { status, result } = await run({ request: connectionRequest({ body }) });
    expect(status).toBe(400);
    expect(result.reason).toBe('invalid_request');
    expect(upstream.requests).toHaveLength(0);
  });

  it('rejects a body that is not JSON or too large', async () => {
    for (const rawBody of ['not json', `{"studyId":"${STUDY_ID}","x":"${'a'.repeat(2000)}"}`]) {
      const { status } = await run({ request: connectionRequest({ rawBody }) });
      expect(status).toBe(400);
    }
    expect(upstream.requests).toHaveLength(0);
  });

  it('answers the CORS preflight and refuses other methods', async () => {
    const preflight = await handleConnectionTest(connectionRequest({ method: 'OPTIONS' }), {
      env: settingsEnv(),
      fetchFn: upstream.fetch,
      now: () => NOW,
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
    const { status } = await run({ request: connectionRequest({ method: 'GET' }) });
    expect(status).toBe(405);
    expect(upstream.requests).toHaveLength(0);
  });
});

describe('server-side configuration – disabled by default, fails closed', () => {
  it.each([[undefined], ['false'], ['TRUE'], ['1'], ['yes'], [' true']])(
    'treats PUPIL_INTEGRATION_ENABLED=%s as disabled',
    async (value) => {
      const { status, result } = await run({ env: settingsEnv({ PUPIL_INTEGRATION_ENABLED: value }) });
      expect(status).toBe(200);
      expect(result).toMatchObject({ state: 'not_configured', reason: 'integration_disabled' });
      expect(upstream.pupilRequests).toHaveLength(0);
    },
  );

  it.each(['PUPIL_CLOUD_TOKEN', 'PUPIL_WORKSPACE_ID', 'PUPIL_PROJECT_ID', 'PUPIL_AUTHORIZED_STUDY_ID'])(
    'reports a missing %s',
    async (name) => {
      const { result, text } = await run({ env: settingsEnv({ [name]: undefined }) });
      expect(result).toMatchObject({ state: 'not_configured', reason: 'missing_configuration' });
      expect(result.checks.configuration).toBe('failed');
      expect(upstream.pupilRequests).toHaveLength(0);
      expectNoLeak(text);
    },
  );

  it.each([
    ['PUPIL_CLOUD_TOKEN', 'token with spaces'],
    ['PUPIL_CLOUD_TOKEN', 'short'],
    ['PUPIL_CLOUD_TOKEN', 'line\r\nX-Injected: 1'],
    ['PUPIL_WORKSPACE_ID', 'Shared lab workspace'],
    ['PUPIL_PROJECT_ID', 'daniel test'],
    ['PUPIL_PROJECT_ID', '../projects/'],
    ['PUPIL_AUTHORIZED_STUDY_ID', 'study-1'],
  ])('rejects an invalid %s', async (name, value) => {
    const { result } = await run({ env: settingsEnv({ [name]: value }) });
    expect(result).toMatchObject({ state: 'not_configured', reason: 'invalid_configuration' });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('ignores the retired label settings entirely', async () => {
    const { result } = await run({
      env: settingsEnv({
        PUPIL_ALLOWED_LABEL_ID: OTHER_PROJECT_ID,
        PUPIL_ALLOWED_LABEL_NAME: 'daniel test 2',
      }),
    });
    expect(result.state).toBe('connected');
    expect(upstream.pupilRequests.map((request) => request.url)).toEqual([WORKSPACE_URL, PROJECT_URL]);
  });

  it('cannot check membership without the platform settings, and contacts nothing', async () => {
    const { status, result } = await run({ env: settingsEnv({ SUPABASE_URL: undefined }) });
    expect(status).toBe(503);
    expect(result.reason).toBe('membership_check_unavailable');
    expect(upstream.requests).toHaveLength(0);
  });
});

describe('Pupil Cloud token and workspace', () => {
  it('reports an invalid token as missing permission', async () => {
    const { result, text } = await run({ env: settingsEnv({ PUPIL_CLOUD_TOKEN: 'TESTONLY-revoked-token-000' }) });
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'token_rejected' });
    expect(result.checks).toMatchObject({ token: 'failed', workspace: 'not_run', project: 'not_run' });
    expect(upstream.pupilRequests).toHaveLength(1);
    expectNoLeak(text);
    expect(text).not.toContain('TESTONLY-revoked-token-000');
  });

  it('reports a workspace the token may not read', async () => {
    upstream.workspace = () => pupilError(403);
    const { result } = await run();
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'workspace_forbidden' });
    expect(result.checks).toMatchObject({ token: 'passed', workspace: 'failed', project: 'not_run' });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('reports a wrong workspace identifier and never reaches the project', async () => {
    const { result } = await run({ env: settingsEnv({ PUPIL_WORKSPACE_ID: OTHER_WORKSPACE_ID }) });
    expect(result).toMatchObject({ state: 'project_not_verified', reason: 'workspace_not_found' });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('refuses a workspace response for another workspace', async () => {
    upstream.workspace = () => pupilEnvelope(workspaceResult({ id: OTHER_WORKSPACE_ID }));
    const { result } = await run();
    expect(result).toMatchObject({ state: 'project_not_verified', reason: 'workspace_mismatch' });
    expect(result.checks).toMatchObject({ token: 'passed', workspace: 'failed' });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('refuses a deleted workspace', async () => {
    upstream.workspace = () => pupilEnvelope(workspaceResult({ deleted_at: '2026-05-01T00:00:00Z' }));
    const { result } = await run();
    expect(result.reason).toBe('workspace_not_found');
    expect(upstream.pupilRequests).toHaveLength(1);
  });
});

describe('research project scoping', () => {
  it('reports a wrong project identifier', async () => {
    const { result } = await run({ env: settingsEnv({ PUPIL_PROJECT_ID: OTHER_PROJECT_ID }) });
    expect(result).toMatchObject({ state: 'project_not_verified', reason: 'project_not_found' });
    expect(result.checks).toMatchObject({ workspace: 'passed', project: 'failed' });
  });

  it('refuses a project response for another project', async () => {
    upstream.project = () => pupilEnvelope(projectResult({ id: OTHER_PROJECT_ID, name: 'other-study-project' }));
    const { result, text } = await run();
    expect(result).toMatchObject({ state: 'project_not_verified', reason: 'project_mismatch' });
    expect(result.projectRecordingCount).toBeNull();
    expectNoLeak(text);
  });

  it.each([['daniel test 2'], ['Daniel Test'], [' daniel test'], ['daniel test '], ['daniel  test'], ['']])(
    'refuses the configured project when its name is %j',
    async (name) => {
      upstream.project = () => pupilEnvelope(projectResult({ name }));
      const { result, text } = await run();
      expect(result).toMatchObject({ state: 'project_not_verified', reason: 'project_name_mismatch' });
      expect(result.projectRecordingCount).toBeNull();
      expectNoLeak(text);
    },
  );

  it('refuses a project the token may not read', async () => {
    upstream.project = () => pupilError(403);
    const { result } = await run();
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'project_forbidden' });
  });

  it('refuses a deleted project', async () => {
    upstream.project = () =>
      pupilEnvelope(projectResult({ deleted_by_user_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }));
    const { result } = await run();
    expect(result.reason).toBe('project_not_found');
  });

  it('never reports connected when only the token and workspace were verified', async () => {
    upstream.project = hang;
    const { result } = await run();
    expect(result.state).toBe('partial');
    expect(result.checks).toMatchObject({ token: 'passed', workspace: 'passed', project: 'incomplete' });
    expect(result.projectRecordingCount).toBeNull();
  });
});

describe('upstream failures', () => {
  it('times out on the workspace request', async () => {
    upstream.workspace = hang;
    const { result } = await run();
    expect(result).toMatchObject({ state: 'error', reason: 'upstream_timeout' });
    expect(result.checks).toMatchObject({ token: 'incomplete', workspace: 'incomplete', project: 'not_run' });
  });

  it('reports HTTP 429 with a bounded retry delay and does not retry', async () => {
    upstream.workspace = () => pupilError(429, { 'retry-after': '120' });
    const { result } = await run();
    expect(result).toMatchObject({ state: 'error', reason: 'rate_limited', retryAfterSeconds: 120 });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('caps an excessive Retry-After and ignores a date form', async () => {
    upstream.workspace = () => pupilError(429, { 'retry-after': '999999' });
    expect((await run()).result.retryAfterSeconds).toBe(3600);
    upstream.workspace = () => pupilError(429, { 'retry-after': 'Fri, 18 Dec 2026 10:00:00 GMT' });
    expect((await run()).result.retryAfterSeconds).toBeNull();
  });

  it('reports HTTP 429 on the project request as a partial connection', async () => {
    upstream.project = () => pupilError(429, { 'retry-after': '30' });
    const { result } = await run();
    expect(result).toMatchObject({ state: 'partial', reason: 'rate_limited', retryAfterSeconds: 30 });
  });

  it.each([[500], [502], [503], [400], [410]])('reports HTTP %i as unavailable', async (status) => {
    upstream.workspace = () => pupilError(status);
    const { result, text } = await run();
    expect(result).toMatchObject({ state: 'error', reason: 'upstream_unavailable' });
    expectNoLeak(text);
  });

  it('does not follow a redirect to another host', async () => {
    upstream.workspace = () =>
      new Response(null, { status: 302, headers: { location: 'https://attacker.example.test/' } });
    const { result } = await run();
    expect(result).toMatchObject({ state: 'error', reason: 'upstream_unavailable' });
    expect(upstream.requests.every((request) => !request.url.includes('attacker'))).toBe(true);
  });

  it.each([
    ['text that is not JSON', () => new Response('<html>maintenance</html>', { status: 200 })],
    ['JSON without a result', () => new Response(JSON.stringify({ code: 200 }), { status: 200 })],
    ['a result that is an array', () => pupilEnvelope([workspaceResult()])],
    ['a result without an id', () => pupilEnvelope({ name: 'Shared lab workspace' })],
    ['an oversized response', () => new Response('x'.repeat(MAX_RESPONSE_BYTES + 1), { status: 200 })],
  ])('treats %s from the workspace as malformed', async (_name, responder) => {
    upstream.workspace = responder;
    const { result, text } = await run();
    expect(['error', 'partial']).toContain(result.state);
    expect(result.reason).toBe('malformed_response');
    expect(result.checks.project).toBe('not_run');
    expectNoLeak(text);
  });

  it.each([
    ['a recording list that is not an array', { recording_ids: 'all' }],
    ['a recording identifier that is not a UUID', { recording_ids: ['recording-1'] }],
    ['a name that is not a string', { name: 42 }],
  ])('treats a project with %s as malformed', async (_name, overrides) => {
    upstream.project = () => pupilEnvelope(projectResult(overrides));
    const { result } = await run();
    expect(result).toMatchObject({ state: 'partial', reason: 'malformed_response' });
    expect(result.checks.project).toBe('incomplete');
  });

  it('reports a network failure without detail', async () => {
    upstream.workspace = () => {
      throw new TypeError(`connection refused to ${WORKSPACE_URL} with ${PUPIL_TOKEN}`);
    };
    const { result, text } = await run();
    expect(result).toMatchObject({ state: 'error', reason: 'upstream_unavailable' });
    expectNoLeak(text);
  });
});

describe('result shape', () => {
  it('always lists every check, in order', async () => {
    const { result } = await run();
    expect(Object.keys(result.checks)).toEqual([...CONNECTION_CHECKS]);
  });
});
