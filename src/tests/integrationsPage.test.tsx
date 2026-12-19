import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
  StudyDataset,
} from '../models';
import {
  EdgeFunctionPupilCloudGateway,
  EMPTY_PUPIL_CLOUD_STATUS,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  type EdgeFunctionInvoker,
  type EdgeFunctionResponse,
  type PupilCloudGateway,
} from '../repositories';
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
 * הנתונים – השער החי (Edge Function), שבדיקות אלה מזינות בתשובות מדומות. אין פנייה לרשת.
 */

// תאומים 007A ו-007B ונבדק 012. לתנאי האנגלית של 007A אין הקלטה – ההקלטה הסינתטית
// הראשונה ברשימה (demo-cloud-0001) היא הקלטה חדשה עבורו.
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

async function openDemo() {
  const view = renderApp({ route: '/integrations', dataset: integrationDataset() });
  await within(await screen.findByRole('region', { name: /Pupil Cloud/ })).findByText(
    'מצב הדגמה – ללא חיבור',
    { selector: 'span' },
  );
  return view;
}

async function openPreview(view: { user: ReturnType<typeof renderApp>['user'] }) {
  await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'תצוגה מקדימה' }));
  return screen.findByRole('dialog', { name: 'תצוגה מקדימה של סנכרון הקלטות' }, { timeout: 3000 });
}

describe('integrations page (demo)', () => {
  it('shows a simulated state – never a connection – with the research project and link counts', async () => {
    await openDemo();
    const card = pupilCloudCard();
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    const value = (label: string) => within(card).getByText(label).nextElementSibling?.textContent;
    expect(value('פרויקט מחקר')).toBe('daniel test');
    expect(value('אימות הפרויקט')).toBe('סימולציה בנתונים סינתטיים – ללא בדיקה מול Pupil Cloud');
    expect(within(card).queryByText(/תווית/)).not.toBeInTheDocument();
    expect(value('הקלטות מקושרות')).toBe('7');
    expect(value('הקלטות לא מקושרות')).toBe('1');
    expect(value('סנכרון אחרון')).toBe('לא בוצע');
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

  it('summarises a search by category', async () => {
    const view = await openDemo();
    await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'חיפוש הקלטות חדשות' }));
    expect(
      await within(pupilCloudCard()).findByText(/^נמצאו \d+ הקלטות: הקלטות חדשות 1, התאמות עמומות/, undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
  });

  it('previews every category and never offers to approve an ambiguous match', async () => {
    const view = await openDemo();
    const dialog = await openPreview(view);
    for (const heading of [
      'הקלטות חדשות',
      'התאמות עמומות',
      'נבדקים שלא נמצאו',
      'כפילויות אפשריות',
      'הקלטות שכבר מקושרות',
    ]) {
      expect(within(dialog).getByRole('heading', { level: 3, name: new RegExp(heading) })).toBeInTheDocument();
    }
    expect(within(dialog).getByText(/מצב הדגמה: הרשימה סינתטית/)).toBeInTheDocument();

    // תווית ללא סיומת תאומים: שני הקודים מוצגים, ואף אחד אינו נבחר.
    const twin = within(dialog).getByText('חסרה סיומת התאומים (למשל A או B)').closest('li');
    if (!twin) throw new Error('The ambiguous twin item is missing');
    const twinItem = twin.parentElement?.closest('li');
    if (!twinItem) throw new Error('The ambiguous twin item is missing');
    expect(within(twinItem).getByText('007A')).toBeInTheDocument();
    expect(within(twinItem).getByText('007B')).toBeInTheDocument();
    expect(within(twinItem).queryByRole('button', { name: 'אישור' })).not.toBeInTheDocument();
    expect(within(twinItem).getByRole('button', { name: 'דחייה' })).toBeInTheDocument();

    // רק פריט חדש אחד ניתן לאישור.
    expect(within(dialog).getAllByRole('button', { name: 'אישור' })).toHaveLength(1);
  });

  it('saves only individually approved recordings, after confirmation', async () => {
    const view = await openDemo();
    const before = (await view.repository.getDataset())?.recordings.length;
    const dialog = await openPreview(view);
    const syncButton = within(dialog).getByRole('button', { name: 'סנכרון 0 הקלטות שאושרו' });
    expect(syncButton).toBeDisabled();

    const decision = within(dialog).getByRole('group', { name: 'החלטה על ההקלטה demo-cloud-0001' });
    await view.user.click(within(decision).getByRole('button', { name: 'אישור' }));
    expect(within(decision).getByRole('button', { name: 'אישור' })).toHaveAttribute('aria-pressed', 'true');
    await view.user.click(within(dialog).getByRole('button', { name: 'סנכרון 1 הקלטות שאושרו' }));

    const confirm = await screen.findByRole('dialog', { name: 'סנכרון ההקלטות שאושרו' });
    // עד לאישור לא נשמר דבר.
    expect((await view.repository.getDataset())?.recordings.length).toBe(before);
    await view.user.click(within(confirm).getByRole('button', { name: 'שמירת 1 הפניות' }));

    expect(
      await within(pupilCloudCard()).findByText(/נשמרו 1 הפניות חדשות להקלטות/),
    ).toBeInTheDocument();
    const recordings = (await view.repository.getDataset())?.recordings ?? [];
    expect(recordings).toHaveLength((before ?? 0) + 1);
    expect(recordings.find((entry) => entry.pupilCloudId === 'demo-cloud-0001')).toMatchObject({
      sessionId: 'S-1',
      conditionId: 'S-1:english',
      availability: 'available',
      qualityReview: 'not_reviewed',
      mapping: 'not_started',
      aoiAnnotation: 'not_started',
      qualityFlags: [],
    });
    await waitFor(
      () => {
        expect(within(pupilCloudCard()).getByText('סנכרון אחרון').nextElementSibling?.textContent).not.toBe(
          'לא בוצע',
        );
      },
      { timeout: 3000 },
    );
  });

  it('saves nothing when every candidate is rejected', async () => {
    const view = await openDemo();
    const before = await view.repository.getDataset();
    const dialog = await openPreview(view);
    const decision = within(dialog).getByRole('group', { name: 'החלטה על ההקלטה demo-cloud-0001' });
    await view.user.click(within(decision).getByRole('button', { name: 'דחייה' }));
    expect(within(dialog).getByRole('button', { name: 'סנכרון 0 הקלטות שאושרו' })).toBeDisabled();
    await view.user.click(within(dialog).getByRole('button', { name: 'סגירה' }));
    expect(within(pupilCloudCard()).getByRole('button', { name: 'סנכרון הקלטות' })).toBeDisabled();
    expect(await view.repository.getDataset()).toEqual(before);
  });
});

/** שער "חי" לבדיקות בלבד, המדמה שירות עתידי שגם מאתר הקלטות (שלב 9). */
class FakeLiveGateway implements PupilCloudGateway {
  readonly mode = 'live';
  readonly features = { connectionTest: true, discovery: true };
  status: PupilCloudStatus = { ...EMPTY_PUPIL_CLOUD_STATUS, connection: 'connected' };
  listing: PupilCloudRecordingCandidate[] = [];
  failure: PupilCloudError | null = null;
  readonly listRecordings = vi.fn(() =>
    this.failure ? Promise.reject(this.failure) : Promise.resolve(this.listing),
  );

  getStatus() {
    return Promise.resolve(this.status);
  }

  checkConnection() {
    return this.failure ? Promise.reject(this.failure) : Promise.resolve(this.status);
  }

  recordSynchronization() {
    return Promise.resolve();
  }
}

async function openDatabase(
  role: 'viewer' | 'researcher' | 'admin',
  pupilCloud: PupilCloudGateway | ((studyId: string) => PupilCloudGateway) =
    new NotConfiguredPupilCloudGateway(),
) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/integrations', dataset: integrationDataset, pupilCloud });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('region', { name: /Pupil Cloud/ });
  return view;
}

describe('integrations page (database)', () => {
  it('shows a clear not-configured state, disables every action and sends no request', async () => {
    const gateway = new NotConfiguredPupilCloudGateway();
    const list = vi.spyOn(gateway, 'listRecordings');
    await openDatabase('admin', gateway);
    const card = pupilCloudCard();

    expect(await within(card).findByText('החיבור ל-Pupil Cloud טרם הוגדר.')).toBeInTheDocument();
    expect(within(card).getAllByText('טרם הוגדר').length).toBeGreaterThan(0);
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    for (const name of ['בדיקת חיבור', 'חיפוש הקלטות חדשות', 'תצוגה מקדימה', 'סנכרון הקלטות']) {
      expect(within(card).getByRole('button', { name })).toBeDisabled();
    }
    expect(within(card).queryByText(/מצב הדגמה/)).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
    // אין בקשה לאסימון גישה.
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('reports an unavailable service without showing a connection or substitute data', async () => {
    const gateway = new FakeLiveGateway();
    gateway.status = { ...gateway.status, connection: 'error', reason: 'upstream_unavailable' };
    gateway.failure = new PupilCloudError('unavailable');
    const view = await openDatabase('researcher', gateway);
    const card = pupilCloudCard();

    expect(await within(card).findByText('שגיאת חיבור', { selector: 'span' })).toBeInTheDocument();
    await view.user.click(within(card).getByRole('button', { name: 'חיפוש הקלטות חדשות' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'השירות אינו זמין כעת, ולא התקבלו נתונים.',
    );
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lets a viewer preview, but not approve or synchronise', async () => {
    const gateway = new FakeLiveGateway();
    gateway.listing = [
      {
        cloudId: 'cloud-new-1',
        participantLabel: '007A',
        recordedOn: '2026-12-01',
        conditionType: 'english',
        durationSeconds: 250,
      },
    ];
    const view = await openDatabase('viewer', gateway);
    const card = pupilCloudCard();
    expect(within(card).queryByRole('button', { name: 'סנכרון הקלטות' })).not.toBeInTheDocument();

    await view.user.click(within(card).getByRole('button', { name: 'תצוגה מקדימה' }));
    const dialog = await screen.findByRole('dialog', { name: 'תצוגה מקדימה של סנכרון הקלטות' });
    expect(within(dialog).getByText(/תצוגה לקריאה בלבד/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'אישור' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /סנכרון/ })).not.toBeInTheDocument();
    // סימולציה אינה מוצגת כאשר השער אינו מדומה.
    expect(within(dialog).queryByText(/מצב הדגמה/)).not.toBeInTheDocument();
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

function rowValue(card: HTMLElement, label: string) {
  return within(card).getByText(label).nextElementSibling?.textContent;
}

async function runCheck(view: { user: ReturnType<typeof renderApp>['user'] }) {
  await view.user.click(within(pupilCloudCard()).getByRole('button', { name: 'בדיקת חיבור' }));
  return within(pupilCloudCard()).findByText(/^תוצאת הבדיקה/);
}

describe('integrations page (database, live connection test)', () => {
  it('starts unchecked, sends nothing on its own and keeps discovery disabled', async () => {
    const live = liveGateway(() => serverAnswer({ projectRecordingCount: 3 }));
    await openDatabase('admin', live.factory);
    const card = pupilCloudCard();

    expect(await within(card).findByText('טרם נבדק', { selector: 'span' })).toBeInTheDocument();
    expect(live.created).toEqual([STUDY_A.id]);
    expect(live.invoke).not.toHaveBeenCalled();
    expect(rowValue(card, 'פרויקט מחקר')).toBe('daniel test');
    expect(rowValue(card, 'אימות הפרויקט')).toBe('טרם אומת');
    expect(within(card).getByRole('button', { name: 'בדיקת חיבור' })).toBeEnabled();
    for (const name of ['חיפוש הקלטות חדשות', 'תצוגה מקדימה', 'סנכרון הקלטות']) {
      expect(within(card).getByRole('button', { name })).toBeDisabled();
    }
    expect(within(card).getByText('גילוי הקלטות וסנכרון מ-Pupil Cloud אינם פעילים בשלב זה.')).toBeInTheDocument();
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
    expect(rowValue(card, 'הקלטות בפרויקט')).toBe('12');
    const steps = within(card).getByRole('region', { name: 'שלבי הבדיקה האחרונה' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(6);
    expect(within(steps).getAllByText('– עבר')).toHaveLength(6);
    // הדפדפן שולח את מזהה המחקר בלבד – לא סביבת עבודה, לא פרויקט ולא כתובת.
    expect(live.invoke).toHaveBeenCalledTimes(1);
    expect(live.invoke).toHaveBeenCalledWith('pupil-connection-test', { studyId: STUDY_A.id });
    // גם לאחר חיבור מאומת, גילוי הקלטות וסנכרון אינם פעילים בשלב זה.
    expect(within(card).getByRole('button', { name: 'חיפוש הקלטות חדשות' })).toBeDisabled();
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
    expect(rowValue(card, 'הקלטות בפרויקט')).toBe('–');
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
