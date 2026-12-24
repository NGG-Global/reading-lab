import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StudyRole } from '../models';
import { ResearchFileMemory } from '../repositories';
import { demoRecordingArchive } from '../services/demoArchives';
import { FakeAcquisitionCloud } from './fakeAcquisitionCloud';
import { at, child, datasetOf, recording, session } from './fixtures';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/** "נתוני מחקר" בחלונית ההקלטה ומשיכה קבוצתית (שלב 18D.4). נתונים סינתטיים בלבד. */

const ref = (n: number) => `00000000-0000-4000-8000-0000000000a${String(n)}`;
const dataset = datasetOf({
  participants: [child('RL-C-007')],
  sessions: [session('S-1', 'RL-C-007')],
  recordings: [
    recording('R-1', 'S-1', null, { pupilCloudId: ref(1), durationSeconds: 100 }),
    recording('R-2', 'S-1', null, { pupilCloudId: ref(2), durationSeconds: 200 }),
    recording('R-3', 'S-1', null, { pupilCloudId: ref(3), durationSeconds: 60 }),
    recording('R-4', 'S-1', null, { pupilCloudId: null }),
  ],
});
const enabled = () => new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });

async function cloud() {
  const fake = new FakeAcquisitionCloud();
  for (const n of [1, 2, 3]) {
    const bytes = await demoRecordingArchive(dataset, ref(n));
    if (bytes === null) throw new Error('synthetic archive expected');
    fake.recordings.set(ref(n), bytes);
  }
  return fake;
}

async function openAs(role: StudyRole, memory: ResearchFileMemory, fake: FakeAcquisitionCloud) {
  const auth = new FakeAuthRepository();
  auth.studies = [STUDY_A];
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({
    auth,
    route: '/recordings',
    dataset: () => dataset,
    researchFiles: new Map([[STUDY_A.id, memory]]),
    pupilCloud: fake,
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('button', { name: /R-1/ });
  return view;
}
type View = Awaited<ReturnType<typeof openAs>>;

async function openDrawer(view: View, id: string) {
  await view.user.click(screen.getByRole('button', { name: new RegExp(id) }));
  return screen.findByRole('dialog', { name: `הקלטה ${id}` });
}
function asset(drawer: HTMLElement, name: string): HTMLElement {
  const row = within(drawer)
    .getAllByRole('listitem')
    .find((entry) => within(entry).queryByText(name, { exact: true }) !== null && entry.textContent.includes('מקור:'));
  if (row === undefined) throw new Error(`no asset ${name}`);
  return row;
}
const queue = () => screen.getByRole('region', { name: 'משיכת נתונים מ-Pupil Cloud' });

describe('the research data section of a recording', () => {
  it('separates source from storage, checks, pulls, and opens the stored file', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const fake = await cloud();
    const view = await openAs('researcher', memory, fake);
    const drawer = await openDrawer(view, 'R-1');
    expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('מקור: טרם נבדק');
    expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('אחסון: לא שמור');
    expect(asset(drawer, 'וידאו הסצנה')).toHaveTextContent('מקור: לא נתמך');
    expect(asset(drawer, 'וידאו הסצנה')).toHaveTextContent('וידאו אינו נמשך');

    await view.user.click(within(drawer).getByRole('button', { name: 'בדיקת נתונים זמינים בענן' }));
    await waitFor(() => {
      expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('מקור: זמין ב-Pupil Cloud');
    });
    await view.user.click(within(drawer).getByRole('button', { name: 'משיכת נתונים' }));
    const dialog = await screen.findByRole('dialog', { name: 'משיכת נתונים מ-Pupil Cloud' });
    // קובץ המבט הגדול אינו מסומן מראש.
    expect(within(dialog).getByRole('checkbox', { name: /^מבט גולמי/ })).not.toBeChecked();
    expect(within(dialog).getByLabelText('סיכום לפני המשיכה')).toHaveTextContent('נפח שמירה משוערלא ידוע');
    expect(memory.files).toEqual([]);
    await view.user.click(within(dialog).getByRole('button', { name: /^משיכה ושמירה/ }));
    await waitFor(() => {
      expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('אחסון: שמור במערכת');
    });
    expect(memory.files.every((file) => file.kind !== 'raw_gaze' && file.recordingIds.join() === 'R-1')).toBe(true);
    await waitFor(() => {
      expect(memory.acquisitions).toEqual([expect.objectContaining({ source: 'recording_data', evidence: 'specification', recordingId: 'R-1', outcome: 'stored' })]);
    });
    expect(await within(drawer).findByText('משיכות קודמות')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'משיכת נתונים חסרים' })).toBeDisabled();

    await view.user.click(within(drawer).getByRole('button', { name: 'פתיחת קובץ: קיבועים גולמיים' }));
    expect(await screen.findByRole('dialog', { name: /קיבועים גולמיים/ })).toBeInTheDocument();
    expect(window.location.href).not.toContain('R-1');
  });

  it('never presents a refusal or an unread answer as missing data', async () => {
    const fake = await cloud();
    fake.recordings.delete(ref(1));
    const view = await openAs('researcher', enabled(), fake);
    const drawer = await openDrawer(view, 'R-1');
    await view.user.click(within(drawer).getByRole('button', { name: 'בדיקת נתונים זמינים בענן' }));
    await waitFor(() => {
      expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('אין ללמוד מכך שהנתונים חסרים');
    });
  });

  it('retries a failed transfer without storing twice', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const fake = await cloud();
    fake.failures.push('transfer_interrupted');
    const view = await openAs('researcher', memory, fake);
    const drawer = await openDrawer(view, 'R-1');
    await view.user.click(within(drawer).getByRole('button', { name: 'משיכת נתונים חסרים' }));
    const dialog = await screen.findByRole('dialog', { name: 'משיכת נתונים חסרים' });
    expect(within(dialog).queryByRole('checkbox', { name: /למשוך שוב/ })).not.toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: /^משיכה ושמירה/ }));
    await view.user.click(await within(drawer).findByRole('button', { name: 'ניסיון חוזר' }));
    await waitFor(() => {
      expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('אחסון: שמור במערכת');
    });
    expect(fake.downloads).toEqual([ref(1), ref(1)]);
    await waitFor(() => {
      expect(memory.acquisitions?.map((entry) => entry.outcome)).toEqual(['failed', 'stored']);
    });
    expect(new Set(memory.files.map((file) => file.sha256)).size).toBe(memory.files.length);
  });

  it('offers a viewer nothing to pull, and explains a closed switch', async () => {
    const viewer = await openAs('viewer', enabled(), await cloud());
    expect(screen.queryByRole('group', { name: 'משיכת נתונים לכמה הקלטות' })).not.toBeInTheDocument();
    const drawer = await openDrawer(viewer, 'R-1');
    expect(within(drawer).queryByRole('button', { name: /משיכת נתונים|בדיקת נתונים/ })).not.toBeInTheDocument();
    expect(asset(drawer, 'קיבועים גולמיים')).toHaveTextContent('אחסון: לא מוצג לתפקיד שלך');
    viewer.unmount();
    const closed = await openAs('researcher', new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: false }), await cloud());
    const second = await openDrawer(closed, 'R-1');
    expect(within(second).queryByRole('button', { name: 'משיכת נתונים' })).not.toBeInTheDocument();
    expect(second).toHaveTextContent('שמירת נתוני מעקב גולמיים כבויה במחקר');
  });
});

describe('pulling several recordings', () => {
  async function startAll(view: View) {
    await view.user.click(screen.getByRole('button', { name: /^בחירת כל ההקלטות המוצגות/ }));
    await view.user.click(screen.getByRole('button', { name: 'משיכת נתונים להקלטות שנבחרו (4)' }));
    const dialog = await screen.findByRole('dialog', { name: 'משיכת נתונים מ-Pupil Cloud' });
    const summary = within(dialog).getByLabelText('סיכום לפני המשיכה');
    expect(summary).toHaveTextContent('הקלטות שנבחרו4');
    expect(summary).toHaveTextContent('הקלטות למשיכה3');
    expect(dialog).toHaveTextContent('אין מזהה של Pupil Cloud: 1');
    await view.user.click(within(dialog).getByRole('button', { name: /^משיכה ושמירה/ }));
  }

  it('previews, runs one at a time, and one failure leaves the others stored', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const fake = await cloud();
    fake.recordings.set(ref(2), new Uint8Array([1, 2, 3]));
    const view = await openAs('researcher', memory, fake);
    await startAll(view);
    await within(queue()).findByText('משיכת הנתונים הסתיימה');
    expect(within(queue()).getByText(/^3 מתוך 3/)).toBeInTheDocument();
    expect(within(queue()).getByRole('button', { name: 'ניסיון חוזר: R-2' })).toBeInTheDocument();
    const owners = new Set(memory.files.flatMap((file) => file.recordingIds));
    expect([...owners].sort()).toEqual(['R-1', 'R-3']);
    expect(memory.acquisitions?.map((entry) => [entry.recordingId, entry.outcome])).toEqual([
      ['R-1', 'stored'],
      ['R-2', 'failed'],
      ['R-3', 'stored'],
    ]);
    // חזרה על אותה פעולה אינה מורידה שוב את מה שנשמר.
    const before = fake.downloads.length;
    await view.user.click(within(queue()).getByRole('button', { name: 'סגירה' }));
    await view.user.click(screen.getByRole('button', { name: 'משיכת נתונים להקלטות שנבחרו (4)' }));
    const again = await screen.findByRole('dialog', { name: 'משיכת נתונים מ-Pupil Cloud' });
    expect(within(again).getByLabelText('סיכום לפני המשיכה')).toHaveTextContent('הקלטות למשיכה1');
    expect(again).toHaveTextContent('כל מה שנבחר כבר שמור: 2');
    expect(fake.downloads).toHaveLength(before);
  });

  it('stops the queue on a rate limit and continues only on request', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const fake = await cloud();
    fake.failures.push('rate_limited');
    const view = await openAs('researcher', memory, fake);
    await startAll(view);
    await within(queue()).findByText('המשיכה נעצרה');
    expect(fake.downloads).toEqual([ref(1)]);
    await view.user.click(within(queue()).getByRole('button', { name: 'המשך המשיכה' }));
    await within(queue()).findByText('משיכת הנתונים הסתיימה');
    expect(fake.downloads).toHaveLength(3);
  });

  it('cancels everything and stores nothing more', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const fake = await cloud();
    fake.hold = new Promise(() => undefined);
    const view = await openAs('researcher', memory, fake);
    await startAll(view);
    await view.user.click(await within(queue()).findByRole('button', { name: 'ביטול הכול' }));
    await within(queue()).findByText('משיכת הנתונים הסתיימה');
    expect(fake.downloads).toHaveLength(1);
    expect(memory.files).toEqual([]);
  });

  it('selects a single recording with a labelled checkbox', async () => {
    const view = await openAs('researcher', enabled(), await cloud());
    await view.user.click(at(screen.getAllByRole('checkbox', { name: 'בחירת ההקלטה R-2 למשיכת נתונים' }), 0));
    expect(screen.getByRole('button', { name: 'משיכת נתונים להקלטות שנבחרו (1)' })).toBeEnabled();
  });
});
