// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIAGNOSTIC_CAPABILITIES as SERVER_CAPABILITIES,
  DIAGNOSTIC_EVIDENCE as SERVER_EVIDENCE,
  DIAGNOSTIC_NOTES as SERVER_NOTES,
  DIAGNOSTIC_REASONS,
  DIAGNOSTIC_STATUSES as SERVER_STATUSES,
  FILE_CATEGORIES,
  handleDataDiagnostics,
} from '../../supabase/functions/_shared/dataDiagnostics.ts';
import { handleDiscoverRecordings } from '../../supabase/functions/_shared/discovery.ts';
import { SCOPE_FAILURE_REASONS } from '../../supabase/functions/_shared/integrationScope.ts';
import { RECORDING_ISSUES } from '../../supabase/functions/_shared/recordingReader.ts';
import { handleSyncRecordings } from '../../supabase/functions/_shared/synchronization.ts';
import {
  FakeUpstream,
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
import { runServerSync } from '../services/recordingSyncRun';
import { toPupilCloudFailure } from '../repositories';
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
