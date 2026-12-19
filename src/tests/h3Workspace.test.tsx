import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Decision, PageTurnCoding, StudyDataset } from '../models';
import { H3_FLAG_LABELS, SAVE_FAILURE_MESSAGES, VALIDATION_ERROR_LABELS } from '../utils/labels';
import { child, conditionsFor, datasetOf, h3Decision, observation, recording, session } from './fixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';
import { setViewportWidth } from './viewport';

/*
 * לשונית "הכרעת H3" בעמוד ההקלטות (שלב 10C). כל הנתונים בדויים: חמישה ילדים, לכל
 * אחד/ת מפגש אחד וקטע אחד בתנאי הכתב המומצא. 001 ו-002 – דפדוף עצמאי תקין שאושר
 * (משמאל לימין ומימין לשמאל); 003 – אין דפדוף (אושר); 004 – הפעולה הראשונה בסיוע
 * (אושרה); 005 – תחילת ההצגה לא צולמה, ללא הכרעה.
 */

const fictionalOf = (code: string) => `S-${code}:fictional_script`;

function caseOf(
  code: string,
  coding: Partial<PageTurnCoding>,
  decision: Partial<H3Decision> | null,
): { coding: PageTurnCoding; decision: H3Decision | null } {
  return {
    coding: observation(`PT-${code}`, fictionalOf(code), { recordingId: `R-${code}`, ...coding }),
    decision: decision === null ? null : h3Decision(`H3-${code}`, `RL-C-${code}`, { codingId: `PT-${code}`, ...decision }),
  };
}

function h3Dataset(): StudyDataset {
  const codes = ['001', '002', '003', '004', '005'];
  const cases = [
    caseOf('001', { direction: 'left_to_right' }, {}),
    caseOf('002', { direction: 'right_to_left' }, {}),
    caseOf('003', { direction: 'no_turn', assistance: 'unknown' }, {}),
    caseOf('004', { direction: 'left_to_right', assistance: 'assisted' }, {}),
    caseOf('005', { direction: 'right_to_left', startCaptured: 'no', firstTurnTimeMs: 8_600 }, null),
  ];
  return datasetOf({
    participants: codes.map((code) => child(`RL-C-${code}`, { code })),
    sessions: codes.map((code) => session(`S-${code}`, `RL-C-${code}`)),
    conditions: codes.flatMap((code) => conditionsFor(`S-${code}`, 'A')),
    recordings: codes.map((code) =>
      recording(`R-${code}`, `S-${code}`, fictionalOf(code), {
        recordedAt: '2026-12-01T09:00:00+02:00',
        classificationStatus: 'verified',
      }),
    ),
    pageTurnCodings: cases.map((entry) => entry.coding),
    h3Decisions: cases.flatMap((entry) => (entry.decision ? [entry.decision] : [])),
  });
}

type User = ReturnType<typeof renderApp>['user'];

async function openH3(user: User) {
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await user.click(screen.getByRole('tab', { name: /הכרעת H3/ }));
  return screen.findByRole('group', { name: 'סטטוס ההכרעה המוצג' });
}

async function showGroup(user: User, label: string) {
  const filters = screen.getByRole('group', { name: 'סטטוס ההכרעה המוצג' });
  await user.click(within(filters).getByRole('button', { name: label }));
}

function cardOf(code: string): HTMLElement {
  const card = screen
    .getAllByRole('listitem')
    .find((item) => item.querySelector('p')?.textContent === `נבדק ${code}`);
  if (!card) throw new Error(`no card for ${code}`);
  return card;
}

interface Download {
  filename: string;
  blob: Blob;
}
const downloads: Download[] = [];
let pendingBlob: Blob | null = null;

beforeEach(() => {
  downloads.length = 0;
  pendingBlob = null;
  // jsdom אינו מממש הורדות: הקובץ נלכד כאן בזיכרון.
  URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
    pendingBlob = blob instanceof Blob ? blob : null;
    return 'blob:reading-lab-test';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (pendingBlob) downloads.push({ filename: this.download, blob: pendingBlob });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function textOf(download: Download | undefined): Promise<string> {
  if (!download) throw new Error('no download');
  // ignoreBOM: סימן סדר הבתים נשמר בטקסט, כדי לבדוק שהוא קיים.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await download.blob.arrayBuffer());
}

describe('H3 adjudication tab (demo workspace)', () => {
  it('lists the children who need adjudication and decides only after an explicit selection with a reason', async () => {
    const view = renderApp({ route: '/recordings', dataset: h3Dataset() });
    await openH3(view.user);
    expect(screen.getByRole('tab', { name: 'הכרעת H3 (1)' })).toBeInTheDocument();
    const card = cardOf('005');
    expect(within(card).getByText(H3_FLAG_LABELS.start_not_captured)).toBeInTheDocument();
    expect(within(card).getByText('טרם הוכרע')).toBeInTheDocument();
    expect(within(card).getByText('hebrew_consistent = –')).toBeInTheDocument();

    await view.user.click(within(card).getByRole('button', { name: 'הכרעה' }));
    const dialog = await screen.findByRole('dialog', { name: 'הכרעת H3 · נבדק 005' });
    // אין בחירה מוקדמת, גם כשיש תצפית אחת בלבד.
    expect(within(dialog).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    expect(within(dialog).getByText('טרם נבחרה תצפית או החרגה.')).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת ההכרעה' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');
    expect(within(dialog).getByText(VALIDATION_ERROR_LABELS.required)).toBeInTheDocument();

    await view.user.click(within(dialog).getByRole('radio', { name: /^מפגש 1 · תצפית PT-005/ }));
    // יש דגל לבדיקה: הנימוק חובה.
    const reason = within(dialog).getByRole('combobox', { name: 'נימוק ההכרעה (חובה)' });
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת ההכרעה' }));
    expect(within(dialog).getByText(VALIDATION_ERROR_LABELS.reason_required)).toBeInTheDocument();
    expect((await view.repository.getDataset())?.h3Decisions).toHaveLength(4);

    await view.user.selectOptions(reason, 'start_verified');
    expect(within(dialog).getByText('first_turn = right_to_left, hebrew_consistent = 0')).toBeInTheDocument();
    expect(within(dialog).getByText(/המכריע\/ה:/)).toHaveTextContent('RA-01');
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת ההכרעה' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'הכרעת H3 · נבדק 005' })).not.toBeInTheDocument();
    });
    const decisions = (await view.repository.getDataset())?.h3Decisions ?? [];
    expect(decisions.find((decision) => decision.childId === 'RL-C-005')).toMatchObject({
      outcome: 'approved',
      codingId: 'PT-005',
      reason: 'start_verified',
      decidedBy: 'RA-01',
      archivedOn: null,
    });
    // ההכרעה אינה משנה את התצפית עצמה.
    expect((await view.repository.getDataset())?.pageTurnCodings.find((coding) => coding.id === 'PT-005')).toEqual(
      h3Dataset().pageTurnCodings.find((coding) => coding.id === 'PT-005'),
    );
    expect(screen.getByRole('tab', { name: 'הכרעת H3 (0)' })).toBeInTheDocument();
    await showGroup(view.user, 'נכלל בניתוח');
    expect(within(cardOf('005')).getByText('first_turn = right_to_left · hebrew_consistent = 0')).toBeInTheDocument();
  });

  it('exports two analysis rows and three exclusions with reason codes, matching the screen', async () => {
    const view = renderApp({ route: '/recordings', dataset: h3Dataset() });
    await openH3(view.user);
    await showGroup(view.user, 'כל הילדים');
    expect(within(cardOf('003')).getByText('לא היה דפדוף')).toBeInTheDocument();
    expect(within(cardOf('004')).getByText('הפעולה נעשתה בסיוע')).toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: 'הורדת קובץ הניתוח' }));
    await view.user.click(screen.getByRole('button', { name: 'הורדת דוח ההחרגות' }));
    expect(downloads.map((download) => download.filename)).toEqual(['H3_Binomial_Test.csv', 'Exclusions.csv']);
    expect(await textOf(downloads[0])).toBe(
      '\uFEFFparticipant_id,first_turn,hebrew_consistent\r\n001,left_to_right,1\r\n002,right_to_left,0\r\n',
    );
    expect(await textOf(downloads[1])).toBe(
      '\uFEFFparticipant_id,hypothesis,reason_code,detail_codes\r\n' +
        '003,H3,no_turn,\r\n004,H3,assisted,\r\n005,H3,needs_adjudication,start_not_captured\r\n',
    );
    // דבר מהייצוא אינו נשמר במאגר.
    expect((await view.repository.getDataset())?.h3Decisions).toHaveLength(4);
  });

  it('excludes a child with a reason, and archives a decision after confirmation', async () => {
    const view = renderApp({ route: '/recordings', dataset: h3Dataset() });
    await openH3(view.user);
    await view.user.click(within(cardOf('005')).getByRole('button', { name: 'הכרעה' }));
    const dialog = await screen.findByRole('dialog', { name: 'הכרעת H3 · נבדק 005' });
    await view.user.click(within(dialog).getByRole('radio', { name: /החרגת הילד\/ה מ-H3/ }));
    await view.user.selectOptions(
      within(dialog).getByRole('combobox', { name: 'נימוק ההכרעה (חובה)' }),
      'video_insufficient',
    );
    expect(within(dialog).getByText(/לא ייכנס\/תיכנס לקובץ הניתוח: הוחרג בהכרעה/)).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת ההכרעה' }));
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.h3Decisions.find((entry) => entry.childId === 'RL-C-005')).toMatchObject({
        outcome: 'excluded',
        codingId: null,
        reason: 'video_insufficient',
      });
    });

    await showGroup(view.user, 'נכלל בניתוח');
    await view.user.click(within(cardOf('001')).getByRole('button', { name: 'העברת ההכרעה לארכיון' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת הכרעה לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.h3Decisions.find((entry) => entry.id === 'H3-001')?.archivedOn).not.toBeNull();
    });
    // הילד/ה חוזר/ת לסטטוס "ממתין לאישור", והרשומה נשמרת.
    await showGroup(view.user, 'ממתין לאישור');
    expect(cardOf('001')).toBeInTheDocument();
  });

  it('stacks the cards and keeps every action reachable on a phone', async () => {
    setViewportWidth(390);
    const view = renderApp({ route: '/recordings', dataset: h3Dataset() });
    await openH3(view.user);
    expect(within(cardOf('005')).getByRole('button', { name: 'הכרעה' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'הורדת קובץ הניתוח' })).toBeInTheDocument();
  });
});

describe('H3 adjudication tab (shared database)', () => {
  async function openAs(role: 'viewer' | 'researcher' | 'admin') {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/recordings', dataset: h3Dataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await openH3(view.user);
    return view;
  }

  async function storedDecisions(view: ReturnType<typeof renderDatabaseApp>) {
    return (await view.databaseOf(STUDY_A.id).store.getDataset())?.h3Decisions ?? [];
  }

  it('lets a viewer read the outcomes, without deciding, archiving or exporting', async () => {
    const view = await openAs('viewer');
    expect(cardOf('005')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'הכרעה' })).not.toBeInTheDocument();
    await showGroup(view.user, 'כל הילדים');
    expect(screen.queryByRole('button', { name: 'תיקון ההכרעה' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /הורדת/ })).not.toBeInTheDocument();
    expect(screen.getByText(/הייצוא זמין במצב ההדגמה בלבד/)).toBeInTheDocument();
  });

  it('records a researcher’s decision under their own code, without archiving or exporting', async () => {
    const view = await openAs('researcher');
    await view.user.click(within(cardOf('005')).getByRole('button', { name: 'הכרעה' }));
    const dialog = await screen.findByRole('dialog', { name: 'הכרעת H3 · נבדק 005' });
    await view.user.click(within(dialog).getByRole('radio', { name: /^מפגש 1 · תצפית PT-005/ }));
    await view.user.selectOptions(
      within(dialog).getByRole('combobox', { name: 'נימוק ההכרעה (חובה)' }),
      'start_verified',
    );
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת ההכרעה' }));
    await waitFor(async () => {
      expect((await storedDecisions(view)).find((entry) => entry.childId === 'RL-C-005')).toMatchObject({
        codingId: 'PT-005',
        decidedBy: 'RA-01',
      });
    });
    expect(screen.queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /הורדת/ })).not.toBeInTheDocument();
  });

  it('lets an administrator archive a decision', async () => {
    const view = await openAs('admin');
    await showGroup(view.user, 'נכלל בניתוח');
    await view.user.click(within(cardOf('002')).getByRole('button', { name: 'העברת ההכרעה לארכיון' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת הכרעה לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect((await storedDecisions(view)).find((entry) => entry.id === 'H3-002')?.archivedOn).not.toBeNull();
    });
  });

  it('keeps the selection when another researcher changed the decision first', async () => {
    const view = await openAs('researcher');
    await showGroup(view.user, 'נכלל בניתוח');
    await view.user.click(within(cardOf('001')).getByRole('button', { name: 'תיקון ההכרעה' }));
    const dialog = await screen.findByRole('dialog', { name: 'הכרעת H3 · נבדק 001' });
    expect(within(dialog).getByRole('radio', { name: /^מפגש 1 · תצפית PT-001/ })).toBeChecked();
    await view.user.click(within(dialog).getByRole('radio', { name: /החרגת הילד\/ה מ-H3/ }));
    await view.user.selectOptions(
      within(dialog).getByRole('combobox', { name: 'נימוק ההכרעה (חובה)' }),
      'protocol_deviation',
    );

    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.snapshot();
    const current = snapshot.dataset.h3Decisions.find((entry) => entry.id === 'H3-001');
    if (!current) throw new Error('fixture has no decision');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'h3Decision',
        record: { ...current, reason: 'consensus_review' },
        expectedVersion: snapshot.versions[current.id] ?? 0,
      },
    ]);

    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת התיקון' }));
    expect(await within(dialog).findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /החרגת הילד\/ה מ-H3/ })).toBeChecked();
    expect((await storedDecisions(view)).find((entry) => entry.id === 'H3-001')).toMatchObject({
      outcome: 'approved',
      reason: 'consensus_review',
    });
  });

  it('refuses a decision recorded in another reviewer’s name', async () => {
    const view = await openAs('researcher');
    const repository = view.repositories[0];
    if (!repository) throw new Error('no repository');
    await expect(
      repository.save([
        {
          kind: 'create',
          entity: 'h3Decision',
          record: h3Decision('H3-005', 'RL-C-005', { codingId: 'PT-005', reason: 'start_verified', decidedBy: 'RA-02' }),
        },
      ]),
    ).rejects.toMatchObject({ reason: 'forbidden' });
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(0);
  });
});
