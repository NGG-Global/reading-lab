// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DISCOVERY_BATCH_SIZE,
  DISCOVERY_CONCURRENCY,
  handleDiscoverRecordings,
  parseDiscoveryRequest,
  type DiscoveryResult,
} from '../_shared/discovery.ts';
import type { EnvReader } from '../_shared/pupilSettings.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_PROJECT_ID,
  OTHER_STUDY_ID,
  OTHER_WORKSPACE_ID,
  projectResult,
  PUBLISHABLE_KEY,
  PUPIL_API,
  pupilEnvelope,
  pupilError,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  UNRELATED_MARKERS,
  UNRELATED_RECORDING_ID,
  UPSTREAM_ONLY_MARKERS,
  USERS,
  WEARER_IDS,
  wearerResult,
  WORKSPACE_ID,
} from './fakeUpstream.ts';

const NOW = new Date('2026-12-18T10:00:00.000Z');

/** Synthetic recording identifiers of the project. */
function rid(n: number): string {
  return `44444444-4444-4444-8444-${n.toString().padStart(12, '0')}`;
}

let upstream: FakeUpstream;
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  upstream = new FakeUpstream();
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    consoleSpies.push(vi.spyOn(console, method));
  }
  // Default project: five recordings of four wearers.
  upstream.wearers.set(WEARER_IDS.w8775, wearerResult(WEARER_IDS.w8775, '8775'));
  upstream.wearers.set(WEARER_IDS.w0123, wearerResult(WEARER_IDS.w0123, '0123'));
  upstream.wearers.set(WEARER_IDS.w9558a, wearerResult(WEARER_IDS.w9558a, '9558a'));
  upstream.wearers.set(WEARER_IDS.w9558b, wearerResult(WEARER_IDS.w9558b, '9558B'));
  setProject([
    [rid(1), WEARER_IDS.w8775, {}],
    [rid(2), WEARER_IDS.w8775, { recorded_at: '2026-03-10T08:40:00Z', duration_ns: 61_250_000_000 }],
    [rid(3), WEARER_IDS.w0123, { recorded_at: '2026-03-26T22:30:00Z' }],
    [rid(4), WEARER_IDS.w9558a, {}],
    [rid(5), WEARER_IDS.w9558b, {}],
  ]);
});

afterEach(() => {
  for (const spy of consoleSpies.splice(0)) expect(spy).not.toHaveBeenCalled();
});

function setProject(entries: [string, string, Record<string, unknown>][], extra: string[] = []) {
  upstream.recordings.clear();
  for (const [id, wearer, overrides] of entries) upstream.recordings.set(id, recordingResult(id, wearer, overrides));
  const ids = [...entries.map(([id]) => id), ...extra];
  upstream.project = () => pupilEnvelope(projectResult({ recording_ids: ids }));
}

async function discover(
  options: { env?: EnvReader; jwt?: string | null; body?: unknown; clock?: () => number; budgetMs?: number } = {},
) {
  const response = await handleDiscoverRecordings(
    functionRequest('pupil-discover-recordings', {
      jwt: options.jwt === undefined ? USERS.researcher.jwt : options.jwt,
      body: options.body ?? { studyId: STUDY_ID, offset: 0 },
    }),
    {
      env: options.env ?? settingsEnv(),
      fetchFn: upstream.fetch,
      now: () => NOW,
      supabaseTimeoutMs: 40,
      pupilTimeoutMs: 40,
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.budgetMs !== undefined ? { budgetMs: options.budgetMs } : {}),
    },
  );
  const text = await response.text();
  return { status: response.status, text, result: JSON.parse(text) as DiscoveryResult };
}

function expectNoLeak(text: string) {
  for (const value of [...UPSTREAM_ONLY_MARKERS, ...UNRELATED_MARKERS, PUBLISHABLE_KEY, ...ALL_JWTS]) {
    expect(text).not.toContain(value);
  }
}

describe('pupil-discover-recordings: metadata', () => {
  it('returns allowlisted, normalised metadata of the project recordings', async () => {
    const { status, result, text } = await discover();
    expect(status).toBe(200);
    expect(result.state).toBe('ok');
    expect(result.reason).toBeNull();
    expect(result.projectRecordingCount).toBe(5);
    expect(result.nextOffset).toBeNull();
    expect(result.recordings.map((item) => item.recordingId)).toEqual([rid(1), rid(2), rid(3), rid(4), rid(5)]);
    expect(result.recordings[0]).toEqual({
      recordingId: rid(1),
      status: 'retrieved',
      issues: [],
      participantCode: '8775',
      wearerRef: expect.stringMatching(/^[0-9a-f]{16}$/) as string,
      recordedAt: '2026-03-10T08:15:30.123456789Z',
      localDate: '2026-03-10',
      localTime: '10:15:30',
      durationSeconds: 95.5,
      processing: 'processed',
      availability: 'available',
      projectVerified: true,
    });
    expectNoLeak(text);
  });

  it('keeps participant codes exactly as the wearer name: leading zeros, letter case and twin suffixes', async () => {
    const { result } = await discover();
    expect(result.recordings.map((item) => item.participantCode)).toEqual(['8775', '8775', '0123', '9558a', '9558B']);
  });

  it('gives recordings of the same wearer the same reference, and different wearers different ones', async () => {
    const { result } = await discover();
    const refs = result.recordings.map((item) => item.wearerRef);
    expect(refs[0]).toBe(refs[1]);
    expect(new Set(refs).size).toBe(4);
  });

  it('converts nanoseconds to seconds and derives the local date in Asia/Jerusalem, across midnight and daylight saving', async () => {
    const { result } = await discover();
    expect(result.recordings[1]?.durationSeconds).toBe(61.25);
    // 22:30 UTC on 26 March 2026 is 00:30 on 27 March in Jerusalem (UTC+2 that night).
    expect(result.recordings[2]).toMatchObject({
      recordedAt: '2026-03-26T22:30:00Z',
      localDate: '2026-03-27',
      localTime: '00:30:00',
    });
  });

  it('accepts timestamps with an explicit offset and keeps the original value', async () => {
    setProject([[rid(1), WEARER_IDS.w8775, { recorded_at: '2026-07-01T23:10:00+03:00' }]]);
    const { result } = await discover();
    expect(result.recordings[0]).toMatchObject({
      recordedAt: '2026-07-01T23:10:00+03:00',
      localDate: '2026-07-01',
      localTime: '23:10:00',
    });
  });

  it('never returns a wearer name that is not a participant code', async () => {
    upstream.wearers.set(WEARER_IDS.wName, wearerResult(WEARER_IDS.wName, 'Dana Levi'));
    upstream.wearers.set(WEARER_IDS.w8775dup, wearerResult(WEARER_IDS.w8775dup, 'Dana'));
    setProject([
      [rid(1), WEARER_IDS.wName, {}],
      [rid(2), WEARER_IDS.w8775dup, {}],
    ]);
    const { result, text } = await discover();
    for (const item of result.recordings) {
      expect(item.participantCode).toBeNull();
      expect(item.issues).toContain('wearer_name_invalid');
    }
    expect(text).not.toContain('Dana');
  });

  it('reports missing values as null with an issue, never as zero', async () => {
    setProject([[rid(1), WEARER_IDS.w8775, { duration_ns: null, recorded_at: 'yesterday' }]]);
    const { result } = await discover();
    expect(result.recordings[0]).toMatchObject({
      status: 'retrieved',
      durationSeconds: null,
      recordedAt: null,
      localDate: null,
      issues: ['recorded_at_missing', 'duration_missing'],
    });
  });

  it('reports interrupted, unprocessed and trashed recordings as they are, without excluding them', async () => {
    setProject([
      [rid(1), WEARER_IDS.w8775, { duration_ns: 4_000_000_000, gazepipeline_status: 'error' }],
      [rid(2), WEARER_IDS.w8775, { is_uploaded: false, gazepipeline_status: 'queued', is_processed: false }],
      [rid(3), WEARER_IDS.w8775, { trashed_at: '2026-04-01T00:00:00Z' }],
    ]);
    const { result } = await discover();
    expect(result.recordings.map((item) => [item.status, item.durationSeconds, item.processing, item.availability])).toEqual([
      ['retrieved', 4, 'error', 'available'],
      ['retrieved', 95.5, 'processing', 'upload_incomplete'],
      ['retrieved', 95.5, 'processed', 'trashed'],
    ]);
  });

  it('reads each wearer once per request and keeps at most four requests in flight', async () => {
    const entries: [string, string, Record<string, unknown>][] = [];
    for (let n = 1; n <= 12; n += 1) entries.push([rid(n), WEARER_IDS.w8775, {}]);
    setProject(entries);
    await discover();
    const wearerRequests = upstream.pupilRequests.filter((request) => request.url.includes('/wearers/'));
    expect(wearerRequests).toHaveLength(1);
    expect(upstream.maxPupilInFlight).toBeLessThanOrEqual(DISCOVERY_CONCURRENCY);
  });

  it('sends GET requests only, to the documented endpoints, and never lists the workspace recordings', async () => {
    await discover();
    for (const request of upstream.pupilRequests) {
      expect(request.method).toBe('GET');
      expect(request.redirect).toBe('manual');
      expect(request.url).toMatch(
        new RegExp(`^${PUPIL_API}/workspaces/${WORKSPACE_ID}/(projects/[0-9a-f-]{36}|recordings/[0-9a-f-]{36}|wearers/[0-9a-f-]{36})$`),
      );
    }
    expect(upstream.pupilRequests.some((request) => request.url.endsWith('/recordings/'))).toBe(false);
    expect(upstream.pupilRequests.some((request) => request.url.includes('/workspaces/' + WORKSPACE_ID + '/recordings?'))).toBe(false);
  });
});

describe('pupil-discover-recordings: batches and failures', () => {
  it('reads large projects in batches and reports where the next batch starts', async () => {
    const entries: [string, string, Record<string, unknown>][] = [];
    for (let n = 1; n <= 45; n += 1) entries.push([rid(n), WEARER_IDS.w8775, {}]);
    setProject(entries);
    const first = await discover();
    expect(first.result.recordings).toHaveLength(DISCOVERY_BATCH_SIZE);
    expect(first.result.nextOffset).toBe(20);
    const third = await discover({ body: { studyId: STUDY_ID, offset: 40 } });
    expect(third.result.recordings.map((item) => item.recordingId)).toEqual([rid(41), rid(42), rid(43), rid(44), rid(45)]);
    expect(third.result.nextOffset).toBeNull();
    expect(third.result.fingerprint).toBe(first.result.fingerprint);
  });

  it('changes the fingerprint when the project list changes between batches', async () => {
    const before = await discover();
    setProject([[rid(1), WEARER_IDS.w8775, {}]]);
    const after = await discover();
    expect(after.result.fingerprint).not.toBe(before.result.fingerprint);
  });

  it('returns an empty list, not a failure, for a project without recordings', async () => {
    setProject([]);
    const { result } = await discover();
    expect(result).toMatchObject({ state: 'ok', projectRecordingCount: 0, recordings: [], nextOffset: null });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('keeps going after a failed recording and reports it as failed', async () => {
    upstream.recordingResponders.set(rid(2), () => pupilError(500));
    upstream.recordingResponders.set(rid(3), hang);
    upstream.recordingResponders.set(rid(4), () => pupilError(404));
    const { result } = await discover();
    expect(result.state).toBe('ok');
    expect(result.recordings.map((item) => [item.status, item.issues])).toEqual([
      ['retrieved', []],
      ['failed', ['fetch_failed']],
      ['failed', ['fetch_timeout']],
      ['failed', ['recording_not_found']],
      ['retrieved', []],
    ]);
    expect(result.recordings[1]?.participantCode).toBeNull();
  });

  it('stops at a rate limit, reports the rest as not attempted and says where to resume', async () => {
    const entries: [string, string, Record<string, unknown>][] = [];
    for (let n = 1; n <= 12; n += 1) entries.push([rid(n), WEARER_IDS.w8775, {}]);
    setProject(entries);
    upstream.recordingResponders.set(rid(1), () => pupilError(429, { 'retry-after': '30' }));
    const { result } = await discover();
    expect(result.state).toBe('partial');
    expect(result.reason).toBe('rate_limited');
    expect(result.retryAfterSeconds).toBe(30);
    expect(result.resumeOffset).toBe(0);
    expect(result.recordings[0]?.status).toBe('not_attempted');
    // Nothing is silently dropped: every recording of the batch is listed.
    expect(result.recordings).toHaveLength(12);
    const requested = upstream.pupilRequests.filter((request) => request.url.includes('/recordings/')).length;
    expect(requested).toBeLessThan(12);
  });

  it('stops starting recordings when the time budget is used up', async () => {
    let now = 0;
    const clock = () => now;
    upstream.recordingResponders.set(rid(1), () => {
      now = 60_000;
      return pupilEnvelope(recordingResult(rid(1), WEARER_IDS.w8775));
    });
    const { result } = await discover({ clock, budgetMs: 30_000 });
    expect(result.state).toBe('partial');
    expect(result.reason).toBe('upstream_timeout');
    expect(result.recordings.filter((item) => item.status === 'not_attempted').length).toBeGreaterThan(0);
    expect(result.resumeOffset).not.toBeNull();
  });

  it('rejects a recording whose detail names another workspace', async () => {
    setProject([[rid(1), WEARER_IDS.w8775, { workspace_id: OTHER_WORKSPACE_ID }]]);
    const { result, text } = await discover();
    expect(result.recordings[0]).toMatchObject({ status: 'failed', issues: ['scope_mismatch'], participantCode: null });
    expect(text).not.toContain(OTHER_WORKSPACE_ID);
  });

  it('never requests a recording the project does not list', async () => {
    upstream.recordings.set(UNRELATED_RECORDING_ID, recordingResult(UNRELATED_RECORDING_ID, WEARER_IDS.w8775));
    await discover();
    expect(upstream.pupilRequests.some((request) => request.url.includes(UNRELATED_RECORDING_ID))).toBe(false);
  });

  it('marks a wearer from another workspace as unavailable', async () => {
    upstream.wearers.set(WEARER_IDS.w8775, wearerResult(WEARER_IDS.w8775, '8775', { workspace_id: OTHER_WORKSPACE_ID }));
    const { result } = await discover();
    expect(result.recordings[0]).toMatchObject({ participantCode: null, issues: ['wearer_unavailable'] });
  });
});

describe('pupil-discover-recordings: access and scope', () => {
  it.each([
    ['viewer', USERS.viewer.jwt, 403, 'unauthorized', 'not_writer'],
    ['non-member', USERS.outsider.jwt, 403, 'unauthorized', 'not_member'],
    ['suspended member', USERS.suspended.jwt, 403, 'unauthorized', 'not_member'],
    ['administrator of another study', USERS.otherStudyAdmin.jwt, 403, 'unauthorized', 'not_member'],
    ['anonymous user', USERS.anonymous.jwt, 401, 'unauthorized', 'not_authenticated'],
    ['missing session', null, 401, 'unauthorized', 'not_authenticated'],
  ])('refuses a %s before contacting Pupil Cloud', async (_label, jwt, status, state, reason) => {
    const { status: httpStatus, result } = await discover({ jwt });
    expect(httpStatus).toBe(status);
    expect(result).toMatchObject({ state, reason, recordings: [], projectRecordingCount: null });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('allows administrators as well as researchers', async () => {
    const { result } = await discover({ jwt: USERS.admin.jwt });
    expect(result.state).toBe('ok');
  });

  it('is disabled unless PUPIL_INTEGRATION_ENABLED is exactly true', async () => {
    const { result } = await discover({ env: settingsEnv({ PUPIL_INTEGRATION_ENABLED: 'TRUE' }) });
    expect(result).toMatchObject({ state: 'not_configured', reason: 'integration_disabled', recordings: [] });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('refuses a study other than the configured one (cross-study isolation)', async () => {
    const { result } = await discover({ jwt: USERS.otherStudyAdmin.jwt, body: { studyId: OTHER_STUDY_ID, offset: 0 } });
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'wrong_study' });
    expect(upstream.pupilRequests).toHaveLength(0);
  });

  it('fails closed for an incorrect workspace configuration', async () => {
    const { result } = await discover({ env: settingsEnv({ PUPIL_WORKSPACE_ID: OTHER_WORKSPACE_ID }) });
    expect(result).toMatchObject({ state: 'project_not_verified', reason: 'project_not_found', recordings: [] });
  });

  it.each([
    ['another project id', { id: OTHER_PROJECT_ID }, 'project_mismatch'],
    ['another project name', { name: 'Daniel Test' }, 'project_name_mismatch'],
    ['a project without its recording list', { recording_ids: undefined }, 'membership_unverifiable'],
  ])('fails closed for %s', async (_label, overrides, reason) => {
    upstream.project = () => pupilEnvelope(projectResult(overrides));
    const { result } = await discover();
    expect(result).toMatchObject({ state: 'project_not_verified', reason, recordings: [] });
    expect(upstream.pupilRequests).toHaveLength(1);
  });

  it('reports a timeout of the project request without listing anything', async () => {
    upstream.project = hang;
    const { result } = await discover();
    expect(result).toMatchObject({ state: 'error', reason: 'upstream_timeout', recordings: [], projectRecordingCount: null });
  });

  it('accepts only the study and the offset in the request', () => {
    expect(parseDiscoveryRequest({ studyId: STUDY_ID, offset: 20 })).toEqual({ studyId: STUDY_ID, offset: 20 });
    expect(parseDiscoveryRequest({ studyId: STUDY_ID })).toBeNull();
    expect(parseDiscoveryRequest({ studyId: STUDY_ID, offset: -1 })).toBeNull();
    expect(parseDiscoveryRequest({ studyId: STUDY_ID, offset: 1.5 })).toBeNull();
    expect(parseDiscoveryRequest({ studyId: STUDY_ID, offset: 0, projectId: OTHER_PROJECT_ID })).toBeNull();
    expect(parseDiscoveryRequest({ studyId: 'not-a-uuid', offset: 0 })).toBeNull();
  });

  it('answers a malformed request with invalid_request', async () => {
    const { status, result } = await discover({ body: { studyId: STUDY_ID, offset: 0, workspaceId: WORKSPACE_ID } });
    expect(status).toBe(400);
    expect(result.reason).toBe('invalid_request');
    expect(upstream.requests).toHaveLength(0);
  });
});
