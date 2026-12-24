import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PupilCloudStatus, PupilDiagnostics, PupilDiagnosticsRequest, StudyDataset } from '../models';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  type PupilCloudGateway,
} from '../repositories';
import { buildDemoDiagnostics, DEMO_ENRICHMENT_ID } from '../repositories/demoDiagnostics';
import { parseDiagnosticsBody } from '../repositories/pupilDiagnosticsResponse';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/*
 * אבחון נתוני מעקב העיניים (שלב 18A): הכרטיס בעמוד חיבורי המערכת והקריאה הקפדנית של
 * תשובת השרת. מזהים סינתטיים ותשובות מדומות בלבד; אין פנייה לרשת.
 */

const FIRST = '44444444-4444-4444-8444-000000000001';
const SECOND = '44444444-4444-4444-8444-000000000002';
const CHECKED_AT = '2026-12-21T10:00:00.000Z';

function dataset(): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-001', { code: '007A' })],
    sessions: [session('S-1', 'RL-C-001')],
    conditions: conditionsFor('S-1', 'A'),
    recordings: [
      recording('R-1', 'S-1', 'S-1:hebrew', { pupilCloudId: FIRST }),
      recording('R-2', 'S-1', 'S-1:english', { pupilCloudId: SECOND }),
      // ללא מזהה, ועם מזהה שאינו UUID: אינן מוצעות לאבחון.
      recording('R-3', 'S-1', 'S-1:english', { pupilCloudId: null }),
      recording('R-4', 'S-1', 'S-1:english', { pupilCloudId: 'demo-linked-1' }),
    ],
  });
}

const unusedMethod = (): never => {
  throw new Error('not used');
};

class DiagnosticGateway implements PupilCloudGateway {
  readonly checkRecordingAssets = unusedMethod;
  readonly downloadRecordingData = unusedMethod;
  readonly listEnrichments = unusedMethod;
  readonly downloadEnrichment = unusedMethod;
  readonly mode = 'live';
  readonly features = { connectionTest: true, discovery: true, serverSync: true, diagnostics: true, acquisition: false };
  respond: (request: PupilDiagnosticsRequest) => Promise<PupilDiagnostics> = (request) =>
    Promise.resolve({ ...buildDemoDiagnostics(request, CHECKED_AT), requestCount: 6 });
  readonly diagnoseRecording = vi.fn((request: PupilDiagnosticsRequest) => this.respond(request));
  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve(EMPTY_PUPIL_CLOUD_STATUS);
  }
  checkConnection(): Promise<PupilCloudStatus> {
    return Promise.resolve(EMPTY_PUPIL_CLOUD_STATUS);
  }
  discoverRecordings(): never {
    throw new Error('not used');
  }
  synchronize(): never {
    throw new Error('not used');
  }
  recordSynchronization() {
    return Promise.resolve();
  }
}

const findCard = () => screen.findByRole('region', { name: 'אבחון נתוני מעקב העיניים' });

async function openDatabase(role: 'viewer' | 'researcher' | 'admin', pupilCloud: PupilCloudGateway) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/integrations', dataset, pupilCloud });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  return { ...view, card: await findCard() };
}

const runButton = (card: HTMLElement) => within(card).getByRole('button', { name: 'הפעלת אבחון' });
const statusOf = (card: HTMLElement, capability: string) =>
  within(within(card).getByRole('rowheader', { name: capability }).closest('tr') ?? card).getAllByRole('cell')[0]?.textContent;

describe('data diagnostic card', () => {
  it('diagnoses one explicitly selected recording in the demo and says the result is simulated', async () => {
    const view = renderApp({ route: '/integrations', dataset: dataset() });
    const card = await findCard();
    const select = await within(card).findByLabelText('הקלטה לאבחון');
    // שתי ההקלטות שיש להן UUID, ועוד אפשרות "בחירת הקלטה".
    expect(within(select).getAllByRole('option')).toHaveLength(3);
    expect(runButton(card)).toBeDisabled();

    await view.user.selectOptions(select, FIRST);
    await view.user.click(runButton(card));
    expect(await within(card).findByText('תוצאה מדומה: מצב הדגמה, ללא פנייה ל-Pupil Cloud.')).toBeInTheDocument();
    expect(statusOf(card, 'קיבועים גולמיים (לא ממופים)')).toBe('זמין');
    expect(statusOf(card, 'תוויות AOI בפרויקט')).toBe('לא קיים');
    expect(statusOf(card, 'גאומטריית AOI')).toBe('לא נתמך');
    expect(statusOf(card, 'רשימת ההעשרות בפרויקט')).toBe('טרם אומת');
    expect(statusOf(card, 'קיבועים ממופים לתמונת הייחוס')).toBe('נדרש ייצוא ידני');
  });

  it('sends only the selection of an administrator, and saves nothing', async () => {
    const gateway = new DiagnosticGateway();
    const { user, card, repositories } = await openDatabase('admin', gateway);
    expect(gateway.diagnoseRecording).not.toHaveBeenCalled();
    await user.selectOptions(within(card).getByLabelText('הקלטה לאבחון'), SECOND);
    await user.click(runButton(card));
    expect(await within(card).findByText('האבחון הסתיים. נשלחו 6 בקשות קריאה ל-Pupil Cloud.')).toBeInTheDocument();
    expect(gateway.diagnoseRecording.mock.calls).toEqual([
      [{ recordingId: SECOND, enrichmentId: null, includeExampleEndpoints: false }],
    ]);
    expect(repositories.every((repository) => repository.savedBatches.length === 0)).toBe(true);
  });

  it('reads the enrichment export only after the explicit choice, and copies a listed identifier', async () => {
    const gateway = new DiagnosticGateway();
    const { user, card } = await openDatabase('admin', gateway);
    await user.selectOptions(within(card).getByLabelText('הקלטה לאבחון'), FIRST);
    await user.click(within(card).getByRole('checkbox', { name: /לבדוק גם כתובות שאינן במפרט הרשמי/ }));
    await user.click(runButton(card));
    await user.click(await within(card).findByRole('button', { name: `שימוש במזהה ${DEMO_ENRICHMENT_ID}` }));
    expect(within(card).getByLabelText(/מזהה העשרה/)).toHaveValue(DEMO_ENRICHMENT_ID);
    // הדוח הקודם הוסר: הוא נעשה בלי המזהה.
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();

    await user.click(runButton(card));
    expect(await within(card).findByText('fixations.csv')).toBeInTheDocument();
    expect(gateway.diagnoseRecording).toHaveBeenLastCalledWith({
      recordingId: FIRST,
      enrichmentId: DEMO_ENRICHMENT_ID,
      includeExampleEndpoints: true,
    });
    expect(statusOf(card, 'קיבועים ממופים לתמונת הייחוס')).toBe('זמין');
  });

  it('refuses an identifier that is not a UUID, such as a full address', async () => {
    const gateway = new DiagnosticGateway();
    const { user, card } = await openDatabase('admin', gateway);
    await user.selectOptions(within(card).getByLabelText('הקלטה לאבחון'), FIRST);
    await user.type(within(card).getByLabelText(/מזהה העשרה/), 'enrichments/abc');
    expect(within(card).getByText(/המזהה אינו בתבנית UUID/)).toBeInTheDocument();
    expect(runButton(card)).toBeDisabled();
  });

  it('reports a partial run and a failed run without claiming missing data', async () => {
    const gateway = new DiagnosticGateway();
    gateway.respond = (request) =>
      Promise.resolve({ ...buildDemoDiagnostics(request, CHECKED_AT), complete: false, stopReason: 'rate_limited' });
    const { user, card } = await openDatabase('admin', gateway);
    const select = within(card).getByLabelText('הקלטה לאבחון');
    await user.selectOptions(select, FIRST);
    await user.click(runButton(card));
    expect(await within(card).findByText(/^האבחון חלקי\./)).toBeInTheDocument();

    gateway.respond = () => Promise.reject(new PupilCloudError('failed'));
    await user.selectOptions(select, SECOND);
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();
    await user.click(runButton(card));
    expect(await within(card).findByRole('alert')).toHaveTextContent(/^האבחון לא הושלם\./);
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();
  });

  it('drops the answer of a selection that has been replaced', async () => {
    const gateway = new DiagnosticGateway();
    let resolve: (report: PupilDiagnostics) => void = () => undefined;
    gateway.respond = () =>
      new Promise((done) => {
        resolve = done;
      });
    const { user, card } = await openDatabase('admin', gateway);
    const select = within(card).getByLabelText('הקלטה לאבחון');
    await user.selectOptions(select, FIRST);
    await user.click(runButton(card));
    await user.selectOptions(select, SECOND);
    resolve(buildDemoDiagnostics({ recordingId: FIRST, enrichmentId: null, includeExampleEndpoints: false }, CHECKED_AT));
    await Promise.resolve();
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();
  });

  it.each(['researcher', 'viewer'] as const)('is not offered to a %s', async (role) => {
    const gateway = new DiagnosticGateway();
    const { card } = await openDatabase(role, gateway);
    expect(within(card).getByText('האבחון זמין למנהלי המחקר בלבד.')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
    expect(gateway.diagnoseRecording).not.toHaveBeenCalled();
  });

  it('is unavailable while the integration is not configured', async () => {
    const { card } = await openDatabase('admin', new NotConfiguredPupilCloudGateway());
    expect(within(card).getByText('האבחון אינו זמין: החיבור ל-Pupil Cloud טרם הוגדר.')).toBeInTheDocument();
  });
});

describe('strict reading of the diagnostic answer', () => {
  const report = buildDemoDiagnostics(
    { recordingId: FIRST, enrichmentId: DEMO_ENRICHMENT_ID, includeExampleEndpoints: true },
    CHECKED_AT,
  );
  const { complete, stopReason, ...rest } = report;
  const body = { state: complete ? 'ok' : 'partial', reason: stopReason, ...rest };

  it('reads a valid answer', () => {
    expect(parseDiagnosticsBody(body)).toEqual({ kind: 'report', report });
  });

  it('drops any key that is not part of the contract', () => {
    const [item, ...others] = body.items;
    const parsed = parseDiagnosticsBody({
      ...body,
      raw: 'synthetic-secret',
      items: [{ ...item, download_url: 'https://synthetic.invalid/file' }, ...others],
    });
    expect(parsed?.kind).toBe('report');
    expect(JSON.stringify(parsed)).not.toMatch(/synthetic/);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a missing capability', { items: body.items.slice(1) }],
    ['a repeated capability', { items: [...body.items.slice(1), body.items[1]] }],
    ['an unknown status', { items: [{ ...body.items[0], status: 'probably' }, ...body.items.slice(1)] }],
    ['free text in a note', { items: [{ ...body.items[0], note: 'some upstream text' }, ...body.items.slice(1)] }],
    ['a negative count', { items: [{ ...body.items[0], count: -1 }, ...body.items.slice(1)] }],
    ['a value instead of a column name', { exportFiles: [{ ...body.exportFiles[0], columns: ['1712.5'] }] }],
    ['an enrichment name', { enrichmentIds: ['Synthetic enrichment'] }],
    ['a complete answer with a stop reason', { reason: 'timeout' }],
    ['an unknown state', { state: 'done' }],
  ])('rejects %s', (_label, change) => {
    expect(parseDiagnosticsBody({ ...body, ...change })).toBeNull();
  });
});
