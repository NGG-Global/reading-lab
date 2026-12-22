import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset, StudyRole } from '../models';
import { localExportFiles, localFixture } from './localFixtures';
import { FakeAuthRepository, type FakeDatabase, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { buildZip } from './zipFixture';

/*
 * מדידה לפי AOI מקומי בעמוד "הכנה לניתוח" (שלב 18B): ייצוא בלי קובצי AOI של Pupil Cloud,
 * אימות קואורדינטות ותצוגת הקיבועים. כל הקבצים, התמונות והמזהים סינתטיים.
 */

const fixture = localFixture();

function exportZip(): File {
  const encoder = new TextEncoder();
  const zip = buildZip(
    Object.entries(localExportFiles(fixture)).map(([name, content]) => ({
      name,
      data: typeof content === 'string' ? encoder.encode(content) : content,
    })),
  );
  return new File([zip.bytes.slice()], 'synthetic_export.zip', { type: 'application/zip' });
}

afterEach(() => {
  vi.restoreAllMocks();
});

interface OpenOptions {
  role: StudyRole;
  researcherCode?: string;
  databases?: Map<string, FakeDatabase>;
  dataset?: StudyDataset;
}

async function openAs({ role, researcherCode = 'RA-01', databases = new Map<string, FakeDatabase>(), dataset = fixture.dataset }: OpenOptions) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role, researcherCode, id: `member-${researcherCode}` })];
  const view = renderDatabaseApp({ auth, route: '/analysis', databases, dataset: () => dataset });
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
