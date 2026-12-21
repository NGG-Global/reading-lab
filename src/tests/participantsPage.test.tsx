import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from '../services/demoData';
import { isChild } from '../services/participants';
import { computeStudySummary } from '../services/studySummary';
import {
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  questionnaire,
  recording,
  session,
} from './fixtures';
import { renderApp } from './renderApp';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });
const summary = computeStudySummary(dataset);
const CHILD_COUNT = summary.children.registered;

/** מערך נתונים קטן שהערכים בו ידועים: ילד/ה אחד/ת, מפגש אחד, שלוש הקלטות. */
function smallDataset() {
  return datasetOf({
    participants: [child('RL-C-001', { code: '001' }), caregiver('RL-P-001')],
    sessions: [session('S1', 'RL-C-001')],
    conditions: conditionsFor('S1', 'A'),
    recordings: (['fictional_script', 'hebrew', 'english'] as const).map((type, index) =>
      recording(`RL-R-000${String(index + 1)}`, 'S1', `S1:${type}`),
    ),
    questionnaires: [questionnaire('RL-Q-001', 'RL-C-001')],
  });
}

function tableRegion() {
  return screen.getByRole('region', { name: 'טבלת הנבדקים' });
}

function bodyRows() {
  return within(tableRegion()).getAllByRole('row').slice(1);
}

async function openParticipantsPage(options: Parameters<typeof renderApp>[0] = {}) {
  const view = renderApp({ route: '/participants', dataset, ...options });
  await screen.findByRole('region', { name: 'טבלת הנבדקים' });
  return view;
}

async function openDetails(
  user: Awaited<ReturnType<typeof openParticipantsPage>>['user'],
  code: string,
) {
  await user.click(screen.getByRole('button', { name: `פתיחת פרטי הנבדק ${code}` }));
  return screen.findByRole('dialog', { name: `נבדק ${code}` });
}

function registeredOnDashboard() {
  const metrics = screen.getByRole('region', { name: 'מדדי המחקר' });
  return within(metrics).getByText('נבדקים במחקר').closest('div')?.querySelector('dd')
    ?.textContent;
}

describe('participants table', () => {
  it('shows one row per child, with codes exactly as stored', async () => {
    await openParticipantsPage();

    expect(bodyRows()).toHaveLength(CHILD_COUNT);
    expect(
      screen.getByText(`מוצגים ${String(CHILD_COUNT)} מתוך ${String(CHILD_COUNT)} נבדקים`),
    ).toBeInTheDocument();

    const twin = within(tableRegion()).getByText('007A');
    expect(twin).toHaveAttribute('dir', 'ltr');
    expect(twin.closest('tr')).toHaveTextContent('33.5');
    expect(within(tableRegion()).getByText('007B')).toBeInTheDocument();
    expect(within(tableRegion()).getByText('001')).toBeInTheDocument();
    // הורים מלווים אינם מופיעים בטבלה.
    expect(within(tableRegion()).queryByText(/RL-P-/)).not.toBeInTheDocument();
  });

  it('pairs every status badge with text, so status never depends on colour alone', async () => {
    await openParticipantsPage();
    const row = within(tableRegion()).getByText('001').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getAllByRole('tooltip').length).toBeGreaterThan(0);
    for (const cell of within(row as HTMLElement).getAllByRole('cell')) {
      expect(cell.textContent).not.toBe('');
    }
  });

  it('searches by participant code and reports the number of results', async () => {
    const { user } = await openParticipantsPage();
    const search = screen.getByRole('searchbox', {
      name: 'חיפוש לפי קוד נבדק',
    });

    await user.type(search, '007');
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByText(`מוצגים 2 מתוך ${String(CHILD_COUNT)} נבדקים`)).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText('לא נמצאו נבדקים מתאימים')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'טבלת הנבדקים' })).not.toBeInTheDocument();
  });

  it('filters by several values at once and clears all filters', async () => {
    const { user } = await openParticipantsPage();
    await user.click(screen.getByRole('button', { name: 'סינון' }));

    const questionnaires = screen.getByRole('group', { name: 'שאלון CDI-III' });
    await user.click(within(questionnaires).getByRole('checkbox', { name: 'הושלם' }));
    expect(bodyRows()).toHaveLength(summary.cdi.completed);

    await user.click(within(questionnaires).getByRole('checkbox', { name: 'אין רשומת שאלון' }));
    expect(bodyRows()).toHaveLength(summary.cdi.completed + summary.cdi.missing);
    expect(screen.getByRole('button', { name: /סינון.*1 פעילים/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ניקוי כל הסינונים' }));
    expect(bodyRows()).toHaveLength(CHILD_COUNT);
    expect(within(questionnaires).getByRole('checkbox', { name: 'הושלם' })).not.toBeChecked();
  });

  it('sorts by a column and marks the sorted column for assistive technology', async () => {
    const { user } = await openParticipantsPage();
    const header = within(tableRegion()).getByRole('columnheader', {
      name: 'קוד נבדק',
    });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(bodyRows()[0]).toHaveTextContent('001');

    await user.click(within(header).getByRole('button'));
    expect(header).toHaveAttribute('aria-sort', 'descending');
    expect(bodyRows()[0]).not.toHaveTextContent('001');
    expect(bodyRows().at(-1)).toHaveTextContent('001');
  });

  it('lets the user choose which session of a child is shown', async () => {
    const twoSessions = datasetOf({
      participants: [child('RL-C-001', { code: '001' })],
      sessions: [
        session('S1', 'RL-C-001', {
          experimentDate: '2026-11-01',
          ageMonths: 32.1,
        }),
        session('S2', 'RL-C-001', {
          sequence: 2,
          experimentDate: '2026-12-01',
          ageMonths: 33.1,
        }),
      ],
      conditions: [...conditionsFor('S1', 'A'), ...conditionsFor('S2', 'A')],
    });
    const { user } = await openParticipantsPage({ dataset: twoSessions });
    const picker = screen.getByRole('combobox', {
      name: 'בחירת מפגש להצגה עבור הנבדק 001',
    });

    expect(picker).toHaveValue('S2');
    expect(bodyRows()[0]).toHaveTextContent('33.1');
    await user.selectOptions(picker, 'S1');
    expect(bodyRows()[0]).toHaveTextContent('32.1');
  });
});

describe('adding a participant', () => {
  it('creates a participant and updates the table, the notice and the dashboard', async () => {
    const { user, repository } = await openParticipantsPage();
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });
    await user.type(within(dialog).getByRole('textbox', { name: 'קוד נבדק' }), '0101');
    await user.click(within(dialog).getByRole('button', { name: 'שמירת הנבדק' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(bodyRows()).toHaveLength(CHILD_COUNT + 1);
    // הקוד נשמר כפי שהוזן, כולל האפס המוביל.
    expect(within(tableRegion()).getByText('0101')).toBeInTheDocument();
    expect(screen.getByText('שינויים זמניים.')).toBeInTheDocument();
    expect(screen.getByText('השינוי האחרון: נוסף הנבדק 0101')).toBeInTheDocument();

    const stored = (await repository.listParticipants()).filter(isChild).at(-1);
    expect(stored?.code).toBe('0101');
    expect(await repository.listParticipants()).toHaveLength(dataset.participants.length + 2);

    await user.click(screen.getByRole('link', { name: 'סקירה כללית' }));
    await screen.findByRole('region', { name: 'מדדי המחקר' });
    expect(registeredOnDashboard()).toBe(String(CHILD_COUNT + 1));
    // ההודעה על שינויים זמניים מוצגת בכל העמודים.
    expect(screen.getByText('שינויים זמניים.')).toBeInTheDocument();
  });

  it('can record the experiment and its book order together with the new participant', async () => {
    const { user, repository } = await openParticipantsPage();
    await user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });

    await user.type(within(dialog).getByRole('textbox', { name: 'קוד נבדק' }), '0102');
    await user.click(within(dialog).getByRole('checkbox', { name: 'תיעוד הניסוי כבר עכשיו' }));
    // אין שדה תאריך: תאריך הניסוי נגזר מההקלטה, כשתקושר.
    expect(dialog.querySelector('input[type="date"]')).toBeNull();
    // כל אפשרות מציגה את הרצף המלא, והאות היא קוד משני בלבד.
    const orderC = within(dialog).getByRole('radio', { name: /סדר C$/ });
    expect(orderC).toHaveAccessibleName(/^2\. .+ · עברית/);
    expect(orderC).toHaveAccessibleName(/3\. .+ · אנגלית/);
    await user.click(orderC);
    await user.click(within(dialog).getByRole('button', { name: 'שמירת הנבדק' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const sessions = await repository.listSessions();
    const added = sessions.at(-1);
    expect(sessions).toHaveLength(dataset.sessions.length + 1);
    expect(added).toMatchObject({
      status: 'completed',
      experimentDate: null,
      participation: 'unknown',
      assignedOrder: 'C',
      ageMonths: null,
    });
    const conditions = (await repository.listConditions())
      .filter((c) => c.sessionId === added?.id)
      .sort((a, b) => (a.presentationOrder ?? 0) - (b.presentationOrder ?? 0));
    expect(conditions.map((c) => [c.type, c.printedLanguage, c.presentationOrder])).toEqual([
      ['fictional_script', 'fictional_script', 1],
      ['hebrew', 'hebrew', 2],
      ['english', 'english', 3],
    ]);
    expect(within(tableRegion()).getByText('0102').closest('tr')).toHaveTextContent(
      'טרם קושרה הקלטה',
    );
  });

  it('prevents duplicate and ambiguous participant codes, with a message in Hebrew', async () => {
    const { user, repository } = await openParticipantsPage();
    await user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });
    const code = within(dialog).getByRole('textbox', { name: 'קוד נבדק' });
    const save = within(dialog).getByRole('button', { name: 'שמירת הנבדק' });

    await user.click(save);
    expect(code).toHaveAccessibleDescription(/שדה חובה\./);
    // המיקוד עובר לשדה השגוי הראשון.
    await waitFor(() => {
      expect(code).toHaveFocus();
    });

    await user.type(code, '007A');
    await user.click(save);
    expect(code).toBeInvalid();
    expect(code).toHaveAccessibleDescription(/קוד הנבדק כבר קיים במערכת\./);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');

    await user.clear(code);
    await user.type(code, '7a');
    await user.click(save);
    expect(code).toHaveAccessibleDescription(/הנבדל מקוד זה רק באפסים מובילים או בגודל האות/);

    expect(screen.getByRole('dialog', { name: 'הוספת נבדק' })).toBeInTheDocument();
    expect(await repository.listParticipants()).toHaveLength(dataset.participants.length);
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('warns before discarding an unsaved form and changes nothing when cancelled', async () => {
    const { user, repository } = await openParticipantsPage();
    await user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });
    const code = within(dialog).getByRole('textbox', { name: 'קוד נבדק' });
    await user.type(code, '0103');

    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    const warning = await screen.findByRole('dialog', {
      name: 'יש שינויים שלא נשמרו',
    });
    await user.click(within(warning).getByRole('button', { name: 'המשך עריכה' }));
    expect(code).toHaveValue('0103');

    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).getByRole(
        'button',
        { name: 'יציאה ללא שמירה' },
      ),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(bodyRows()).toHaveLength(CHILD_COUNT);
    expect(await repository.listParticipants()).toHaveLength(dataset.participants.length);
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('closes an untouched form without asking', async () => {
    const { user } = await openParticipantsPage();
    await user.click(screen.getByRole('button', { name: 'הוספת נבדק' }));
    const dialog = await screen.findByRole('dialog', { name: 'הוספת נבדק' });
    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('editing a participant', () => {
  it('offers the six workspace tabs', async () => {
    const { user } = await openParticipantsPage();
    const panel = await openDetails(user, '001');
    expect(
      within(panel)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([
      'פרטים כלליים',
      'מהלך הניסוי',
      'הקלטות',
      'שאלון CDI-III',
      'עיבוד נתונים',
      'קידוד דפדוף',
    ]);
    expect(within(panel).getByRole('tab', { name: 'פרטים כלליים' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('saves only on explicit save, and cancelling restores the saved values', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    const sex = within(panel).getByRole('combobox', { name: 'מין' });
    const save = within(panel).getByRole('button', { name: 'שמירה' });
    expect(sex).toHaveValue('female');
    expect(save).toBeDisabled();

    await user.selectOptions(sex, 'male');
    expect(within(panel).getByText('יש שינויים שלא נשמרו.')).toBeInTheDocument();
    // עד לשמירה דבר אינו משתנה במאגר.
    expect((await repository.listParticipants()).find(isChild)?.sex).toBe('female');

    await user.click(within(panel).getByRole('button', { name: 'ביטול השינויים' }));
    expect(sex).toHaveValue('female');
    expect(within(panel).getByText('אין שינויים שלא נשמרו.')).toBeInTheDocument();

    await user.selectOptions(sex, 'male');
    await user.click(save);
    await waitFor(async () => {
      expect((await repository.listParticipants()).find(isChild)?.sex).toBe('male');
    });
    await within(panel).findByText('אין שינויים שלא נשמרו.');

    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(bodyRows()[0]).toHaveTextContent('בן');
    expect(screen.getByText('השינוי האחרון: עודכנו פרטי הנבדק 001')).toBeInTheDocument();
  });

  it('warns about unsaved changes when the workspace is closed or the tab is switched', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'מין' }), 'male');

    await user.click(within(panel).getByRole('tab', { name: 'הקלטות' }));
    const warning = await screen.findByRole('dialog', {
      name: 'יש שינויים שלא נשמרו',
    });
    await user.click(within(warning).getByRole('button', { name: 'המשך עריכה' }));
    expect(within(panel).getByRole('tab', { name: 'פרטים כלליים' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).getByRole(
        'button',
        { name: 'יציאה ללא שמירה' },
      ),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect((await repository.listParticipants()).find(isChild)?.sex).toBe('female');
    expect(bodyRows()[0]).toHaveTextContent('בת');
  });

  it('rejects a code that belongs to another participant', async () => {
    const { user, repository } = await openParticipantsPage();
    const panel = await openDetails(user, '001');
    const code = within(panel).getByRole('textbox', { name: 'קוד נבדק' });
    await user.clear(code);
    await user.type(code, '007B');
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    expect(code).toHaveAccessibleDescription(/קוד הנבדק כבר קיים במערכת\./);
    expect((await repository.listParticipants()).find(isChild)?.code).toBe('001');
  });

  it('undoes the most recent change', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'מין' }), 'male');
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }));
    await within(panel).findByText('אין שינויים שלא נשמרו.');
    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    expect(screen.getByText('שינויים זמניים.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ביטול השינוי האחרון' }));
    await waitFor(() => {
      expect(bodyRows()[0]).toHaveTextContent('בת');
    });
    expect((await repository.listParticipants()).find(isChild)?.sex).toBe('female');
    expect(screen.queryByRole('button', { name: 'ביטול השינוי האחרון' })).not.toBeInTheDocument();
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('archives after confirmation instead of deleting, and can restore', async () => {
    const { user, repository } = await openParticipantsPage();
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('button', { name: 'העברה לארכיון' }));
    const confirmation = await screen.findByRole('dialog', {
      name: 'העברת הנבדק לארכיון',
    });
    await user.click(within(confirmation).getByRole('button', { name: 'העברה לארכיון' }));

    await within(panel).findByRole('button', { name: 'שחזור מהארכיון' });
    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    expect(bodyRows()).toHaveLength(CHILD_COUNT - 1);
    expect(within(tableRegion()).queryByText('001')).not.toBeInTheDocument();
    // הרשומות נשמרות במלואן.
    expect(await repository.listParticipants()).toHaveLength(dataset.participants.length);
    expect(await repository.listSessions()).toHaveLength(dataset.sessions.length);

    await user.click(screen.getByRole('link', { name: 'סקירה כללית' }));
    await screen.findByRole('region', { name: 'מדדי המחקר' });
    expect(registeredOnDashboard()).toBe(String(CHILD_COUNT - 1));

    await user.click(screen.getByRole('link', { name: 'נבדקים' }));
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    await user.click(screen.getByRole('button', { name: 'סינון' }));
    await user.click(screen.getByRole('checkbox', { name: 'הצגת רשומות בארכיון' }));
    expect(bodyRows()).toHaveLength(CHILD_COUNT);
    expect(within(tableRegion()).getByText('001').closest('tr')).toHaveTextContent('בארכיון');
  });
});

describe('editing a session', () => {
  it('saves session details and shows them in the table', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'מהלך הניסוי' }));

    const age = within(panel).getByRole('textbox', {
      name: 'גיל בחודשים ביום הניסוי',
    });
    expect(age).toHaveValue('33.4');
    await user.clear(age);
    await user.type(age, 'שלושים');
    await user.click(within(panel).getByRole('button', { name: 'שמירת הניסוי' }));
    expect(age).toHaveAccessibleDescription(/יש להזין מספר/);
    expect((await repository.listSessions())[0]?.ageMonths).toBe(33.4);

    await user.clear(age);
    await user.type(age, '34.2');
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'מידת ההשתתפות בניסוי' }),
      'partial',
    );
    await user.click(within(panel).getByRole('button', { name: 'שמירת הניסוי' }));
    await waitFor(async () => {
      expect((await repository.listSessions())[0]).toMatchObject({
        ageMonths: 34.2,
        participation: 'partial',
      });
    });
    // שלושת תנאי הניסוי נשמרים תמיד.
    expect(await repository.listConditions()).toHaveLength(3);

    await within(panel).findByText('אין שינויים שלא נשמרו.');
    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    expect(bodyRows()[0]).toHaveTextContent('34.2');
  });

  it('keeps an emptied age as a missing value, not as zero', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'מהלך הניסוי' }));

    await user.clear(within(panel).getByRole('textbox', { name: 'גיל בחודשים ביום הניסוי' }));
    await user.click(within(panel).getByRole('button', { name: 'שמירת הניסוי' }));
    await waitFor(async () => {
      expect((await repository.listSessions())[0]?.ageMonths).toBeNull();
    });
    await within(panel).findByText('אין שינויים שלא נשמרו.');
    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    expect(within(at(bodyRows(), 0)).getByText('הגיל לא תועד')).toBeInTheDocument();
  });
});

describe('recordings, questionnaire and processing tabs', () => {
  it('shows one card per condition and offers no way to upload a video file', async () => {
    const { user } = await openParticipantsPage({ dataset: smallDataset() });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'הקלטות' }));

    for (const name of ['ספר בכתב מומצא', 'ספר בעברית', 'ספר באנגלית']) {
      expect(within(panel).getByRole('region', { name })).toBeInTheDocument();
    }
    expect(within(panel).getByText(/אין העלאה של קובצי וידאו/)).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();

    await user.click(within(panel).getByRole('button', { name: 'עריכת ההפניה RL-R-0001' }));
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('stores raw questionnaire scores as entered, without derived scores', async () => {
    const { user, repository } = await openParticipantsPage({
      dataset: smallDataset(),
    });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'שאלון CDI-III' }));

    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'סטטוס השאלון' }),
      'completed',
    );
    await user.type(within(panel).getByRole('textbox', { name: 'ציון גולמי – אוצר מילים' }), '0');
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }));

    await waitFor(async () => {
      expect((await repository.listQuestionnaires())[0]).toMatchObject({
        status: 'completed',
        completedOn: null,
        vocabularyScore: 0,
        grammaticalComplexityScore: null,
        languageUseScore: null,
      });
    });
    expect(within(panel).getByText(/אינה מחשבת ציונים/)).toBeInTheDocument();
  });

  it('states clearly that mapping has not started and shows no attention metrics', async () => {
    const { user } = await openParticipantsPage({ dataset: smallDataset() });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'עיבוד נתונים' }));

    expect(
      within(panel).getByText('המיפוי טרם התחיל באף אחת מההקלטות של מפגש זה.'),
    ).toBeInTheDocument();
    const table = within(panel).getByRole('region', {
      name: 'מצב העיבוד של ההקלטות',
    });
    expect(within(table).getAllByText('המיפוי טרם התחיל')).toHaveLength(3);
    expect(within(panel).getByText(/מדדי קשב ומבט אינם מוצגים/)).toBeInTheDocument();
  });
});

describe('dashboard synchronisation', () => {
  it('opens the participants table with the filter that matches the selected metric', async () => {
    const { user } = renderApp({ dataset });
    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });

    await user.click(
      within(metrics).getByRole('button', {
        name: /שהושלמו.*CDI-III|CDI-III.*שהושלמו/,
      }),
    );
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });

    expect(screen.getByRole('heading', { level: 1, name: 'נבדקים' })).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(summary.cdi.completed);
    expect(
      screen.getByText(
        `מוצגים ${String(summary.cdi.completed)} מתוך ${String(CHILD_COUNT)} נבדקים`,
      ),
    ).toBeInTheDocument();
    // הסינון שהוחל מסומן בכפתור הסינון ובלוח הסינון.
    await user.click(screen.getByRole('button', { name: /סינון.*1 פעילים/ }));
    expect(
      within(screen.getByRole('group', { name: 'שאלון CDI-III' })).getByRole('checkbox', {
        name: 'הושלם',
      }),
    ).toBeChecked();
  });

  it('makes every metric a keyboard-reachable control', async () => {
    renderApp({ dataset });
    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });
    expect(within(metrics).getAllByRole('button')).toHaveLength(6);
  });

  it('shows the participating children for the participating-children metric', async () => {
    const { user } = renderApp({ dataset });
    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });
    await user.click(within(metrics).getByRole('button', { name: /ילדים משתתפים/ }));
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    expect(bodyRows()).toHaveLength(summary.children.participating);
  });

  it('reflects a questionnaire edit in the dashboard metric', async () => {
    const { user } = await openParticipantsPage({ dataset: smallDataset() });
    const panel = await openDetails(user, '001');
    await user.click(within(panel).getByRole('tab', { name: 'שאלון CDI-III' }));
    await user.selectOptions(
      within(panel).getByRole('combobox', { name: 'סטטוס השאלון' }),
      'completed',
    );
    await user.click(within(panel).getByRole('button', { name: 'שמירה' }));
    await within(panel).findByText('אין שינויים שלא נשמרו.');
    await user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));

    await user.click(screen.getByRole('link', { name: 'סקירה כללית' }));
    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });
    const metric = within(metrics)
      .getByRole('button', { name: /CDI-III/ })
      .closest('div');
    expect(metric?.querySelector('dd')?.textContent).toBe('1');
  });
});
