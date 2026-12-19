// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvReader } from '../_shared/pupilSettings.ts';
import {
  handleSyncRecordings,
  MAX_SYNC_RECORDINGS,
  parseSyncRequest,
  type SyncResult,
} from '../_shared/synchronization.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_STUDY_ID,
  projectResult,
  PUBLISHABLE_KEY,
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
  type DbRow,
} from './fakeUpstream.ts';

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
let idCounter = 0;
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  idCounter = 0;
  upstream = new FakeUpstream();
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    consoleSpies.push(vi.spyOn(console, method));
  }
  upstream.wearers.set(WEARER_IDS.w8775, wearerResult(WEARER_IDS.w8775, '8775'));
  upstream.wearers.set(WEARER_IDS.w0123, wearerResult(WEARER_IDS.w0123, '0123'));
  upstream.wearers.set(WEARER_IDS.w9558a, wearerResult(WEARER_IDS.w9558a, '9558a'));
  upstream.wearers.set(WEARER_IDS.w9558b, wearerResult(WEARER_IDS.w9558b, '9558b'));
  const recordings: [string, string, Record<string, unknown>][] = [
    // 8775: two recordings on 10 March (local), no participant in the study yet.
    [rid(1), WEARER_IDS.w8775, { recorded_at: '2026-03-10T08:15:30Z' }],
    [rid(2), WEARER_IDS.w8775, { recorded_at: '2026-03-10T08:40:00Z', duration_ns: 61_250_000_000 }],
    // 0123: an existing participant with a session on 11 March.
    [rid(3), WEARER_IDS.w0123, { recorded_at: '2026-03-11T07:00:00Z' }],
    // Twins.
    [rid(4), WEARER_IDS.w9558a, { recorded_at: '2026-03-12T07:00:00Z' }],
    [rid(5), WEARER_IDS.w9558b, { recorded_at: '2026-03-12T07:30:00Z' }],
  ];
  for (const [id, wearer, overrides] of recordings) {
    upstream.recordings.set(id, recordingResult(id, wearer, overrides));
  }
  upstream.project = () => pupilEnvelope(projectResult({ recording_ids: recordings.map(([id]) => id) }));
  upstream.db.participants.push(
    participantRow(CHILD_0123, '0123', 'RL-D-001'),
    { id: uuid('c', 2), study_id: STUDY_ID, role: 'caregiver', participant_code: null, dyad_code: 'RL-D-001', archived_at: null },
  );
  upstream.db.sessions.push(sessionRow(SESSION_0123, CHILD_0123, '2026-03-11', 1));
});

afterEach(() => {
  for (const spy of consoleSpies.splice(0)) expect(spy).not.toHaveBeenCalled();
});

function participantRow(id: string, code: string, dyad: string, extra: Partial<DbRow> = {}): DbRow {
  return { id, study_id: STUDY_ID, role: 'child', participant_code: code, dyad_code: dyad, archived_at: null, ...extra };
}
function sessionRow(id: string, child: string, date: string | null, sequence: number, extra: Partial<DbRow> = {}): DbRow {
  return { id, study_id: STUDY_ID, participant_id: child, experiment_date: date, sequence_number: sequence, archived_at: null, ...extra };
}

/** New participant 8775 with one new session on 10 March and both recordings. */
function newParticipantRequest(overrides: Record<string, unknown> = {}) {
  return {
    studyId: STUDY_ID,
    participants: [{ ref: 'p1', code: '8775', dyadCode: 'RL-D-002' }],
    sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-10' }],
    recordings: [
      { recordingId: rid(1), session: { ref: 's1' }, manual: false },
      { recordingId: rid(2), session: { ref: 's1' }, manual: false },
    ],
    ...overrides,
  };
}

async function sync(body: unknown, options: { env?: EnvReader; jwt?: string | null } = {}) {
  const response = await handleSyncRecordings(
    functionRequest('pupil-sync-recordings', {
      jwt: options.jwt === undefined ? USERS.researcher.jwt : options.jwt,
      body,
    }),
    {
      env: options.env ?? settingsEnv(),
      fetchFn: upstream.fetch,
      now: () => NOW,
      newId: () => {
        idCounter += 1;
        return uuid('9', idCounter);
      },
      supabaseTimeoutMs: 40,
      pupilTimeoutMs: 40,
      saveTimeoutMs: 40,
    },
  );
  const text = await response.text();
  return { status: response.status, text, result: JSON.parse(text) as SyncResult };
}

function expectNoLeak(text: string) {
  for (const value of [...UPSTREAM_ONLY_MARKERS, ...UNRELATED_MARKERS, PUBLISHABLE_KEY, ...ALL_JWTS]) {
    expect(text).not.toContain(value);
  }
}

describe('pupil-sync-recordings: creating references', () => {
  it('creates a new participant, a session on the local date and unclassified recordings in one save', async () => {
    const { status, result, text } = await sync(newParticipantRequest());
    expect(status).toBe(200);
    expect(result).toMatchObject({
      state: 'synchronized',
      reason: null,
      created: { participants: 1, sessions: 1, recordings: 2 },
    });
    expect(result.items.map((item) => item.outcome)).toEqual(['created', 'created']);
    expect(upstream.rpcCalls).toHaveLength(1);
    const [call] = upstream.rpcCalls;
    expect(call?.studyId).toBe(STUDY_ID);
    const operations = call?.operations ?? [];
    expect(operations.map((operation) => `${String(operation.entity)}:${String(operation.kind)}`)).toEqual([
      'participant:create',
      'participant:create',
      'session:create',
      'recording:create',
      'recording:create',
    ]);
    expect(operations[0]?.values).toEqual({
      role: 'child',
      participant_code: '8775',
      dyad_code: 'RL-D-002',
      family_code: null,
      sex: 'unknown',
      language_exposure: [],
      status: 'registered',
      registered_on: null,
    });
    expect(operations[2]?.values).toMatchObject({
      sequence_number: 1,
      status: 'completed',
      experiment_date: '2026-03-10',
      participation: 'unknown',
      age_months: null,
      assigned_order: null,
    });
    expect(operations[3]?.values).toEqual({
      session_id: operations[2]?.id,
      condition_id: null,
      pupil_cloud_recording_id: rid(1),
      recorded_at: '2026-03-10T08:15:30Z',
      duration_seconds: 95.5,
      availability: 'available',
      quality_review: 'not_reviewed',
      mapping_status: 'not_started',
      aoi_status: 'not_started',
      quality_flags: [],
    });
    expect(operations[4]?.values).toMatchObject({ duration_seconds: 61.25, condition_id: null });
    expectNoLeak(text);
  });

  it('links a recording to the existing session of an existing participant with a leading zero', async () => {
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: rid(3), session: { id: SESSION_0123 }, manual: false }],
    });
    expect(result).toMatchObject({ state: 'synchronized', created: { participants: 0, sessions: 0, recordings: 1 } });
    const operations = upstream.rpcCalls[0]?.operations ?? [];
    expect(operations).toHaveLength(1);
    expect(operations[0]?.values).toMatchObject({ session_id: SESSION_0123, condition_id: null });
  });

  it('keeps twins apart: 9558a and 9558b become two participants', async () => {
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [
        { ref: 'p1', code: '9558a', dyadCode: 'RL-D-002' },
        { ref: 'p2', code: '9558b', dyadCode: 'RL-D-003' },
      ],
      sessions: [
        { ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-12' },
        { ref: 's2', participant: { ref: 'p2' }, localDate: '2026-03-12' },
      ],
      recordings: [
        { recordingId: rid(4), session: { ref: 's1' }, manual: false },
        { recordingId: rid(5), session: { ref: 's2' }, manual: false },
      ],
    });
    expect(result.created).toEqual({ participants: 2, sessions: 2, recordings: 2 });
    expect(upstream.db.participants.filter((row) => row.role === 'child').map((row) => row.participant_code).sort()).toEqual([
      '0123',
      '9558a',
      '9558b',
    ]);
  });

  it('is idempotent: repeating the same request creates nothing and reports the recordings as synchronised', async () => {
    await sync(newParticipantRequest());
    const second = await sync(newParticipantRequest());
    expect(second.result.state).toBe('nothing_to_do');
    expect(second.result.items.map((item) => item.outcome)).toEqual(['already_synced', 'already_synced']);
    expect(upstream.rpcCalls).toHaveLength(1);
    expect(upstream.db.recordings).toHaveLength(2);
    expect(upstream.db.participants.filter((row) => row.participant_code === '8775')).toHaveLength(1);
  });

  it('reuses a participant and a session created in the meantime instead of creating them twice', async () => {
    await sync(newParticipantRequest({ recordings: [{ recordingId: rid(1), session: { ref: 's1' }, manual: false }] }));
    const { result } = await sync(newParticipantRequest());
    expect(result).toMatchObject({ state: 'synchronized', created: { participants: 0, sessions: 0, recordings: 1 } });
    expect(result.items.map((item) => item.outcome)).toEqual(['already_synced', 'created']);
    const sessions = upstream.db.sessions.filter((row) => row.experiment_date === '2026-03-10');
    expect(sessions).toHaveLength(1);
    expect(upstream.db.recordings.every((row) => row.session_id === sessions[0]?.id)).toBe(true);
  });

  it('numbers a new session after every existing one, archived sessions included', async () => {
    upstream.db.sessions.push(sessionRow(uuid('5', 2), CHILD_0123, '2026-01-01', 2, { archived_at: '2026-02-01T00:00:00Z' }));
    upstream.recordings.set(rid(3), recordingResult(rid(3), WEARER_IDS.w0123, { recorded_at: '2026-04-20T07:00:00Z' }));
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [{ ref: 's1', participant: { id: CHILD_0123 }, localDate: '2026-04-20' }],
      recordings: [{ recordingId: rid(3), session: { ref: 's1' }, manual: false }],
    });
    expect(result.state).toBe('synchronized');
    expect(upstream.rpcCalls[0]?.operations[0]?.values).toMatchObject({ sequence_number: 3, experiment_date: '2026-04-20' });
  });

  it('skips an archived reference instead of creating a second one', async () => {
    upstream.db.recordings.push({ id: uuid('e', 1), study_id: STUDY_ID, pupil_cloud_recording_id: rid(3).toUpperCase(), archived_at: '2026-05-01T00:00:00Z' });
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: rid(3), session: { id: SESSION_0123 }, manual: false }],
    });
    expect(result.state).toBe('nothing_to_do');
    expect(result.items[0]?.outcome).toBe('archived_reference');
  });

  it('never sends an update: existing classifications, flags, mapping and AOI work stay untouched', async () => {
    upstream.db.recordings.push({ id: uuid('e', 2), study_id: STUDY_ID, session_id: SESSION_0123, condition_id: uuid('d', 1), pupil_cloud_recording_id: rid(3), quality_flags: ['low_gaze_accuracy'], mapping_status: 'done', archived_at: null });
    await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: rid(3), session: { id: SESSION_0123 }, manual: false }],
    });
    await sync(newParticipantRequest());
    for (const call of upstream.rpcCalls) {
      for (const operation of call.operations) expect(operation.kind).toBe('create');
    }
    expect(upstream.db.recordings.find((row) => row.id === uuid('e', 2))).toMatchObject({ condition_id: uuid('d', 1), mapping_status: 'done' });
  });
});

describe('pupil-sync-recordings: refusals', () => {
  it('refuses a synthetic study before contacting Pupil Cloud or writing anything', async () => {
    const study = upstream.studies.get(STUDY_ID);
    if (study) study.data_origin = 'synthetic';
    const { status, result } = await sync(newParticipantRequest());
    expect(status).toBe(403);
    expect(result).toMatchObject({ state: 'refused', reason: 'synthetic_study' });
    expect(upstream.pupilRequests).toHaveLength(0);
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('refuses a study of imported (non-research) data', async () => {
    const study = upstream.studies.get(STUDY_ID);
    if (study) study.data_origin = 'imported';
    const { result } = await sync(newParticipantRequest());
    expect(result).toMatchObject({ state: 'refused', reason: 'study_not_authorized' });
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('refuses a participant code that does not match the wearer name of the recordings', async () => {
    const { result } = await sync(newParticipantRequest({ participants: [{ ref: 'p1', code: '9999', dyadCode: 'RL-D-002' }] }));
    expect(result).toMatchObject({ state: 'refused', reason: 'recording_refused' });
    expect(result.items.map((item) => item.issue)).toEqual(['participant_mismatch', 'participant_mismatch']);
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('refuses a session date that is not the local date of the recordings', async () => {
    const { result } = await sync(newParticipantRequest({ sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-09' }] }));
    expect(result.items.map((item) => item.issue)).toEqual(['date_mismatch', 'date_mismatch']);
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('does not match codes that differ by leading zeros or letter case, unless a person decided so', async () => {
    upstream.wearers.set(WEARER_IDS.w0123, wearerResult(WEARER_IDS.w0123, '123'));
    const body = (manual: boolean) => ({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: rid(3), session: { id: SESSION_0123 }, manual }],
    });
    const automatic = await sync(body(false));
    expect(automatic.result.items[0]?.issue).toBe('participant_mismatch');
    const manual = await sync(body(true));
    expect(manual.result.state).toBe('synchronized');
  });

  it('never creates a participant under a code other than the wearer name, even when marked manual', async () => {
    const { result } = await sync({
      ...newParticipantRequest({ participants: [{ ref: 'p1', code: '08775', dyadCode: 'RL-D-002' }] }),
      recordings: [{ recordingId: rid(1), session: { ref: 's1' }, manual: true }],
    });
    expect(result.items[0]?.issue).toBe('participant_mismatch');
  });

  it('requires a manual decision when a participant has several sessions on the date', async () => {
    upstream.db.sessions.push(sessionRow(uuid('5', 3), CHILD_0123, '2026-03-11', 2));
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [{ ref: 's1', participant: { id: CHILD_0123 }, localDate: '2026-03-11' }],
      recordings: [{ recordingId: rid(3), session: { ref: 's1' }, manual: false }],
    });
    expect(result.items[0]?.issue).toBe('session_ambiguous');
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('refuses a missing or archived session', async () => {
    upstream.db.sessions.push(sessionRow(uuid('5', 4), CHILD_0123, '2026-03-11', 2, { archived_at: '2026-04-01T00:00:00Z' }));
    for (const sessionId of [uuid('5', 9), uuid('5', 4)]) {
      const { result } = await sync({
        studyId: STUDY_ID,
        participants: [],
        sessions: [],
        recordings: [{ recordingId: rid(3), session: { id: sessionId }, manual: true }],
      });
      expect(result.items[0]?.issue).toBe('session_not_found');
    }
  });

  it('refuses a code held by an archived participant', async () => {
    upstream.db.participants.push(participantRow(uuid('c', 3), '8775', 'RL-D-009', { archived_at: '2026-01-01T00:00:00Z' }));
    const { result } = await sync(newParticipantRequest());
    expect(result.items.map((item) => item.issue)).toEqual(['participant_archived', 'participant_archived']);
  });

  it('refuses a recording the project does not list, without requesting it', async () => {
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: UNRELATED_RECORDING_ID, session: { id: SESSION_0123 }, manual: true }],
    });
    expect(result.items[0]).toMatchObject({ outcome: 'refused', issue: 'recording_not_in_project' });
    expect(upstream.pupilRequests.some((request) => request.url.includes(UNRELATED_RECORDING_ID))).toBe(false);
  });

  it('refuses a recording in the Pupil Cloud trash', async () => {
    upstream.recordings.set(rid(3), recordingResult(rid(3), WEARER_IDS.w0123, { recorded_at: '2026-03-11T07:00:00Z', trashed_at: '2026-04-01T00:00:00Z' }));
    const { result } = await sync({
      studyId: STUDY_ID,
      participants: [],
      sessions: [],
      recordings: [{ recordingId: rid(3), session: { id: SESSION_0123 }, manual: false }],
    });
    expect(result.items[0]?.issue).toBe('recording_trashed');
  });

  it('saves nothing when metadata cannot be read, and reports a rate limit with its delay', async () => {
    upstream.recordingResponders.set(rid(2), () => pupilError(404));
    const missing = await sync(newParticipantRequest());
    expect(missing.result).toMatchObject({ state: 'refused', reason: 'metadata_unavailable' });
    expect(missing.result.items.map((item) => item.issue)).toEqual([null, 'recording_not_found']);
    upstream.recordingResponders.set(rid(2), () => pupilError(429, { 'retry-after': '12' }));
    const limited = await sync(newParticipantRequest());
    expect(limited.result).toMatchObject({ state: 'error', reason: 'rate_limited', retryAfterSeconds: 12 });
    upstream.recordingResponders.set(rid(2), hang);
    const timedOut = await sync(newParticipantRequest());
    expect(timedOut.result.items[1]?.issue).toBe('fetch_timeout');
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('reports a concurrent synchronisation as a conflict and saves nothing', async () => {
    upstream.rpc = () => new Response(JSON.stringify({ code: '23505', message: 'duplicate key value' }), { status: 409 });
    const { status, result, text } = await sync(newParticipantRequest());
    expect(status).toBe(409);
    expect(result).toMatchObject({ state: 'conflict', reason: 'concurrent_change' });
    expect(result.items.map((item) => item.outcome)).toEqual(['not_saved', 'not_saved']);
    expect(text).not.toContain('duplicate key');
  });

  it('handles two synchronisations of the same recordings: the second finds them saved', async () => {
    const [first, second] = await Promise.all([sync(newParticipantRequest()), sync(newParticipantRequest())]);
    const states = [first.result.state, second.result.state].sort();
    // Either the second request already saw the first one's rows, or the database refused the duplicate.
    expect(['conflict,synchronized', 'nothing_to_do,synchronized']).toContain(states.join(','));
    expect(upstream.db.recordings).toHaveLength(2);
  });

  it('reports a save of unknown outcome when the database does not answer', async () => {
    upstream.rpc = hang;
    const { result } = await sync(newParticipantRequest());
    expect(result).toMatchObject({ state: 'error', reason: 'save_outcome_unknown' });
  });

  it('reports a database without migration 0007', async () => {
    upstream.tableResponders.set('recordings', () => new Response(JSON.stringify({ code: '42703' }), { status: 400 }));
    const { result } = await sync(newParticipantRequest());
    expect(result).toMatchObject({ state: 'error', reason: 'migration_missing' });
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it.each([
    ['viewer', USERS.viewer.jwt, 'not_writer'],
    ['non-member', USERS.outsider.jwt, 'not_member'],
    ['administrator of another study', USERS.otherStudyAdmin.jwt, 'not_member'],
  ])('refuses a %s before contacting Pupil Cloud', async (_label, jwt, reason) => {
    const { result } = await sync(newParticipantRequest(), { jwt });
    expect(result).toMatchObject({ state: 'unauthorized', reason });
    expect(upstream.pupilRequests).toHaveLength(0);
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('refuses another study, even for its own administrator (cross-study isolation)', async () => {
    const { result } = await sync({ ...newParticipantRequest(), studyId: OTHER_STUDY_ID }, { jwt: USERS.otherStudyAdmin.jwt });
    expect(result).toMatchObject({ state: 'unauthorized', reason: 'wrong_study' });
    expect(upstream.rpcCalls).toHaveLength(0);
  });

  it('does nothing while the integration is disabled', async () => {
    const { result } = await sync(newParticipantRequest(), { env: settingsEnv({ PUPIL_INTEGRATION_ENABLED: undefined }) });
    expect(result).toMatchObject({ state: 'not_configured', reason: 'integration_disabled' });
    expect(upstream.pupilRequests).toHaveLength(0);
  });
});

describe('pupil-sync-recordings: request validation', () => {
  it('accepts only the documented shape', () => {
    expect(parseSyncRequest(newParticipantRequest())).not.toBeNull();
    const invalid: unknown[] = [
      { ...newParticipantRequest(), workspaceId: 'x' },
      newParticipantRequest({ recordings: [] }),
      newParticipantRequest({ participants: [{ ref: 'p1', code: '8775', dyadCode: 'D1' }] }),
      newParticipantRequest({ participants: [{ ref: 'p1', code: '87 75', dyadCode: 'RL-D-002' }] }),
      newParticipantRequest({ sessions: [{ ref: 's1', participant: { ref: 'p9' }, localDate: '2026-03-10' }] }),
      newParticipantRequest({ sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-02-30' }] }),
      newParticipantRequest({ recordings: [{ recordingId: rid(1), session: { ref: 's1' }, manual: false, durationSeconds: 1 }] }),
      newParticipantRequest({ recordings: [{ recordingId: rid(1), session: { ref: 's1' }, manual: false }, { recordingId: rid(1), session: { ref: 's1' }, manual: false }] }),
      // A session that no recording uses, or a participant that no session uses.
      newParticipantRequest({ sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-10' }, { ref: 's2', participant: { ref: 'p1' }, localDate: '2026-03-11' }] }),
      newParticipantRequest({ participants: [{ ref: 'p1', code: '8775', dyadCode: 'RL-D-002' }, { ref: 'p2', code: '8776', dyadCode: 'RL-D-003' }] }),
      newParticipantRequest({
        recordings: Array.from({ length: MAX_SYNC_RECORDINGS + 1 }, (_, index) => ({ recordingId: rid(index + 1), session: { ref: 's1' }, manual: false })),
      }),
    ];
    for (const body of invalid) expect(parseSyncRequest(body)).toBeNull();
  });

  it('cannot carry upstream metadata: values for duration or time are refused', async () => {
    const { status, result } = await sync(
      newParticipantRequest({ recordings: [{ recordingId: rid(1), session: { ref: 's1' }, manual: false, recordedAt: '2020-01-01T00:00:00Z' }] }),
    );
    expect(status).toBe(400);
    expect(result.reason).toBe('invalid_request');
    expect(upstream.requests).toHaveLength(0);
  });
});
