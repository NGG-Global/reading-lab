// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../../../src/tests/zipFixture.ts';
import { ACQUISITION_REASONS } from '../_shared/acquisitionAccess.ts';
import { acquisitionUrl } from '../_shared/acquisitionEndpoints.ts';
import type { FetchLike } from '../_shared/boundedFetch.ts';
import { handleEnrichmentImport, parseEnrichmentRequest } from '../_shared/enrichmentImport.ts';
import { handleRecordingAssets, parseAssetsRequest } from '../_shared/recordingAssets.ts';
import { handleRecordingImport, parseRecordingImportRequest } from '../_shared/recordingImport.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_PROJECT_ID,
  OTHER_STUDY_ID,
  projectResult,
  PROJECT_ID,
  PUPIL_API,
  pupilEnvelope,
  pupilError,
  RECORDING_IDS,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  UNRELATED_MARKERS,
  UNRELATED_RECORDING_ID,
  UPSTREAM_ONLY_MARKERS,
  USERS,
  WEARER_IDS,
  WORKSPACE_ID,
} from './fakeUpstream.ts';

const [REC_1 = '', REC_2 = '', REC_3 = ''] = RECORDING_IDS;
const ENRICHMENT_ID = '88888888-8888-4888-8888-888888888801';
const NOW = new Date('2026-12-23T10:00:00Z');
const EXPERIMENTAL = { PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED: 'true' };

type Handler = typeof handleRecordingAssets;
type Answer = (init: RequestInit) => Response | Promise<Response>;

let upstream: FakeUpstream;
let answers: Map<string, Answer>;

const target = { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID };
const exportUrl = acquisitionUrl(target, { kind: 'timeseries_export', recordingId: REC_1 });
const enrichmentUrl = acquisitionUrl(target, { kind: 'enrichment_export', enrichmentId: ENRICHMENT_ID });
const listUrl = acquisitionUrl(target, { kind: 'enrichment_list' });

const archive = buildZip([{ name: 'rec/fixations.csv', data: new TextEncoder().encode('section id,recording id\n') }]).bytes;
const zipResponse = (bytes: Uint8Array = archive, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'application/octet-stream', 'x-upstream': 'secret-header', ...headers } });

beforeEach(() => {
  upstream = new FakeUpstream();
  answers = new Map();
  for (const id of RECORDING_IDS) upstream.recordings.set(id, recordingResult(id, WEARER_IDS.w0123));
  const study = upstream.studies.get(STUDY_ID);
  if (study) Object.assign(study, { enrichment_storage_enabled: true, eye_tracking_storage_enabled: true });
  upstream.db.recordings.push(
    { id: 'r1', study_id: STUDY_ID, pupil_cloud_recording_id: REC_1, archived_at: null },
    { id: 'r2', study_id: STUDY_ID, pupil_cloud_recording_id: REC_2, archived_at: '2026-01-01T00:00:00Z' },
    { id: 'r3', study_id: OTHER_STUDY_ID, pupil_cloud_recording_id: REC_3, archived_at: null },
  );
});

let logged: string[];
beforeEach(() => {
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      logged.push(parts.join(' '));
    });
  }
});
afterEach(() => {
  expect(logged).toEqual([]);
  // Every request to Pupil Cloud was a GET that follows no redirect.
  for (const request of upstream.pupilRequests) {
    expect(request.method).toBe('GET');
    expect(request.redirect).toBe('manual');
  }
  vi.restoreAllMocks();
});

const fetchFn: FetchLike = async (url, init) => {
  const answer = answers.get(url);
  if (answer === undefined) return upstream.fetch(url, init);
  await upstream.fetch(url, init);
  return answer(init);
};

async function call(
  handler: Handler,
  body: unknown,
  options: { jwt?: string | null; env?: Record<string, string | undefined>; rest?: Partial<Parameters<Handler>[1]>; method?: string } = {},
) {
  const response = await handler(
    functionRequest('acquisition', {
      body,
      ...(options.jwt === undefined ? {} : { jwt: options.jwt }),
      ...(options.method === undefined ? {} : { method: options.method }),
    }),
    {
      env: settingsEnv(options.env),
      fetchFn,
      now: () => NOW,
      supabaseTimeoutMs: 60,
      pupilTimeoutMs: 60,
      openTimeoutMs: 60,
      totalTimeoutMs: 400,
      ...options.rest,
    },
  );
  return response;
}

async function read(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  for (const secret of [...UNRELATED_MARKERS, ...UPSTREAM_ONLY_MARKERS, ...ALL_JWTS, 'api.cloud.pupil-labs.com']) {
    expect(text).not.toContain(secret);
  }
  return JSON.parse(text) as Record<string, unknown>;
}

const importBody = { studyId: STUDY_ID, recordingId: REC_1 };
const listBody = { studyId: STUDY_ID, action: 'list' };
const exportBody = { studyId: STUDY_ID, action: 'export', enrichmentId: ENRICHMENT_ID };

describe('addresses and request bodies', () => {
  it('are built from UUIDs only', () => {
    expect(exportUrl).toBe(`${PUPIL_API}/workspaces/${WORKSPACE_ID}/recordings:raw-data-export?ids=${REC_1}&exclude=scene_video`);
    expect(() => acquisitionUrl(target, { kind: 'recording_files', recordingId: '../x' })).toThrow();
    expect(() => acquisitionUrl(target, { kind: 'enrichment_export', enrichmentId: 'a/b' })).toThrow();
  });

  it('accept the exact fields and nothing else', () => {
    expect(parseAssetsRequest({ studyId: STUDY_ID, recordingIds: [REC_1.toUpperCase()] })?.recordingIds).toEqual([REC_1]);
    for (const recordingIds of [[], [REC_1, REC_1], ['x'], Array.from({ length: 6 }, () => REC_1), REC_1]) {
      expect(parseAssetsRequest({ studyId: STUDY_ID, recordingIds })).toBeNull();
    }
    expect(parseRecordingImportRequest({ ...importBody, url: 'https://x.test' })).toBeNull();
    expect(parseRecordingImportRequest({ ...importBody, workspaceId: WORKSPACE_ID })).toBeNull();
    expect(parseEnrichmentRequest({ ...listBody, enrichmentId: ENRICHMENT_ID })).toBeNull();
    expect(parseEnrichmentRequest({ ...exportBody, projectId: OTHER_PROJECT_ID })).toBeNull();
    expect(parseEnrichmentRequest({ ...exportBody, action: 'delete' })).toBeNull();
  });
});

const EVERY: [string, Handler, unknown][] = [
  ['pupil-recording-assets', handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1] }],
  ['pupil-import-research-data', handleRecordingImport, importBody],
  ['pupil-enrichment-import (list)', handleEnrichmentImport, listBody],
  ['pupil-enrichment-import (export)', handleEnrichmentImport, exportBody],
];

describe.each(EVERY)('%s: access', (_name, handler, body) => {
  beforeEach(() => {
    answers.set(exportUrl, () => zipResponse());
    answers.set(enrichmentUrl, () => zipResponse());
    answers.set(listUrl, () => pupilEnvelope([{ id: ENRICHMENT_ID }]));
  });

  it.each([
    ['no session', null, 401, 'not_authenticated'],
    ['an expired session', 'testjwt.expired.signature', 401, 'not_authenticated'],
    ['a viewer', USERS.viewer.jwt, 403, 'not_writer'],
    ['a non-member', USERS.outsider.jwt, 403, 'not_member'],
    ['a suspended member', USERS.suspended.jwt, 403, 'not_member'],
    ['an anonymous sign-in', USERS.anonymous.jwt, 401, 'not_authenticated'],
    ['an administrator of another study', USERS.otherStudyAdmin.jwt, 403, 'not_member'],
  ])('refuses %s before any request to Pupil Cloud', async (_who, jwt, status, reason) => {
    const response = await call(handler, body, { jwt, env: EXPERIMENTAL });
    expect(response.status).toBe(status);
    expect(await read(response)).toMatchObject({ reason });
    expect(upstream.pupilRequests).toEqual([]);
  });

  it.each([USERS.admin.jwt, USERS.researcher.jwt])('serves an administrator and a researcher (%s)', async (jwt) => {
    const response = await call(handler, body, { jwt, env: EXPERIMENTAL });
    expect(response.status).toBe(200);
    expect(upstream.pupilRequests.length).toBeGreaterThan(0);
    await response.body?.cancel();
  });

  it('refuses another study than the configured one', async () => {
    const response = await call(handler, { ...(body as object), studyId: OTHER_STUDY_ID }, { jwt: USERS.otherStudyAdmin.jwt, env: EXPERIMENTAL });
    expect(await read(response)).toMatchObject({ state: 'unauthorized', reason: 'wrong_study' });
    expect(upstream.pupilRequests).toEqual([]);
  });

  it('stops when the integration is off, the study is archived or the project differs', async () => {
    const off = await call(handler, body, { env: { ...EXPERIMENTAL, PUPIL_INTEGRATION_ENABLED: 'false' } });
    expect(await read(off)).toMatchObject({ reason: 'integration_disabled' });
    upstream.project = () => pupilEnvelope(projectResult({ name: 'another project' }));
    expect(await read(await call(handler, body, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'project_name_mismatch' });
    const study = upstream.studies.get(STUDY_ID);
    if (study) study.archived_at = '2026-01-01T00:00:00Z';
    expect(await read(await call(handler, body, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'study_archived' });
  });

  it('reports a rejected token without repeating it', async () => {
    upstream.project = () => pupilError(401);
    expect(await read(await call(handler, body, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'token_rejected' });
  });

  it('answers a preflight, and refuses other methods and bodies', async () => {
    expect((await call(handler, body, { method: 'OPTIONS' })).status).toBe(204);
    expect((await call(handler, body, { method: 'GET' })).status).toBe(405);
    expect((await call(handler, { ...(body as object), url: 'https://x.test' })).status).toBe(400);
  });
});

describe('pupil-recording-assets', () => {
  const filesUrl = (id: string) => acquisitionUrl(target, { kind: 'recording_files', recordingId: id });
  const eventsUrl = (id: string) => acquisitionUrl(target, { kind: 'recording_events', recordingId: id });

  it('returns categories, counts and sizes, never names', async () => {
    answers.set(filesUrl(REC_1), () =>
      pupilEnvelope([
        { name: 'fixations ps1.raw', size_bytes: 100, download_url: 'https://downloads.example.test/a' },
        { name: 'gaze ps1.raw', size_bytes: 1000 },
        { name: 'gaze ps1.time', size_bytes: null },
        { name: 'Neon Scene Camera v1 ps1.mp4', size_bytes: 5_000_000 },
        { name: 'a named person.txt', size_bytes: 1 },
      ]),
    );
    answers.set(eventsUrl(REC_1), () => pupilEnvelope([{ name: 'a named person' }, { name: 'recording.end' }]));
    const response = await call(handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1] });
    const body = await read(response);
    expect(JSON.stringify(body)).not.toMatch(/named person|\.raw|\.mp4/);
    expect(body).toMatchObject({ state: 'ok', reason: null, enrichmentAccess: false, checkedAt: NOW.toISOString() });
    expect(body.recordings).toEqual([
      {
        recordingId: REC_1,
        issue: null,
        processing: 'processed',
        availability: 'available',
        eventCount: 2,
        files: [
          { category: 'fixations', count: 1, bytes: 100 },
          { category: 'gaze', count: 2, bytes: null },
          { category: 'scene_video', count: 1, bytes: 5_000_000 },
          { category: 'other', count: 1, bytes: 1 },
        ],
      },
    ]);
  });

  it('keeps what could not be read as unknown, not as empty', async () => {
    const body = await read(await call(handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1, UNRELATED_RECORDING_ID.replace(/1$/, '2')] }));
    expect(body.recordings).toMatchObject([
      { issue: null, files: null, eventCount: null },
      { issue: 'recording_not_in_project', files: null },
    ]);
    // The recording outside the project was never requested.
    expect(upstream.pupilRequests.some((request) => request.url.includes(UNRELATED_RECORDING_ID.replace(/1$/, '2')))).toBe(false);
  });

  it('stops at a rate limit and reports what was not asked', async () => {
    answers.set(filesUrl(REC_1), () => pupilError(429, { 'retry-after': '30' }));
    answers.set(filesUrl(REC_2), () => pupilError(429, { 'retry-after': '30' }));
    const body = await read(await call(handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1, REC_2, REC_3] }));
    expect(body).toMatchObject({ state: 'partial', reason: 'rate_limited', retryAfterSeconds: 30 });
    expect(body.recordings).toMatchObject([{ issue: 'rate_limited' }, { issue: 'rate_limited' }, { issue: 'not_attempted' }]);
  });

  it('starts nothing after the time budget and reports a hanging recording', async () => {
    let time = 0;
    const late = await read(
      await call(handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1] }, { rest: { clock: () => (time += 60_000) } }),
    );
    expect(late).toMatchObject({ state: 'partial', recordings: [{ issue: 'not_attempted' }] });
    upstream.recordingResponders.set(REC_1, hang);
    const hanging = await read(await call(handleRecordingAssets, { studyId: STUDY_ID, recordingIds: [REC_1] }));
    expect(hanging).toMatchObject({ recordings: [{ issue: 'fetch_timeout' }] });
  });
});

describe('pupil-import-research-data', () => {
  it('passes the archive on unchanged, without an upstream header', async () => {
    answers.set(exportUrl, () => zipResponse(archive, { 'content-length': String(archive.byteLength) }));
    const response = await call(handleRecordingImport, importBody, { jwt: USERS.researcher.jwt });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-archive-bytes')).toBe(String(archive.byteLength));
    expect(JSON.stringify([...response.headers])).not.toContain('secret-header');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(archive));
  });

  it('writes nothing, in the database or in storage', async () => {
    answers.set(exportUrl, () => zipResponse());
    await (await call(handleRecordingImport, importBody)).arrayBuffer();
    expect(upstream.rpcCalls).toEqual([]);
    expect(upstream.supabaseRequests.every((request) => request.method === 'GET')).toBe(true);
  });

  it.each([
    ['an archived recording of the study', REC_2, 'recording_not_in_study'],
    ['a recording that only another study holds', REC_3, 'recording_not_in_study'],
    ['a recording outside the project', UNRELATED_RECORDING_ID, 'recording_not_in_project'],
  ])('refuses %s without asking for its data', async (_what, recordingId, reason) => {
    const response = await call(handleRecordingImport, { studyId: STUDY_ID, recordingId });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { reason: string }).reason).toBe(reason);
    expect(upstream.pupilRequests.some((request) => request.url.includes('raw-data-export'))).toBe(false);
  });

  it('refuses a closed storage switch, a missing migration and a synthetic study', async () => {
    const study = upstream.studies.get(STUDY_ID);
    if (!study) throw new Error('fixture');
    study.eye_tracking_storage_enabled = false;
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ state: 'refused', reason: 'storage_disabled' });
    upstream.storageColumnsMissing = true;
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ reason: 'storage_not_ready' });
    study.data_origin = 'synthetic';
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ reason: 'synthetic_study' });
    expect(upstream.pupilRequests.some((request) => request.url.includes('raw-data-export'))).toBe(false);
  });

  it.each([
    [{ trashed_at: '2026-01-01T00:00:00Z' }, 'recording_trashed'],
    [{ is_uploaded: false }, 'recording_not_uploaded'],
    [{ gazepipeline_status: 'processing' }, 'recording_processing'],
    [{ gazepipeline_status: 'error' }, 'recording_processing_failed'],
    [{ workspace_id: '66666666-6666-4666-8666-666666666666' }, 'recording_not_in_project'],
  ])('reads the state of the recording first (%o)', async (overrides, reason) => {
    upstream.recordings.set(REC_1, recordingResult(REC_1, WEARER_IDS.w0123, overrides));
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ reason });
    expect(upstream.pupilRequests.some((request) => request.url.includes('raw-data-export'))).toBe(false);
  });

  it.each<[string, Answer, string]>([
    ['403', () => pupilError(403), 'access_denied'],
    ['404', () => pupilError(404), 'address_not_found'],
    ['503', () => pupilError(503), 'export_not_ready'],
    ['500', () => pupilError(500), 'upstream_unavailable'],
    ['a redirect', () => new Response(null, { status: 302, headers: { location: 'https://downloads.example.test/x' } }), 'redirected'],
    ['a page instead of an archive', () => new Response('<html>synthetic error', { status: 200 }), 'unexpected_answer'],
    ['an empty answer', () => new Response(new Uint8Array(0), { status: 200 }), 'unexpected_answer'],
    ['no answer', hang, 'upstream_timeout'],
    ['a stated size above the limit', () => zipResponse(archive, { 'content-length': '999999999' }), 'file_too_large'],
  ])('answers %s with a code only', async (_what, answer, reason) => {
    answers.set(exportUrl, answer);
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ state: 'error', reason });
    expect([...ACQUISITION_REASONS, 'upstream_unavailable', 'upstream_timeout']).toContain(reason);
  });

  it('passes on how long to wait after a rate limit', async () => {
    answers.set(exportUrl, () => pupilError(429, { 'retry-after': '45' }));
    expect(await read(await call(handleRecordingImport, importBody))).toMatchObject({ reason: 'rate_limited', retryAfterSeconds: 45 });
  });

  /** An archive that sends chunks of zeros after its first bytes, until it is stopped. */
  function endless(cancelled: () => void): Answer {
    return () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
          },
          async pull(controller) {
            await new Promise((resolve) => setTimeout(resolve, 1));
            controller.enqueue(new Uint8Array(1000));
          },
          cancel: cancelled,
        }),
        { status: 200 },
      );
  }

  it('interrupts a transfer that exceeds the size limit or the time limit', async () => {
    answers.set(exportUrl, endless(() => undefined));
    const large = await call(handleRecordingImport, importBody, { rest: { maxArchiveBytes: 5000 } });
    await expect(large.arrayBuffer()).rejects.toThrow();
    answers.set(exportUrl, (init) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
            init.signal?.addEventListener('abort', () => {
              controller.error(new Error('aborted'));
            });
          },
        }),
        { status: 200 },
      ),
    );
    const slow = await call(handleRecordingImport, importBody, { rest: { totalTimeoutMs: 80 } });
    await expect(slow.arrayBuffer()).rejects.toThrow();
  });

  it('stops the upstream transfer when the browser goes away', async () => {
    let aborted = false;
    answers.set(exportUrl, (init) => {
      init.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      return endless(() => undefined)(init);
    });
    const response = await call(handleRecordingImport, importBody);
    await response.body?.cancel();
    expect(aborted).toBe(true);
  });
});

describe('pupil-enrichment-import', () => {
  it.each([undefined, 'false', 'TRUE', '1', ' true'])('is off unless the switch is exactly "true" (%s)', async (value) => {
    for (const body of [listBody, exportBody]) {
      const response = await call(handleEnrichmentImport, body, { env: { PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED: value } });
      expect(await read(response)).toMatchObject({ state: 'not_configured', reason: 'experimental_disabled', enrichments: null });
    }
    expect(upstream.pupilRequests.some((request) => request.url.includes('/enrichments'))).toBe(false);
  });

  it('lists identifiers, names and the reported values, and nothing else', async () => {
    answers.set(listUrl, () =>
      pupilEnvelope([
        { id: ENRICHMENT_ID.toUpperCase(), name: '  ספר\u0000 א \n', kind: 'reference-image-mapper', status: 'SUCCESS', owner: 'a named person', created_at: '2026-12-30T08:00:00.123Z', updated_at: 'a named person' },
        { id: '88888888-8888-4888-8888-888888888802', status: { nested: 'a named person' }, type: 'x'.repeat(60) },
      ]),
    );
    const body = await read(await call(handleEnrichmentImport, listBody, { env: EXPERIMENTAL }));
    expect(JSON.stringify(body)).not.toContain('named person');
    expect(body).toMatchObject({ state: 'ok', total: 2 });
    expect(body.enrichments).toEqual([
      { enrichmentId: ENRICHMENT_ID, name: 'ספר א', reportedType: 'reference-image-mapper', reportedStatus: 'SUCCESS', reportedCreatedAt: '2026-12-30T08:00:00.123Z', reportedUpdatedAt: null },
      { enrichmentId: '88888888-8888-4888-8888-888888888802', name: null, reportedType: null, reportedStatus: null, reportedCreatedAt: null, reportedUpdatedAt: null },
    ]);
  });

  it.each<[string, Answer, string]>([
    ['403', () => pupilError(403), 'access_denied'],
    ['404', () => pupilError(404), 'address_not_found'],
    ['an unknown structure', () => pupilEnvelope({ items: [] }), 'unexpected_answer'],
    ['an entry without an identifier', () => pupilEnvelope([{ name: 'x' }]), 'unexpected_answer'],
  ])('does not present %s as an empty list', async (_what, answer, reason) => {
    answers.set(listUrl, answer);
    expect(await read(await call(handleEnrichmentImport, listBody, { env: EXPERIMENTAL }))).toMatchObject({
      state: 'error',
      reason,
      enrichments: null,
      total: null,
    });
  });

  it('asks for an export of the configured project only, while the category is open', async () => {
    answers.set(listUrl, () => pupilEnvelope([{ id: ENRICHMENT_ID.toUpperCase() }]));
    answers.set(enrichmentUrl, () => zipResponse());
    const response = await call(handleEnrichmentImport, exportBody, { env: EXPERIMENTAL });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(archive));
    expect(upstream.pupilRequests.at(-1)?.url).toBe(`${PUPIL_API}/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/enrichments/${ENRICHMENT_ID}/export`);
    const study = upstream.studies.get(STUDY_ID);
    if (study) study.enrichment_storage_enabled = false;
    expect(await read(await call(handleEnrichmentImport, exportBody, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'storage_disabled' });
  });

  it('reports a missing permission for the export', async () => {
    answers.set(listUrl, () => pupilEnvelope([{ id: ENRICHMENT_ID }]));
    answers.set(enrichmentUrl, () => pupilError(403));
    expect(await read(await call(handleEnrichmentImport, exportBody, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'access_denied' });
  });

  it('exports no enrichment that the project does not list, and none while the list is unread', async () => {
    const asked = () => upstream.pupilRequests.some((request) => request.url.endsWith('/export'));
    answers.set(enrichmentUrl, () => zipResponse());
    answers.set(listUrl, () => pupilEnvelope([{ id: '88888888-8888-4888-8888-888888888802' }]));
    const refused = await call(handleEnrichmentImport, exportBody, { env: EXPERIMENTAL });
    expect(refused.status).toBe(403);
    expect(await read(refused)).toMatchObject({ state: 'refused', reason: 'enrichment_not_in_project', enrichments: null });
    answers.set(listUrl, () => pupilError(429, { 'retry-after': '30' }));
    expect(await read(await call(handleEnrichmentImport, exportBody, { env: EXPERIMENTAL }))).toMatchObject({ reason: 'rate_limited', retryAfterSeconds: 30 });
    expect(asked()).toBe(false);
  });

  it('lists up to 1,000 enrichments and says how many there are', async () => {
    const id = (index: number) => `88888888-8888-4888-8888-${String(index).padStart(12, '0')}`;
    answers.set(listUrl, () => pupilEnvelope(Array.from({ length: 1100 }, (_entry, index) => ({ id: id(index) }))));
    const body = await read(await call(handleEnrichmentImport, listBody, { env: EXPERIMENTAL }));
    expect(body.enrichments).toHaveLength(1000);
    expect(body.total).toBe(1100);
  });
});
