// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../../../src/tests/zipFixture.ts';
import type { FetchLike } from '../_shared/boundedFetch.ts';
import { handleRecordingView } from '../_shared/recordingView.ts';
import { sceneVideoExportUrl } from '../_shared/sceneVideoSource.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_STUDY_ID,
  PUPIL_TOKEN,
  pupilError,
  RECORDING_IDS,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  UNRELATED_RECORDING_ID,
  USERS,
  WEARER_IDS,
  WORKSPACE_ID,
} from './fakeUpstream.ts';

const [REC_1 = '', REC_2 = ''] = RECORDING_IDS;
const SESSION_ID = '99999999-9999-4999-8999-9999999999b1';
const PARTICIPANT_ID = '99999999-9999-4999-8999-9999999999c1';
const exportUrl = sceneVideoExportUrl(WORKSPACE_ID, REC_1);
const zip = buildZip([{ name: 'synthetic/info.json', data: new TextEncoder().encode('{}') }]).bytes;

let upstream: FakeUpstream;
let archive: (init: RequestInit) => Response | Promise<Response>;
let logged: unknown[];

beforeEach(() => {
  upstream = new FakeUpstream();
  upstream.recordings.set(REC_1, recordingResult(REC_1, WEARER_IDS.w0123));
  upstream.db.participants.push({ id: PARTICIPANT_ID, study_id: STUDY_ID, status: 'active' });
  upstream.db.sessions.push({ id: SESSION_ID, study_id: STUDY_ID, participant_id: PARTICIPANT_ID });
  upstream.db.recordings.push({
    id: '99999999-9999-4999-8999-9999999999a1',
    study_id: STUDY_ID,
    session_id: SESSION_ID,
    pupil_cloud_recording_id: REC_1,
    archived_at: null,
  });
  archive = () => new Response(zip.slice(), { headers: { 'content-length': String(zip.length), 'x-upstream': 'MARKER' } });
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => void logged.push(parts));
  }
});

afterEach(() => {
  expect(logged).toEqual([]);
  vi.restoreAllMocks();
  expect(upstream.pupilRequests.every((request) => request.method === 'GET' && request.redirect === 'manual')).toBe(true);
  // Watching writes nothing.
  expect(upstream.rpcCalls).toEqual([]);
});

const fetchFn: FetchLike = async (url, init) => {
  if (url !== exportUrl) return upstream.fetch(url, init);
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  upstream.requests.push({ url, method: init.method ?? 'GET', headers, redirect: init.redirect });
  return headers['api-key'] === PUPIL_TOKEN ? archive(init) : pupilError(401);
};

interface Options {
  jwt?: string | null;
  body?: unknown;
  env?: Record<string, string | undefined>;
  maxArchiveBytes?: number;
  totalTimeoutMs?: number;
}

function view({ jwt = USERS.researcher.jwt, body, env, ...limits }: Options = {}) {
  return handleRecordingView(
    functionRequest('pupil-view-recording', { jwt, body: body ?? { studyId: STUDY_ID, recordingId: REC_1 } }),
    { env: settingsEnv({ PUPIL_VIDEO_VIEW_ENABLED: 'true', ...env }), fetchFn, now: () => new Date('2026-12-26T10:00:00Z'), ...limits },
  );
}

const reasonOf = async (options?: Options) => ((await (await view(options)).json()) as { reason: string }).reason;
const exportsAsked = () => upstream.pupilRequests.filter((request) => request.url.includes('export')).map((request) => request.url);

describe('watching a recording without a copy', () => {
  it('passes the export on unchanged, with its size and no upstream header', async () => {
    const response = await view();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-archive-bytes')).toBe(String(zip.length));
    expect(JSON.stringify([...response.headers])).not.toMatch(/MARKER|pupil/i);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(zip);
    expect(exportsAsked()).toEqual([exportUrl]);
  });

  it.each<[string, string, Options]>([
    ['a viewer', 'not_writer', { jwt: USERS.viewer.jwt }],
    ['a suspended member', 'not_member', { jwt: USERS.suspended.jwt }],
    ['an anonymous sign-in', 'not_authenticated', { jwt: USERS.anonymous.jwt }],
    ['another study', 'wrong_study', { jwt: USERS.otherStudyAdmin.jwt, body: { studyId: OTHER_STUDY_ID, recordingId: REC_1 } }],
    ['no secret', 'video_view_disabled', { env: { PUPIL_VIDEO_VIEW_ENABLED: undefined } }],
    ['a secret with another value', 'video_view_disabled', { env: { PUPIL_VIDEO_VIEW_ENABLED: 'TRUE' } }],
    ['the integration switched off', 'integration_disabled', { env: { PUPIL_INTEGRATION_ENABLED: 'false' } }],
    ['a recording outside the project', 'recording_not_in_project', { body: { studyId: STUDY_ID, recordingId: UNRELATED_RECORDING_ID } }],
    ['a recording the study does not hold', 'recording_not_in_study', { body: { studyId: STUDY_ID, recordingId: REC_2 } }],
    ['an additional key', 'invalid_request', { body: { studyId: STUDY_ID, recordingId: REC_1, url: 'https://x.test' } }],
  ])('refuses %s before asking for the export', async (_name, reason, options) => {
    expect(await reasonOf(options)).toBe(reason);
    expect(exportsAsked()).toEqual([]);
  });

  it('refuses an archived recording and a child who withdrew', async () => {
    const [participant] = upstream.db.participants;
    const [recording] = upstream.db.recordings;
    if (!participant || !recording) throw new Error('fixture');
    participant.status = 'withdrawn';
    expect(await reasonOf()).toBe('participant_withdrawn');
    participant.status = 'active';
    recording.archived_at = '2026-12-01T00:00:00Z';
    expect(await reasonOf()).toBe('recording_not_in_study');
    expect(exportsAsked()).toEqual([]);
  });

  it('refuses a synthetic study, and a recording that is not ready', async () => {
    upstream.recordings.set(REC_1, { ...recordingResult(REC_1, WEARER_IDS.w0123), trashed_at: '2026-01-01T00:00:00Z' });
    expect(await reasonOf()).toBe('recording_trashed');
    const study = upstream.studies.get(STUDY_ID);
    if (study) Object.assign(study, { data_origin: 'synthetic' });
    expect(await reasonOf()).toBe('synthetic_study');
    expect(exportsAsked()).toEqual([]);
  });

  it('reports an upstream answer by a code only', async () => {
    archive = () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/x' } });
    const text = await (await view()).text();
    expect(text).toContain('redirected');
    expect(text).not.toContain('elsewhere');
    for (const secret of [PUPIL_TOKEN, ...ALL_JWTS]) expect(text).not.toContain(secret);
    archive = () => new Response(null, { status: 429, headers: { 'retry-after': '30' } });
    expect(await reasonOf()).toBe('rate_limited');
    archive = () => new Response('<html>error</html>');
    expect(await reasonOf()).toBe('unexpected_answer');
    archive = (init) => hang(init);
    expect(await reasonOf({ totalTimeoutMs: 30 })).toBe('upstream_timeout');
  });

  it('stops at the size limit, declared or not', async () => {
    expect(await reasonOf({ maxArchiveBytes: 10 })).toBe('file_too_large');
    archive = () => new Response(new ReadableStream<Uint8Array>({
      start(output) {
        output.enqueue(zip.slice(0, 8));
        output.enqueue(zip.slice(8));
        output.close();
      },
    }));
    await expect((await view({ maxArchiveBytes: 10 })).arrayBuffer()).rejects.toThrow();
  });
});
