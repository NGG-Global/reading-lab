import { describe, expect, it, vi } from 'vitest';
import type { RecordingSyncRequest, RecordingSyncResult } from '../models';
import {
  EdgeFunctionPupilCloudGateway,
  parseDiscoveryBody,
  parseSyncBody,
  PupilCloudError,
  toPupilServiceReason,
  type EdgeFunctionInvoker,
  type EdgeFunctionResponse,
} from '../repositories';
import { runServerSync } from '../services/recordingSyncRun';

/*
 * צד הדפדפן של הגילוי והסנכרון: קריאה קפדנית של התשובות, לולאת הקבוצות של הגילוי
 * (המשך אחרי מגבלת הזמן, עצירה במגבלת קצב או בשינוי ברשימה) והרצת הסנכרון בקבוצות.
 * התשובות כאן מדומות; החוזה מול הפונקציות עצמן נבדק ב-pupilServiceContract.test.ts.
 */

const FINGERPRINT = '0123456789abcdef';

function rid(n: number): string {
  return `44444444-4444-4444-8444-${n.toString().padStart(12, '0')}`;
}

function item(n: number, overrides: Record<string, unknown> = {}) {
  return {
    recordingId: rid(n),
    status: 'retrieved',
    issues: [],
    participantCode: '8775',
    wearerRef: 'aaaaaaaaaaaaaaaa',
    recordedAt: '2026-03-10T08:15:30.123456789Z',
    localDate: '2026-03-10',
    localTime: '10:15:30',
    durationSeconds: 95.5,
    processing: 'processed',
    availability: 'available',
    projectVerified: true,
    ...overrides,
  };
}

function notAttempted(n: number) {
  return item(n, {
    status: 'not_attempted',
    participantCode: null,
    wearerRef: null,
    recordedAt: null,
    localDate: null,
    localTime: null,
    durationSeconds: null,
    processing: null,
    availability: null,
  });
}

/** תשובת קבוצה: הקלטות `from`..`to` (כולל) מתוך `total`. */
function batch(from: number, to: number, total: number, overrides: Record<string, unknown> = {}) {
  const recordings = [];
  for (let n = from; n <= to; n += 1) recordings.push(item(n + 1));
  const offset = from;
  const next = to + 1 < total ? to + 1 : null;
  return {
    state: 'ok',
    reason: null,
    projectRecordingCount: total,
    fingerprint: FINGERPRINT,
    offset,
    nextOffset: next,
    resumeOffset: null,
    recordings,
    retryAfterSeconds: null,
    ...overrides,
  };
}

function respond(body: unknown, status = 200): EdgeFunctionResponse {
  return { kind: 'response', status, body };
}

function gatewayWith(answers: (body: Readonly<Record<string, unknown>>) => EdgeFunctionResponse) {
  const invoke = vi.fn<EdgeFunctionInvoker>((_name, body) => Promise.resolve(answers(body)));
  const gateway = new EdgeFunctionPupilCloudGateway(invoke, 'study-a', () => '2026-12-18T10:00:00.000Z');
  return { invoke, gateway };
}

describe('parseDiscoveryBody', () => {
  it('accepts a normalised batch and lowers the recording identifiers', () => {
    const parsed = parseDiscoveryBody(batch(0, 1, 2, { recordings: [item(1, { recordingId: rid(1).toUpperCase() }), item(2)] }));
    expect(parsed).toMatchObject({ kind: 'batch', complete: true, projectRecordingCount: 2, nextOffset: null });
    expect(parsed?.kind === 'batch' && parsed.recordings[0]).toMatchObject({
      cloudId: rid(1),
      participantCode: '8775',
      durationSeconds: 95.5,
      recordedAt: '2026-03-10T08:15:30.123456789Z',
    });
  });

  it.each([
    ['an unknown key value', { recordings: [item(1, { processing: 'done' })] }],
    ['a recording outside the verified project', { recordings: [item(1, { projectVerified: false })] }],
    ['a wearer name that is not a code', { recordings: [item(1, { participantCode: 'Dana' })] }],
    ['an impossible date', { recordings: [item(1, { recordedAt: '2026-02-30T08:00:00Z' })] }],
    ['a local date without the original time', { recordings: [item(1, { recordedAt: null })] }],
    ['a negative duration', { recordings: [item(1, { durationSeconds: -1 })] }],
    ['details of a recording that was not read', { recordings: [item(1, { status: 'failed' })] }],
    ['a batch beyond the project', { projectRecordingCount: 1 }],
    ['a wrong next offset', { nextOffset: 5 }],
    ['an unread recording in a complete batch', { recordings: [notAttempted(1), item(2)] }],
    ['a malformed fingerprint', { fingerprint: 'xyz' }],
  ])('rejects %s', (_label, overrides) => {
    expect(parseDiscoveryBody(batch(0, 1, 2, overrides))).toBeNull();
  });

  it('reads refusals as codes only', () => {
    expect(
      parseDiscoveryBody({ state: 'refused', reason: 'not_writer', projectRecordingCount: null, retryAfterSeconds: null }),
    ).toEqual({ kind: 'failure', state: 'refused', reason: 'not_writer', retryAfterSeconds: null });
    expect(parseDiscoveryBody({ state: 'refused', reason: 'secret', projectRecordingCount: null, retryAfterSeconds: null })).toBeNull();
  });
});

describe('EdgeFunctionPupilCloudGateway.discoverRecordings', () => {
  it('reads every batch, sending only the study and the offset', async () => {
    const { invoke, gateway } = gatewayWith((body) => {
      const offset = Number(body.offset);
      return respond(batch(offset, Math.min(offset + 19, 44), 45));
    });
    const progress = vi.fn();
    const result = await gateway.discoverRecordings({ onProgress: progress });
    expect(result).toMatchObject({ projectRecordingCount: 45, complete: true, stopReason: null });
    expect(result.recordings).toHaveLength(45);
    expect(invoke.mock.calls.map(([name, body]) => [name, body])).toEqual([
      ['pupil-discover-recordings', { studyId: 'study-a', offset: 0 }],
      ['pupil-discover-recordings', { studyId: 'study-a', offset: 20 }],
      ['pupil-discover-recordings', { studyId: 'study-a', offset: 40 }],
    ]);
    expect(progress).toHaveBeenLastCalledWith({ processed: 45, total: 45 });
  });

  it('resumes after the server time limit from where it stopped', async () => {
    let calls = 0;
    const { invoke, gateway } = gatewayWith((body) => {
      calls += 1;
      if (calls === 1) {
        return respond({
          ...batch(0, 4, 5),
          state: 'partial',
          reason: 'upstream_timeout',
          nextOffset: null,
          resumeOffset: 3,
          recordings: [item(1), item(2), item(3), notAttempted(4), notAttempted(5)],
        });
      }
      expect(body.offset).toBe(3);
      return respond({ ...batch(3, 4, 5) });
    });
    const result = await gateway.discoverRecordings();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(result.complete).toBe(true);
    expect(result.recordings.every((entry) => entry.retrieval === 'retrieved')).toBe(true);
  });

  it('stops on a rate limit and returns a partial result – never a complete one', async () => {
    const { gateway } = gatewayWith(() =>
      respond({
        ...batch(0, 1, 2),
        state: 'partial',
        reason: 'rate_limited',
        nextOffset: null,
        resumeOffset: 1,
        retryAfterSeconds: 30,
        recordings: [item(1), notAttempted(2)],
      }),
    );
    const result = await gateway.discoverRecordings();
    expect(result).toMatchObject({
      projectRecordingCount: 2,
      complete: false,
      stopReason: 'rate_limited',
      retryAfterSeconds: 30,
    });
  });

  it('stops when the project listing changes during discovery', async () => {
    const { gateway } = gatewayWith((body) =>
      Number(body.offset) === 0
        ? respond(batch(0, 19, 25))
        : respond(batch(20, 24, 25, { fingerprint: 'fedcba9876543210' })),
    );
    expect(await gateway.discoverRecordings()).toMatchObject({ complete: false, stopReason: 'listing_changed' });
  });

  it('keeps what was read when a later batch fails, and marks the result partial', async () => {
    const { gateway } = gatewayWith((body) =>
      Number(body.offset) === 0 ? respond(batch(0, 19, 25)) : { kind: 'network_error' },
    );
    const result = await gateway.discoverRecordings();
    expect(result).toMatchObject({ complete: false, stopReason: 'service_error', stopDetail: 'service_unreachable' });
    expect(result.recordings).toHaveLength(20);
  });

  it('fails without a result when the first batch fails', async () => {
    const { gateway } = gatewayWith(() =>
      respond({ state: 'not_configured', reason: 'integration_disabled', projectRecordingCount: null, retryAfterSeconds: null }, 503),
    );
    const error: unknown = await gateway.discoverRecordings().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PupilCloudError);
    expect(toPupilServiceReason(error)).toBe('integration_disabled');
  });

  it('treats an unexpected answer as a failure, not as an empty project', async () => {
    const { gateway } = gatewayWith(() => respond({ state: 'ok', projectRecordingCount: 0 }));
    await expect(gateway.discoverRecordings()).rejects.toMatchObject({ reason: 'failed', detail: 'malformed_response' });
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    const { gateway } = gatewayWith(() => {
      controller.abort();
      return respond(batch(0, 19, 40));
    });
    await expect(gateway.discoverRecordings({ signal: controller.signal })).rejects.toBeInstanceOf(PupilCloudError);
  });
});

describe('parseSyncBody and synchronize', () => {
  const request: RecordingSyncRequest = {
    participants: [{ ref: 'p1', code: '8775', dyadCode: 'RL-D-002' }],
    sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-10' }],
    recordings: [
      { recordingId: rid(1), session: { ref: 's1' }, manual: false },
      { recordingId: rid(2), session: { ref: 's1' }, manual: false },
    ],
  };
  const created = {
    state: 'synchronized',
    reason: null,
    created: { participants: 1, sessions: 1, recordings: 2 },
    items: [
      { recordingId: rid(1), outcome: 'created', issue: null },
      { recordingId: rid(2), outcome: 'created', issue: null },
    ],
    retryAfterSeconds: null,
  };

  it('sends the study and the decisions only, and reads the result', async () => {
    const { invoke, gateway } = gatewayWith(() => respond(created));
    expect(await gateway.synchronize(request)).toEqual({
      state: 'synchronized',
      reason: null,
      created: { participants: 1, sessions: 1, recordings: 2 },
      items: created.items,
    });
    expect(invoke).toHaveBeenCalledWith('pupil-sync-recordings', { studyId: 'study-a', ...request });
  });

  it.each([
    ['an item that was not requested', { items: [{ recordingId: rid(9), outcome: 'created', issue: null }] }],
    ['a count that does not match the items', { created: { participants: 1, sessions: 1, recordings: 1 } }],
    ['a refusal without a reason', { state: 'refused', created: { participants: 0, sessions: 0, recordings: 0 }, items: [] }],
    ['records created by a refused request', { state: 'refused', reason: 'recording_refused' }],
    ['an unknown outcome', { items: [{ recordingId: rid(1), outcome: 'merged', issue: null }] }],
  ])('rejects %s', (_label, overrides) => {
    expect(parseSyncBody({ ...created, ...overrides }, [rid(1), rid(2)])).toBeNull();
  });

  it('reports a refused request as a result, and a failed one as an error', async () => {
    const refused = {
      state: 'refused',
      reason: 'recording_refused',
      created: { participants: 0, sessions: 0, recordings: 0 },
      items: [{ recordingId: rid(1), outcome: 'refused', issue: 'participant_mismatch' }],
      retryAfterSeconds: null,
    };
    expect(await gatewayWith(() => respond(refused, 409)).gateway.synchronize(request)).toMatchObject({
      state: 'refused',
      reason: 'recording_refused',
    });
    const failing = gatewayWith(() =>
      respond({ state: 'error', reason: 'migration_missing', created: { participants: 0, sessions: 0, recordings: 0 }, items: [], retryAfterSeconds: null }, 500),
    );
    await expect(failing.gateway.synchronize(request)).rejects.toMatchObject({ detail: 'migration_missing' });
  });
});

describe('runServerSync', () => {
  const batches: RecordingSyncRequest[] = [1, 2, 3].map((n) => ({
    participants: [],
    sessions: [],
    recordings: [{ recordingId: rid(n), session: { id: 'S-1' }, manual: false }],
  }));
  const created = (request: RecordingSyncRequest): RecordingSyncResult => ({
    state: 'synchronized',
    reason: null,
    created: { participants: 0, sessions: 0, recordings: request.recordings.length },
    items: request.recordings.map((entry) => ({ recordingId: entry.recordingId, outcome: 'created', issue: null })),
  });
  const describeError = (error: unknown) => ({
    failure: 'failed' as const,
    reason: toPupilServiceReason(error),
  });

  it('sends the requests one after another and adds up the outcome', async () => {
    const synchronize = vi.fn((request: RecordingSyncRequest) => Promise.resolve(created(request)));
    const onProgress = vi.fn<(progress: { sentRecordings: number; totalRecordings: number }) => void>();
    const report = await runServerSync(batches, { synchronize, describeError, onProgress });
    expect(report).toMatchObject({ status: 'completed', created: { recordings: 3 }, notSaved: 0 });
    expect(onProgress.mock.calls.map(([value]) => value)).toEqual([
      { sentRecordings: 0, totalRecordings: 3 },
      { sentRecordings: 1, totalRecordings: 3 },
      { sentRecordings: 2, totalRecordings: 3 },
      { sentRecordings: 3, totalRecordings: 3 },
    ]);
  });

  it('counts recordings synchronised concurrently by someone else, without creating them again', async () => {
    const synchronize = vi.fn((request: RecordingSyncRequest) =>
      Promise.resolve<RecordingSyncResult>({
        state: 'nothing_to_do',
        reason: null,
        created: { participants: 0, sessions: 0, recordings: 0 },
        items: request.recordings.map((entry) => ({ recordingId: entry.recordingId, outcome: 'already_synced', issue: null })),
      }),
    );
    const report = await runServerSync(batches, { synchronize, describeError });
    expect(report).toMatchObject({ status: 'completed', alreadySynced: 3, created: { recordings: 0 } });
  });

  it('stops at a failed request: what was saved stays saved, nothing after it is sent', async () => {
    const synchronize = vi
      .fn<(request: RecordingSyncRequest) => Promise<RecordingSyncResult>>()
      .mockImplementationOnce((request) => Promise.resolve(created(request)))
      .mockImplementationOnce(() => Promise.reject(new PupilCloudError('unavailable', 'upstream_timeout')));
    const report = await runServerSync(batches, { synchronize, describeError });
    expect(synchronize).toHaveBeenCalledTimes(2);
    expect(report).toMatchObject({
      status: 'stopped',
      created: { recordings: 1 },
      stopReason: 'upstream_timeout',
      notSaved: 2,
    });
  });

  it('stops at a conflict and lists refused recordings', async () => {
    const synchronize = vi.fn(() =>
      Promise.resolve<RecordingSyncResult>({
        state: 'conflict',
        reason: 'concurrent_change',
        created: { participants: 0, sessions: 0, recordings: 0 },
        items: [{ recordingId: rid(1), outcome: 'not_saved', issue: null }],
      }),
    );
    const report = await runServerSync(batches, { synchronize, describeError });
    expect(report).toMatchObject({ status: 'stopped', stopFailure: 'conflict', stopReason: 'concurrent_change', notSaved: 3 });
  });
});
