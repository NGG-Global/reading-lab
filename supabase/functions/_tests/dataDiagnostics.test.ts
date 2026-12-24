// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip, deflateRaw } from '../../../src/tests/zipFixture.ts';
import {
  DIAGNOSTIC_CAPABILITIES,
  handleDataDiagnostics,
  parseDiagnosticsRequest,
  type DiagnosticCapability,
  type DiagnosticsResult,
} from '../_shared/dataDiagnostics.ts';
import { diagnosticUrl } from '../_shared/diagnosticEndpoints.ts';
import { categorizeFile } from '../_shared/fileCategories.ts';
import { forEachCsvRow, inspectEnrichmentExport } from '../_shared/exportInspection.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_STUDY_ID,
  PROJECT_ID,
  PUBLISHABLE_KEY,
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

/*
 * The data diagnostic against a fake Supabase and a fake Pupil Cloud. Every identifier,
 * file and value is synthetic; no request leaves the test.
 */

const NOW = new Date('2026-12-21T10:00:00.000Z');
const RECORDING_ID = '44444444-4444-4444-8444-444444444401';
const OTHER_RECORDING_ID = '44444444-4444-4444-8444-444444444402';
const ENRICHMENT_ID = '88888888-8888-4888-8888-888888888801';
const RECORDING = `${PUPIL_API}/workspaces/${WORKSPACE_ID}/recordings/${RECORDING_ID}`;
const PROJECT = `${PUPIL_API}/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}`;
const EXPORT_URL = `${PROJECT}/enrichments/${ENRICHMENT_ID}/export`;
const TIMESERIES_URL = `${PUPIL_API}/workspaces/${WORKSPACE_ID}/recordings:raw-data-export?ids=${RECORDING_ID}`;

const text = (value: string) => new TextEncoder().encode(value);

const FIXATIONS_CSV = [
  'section id,recording id,recording name,fixation id,start timestamp [ns],end timestamp [ns],duration [ms],fixation detected in reference image,fixation x [px],fixation y [px],private column',
  `s1,${RECORDING_ID},"SECRET-NAME, child",1,1766210000000000001,1766210000200000001,200,true,412.5,233.25,SECRET-CELL`,
  `s1,${RECORDING_ID},SECRET-NAME,2,1766210000300000001,1766210000400000001,100,true,99.5,42.25,SECRET-CELL`,
  `s1,${RECORDING_ID},SECRET-NAME,3,1766210000500000001,1766210000600000001,100,false,,,SECRET-CELL`,
  `s2,${OTHER_RECORDING_ID},SECRET-NAME,1,1766210000500000001,1766210000600000001,100,true,1.5,2.5,SECRET-CELL`,
].join('\r\n');
const SECTIONS_CSV = `section id,recording id,section start time [ns],section end time [ns]\ns1,${RECORDING_ID},1,2\n`;
const EMPTY_AOI_CSV = 'label id,aoi label,section id,recording id,fixation id,fixation duration [ms]\n';

async function exportArchive(files: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  const entries = await Promise.all(
    Object.entries(files).map(async ([name, content]) => ({
      name,
      data: text(content),
      method: 8 as const,
      compressed: await deflateRaw(text(content)),
    })),
  );
  return new Uint8Array(buildZip(entries).bytes);
}

const DEFAULT_EXPORT = {
  'SECRET-FOLDER/fixations.csv': FIXATIONS_CSV,
  'SECRET-FOLDER/sections.csv': SECTIONS_CSV,
  'SECRET-FOLDER/aoi_fixations.csv': EMPTY_AOI_CSV,
  'SECRET-FOLDER/reference_image.jpeg': 'SECRET-IMAGE',
  'SECRET-FOLDER/gaze.csv': 'SECRET-GAZE',
};

type Answer = (init: RequestInit) => Response | Promise<Response>;
let upstream: FakeUpstream;
let answers: Map<string, Answer>;
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(async () => {
  upstream = new FakeUpstream();
  for (const id of RECORDING_IDS) upstream.recordings.set(id, recordingResult(id, WEARER_IDS.w8775));
  const archive = await exportArchive(DEFAULT_EXPORT);
  answers = new Map<string, Answer>([
    [
      `${RECORDING}/files`,
      () =>
        pupilEnvelope(
          ['fixations ps1.raw', 'fixations ps1.time', 'gaze ps1.raw', 'Neon Scene Camera v1 ps1.mp4', 'SECRET-FILE.bin'].map(
            (name) => ({ name, download_url: 'https://downloads.example.test/x?sig=SECRET', size_bytes: 10 }),
          ),
        ),
    ],
    [`${RECORDING}/events`, () => pupilEnvelope([{ name: 'SECRET-EVENT' }, { name: 'recording.end' }])],
    [`${PROJECT}/aoi_labels/`, () => pupilEnvelope([])],
    [`${PROJECT}/enrichments/${ENRICHMENT_ID}/aois:stats?rids=${RECORDING_ID}`, () => pupilEnvelope({ aois: {} })],
    [`${PROJECT}/enrichments/`, () => pupilEnvelope([{ id: ENRICHMENT_ID, name: 'SECRET-ENRICHMENT' }])],
    [EXPORT_URL, () => new Response(archive)],
    [TIMESERIES_URL, () => new Response(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9]))],
  ]);
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    consoleSpies.push(vi.spyOn(console, method));
  }
});

afterEach(() => {
  for (const spy of consoleSpies.splice(0)) expect(spy).not.toHaveBeenCalled();
});

interface Options {
  jwt?: string | null;
  body?: Record<string, unknown>;
  env?: ReturnType<typeof settingsEnv>;
  clock?: () => number;
  maxExportBytes?: number;
  method?: string;
}

/** Requests to the diagnostic addresses, with method and redirect mode. */
let sent: { url: string; method: string | undefined; redirect: string | undefined; key: string | null }[];

async function diagnose(options: Options = {}) {
  sent = [];
  const response = await handleDataDiagnostics(
    functionRequest('pupil-data-diagnostics', {
      jwt: options.jwt === undefined ? USERS.admin.jwt : options.jwt,
      ...(options.method === undefined ? {} : { method: options.method }),
      body: {
        studyId: STUDY_ID,
        recordingId: RECORDING_ID,
        enrichmentId: ENRICHMENT_ID,
        includeExampleEndpoints: true,
        ...options.body,
      },
    }),
    {
      env: options.env ?? settingsEnv(),
      now: () => NOW,
      supabaseTimeoutMs: 40,
      pupilTimeoutMs: 40,
      exportTimeoutMs: 40,
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.maxExportBytes === undefined ? {} : { maxExportBytes: options.maxExportBytes }),
      fetchFn: (url, init) => {
        if (url.startsWith(PUPIL_API)) {
          sent.push({ url, method: init.method, redirect: init.redirect, key: new Headers(init.headers).get('api-key') });
        }
        const answer = answers.get(url);
        return answer ? Promise.resolve(answer(init)) : upstream.fetch(url, init);
      },
    },
  );
  const body = await response.text();
  return { status: response.status, body, result: JSON.parse(body) as DiagnosticsResult };
}

function item(result: DiagnosticsResult, capability: DiagnosticCapability) {
  const found = result.items.find((entry) => entry.capability === capability);
  if (!found) throw new Error(`missing ${capability}`);
  return { status: found.status, note: found.note, count: found.count, evidence: found.evidence };
}

function expectNoLeak(body: string) {
  for (const value of [...UPSTREAM_ONLY_MARKERS.filter((marker) => marker !== 'gaze.csv'), ...UNRELATED_MARKERS, PUBLISHABLE_KEY, ...ALL_JWTS]) {
    expect(body).not.toContain(value);
  }
  expect(body).not.toContain('SECRET');
  expect(body).not.toMatch(/https?:/);
  expect(body).not.toContain('412.5');
  expect(body).not.toContain('1766210000');
  expect(body).not.toContain(OTHER_RECORDING_ID);
}

describe('pupil-data-diagnostics: report', () => {
  it('reports every capability once, from the answers, without any upstream content', async () => {
    const { status, body, result } = await diagnose();
    expect(status).toBe(200);
    expect(result.state).toBe('ok');
    expect(result.items.map((entry) => entry.capability)).toEqual([...DIAGNOSTIC_CAPABILITIES]);
    expect(item(result, 'raw_fixations')).toEqual({ status: 'available', note: 'listed_in_manifest', count: 2, evidence: 'specification' });
    expect(item(result, 'scene_video')).toMatchObject({ status: 'available', count: 1 });
    expect(item(result, 'timeseries_export')).toMatchObject({ status: 'available', note: 'archive_not_opened' });
    expect(item(result, 'aoi_labels')).toMatchObject({ status: 'unavailable', note: 'none_defined', count: 0 });
    expect(item(result, 'recording_events')).toMatchObject({ status: 'available', count: 2 });
    expect(item(result, 'aoi_geometry')).toMatchObject({ status: 'unsupported' });
    expect(item(result, 'mapped_fixations')).toEqual({ status: 'available', note: 'read_from_export', count: 2, evidence: 'official_example' });
    expect(item(result, 'aoi_fixations')).toMatchObject({ status: 'unavailable', note: 'no_rows_for_recording', count: 0 });
    expect(item(result, 'section_timestamps')).toMatchObject({ status: 'available', count: 1 });
    expect(result.enrichmentIds).toEqual([ENRICHMENT_ID]);
    expect(result.hasReferenceImage).toBe(true);
    expect(result.fileCategories).toEqual([
      { category: 'fixations', count: 2 },
      { category: 'gaze', count: 1 },
      { category: 'scene_video', count: 1 },
      { category: 'other', count: 1 },
    ]);
    expectNoLeak(body);
  });

  it('returns documented column names, units and counts of the selected recording only', async () => {
    const { result } = await diagnose();
    expect(result.exportFiles.find((file) => file.kind === 'fixations')).toEqual({
      kind: 'fixations',
      status: 'read',
      columns: [
        'section id',
        'recording id',
        'recording name',
        'fixation id',
        'start timestamp [ns]',
        'end timestamp [ns]',
        'duration [ms]',
        'fixation detected in reference image',
        'fixation x [px]',
        'fixation y [px]',
      ],
      otherColumnCount: 1,
      timeUnits: ['ns', 'ms'],
      coordinates: 'reference_image_px',
      recordingRows: 3,
      mappedRows: 2,
    });
  });

  it('sends GET requests only, never follows a redirect, and counts every request', async () => {
    const { result } = await diagnose();
    expect(sent.every((entry) => entry.method === 'GET' && entry.redirect === 'manual')).toBe(true);
    expect(sent.map((entry) => entry.url)).toEqual([
      PROJECT,
      RECORDING,
      `${RECORDING}/files`,
      `${RECORDING}/events`,
      `${PROJECT}/aoi_labels/`,
      `${PROJECT}/enrichments/${ENRICHMENT_ID}/aois:stats?rids=${RECORDING_ID}`,
      `${PROJECT}/enrichments/`,
      EXPORT_URL,
      TIMESERIES_URL,
    ]);
    expect(result.requestCount).toBe(sent.length);
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('asks only specified addresses unless the examples were chosen', async () => {
    const { result } = await diagnose({ body: { includeExampleEndpoints: false } });
    expect(sent.some((entry) => /enrichments\/$|\/export$/.test(entry.url))).toBe(false);
    expect(item(result, 'enrichment_list')).toMatchObject({ status: 'not_verified', note: 'examples_not_requested' });
    expect(item(result, 'mapped_fixations')).toMatchObject({ status: 'manual_export', evidence: 'documentation' });
    expect(result.enrichmentIds).toBeNull();
  });

  it('asks for an enrichment identifier when none was given', async () => {
    const { result } = await diagnose({ body: { enrichmentId: null } });
    expect(item(result, 'aoi_statistics')).toMatchObject({ status: 'not_verified', note: 'enrichment_id_needed' });
    expect(item(result, 'mapped_fixations')).toMatchObject({ status: 'manual_export', note: 'enrichment_id_needed' });
    expect(result.enrichmentIds).toEqual([ENRICHMENT_ID]);
  });
});

describe('pupil-data-diagnostics: an answer that settles nothing is never "no data"', () => {
  it.each([
    [404, 'address_not_found'],
    [403, 'access_denied'],
    [500, 'service_error'],
  ])('HTTP %i leaves every question open', async (code, note) => {
    for (const url of answers.keys()) answers.set(url, () => pupilError(code));
    const { result } = await diagnose();
    for (const capability of ['file_manifest', 'recording_events', 'aoi_labels', 'enrichment_list', 'enrichment_export', 'timeseries_export'] as const) {
      expect(item(result, capability)).toMatchObject({ status: 'not_verified', note });
    }
    expect(item(result, 'raw_fixations')).toMatchObject({ status: 'not_verified', note: 'manifest_unavailable' });
    expect(item(result, 'mapped_fixations')).toMatchObject({ status: 'manual_export', note });
    expect(result.items.some((entry) => entry.status === 'unavailable')).toBe(false);
  });

  it('does not conclude anything from a file that the manifest does not list', async () => {
    answers.set(`${RECORDING}/files`, () => pupilEnvelope([{ name: 'info.json' }]));
    const { result } = await diagnose();
    expect(item(result, 'raw_fixations')).toMatchObject({ status: 'not_verified', note: 'not_in_manifest' });
  });

  it('reports a redirect without its address and without following it', async () => {
    answers.set(EXPORT_URL, () => new Response(null, { status: 302, headers: { location: 'https://storage.example.test/SECRET' } }));
    const { result, body } = await diagnose();
    expect(item(result, 'enrichment_export')).toMatchObject({ status: 'not_verified', note: 'redirected' });
    expect(sent.some((entry) => entry.url.includes('storage'))).toBe(false);
    expectNoLeak(body);
  });

  it('distinguishes raw scene camera coordinates from mapped ones', async () => {
    const raw = `section id,recording id,fixation id,start timestamp [ns],end timestamp [ns],duration [ms],fixation x [px],fixation y [px],azimuth [deg],elevation [deg]\ns,${RECORDING_ID},1,1,2,3,4,5,6,7\n`;
    const archive = await exportArchive({ 'fixations.csv': raw });
    answers.set(EXPORT_URL, () => new Response(archive));
    const { result } = await diagnose();
    expect(result.exportFiles[0]).toMatchObject({ coordinates: 'scene_camera_px', recordingRows: 1, mappedRows: null });
    expect(item(result, 'mapped_fixations')).toMatchObject({ status: 'unavailable', note: 'export_not_mapped' });
  });

  it('reports an export above the size limit as available but not checked', async () => {
    const { result } = await diagnose({ maxExportBytes: 64 });
    expect(item(result, 'enrichment_export')).toMatchObject({ status: 'available', note: 'too_large' });
    expect(item(result, 'mapped_fixations')).toMatchObject({ status: 'manual_export', note: 'too_large' });
    expect(result.exportFiles).toEqual([]);
  });

  it('reports a damaged archive and an unexpected body', async () => {
    answers.set(EXPORT_URL, () => new Response('SECRET not an archive'));
    answers.set(`${RECORDING}/files`, () => pupilEnvelope({ SECRET: true }));
    const { result, body } = await diagnose();
    expect(item(result, 'enrichment_export')).toMatchObject({ status: 'not_verified', note: 'unexpected_answer' });
    expect(item(result, 'file_manifest')).toMatchObject({ status: 'not_verified', note: 'unexpected_answer' });
    expectNoLeak(body);
  });

  it('stops at a rate limit and marks the rest as not asked', async () => {
    answers.set(`${RECORDING}/events`, () => pupilError(429, { 'retry-after': '30' }));
    const { result } = await diagnose();
    expect(result).toMatchObject({ state: 'partial', reason: 'rate_limited', retryAfterSeconds: 30 });
    expect(item(result, 'recording_events')).toMatchObject({ status: 'not_verified', note: 'rate_limited' });
    expect(item(result, 'timeseries_export')).toMatchObject({ status: 'not_verified', note: 'not_attempted' });
    expect(sent.at(-1)?.url).toBe(`${RECORDING}/events`);
  });

  it('continues after one timeout, and stops when the time budget is spent', async () => {
    answers.set(`${RECORDING}/files`, hang);
    const first = await diagnose();
    expect(item(first.result, 'file_manifest')).toMatchObject({ status: 'not_verified', note: 'timeout' });
    expect(item(first.result, 'mapped_fixations').status).toBe('available');

    let reads = 0;
    const second = await diagnose({ clock: () => (reads++ < 2 ? 0 : 1_000_000) });
    expect(second.result).toMatchObject({ state: 'partial', reason: 'upstream_timeout' });
  });
});

describe('pupil-data-diagnostics: access', () => {
  it.each([
    ['researcher', USERS.researcher.jwt, 403, 'not_admin'],
    ['viewer', USERS.viewer.jwt, 403, 'not_admin'],
    ['outsider', USERS.outsider.jwt, 403, 'not_member'],
    ['suspended administrator', USERS.suspended.jwt, 403, 'not_member'],
    ['anonymous user', USERS.anonymous.jwt, 401, 'not_authenticated'],
    ['request without a session', null, 401, 'not_authenticated'],
  ])('refuses a %s before any request to Pupil Cloud', async (_label, jwt, status, reason) => {
    const answer = await diagnose({ jwt });
    expect(answer.status).toBe(status);
    expect(answer.result).toMatchObject({ reason, items: [], requestCount: 0 });
    expect(sent).toHaveLength(0);
  });

  it('refuses another study, a disabled integration and a missing token without a Pupil request', async () => {
    const other = await diagnose({ jwt: USERS.otherStudyAdmin.jwt, body: { studyId: OTHER_STUDY_ID } });
    expect(other.result.reason).toBe('wrong_study');
    const disabled = await diagnose({ env: settingsEnv({ PUPIL_INTEGRATION_ENABLED: 'false' }) });
    expect(disabled.result).toMatchObject({ state: 'not_configured', reason: 'integration_disabled' });
    const missing = await diagnose({ env: settingsEnv({ PUPIL_CLOUD_TOKEN: undefined }) });
    expect(missing.result.reason).toBe('missing_configuration');
    expect(sent).toHaveLength(0);
  });

  it('refuses a recording outside the project before asking for it', async () => {
    const { status, result } = await diagnose({ body: { recordingId: UNRELATED_RECORDING_ID } });
    expect(status).toBe(403);
    expect(result).toMatchObject({ state: 'refused', reason: 'recording_not_in_project', items: [] });
    expect(sent.map((entry) => entry.url)).toEqual([PROJECT]);
  });

  it('refuses a recording that names another workspace, and stops when it cannot be read', async () => {
    upstream.recordings.set(
      RECORDING_ID,
      recordingResult(RECORDING_ID, WEARER_IDS.w8775, { workspace_id: '66666666-6666-4666-8666-666666666666' }),
    );
    expect((await diagnose()).result.reason).toBe('recording_not_in_project');
    upstream.recordings.delete(RECORDING_ID);
    expect((await diagnose()).result).toMatchObject({ state: 'error', reason: 'recording_unavailable' });
    expect(sent).toHaveLength(2);
  });

  it('accepts exactly four fields', () => {
    const valid = { studyId: STUDY_ID, recordingId: RECORDING_ID, enrichmentId: null, includeExampleEndpoints: false };
    expect(parseDiagnosticsRequest(valid)).toEqual(valid);
    for (const change of [
      { url: 'https://example.test' },
      { workspaceId: WORKSPACE_ID },
      { recordingId: '../files' },
      { enrichmentId: `${ENRICHMENT_ID}/export` },
      { enrichmentId: '' },
      { includeExampleEndpoints: 'true' },
    ]) {
      expect(parseDiagnosticsRequest({ ...valid, ...change })).toBeNull();
    }
    expect(parseDiagnosticsRequest([valid])).toBeNull();
  });

  it('answers a malformed request, another method and a preflight', async () => {
    expect((await diagnose({ body: { extra: 1 } })).status).toBe(400);
    expect(sent).toHaveLength(0);
    const get = await handleDataDiagnostics(functionRequest('x', { method: 'GET', body: null }), {
      env: settingsEnv(),
      fetchFn: upstream.fetch,
      now: () => NOW,
    });
    expect(get.status).toBe(405);
    const preflight = await handleDataDiagnostics(functionRequest('x', { method: 'OPTIONS', body: null }), {
      env: settingsEnv(),
      fetchFn: upstream.fetch,
      now: () => NOW,
    });
    expect(preflight.status).toBe(204);
  });
});

describe('pupil-data-diagnostics: helpers', () => {
  it('builds addresses from UUIDs only', () => {
    const target = { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID, recordingId: RECORDING_ID };
    expect(() => diagnosticUrl({ ...target, recordingId: 'x/../y' }, { kind: 'recording_files' })).toThrow();
    expect(() => diagnosticUrl(target, { kind: 'enrichment_export', enrichmentId: 'a?b' })).toThrow();
  });

  it('categorises native file names and never guesses', () => {
    expect(
      ['fixations ps1.raw', 'gaze_200hz.raw', 'gaze ps2.time', 'Neon Sensor Module v1 ps1.mp4', 'extimu ps1.raw', 'event.txt', 'fixationsummary.txt', 'video.mp4'].map(categorizeFile),
    ).toEqual(['fixations', 'gaze', 'gaze', 'eye_video', 'motion', 'events', 'other', 'other']);
  });

  it('reads quoted cells, line breaks inside a cell and a byte order mark', () => {
    const rows: string[][] = [];
    forEachCsvRow('\uFEFFa,b\r\n"x, ""y""","1\n2"\n\nlast,', (cells) => rows.push(cells));
    expect(rows).toEqual([['a', 'b'], ['x, "y"', '1\n2'], ['last', '']]);
  });

  it('does not open an entry above the limit, an encrypted archive or a wrong declared size', async () => {
    const archive = await exportArchive(DEFAULT_EXPORT);
    const limited = await inspectEnrichmentExport(archive, RECORDING_ID, 200);
    expect(limited?.files.find((file) => file.kind === 'fixations')).toMatchObject({ status: 'too_large', columns: [] });
    const encrypted = buildZip([{ name: 'fixations.csv', data: text(FIXATIONS_CSV), flags: 1 }]).bytes;
    expect(await inspectEnrichmentExport(encrypted, RECORDING_ID)).toBeNull();
    const data = text(FIXATIONS_CSV);
    const wrongSize = buildZip([
      { name: 'fixations.csv', data, method: 8, compressed: await deflateRaw(data), declaredSize: 10 },
    ]).bytes;
    expect((await inspectEnrichmentExport(wrongSize, RECORDING_ID))?.files[0]?.status).toBe('unreadable');
  });

  it('reads a completely empty AOI file as zero rows', async () => {
    const archive = buildZip([{ name: 'aoi_fixations.csv', data: new Uint8Array(0) }]).bytes;
    expect((await inspectEnrichmentExport(archive, RECORDING_ID))?.files[0]).toMatchObject({ status: 'read', recordingRows: 0 });
  });
});
