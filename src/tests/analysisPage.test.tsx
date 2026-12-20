import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset } from '../models';
import { generateDemoDataset } from '../services/demoData';
import { listDemoGazeRecordings } from '../services/demoGaze';
import { at, questionnaire } from './fixtures';
import { fixationCsv, gazeDataset, segmentRows, type FixationRowSpec } from './gazeFixtures';
import {
  aoiFixationsCsv,
  BASE_NS,
  enrichmentFolder,
  nativeFixations,
  NS_PER_MS,
  RECORDING_NAME_SENTINEL,
  referenceSha,
  rimFixationsCsv,
  withImageSha,
} from './pupilFixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { buildZip } from './zipFixture';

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
  await screen.findByRole('heading', { level: 2, name: 'קובצי מבט במיפוי כללי' });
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
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט במיפוי כללי' });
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
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט במיפוי כללי' });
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
    await screen.findByRole('heading', { level: 2, name: 'קובצי מבט במיפוי כללי' });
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
    expect(screen.getByText(/הורדה ישירה של קבצים ממסד הנתונים המשותף אינה זמינה\./)).toBeInTheDocument();
    // ייצוא מבוקר: למנהלי מחקר בלבד, כשהמתג הופעל; לחוקר/ת אין כפתור.
    expect(screen.getByText(/ייצוא ניתוח ממסד הנתונים מותר למנהלי מחקר בלבד/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ייצוא מבוקר…' })).not.toBeInTheDocument();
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

/* ---------- ייצוא Pupil Cloud מקורי (שלב 13B) ---------- */

/** עברית: טקסט 1,500, איור 8,500 (PA 0.15); אנגלית: טקסט 800, איור 9,200 (PA 0.08). */
function handCalculatedZip(): File {
  const he = nativeFixations(first.hebrewRef, 'sec-he-1', [
    ['text', 1000],
    ['illustration', 4000],
    ['off', 220],
    ['both', 150],
  ]);
  const he2 = nativeFixations(
    first.hebrewRef,
    'sec-he-2',
    [
      ['text', 500],
      ['illustration', 4500],
      ['page_number', 120],
    ],
    BASE_NS + 60_000n * NS_PER_MS,
    he.length + 1,
  );
  const en = nativeFixations(first.englishRef, 'sec-en-1', [
    ['text', 800],
    ['illustration', 9200],
    ['unmapped', 300],
  ]);
  const encoder = new TextEncoder();
  const files = { ...enrichmentFolder('rim_he', [...he, ...he2]), ...enrichmentFolder('rim_en', en) };
  const zip = buildZip(
    Object.entries(files).map(([name, content]) => ({
      name,
      data: typeof content === 'string' ? encoder.encode(content) : content,
    })),
  );
  return new File([zip.bytes.slice()], 'synthetic_export.zip', { type: 'application/zip' });
}

/** מערך הנתונים של הבדיקות, כשתמונות הייחוס זהות בתוכנן לתמונות שבייצוא. */
const nativeDataset: StudyDataset = withImageSha(
  withImageSha(analysisDataset, first.hebrewImageId, referenceSha('rim_he')),
  first.englishImageId,
  referenceSha('rim_en'),
);

async function confirmFolder(view: { user: UserEvent }, folder: string, imageId: string, basis = /\(לפי תוכן זהה\)/) {
  await view.user.selectOptions(screen.getByLabelText(`תמונת ייחוס לתיקייה ${folder}`), imageId);
  const report = screen.getByRole('region', { name: 'דוח הייבוא' });
  const section = within(report).getByRole('heading', { level: 3, name: folder }).closest('section');
  if (section === null) throw new Error('folder report missing');
  await view.user.click(within(section).getByRole('button', { name: 'אישור השיוך' }));
  await within(section).findByText(basis);
}

async function assignNativeLabel(view: { user: UserEvent }, name: string, label: string) {
  await view.user.selectOptions(screen.getByLabelText(`שיוך תווית הייצוא ${name}`), label);
}

describe('the native Pupil Cloud export on the "הכנה לניתוח" page', () => {
  it('reads a ZIP with two enrichment folders, needs explicit confirmations and yields the hand-calculated ratios', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = renderApp({ route: '/analysis', dataset: nativeDataset });
    await screen.findByRole('heading', { level: 2, name: 'ייצוא Pupil Cloud מקורי' });
    await view.user.upload(screen.getByLabelText('בחירת קובצי ZIP'), handCalculatedZip());
    expect(await screen.findByText('rim_he: נקראה ונוספה.')).toBeInTheDocument();
    expect(screen.getByText('rim_en: נקראה ונוספה.')).toBeInTheDocument();

    const report = screen.getByRole('region', { name: 'דוח הייבוא' });
    expect(within(report).getAllByText('השיוך טרם אושר – המקטעים אינם נספרים')).toHaveLength(2);
    expect(within(report).getAllByText(/תמונה זהה בתוכנה נמצאה בספרייה/)).toHaveLength(2);
    expect(within(report).getAllByText(/^קיבועים ממופים \(fixations\.csv\)/)).toHaveLength(2);
    expect(report).not.toHaveTextContent(RECORDING_NAME_SENTINEL);

    // התוויות משויכות במפורש; עד אז קיבוע עם תווית מוכנס להסגר.
    await assignNativeLabel(view, 'Text', 'טקסט');
    await assignNativeLabel(view, 'Illustration', 'איור');
    await assignNativeLabel(view, 'Page number', 'טקסט מודפס אחר');

    await confirmFolder(view, 'rim_he', first.hebrewImageId);
    await confirmFolder(view, 'rim_en', first.englishImageId);

    const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
    await view.user.type(screen.getByLabelText('גרסת AOI לכל המקטעים שאין להם גרסה'), 'AOI-1');
    await view.user.click(screen.getByRole('button', { name: 'החלה (3)' }));
    await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (3)' }));
    let dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
    await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
    await waitFor(() => {
      expect(within(table).getAllByText('נספר')).toHaveLength(3);
    });
    expect(childRow('001')).toHaveTextContent('0.15');
    expect(childRow('001')).toHaveTextContent('0.08');
    expect(childRow('001')).toHaveTextContent('0.115');
    expect(childRow('001')).toHaveTextContent('0.07');

    // שינוי שיוך של תווית מבטל את האישור של המקטעים שהוא משנה, עד לאישור מחדש.
    await assignNativeLabel(view, 'Illustration', 'בעמוד, מחוץ ל-AOI מסווג');
    await waitFor(() => {
      expect(within(table).getAllByText('האישור פג – הפרשנות השתנתה, נדרשת סקירה חוזרת')).toHaveLength(3);
    });
    expect(within(table).queryByText('נספר')).not.toBeInTheDocument();
    expect(screen.getByText(/האישור של 3 מקטעים פג כי הפרשנות שלהם השתנתה/)).toBeInTheDocument();

    await assignNativeLabel(view, 'Illustration', 'איור');
    await waitFor(() => {
      expect(within(table).getAllByText('נספר')).toHaveLength(3);
    });

    // שינוי שיוך תמונת הייחוס של תיקייה מבטל את האישור של מקטעיה בלבד.
    const otherRevision = first.hebrewImageId.replace(/1$/, '2');
    await confirmFolder(view, 'rim_he', otherRevision, /\(בחירה ידנית\)/);
    await waitFor(() => {
      expect(within(table).getAllByText('נספר')).toHaveLength(1);
    });
    expect(within(table).getAllByRole('button', { name: /^אישור מחדש של המקטע sec-he-/ })).toHaveLength(2);
    expect(within(table).getAllByText('התמונה שאושרה אינה זהה בתוכנה לתמונה שבייצוא')).toHaveLength(2);
    await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (2)' }));
    dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
    expect(dialog).toHaveTextContent('2 מהם אושרו בעבר על פרשנות קודמת');
    await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
    await waitFor(() => {
      expect(within(table).getAllByText('נספר')).toHaveLength(3);
    });
    expect(childRow('001')).toHaveTextContent('0.15');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('treats files selected together as one folder, reports unrecognised files and refuses a repeated selection', async () => {
    const view = renderApp({ route: '/analysis', dataset: nativeDataset });
    await screen.findByRole('heading', { level: 2, name: 'ייצוא Pupil Cloud מקורי' });
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 400],
      ['illustration', 600],
    ]);
    const files = [
      new File([rimFixationsCsv(rows)], 'fixations.csv', { type: 'text/csv' }),
      new File([aoiFixationsCsv(rows)], 'aoi_fixations.csv', { type: 'text/csv' }),
      new File(['label id,aoi label,section id\r\nx,y,z\r\n'], 'aoi_partial.csv', { type: 'text/csv' }),
    ];
    const input = screen.getByLabelText('בחירת קובצי ייצוא');
    await view.user.upload(input, files);
    expect(await screen.findByText('קבצים שנבחרו יחד: נקראה ונוספה.')).toBeInTheDocument();
    const report = screen.getByRole('region', { name: 'דוח הייבוא' });
    expect(report).toHaveTextContent('aoi_partial.csv');
    expect(report).toHaveTextContent('recording id');
    expect(within(report).getByText(/התאמת הקלטות למחקר/)).toBeInTheDocument();
    expect(report).toHaveTextContent('001');

    await view.user.upload(input, files);
    expect(await screen.findByText('קבצים שנבחרו יחד: קובץ הקיבועים כבר נבחר (תוכן זהה). התיקייה לא נוספה שוב.')).toBeInTheDocument();
    expect(within(report).getAllByRole('button', { name: 'הסרה מהזיכרון' })).toHaveLength(1);
  });

  it('loads the synthetic export on request in the demo workspace', async () => {
    const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
    const view = renderApp({ route: '/analysis', dataset: demo });
    await screen.findByRole('heading', { level: 2, name: 'ייצוא Pupil Cloud מקורי' });
    await view.user.click(screen.getByRole('button', { name: 'טעינת ייצוא סינתטי להדגמה' }));
    const report = await screen.findByRole('region', { name: 'דוח הייבוא' });
    expect(within(report).getAllByText(/demo_reference_image_mapper_/).length).toBeGreaterThan(1);
    expect(screen.getByRole('region', { name: 'תוויות ה-AOI של הייצוא' })).toHaveTextContent('Page number');
  });

  it('compares the Pupil Cloud AOI with the approved local AOI version, for comparison only (Phase 16)', async () => {
    const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
    const approved = demo.aoiSets.find((set) => set.status === 'approved');
    const image = demo.referenceImages.find((entry) => entry.id === approved?.referenceImageId);
    const edition = demo.stimulusEditions.find((entry) => entry.id === image?.editionId);
    if (approved === undefined || image === undefined || edition === undefined) throw new Error('demo without an approved AOI set');
    const view = renderApp({ route: '/analysis', dataset: demo });
    await screen.findByRole('heading', { level: 2, name: 'ייצוא Pupil Cloud מקורי' });
    await view.user.click(screen.getByRole('button', { name: 'טעינת ייצוא סינתטי להדגמה' }));
    await screen.findByRole('region', { name: 'דוח הייבוא' });
    await assignNativeLabel(view, 'Text', 'טקסט');
    await assignNativeLabel(view, 'Illustration', 'איור');
    await assignNativeLabel(view, 'Page number', 'טקסט מודפס אחר');

    const card = screen.getByRole('region', { name: 'השוואת AOI: Pupil Cloud מול הגדרה מקומית' });
    expect(card).toHaveTextContent('השיוך של תיקיית ההעשרה לגרסת תמונה בספרייה טרם אושר.');
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();

    await confirmFolder(view, `demo_reference_image_mapper_${String(edition.storyId)}_${edition.editionCode}`, image.id);
    const tables = await within(card).findAllByRole('table');
    expect(tables).toHaveLength(2);
    // קיבוע ש-Pupil שייך לאיור נמצא על ה"שלט": בסיווג המקומי – טקסט בתוך איור.
    const matrix = within(card).getByRole('table', { name: /לפי השיוך של Pupil Cloud והסיווג המקומי/ });
    expect(within(matrix).getByRole('columnheader', { name: 'טקסט בתוך איור' })).toBeInTheDocument();
    expect(within(matrix).getByRole('rowheader', { name: 'מחוץ לספר' })).toBeInTheDocument();
    expect(card).toHaveTextContent(`גרסה 1${approved.geometrySha256.slice(0, 12)}`);
    // הסיווג המקומי אינו נשמר ואינו משנה את מה שנספר.
    expect(JSON.stringify(await view.repository.getDataset())).toBe(JSON.stringify(demo));
  });

  it('lets a database viewer read an export, without demo files, confirmations or approvals', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role: 'viewer' })];
    const view = renderDatabaseApp({ auth, route: '/analysis', dataset: () => nativeDataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('heading', { level: 2, name: 'ייצוא Pupil Cloud מקורי' });
    expect(screen.queryByRole('button', { name: 'טעינת ייצוא סינתטי להדגמה' })).not.toBeInTheDocument();
    await view.user.upload(screen.getByLabelText('בחירת קובצי ZIP'), handCalculatedZip());
    await screen.findByText('rim_he: נקראה ונוספה.');
    expect(screen.queryByRole('button', { name: 'אישור השיוך' })).not.toBeInTheDocument();
    expect(screen.getAllByText('השיוך טרם אושר – המקטעים אינם נספרים')).toHaveLength(2);
    expect(view.repositories.every((repository) => repository.savedBatches.length === 0)).toBe(true);
  });
});
