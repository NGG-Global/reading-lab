import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset } from '../models';
import { generateDemoDataset } from '../services/demoData';
import { listDemoGazeRecordings } from '../services/demoGaze';
import { at, questionnaire } from './fixtures';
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
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await download.blob.arrayBuffer());
}

/** הדוגמה המחייבת: עברית (1000, 9000) + (1000, 39000), אנגלית (3000, 47000). */
const FIXTURE_ROWS: FixationRowSpec[] = [
  ...segmentRows(first.hebrewRef, 'he-1', 1000, 9000, 0),
  ...segmentRows(first.hebrewRef, 'he-2', 1000, 39000, 20000),
  ...segmentRows(first.englishRef, 'en-1', 3000, 47000, 0),
];

/** 001 עם שאלון CDI-III שהושלם; 002 ללא נתוני מבט. */
const analysisDataset: StudyDataset = {
  ...dataset,
  questionnaires: [
    questionnaire('Q-001', first.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 120 }),
  ],
};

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

/** קריאת הקובץ, מיפוי, שיוך ואישור של כל המקטעים. */
async function importAndApprove(view: { user: UserEvent }, rows: readonly FixationRowSpec[], sectionIds: readonly string[]) {
  await view.user.upload(screen.getByLabelText('בחירת קובצי קיבועים'), csvFile('fixations.csv', fixationCsv(rows)));
  await screen.findByText(/נקרא ונוסף\./);
  await mapCanonicalColumns(view);
  await assign(view, 'PRINT', 'טקסט');
  await assign(view, 'ILLUSTRATION', 'איור');
  await assignMapping(view, 'yes', 'על תמונת הייחוס');
  const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
  await view.user.type(screen.getByLabelText('גרסת AOI לכל המקטעים שאין להם גרסה'), 'AOI-1');
  await view.user.click(screen.getByRole('button', { name: `החלה (${String(sectionIds.length)})` }));
  for (const sectionId of sectionIds) {
    const select = within(table).getByLabelText(`תמונת ייחוס למקטע ${sectionId}`);
    const option = within(select).getAllByRole('option').find((entry) => entry.textContent.includes('כפולה 1'));
    if (option === undefined) throw new Error('reference option missing');
    await view.user.selectOptions(select, option);
  }
  await view.user.click(screen.getByRole('button', { name: `אישור המקטעים המוכנים (${String(sectionIds.length)})` }));
  const dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
  await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
  await waitFor(() => {
    expect(within(table).getAllByText('נספר')).toHaveLength(sectionIds.length);
  });
}

function childRow(code: string): HTMLElement {
  const region = screen.getByRole('region', { name: 'קשב לטקסט לפי ילד/ה' });
  const row = within(region)
    .getAllByRole('row')
    .find((entry) => within(entry).queryByRole('rowheader')?.textContent === code);
  if (row === undefined) throw new Error(`no row for ${code}`);
  return row;
}

describe('print attention, eligibility and exports on the "הכנה לניתוח" page', () => {
  it('shows the ratios from summed durations, asks for the CDI-III confirmation and downloads the files in the demo', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = renderApp({ route: '/analysis', dataset: analysisDataset });
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט' });
    expect(screen.getByText('אין עדיין מקטע שאושר ונספר. לאחר אישור מקטעים יוצגו כאן הערכים.')).toBeInTheDocument();

    await importAndApprove(view, FIXTURE_ROWS, ['he-1', 'he-2', 'en-1']);

    const row = childRow('001');
    expect(row).toHaveTextContent('0.04');
    expect(row).toHaveTextContent('0.06');
    expect(row).toHaveTextContent('0.05');
    expect(row).toHaveTextContent('-0.02');
    expect(row).toHaveTextContent('48,000');
    expect(within(row).getByText('ניקוד אוצר המילים ב-CDI-III טרם אושר')).toBeInTheDocument();
    // 002 אין לו נתוני מבט, ולכן אינו מוצג בברירת המחדל.
    await view.user.selectOptions(screen.getByLabelText('הילדים המוצגים'), 'כל הילדים');
    expect(within(childRow('002')).getByText('אין נתוני מבט שאושרו')).toBeInTheDocument();

    await view.user.click(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ }));
    expect(within(childRow('001')).getAllByText('זכאי/ת')).toHaveLength(2);

    // תצוגה מקדימה וההורדה.
    const preview = screen.getByRole('region', { name: 'תצוגה מקדימה של H1_Paired_T_Test.csv' });
    expect(within(preview).getByText('-0.02')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'הורדת H1_Paired_T_Test.csv' }));
    await view.user.click(screen.getByRole('button', { name: 'הורדת H2_Multiple_Regression.csv' }));
    expect(downloads.map((download) => download.filename)).toEqual([
      'H1_Paired_T_Test.csv',
      'H2_Multiple_Regression.csv',
    ]);
    expect(await textOf(downloads[0])).toBe(
      '\uFEFFparticipant_id,pa_he,pa_en,pa_he_minus_en,print_ms_he,illustration_ms_he,print_ms_en,illustration_ms_en\r\n' +
        '001,0.04,0.06,-0.02,2000,48000,3000,47000\r\n',
    );
    expect(await textOf(downloads[1])).toBe(
      '\uFEFFparticipant_id,pa_mean,cdi_expressive_vocabulary_raw,age_months\r\n001,0.05,120,34.5\r\n',
    );
    for (const name of ['H3_Binomial_Test.csv', 'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv']) {
      expect(screen.getByRole('button', { name: `הורדת ${name}` })).toBeInTheDocument();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('the "הכנה לניתוח" page in the database workspace', () => {
  async function openAs(role: 'viewer' | 'researcher') {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/analysis', dataset: () => analysisDataset });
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

  it('shows the preview without any download, and keeps the CDI-III confirmation in memory only', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = await openAs('researcher');
    await importAndApprove(view, FIXTURE_ROWS, ['he-1', 'he-2', 'en-1']);
    expect(childRow('001')).toHaveTextContent('0.04');
    await view.user.click(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ }));
    expect(within(childRow('001')).getAllByText('זכאי/ת')).toHaveLength(2);

    expect(screen.getByRole('region', { name: 'תצוגה מקדימה של H1_Paired_T_Test.csv' })).toHaveTextContent('0.04');
    expect(screen.queryByRole('button', { name: /^הורדת / })).not.toBeInTheDocument();
    expect(screen.getByText(/הייצוא זמין במצב ההדגמה בלבד; התצוגה המקדימה מוצגת לבדיקה\./)).toBeInTheDocument();
    expect(downloads).toHaveLength(0);
    expect(view.repositories.every((repository) => repository.savedBatches.length === 0)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows a viewer the CDI-III confirmation state without letting them change it', async () => {
    await openAs('viewer');
    expect(screen.queryByRole('checkbox', { name: /צוות המחקר אישר/ })).not.toBeInTheDocument();
    expect(screen.getByText(/ניקוד אוצר המילים ב-CDI-III: טרם אושר\./)).toBeInTheDocument();
  });
});
