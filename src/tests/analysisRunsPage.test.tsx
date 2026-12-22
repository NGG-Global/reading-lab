import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GazeSectionReview, StudyDataset, StudyRecord, StudyRole } from '../models';
import { applyDatasetChanges } from '../repositories/applyChanges';
import {
  buildRunCreation,
  createRunOverrides,
  persistedReviewLookup,
  planRunSave,
  resolveRunState,
  runRecordsOf,
} from '../services/analysisRuns';
import { analyzeGazeImport, EMPTY_PUPIL_IMPORT, sectionKeyOf } from '../services/gazeImport';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { at, questionnaire } from './fixtures';
import {
  approvedReview,
  canonicalSettings,
  fixationCsv,
  gazeDataset,
  gazeFile,
  segmentRows,
  stampApprovals,
  type FixationRowSpec,
} from './gazeFixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  type FakeDatabase,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  STUDY_B,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';

/*
 * ריצת ניתוח שמורה בעמוד "הכנה לניתוח" (שלב 14): שמירה וחזרה לעבודה, שני חוקרים,
 * מנהל/ת מחקר וייצוא מבוקר, צופה ובידוד בין מחקרים. כל הנתונים והקבצים סינתטיים.
 */

const { dataset: baseDataset, children } = gazeDataset(['001', '002']);
const first = at(children, 0);
if (first === undefined) throw new Error('fixture');

/** הדוגמה המחייבת: עברית (1000, 9000) + (1000, 39000), אנגלית (3000, 47000). */
const FIXTURE_ROWS: FixationRowSpec[] = [
  ...segmentRows(first.hebrewRef, 'he-1', 1000, 9000, 0),
  ...segmentRows(first.hebrewRef, 'he-2', 1000, 39000, 20000),
  ...segmentRows(first.englishRef, 'en-1', 3000, 47000, 0),
];
const FIXTURE_TEXT = fixationCsv(FIXTURE_ROWS);

const analysisDataset: StudyDataset = {
  ...baseDataset,
  questionnaires: [
    questionnaire('Q-001', first.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 120 }),
  ],
};

/** ריצה `PILOT-1` שבה שלושת המקטעים של 001 אושרו ונשמרו בידי RA-01. */
function seededDataset(): StudyDataset {
  const file = gazeFile('fixations', 'fixations.csv', FIXTURE_TEXT);
  const context = { researcherCode: 'RA-01', now: new Date('2026-12-20T09:00:00.000Z') };
  const creation = buildRunCreation(
    analysisDataset,
    'PILOT-1',
    { measurementSource: 'pupil_aoi', settings: canonicalSettings(), confirmations: {}, verifications: {}, sessionSelections: {}, cdiScoringVerified: false, groups: [] },
    context,
  );
  const withRun = applyDatasetChanges(analysisDataset, creation);
  const runId = at(creation.analysisRuns ?? [], 0)?.id ?? '';
  const records = runRecordsOf(withRun, runId);
  if (records === null) throw new Error('no run');
  const overrides = createRunOverrides();
  const effective = resolveRunState(records, overrides, [file], []);
  const approvals: Record<string, GazeSectionReview> = {};
  for (const row of FIXTURE_ROWS) {
    approvals[sectionKeyOf(file.sha256, row.recording, 'enr-1', row.section)] = approvedReview(
      row.recording === first.hebrewRef ? first.hebrewImageId : first.englishImageId,
    );
  }
  const localReviews = stampApprovals(withRun, [file], effective.settings, approvals);
  const analysis = analyzeGazeImport(
    withRun,
    [file],
    effective.settings,
    localReviews,
    EMPTY_PUPIL_IMPORT,
    persistedReviewLookup(withRun, records),
  );
  const plan = planRunSave({
    dataset: withRun,
    records,
    versions: {},
    overrides,
    localReviews,
    effective,
    analysis,
    files: [file],
    groups: [],
    ...context,
  });
  if (plan.counts.approvals !== 3) throw new Error('seed did not approve the three sections');
  return applyDatasetChanges(withRun, plan.changes);
}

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

async function mapCanonicalColumns(view: { user: UserEvent }) {
  await view.user.click(screen.getByRole('button', { name: 'התאמה לפי שמות השדות של היישום' }));
  await view.user.selectOptions(screen.getByLabelText('יחידת המשך'), 'מילישניות (ms)');
  await view.user.selectOptions(screen.getByLabelText('יחידת זמן ההתחלה'), 'מילישניות (ms)');
}

/** קריאת הקובץ, מיפוי, שיוך ואישור של שלושת המקטעים – בזיכרון בלבד. */
async function importAndApprove(view: { user: UserEvent }) {
  await view.user.upload(screen.getByLabelText('בחירת קובצי קיבועים'), csvFile('fixations.csv', FIXTURE_TEXT));
  await screen.findByText(/נקרא ונוסף\./);
  await mapCanonicalColumns(view);
  await view.user.selectOptions(screen.getByLabelText('שיוך התווית PRINT'), 'טקסט');
  await view.user.selectOptions(screen.getByLabelText('שיוך התווית ILLUSTRATION'), 'איור');
  await view.user.selectOptions(screen.getByLabelText('שיוך ערך המיפוי yes'), 'על תמונת הייחוס');
  const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
  await view.user.type(screen.getByLabelText('גרסת AOI לכל המקטעים שאין להם גרסה'), 'AOI-1');
  await view.user.click(screen.getByRole('button', { name: 'החלה (3)' }));
  for (const sectionId of ['he-1', 'he-2', 'en-1']) {
    const select = within(table).getByLabelText(`תמונת ייחוס למקטע ${sectionId}`);
    const option = within(select).getAllByRole('option').find((entry) => entry.textContent.includes('כפולה 1'));
    if (option === undefined) throw new Error('reference option missing');
    await view.user.selectOptions(select, option);
  }
  await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (3)' }));
  const dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
  await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
  await waitFor(() => {
    expect(within(table).getAllByText('נספר')).toHaveLength(3);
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

function savedStatus(): HTMLElement {
  return screen.getByRole('list', { name: 'מצב ההחלטות השמורות' });
}

async function createAndSaveRun(view: { user: UserEvent }, code: string) {
  await view.user.type(screen.getByLabelText('קוד ריצה חדשה'), code);
  // בלי בחירה מפורשת של מקור המדידה אין יצירה.
  expect(screen.getByRole('button', { name: 'יצירת ריצה' })).toBeDisabled();
  await view.user.click(within(screen.getByRole('group', { name: /מקור המדידה של הריצה/ })).getByRole('radio', { name: /^AOI של Pupil Cloud/ }));
  await view.user.click(screen.getByRole('button', { name: 'יצירת ריצה' }));
  await screen.findByText(`הריצה ${code} נוצרה, וההגדרות הנוכחיות נשמרו בה.`);
  const pending = screen.getByRole('heading', { name: 'שינויים שטרם נשמרו' }).parentElement;
  if (pending === null) throw new Error('no pending section');
  expect(pending).toHaveTextContent('3 אישורי מקטעים');
  await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
  await screen.findByText('השינויים נשמרו בריצה.');
}

async function openRun(view: { user: UserEvent }, code: string) {
  await view.user.selectOptions(screen.getByLabelText('ריצה קיימת'), `${code} · AOI של Pupil Cloud`);
  await view.user.click(screen.getByRole('button', { name: 'פתיחת הריצה' }));
  await screen.findByRole('heading', { name: 'ההחלטות השמורות על מקטעים' });
}

interface OpenOptions {
  role: StudyRole;
  researcherCode?: string;
  databases?: Map<string, FakeDatabase>;
  /** מתג ייצוא הניתוח כפי שהמחקר מוצג ללקוח. */
  exportsEnabled?: boolean;
  study?: StudyRecord;
  dataset?: (studyId: string) => StudyDataset;
}

async function openAs({
  role,
  researcherCode = 'RA-01',
  databases = new Map<string, FakeDatabase>(),
  exportsEnabled = false,
  study = STUDY_A,
  dataset = () => analysisDataset,
}: OpenOptions) {
  const auth = new FakeAuthRepository();
  const shown = { ...study, analysisExportsEnabled: exportsEnabled };
  auth.studies = [shown, ...[STUDY_A, STUDY_B].filter((entry) => entry.id !== study.id)];
  auth.memberships = [membershipIn(shown, { role, researcherCode, id: `member-${researcherCode}` })];
  const view = renderDatabaseApp({ auth, route: '/analysis', databases, dataset });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('heading', { level: 2, name: 'ריצת ניתוח שמורה' });
  return view;
}

/* ---------- שמירה וחזרה לעבודה ---------- */

describe('a saved analysis run in the database workspace', () => {
  it('saves the decisions of one researcher and lets another resume them without the files, then verify them', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const databases = new Map<string, FakeDatabase>();
    const a = await openAs({ role: 'researcher', databases });
    expect(screen.getByText('לא נפתחה ריצה: העבודה בעמוד נשמרת בזיכרון בלבד ונמחקת בטעינה מחדש.')).toBeInTheDocument();
    await importAndApprove(a);
    await createAndSaveRun(a, 'PILOT-1');
    expect(within(savedStatus()).getByText('שמור ואומת מול הקבצים: 3')).toBeInTheDocument();

    const stored = await a.databaseOf(STUDY_A.id).store.getDataset();
    expect(stored?.analysisRuns.map((run) => run.code)).toEqual(['PILOT-1']);
    expect(stored?.analysisSectionReviews.map((review) => [review.decision, review.decidedBy])).toEqual([
      ['approved', 'RA-01'],
      ['approved', 'RA-01'],
      ['approved', 'RA-01'],
    ]);
    // שום שם קובץ, כותרת עמודה או ערך תווית אינו נשמר.
    const persisted = JSON.stringify(stored && Object.entries(stored).filter(([key]) => key.startsWith('analysis')));
    expect(persisted).not.toContain('fixations.csv');
    expect(persisted).not.toContain('PRINT');
    a.unmount();

    // חוקר/ת אחר/ת פותח/ת את הריצה בלי לבחור את הקבצים.
    const b = await openAs({ role: 'researcher', researcherCode: 'RA-02', databases });
    await openRun(b, 'PILOT-1');
    expect(within(savedStatus()).getByText('שמור – נספר לפי הסכומים השמורים: 3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'קבצים רשומים בריצה שלא נבחרו בביקור (1)' })).toBeInTheDocument();
    expect(childRow('001')).toHaveTextContent('0.04');
    expect(childRow('001')).toHaveTextContent('0.06');

    // אותו תוכן בשם אחר: מזוהה לפי הגיבוב ומאמת את ההחלטות השמורות.
    await b.user.upload(screen.getByLabelText('בחירת קובצי קיבועים'), csvFile('again.csv', FIXTURE_TEXT));
    await waitFor(() => {
      expect(within(savedStatus()).getByText('שמור ואומת מול הקבצים: 3')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: /קבצים רשומים בריצה שלא נבחרו/ })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses to overwrite a run that another researcher changed, and shows the decisions it outdated', async () => {
    const databases = new Map<string, FakeDatabase>();
    const b = await openAs({ role: 'researcher', researcherCode: 'RA-02', databases, dataset: seededDataset });
    await openRun(b, 'PILOT-1');
    await b.user.click(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ }));
    expect(screen.getByRole('heading', { name: 'שינויים שטרם נשמרו' }).parentElement).toHaveTextContent('הגדרות הריצה');

    // בינתיים חוקר/ת אחר/ת שינה/תה את יחידת המשך של אותה ריצה.
    const database = b.databaseOf(STUDY_A.id);
    const snapshot = await database.store.getSnapshot();
    const run = at(snapshot?.dataset.analysisRuns ?? [], 0);
    if (run === undefined || snapshot === null) throw new Error('no run');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'analysisRun',
        record: { ...run, durationUnit: 's', decidedBy: 'RA-01' },
        expectedVersion: snapshot.versions[run.id] ?? 1,
      },
    ]);

    await b.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    const after = await database.store.getDataset();
    // דבר לא נדרס: היחידה של החוקר/ת האחר/ת נשמרה, והאישור של RA-02 לא נשמר.
    expect(after?.analysisRuns.map((entry) => [entry.durationUnit, entry.cdiScoringVerified])).toEqual([['s', false]]);

    await b.user.click(screen.getByRole('button', { name: 'טעינת הגרסה העדכנית' }));
    await waitFor(() => {
      expect(within(savedStatus()).getByText('שמור – האישור אינו תקף: 3')).toBeInTheDocument();
    });
    expect(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ })).not.toBeChecked();
    expect(screen.getByText('אין שינויים שטרם נשמרו.')).toBeInTheDocument();
  });

  it('lets a viewer open a run without changing anything', async () => {
    const view = await openAs({ role: 'viewer', dataset: seededDataset });
    expect(screen.getByText('התפקיד שלך מאפשר צפייה בלבד; יצירה ושמירה של ריצות אינן זמינות.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'יצירת ריצה' })).not.toBeInTheDocument();
    await openRun(view, 'PILOT-1');
    expect(within(savedStatus()).getByText('שמור – נספר לפי הסכומים השמורים: 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'שמירה בריצה' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ביטול האישור' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ייצוא מבוקר…' })).not.toBeInTheDocument();
  });

  it('never shows the runs of another study', async () => {
    const databases = new Map<string, FakeDatabase>();
    await openAs({
      role: 'admin',
      study: STUDY_B,
      databases,
      dataset: (studyId) => (studyId === STUDY_A.id ? seededDataset() : analysisDataset),
    });
    expect(screen.getByText('אין עדיין ריצות שמורות במחקר.')).toBeInTheDocument();
    expect(screen.queryByLabelText('ריצה קיימת')).not.toBeInTheDocument();
    expect(databases.has(STUDY_A.id)).toBe(false);
  });
});

/* ---------- ייצוא מבוקר ---------- */

describe('controlled analysis exports in the database workspace', () => {
  async function openExport(view: { user: UserEvent }) {
    await openRun(view, 'PILOT-1');
    await view.user.click(screen.getByRole('button', { name: 'ייצוא מבוקר…' }));
    return screen.findByRole('dialog', { name: 'ייצוא ניתוח מבוקר' });
  }

  it('records the export on the server before an administrator downloads anything, when the switch is on', async () => {
    const view = await openAs({ role: 'admin', exportsEnabled: true, dataset: seededDataset });
    view.databaseOf(STUDY_A.id).analysisExportsEnabled = true;
    const dialog = await openExport(view);
    expect(within(dialog).getByText(/PILOT-1@[0-9a-f]{12}/)).toBeInTheDocument();
    expect(within(dialog).getByText('cdi_scoring_not_verified')).toBeInTheDocument();
    expect(within(dialog).getByText('sections_counted_from_stored_totals')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' });
    expect(confirm).toBeDisabled();
    await view.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await view.user.click(confirm);
    await within(dialog).findByText(/הייצוא נרשם/);

    expect(downloads.map((download) => download.filename)).toEqual([
      'H1_Paired_T_Test.csv',
      'H2_Multiple_Regression.csv',
      'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv',
      'Exclusions.csv',
      'Recording_Metrics.csv',
      'Spread_Metrics.csv',
      'Data_Dictionary.csv',
      'Analysis_Manifest.json',
    ]);
    expect(await textOf(downloads[0])).toBe(
      '\uFEFFparticipant_id,pa_he,pa_en,pa_he_minus_en,print_ms_he,illustration_ms_he,print_ms_en,illustration_ms_en\r\n' +
        '001,0.04,0.06,-0.02,2000,48000,3000,47000\r\n',
    );
    const manifest = JSON.parse(await textOf(downloads[8])) as { analysis_run: string; counts: Record<string, number> };
    expect(manifest.analysis_run).toBe('PILOT-1');
    expect(manifest.counts).toMatchObject({ sections_counted: 3, sections_from_stored_totals: 3, h1_rows: 1, h2_rows: 0 });

    const stored = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(stored?.analysisExports).toHaveLength(1);
    expect(stored?.analysisExports[0]).toMatchObject({ exportedBy: 'RA-01', childCount: 2, h1Count: 1, h2Count: 0 });
    expect(stored?.analysisExports[0]?.files.map((file) => file.name)).toEqual(downloads.map((download) => download.filename));
  });

  it('downloads nothing and records nothing when the server refuses the export', async () => {
    // הלקוח מציג את המתג כפעיל, אבל במסד הנתונים הוא כבוי: השרת מכריע.
    const view = await openAs({ role: 'admin', exportsEnabled: true, dataset: seededDataset });
    const dialog = await openExport(view);
    await view.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' }));
    expect(await within(dialog).findByText(/השרת לא אישר את הייצוא/)).toBeInTheDocument();
    expect(downloads).toHaveLength(0);
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.analysisExports).toEqual([]);
  });

  it('offers no controlled export to an administrator while the switch is off, nor to a researcher when it is on', async () => {
    const admin = await openAs({ role: 'admin', dataset: seededDataset });
    await openRun(admin, 'PILOT-1');
    expect(screen.queryByRole('button', { name: 'ייצוא מבוקר…' })).not.toBeInTheDocument();
    expect(screen.getByText(/ייצוא ניתוח ממסד הנתונים מותר למנהלי מחקר בלבד/)).toBeInTheDocument();
    // הורדה ישירה של קובץ בודד אינה זמינה במסד הנתונים בכל מקרה.
    expect(screen.queryByRole('button', { name: /^הורדת / })).not.toBeInTheDocument();
    admin.unmount();

    const researcher = await openAs({ role: 'researcher', exportsEnabled: true, dataset: seededDataset });
    await openRun(researcher, 'PILOT-1');
    expect(screen.queryByRole('button', { name: 'ייצוא מבוקר…' })).not.toBeInTheDocument();
  });
});

/* ---------- מצב ההדגמה ---------- */

describe('controlled exports in the demo workspace', () => {
  it('keeps the per-file demo downloads, and records a controlled export in memory', async () => {
    const view = renderApp({ route: '/analysis', dataset: analysisDataset });
    await screen.findByRole('heading', { level: 2, name: 'ריצת ניתוח שמורה' });
    await importAndApprove(view);
    expect(screen.getByRole('button', { name: 'הורדת H1_Paired_T_Test.csv' })).toBeInTheDocument();
    expect(screen.getByText(/ייצוא מבוקר נרשם על ריצת ניתוח שמורה/)).toBeInTheDocument();

    await createAndSaveRun(view, 'DEMO-1');
    await view.user.click(screen.getByRole('button', { name: 'ייצוא מבוקר…' }));
    const dialog = await screen.findByRole('dialog', { name: 'ייצוא ניתוח מבוקר' });
    // היקף: רק קובצי H1 ו-H2.
    for (const name of [
      'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv',
      'Exclusions.csv',
      'Recording_Metrics.csv',
      'Spread_Metrics.csv',
      'Data_Dictionary.csv',
    ]) {
      await view.user.click(within(dialog).getByRole('checkbox', { name: new RegExp(name.replace('.', '\\.')) }));
    }
    await view.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' }));
    await within(dialog).findByText(/הייצוא נרשם/);
    expect(downloads.map((download) => download.filename)).toEqual([
      'H1_Paired_T_Test.csv',
      'H2_Multiple_Regression.csv',
      'Analysis_Manifest.json',
    ]);
    const dataset = await view.repository.getSnapshot().then((snapshot) => snapshot?.dataset);
    expect(dataset?.analysisExports.map((record) => [record.exportedBy, record.files.length])).toEqual([['RA-01', 3]]);
  });
});
