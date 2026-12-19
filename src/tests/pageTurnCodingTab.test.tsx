import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import {
  PAGE_TURN_DIRECTION_OPTION_LABELS,
  SAVE_FAILURE_MESSAGES,
  VALIDATION_ERROR_LABELS,
} from '../utils/labels';
import {
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  observation,
  pageTurnCoding,
  recording,
  session,
} from './fixtures';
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
 * לשונית קידוד הדפדוף (השערה H3) בכרטיס הנבדק/ת, בגרסת קידוד 2 (שלב 10C). כל הנתונים
 * בדויים: ילד/ה אחד/ת, מפגש אחד, והקלטה אחת שסווגה לתנאי הכתב המומצא.
 */

const FICTIONAL = 'S1:fictional_script';

function codingDataset(overrides: Partial<StudyDataset> = {}): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-001', { code: '001' }), caregiver('RL-P-001')],
    sessions: [session('S1', 'RL-C-001')],
    conditions: conditionsFor('S1', 'A'),
    recordings: [
      recording('RL-R-0001', 'S1', FICTIONAL, { recordedAt: '2026-12-01T09:00:00+02:00' }),
      recording('RL-R-0002', 'S1', 'S1:hebrew'),
    ],
    ...overrides,
  });
}

type User = ReturnType<typeof renderApp>['user'];

async function openCodingTab(user: User) {
  await screen.findByRole('region', { name: 'טבלת הנבדקים' });
  await user.click(screen.getByRole('button', { name: 'פתיחת פרטי הנבדק 001' }));
  const panel = await screen.findByRole('dialog', { name: 'נבדק 001' });
  await user.click(within(panel).getByRole('tab', { name: 'קידוד דפדוף' }));
  return panel;
}

function codingSection(panel: HTMLElement) {
  return within(panel).getByRole('region', { name: 'קידוד הדפדוף בכתב המומצא' });
}

async function openForm(user: User, panel: HTMLElement, button = 'רישום תצפית') {
  await user.click(within(panel).getByRole('button', { name: button }));
  return screen.findByRole('dialog', { name: /תצפית דפדוף$/ });
}

function group(form: HTMLElement, legend: string) {
  return within(form).getByRole('group', { name: legend });
}

const DIRECTION = 'תנועת הגיליון בפעולה הראשונה, מנקודת המבט של הילד/ה';
const ASSISTANCE = 'מי הפך/ה את הדף';
const START = 'האם הקטע מתעד את תחילת ההצגה של הספר?';
const MIDDLE = 'האם הספר הוגש לילד/ה פתוח באמצע?';
const TIME = 'זמן הפעולה בווידאו (לא חובה)';

async function choose(user: User, form: HTMLElement, legend: string, label: string) {
  const radio = within(group(form, legend))
    .getAllByRole('radio')
    .find((candidate) => candidate.closest('label')?.textContent.startsWith(label));
  if (!radio) throw new Error(`no choice "${label}" in "${legend}"`);
  await user.click(radio);
}

describe('page-turn coding tab (demo workspace)', () => {
  it('records an observation under the signed-in reviewer, with sides named from and to; the derived value is shown, not stored', async () => {
    const view = renderApp({ route: '/participants', dataset: codingDataset() });
    const panel = await openCodingTab(view.user);
    expect(within(codingSection(panel)).getByText('טרם נסקר')).toBeInTheDocument();

    const form = await openForm(view.user, panel);
    // אין שדה סוקר/ת: הסוקר/ת הוא/היא המשתמש/ת המחובר/ת (בהדגמה: RA-01).
    expect(within(form).queryByRole('combobox', { name: /מקודד|סוקר/ })).not.toBeInTheDocument();
    expect(within(form).getByText(/הסוקר\/ת:/)).toHaveTextContent('RA-01');
    // הזמן הוא זמן הנגן, לא חותמת הזמן של משקפי המעקב, ואינו מדויק לרמת פריים.
    expect(within(form).getByText(/אינו חותמת הזמן של משקפי המעקב/)).toHaveTextContent(
      'ואינו מדויק לרמת פריים',
    );
    // ללא בחירה אין שמירה: הטופס אינו מנחש ערך.
    const save = within(form).getByRole('button', { name: 'שמירת התצפית' });
    expect(save).toBeDisabled();

    // התוויות מציינות במפורש מאיזה צד לאיזה צד נע הגיליון.
    const directions = within(group(form, DIRECTION)).getAllByRole('radio');
    expect(directions.map((radio) => radio.getAttribute('value'))).toEqual([
      'left_to_right',
      'right_to_left',
      'no_turn',
      'unclear',
    ]);
    expect(PAGE_TURN_DIRECTION_OPTION_LABELS.left_to_right).toMatch(/^הדף עבר מצד שמאל .* אל צד ימין/);
    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.left_to_right);
    await view.user.click(save);
    // הסיוע חובה כשהיה דפדוף.
    expect(within(form).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');
    expect(group(form, ASSISTANCE)).toHaveAttribute('aria-invalid', 'true');
    expect(within(group(form, ASSISTANCE)).getByText(VALIDATION_ERROR_LABELS.required)).toBeInTheDocument();

    await choose(view.user, form, ASSISTANCE, 'הילד/ה הפך/ה את הדף לבד');
    await choose(view.user, form, START, 'כן');
    await choose(view.user, form, MIDDLE, 'כן');
    // מוצע רק הקטע שסווג לתנאי הכתב המומצא.
    const recordingSelect = within(form).getByRole('combobox', { name: 'הקטע שנצפה' });
    expect(
      within(recordingSelect)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['', 'RL-R-0001']);
    await view.user.selectOptions(recordingSelect, 'RL-R-0001');
    await view.user.type(within(form).getByRole('textbox', { name: TIME }), '1:05.25');
    // בכרטיס הנבדק אין נגן, ולכן אין קליטת זמן מהנגן.
    expect(within(form).queryByRole('button', { name: 'קליטת הזמן מהנגן המושהה' })).not.toBeInTheDocument();
    await view.user.click(save);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'רישום תצפית דפדוף' })).not.toBeInTheDocument();
    });
    const dataset = await view.repository.getDataset();
    expect(dataset?.pageTurnCodings).toEqual([
      expect.objectContaining({
        id: 'RL-PT-001',
        conditionId: FICTIONAL,
        recordingId: 'RL-R-0001',
        direction: 'left_to_right',
        assistance: 'independent',
        startCaptured: 'yes',
        presentedOpenAtMiddle: 'yes',
        firstTurnTimeMs: 65250,
        coderId: 'RA-01',
        codingVersion: '2',
        archivedOn: null,
      }),
    ]);
    expect(dataset?.pageTurnCodings[0]?.reviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Object.keys(dataset?.pageTurnCodings[0] ?? {})).not.toContain('hebrewConsistent');
    // אין הכרעה אוטומטית: תצפית שנרשמה עדיין אינה ערך לניתוח.
    expect(dataset?.h3Decisions).toEqual([]);

    const section = codingSection(panel);
    expect(within(section).getByText('נרשמה תצפית')).toBeInTheDocument();
    expect(within(section).getByText('ערך נגזר לתצפית זו (לא לניתוח)')).toBeInTheDocument();
    expect(within(section).getByText(/תואם כיוון קריאה עברי · מוסכמה 2/)).toBeInTheDocument();
    expect(within(section).getByText('1:05.250')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'תיקון התצפית RL-PT-001' })).toBeInTheDocument();
  });

  it('requires a recording for a time, refuses an unreadable time, and records no turn without assistance or time', async () => {
    const view = renderApp({ route: '/participants', dataset: codingDataset() });
    const panel = await openCodingTab(view.user);
    const form = await openForm(view.user, panel);
    const time = within(form).getByRole('textbox', { name: TIME });
    const save = within(form).getByRole('button', { name: 'שמירת התצפית' });

    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.right_to_left);
    await choose(view.user, form, ASSISTANCE, 'הילד/ה הפך/ה את הדף לבד');
    await view.user.type(time, '12.5');
    await view.user.click(save);
    expect(within(form).getByText(VALIDATION_ERROR_LABELS.time_requires_recording)).toBeInTheDocument();

    await view.user.selectOptions(within(form).getByRole('combobox', { name: 'הקטע שנצפה' }), 'RL-R-0001');
    await view.user.clear(time);
    await view.user.type(time, '12,5');
    await view.user.click(save);
    expect(within(form).getByText(VALIDATION_ERROR_LABELS.invalid_time)).toBeInTheDocument();
    expect((await view.repository.getDataset())?.pageTurnCodings).toEqual([]);

    // "לא היה דפדוף": אין פעולה שאפשר לסייע בה, ואין זמן לרשום.
    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.no_turn);
    expect(within(form).queryByRole('group', { name: ASSISTANCE })).not.toBeInTheDocument();
    expect(time).toBeDisabled();
    expect(time).toHaveValue('');
    await view.user.click(save);
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.pageTurnCodings).toEqual([
        expect.objectContaining({
          direction: 'no_turn',
          assistance: 'unknown',
          firstTurnTimeMs: null,
          startCaptured: 'unknown',
          presentedOpenAtMiddle: 'unknown',
        }),
      ]);
    });
  });

  it('keeps several active observations side by side, chooses none, and corrects only the reviewer’s own current-version observation', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({
        pageTurnCodings: [
          pageTurnCoding('RL-PT-001', FICTIONAL, { coderId: 'RA-01' }),
          observation('RL-PT-002', FICTIONAL, { coderId: 'RA-02', direction: 'unclear', assistance: 'unknown' }),
          observation('RL-PT-003', FICTIONAL, { coderId: 'RA-01', direction: 'right_to_left' }),
        ],
      }),
    });
    const panel = await openCodingTab(view.user);
    const section = codingSection(panel);

    expect(within(section).getByText('3 תצפיות פעילות')).toBeInTheDocument();
    expect(within(section).getByText(/המערכת אינה בוחרת ביניהן/)).toBeInTheDocument();
    expect(within(section).getByText(/חסר \(אין כיוון לניתוח\)/)).toBeInTheDocument();
    expect(within(section).getByText(/מנוגד לכיוון קריאה עברי · מוסכמה 2/)).toBeInTheDocument();
    // תצפית בגרסת קידוד 1 נשארת כפי שנרשמה; תצפית של סוקר/ת אחר/ת אינה מתוקנת כאן.
    expect(within(section).queryByRole('button', { name: 'תיקון התצפית RL-PT-001' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'תיקון התצפית RL-PT-002' })).not.toBeInTheDocument();
    await view.user.click(within(section).getByRole('button', { name: 'תיקון התצפית RL-PT-003' }));
    const form = await screen.findByRole('dialog', { name: 'תיקון תצפית דפדוף' });
    expect(within(group(form, DIRECTION)).getByRole('radio', { checked: true })).toHaveAttribute(
      'value',
      'right_to_left',
    );
    await choose(view.user, form, START, 'לא');
    await view.user.click(within(form).getByRole('button', { name: 'שמירת התיקון' }));
    await waitFor(async () => {
      const stored = (await view.repository.getDataset())?.pageTurnCodings ?? [];
      expect(stored.find((coding) => coding.id === 'RL-PT-003')).toMatchObject({
        startCaptured: 'no',
        coderId: 'RA-01',
        codingVersion: '2',
      });
    });
    expect(
      within(section).getByRole('button', { name: 'רישום תצפית נוספת (קטע או סוקר/ת נוסף/ת)' }),
    ).toBeInTheDocument();
  });

  it('archives an observation after confirmation; the record stays in the dataset', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({ pageTurnCodings: [observation('RL-PT-001', FICTIONAL)] }),
    });
    const panel = await openCodingTab(view.user);
    await view.user.click(
      within(panel).getByRole('button', { name: 'העברת התצפית RL-PT-001 לארכיון' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'העברת תצפית לארכיון' });
    expect(confirm).toHaveTextContent('הכרעת H3 שאישרה אותה תסומן כלא עדכנית');
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));

    await waitFor(() => {
      expect(within(codingSection(panel)).getByText('טרם נסקר')).toBeInTheDocument();
    });
    expect(within(codingSection(panel)).getByText('תצפית אחת הועברה לארכיון ואינה נספרת.')).toBeInTheDocument();
    const [stored] = (await view.repository.getDataset())?.pageTurnCodings ?? [];
    expect(stored?.id).toBe('RL-PT-001');
    expect(stored?.archivedOn).not.toBeNull();
  });

  it('does not offer an observation when the session has no fictional-script condition', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({
        conditions: conditionsFor('S1', 'A').filter((condition) => condition.type !== 'fictional_script'),
      }),
    });
    const panel = await openCodingTab(view.user);
    expect(within(panel).getByText(/חסרה רשומת תנאי לכתב המומצא/)).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /רישום תצפית/ })).not.toBeInTheDocument();
  });
});

describe('page-turn coding tab (shared database)', () => {
  type View = ReturnType<typeof renderDatabaseApp>;

  async function openAs(
    role: 'viewer' | 'researcher' | 'admin',
    dataset = codingDataset(),
    researcherCode: string | null = 'RA-01',
  ) {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role, researcherCode })];
    const view = renderDatabaseApp({ auth, route: '/participants', dataset: () => dataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    const panel = await openCodingTab(view.user);
    return { view, panel };
  }

  async function storedCodings(view: View) {
    return (await view.databaseOf(STUDY_A.id).store.getDataset())?.pageTurnCodings ?? [];
  }

  it('lets a viewer read the observations, without recording, correcting or archiving', async () => {
    const { panel } = await openAs(
      'viewer',
      codingDataset({ pageTurnCodings: [observation('RL-PT-001', FICTIONAL)] }),
    );
    expect(within(codingSection(panel)).getByText('RL-PT-001')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /רישום תצפית/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /תיקון התצפית/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
  });

  it('records a researcher’s observation under their own researcher code, without archiving', async () => {
    const { view, panel } = await openAs('researcher');
    const form = await openForm(view.user, panel);
    expect(within(form).getByText(/הסוקר\/ת:/)).toHaveTextContent('RA-01');
    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.right_to_left);
    await choose(view.user, form, ASSISTANCE, 'בסיוע');
    await view.user.click(within(form).getByRole('button', { name: 'שמירת התצפית' }));

    await waitFor(async () => {
      expect(await storedCodings(view)).toEqual([
        expect.objectContaining({
          direction: 'right_to_left',
          assistance: 'assisted',
          coderId: 'RA-01',
          codingVersion: '2',
        }),
      ]);
    });
    expect(within(codingSection(panel)).queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
  });

  it('does not save an observation for a membership without a researcher code', async () => {
    const { view, panel } = await openAs('researcher', codingDataset(), null);
    const form = await openForm(view.user, panel);
    expect(within(form).getByText(/לא הוגדר קוד חוקר\/ת/)).toBeInTheDocument();
    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.no_turn);
    expect(within(form).getByRole('button', { name: 'שמירת התצפית' })).toBeDisabled();
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(0);
  });

  it('lets an administrator archive an observation', async () => {
    const { view, panel } = await openAs(
      'admin',
      codingDataset({ pageTurnCodings: [observation('RL-PT-001', FICTIONAL, { coderId: 'RA-02' })] }),
    );
    await view.user.click(
      within(panel).getByRole('button', { name: 'העברת התצפית RL-PT-001 לארכיון' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'העברת תצפית לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect((await storedCodings(view))[0]?.archivedOn).not.toBeNull();
    });
  });

  it('keeps the form content when the observation changed in the meantime', async () => {
    const { view, panel } = await openAs(
      'researcher',
      codingDataset({ pageTurnCodings: [observation('RL-PT-001', FICTIONAL)] }),
    );
    await view.user.click(within(panel).getByRole('button', { name: 'תיקון התצפית RL-PT-001' }));
    const form = await screen.findByRole('dialog', { name: 'תיקון תצפית דפדוף' });
    await choose(view.user, form, DIRECTION, PAGE_TURN_DIRECTION_OPTION_LABELS.right_to_left);

    // שינוי מלשונית או ממכשיר אחר, לפני השמירה.
    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.snapshot();
    const current = snapshot.dataset.pageTurnCodings[0];
    if (!current) throw new Error('fixture has no coding');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'pageTurnCoding',
        record: { ...current, direction: 'unclear' },
        expectedVersion: snapshot.versions[current.id] ?? 0,
      },
    ]);

    await view.user.click(within(form).getByRole('button', { name: 'שמירת התיקון' }));
    expect(await within(form).findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    expect(within(group(form, DIRECTION)).getByRole('radio', { checked: true })).toHaveAttribute(
      'value',
      'right_to_left',
    );
    expect((await storedCodings(view))[0]?.direction).toBe('unclear');
  });
});
