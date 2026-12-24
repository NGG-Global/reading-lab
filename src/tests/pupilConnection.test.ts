import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_OUTCOMES,
  CONNECTION_CHECKS,
  CONNECTION_REASONS,
  CONNECTION_STATES,
} from '../../supabase/functions/_shared/connectionResult.ts';
import { AUTHORIZED_PROJECT_NAME } from '../../supabase/functions/_shared/projectScope.ts';
import type { PupilCheckOutcome } from '../models';
import {
  EdgeFunctionPupilCloudGateway,
  interpretConnectionTestResponse,
  parseConnectionTestBody,
  PUPIL_CONNECTION_CHECKS,
  SERVER_CONNECTION_REASONS,
  SERVER_CONNECTION_STATES,
} from '../repositories';
import { edgeFunctionInvoker } from '../repositories/createSupabaseServices';
import { PUPIL_CLOUD_PROJECT_NAME } from '../services/pupilCloudSync';
import {
  PUPIL_CHECK_OUTCOME_LABELS,
  PUPIL_CLOUD_CONNECTION_LABELS,
  PUPIL_CONNECTION_REASON_MESSAGES,
} from '../utils/labels';

/*
 * בדיקת החיבור ל-Pupil Cloud מצד הדפדפן: קריאה קפדנית של תשובת הפונקציה, ההתאמה
 * בין קודי הפונקציה לקודי הממשק, והקריאה ל-`functions.invoke`. אין פנייה לרשת.
 */

const PASSED = {
  membership: 'passed',
  configuration: 'passed',
  study: 'passed',
  token: 'passed',
  workspace: 'passed',
  project: 'passed',
} as const;

function body(overrides: Record<string, unknown> = {}) {
  return {
    state: 'connected',
    reason: null,
    checks: PASSED,
    projectRecordingCount: 4,
    retryAfterSeconds: null,
    checkedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

describe('contract between the Edge Function and the interface', () => {
  it('uses the same states, reasons, checks and outcomes', () => {
    expect([...SERVER_CONNECTION_STATES]).toEqual([...CONNECTION_STATES]);
    expect([...SERVER_CONNECTION_REASONS]).toEqual([...CONNECTION_REASONS]);
    expect([...PUPIL_CONNECTION_CHECKS]).toEqual([...CONNECTION_CHECKS]);
    expect(Object.keys(PUPIL_CHECK_OUTCOME_LABELS).sort()).toEqual([...CHECK_OUTCOMES].sort());
  });

  it('has a Hebrew label for every state and a message for every reason', () => {
    for (const state of CONNECTION_STATES) expect(PUPIL_CLOUD_CONNECTION_LABELS[state]).toBeTruthy();
    for (const reason of CONNECTION_REASONS) expect(PUPIL_CONNECTION_REASON_MESSAGES[reason]).toBeTruthy();
    expect(PUPIL_CLOUD_CONNECTION_LABELS).toMatchObject({
      not_configured: 'טרם הוגדר',
      checking: 'בודק חיבור',
      connected: 'מחובר',
      partial: 'חיבור חלקי',
      unauthorized: 'הרשאה חסרה',
      project_not_verified: 'פרויקט המחקר לא אומת',
      error: 'שגיאת חיבור',
    });
  });

  it('names the same research project on both sides', () => {
    expect(PUPIL_CLOUD_PROJECT_NAME).toBe('daniel test');
    expect(AUTHORIZED_PROJECT_NAME).toBe(PUPIL_CLOUD_PROJECT_NAME);
  });
});

describe('parseConnectionTestBody', () => {
  it('reads a verified connection', () => {
    expect(parseConnectionTestBody(body())).toEqual({
      connection: 'connected',
      reason: null,
      checks: PASSED,
      projectRecordingCount: 4,
      retryAfterSeconds: null,
    });
  });

  it.each(['token', 'workspace', 'project'] as const)(
    'refuses "connected" when the %s check did not pass',
    (check) => {
      for (const outcome of ['failed', 'incomplete', 'not_run'] as PupilCheckOutcome[]) {
        expect(parseConnectionTestBody(body({ checks: { ...PASSED, [check]: outcome } }))).toBeNull();
      }
    },
  );

  it.each([
    ['"connected" with a reason', { reason: 'upstream_timeout' }],
    ['another state without a reason', { state: 'partial', projectRecordingCount: null }],
    ['a count outside "connected"', { state: 'partial', reason: 'upstream_timeout' }],
    ['an unknown state', { state: 'authorized' }],
    ['an unknown reason', { state: 'error', reason: 'server says: token abc', projectRecordingCount: null }],
    ['a negative count', { projectRecordingCount: -1 }],
    ['a fractional count', { projectRecordingCount: 1.5 }],
    ['a count as text', { projectRecordingCount: '4' }],
    ['an excessive retry delay', { retryAfterSeconds: 99999 }],
    ['a missing check', { checks: { ...PASSED, project: undefined } }],
    ['an extra check', { checks: { ...PASSED, label: 'passed' } }],
    ['an unknown outcome', { checks: { ...PASSED, project: 'ok' } }],
  ])('rejects %s', (_name, overrides) => {
    expect(parseConnectionTestBody(body(overrides))).toBeNull();
  });

  it('rejects anything that is not an object', () => {
    for (const value of [null, 'connected', [body()], 42]) expect(parseConnectionTestBody(value)).toBeNull();
  });
});

describe('interpretConnectionTestResponse', () => {
  const at = '2026-12-18T12:00:00.000Z';

  it('keeps only the parsed fields and the local check time', () => {
    const status = interpretConnectionTestResponse(
      { kind: 'response', status: 200, body: body({ workspaceId: 'x', projectName: 'y' }) },
      at,
    );
    expect(status).toEqual({
      connection: 'connected',
      reason: null,
      checks: PASSED,
      projectRecordingCount: 4,
      retryAfterSeconds: null,
      lastSyncedAt: null,
      checkedAt: at,
    });
  });

  it('reads a refusal sent with an HTTP error status', () => {
    const refusal = body({
      state: 'unauthorized',
      reason: 'not_admin',
      projectRecordingCount: null,
      checks: { ...PASSED, membership: 'failed', configuration: 'not_run', study: 'not_run', token: 'not_run', workspace: 'not_run', project: 'not_run' },
    });
    expect(interpretConnectionTestResponse({ kind: 'response', status: 403, body: refusal }, at)).toMatchObject({
      connection: 'unauthorized',
      reason: 'not_admin',
    });
  });

  it.each([
    [{ kind: 'network_error' } as const, 'error', 'service_unreachable'],
    [{ kind: 'response', status: 404, body: null } as const, 'not_configured', 'function_not_deployed'],
    [{ kind: 'response', status: 404, body: { message: 'Not found' } } as const, 'not_configured', 'function_not_deployed'],
    [{ kind: 'response', status: 401, body: { msg: 'Invalid JWT' } } as const, 'unauthorized', 'not_authenticated'],
    [{ kind: 'response', status: 500, body: 'boom' } as const, 'error', 'malformed_response'],
    [{ kind: 'response', status: 200, body: { state: 'connected' } } as const, 'error', 'malformed_response'],
  ])('classifies %j', (response, connection, reason) => {
    expect(interpretConnectionTestResponse(response, at)).toMatchObject({
      connection,
      reason,
      checks: null,
      projectRecordingCount: null,
    });
  });
});

describe('EdgeFunctionPupilCloudGateway', () => {
  it('sends the study identifier only, and keeps the last result', async () => {
    const invoke = vi.fn(() => Promise.resolve({ kind: 'response' as const, status: 200, body: body() }));
    const gateway = new EdgeFunctionPupilCloudGateway(invoke, 'study-a', () => '2026-12-18T12:00:00.000Z');
    expect(gateway.mode).toBe('live');
    expect(gateway.features).toEqual({ connectionTest: true, discovery: true, diagnostics: true, acquisition: true, serverSync: true });
    expect((await gateway.getStatus()).connection).toBe('not_checked');
    expect(invoke).not.toHaveBeenCalled();

    await gateway.checkConnection();
    expect(invoke).toHaveBeenCalledWith('pupil-connection-test', { studyId: 'study-a' });
    expect((await gateway.getStatus()).connection).toBe('connected');
  });

  it('turns a thrown error into a connection error without detail', async () => {
    const gateway = new EdgeFunctionPupilCloudGateway(() => Promise.reject(new Error('token abc')), 'study-a');
    expect(await gateway.checkConnection()).toMatchObject({ connection: 'error', reason: 'service_unreachable' });
  });

  it('keeps the last successful synchronisation across connection tests', async () => {
    const invoke = vi.fn(() => Promise.resolve({ kind: 'response' as const, status: 200, body: body() }));
    const gateway = new EdgeFunctionPupilCloudGateway(invoke, 'study-a', () => '2026-12-18T12:00:00.000Z');
    await gateway.recordSynchronization();
    expect(invoke).not.toHaveBeenCalled();
    await gateway.checkConnection();
    expect((await gateway.getStatus()).lastSyncedAt).toBe('2026-12-18T12:00:00.000Z');
  });
});

describe('edgeFunctionInvoker', () => {
  function client(result: () => Promise<{ data: unknown; error: unknown }>) {
    const invoke = vi.fn(result);
    return { invoke, client: { functions: { invoke } } as unknown as Pick<SupabaseClient, 'functions'> };
  }

  it('calls the named function with the body and a time limit', async () => {
    const fake = client(() => Promise.resolve({ data: body(), error: null }));
    const response = await edgeFunctionInvoker(fake.client)('pupil-connection-test', { studyId: 'study-a' });
    expect(response).toEqual({ kind: 'response', status: 200, body: body() });
    expect(fake.invoke).toHaveBeenCalledWith('pupil-connection-test', {
      body: { studyId: 'study-a' },
      timeout: 30_000,
    });
  });

  it('reads the status and JSON body of an HTTP error', async () => {
    const refusal = { state: 'unauthorized', reason: 'not_admin' };
    const fake = client(() =>
      Promise.resolve({
        data: null,
        error: new FunctionsHttpError(new Response(JSON.stringify(refusal), { status: 403 })),
      }),
    );
    expect(await edgeFunctionInvoker(fake.client)('pupil-connection-test', { studyId: 's' })).toEqual({
      kind: 'response',
      status: 403,
      body: refusal,
    });
  });

  it('keeps no body that is not JSON', async () => {
    const fake = client(() =>
      Promise.resolve({ data: null, error: new FunctionsHttpError(new Response('Not Found', { status: 404 })) }),
    );
    expect(await edgeFunctionInvoker(fake.client)('pupil-connection-test', { studyId: 's' })).toEqual({
      kind: 'response',
      status: 404,
      body: null,
    });
  });

  it('reports network failures without detail', async () => {
    const failing = client(() =>
      Promise.resolve({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) }),
    );
    expect(await edgeFunctionInvoker(failing.client)('f', { studyId: 's' })).toEqual({ kind: 'network_error' });
    const throwing = client(() => Promise.reject(new Error('unexpected')));
    expect(await edgeFunctionInvoker(throwing.client)('f', { studyId: 's' })).toEqual({ kind: 'network_error' });
  });
});
