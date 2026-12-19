import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChildParticipant } from '../models';
import { TEMPLATE_HEADERS } from '../services/importFields';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { child, datasetOf } from './fixtures';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  STUDY_B,
  studyDataset,
  TEST_EMAIL,
  TEST_PASSWORD,
  type FakeDatabase,
} from './renderDatabaseApp';

/*
 * עבודה משותפת במסד הנתונים (שלב 8), מעל מסד נתונים מדומה בזיכרון. חוקר/ת אחר/ת
 * מדומה בכתיבה ישירה למסד הנתונים, כמו דפדפן נוסף. אין פנייה לרשת.
 */

type View = ReturnType<typeof renderDatabaseApp>;

async function signIn(view: View) {
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
}

function appHeader(): HTMLElement {
  const [header] = screen.getAllByRole('banner');
  if (!header) throw new Error('The application header is missing');
  return header;
}

function syncStatus(): HTMLElement {
  const status = within(appHeader())
    .getAllByRole('status')
    .find((element) =>
      /מחובר|מסנכרן|נשמר בהצלחה|שגיאה בשמירה|אין חיבור/.test(element.textContent),
    );
  if (!status) throw new Error('The connection status is missing');
  return status;
}

async function openSignedIn(options: Parameters<typeof renderDatabaseApp>[0] = {}) {
  const view = renderDatabaseApp({ route: '/participants', ...options });
  await signIn(view);
  await screen.findByRole('region', { name: 'טבלת הנבדקים' });
  return view;
}

function asRole(role: 'viewer' | 'researcher' | 'admin') {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  return auth;
}

async function openChild(view: View, code: string) {
  await view.user.click(screen.getByRole('button', { name: `פתיחת פרטי הנבדק ${code}` }));
  return screen.findByRole('dialog', { name: `נבדק ${code}` });
}

async function storedChild(view: View, id: string): Promise<ChildParticipant | undefined> {
  const participants = await view.databaseOf(STUDY_A.id).store.listParticipants();
  return participants.find(
    (participant): participant is ChildParticipant =>
      participant.role === 'child' && participant.id === id,
  );
}

/** עדכון של חוקר/ת אחר/ת, ישירות במסד הנתונים. */
async function updateByOtherResearcher(database: FakeDatabase, id: string, code: string) {
  const snapshot = await database.snapshot();
  const record = snapshot.dataset.participants.find((participant) => participant.id === id);
  if (record?.role !== 'child') throw new Error('Unknown child');
  await database.saveAsOtherResearcher([
    {
      kind: 'update',
      entity: 'participant',
      record: { ...record, code },
      expectedVersion: snapshot.versions[id] ?? 0,
    },
  ]);
}

describe('saving to the shared database', () => {
  it('reports success only after the database confirmed the save', async () => {
    const view = await openSignedIn();
    expect(syncStatus()).toHaveTextContent('מסד הנתונים מחובר');
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.clear(code);
    await view.user.type(code, '007C');

    let release = () => undefined as void;
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    repository.holdSave = new Promise((resolve) => {
      release = resolve;
    });
    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    // השמירה נשלחה ועדיין לא אושרה: אין הודעת הצלחה.
    expect(syncStatus()).toHaveTextContent('מסנכרן');
    expect(screen.queryByText('נשמר בהצלחה')).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'שמירה' })).toBeDisabled();

    release();
    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('נשמר בהצלחה');
    });
    expect((await storedChild(view, 'RL-C-007'))?.code).toBe('007C');
    // הטבלה ולוח הבקרה מחושבים מהנתונים שנשמרו.
    expect(within(screen.getByRole('region', { name: 'טבלת הנבדקים' })).getByText('007C')).toBeInTheDocument();
    expect(within(panel).getByText('אין שינויים שלא נשמרו.')).toBeInTheDocument();
  });

  it('sends one save only, however many times the button is pressed', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.type(code, 'D');

    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    let release = () => undefined as void;
    repository.holdSave = new Promise((resolve) => {
      release = resolve;
    });
    const save = within(panel).getByRole('button', { name: 'שמירה' });
    await view.user.click(save);
    await view.user.click(save);
    await view.user.keyboard('{Enter}');
    release();

    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('נשמר בהצלחה');
    });
    expect(repository.savedBatches).toHaveLength(1);
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(1);
  });

  it('keeps the form content on a network failure, and saves it on retry', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.clear(code);
    await view.user.type(code, '007N');

    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    repository.nextSaveFailure = 'network';
    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    expect(await within(panel).findByText(SAVE_FAILURE_MESSAGES.network)).toBeInTheDocument();
    expect(syncStatus()).toHaveTextContent('אין חיבור');
    expect(code).toHaveValue('007N');
    expect((await storedChild(view, 'RL-C-007'))?.code).toBe('007');

    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));
    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('נשמר בהצלחה');
    });
    expect((await storedChild(view, 'RL-C-007'))?.code).toBe('007N');
    expect(within(panel).queryByText(SAVE_FAILURE_MESSAGES.network)).not.toBeInTheDocument();
  });

  it('does not send a save while the browser is offline, and refreshes when it is back', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.type(code, 'F');
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');

    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(syncStatus()).toHaveTextContent('אין חיבור');
      await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));
      expect(await within(panel).findByText(SAVE_FAILURE_MESSAGES.network)).toBeInTheDocument();
      expect(repository.savedBatches).toHaveLength(0);
      expect(code).toHaveValue('007F');
    } finally {
      onLine.mockRestore();
    }

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('מסד הנתונים מחובר');
    });
    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));
    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('נשמר בהצלחה');
    });
    expect((await storedChild(view, 'RL-C-007'))?.code).toBe('007F');
  });

  it('shows a save error without quoting the server, and keeps the edit', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.type(code, 'E');
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    repository.nextSaveFailure = 'invalid';
    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    expect(await within(panel).findByRole('alert')).toHaveTextContent(SAVE_FAILURE_MESSAGES.invalid);
    expect(syncStatus()).toHaveTextContent('שגיאה בשמירה');
    expect(code).toHaveValue('007E');
  });
});

describe('two researchers editing the same record', () => {
  it('never overwrites the other update silently, and offers to load the latest version', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.clear(code);
    await view.user.type(code, '007-MINE');

    await updateByOtherResearcher(view.databaseOf(STUDY_A.id), 'RL-C-007', '007-THEIRS');
    await view.user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    const alert = await within(panel).findByText(/חוקר\/ת אחר\/ת עדכן\/ה/);
    expect(alert).toBeInTheDocument();
    // מה שהוזן נשאר בטופס, והעדכון של החוקר/ת האחר/ת נשאר במסד.
    expect(code).toHaveValue('007-MINE');
    expect((await storedChild(view, 'RL-C-007'))?.code).toBe('007-THEIRS');
    expect(within(panel).getByRole('button', { name: 'שמירה' })).toBeDisabled();

    await view.user.click(within(panel).getByRole('button', { name: 'טעינת הגרסה העדכנית' }));
    await waitFor(() => {
      expect(within(screen.getByRole('dialog', { name: /^נבדק/ })).getByRole('textbox', { name: 'קוד נבדק' })).toHaveValue('007-THEIRS');
    });
    expect(screen.queryByText(/חוקר\/ת אחר\/ת עדכן\/ה/)).not.toBeInTheDocument();
  });

  it('warns about an update that arrived with a refresh while editing', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await view.user.type(code, 'X');

    await updateByOtherResearcher(view.databaseOf(STUDY_A.id), 'RL-C-007', '007-THEIRS');
    await view.user.click(within(appHeader()).getByRole('button', { name: 'רענון הנתונים ממסד הנתונים' }));

    expect(await within(panel).findByText(/חוקר\/ת אחר\/ת עדכן\/ה/)).toBeInTheDocument();
    expect(code).toHaveValue('007X');
    expect(view.repositories[0]?.savedBatches).toEqual([]);
  });
});

describe('two researchers creating the same participant code', () => {
  it('refuses the second participant with that code and keeps the dialog content', async () => {
    const view = await openSignedIn();
    const database = view.databaseOf(STUDY_A.id);
    await view.user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });
    await view.user.type(within(dialog).getByRole('textbox', { name: 'קוד נבדק' }), '0777');

    // חוקר/ת אחר/ת שומר/ת נבדק/ת עם אותו קוד לפני הלחיצה על שמירה.
    await database.saveAsOtherResearcher([
      { kind: 'create', entity: 'participant', record: child('RL-C-777', { code: '0777' }) },
    ]);
    const savesBefore = database.saveCount;
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת הנבדק' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      SAVE_FAILURE_MESSAGES.duplicate,
    );
    expect(within(dialog).getByRole('textbox', { name: 'קוד נבדק' })).toHaveValue('0777');
    expect(database.saveCount).toBe(savesBefore);
    const codes = (await database.store.listParticipants()).flatMap((participant) =>
      participant.role === 'child' && participant.code === '0777' ? [participant.id] : [],
    );
    expect(codes).toEqual(['RL-C-777']);
    expect(syncStatus()).toHaveTextContent('שגיאה בשמירה');
  });
});

describe('synchronisation', () => {
  it('refreshes on request and shows the time of the last synchronisation', async () => {
    const view = await openSignedIn();
    expect(within(appHeader()).getAllByText(/סנכרון אחרון/).length).toBeGreaterThan(0);
    await updateByOtherResearcher(view.databaseOf(STUDY_A.id), 'RL-C-012', '012B');
    const table = screen.getByRole('region', { name: 'טבלת הנבדקים' });
    expect(within(table).queryByText('012B')).not.toBeInTheDocument();

    await view.user.click(within(appHeader()).getByRole('button', { name: 'רענון הנתונים ממסד הנתונים' }));
    expect(await within(table).findByText('012B')).toBeInTheDocument();
    expect(syncStatus()).toHaveTextContent('מסד הנתונים מחובר');
  });

  it('shows "no connection" when a refresh fails, and keeps the data on screen', async () => {
    const view = await openSignedIn();
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    const { AccessError } = await import('../repositories');
    repository.nextFailure = new AccessError('network');
    await view.user.click(within(appHeader()).getByRole('button', { name: 'רענון הנתונים ממסד הנתונים' }));

    await waitFor(() => {
      expect(syncStatus()).toHaveTextContent('אין חיבור');
    });
    expect(within(screen.getByRole('region', { name: 'טבלת הנבדקים' })).getByText('012A')).toBeInTheDocument();
  });
});

describe('roles', () => {
  it('lets a researcher create and update, but not archive', async () => {
    const view = await openSignedIn({ auth: asRole('researcher') });
    expect(screen.getByRole('button', { name: 'הוספת נבדק' })).toBeInTheDocument();
    const panel = await openChild(view, '007');
    expect(within(panel).getByRole('button', { name: 'שמירה' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    expect(within(appHeader()).getByText(/יצירה ועדכון/)).toBeInTheDocument();
  });

  it('lets an admin archive a participant, after confirmation', async () => {
    const view = await openSignedIn({ auth: asRole('admin') });
    const panel = await openChild(view, '007');
    await view.user.click(within(panel).getByRole('button', { name: 'העברה לארכיון' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת הנבדק לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));

    await waitFor(async () => {
      expect((await storedChild(view, 'RL-C-007'))?.archivedOn).not.toBeNull();
    });
    // הרשומה לא נמחקה.
    expect(await view.databaseOf(STUDY_A.id).store.listParticipants()).toHaveLength(2);
  });

  it('enforces the role on the server even for a request the interface would not send', async () => {
    const view = await openSignedIn({ auth: asRole('viewer') });
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    const snapshot = await repository.getSnapshot();
    const record = snapshot.dataset.participants[0];
    if (!record) throw new Error('No participant');
    await expect(
      repository.save([
        { kind: 'update', entity: 'participant', record, expectedVersion: snapshot.versions[record.id] ?? 0 },
      ]),
    ).rejects.toMatchObject({ reason: 'forbidden' });
  });
});

describe('research tasks', () => {
  it('creates a task assigned to a researcher of the study and linked to a child', async () => {
    const view = renderDatabaseApp({ route: '/tasks' });
    await signIn(view);
    await view.user.click(await screen.findByRole('button', { name: 'משימה חדשה' }));
    const dialog = await screen.findByRole('dialog', { name: 'משימה חדשה' });

    await view.user.type(within(dialog).getByRole('textbox', { name: 'כותרת המשימה' }), 'בקרת איכות');
    const assignee = within(dialog).getByRole('combobox', { name: 'קוד החוקר/ת האחראי/ת' });
    await view.user.type(assignee, 'RA-77');
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המשימה' }));
    expect(assignee).toHaveAccessibleDescription(/אינו של חוקר\/ת פעיל\/ה במחקר/);

    await view.user.clear(assignee);
    await view.user.type(assignee, 'RA-02');
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'קישור לילד/ה' }), '012A');
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המשימה' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'משימה חדשה' })).not.toBeInTheDocument();
    });
    const tasks = await view.databaseOf(STUDY_A.id).store.listTasks();
    expect(tasks).toEqual([
      expect.objectContaining({
        title: 'בקרת איכות',
        assigneeId: 'RA-02',
        participantId: 'RL-C-012',
        recordingId: null,
      }),
    ]);
    expect(screen.getByText('בקרת איכות')).toBeInTheDocument();
  });
});

describe('importing into the shared database', () => {
  it('imports new records only after preview and an extra confirmation, without undo', async () => {
    const view = renderDatabaseApp({ route: '/import-export' });
    await signIn(view);
    await screen.findByRole('heading', { level: 2, name: 'ייבוא מקובץ CSV' });
    expect(
      screen.getByRole('heading', { level: 2, name: 'ייצוא וגיבוי אינם זמינים במסד הנתונים' }),
    ).toBeInTheDocument();

    const text = [TEMPLATE_HEADERS.join(','), '1,0300,30,בת,,,לא', '2,007,31,בן,,,לא'].join('\r\n');
    await view.user.upload(
      screen.getByLabelText('קובץ CSV לייבוא'),
      new File([`\uFEFF${text}`], 'participants.csv', { type: 'text/csv' }),
    );
    await view.user.click(await screen.findByRole('button', { name: 'המשך לבדיקת תקינות' }));
    await view.user.click(await screen.findByRole('button', { name: 'המשך לאישור' }));
    await view.user.click(await screen.findByRole('button', { name: /אישור וייבוא/ }));

    const confirm = await screen.findByRole('dialog', { name: 'ייבוא למסד הנתונים המשותף' });
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(0);
    await view.user.click(within(confirm).getByRole('button', { name: 'ייבוא למסד הנתונים' }));

    expect(await screen.findByText('הייבוא הושלם.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ביטול הייבוא' })).not.toBeInTheDocument();
    const codes = (await view.databaseOf(STUDY_A.id).store.listParticipants()).flatMap((p) =>
      p.role === 'child' ? [p.code] : [],
    );
    // הקוד הקיים (007) דולג ולא נדרס; נוסף רק הנבדק החדש.
    expect(codes.sort()).toEqual(['007', '012A', '0300']);
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(1);
  });

  it('saves nothing when another researcher added one of the codes before confirmation', async () => {
    const view = renderDatabaseApp({ route: '/import-export' });
    await signIn(view);
    await screen.findByRole('heading', { level: 2, name: 'ייבוא מקובץ CSV' });
    const database = view.databaseOf(STUDY_A.id);

    const text = [TEMPLATE_HEADERS.join(','), '1,0400,30,בת,,,לא', '2,0401,31,בן,,,לא'].join('\r\n');
    await view.user.upload(
      screen.getByLabelText('קובץ CSV לייבוא'),
      new File([`\uFEFF${text}`], 'participants.csv', { type: 'text/csv' }),
    );
    await view.user.click(await screen.findByRole('button', { name: 'המשך לבדיקת תקינות' }));
    await view.user.click(await screen.findByRole('button', { name: 'המשך לאישור' }));
    expect(await screen.findByText('2 נבדקים חדשים ייווצרו.')).toBeInTheDocument();

    // חוקר/ת אחר/ת מוסיף/ה את אחד הקודים לפני האישור.
    await database.saveAsOtherResearcher([
      { kind: 'create', entity: 'participant', record: child('RL-C-400', { code: '0400' }) },
    ]);
    const savesBefore = database.saveCount;
    await view.user.click(screen.getByRole('button', { name: /אישור וייבוא/ }));
    const confirm = await screen.findByRole('dialog', { name: 'ייבוא למסד הנתונים המשותף' });
    await view.user.click(within(confirm).getByRole('button', { name: 'ייבוא למסד הנתונים' }));

    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.duplicate)).toBeInTheDocument();
    expect(database.saveCount).toBe(savesBefore);
    const codes = (await database.store.listParticipants()).flatMap((participant) =>
      participant.role === 'child' ? [participant.code] : [],
    );
    // שום רשומה מהקובץ לא נשמרה, והתצוגה מתעדכנת לפי הנתונים העדכניים.
    expect(codes).not.toContain('0401');
    expect(codes.filter((code) => code === '0400')).toHaveLength(1);
    expect(await screen.findByText('ייווצר נבדק חדש אחד.')).toBeInTheDocument();
    expect(screen.getByText('נבדקים קיימים – הרשומות אינן משתנות: 1')).toBeInTheDocument();
  });

  it('completes an existing participant against the version it was read at', async () => {
    const view = renderDatabaseApp({ route: '/import-export' });
    await signIn(view);
    await screen.findByRole('heading', { level: 2, name: 'ייבוא מקובץ CSV' });
    const database = view.databaseOf(STUDY_A.id);

    // הנבדקת 007 רשומה כבת וללא שאלון; הקובץ (בדוי) מציין בן ושאלון שמולא.
    const text = [TEMPLATE_HEADERS.join(','), '1,007,,בן,,,כן'].join('\r\n');
    await view.user.upload(
      screen.getByLabelText('קובץ CSV לייבוא'),
      new File([`\uFEFF${text}`], 'participants.csv', { type: 'text/csv' }),
    );
    await view.user.click(await screen.findByRole('button', { name: 'המשך לבדיקת תקינות' }));
    await view.user.click(
      await screen.findByRole('radio', { name: /השלמת מידע חסר לנבדקים קיימים/ }),
    );
    const replaceSex = () =>
      screen.getByRole('checkbox', { name: 'החלפה בערך מהקובץ – מין של נבדק 007' });
    await view.user.click(replaceSex());
    await view.user.click(screen.getByRole('button', { name: 'המשך לאישור' }));
    expect(
      await screen.findByRole('list', { name: 'ערכים קיימים שיוחלפו' }),
    ).toHaveTextContent('ערך שמור: בת; ערך חדש מהקובץ: בן');

    // חוקר/ת אחר/ת מעדכן/ת את הנבדקת לפני האישור.
    const before = await database.snapshot();
    const stored = before.dataset.participants.find((participant) => participant.id === 'RL-C-007');
    if (stored?.role !== 'child') throw new Error('Unknown child');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'participant',
        record: { ...stored, registeredOn: '2026-11-15' },
        expectedVersion: before.versions['RL-C-007'] ?? 0,
      },
    ]);
    const savesBefore = database.saveCount;

    const confirmCompletion = async () => {
      await view.user.click(
        screen.getByRole('button', { name: 'אישור והשלמת מידע לנבדק קיים אחד' }),
      );
      const dialog = await screen.findByRole('dialog', { name: 'ייבוא למסד הנתונים המשותף' });
      expect(dialog).toHaveTextContent('ערך קיים מוחלף רק במקום שבו נבחר במפורש');
      await view.user.click(within(dialog).getByRole('button', { name: 'ייבוא למסד הנתונים' }));
    };
    await confirmCompletion();

    // דבר לא נשמר; האשף חוזר לבדיקה מול הגרסה העדכנית, ובחירת ההחלפה מתאפסת.
    expect(
      await screen.findByRole('heading', { level: 3, name: 'שלב 3 מתוך 4: בדיקת תקינות' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/השתנו מאז שהנתונים נטענו, ולכן דבר לא נשמר/)).toBeInTheDocument();
    expect(database.saveCount).toBe(savesBefore);
    expect(replaceSex()).not.toBeChecked();
    expect((await storedChild(view, 'RL-C-007'))?.sex).toBe('female');

    await view.user.click(replaceSex());
    await view.user.click(screen.getByRole('button', { name: 'המשך לאישור' }));
    await screen.findByRole('list', { name: 'ערכים קיימים שיוחלפו' });
    await confirmCompletion();

    expect(await screen.findByText('הייבוא הושלם.')).toBeInTheDocument();
    expect(database.saveCount).toBe(savesBefore + 1);
    // ההחלפה שנבחרה נשמרה, והשינוי של החוקר/ת האחר/ת לא נדרס.
    expect(await storedChild(view, 'RL-C-007')).toMatchObject({
      sex: 'male',
      registeredOn: '2026-11-15',
    });
    const questionnaires = (await database.snapshot()).dataset.questionnaires;
    expect(questionnaires.map((entry) => [entry.childId, entry.status])).toEqual([
      ['RL-C-007', 'completed'],
    ]);
  });

  it('is not offered to a viewer', async () => {
    const view = renderDatabaseApp({ route: '/import-export', auth: asRole('viewer') });
    await signIn(view);
    expect(
      await screen.findByRole('heading', { level: 2, name: 'ייבוא וייצוא אינם זמינים' }),
    ).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('changing study and signing out', () => {
  it('clears the records of one study before another study is opened', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A), membershipIn(STUDY_B)];
    const view = renderDatabaseApp({
      route: '/settings',
      auth,
      dataset: (studyId) =>
        studyId === STUDY_B.id
          ? datasetOf({ participants: [child('RL-C-501', { code: '501' })] })
          : studyDataset(),
    });
    await signIn(view);
    await view.user.click(await screen.findByRole('button', { name: new RegExp(STUDY_A.name) }));
    await view.user.click(await screen.findByRole('button', { name: 'החלפת מחקר' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'בחירת מחקר' })).toBeInTheDocument();
    expect(view.repositories[0]?.isDisposed).toBe(true);
    expect(screen.queryByText('012A')).not.toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: new RegExp(STUDY_B.name) }));
    await view.user.click(await screen.findByRole('link', { name: 'נבדקים' }));
    expect(await screen.findByText('501')).toBeInTheDocument();
    expect(screen.queryByText('012A')).not.toBeInTheDocument();
    expect(view.repositories[1]?.scope.studyId).toBe(STUDY_B.id);
  });

  it('asks before signing out with unsaved changes', async () => {
    const view = await openSignedIn();
    const panel = await openChild(view, '007');
    await view.user.type(within(panel).getByRole('textbox', { name: 'קוד נבדק' }), 'Z');
    await view.user.click(within(appHeader()).getByRole('button', { name: 'יציאה' }));

    const warning = await screen.findByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    await view.user.click(within(warning).getByRole('button', { name: 'המשך עריכה' }));
    expect(within(panel).getByRole('textbox', { name: 'קוד נבדק' })).toHaveValue('007Z');
    expect(view.auth.signOutCalls).toEqual([]);
  });
});
