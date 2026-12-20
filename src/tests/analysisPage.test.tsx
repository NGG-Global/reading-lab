import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateDemoDataset } from '../services/demoData';
import { listDemoGazeRecordings } from '../services/demoGaze';
import { at } from './fixtures';
import { fixationCsv, gazeDataset, segmentRows, type FixationRowSpec } from './gazeFixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/*
 * עמוד "הכנה לניתוח" (שלב 13), ייבוא קובצי המבט ובדיקתם. הקבצים נבנים כמחרוזות בבדיקה,
 * בשמות השדות של היישום; אין קבצים בתיקיית הבדיקות ואין פנייה לרשת.
 */

const { dataset, children } = gazeDataset(['001', '002']);
const first = at(children, 0);

function csvFile(name: string, text: string): File {
  return new File([text], name, { type: 'text/csv' });
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function openPage() {
  const view = renderApp({ route: '/analysis', dataset });
  await screen.findByRole('heading', { level: 2, name: 'קובצי מבט' });
  return view;
}

async function mapCanonicalColumns(view: { user: UserEvent }) {
  await view.user.click(screen.getByRole('button', { name: 'התאמה לפי שמות השדות של היישום' }));
  await view.user.selectOptions(screen.getByLabelText('יחידת המשך'), 'מילישניות (ms)');
  await view.user.selectOptions(screen.getByLabelText('יחידת זמן ההתחלה'), 'מילישניות (ms)');
}

async function assign(view: { user: UserEvent }, value: string, label: string) {
  await view.user.selectOptions(screen.getByLabelText(`שיוך התווית ${value}`), label);
}

async function assignMapping(view: { user: UserEvent }, value: string, label: string) {
  await view.user.selectOptions(screen.getByLabelText(`שיוך ערך המיפוי ${value}`), label);
}

describe('importing gaze files on the "הכנה לניתוח" page', () => {
  it('reads files in memory, refuses a duplicate by content and asks for an explicit mapping', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = await openPage();
    const rows: FixationRowSpec[] = [
      ...segmentRows(first.hebrewRef, 's1', 1000, 9000, 0),
      ...segmentRows(first.hebrewRef, 's2', 1000, 39000, 20000),
    ];
    const text = fixationCsv(rows);
    const input = screen.getByLabelText('בחירת קובצי קיבועים');
    await view.user.upload(input, csvFile('fixations.csv', text));
    expect(await screen.findByText(/נקרא ונוסף\./)).toBeInTheDocument();

    await view.user.upload(input, csvFile('fixations-copy.csv', text));
    expect(await screen.findByText(/תוכן זהה לקובץ שכבר נבחר \(fixations\.csv\)/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'הסרה מהזיכרון' })).toHaveLength(1);

    // לפני המיפוי אין מקטעים, ומוצג מה חסר.
    expect(screen.getByText('הקבצים ייקראו לאחר השלמת המיפוי:')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'סקירת מקטעי המיפוי' })).not.toBeInTheDocument();

    await mapCanonicalColumns(view);
    expect(await screen.findByText('המיפוי הושלם. העמודות שלא מופו אינן נקראות.')).toBeInTheDocument();
    await assign(view, 'PRINT', 'טקסט');
    await assign(view, 'ILLUSTRATION', 'איור');
    await assignMapping(view, 'yes', 'על תמונת הייחוס');

    const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getAllByText('לא נבחרה תמונת ייחוס')).toHaveLength(2);
    const approve = within(table).getAllByRole('button', { name: 'אישור' });
    expect(approve.every((button) => button.hasAttribute('disabled'))).toBe(true);

    // שיוך תמונת ייחוס וגרסת AOI, ואז אישור.
    await view.user.type(screen.getByLabelText('גרסת AOI לכל המקטעים שאין להם גרסה'), 'AOI-1');
    await view.user.click(screen.getByRole('button', { name: 'החלה (2)' }));
    for (const sectionId of ['s1', 's2']) {
      const select = within(table).getByLabelText(`תמונת ייחוס למקטע ${sectionId}`);
      const option = within(select).getAllByRole('option').find((entry) => entry.textContent.includes('כפולה 1'));
      if (option === undefined) throw new Error('reference option missing');
      await view.user.selectOptions(select, option);
    }
    await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (2)' }));
    const dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
    await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
    await waitFor(() => {
      expect(within(table).getAllByText('נספר')).toHaveLength(2);
    });
    expect(screen.getByText(/2 מקטעים, מהם 2 נספרים בחישוב/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('quarantines overlapping sections and a fixation with two labels, and shows the reasons', async () => {
    const view = await openPage();
    const rows: FixationRowSpec[] = [
      ...segmentRows(first.hebrewRef, 's1', 100, 300, 0),
      ...segmentRows(first.hebrewRef, 's2', 100, 300, 200),
      { recording: first.englishRef, section: 'e1', fixation: '5', start: 0, duration: 80, label: 'PRINT' },
      { recording: first.englishRef, section: 'e1', fixation: '5', start: 0, duration: 80, label: 'ILLUSTRATION' },
    ];
    await view.user.upload(screen.getByLabelText('בחירת קובצי קיבועים'), csvFile('f.csv', fixationCsv(rows)));
    await screen.findByText(/נקרא ונוסף\./);
    await mapCanonicalColumns(view);
    await assign(view, 'PRINT', 'טקסט');
    await assign(view, 'ILLUSTRATION', 'איור');
    await assignMapping(view, 'yes', 'על תמונת הייחוס');

    const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
    expect(within(table).getAllByText('בהסגר: חופף למקטע אחר של אותה הקלטה')).toHaveLength(2);
    const findings = screen.getByRole('region', { name: 'שורות בהסגר' });
    expect(within(findings).getAllByText('כמה תוויות לאותו קיבוע')).toHaveLength(2);
  });

  it('loads the synthetic demo files on request, in the demo workspace only', async () => {
    const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
    expect(listDemoGazeRecordings(demo).length).toBeGreaterThan(0);
    const view = renderApp({ route: '/analysis', dataset: demo });
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט' });
    await view.user.click(screen.getByRole('button', { name: 'טעינת קבצים סינתטיים להדגמה' }));
    expect((await screen.findAllByText(/demo_fixations\.csv/)).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'הסרה מהזיכרון' })).toHaveLength(2);
  });
});

describe('the "הכנה לניתוח" page in the database workspace', () => {
  async function openAs(role: 'viewer' | 'researcher') {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/analysis', dataset: () => dataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט' });
    return view;
  }

  it('offers no synthetic files, and lets a viewer read files without approving sections', async () => {
    const view = await openAs('viewer');
    expect(screen.queryByRole('button', { name: 'טעינת קבצים סינתטיים להדגמה' })).not.toBeInTheDocument();
    await view.user.upload(
      screen.getByLabelText('בחירת קובצי קיבועים'),
      csvFile('f.csv', fixationCsv(segmentRows(first.hebrewRef, 's1', 100, 300, 0))),
    );
    await screen.findByText(/נקרא ונוסף\./);
    await mapCanonicalColumns(view);
    const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
    expect(within(table).queryByRole('button', { name: 'אישור' })).not.toBeInTheDocument();
    expect(screen.getByText('התפקיד שלך מאפשר צפייה בלבד; אישור ודחייה של מקטעים אינם זמינים.')).toBeInTheDocument();
    // שום דבר מהקבצים לא נשמר במסד הנתונים.
    expect(view.repositories.every((repository) => repository.savedBatches.length === 0)).toBe(true);
  });
});
