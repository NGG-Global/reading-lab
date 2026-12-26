// @vitest-environment node
import { handleRecordingView, RECORDING_VIEW_REASONS } from '../../supabase/functions/_shared/recordingView.ts';
import { readViewResponse, VIEW_REASONS } from '../repositories/recordingView';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIAGNOSTIC_CAPABILITIES as SERVER_CAPABILITIES,
  DIAGNOSTIC_EVIDENCE as SERVER_EVIDENCE,
  DIAGNOSTIC_NOTES as SERVER_NOTES,
  DIAGNOSTIC_REASONS,
  DIAGNOSTIC_STATUSES as SERVER_STATUSES,
  handleDataDiagnostics,
} from '../../supabase/functions/_shared/dataDiagnostics.ts';
import { FILE_CATEGORIES } from '../../supabase/functions/_shared/fileCategories.ts';
import { handleDiscoverRecordings } from '../../supabase/functions/_shared/discovery.ts';
import { SCOPE_FAILURE_REASONS } from '../../supabase/functions/_shared/integrationScope.ts';
import { RECORDING_ISSUES } from '../../supabase/functions/_shared/recordingReader.ts';
import { ACQUISITION_REASONS } from '../../supabase/functions/_shared/acquisitionAccess.ts';
import { acquisitionUrl } from '../../supabase/functions/_shared/acquisitionEndpoints.ts';
import { handleEnrichmentImport } from '../../supabase/functions/_shared/enrichmentImport.ts';
import { ASSET_ISSUES as SERVER_ASSET_ISSUES, handleRecordingAssets, MAX_ASSET_RECORDINGS as SERVER_MAX_ASSETS } from '../../supabase/functions/_shared/recordingAssets.ts';
import { handleRecordingImport } from '../../supabase/functions/_shared/recordingImport.ts';
import { handleSceneVideoCopy, SCENE_VIDEO_REASONS } from '../../supabase/functions/_shared/sceneVideoCopy.ts';
import { SCENE_VIDEO_STORE_REASONS } from '../../supabase/functions/_shared/sceneVideoStore.ts';
import { handleSyncRecordings } from '../../supabase/functions/_shared/synchronization.ts';
import {
  FakeUpstream,
  hang,
  PROJECT_ID,
  WORKSPACE_ID,
  functionRequest,
  pupilEnvelope,
  pupilError,
  projectResult,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  USERS,
  WEARER_IDS,
  wearerResult,
  type DbRow,
} from '../../supabase/functions/_tests/fakeUpstream.ts';
import type { DiscoveryProgress, StudyDataset } from '../models';
import {
  ACQUISITION_SERVICE_REASONS,
  ASSET_ISSUES,
  createArchiveInvoker,
  MAX_ASSET_RECORDINGS,
  parseAssetsBody,
  parseEnrichmentListBody,
  PUPIL_ASSETS_FUNCTION,
  PUPIL_ENRICHMENT_FUNCTION,
  PUPIL_IMPORT_FUNCTION,
  DIAGNOSTIC_CAPABILITIES,
  DIAGNOSTIC_EVIDENCE,
  DIAGNOSTIC_FILE_CATEGORIES,
  DIAGNOSTIC_NOTES,
  DIAGNOSTIC_STATUSES,
  DISCOVERY_ISSUES,
  EdgeFunctionPupilCloudGateway,
  PUPIL_DIAGNOSTICS_FUNCTION,
  PUPIL_DISCOVER_FUNCTION,
  PUPIL_SYNC_FUNCTION,
  PupilCloudError,
  SERVICE_REASONS,
  toPupilServiceReason,
  type EdgeFunctionInvoker,
} from '../repositories';
import {
  buildOnboardingPlan,
  buildSyncBatches,
  EMPTY_ONBOARDING_DECISIONS,
  selectAllSafe,
} from '../services/pupilCloudSync';
import { COPY_REASONS, readCopyReport } from '../repositories/sceneVideoCopy';
import { runServerSync } from '../services/recordingSyncRun';
import { toPupilCloudFailure } from '../repositories';
import { buildStoredZip } from '../services/zipWriter';
import { readZipDirectory } from '../services/zipArchive';
import { caregiver, child, conditionsFor, datasetOf, session } from './fixtures';

/*
 * חוזה בין הממשק לשתי הפונקציות: הממשק קורא את התשובות של הפונקציות עצמן
 * (`handleDiscoverRecordings`, `handleSyncRecordings`) מול Supabase ו-Pupil Cloud
 * מדומים. אין פנייה לרשת; כל המזהים בדויים.
 */

const NOW = new Date('2026-12-18T10:00:00.000Z');

function rid(n: number): string {
  return `44444444-4444-4444-8444-${n.toString().padStart(12, '0')}`;
}
function uuid(prefix: string, n: number): string {
  return `${prefix.repeat(8)}-${prefix.repeat(4)}-4${prefix.repeat(3)}-8${prefix.repeat(3)}-${n.toString().padStart(12, '0')}`;
}

const CHILD_0123 = uuid('c', 1);
const SESSION_0123 = uuid('5', 1);

let upstream: FakeUpstream;
let env = settingsEnv();
let jwt: string = USERS.researcher.jwt;
let idCounter = 0;

function setProject(entries: [string, string, Record<string, unknown>][]) {
  upstream.recordings.clear();
  for (const [id, wearer, overrides] of entries) {
    upstream.recordings.set(id, recordingResult(id, wearer, overrides));
  }
  upstream.project = () => pupilEnvelope(projectResult({ recording_ids: entries.map(([id]) => id) }));
}

beforeEach(() => {
  upstream = new FakeUpstream();
  env = settingsEnv();
  jwt = USERS.researcher.jwt;
  idCounter = 0;
  upstream.wearers.set(WEARER_IDS.w8775, wearerResult(WEARER_IDS.w8775, '8775'));
  upstream.wearers.set(WEARER_IDS.w0123, wearerResult(WEARER_IDS.w0123, '0123'));
  upstream.wearers.set(WEARER_IDS.w9558a, wearerResult(WEARER_IDS.w9558a, '9558a'));
  upstream.wearers.set(WEARER_IDS.w9558b, wearerResult(WEARER_IDS.w9558b, '9558b'));
  setProject([
    [rid(1), WEARER_IDS.w8775, { recorded_at: '2026-03-10T08:15:30Z', duration_ns: 61_500_000_000 }],
    [rid(2), WEARER_IDS.w8775, { recorded_at: '2026-03-10T08:17:30Z' }],
    [rid(3), WEARER_IDS.w0123, { recorded_at: '2026-03-11T07:00:00Z' }],
    [rid(4), WEARER_IDS.w9558a, { recorded_at: '2026-03-12T07:00:00Z' }],
    [rid(5), WEARER_IDS.w9558b, { recorded_at: '2026-03-12T07:30:00Z' }],
  ]);
  const participant: DbRow = {
    id: CHILD_0123,
    study_id: STUDY_ID,
    role: 'child',
    participant_code: '0123',
    dyad_code: 'RL-D-001',
    archived_at: null,
  };
  upstream.db.participants.push(participant, {
    id: uuid('c', 2),
    study_id: STUDY_ID,
    role: 'caregiver',
    participant_code: null,
    dyad_code: 'RL-D-001',
    archived_at: null,
  });
  upstream.db.sessions.push({
    id: SESSION_0123,
    study_id: STUDY_ID,
    participant_id: CHILD_0123,
    experiment_date: '2026-03-11',
    sequence_number: 1,
    archived_at: null,
  });
});

/** תשובות של Pupil Cloud לכתובות המשיכה, לפי הכתובת המלאה. */
const answers = new Map<string, (init: RequestInit) => Response | Promise<Response>>();
const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
  const recorded = await upstream.fetch(url, init);
  return answers.get(url)?.(init) ?? recorded;
};

/** קורא לפונקציה עצמה, כפי ש-`functions.invoke` היה מחזיר את התשובה. */
const invoke: EdgeFunctionInvoker = async (name, body) => {
  const request = functionRequest(name, { jwt, body });
  const common = { env, fetchFn: upstream.fetch, now: () => NOW, supabaseTimeoutMs: 40, pupilTimeoutMs: 40 };
  const response =
    name === PUPIL_DISCOVER_FUNCTION
      ? await handleDiscoverRecordings(request, common)
      : name === PUPIL_SYNC_FUNCTION
        ? await handleSyncRecordings(request, {
            ...common,
            saveTimeoutMs: 40,
            newId: () => {
              idCounter += 1;
              return uuid('9', idCounter);
            },
          })
        : name === PUPIL_DIAGNOSTICS_FUNCTION
          ? await handleDataDiagnostics(request, common)
          : name === PUPIL_ASSETS_FUNCTION
            ? await handleRecordingAssets(request, { ...common, fetchFn })
            : name === PUPIL_ENRICHMENT_FUNCTION
              ? await handleEnrichmentImport(request, { ...common, fetchFn })
              : new Response(null, { status: 404 });
  const text = await response.text();
  return { kind: 'response', status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
};

function gateway(): EdgeFunctionPupilCloudGateway {
  return new EdgeFunctionPupilCloudGateway(invoke, STUDY_ID, () => NOW.toISOString());
}

/** אותו מחקר בממשק: הנבדק/ת 0123 ומפגש ב-11 במרץ. */
function frontendStudy(): StudyDataset {
  return datasetOf({
    participants: [
      child(CHILD_0123, { code: '0123', dyadId: 'RL-D-001' }),
      caregiver(uuid('c', 2), { dyadId: 'RL-D-001' }),
    ],
    sessions: [session(SESSION_0123, CHILD_0123, { experimentDate: '2026-03-11' })],
    conditions: conditionsFor(SESSION_0123, 'A'),
  });
}

describe('code lists', () => {
  it('reads every recording issue and reason code the functions can return', () => {
    expect([...DISCOVERY_ISSUES]).toEqual([...RECORDING_ISSUES]);
    const serverReasons = [
      ...SCOPE_FAILURE_REASONS,
      'invalid_request',
      'recording_refused',
      ...DIAGNOSTIC_REASONS.filter((reason) => reason !== 'invalid_request'),
      'metadata_unavailable',
      'migration_missing',
      'study_data_unavailable',
      'concurrent_change',
      'save_rejected',
      'save_outcome_unknown',
    ];
    expect([...SERVICE_REASONS].sort()).toEqual(serverReasons.sort());
  });
});

describe('data diagnostic through the function', () => {
  it('shares every code list with the function', () => {
    expect([...DIAGNOSTIC_CAPABILITIES]).toEqual([...SERVER_CAPABILITIES]);
    expect([...DIAGNOSTIC_STATUSES]).toEqual([...SERVER_STATUSES]);
    expect([...DIAGNOSTIC_EVIDENCE]).toEqual([...SERVER_EVIDENCE]);
    expect([...DIAGNOSTIC_NOTES]).toEqual([...SERVER_NOTES]);
    expect([...DIAGNOSTIC_FILE_CATEGORIES]).toEqual([...FILE_CATEGORIES]);
  });

  it('reads the report of the function itself; a missing address is not "no data"', async () => {
    jwt = USERS.admin.jwt;
    const report = await gateway().diagnoseRecording({
      recordingId: rid(1),
      enrichmentId: uuid('e', 1),
      includeExampleEndpoints: true,
    });
    expect(report).toMatchObject({ complete: true, stopReason: null, enrichmentIds: null });
    expect(report.items.find((item) => item.capability === 'raw_fixations')).toMatchObject({
      status: 'not_verified',
      note: 'manifest_unavailable',
    });
    expect(report.items.some((item) => item.status === 'unavailable')).toBe(false);
  });

  it('refuses a researcher and a recording outside the project', async () => {
    const request = { recordingId: rid(1), enrichmentId: null, includeExampleEndpoints: false };
    await expect(gateway().diagnoseRecording(request)).rejects.toMatchObject({ reason: 'unauthorized', detail: 'not_admin' });
    jwt = USERS.admin.jwt;
    await expect(gateway().diagnoseRecording({ ...request, recordingId: rid(99) })).rejects.toMatchObject({
      reason: 'refused',
      detail: 'recording_not_in_project',
    });
  });
});

describe('data acquisition through the functions (Phase 18D)', () => {
  const target = { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID };
  const ENRICHMENT = uuid('e', 1);
  const archive = buildStoredZip([{ path: 'recording/fixations.csv', data: new Uint8Array(3000).fill(65) }]);
  const timeseriesUrl = acquisitionUrl(target, { kind: 'timeseries_export', recordingId: rid(1) });
  const enrichmentsUrl = acquisitionUrl(target, { kind: 'enrichment_list' });
  const zip = () => new Response(archive, { headers: { 'content-length': String(archive.byteLength) } });

  /** אותה קריאת `fetch` כמו בדפדפן, אל ה-handler עצמו במקום אל הרשת. */
  function liveGateway() {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const name = url.slice('https://ref.supabase.co/functions/v1/'.length);
      const request = new Request(url, init);
      const deps = { env, fetchFn, now: () => NOW, supabaseTimeoutMs: 40, pupilTimeoutMs: 40, openTimeoutMs: 40, totalTimeoutMs: 200 };
      if (name === PUPIL_IMPORT_FUNCTION) return handleRecordingImport(request, deps);
      return name === PUPIL_ENRICHMENT_FUNCTION ? handleEnrichmentImport(request, deps) : new Response(null, { status: 404 });
    });
    const config = { url: 'https://ref.supabase.co', publishableKey: 'sb_publishable_synthetic' };
    return new EdgeFunctionPupilCloudGateway(
      invoke,
      STUDY_ID,
      () => NOW.toISOString(),
      createArchiveInvoker(config, () => Promise.resolve(jwt === '' ? null : jwt)),
    );
  }

  beforeEach(() => {
    answers.clear();
    env = settingsEnv({ PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED: 'true' });
    const study = upstream.studies.get(STUDY_ID);
    if (study) Object.assign(study, { enrichment_storage_enabled: true, eye_tracking_storage_enabled: true });
    upstream.db.recordings.push({ id: 'r1', study_id: STUDY_ID, pupil_cloud_recording_id: rid(1), archived_at: null });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shares every code list and limit with the functions', () => {
    expect([...ACQUISITION_SERVICE_REASONS].sort()).toEqual([...new Set([...SCOPE_FAILURE_REASONS, ...ACQUISITION_REASONS])].sort());
    expect([...ASSET_ISSUES]).toEqual([...SERVER_ASSET_ISSUES]);
    expect(MAX_ASSET_RECORDINGS).toBe(SERVER_MAX_ASSETS);
  });

  it('reads what is offered; an unread file list stays unknown', async () => {
    answers.set(acquisitionUrl(target, { kind: 'recording_files', recordingId: rid(1) }), () =>
      pupilEnvelope([{ name: 'fixations ps1.raw', size_bytes: 12 }]),
    );
    const report = await gateway().checkRecordingAssets([rid(1), rid(2), rid(99)]);
    expect(report).toMatchObject({ complete: true, enrichmentAccess: true });
    expect(report.recordings).toMatchObject([
      { recordingId: rid(1), issue: null, files: [{ category: 'fixations', count: 1, bytes: 12 }], eventCount: null },
      { recordingId: rid(2), issue: null, files: null },
      { recordingId: rid(99), issue: 'recording_not_in_project' },
    ]);
  });

  it('refuses an answer about other recordings, unknown codes or a partial answer without a reason', () => {
    const ok = {
      state: 'ok',
      reason: null,
      enrichmentAccess: false,
      retryAfterSeconds: null,
      checkedAt: NOW.toISOString(),
      recordings: [{ recordingId: rid(1), issue: null, processing: null, availability: null, files: null, eventCount: null }],
    };
    expect(parseAssetsBody(ok, [rid(1)])?.kind).toBe('report');
    expect(parseAssetsBody(ok, [rid(2)])).toBeNull();
    expect(parseAssetsBody({ ...ok, state: 'partial' }, [rid(1)])).toBeNull();
    expect(parseAssetsBody({ ...ok, recordings: [{ ...ok.recordings[0], issue: 'free text' }] }, [rid(1)])).toBeNull();
    const list = { state: 'ok', reason: null, total: 1, checkedAt: NOW.toISOString() };
    const entry = { enrichmentId: ENRICHMENT, name: 'a', reportedType: null, reportedStatus: null };
    expect(parseEnrichmentListBody({ ...list, enrichments: [entry] })?.kind).toBe('list');
    expect(parseEnrichmentListBody({ ...list, enrichments: [{ ...entry, reportedStatus: '<b>' }] })).toBeNull();
    expect(parseEnrichmentListBody({ ...list, enrichments: null })).toBeNull();
  });

  it('downloads the archive unchanged, with progress', async () => {
    answers.set(timeseriesUrl, zip);
    const onProgress = vi.fn();
    const bytes = await liveGateway().downloadRecordingData(rid(1), { onProgress });
    expect(bytes).toEqual(archive);
    expect(readZipDirectory(bytes)).toMatchObject({ ok: true });
    expect(onProgress).toHaveBeenLastCalledWith({ received: archive.byteLength, total: archive.byteLength });
  });

  it('reports a refusal, an interrupted transfer, a rate limit and an expired session by code', async () => {
    const live = liveGateway();
    await expect(live.downloadRecordingData(rid(2))).rejects.toMatchObject({ reason: 'refused', detail: 'recording_not_in_study' });
    answers.set(timeseriesUrl, () => pupilError(429, { 'retry-after': '20' }));
    await expect(live.downloadRecordingData(rid(1))).rejects.toMatchObject({ detail: 'rate_limited', retryAfterSeconds: 20 });
    answers.set(timeseriesUrl, hang);
    await expect(live.downloadRecordingData(rid(1))).rejects.toMatchObject({ detail: 'upstream_timeout' });
    // חצי מהארכיון, ואז ניתוק: אין קובץ חלקי.
    answers.set(timeseriesUrl, () => {
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) controller.error(new Error('reset'));
            else controller.enqueue(archive.slice(0, 1500));
            sent = true;
          },
        }),
      );
    });
    await expect(live.downloadRecordingData(rid(1))).rejects.toMatchObject({ detail: 'transfer_interrupted' });
    jwt = '';
    await expect(live.downloadRecordingData(rid(1))).rejects.toMatchObject({ reason: 'unauthorized', detail: 'not_authenticated' });
  });

  it('stops when the download is cancelled', async () => {
    answers.set(timeseriesUrl, hang);
    const controller = new AbortController();
    const download = liveGateway().downloadRecordingData(rid(1), { signal: controller.signal });
    controller.abort();
    await expect(download).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('lists and exports enrichments only while the experimental switch is on', async () => {
    answers.set(enrichmentsUrl, () => pupilEnvelope([{ id: ENRICHMENT, name: 'ספר א' }]));
    answers.set(acquisitionUrl(target, { kind: 'enrichment_export', enrichmentId: ENRICHMENT }), zip);
    const live = liveGateway();
    expect(await live.listEnrichments()).toMatchObject({ total: 1, enrichments: [{ enrichmentId: ENRICHMENT, name: 'ספר א', reportedStatus: null }] });
    expect(await live.downloadEnrichment(ENRICHMENT)).toEqual(archive);
    env = settingsEnv();
    const refusal = { reason: 'not_configured', detail: 'experimental_disabled' };
    await expect(live.listEnrichments()).rejects.toMatchObject(refusal);
    await expect(live.downloadEnrichment(ENRICHMENT)).rejects.toMatchObject(refusal);
  });
});

describe('discovery through the functions', () => {
  it('reads the normalised metadata of every project recording', async () => {
    const onProgress = vi.fn<(progress: DiscoveryProgress) => void>();
    const result = await gateway().discoverRecordings({ onProgress });
    expect(result).toMatchObject({ projectRecordingCount: 5, complete: true, stopReason: null });
    expect(result.recordings.map((item) => [item.participantCode, item.localDate, item.localTime])).toEqual([
      ['8775', '2026-03-10', '10:15:30'],
      ['8775', '2026-03-10', '10:17:30'],
      ['0123', '2026-03-11', '09:00:00'],
      ['9558a', '2026-03-12', '09:00:00'],
      ['9558b', '2026-03-12', '09:30:00'],
    ]);
    expect(result.recordings[0]?.durationSeconds).toBe(61.5);
    expect(onProgress).toHaveBeenLastCalledWith({ processed: 5, total: 5 });
  });

  it('reads more than one batch and reports the progress of each', async () => {
    const entries: [string, string, Record<string, unknown>][] = Array.from({ length: 45 }, (_, index) => [
      rid(index + 1),
      WEARER_IDS.w8775,
      {},
    ]);
    setProject(entries);
    const onProgress = vi.fn<(progress: DiscoveryProgress) => void>();
    const result = await gateway().discoverRecordings({ onProgress });
    expect(result).toMatchObject({ projectRecordingCount: 45, complete: true });
    expect(result.recordings).toHaveLength(45);
    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
      { processed: 0, total: null },
      { processed: 20, total: 45 },
      { processed: 40, total: 45 },
      { processed: 45, total: 45 },
    ]);
  });

  it('marks recordings whose detail failed, without failing the discovery', async () => {
    upstream.recordingResponders.set(rid(2), () => pupilError(500));
    const result = await gateway().discoverRecordings();
    expect(result.complete).toBe(true);
    expect(result.recordings.find((item) => item.cloudId === rid(2))).toMatchObject({
      retrieval: 'failed',
      participantCode: null,
    });
  });

  it('reports an empty project as empty', async () => {
    setProject([]);
    expect(await gateway().discoverRecordings()).toMatchObject({
      projectRecordingCount: 0,
      recordings: [],
      complete: true,
    });
  });

  it.each([
    ['disabled integration', () => { env = settingsEnv({ PUPIL_INTEGRATION_ENABLED: 'false' }); }, 'integration_disabled'],
    ['incorrect workspace', () => { env = settingsEnv({ PUPIL_WORKSPACE_ID: uuid('3', 1) }); }, null],
    ['incorrect project', () => { env = settingsEnv({ PUPIL_PROJECT_ID: uuid('6', 1) }); }, null],
    ['viewer', () => { jwt = USERS.viewer.jwt; }, 'not_writer'],
    ['outsider', () => { jwt = USERS.outsider.jwt; }, 'not_member'],
    ['another study', () => { env = settingsEnv({ PUPIL_AUTHORIZED_STUDY_ID: uuid('7', 1) }); }, 'wrong_study'],
  ])('fails, without a partial result, for a %s', async (_label, arrange, reason) => {
    arrange();
    const error: unknown = await gateway().discoverRecordings().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(PupilCloudError);
    if (reason !== null) expect(toPupilServiceReason(error)).toBe(reason);
  });
});

describe('synchronisation through the functions', () => {
  async function selectAll(dataset: StudyDataset) {
    const discovery = await gateway().discoverRecordings();
    const initial = buildOnboardingPlan(dataset, discovery, EMPTY_ONBOARDING_DECISIONS);
    const decisions = selectAllSafe(initial, EMPTY_ONBOARDING_DECISIONS);
    return buildOnboardingPlan(dataset, discovery, decisions);
  }

  function run(dataset: StudyDataset, plan: Awaited<ReturnType<typeof selectAll>>) {
    const live = gateway();
    return runServerSync(buildSyncBatches(dataset, plan), {
      synchronize: (request) => live.synchronize(request),
      describeError: (error) => ({ failure: toPupilCloudFailure(error), reason: toPupilServiceReason(error) }),
    });
  }

  it('creates the approved participants, sessions and unclassified references, and is idempotent', async () => {
    const dataset = frontendStudy();
    const plan = await selectAll(dataset);
    expect(plan.selection).toEqual({ recordings: 5, participants: 3, sessions: 3, manual: 0 });

    const report = await run(dataset, plan);
    expect(report).toMatchObject({
      status: 'completed',
      created: { participants: 3, sessions: 3, recordings: 5 },
      refused: [],
      notSaved: 0,
    });
    expect(upstream.db.participants.filter((row) => row.role === 'child').map((row) => row.participant_code)).toEqual([
      '0123',
      '8775',
      '9558a',
      '9558b',
    ]);
    expect(upstream.db.recordings.map((row) => row.condition_id ?? null)).toEqual([null, null, null, null, null]);

    // אותה בחירה שוב: דבר אינו נוצר פעמיים.
    const again = await run(dataset, plan);
    expect(again).toMatchObject({ status: 'completed', created: { participants: 0, sessions: 0, recordings: 0 } });
    expect(again.alreadySynced).toBe(5);
    expect(upstream.db.recordings).toHaveLength(5);
  });

  it('refuses the whole request when the local data is out of date (a dyad number already used)', async () => {
    const dataset = datasetOf({
      participants: [child(CHILD_0123, { code: '0123', dyadId: 'RL-D-009' })],
      sessions: [session(SESSION_0123, CHILD_0123, { experimentDate: '2026-03-11' })],
    });
    upstream.db.participants.push({
      id: uuid('c', 3),
      study_id: STUDY_ID,
      role: 'child',
      participant_code: '7777',
      dyad_code: 'RL-D-010',
      archived_at: null,
    });
    const report = await run(dataset, await selectAll(dataset));
    expect(report.status).toBe('stopped');
    expect(report.created).toEqual({ participants: 0, sessions: 0, recordings: 0 });
    expect(upstream.db.recordings).toHaveLength(0);
  });

  it('refuses to import into a synthetic study before any Pupil Cloud request', async () => {
    const dataset = frontendStudy();
    const plan = await selectAll(dataset);
    const study = upstream.studies.get(STUDY_ID);
    if (study) upstream.studies.set(STUDY_ID, { ...study, data_origin: 'synthetic' });
    const before = upstream.requests.length;
    const report = await run(dataset, plan);
    expect(report).toMatchObject({ status: 'stopped', stopReason: 'synthetic_study', notSaved: 5 });
    expect(upstream.db.recordings).toHaveLength(0);
    expect(
      upstream.requests.slice(before).some((entry) => entry.url.includes('pupil-labs')),
    ).toBe(false);
  });
});

describe('watching a recording without a copy (Phase 19B)', () => {
  it('knows every reason the server can answer', () => {
    const server = [...SCOPE_FAILURE_REASONS, ...ACQUISITION_REASONS, ...SCENE_VIDEO_REASONS, ...RECORDING_VIEW_REASONS];
    expect(server.filter((reason) => !VIEW_REASONS.some((known) => known === reason))).toEqual([]);
  });

  it('reads the refusal of the real handler', async () => {
    const recordingId = '00000000-0000-4000-8000-0000000000a1';
    const request = functionRequest('pupil-view-recording', { jwt: USERS.researcher.jwt, body: { studyId: STUDY_ID, recordingId } });
    const upstream = new FakeUpstream();
    const response = await handleRecordingView(request, {
      env: settingsEnv({}),
      fetchFn: upstream.fetch,
      now: () => new Date('2026-12-26T10:00:00Z'),
    });
    await expect(readViewResponse(response, recordingId, () => undefined)).rejects.toMatchObject({ reason: 'video_view_disabled' });
    expect(upstream.pupilRequests.some((entry) => entry.url.includes('raw-data-export'))).toBe(false);
  });
});

describe('copying a scene video (Phase 18F)', () => {
  it('knows every reason the server can answer', () => {
    const server = [...SCOPE_FAILURE_REASONS, ...ACQUISITION_REASONS, ...SCENE_VIDEO_STORE_REASONS, ...SCENE_VIDEO_REASONS];
    expect(server.filter((reason) => !COPY_REASONS.some((known) => known === reason))).toEqual([]);
  });

  it('reads the refusal of the real handler', async () => {
    const request = functionRequest('pupil-copy-scene-video', {
      jwt: USERS.researcher.jwt,
      body: { studyId: STUDY_ID, recordingId: '00000000-0000-4000-8000-0000000000a1' },
    });
    const upstream = new FakeUpstream();
    const response = await handleSceneVideoCopy(request, {
      env: settingsEnv({}),
      fetchFn: upstream.fetch,
      now: () => new Date('2026-12-25T10:00:00Z'),
      newId: () => '00000000-0000-4000-8000-0000000000a2',
    });
    await expect(readCopyReport(response, () => undefined)).rejects.toMatchObject({ reason: 'video_copy_disabled' });
    expect(upstream.pupilRequests.some((entry) => entry.url.includes('raw-data-export'))).toBe(false);
  });
});
