import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { SAVE_FAILURE_MESSAGES, VALIDATION_ERROR_LABELS } from '../utils/labels';
import {
  caregiver,
  child,
  conditionsFor,
  datasetOf,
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
 * לשונית קידוד הדפדוף (השערה H3) בכרטיס הנבדק/ת. כל הנתונים בדויים: ילד/ה אחד/ת,
 * מפגש אחד, והקלטה אחת שסווגה לתנאי הכתב המומצא.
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

async function openForm(user: User, panel: HTMLElement, button = 'הוספת קידוד') {
  await user.click(within(panel).getByRole('button', { name: button }));
  return screen.findByRole('dialog', { name: /קידוד דפדוף$/ });
}

describe('page-turn coding tab (demo workspace)', () => {
  it('shows an uncoded condition as not reviewed and saves a raw coding; the derived value is shown, not stored', async () => {
    const view = renderApp({ route: '/participants', dataset: codingDataset() });
    const panel = await openCodingTab(view.user);
    expect(within(codingSection(panel)).getByText('טרם קודד')).toBeInTheDocument();

    const form = await openForm(view.user, panel);
    // ללא כיוון אין שמירה: הקידוד אינו מנחש ערך.
    await view.user.click(within(form).getByRole('button', { name: 'שמירת הקידוד' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');
    // בהדגמה אין חוקר/ת מחובר/ת, ולכן גם המקודד/ת חסר/ה.
    expect(within(form).getAllByText(VALIDATION_ERROR_LABELS.required)).toHaveLength(2);
    expect(
      within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' }),
    ).toHaveAttribute('aria-invalid', 'true');

    await view.user.selectOptions(
      within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' }),
      'left_to_right',
    );
    await view.user.selectOptions(
      within(form).getByRole('combobox', { name: 'הספר הוגש פתוח באמצע' }),
      'yes',
    );
    // מוצעת רק ההקלטה שסווגה לתנאי הכתב המומצא.
    const recordingSelect = within(form).getByRole('combobox', { name: 'ההקלטה שנצפתה' });
    expect(
      within(recordingSelect)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['', 'RL-R-0001']);
    await view.user.selectOptions(recordingSelect, 'RL-R-0001');
    await view.user.type(
      within(form).getByRole('textbox', { name: 'מועד הדפדוף בהקלטה (לא חובה)' }),
      '1:05.25',
    );
    await view.user.type(within(form).getByRole('combobox', { name: 'מקודד/ת (קוד חוקר/ת)' }), 'RA-02');
    await view.user.click(within(form).getByRole('button', { name: 'שמירת הקידוד' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'הוספת קידוד דפדוף' })).not.toBeInTheDocument();
    });
    const dataset = await view.repository.getDataset();
    expect(dataset?.pageTurnCodings).toEqual([
      expect.objectContaining({
        id: 'RL-PT-001',
        conditionId: FICTIONAL,
        recordingId: 'RL-R-0001',
        direction: 'left_to_right',
        presentedOpenAtMiddle: 'yes',
        firstTurnTimeMs: 65250,
        coderId: 'RA-02',
        codingVersion: '1',
        archivedOn: null,
      }),
    ]);
    expect(Object.keys(dataset?.pageTurnCodings[0] ?? {})).not.toContain('hebrewConsistent');

    const section = codingSection(panel);
    expect(within(section).getByText('קודד')).toBeInTheDocument();
    expect(within(section).getByText(/תואם כיוון קריאה עברי/)).toBeInTheDocument();
    expect(within(section).getByText('1:05.250')).toBeInTheDocument();
  });

  it('refuses an event time without a recording, and an event time when there was no page turn', async () => {
    const view = renderApp({ route: '/participants', dataset: codingDataset() });
    const panel = await openCodingTab(view.user);
    const form = await openForm(view.user, panel);
    const direction = within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' });
    const time = within(form).getByRole('textbox', { name: 'מועד הדפדוף בהקלטה (לא חובה)' });
    const save = within(form).getByRole('button', { name: 'שמירת הקידוד' });

    await view.user.selectOptions(direction, 'right_to_left');
    await view.user.type(time, '12.5');
    await view.user.click(save);
    expect(within(form).getByText(VALIDATION_ERROR_LABELS.time_requires_recording)).toBeInTheDocument();

    await view.user.selectOptions(direction, 'no_turn');
    await view.user.selectOptions(
      within(form).getByRole('combobox', { name: 'ההקלטה שנצפתה' }),
      'RL-R-0001',
    );
    await view.user.click(save);
    expect(within(form).getByText(VALIDATION_ERROR_LABELS.time_not_applicable)).toBeInTheDocument();

    await view.user.clear(time);
    await view.user.type(time, '12,5');
    await view.user.click(save);
    expect(within(form).getByText(VALIDATION_ERROR_LABELS.invalid_time)).toBeInTheDocument();
    expect((await view.repository.getDataset())?.pageTurnCodings).toEqual([]);
  });

  it('keeps several active codings side by side and chooses none of them', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({
        pageTurnCodings: [
          pageTurnCoding('RL-PT-001', FICTIONAL, { coderId: 'RA-01' }),
          pageTurnCoding('RL-PT-002', FICTIONAL, { coderId: 'RA-02', direction: 'unclear' }),
        ],
      }),
    });
    const panel = await openCodingTab(view.user);
    const section = codingSection(panel);

    expect(within(section).getByText('2 קידודים פעילים')).toBeInTheDocument();
    expect(within(section).getByText(/המערכת אינה בוחרת ביניהם/)).toBeInTheDocument();
    expect(within(section).getByText('RL-PT-001')).toBeInTheDocument();
    expect(within(section).getByText('RL-PT-002')).toBeInTheDocument();
    expect(within(section).getByText(/חסר \(אין כיוון לניתוח\)/)).toBeInTheDocument();
    expect(
      within(section).getByRole('button', { name: 'הוספת קידוד נוסף (מקודד/ת נוסף/ת)' }),
    ).toBeInTheDocument();
  });

  it('archives a coding after confirmation; the record stays in the dataset', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({ pageTurnCodings: [pageTurnCoding('RL-PT-001', FICTIONAL)] }),
    });
    const panel = await openCodingTab(view.user);
    await view.user.click(
      within(panel).getByRole('button', { name: 'העברת הקידוד RL-PT-001 לארכיון' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'העברת קידוד לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));

    await waitFor(() => {
      expect(within(codingSection(panel)).getByText('טרם קודד')).toBeInTheDocument();
    });
    expect(within(codingSection(panel)).getByText('קידוד אחד הועבר לארכיון ואינו נספר.')).toBeInTheDocument();
    const [stored] = (await view.repository.getDataset())?.pageTurnCodings ?? [];
    expect(stored?.id).toBe('RL-PT-001');
    expect(stored?.archivedOn).not.toBeNull();
  });

  it('does not offer coding when the session has no fictional-script condition', async () => {
    const view = renderApp({
      route: '/participants',
      dataset: codingDataset({
        conditions: conditionsFor('S1', 'A').filter((condition) => condition.type !== 'fictional_script'),
      }),
    });
    const panel = await openCodingTab(view.user);
    expect(within(panel).getByText(/חסרה רשומת תנאי לכתב המומצא/)).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /הוספת קידוד/ })).not.toBeInTheDocument();
  });
});

describe('page-turn coding tab (shared database)', () => {
  type View = ReturnType<typeof renderDatabaseApp>;

  async function openAs(role: 'viewer' | 'researcher' | 'admin', dataset = codingDataset()) {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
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

  it('lets a viewer read the codings, without editing or archiving', async () => {
    const { panel } = await openAs(
      'viewer',
      codingDataset({ pageTurnCodings: [pageTurnCoding('RL-PT-001', FICTIONAL)] }),
    );
    expect(within(codingSection(panel)).getByText('RL-PT-001')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /הוספת קידוד/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /עריכת הקידוד/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
  });

  it('lets a researcher code under their own researcher code, but not archive', async () => {
    const { view, panel } = await openAs('researcher');
    const form = await openForm(view.user, panel);
    expect(within(form).getByRole('combobox', { name: 'מקודד/ת (קוד חוקר/ת)' })).toHaveValue('RA-01');
    await view.user.selectOptions(
      within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' }),
      'assisted',
    );
    await view.user.click(within(form).getByRole('button', { name: 'שמירת הקידוד' }));

    await waitFor(async () => {
      expect(await storedCodings(view)).toEqual([
        expect.objectContaining({ direction: 'assisted', coderId: 'RA-01', codingVersion: '1' }),
      ]);
    });
    expect(within(codingSection(panel)).queryByRole('button', { name: /לארכיון/ })).not.toBeInTheDocument();
  });

  it('refuses a coder code that is not a researcher of the study before saving', async () => {
    const { view, panel } = await openAs('researcher');
    const form = await openForm(view.user, panel);
    const coder = within(form).getByRole('combobox', { name: 'מקודד/ת (קוד חוקר/ת)' });
    await view.user.clear(coder);
    await view.user.type(coder, 'RA-99');
    await view.user.selectOptions(
      within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' }),
      'left_to_right',
    );
    await view.user.click(within(form).getByRole('button', { name: 'שמירת הקידוד' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');
    expect(view.databaseOf(STUDY_A.id).saveCount).toBe(0);
  });

  it('lets an administrator archive a coding', async () => {
    const { view, panel } = await openAs(
      'admin',
      codingDataset({ pageTurnCodings: [pageTurnCoding('RL-PT-001', FICTIONAL)] }),
    );
    await view.user.click(
      within(panel).getByRole('button', { name: 'העברת הקידוד RL-PT-001 לארכיון' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'העברת קידוד לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect((await storedCodings(view))[0]?.archivedOn).not.toBeNull();
    });
  });

  it('keeps the form content when another researcher changed the coding first', async () => {
    const { view, panel } = await openAs(
      'researcher',
      codingDataset({ pageTurnCodings: [pageTurnCoding('RL-PT-001', FICTIONAL)] }),
    );
    await view.user.click(within(panel).getByRole('button', { name: 'עריכת הקידוד RL-PT-001' }));
    const form = await screen.findByRole('dialog', { name: 'עריכת קידוד דפדוף' });
    const direction = within(form).getByRole('combobox', { name: 'כיוון הדפדוף העצמאי הראשון' });
    await view.user.selectOptions(direction, 'right_to_left');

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

    await view.user.click(within(form).getByRole('button', { name: 'שמירת הקידוד' }));
    expect(await within(form).findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    expect(direction).toHaveValue('right_to_left');
    expect((await storedCodings(view))[0]?.direction).toBe('unclear');
  });
});
