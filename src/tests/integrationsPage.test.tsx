import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  DiscoveredRecording,
  PupilCloudStatus,
  PupilDiagnosticsRequest,
  RecordingDiscovery,
  RecordingSyncRequest,
  RecordingSyncResult,
  StudyDataset,
} from '../models';
import {
  EdgeFunctionPupilCloudGateway,
  EMPTY_PUPIL_CLOUD_STATUS,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  type DiscoveryOptions,
  type EdgeFunctionInvoker,
  type EdgeFunctionResponse,
  type PupilCloudGateway,
} from '../repositories';
import { buildDemoDiagnostics } from '../repositories/demoDiagnostics';
import { listChildren } from '../services/participants';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';

/*
 * חיבורי מערכת: Pupil Cloud. במצב הדגמה – שער מדומה מעל נתונים סינתטיים; במסד
 * הנתונים – השער החי (Edge Functions), שבדיקות אלה מזינות בתשובות מדומות. אין פנייה לרשת.
 */

// תאומים 007A ו-007B ונבדק 012. לתנאי האנגלית של 007A אין הקלטה – ברשימת ההדגמה יש לו
// שתי הקלטות חדשות (הקלטה שנקטעה והמשכה) ביום המפגש.
function integrationDataset(): StudyDataset {
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '007A' }),
      child('RL-C-002', { code: '007B' }),
      child('RL-C-003', { code: '012' }),
    ],
    sessions: [
      session('S-1', 'RL-C-001', { experimentDate: '2026-12-01' }),
      session('S-2', 'RL-C-002', { experimentDate: '2026-12-01' }),
      session('S-3', 'RL-C-003', { experimentDate: '2026-12-05' }),
    ],
    conditions: [...conditionsFor('S-1', 'A'), ...conditionsFor('S-2', 'A'), ...conditionsFor('S-3', 'A')],
    recordings: [
      recording('R-1', 'S-1', 'S-1:fictional_script', { pupilCloudId: 'demo-linked-1' }),
      recording('R-2', 'S-1', 'S-1:hebrew', { pupilCloudId: 'demo-linked-2' }),
      ...(['fictional_script', 'hebrew', 'english'] as const).map((type, index) =>
        recording(`R-${String(index + 3)}`, 'S-2', `S-2:${type}`, { pupilCloudId: `demo-linked-${String(index + 3)}` }),
      ),
      ...(['fictional_script', 'hebrew', 'english'] as const).map((type, index) =>
        recording(`R-${String(index + 6)}`, 'S-3', `S-3:${type}`, {
          pupilCloudId: index === 2 ? null : `demo-linked-${String(index + 6)}`,
          durationSeconds: 300 + index,
        }),
      ),
    ],
  });
}

function pupilCloudCard(): HTMLElement {
  return screen.getByRole('region', { name: /Pupil Cloud/ });
}

function rowValue(card: HTMLElement, label: string) {
  return within(card).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
}

function counter(container: HTMLElement, group: string, label: string) {
  const list = within(container).getByLabelText(group);
  return within(list).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
}

async function openDemo() {
  const view = renderApp({ route: '/integrations', dataset: integrationDataset() });
  await within(await screen.findByRole('region', { name: /Pupil Cloud/ })).findByText(
    'מצב הדגמה – ללא חיבור',
    { selector: 'span' },
  );
  return view;
}

async function openWizard(view: { user: ReturnType<typeof renderApp>['user'] }) {
  await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'סנכרון הקלטות' }));
  return screen.findByRole('dialog', { name: 'סנכרון הקלטות מ-Pupil Cloud' }, { timeout: 4000 });
}

async function goToStep(view: { user: ReturnType<typeof renderApp>['user'] }, dialog: HTMLElement, step: string) {
  const nav = within(dialog).getByRole('navigation', { name: 'שלבי האשף' });
  await view.user.click(within(nav).getByRole('button', { name: new RegExp(step) }));
}

describe('integrations page (demo)', () => {
  it('shows four separate states, a simulated connection and no counts before discovery', async () => {
    await openDemo();
    const card = pupilCloudCard();
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    expect(rowValue(card, 'חיבור למסד הנתונים')).toBe('מצב הדגמה – הנתונים בזיכרון הדפדפן בלבד');
    expect(rowValue(card, 'חיבור ל-Pupil Cloud')).toBe('מצב הדגמה – ללא חיבור');
    expect(rowValue(card, 'גילוי הקלטות ב-Pupil Cloud')).toBe('טרם בוצע');
    expect(rowValue(card, 'גילוי אחרון שהושלם')).toBe('טרם בוצע');
    expect(rowValue(card, 'סנכרון אחרון שהצליח')).toBe('טרם בוצע סנכרון');
    expect(rowValue(card, 'פרויקט מחקר')).toBe('daniel test');
    expect(rowValue(card, 'אימות הפרויקט')).toBe('סימולציה בנתונים סינתטיים – ללא בדיקה מול Pupil Cloud');
    expect(within(card).getByText(/^טרם בוצע סנכרון\. מספרי ההקלטות יוצגו לאחר חיפוש הקלטות\./)).toBeInTheDocument();
    // לפני גילוי, המספרים אינם ידועים – לא אפס.
    for (const label of ['הקלטות בפרויקט', 'הקלטות חדשות', 'הקלטות שכבר סונכרנו', 'נבדקים ללא התאמה', 'שגיאות בשליפה']) {
      expect(counter(card, 'מוני הקלטות', label)).toBe('–');
    }
    expect(counter(card, 'מוני הקלטות', 'הקלטות הממתינות לסיווג')).toBe('0');
    for (const name of ['בדיקת חיבור', 'חיפוש הקלטות', 'סנכרון הקלטות', 'רענון נתונים']) {
      expect(within(card).getByRole('button', { name })).toBeEnabled();
    }
    // אין שדה להזנת אסימון.
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('runs a simulated connection check that says no request was sent', async () => {
    const view = await openDemo();
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
    expect(
      await within(pupilCloudCard()).findByText(/בדיקה מדומה של מצב ההדגמה הושלמה\. לא בוצעה פנייה ל-Pupil Cloud\./),
    ).toBeInTheDocument();
    expect(within(pupilCloudCard()).queryByText('מחובר')).not.toBeInTheDocument();
  });

  it('discovers the synthetic listing and fills the counters', async () => {
    const view = await openDemo();
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'חיפוש הקלטות' }));
    const card = pupilCloudCard();
    await waitFor(
      () => {
        expect(rowValue(card, 'גילוי הקלטות ב-Pupil Cloud')).toBe('הושלם');
      },
      { timeout: 4000 },
    );
    expect(rowValue(card, 'גילוי אחרון שהושלם')).not.toBe('טרם בוצע');
    expect(Number(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט'))).toBeGreaterThan(10);
    expect(counter(card, 'מוני הקלטות', 'הקלטות שכבר סונכרנו')).toBe('7');
    expect(Number(counter(card, 'מוני הקלטות', 'הקלטות חדשות'))).toBeGreaterThan(0);
    expect(Number(counter(card, 'מוני הקלטות', 'נבדקים ללא התאמה'))).toBeGreaterThan(0);
    expect(counter(card, 'מוני הקלטות', 'שגיאות בשליפה')).toBe('1');
  });

  it('imports only explicitly approved, safe recordings, unclassified, after confirmation', async () => {
    const view = await openDemo();
    const before = await view.repository.getDataset();
    const dialog = await openWizard(view);
    expect(within(dialog).getByText(/מצב הדגמה: הרשימה סינתטית/)).toBeInTheDocument();
    expect(counter(dialog, 'סיכום הקליטה', 'כפילויות אפשריות')).not.toBe('0');

    // שלב 4 ללא בחירה: הייבוא חסום.
    await goToStep(view, dialog, 'אישור וייבוא');
    expect(within(dialog).getByRole('button', { name: 'ייבוא 0 הקלטות' })).toBeDisabled();

    await goToStep(view, dialog, 'זיהוי נבדקים');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    // הנבדק/ת 09902 נשמר/ת עם האפס המוביל; הקוד עם שני Wearers ממתין לבדיקה.
    expect(within(dialog).getByRole('checkbox', { name: /אישור יצירת נבדק\/ת בקוד 09902/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /אישור יצירת נבדק\/ת בקוד 9904/ })).toBeDisabled();

    await goToStep(view, dialog, 'אישור וייבוא');
    const importButton = within(dialog).getByRole('button', { name: /^ייבוא \d+ הקלטות$/ });
    const count = Number(/\d+/.exec(importButton.textContent)?.[0]);
    expect(count).toBeGreaterThan(0);
    expect(importButton).toBeDisabled();
    // עד לאישור המפורש לא נשמר דבר.
    expect(await view.repository.getDataset()).toEqual(before);

    await view.user.click(within(dialog).getByRole('checkbox', { name: /בדקתי את השיוך/ }));
    await view.user.click(within(dialog).getByRole('button', { name: `ייבוא ${String(count)} הקלטות` }));
    expect(await within(dialog).findByText('הייבוא הושלם.', { exact: false })).toBeInTheDocument();

    const after = await view.repository.getDataset();
    const added = (after?.recordings ?? []).filter(
      (entry) => !(before?.recordings ?? []).some((existing) => existing.id === entry.id),
    );
    expect(added).toHaveLength(count);
    expect(added.every((entry) => entry.conditionId === null && entry.qualityReview === 'not_reviewed')).toBe(true);
    const codes = listChildren(after?.participants ?? []).map((entry) => entry.code);
    expect(codes).toEqual(expect.arrayContaining(['007A', '9901', '09902', '9903a', '9903b']));
    expect(codes).not.toContain('9904');
    expect(codes).not.toContain('9902');
    // רשומות קיימות לא השתנו.
    for (const existing of before?.recordings ?? []) {
      expect(after?.recordings.find((entry) => entry.id === existing.id)).toEqual(existing);
    }

    await view.user.click(within(dialog).getByRole('button', { name: 'סגירת אשף הסנכרון' }));
    await waitFor(() => {
      expect(rowValue(pupilCloudCard(), 'סנכרון אחרון שהצליח')).not.toBe('טרם בוצע סנכרון');
    });
    expect(counter(pupilCloudCard(), 'מוני הקלטות', 'הקלטות הממתינות לסיווג')).toBe(String(count));
  });

  it('lets the researcher deselect a single recording, and saves nothing when the wizard is closed', async () => {
    const view = await openDemo();
    const before = await view.repository.getDataset();
    const dialog = await openWizard(view);
    await goToStep(view, dialog, 'שיוך לניסוי');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    const status = within(dialog).getByText(/^נבחרו \d+ הקלטות/);
    const selected = Number(/\d+/.exec(status.textContent)?.[0]);
    const [first] = within(dialog).getAllByRole('checkbox', { checked: true, name: /הקלטה 1/ });
    if (!first) throw new Error('No selected recording');
    await view.user.click(first);
    expect(within(dialog).getByText(/^נבחרו \d+ הקלטות/)).toHaveTextContent(`נבחרו ${String(selected - 1)} הקלטות`);
    await view.user.click(within(dialog).getByRole('button', { name: 'סגירת אשף הסנכרון' }));
    expect(await view.repository.getDataset()).toEqual(before);
  });
});

const unusedMethod = (): never => {
  throw new Error('not used');
};

/** שער "חי" לבדיקות: מחזיר גילוי ותוצאת סנכרון מדומים. */
class FakeLiveGateway implements PupilCloudGateway {
  readonly checkRecordingAssets = unusedMethod;
  readonly downloadRecordingData = unusedMethod;
  readonly listEnrichments = unusedMethod;
  readonly downloadEnrichment = unusedMethod;
  readonly mode = 'live';
  readonly features = { connectionTest: true, discovery: true, serverSync: true, diagnostics: true, acquisition: false };
  status: PupilCloudStatus = { ...EMPTY_PUPIL_CLOUD_STATUS, connection: 'connected' };
  discovery: RecordingDiscovery = liveDiscovery([]);
  failure: PupilCloudError | null = null;
  syncResult: RecordingSyncResult | null = null;
  readonly discoverRecordings = vi.fn((options?: DiscoveryOptions) => {
    if (this.failure) return Promise.reject(this.failure);
    options?.onProgress?.({ processed: 0, total: this.discovery.projectRecordingCount });
    return Promise.resolve(this.discovery);
  });
  readonly synchronize = vi.fn((request: RecordingSyncRequest) =>
    Promise.resolve(
      this.syncResult ?? {
        state: 'synchronized' as const,
        reason: null,
        created: { participants: request.participants.length, sessions: request.sessions.length, recordings: request.recordings.length },
        items: request.recordings.map((entry) => ({ recordingId: entry.recordingId, outcome: 'created' as const, issue: null })),
      },
    ),
  );

  readonly diagnoseRecording = vi.fn((request: PupilDiagnosticsRequest) =>
    this.failure ? Promise.reject(this.failure) : Promise.resolve(buildDemoDiagnostics(request, '2026-12-21T10:00:00.000Z')),
  );

  getStatus() {
    return Promise.resolve(this.status);
  }

  checkConnection() {
    return this.failure ? Promise.reject(this.failure) : Promise.resolve(this.status);
  }

  recordSynchronization() {
    this.status = { ...this.status, lastSyncedAt: '2026-12-18T10:05:00.000Z' };
    return Promise.resolve();
  }
}

function liveRecording(n: number, overrides: Partial<DiscoveredRecording> = {}): DiscoveredRecording {
  return {
    cloudId: `44444444-4444-4444-8444-${n.toString().padStart(12, '0')}`,
    retrieval: 'retrieved',
    issues: [],
    participantCode: '8775',
    wearerRef: 'aaaaaaaaaaaaaaaa',
    recordedAt: '2026-03-10T08:15:30Z',
    localDate: '2026-03-10',
    localTime: '10:15:30',
    durationSeconds: 300,
    processing: 'processed',
    availability: 'available',
    ...overrides,
  };
}

function liveDiscovery(recordings: DiscoveredRecording[], overrides: Partial<RecordingDiscovery> = {}): RecordingDiscovery {
  return {
    projectRecordingCount: recordings.length,
    recordings,
    complete: true,
    stopReason: null,
    stopDetail: null,
    retryAfterSeconds: null,
    discoveredAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

async function openDatabase(
  role: 'viewer' | 'researcher' | 'admin',
  pupilCloud: PupilCloudGateway | ((studyId: string) => PupilCloudGateway) =
    new NotConfiguredPupilCloudGateway(),
  dataOrigin: 'synthetic' | 'imported' | 'study' = 'synthetic',
) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  auth.studies = [{ ...STUDY_A, dataOrigin }];
  const view = renderDatabaseApp({ auth, route: '/integrations', dataset: integrationDataset, pupilCloud });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('region', { name: /Pupil Cloud/ });
  return view;
}

describe('integrations page (database)', () => {
  it('shows a clear not-configured state, disables every Pupil Cloud action and sends no request', async () => {
    const gateway = new NotConfiguredPupilCloudGateway();
    const discover = vi.spyOn(gateway, 'discoverRecordings');
    await openDatabase('admin', gateway);
    const card = pupilCloudCard();

    expect(await within(card).findByText('החיבור ל-Pupil Cloud טרם הוגדר.')).toBeInTheDocument();
    expect(within(card).getAllByText('טרם הוגדר').length).toBeGreaterThan(0);
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    expect(rowValue(card, 'חיבור למסד הנתונים')).toBe('מסד הנתונים מחובר');
    for (const name of ['בדיקת חיבור', 'חיפוש הקלטות', 'סנכרון הקלטות']) {
      expect(within(card).getByRole('button', { name })).toBeDisabled();
    }
    expect(within(card).getByRole('button', { name: 'רענון נתונים' })).toBeEnabled();
    expect(within(card).queryByText(/מצב הדגמה/)).not.toBeInTheDocument();
    expect(discover).not.toHaveBeenCalled();
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('distinguishes a failed discovery from an empty project, and never shows zero for a failure', async () => {
    const gateway = new FakeLiveGateway();
    gateway.failure = new PupilCloudError('unavailable', 'upstream_unavailable');
    const view = await openDatabase('researcher', gateway);
    const card = pupilCloudCard();

    await view.user.click(within(card).getByRole('button', { name: 'חיפוש הקלטות' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(/^שליפת הנתונים נכשלה\./);
    expect(rowValue(card, 'גילוי הקלטות ב-Pupil Cloud')).toBe('שליפת הנתונים נכשלה');
    expect(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט')).toBe('–');
    expect(counter(card, 'מוני הקלטות', 'הקלטות חדשות')).toBe('–');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    gateway.failure = null;
    gateway.discovery = liveDiscovery([]);
    await view.user.click(within(card).getByRole('button', { name: 'חיפוש הקלטות' }));
    expect(await within(card).findByText('אין הקלטות בפרויקט המחקר.')).toBeInTheDocument();
    expect(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט')).toBe('0');
    expect(rowValue(card, 'גילוי הקלטות ב-Pupil Cloud')).toBe('הושלם');
  });

  it('reports a partial discovery as partial, with its reason', async () => {
    const gateway = new FakeLiveGateway();
    gateway.discovery = liveDiscovery([liveRecording(1)], {
      projectRecordingCount: 68,
      complete: false,
      stopReason: 'rate_limited',
      stopDetail: 'rate_limited',
      retryAfterSeconds: 60,
    });
    const view = await openDatabase('researcher', gateway);
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'חיפוש הקלטות' }));
    const card = pupilCloudCard();
    expect(await within(card).findByText(/^הגילוי חלקי: נבדקו 1 מתוך 68 הקלטות\./)).toBeInTheDocument();
    expect(rowValue(card, 'גילוי הקלטות ב-Pupil Cloud')).toMatch(/^הושלם חלקית/);
    // גילוי חלקי אינו נרשם כגילוי שהושלם.
    expect(rowValue(card, 'גילוי אחרון שהושלם')).toBe('טרם בוצע');
    expect(counter(card, 'מוני הקלטות', 'שגיאות בשליפה')).toBe('67');
  });

  it('offers no discovery or synchronisation to a viewer', async () => {
    const gateway = new FakeLiveGateway();
    await openDatabase('viewer', gateway);
    const card = pupilCloudCard();
    expect(within(card).getByRole('button', { name: 'חיפוש הקלטות' })).toBeDisabled();
    expect(within(card).queryByRole('button', { name: 'סנכרון הקלטות' })).not.toBeInTheDocument();
    expect(within(card).getByText(/גילוי וסנכרון זמינים לחוקרים ולמנהלי המחקר בלבד\./)).toBeInTheDocument();
    expect(gateway.discoverRecordings).not.toHaveBeenCalled();
  });

  it('blocks importing into a synthetic study and sends no synchronisation request', async () => {
    const gateway = new FakeLiveGateway();
    gateway.discovery = liveDiscovery([liveRecording(1)]);
    const view = await openDatabase('researcher', gateway, 'synthetic');
    expect(within(pupilCloudCard()).getByText(/המחקר מסווג כנתונים סינתטיים/)).toBeInTheDocument();
    const dialog = await openWizard(view);
    await goToStep(view, dialog, 'זיהוי נבדקים');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    await goToStep(view, dialog, 'אישור וייבוא');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/המחקר מסווג כנתונים סינתטיים/);
    expect(within(dialog).queryByRole('checkbox', { name: /בדקתי את השיוך/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'ייבוא 1 הקלטות' })).toBeDisabled();
    expect(gateway.synchronize).not.toHaveBeenCalled();
  });

  it('sends the approved references to the server in one request and reports the outcome', async () => {
    const gateway = new FakeLiveGateway();
    gateway.discovery = liveDiscovery([
      liveRecording(1),
      liveRecording(2, { recordedAt: '2026-03-10T08:17:30Z', localTime: '10:17:30', durationSeconds: 61.5 }),
      liveRecording(3, { participantCode: '007A', wearerRef: 'bbbbbbbbbbbbbbbb', localDate: '2026-12-01' }),
    ]);
    const view = await openDatabase('researcher', gateway, 'study');
    const dialog = await openWizard(view);
    await goToStep(view, dialog, 'זיהוי נבדקים');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    await goToStep(view, dialog, 'אישור וייבוא');
    expect(within(dialog).getByText(/^ייווצרו 1 נבדקים חדשים ו-1 ניסויים חדשים\./)).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('checkbox', { name: /בדקתי את השיוך/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'ייבוא 3 הקלטות' }));
    expect(await within(dialog).findByText(/^הייבוא הושלם\./)).toBeInTheDocument();

    expect(gateway.synchronize).toHaveBeenCalledTimes(1);
    expect(gateway.synchronize).toHaveBeenCalledWith({
      participants: [{ ref: 'p1', code: '8775', dyadCode: expect.stringMatching(/^RL-D-\d{3}$/) as string }],
      sessions: [{ ref: 's1', participant: { ref: 'p1' }, localDate: '2026-03-10' }],
      recordings: [
        { recordingId: '44444444-4444-4444-8444-000000000003', session: { id: 'S-1' }, manual: false },
        { recordingId: '44444444-4444-4444-8444-000000000001', session: { ref: 's1' }, manual: false },
        { recordingId: '44444444-4444-4444-8444-000000000002', session: { ref: 's1' }, manual: false },
      ],
    });
    await view.user.click(within(dialog).getByRole('button', { name: 'סגירת אשף הסנכרון' }));
    expect(
      await within(pupilCloudCard()).findByText(/^הייבוא הושלם: נוצרו 3 הפניות להקלטות, 1 נבדקים חדשים ו-1 ניסויים חדשים\./),
    ).toBeInTheDocument();
    expect(rowValue(pupilCloudCard(), 'סנכרון אחרון שהצליח')).not.toBe('טרם בוצע סנכרון');
  });

  it('joins a recording from another date to the child\'s one experiment, flagged and never preselected', async () => {
    const gateway = new FakeLiveGateway();
    gateway.discovery = liveDiscovery([
      liveRecording(1, {
        participantCode: '007A',
        wearerRef: 'bbbbbbbbbbbbbbbb',
        recordedAt: '2026-12-08T08:15:30Z',
        localDate: '2026-12-08',
      }),
    ]);
    const view = await openDatabase('researcher', gateway, 'study');
    const dialog = await openWizard(view);
    await goToStep(view, dialog, 'זיהוי נבדקים');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    await goToStep(view, dialog, 'שיוך לניסוי');

    // אין ניסוי שני: ההקלטה מצורפת לניסוי היחיד של 007A ומסומנת.
    expect(within(dialog).getByText('הניסוי של הנבדק/ת')).toBeInTheDocument();
    expect(within(dialog).getByText('תאריך שונה מתאריך הניסוי')).toBeInTheDocument();
    expect(within(dialog).getByText(/^תאריך ההקלטות שונה מתאריך הניסוי השמור\./)).toBeInTheDocument();
    const clip = within(dialog).getByRole('checkbox', { name: /^הקלטה 1/ });
    // התאמה עם תאריך שונה אינה בטוחה: היא נבחרת רק ידנית.
    expect(clip).not.toBeChecked();
    await view.user.click(clip);

    await goToStep(view, dialog, 'אישור וייבוא');
    await view.user.click(within(dialog).getByRole('checkbox', { name: /בדקתי את השיוך/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'ייבוא 1 הקלטות' }));
    expect(await within(dialog).findByText(/^הייבוא הושלם\./)).toBeInTheDocument();
    expect(gateway.synchronize).toHaveBeenCalledWith({
      participants: [],
      sessions: [],
      // `manual: true`: השרת אינו דורש שתאריך ההקלטה יהיה זהה לתאריך השמור.
      recordings: [{ recordingId: '44444444-4444-4444-8444-000000000001', session: { id: 'S-1' }, manual: true }],
    });
  });

  it('stops and reports a refused request without claiming success', async () => {
    const gateway = new FakeLiveGateway();
    gateway.discovery = liveDiscovery([liveRecording(1)]);
    gateway.syncResult = {
      state: 'refused',
      reason: 'recording_refused',
      created: { participants: 0, sessions: 0, recordings: 0 },
      items: [{ recordingId: '44444444-4444-4444-8444-000000000001', outcome: 'refused', issue: 'participant_mismatch' }],
    };
    const view = await openDatabase('researcher', gateway, 'study');
    const dialog = await openWizard(view);
    await goToStep(view, dialog, 'זיהוי נבדקים');
    await view.user.click(within(dialog).getByRole('button', { name: /^בחירת כל ההתאמות הבטוחות/ }));
    await goToStep(view, dialog, 'אישור וייבוא');
    await view.user.click(within(dialog).getByRole('checkbox', { name: /בדקתי את השיוך/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'ייבוא 1 הקלטות' }));
    expect(await within(dialog).findByText(/^הייבוא נעצר\./)).toBeInTheDocument();
    expect(rowValue(pupilCloudCard(), 'סנכרון אחרון שהצליח')).toBe('טרם בוצע סנכרון');
  });

  it('keeps demo and live gateways apart', async () => {
    const live = new NotConfiguredPupilCloudGateway();
    const status = vi.spyOn(live, 'getStatus');
    const view = renderDatabaseApp({ route: '/integrations', pupilCloud: live });
    // מצב הדגמה מתוך מסך הכניסה: שער מדומה, ולא השער של מסד הנתונים.
    await view.user.click(await screen.findByRole('button', { name: 'המשך במצב הדגמה' }));
    expect(
      await within(await screen.findByRole('region', { name: /Pupil Cloud/ })).findByText('מצב הדגמה – ללא חיבור', {
        selector: 'span',
      }),
    ).toBeInTheDocument();
    expect(status).not.toHaveBeenCalled();
  });
});

const ALL_PASSED = {
  membership: 'passed',
  configuration: 'passed',
  study: 'passed',
  token: 'passed',
  workspace: 'passed',
  project: 'passed',
} as const;

/** תשובה מדומה של `pupil-connection-test` (קודים בלבד, כמו בשרת). */
function serverAnswer(body: Record<string, unknown>, status = 200): EdgeFunctionResponse {
  return {
    kind: 'response',
    status,
    body: {
      state: 'connected',
      reason: null,
      checks: ALL_PASSED,
      projectRecordingCount: null,
      retryAfterSeconds: null,
      checkedAt: '2026-12-18T10:00:00.000Z',
      ...body,
    },
  };
}

function liveGateway(answer: () => EdgeFunctionResponse | Promise<EdgeFunctionResponse>) {
  const invoke = vi.fn<EdgeFunctionInvoker>(() => Promise.resolve(answer()));
  const created: string[] = [];
  const factory = (studyId: string) => {
    created.push(studyId);
    return new EdgeFunctionPupilCloudGateway(invoke, studyId);
  };
  return { invoke, factory, created };
}

async function runCheck(view: { user: ReturnType<typeof renderApp>['user'] }) {
  await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
  return within(pupilCloudCard()).findByText(/^תוצאת הבדיקה/);
}

describe('integrations page (database, live connection test)', () => {
  it('starts unchecked and sends nothing on its own', async () => {
    const live = liveGateway(() => serverAnswer({ projectRecordingCount: 3 }));
    await openDatabase('admin', live.factory);
    const card = pupilCloudCard();

    expect(await within(card).findByText('טרם נבדק', { selector: 'span' })).toBeInTheDocument();
    expect(live.created).toEqual([STUDY_A.id]);
    expect(live.invoke).not.toHaveBeenCalled();
    expect(rowValue(card, 'פרויקט מחקר')).toBe('daniel test');
    expect(rowValue(card, 'אימות הפרויקט')).toBe('טרם אומת');
    expect(within(card).getByRole('button', { name: 'בדיקת חיבור' })).toBeEnabled();
    expect(within(card).getByRole('button', { name: 'חיפוש הקלטות' })).toBeEnabled();
    expect(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט')).toBe('–');
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('reports a connection only after the server verified the research project', async () => {
    const live = liveGateway(() => serverAnswer({ projectRecordingCount: 12 }));
    const view = await openDatabase('admin', live.factory);
    const card = pupilCloudCard();

    expect(await runCheck(view)).toHaveTextContent(
      'תוצאת הבדיקה: מחובר. אסימון הגישה, סביבת העבודה ופרויקט המחקר אומתו בצד השרת.',
    );
    expect(within(card).getByText('מחובר', { selector: 'span' })).toBeInTheDocument();
    expect(rowValue(card, 'אימות הפרויקט')).toBe('אומת בצד השרת');
    expect(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט')).toBe('12');
    const steps = within(card).getByRole('region', { name: 'שלבי בדיקת החיבור האחרונה' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(6);
    expect(within(steps).getAllByText('– עבר')).toHaveLength(6);
    // הדפדפן שולח את מזהה המחקר בלבד – לא סביבת עבודה, לא פרויקט ולא כתובת.
    expect(live.invoke).toHaveBeenCalledTimes(1);
    expect(live.invoke).toHaveBeenCalledWith('pupil-connection-test', { studyId: STUDY_A.id });
    // החיבור ל-Pupil Cloud נפרד מהחיבור למסד הנתונים.
    expect(rowValue(card, 'חיבור למסד הנתונים')).toBe('מסד הנתונים מחובר');
  });

  it.each([
    [
      'partial',
      { state: 'partial', reason: 'upstream_timeout', checks: { ...ALL_PASSED, project: 'incomplete' } },
      'חיבור חלקי',
      'Pupil Cloud לא השיב בזמן. אפשר לנסות שוב.',
      'האימות לא הושלם',
    ],
    [
      'project_not_verified',
      { state: 'project_not_verified', reason: 'project_name_mismatch', checks: { ...ALL_PASSED, project: 'failed' } },
      'פרויקט המחקר לא אומת',
      'שם הפרויקט שהוגדר אינו daniel test. ייתכן שהוגדר מזהה של פרויקט של מחקר אחר.',
      'לא אומת',
    ],
    [
      'unauthorized',
      {
        state: 'unauthorized',
        reason: 'token_rejected',
        checks: { ...ALL_PASSED, token: 'failed', workspace: 'not_run', project: 'not_run' },
      },
      'הרשאה חסרה',
      'Pupil Cloud דחה את אסימון הגישה שהוגדר בשרת.',
      'טרם אומת',
    ],
    [
      'error',
      {
        state: 'error',
        reason: 'upstream_unavailable',
        checks: { ...ALL_PASSED, token: 'incomplete', workspace: 'incomplete', project: 'not_run' },
      },
      'שגיאת חיבור',
      'Pupil Cloud אינו זמין כעת.',
      'טרם אומת',
    ],
  ])('shows the %s state with its reason and never "connected"', async (_name, body, label, message, verification) => {
    const live = liveGateway(() => serverAnswer(body));
    const view = await openDatabase('admin', live.factory);
    const card = pupilCloudCard();
    const result = await runCheck(view);

    expect(result).toHaveTextContent(`תוצאת הבדיקה: ${label}.`);
    expect(result).toHaveTextContent(message);
    expect(within(card).getByText(label, { selector: 'span' })).toBeInTheDocument();
    expect(rowValue(card, 'אימות הפרויקט')).toBe(verification);
    expect(counter(card, 'מוני הקלטות', 'הקלטות בפרויקט')).toBe('–');
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
  });

  it('reports a disabled integration as not configured', async () => {
    const live = liveGateway(() =>
      serverAnswer({
        state: 'not_configured',
        reason: 'integration_disabled',
        checks: { ...ALL_PASSED, configuration: 'failed', study: 'not_run', token: 'not_run', workspace: 'not_run', project: 'not_run' },
      }),
    );
    const view = await openDatabase('admin', live.factory);
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
    const card = pupilCloudCard();
    expect(await within(card).findByText('טרם הוגדר', { selector: 'span' })).toBeInTheDocument();
    expect(within(card).getByText('החיבור ל-Pupil Cloud טרם הוגדר.')).toBeInTheDocument();
    expect(
      within(card).getByText('השילוב עם Pupil Cloud מושבת בהגדרות השרת (ברירת המחדל). לא נשלחה בקשה ל-Pupil Cloud.'),
    ).toBeInTheDocument();
    // מנהל/ת יכול/ה לבדוק שוב לאחר שההגדרות יושלמו.
    expect(within(card).getByRole('button', { name: 'בדיקת חיבור' })).toBeEnabled();
  });

  it('reports a function that is not deployed as not configured', async () => {
    const live = liveGateway(() => ({ kind: 'response', status: 404, body: null }));
    const view = await openDatabase('admin', live.factory);
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
    expect(
      await within(pupilCloudCard()).findByText('שירות בדיקת החיבור (Supabase Edge Function) טרם הותקן בפרויקט.'),
    ).toBeInTheDocument();
  });

  it('shows the retry delay after a rate limit', async () => {
    const live = liveGateway(() =>
      serverAnswer({
        state: 'error',
        reason: 'rate_limited',
        retryAfterSeconds: 120,
        checks: { ...ALL_PASSED, token: 'incomplete', workspace: 'incomplete', project: 'not_run' },
      }),
    );
    const view = await openDatabase('admin', live.factory);
    expect(await runCheck(view)).toHaveTextContent(
      'תוצאת הבדיקה: שגיאת חיבור. Pupil Cloud הגביל זמנית את מספר הבקשות. יש להמתין לפני בדיקה נוספת. אפשר לנסות שוב בעוד 120 שניות.',
    );
  });

  it('rejects an inconsistent "connected" answer and a network failure', async () => {
    let answer: EdgeFunctionResponse = serverAnswer({ checks: { ...ALL_PASSED, project: 'failed' } });
    const live = liveGateway(() => answer);
    const view = await openDatabase('admin', live.factory);
    expect(await runCheck(view)).toHaveTextContent('התקבלה תשובה בלתי צפויה, ולכן ההגדרות לא אומתו.');
    expect(within(pupilCloudCard()).queryByText('מחובר')).not.toBeInTheDocument();

    answer = { kind: 'network_error' };
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
    expect(
      await within(pupilCloudCard()).findByText(/לא ניתן היה להגיע לשירות בדיקת החיבור\./),
    ).toBeInTheDocument();
  });

  it('shows the checking state while the server works', async () => {
    let release: (value: EdgeFunctionResponse) => void = () => undefined;
    const live = liveGateway(
      () =>
        new Promise<EdgeFunctionResponse>((resolve) => {
          release = resolve;
        }),
    );
    const view = await openDatabase('admin', live.factory);
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
    const card = pupilCloudCard();
    expect(await within(card).findByText('בודק חיבור', { selector: 'span' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'בדיקת חיבור' })).toBeDisabled();
    release(serverAnswer({ projectRecordingCount: 0 }));
    expect(await within(card).findByText('מחובר', { selector: 'span' })).toBeInTheDocument();
  });

  it.each(['researcher', 'viewer'] as const)('offers the check to administrators only (%s)', async (role) => {
    const live = liveGateway(() => serverAnswer({}));
    await openDatabase(role, live.factory);
    const card = pupilCloudCard();
    const check = within(card).getByRole('button', { name: 'בדיקת חיבור' });
    expect(check).toBeDisabled();
    expect(within(card).getByText(/בדיקת החיבור זמינה למנהלי המחקר בלבד\./)).toBeInTheDocument();
    expect(await within(card).findByText('טרם נבדק', { selector: 'span' })).toBeInTheDocument();
    expect(live.invoke).not.toHaveBeenCalled();
  });
});
