import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset, StudyRecord, StudyRole } from '../models';
import { ResearchFileMemory } from '../repositories';
import { assessRecordingAvailability } from '../services/recordingAvailability';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { at } from './fixtures';
import { localExportFiles, localFixture } from './localFixtures';
import { FakeAuthRepository, type FakeDatabase, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { buildZip } from './zipFixture';

/*
 * מדידה לפי AOI מקומי בעמוד "הכנה לניתוח" (שלב 18B): ייצוא בלי קובצי AOI של Pupil Cloud,
 * אימות קואורדינטות ותצוגת הקיבועים. כל הקבצים, התמונות והמזהים סינתטיים.
 */

const fixture = localFixture();

function exportZip(source: Parameters<typeof localExportFiles>[0] = fixture): File {
  const encoder = new TextEncoder();
  const zip = buildZip(
    Object.entries(localExportFiles(source)).map(([name, content]) => ({
      name,
      data: typeof content === 'string' ? encoder.encode(content) : content,
    })),
  );
  return new File([zip.bytes.slice()], 'synthetic_export.zip', { type: 'application/zip' });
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

async function downloaded(filename: string): Promise<string> {
  const entry = downloads.find((download) => download.filename === filename);
  if (entry === undefined) throw new Error(`no download ${filename}`);
  return new TextDecoder().decode(await entry.blob.arrayBuffer());
}

/** שורות של CSV פשוט (בלי מירכאות), לפי שם העמודה. */
async function rowsOf(filename: string): Promise<Record<string, string>[]> {
  const [header = '', ...lines] = (await downloaded(filename)).trim().split('\r\n');
  const names = header.split(',');
  return lines.map((line) => Object.fromEntries(line.split(',').map((cell, index) => [names[index] ?? '', cell])));
}

afterEach(() => {
  vi.restoreAllMocks();
});

interface OpenOptions {
  role: StudyRole;
  researcherCode?: string;
  databases?: Map<string, FakeDatabase>;
  dataset?: StudyDataset;
  study?: StudyRecord;
  researchFiles?: Map<string, ResearchFileMemory>;
}

async function openAs({ role, researcherCode = 'RA-01', databases = new Map<string, FakeDatabase>(), dataset = fixture.dataset, study = STUDY_A, researchFiles }: OpenOptions) {
  const auth = new FakeAuthRepository();
  auth.studies = [study];
  auth.memberships = [membershipIn(study, { role, researcherCode, id: `member-${researcherCode}` })];
  const view = renderDatabaseApp({ auth, route: '/analysis', databases, dataset: () => dataset, ...(researchFiles ? { researchFiles } : {}) });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('heading', { level: 2, name: 'ריצת ניתוח שמורה' });
  return view;
}

interface View {
  user: UserEvent;
}

async function createLocalRun(view: View, code: string) {
  await view.user.type(screen.getByLabelText('קוד ריצה חדשה'), code);
  await view.user.click(within(screen.getByRole('group', { name: /מקור המדידה של הריצה/ })).getByRole('radio', { name: /AOI מקומי/ }));
  await view.user.click(screen.getByRole('button', { name: 'יצירת ריצה' }));
  await screen.findByText(`הריצה ${code} נוצרה, וההגדרות הנוכחיות נשמרו בה.`);
}

function folder(name: string): HTMLElement {
  const report = screen.getByRole('region', { name: 'דוח הייבוא' });
  const section = within(report).getByRole('heading', { level: 3, name }).closest('section');
  if (section === null) throw new Error('folder report missing');
  return section;
}

async function confirmFolder(view: View, name: string, imageId: string) {
  await view.user.selectOptions(screen.getByLabelText(`תמונת ייחוס לתיקייה ${name}`), imageId);
  await view.user.click(within(folder(name)).getByRole('button', { name: 'אישור השיוך' }));
  await within(folder(name)).findByText(/\(לפי תוכן זהה\)/);
}

async function openVerification(view: View, name: string) {
  await view.user.click(within(folder(name)).getByRole('button', { name: 'אימות קואורדינטות' }));
  return screen.findByRole('dialog', { name: 'אימות קואורדינטות' });
}

function answer(dialog: HTMLElement, quadrant: RegExp, label: string): HTMLElement {
  return within(within(dialog).getByRole('group', { name: quadrant })).getByRole('radio', { name: label });
}

async function verifyFolder(view: View, name: string) {
  const dialog = await openVerification(view, name);
  await view.user.click(answer(dialog, /^למעלה משמאל/, 'תואם'));
  await view.user.click(answer(dialog, /^למעלה מימין/, 'אין נקודה לבדיקה'));
  await view.user.click(answer(dialog, /^למטה משמאל/, 'אין נקודה לבדיקה'));
  await view.user.click(answer(dialog, /^למטה מימין/, 'תואם'));
  for (const checkbox of within(dialog).getAllByRole('checkbox')) await view.user.click(checkbox);
  await view.user.click(within(dialog).getByRole('button', { name: 'אישור הקואורדינטות' }));
  await within(folder(name)).findByText(/הקואורדינטות אומתו/);
}

async function importExport(view: View) {
  await view.user.upload(screen.getByLabelText('בחירת קובצי ZIP'), exportZip());
  await screen.findByText('rim_he: נקראה ונוספה.');
}

describe('the coordinate verification workflow', () => {
  it('counts nothing before a verification, starts with nothing selected and is blocked by a mismatch', async () => {
    const view = await openAs({ role: 'researcher' });
    await createLocalRun(view, 'LOCAL-1');
    await importExport(view);
    // בלי שיוך של תמונה אין מה לאמת.
    expect(within(folder('rim_he')).getByRole('button', { name: 'אימות קואורדינטות' })).toBeDisabled();
    await confirmFolder(view, 'rim_he', fixture.child.hebrewImageId);
    expect(within(folder('rim_he')).getByText('הקואורדינטות טרם אומתו – המקטעים אינם נספרים')).toBeInTheDocument();

    const dialog = await openVerification(view, 'rim_he');
    for (const radio of within(dialog).getAllByRole('radio')) expect(radio).not.toBeChecked();
    for (const checkbox of within(dialog).getAllByRole('checkbox')) expect(checkbox).not.toBeChecked();
    const facts = within(dialog).getByLabelText('נתוני התמונה והייצוא');
    expect(within(facts).getAllByText('64 × 40 px')).toHaveLength(2);
    expect(facts).toHaveTextContent('תוכן זהה');
    expect(facts).toHaveTextContent('rim_he');
    const save = within(dialog).getByRole('button', { name: 'אישור הקואורדינטות' });
    expect(save).toBeDisabled();

    await view.user.click(within(within(dialog).getByRole('group', { name: /^למעלה משמאל/ })).getAllByRole('button', { name: /^קיבוע/ })[0] ?? save);
    const details = within(dialog).getByLabelText('פרטי הקיבוע');
    expect(details).toHaveTextContent('5,000 ms');
    expect(details).toHaveTextContent('למעלה משמאל');

    for (const checkbox of within(dialog).getAllByRole('checkbox')) await view.user.click(checkbox);
    await view.user.click(answer(dialog, /^למעלה משמאל/, 'תואם'));
    await view.user.click(answer(dialog, /^למעלה מימין/, 'אין נקודה לבדיקה'));
    await view.user.click(answer(dialog, /^למטה משמאל/, 'אין נקודה לבדיקה'));
    await view.user.click(answer(dialog, /^למטה מימין/, 'אינו תואם'));
    expect(within(dialog).getByRole('status')).toHaveTextContent('סומנה אי-התאמה');
    expect(save).toBeDisabled();
    await view.user.click(answer(dialog, /^למטה מימין/, 'אין נקודה לבדיקה'));
    expect(within(dialog).getByRole('status')).toHaveTextContent('נדרשת התאמה בשני רבעים מנוגדים');
    expect(save).toBeDisabled();
    await view.user.click(answer(dialog, /^למטה מימין/, 'תואם'));
    expect(save).toBeEnabled();
    await view.user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    expect(within(folder('rim_he')).getByText('הקואורדינטות טרם אומתו – המקטעים אינם נספרים')).toBeInTheDocument();
  });

  it('records the verification with the reviewer, and withdraws it on request', async () => {
    const view = await openAs({ role: 'researcher' });
    await createLocalRun(view, 'LOCAL-1');
    await importExport(view);
    await confirmFolder(view, 'rim_he', fixture.child.hebrewImageId);
    await verifyFolder(view, 'rim_he');
    expect(within(folder('rim_he')).getByText(/הקואורדינטות אומתו · RA-01 · טרם נשמר בריצה/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
    await screen.findByText('השינויים נשמרו בריצה.');
    const stored = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(stored?.analysisCoordinateVerifications.map((entry) => [entry.decidedBy, entry.withdrawnAt, entry.referenceImageId])).toEqual([
      ['RA-01', null, fixture.child.hebrewImageId],
    ]);

    await view.user.click(within(folder('rim_he')).getByRole('button', { name: 'ביטול האימות' }));
    expect(within(folder('rim_he')).getByText('הקואורדינטות טרם אומתו – המקטעים אינם נספרים')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
    await waitFor(async () => {
      const after = await view.databaseOf(STUDY_A.id).store.getDataset();
      expect(after?.analysisCoordinateVerifications.map((entry) => entry.withdrawnBy)).toEqual(['RA-01']);
    });
  });
});

describe('the fixation inspection view', () => {
  it('shows points, areas, path and details without any Pupil AOI file, to a viewer as well', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const view = await openAs({ role: 'viewer' });
    await importExport(view);
    expect(within(folder('rim_he')).queryByRole('button', { name: 'אימות קואורדינטות' })).not.toBeInTheDocument();
    await view.user.click(within(folder('rim_he')).getByRole('button', { name: 'תצוגת קיבועים' }));
    const dialog = await screen.findByRole('dialog', { name: 'תצוגת קיבועים' });
    const canvas = within(dialog).getByTestId('fixation-canvas');
    // השיוך של התמונה לא אושר: הקיבועים מוצגים, ואין AOI שניתן להחיל.
    expect(canvas.querySelectorAll('[data-fixation]')).toHaveLength(9);
    expect(canvas.querySelectorAll('[data-aoi-region]')).toHaveLength(0);
    expect(canvas.querySelector('image')?.getAttribute('href')).toMatch(/^data:image\/png;base64,/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(view.repositories.every((repository) => repository.savedBatches.length === 0)).toBe(true);
  });

  it('filters by category, toggles the layers, zooms and selects a fixation by keyboard and by touch', async () => {
    const view = await openAs({ role: 'researcher' });
    await createLocalRun(view, 'LOCAL-1');
    await importExport(view);
    await confirmFolder(view, 'rim_he', fixture.child.hebrewImageId);
    const table = await screen.findByRole('region', { name: 'מקטעי המיפוי' });
    await view.user.click(within(table).getByRole('button', { name: 'תצוגת הקיבועים של המקטע section-he-0001' }));
    const dialog = await screen.findByRole('dialog', { name: 'תצוגת קיבועים' });
    const canvas = within(dialog).getByTestId('fixation-canvas');
    const count = (selector: string) => canvas.querySelectorAll(selector).length;
    expect(count('[data-aoi-region]')).toBe(5);
    expect(count('[data-scanpath]')).toBe(0);

    await view.user.click(within(dialog).getByRole('checkbox', { name: 'טקסט' }));
    expect(count('[data-fixation]')).toBe(7);
    await view.user.click(within(dialog).getByRole('checkbox', { name: 'טקסט' }));
    await view.user.click(within(dialog).getByRole('checkbox', { name: /רצף הסריקה/ }));
    expect(count('[data-scanpath]')).toBe(1);
    await view.user.click(within(dialog).getByRole('checkbox', { name: 'אזורי AOI מאושרים' }));
    expect(count('[data-aoi-region]')).toBe(0);

    const zoom = within(dialog).getByTestId('fixation-zoom');
    const before = zoom.textContent;
    await view.user.click(within(dialog).getByRole('button', { name: 'הגדלה' }));
    expect(zoom.textContent).not.toBe(before);
    await view.user.click(within(dialog).getByRole('button', { name: 'התאמה למסך' }));
    expect(zoom.textContent).toBe(before);

    fireEvent.keyDown(canvas, { key: 'ArrowRight' });
    const details = within(dialog).getByLabelText('פרטי הקיבוע');
    expect(details).toHaveTextContent('600 ms');
    expect(details).toHaveTextContent('45');
    expect(details).toHaveTextContent('טקסט');

    // נגיעה בעיגול של הקיבוע השני, במקום שבו הוא מצויר.
    const second = canvas.querySelectorAll('[data-fixation] circle');
    const target = [...second].find((circle) => Number(circle.getAttribute('r')) > 25);
    const clientX = Number(target?.getAttribute('cx'));
    const clientY = Number(target?.getAttribute('cy'));
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX, clientY });
    fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'touch', clientX, clientY });
    expect(within(dialog).getByLabelText('פרטי הקיבוע')).toHaveTextContent('איור');

    await view.user.click(within(dialog).getByRole('checkbox', { name: 'קיבועים' }));
    expect(count('[data-fixation]')).toBe(0);
    expect(count('[data-scanpath]')).toBe(0);
  });
});

/* ---------- מקרה הקבלה: מהייבוא ועד קובצי ה-JASP ---------- */

function savedStatus(): HTMLElement {
  return screen.getByRole('list', { name: 'מצב ההחלטות השמורות' });
}

async function openRun(view: View, code: string) {
  await view.user.selectOptions(screen.getByLabelText('ריצה קיימת'), `${code} · AOI מקומי מאושר`);
  await view.user.click(screen.getByRole('button', { name: 'פתיחת הריצה' }));
  await screen.findByRole('heading', { name: 'ההחלטות השמורות על מקטעים' });
}

/** ייבוא, שיוך, אימות, אישור ושמירה של ריצת AOI מקומי מלאה. */
async function saveLocalRun(view: View) {
  await createLocalRun(view, 'LOCAL-1');
  await importExport(view);
  await confirmFolder(view, 'rim_he', fixture.child.hebrewImageId);
  await confirmFolder(view, 'rim_en', fixture.child.englishImageId);
  await verifyFolder(view, 'rim_he');
  await verifyFolder(view, 'rim_en');
  await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (2)' }));
  const dialog = await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' });
  await view.user.click(within(dialog).getByRole('button', { name: 'אישור' }));
  await view.user.click(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ }));
  await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
  await screen.findByText('השינויים נשמרו בריצה.');
}

function childRow(code: string): HTMLElement {
  const region = screen.getByRole('region', { name: 'קשב לטקסט לפי ילד/ה' });
  const row = within(region)
    .getAllByRole('row')
    .find((entry) => within(entry).queryByRole('rowheader')?.textContent === code);
  if (row === undefined) throw new Error(`no row for ${code}`);
  return row;
}

describe('a local_aoi run from the import to the JASP files', () => {
  it('carries 0.15, 0.08, 0.115 and 0.07 through approval, saving, a reload without files and the export', { timeout: 30_000 }, async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const databases = new Map<string, FakeDatabase>();
    const researcher = await openAs({ role: 'researcher', databases });
    await saveLocalRun(researcher);
    expect(within(savedStatus()).getByText('שמור ואומת מול הקבצים: 2')).toBeInTheDocument();
    const stored = await researcher.databaseOf(STUDY_A.id).store.getDataset();
    expect(stored?.analysisRuns.map((run) => run.measurementSource)).toEqual(['local_aoi']);
    expect(stored?.analysisSectionReviews.map((review) => review.local?.algorithm)).toEqual(['aoi-half-open-1', 'aoi-half-open-1']);
    const persisted = JSON.stringify(stored && Object.entries(stored).filter(([key]) => key.startsWith('analysis')));
    for (const forbidden of ['rim_he', 'fixations.csv', 'reference_image.png', 'data:image']) expect(persisted).not.toContain(forbidden);
    researcher.unmount();

    // ביקור אחר, של אדם אחר, בלי הקבצים.
    const study = { ...STUDY_A, analysisExportsEnabled: true };
    const admin = await openAs({ role: 'admin', researcherCode: 'RA-02', databases, study });
    admin.databaseOf(STUDY_A.id).analysisExportsEnabled = true;
    await openRun(admin, 'LOCAL-1');
    expect(within(savedStatus()).getByText('שמור – נספר לפי הסכומים השמורים: 2')).toBeInTheDocument();
    for (const value of ['0.15', '0.08', '0.115', '0.07']) expect(childRow('007')).toHaveTextContent(value);

    await admin.user.click(screen.getByRole('button', { name: 'ייצוא מבוקר…' }));
    const dialog = await screen.findByRole('dialog', { name: 'ייצוא ניתוח מבוקר' });
    expect(within(dialog).getByText('AOI מקומי מאושר')).toBeInTheDocument();
    await admin.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await admin.user.click(within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' }));
    await within(dialog).findByText(/הייצוא נרשם/);

    expect(await downloaded('H1_Paired_T_Test.csv')).toBe(
      'participant_id,pa_he,pa_en,pa_he_minus_en,print_ms_he,illustration_ms_he,print_ms_en,illustration_ms_en\r\n' +
        '007,0.15,0.08,0.07,1500,8500,800,9200\r\n',
    );
    const h2 = at(await rowsOf('H2_Multiple_Regression.csv'), 0);
    expect(Object.keys(h2)).toEqual(['participant_id', 'pa_mean', 'cdi_expressive_vocabulary_raw', 'age_months']);
    expect(h2).toMatchObject({ participant_id: '007', pa_mean: '0.115', cdi_expressive_vocabulary_raw: '120' });

    const geometry = (id: string) => at(fixture.dataset.aoiSets.filter((set) => set.id === id), 0).geometrySha256;
    expect(at(await rowsOf('Daniel_Test_Master.csv'), 0)).toMatchObject({
      measurement_source: 'local_aoi',
      classification_algorithm: 'aoi-half-open-1',
      aoi_geometry_sha256: [geometry('AOI-HE-1'), geometry('AOI-EN-1')].sort().join(';'),
    });
    const spreads = await rowsOf('Spread_Metrics.csv');
    expect(spreads).toHaveLength(2);
    expect(at(spreads, 0)).toMatchObject({
      printed_language: 'hebrew',
      print_ms: '1500',
      print_count: '2',
      illustration_ms: '8500',
      other_print_ms: '30',
      other_page_ms: '20',
      off_book_ms: '250',
      mapping_missing_count: '1',
      ignore_ms: '40',
      ignore_count: '1',
      outside_all_aois_ms: '70',
      outside_all_aois_count: '1',
      fixation_rows: '11',
      quarantined_rows: '0',
      measurement_source: 'local_aoi',
      aoi_geometry_sha256: geometry('AOI-HE-1'),
    });
    expect(Number(at(spreads, 0).mapped_fixation_share)).toBeCloseTo(10 / 11, 10);

    const text = await downloaded('Analysis_Manifest.json');
    const manifest = JSON.parse(text) as {
      measurement: { source: string; aoi_definitions: unknown[]; coordinate_verifications: { coordinate_convention: string }[] };
    };
    expect(manifest.measurement.source).toBe('local_aoi');
    expect(manifest.measurement.aoi_definitions).toHaveLength(2);
    expect(manifest.measurement.coordinate_verifications.map((entry) => entry.coordinate_convention)).toEqual([
      'top_left_y_down_px',
      'top_left_y_down_px',
    ]);
    for (const forbidden of ['RA-01', 'RA-02', 'RL-', 'AOI-HE-1']) expect(text).not.toContain(forbidden);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps a saved run of an archived study readable, and offers no change or export', { timeout: 30_000 }, async () => {
    const databases = new Map<string, FakeDatabase>();
    const researcher = await openAs({ role: 'researcher', databases });
    await saveLocalRun(researcher);
    researcher.unmount();
    const study = { ...STUDY_A, isArchived: true, analysisExportsEnabled: true };
    const admin = await openAs({ role: 'admin', databases, study });
    await openRun(admin, 'LOCAL-1');
    expect(childRow('007')).toHaveTextContent('0.115');
    for (const name of ['יצירת ריצה', 'שמירה בריצה', 'ביטול האישור', 'ייצוא מבוקר…']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('does not overwrite a verification another researcher withdrew in the meantime', { timeout: 30_000 }, async () => {
    const databases = new Map<string, FakeDatabase>();
    const view = await openAs({ role: 'researcher', databases });
    await saveLocalRun(view);
    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.store.getSnapshot();
    const verification = snapshot?.dataset.analysisCoordinateVerifications.find(
      (entry) => entry.referenceImageId === fixture.child.hebrewImageId,
    );
    if (snapshot == null || verification === undefined) throw new Error('no verification');
    await view.user.click(within(folder('rim_he')).getByRole('button', { name: 'ביטול האימות' }));
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'analysisCoordinateVerification',
        record: { ...verification, withdrawnBy: 'RA-02', withdrawnAt: '2026-12-21T10:00:00.000Z' },
        expectedVersion: snapshot.versions[verification.id] ?? 1,
      },
    ]);
    await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    const after = await database.store.getDataset();
    expect(after?.analysisCoordinateVerifications.find((entry) => entry.id === verification.id)?.withdrawnBy).toBe('RA-02');
  });
});

/* ---------- קבצים שמורים במאגר (שלב 18C). מאגר בזיכרון: אינו מוכיח את הרשאות Supabase Storage. ---------- */

describe('stored export files', () => {
  const memoryMap = (enrichments = true) =>
    new Map([[STUDY_A.id, new ResearchFileMemory({ stimuli: false, enrichments, eye_tracking: false })]]);
  const memoryOf = (files: Map<string, ResearchFileMemory>) => {
    const memory = files.get(STUDY_A.id);
    if (memory === undefined) throw new Error('memory expected');
    return memory;
  };

  async function storeFolder(view: View, name: string) {
    await view.user.click(await within(folder(name)).findByRole('button', { name: 'בחירת קבצים לשמירה…' }));
    const dialog = await screen.findByRole('dialog', { name: 'שמירת הייצוא במאגר המחקר' });
    await view.user.click(within(dialog).getByRole('button', { name: /^שמירה/ }));
    await within(folder(name)).findByText(/^שמור במאגר: \d+ קבצים$/);
  }

  it('reopens a saved run from the stored files, and a replaced export outdates its approvals', { timeout: 40_000 }, async () => {
    const databases = new Map<string, FakeDatabase>();
    const researchFiles = memoryMap();
    const first = await openAs({ role: 'researcher', databases, researchFiles });
    await saveLocalRun(first);
    await storeFolder(first, 'rim_he');
    await storeFolder(first, 'rim_en');
    const memory = memoryOf(researchFiles);
    expect(memory.enrichments).toHaveLength(2);
    expect(JSON.stringify([memory.files, memory.enrichments])).not.toMatch(/rim_|fixations\.csv|synthetic_export|"007"/);
    const reviewsBefore = (await first.databaseOf(STUDY_A.id).store.getDataset())?.analysisSectionReviews;
    const availability = async (view: typeof first) => {
      const dataset = await view.databaseOf(STUDY_A.id).store.getDataset();
      const recording = dataset?.recordings.find((entry) => entry.pupilCloudId === fixture.child.hebrewRef);
      if (!dataset || recording === undefined) throw new Error('recording expected');
      const items = assessRecordingAvailability(dataset, recording, { snapshot: memory, canSeeRawFiles: true });
      return Object.fromEntries(items.map((item) => [item.key, item.status]));
    };
    expect(await availability(first)).toMatchObject({
      mapped_fixations: 'available',
      raw_gaze: 'missing',
      reference_images: 'available',
      aoi_approved: 'available',
      coordinates_verified: 'available',
      measurement: 'available',
      export_ready: 'available',
    });
    first.unmount();

    // ביקור חדש, בלי הקבצים במכשיר.
    const second = await openAs({ role: 'researcher', researcherCode: 'RA-02', databases, researchFiles });
    await openRun(second, 'LOCAL-1');
    expect(within(savedStatus()).getByText('שמור – נספר לפי הסכומים השמורים: 2')).toBeInTheDocument();
    await second.user.click(await screen.findByRole('button', { name: 'טעינה מהמאגר (2 ייצואים)' }));
    expect(await within(savedStatus()).findByText('שמור ואומת מול הקבצים: 2')).toBeInTheDocument();
    expect(screen.getAllByText(/נפתח, והגיבוב של כל קובץ נבדק/).length).toBeGreaterThan(0);
    for (const value of ['0.15', '0.08', '0.115', '0.07']) expect(childRow('007')).toHaveTextContent(value);

    // ייצוא חדש של אותה הקלטה: חובה לבחור את היחס לייצוא הקודם.
    const changed = { ...fixture, hebrewRows: fixture.hebrewRows.slice(0, -1) };
    await second.user.upload(screen.getByLabelText('בחירת קובצי ZIP'), exportZip(changed));
    await screen.findByText('rim_he: נקראה ונוספה.');
    await second.user.click(within(folder('rim_he')).getByRole('button', { name: 'בחירת קבצים לשמירה…' }));
    const dialog = await screen.findByRole('dialog', { name: 'שמירת הייצוא במאגר המחקר' });
    const save = within(dialog).getByRole('button', { name: /^שמירה/ });
    expect(save).toBeDisabled();
    await second.user.selectOptions(
      within(dialog).getByRole('combobox', { name: 'היחס לייצוא שמור של אותן הקלטות' }),
      within(dialog).getByRole('option', { name: /^מחליף את/ }),
    );
    await second.user.click(save);
    expect(await within(savedStatus()).findByText('שמור – האישור אינו תקף: 1')).toBeInTheDocument();
    expect(childRow('007')).not.toHaveTextContent('0.115');
    expect(await availability(second)).toMatchObject({ measurement: 'invalid', export_ready: 'invalid' });
    // ההיסטוריה עצמה לא השתנתה.
    expect((await second.databaseOf(STUDY_A.id).store.getDataset())?.analysisSectionReviews).toEqual(reviewsBefore);
    expect(memory.files.filter((file) => file.kind === 'mapped_fixations').map((file) => file.versionNumber)).toEqual([1, 1, 2]);
  });

  it('offers no storing while the switch is off, to a viewer or in an archived study', { timeout: 20_000 }, async () => {
    for (const options of [
      { role: 'researcher' as const, researchFiles: memoryMap(false) },
      { role: 'viewer' as const, researchFiles: memoryMap() },
      { role: 'admin' as const, researchFiles: memoryMap(), study: { ...STUDY_A, isArchived: true } },
    ]) {
      const view = await openAs(options);
      await importExport(view);
      expect(within(folder('rim_he')).queryByRole('button', { name: 'בחירת קבצים לשמירה…' })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('does not store a file that holds a recording outside the study', async () => {
    const researchFiles = memoryMap();
    const dataset = {
      ...fixture.dataset,
      recordings: fixture.dataset.recordings.map((recording) =>
        recording.pupilCloudId === fixture.child.hebrewRef ? { ...recording, pupilCloudId: null } : recording,
      ),
    };
    const view = await openAs({ role: 'researcher', researchFiles, dataset });
    await importExport(view);
    await view.user.click(await within(folder('rim_he')).findByRole('button', { name: 'בחירת קבצים לשמירה…' }));
    const dialog = await screen.findByRole('dialog', { name: 'שמירת הייצוא במאגר המחקר' });
    expect(within(dialog).getByText(/בקובץ יש הקלטות שאינן במחקר/)).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /^קיבועים ממופים/ })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /^שמירה/ })).toBeDisabled();
    expect(memoryOf(researchFiles).files).toHaveLength(0);
  });
});
