import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
  StudyDataset,
} from '../models';
import {
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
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
 * הנתונים – השער של שירותי מסד הנתונים, שכרגע אינו מוגדר. אין פנייה לרשת.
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
  it('shows a simulated state – never a connection – with the study label and link counts', async () => {
    await openDemo();
    const card = pupilCloudCard();
    expect(within(card).queryByText('מחובר')).not.toBeInTheDocument();
    expect(within(card).getByText('daniel test')).toBeInTheDocument();
    expect(within(card).getByText('סימולציה בנתונים סינתטיים')).toBeInTheDocument();
    const value = (label: string) => within(card).getByText(label).nextElementSibling?.textContent;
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

/** שער "חי" לבדיקות בלבד, המדמה את השירות העתידי בצד השרת. */
class FakeLiveGateway implements PupilCloudGateway {
  readonly mode = 'live';
  status: PupilCloudStatus = {
    connection: 'connected',
    workspace: 'configured',
    lastSyncedAt: null,
    checkedAt: null,
  };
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
  pupilCloud: PupilCloudGateway = new NotConfiguredPupilCloudGateway(),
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
    expect(within(card).getAllByText('לא הוגדר').length).toBeGreaterThan(0);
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
    gateway.status = { ...gateway.status, connection: 'unavailable', workspace: 'unknown' };
    gateway.failure = new PupilCloudError('unavailable');
    const view = await openDatabase('researcher', gateway);
    const card = pupilCloudCard();

    expect(await within(card).findByText('השירות אינו זמין', { selector: 'span' })).toBeInTheDocument();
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
