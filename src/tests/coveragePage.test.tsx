import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset } from '../models';
import { InMemoryResearchFileGateway, ResearchFileMemory } from '../repositories';
import { planWriteOperations } from '../services/writePlan';
import { generateDemoDataset } from '../services/demoData';
import { buildSpreadDecisionChanges } from '../services/spreadDecisions';
import { CODE, savedStudy } from './coverageFixtures';
import { signInTo } from './eyeTrackingSteps';
import { child, datasetOf as datasetOf2 } from './fixtures';
import { captureDownloads, childRow, downloaded, rowsOf } from './localMeasurementSteps';
import { renderApp } from './renderApp';
import { STUDY_A, STUDY_B, type FakeDatabase } from './renderDatabaseApp';

/* עמוד כיסוי נתוני המחקר (שלב 21A), על מחקר סינתטי עם נבדק/ת 8775 וריצה שמורה אחת. */

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network'))));
});

const TIMEOUT = 40_000;
type Options = Parameters<typeof signInTo>[2];

async function openCoverage(options: Options = {}, change: (dataset: StudyDataset) => StudyDataset = (dataset) => dataset) {
  const { dataset, runId } = await savedStudy();
  const memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });
  const databases = options.databases ?? new Map<string, FakeDatabase>();
  const view = await signInTo('/coverage', { dataset: change(dataset), memory }, { ...options, databases });
  await screen.findByRole('tab', { name: 'מטריצת כיסוי' });
  return { ...view, runId, memory };
}

type View = Awaited<ReturnType<typeof openCoverage>>;
const tab = (view: Pick<View, 'user'>, name: string) => view.user.click(screen.getByRole('tab', { name }));
const selectRun = (view: View) => view.user.selectOptions(screen.getByLabelText('ריצת ניתוח'), 'LOCAL-1 · AOI מקומי מאושר');
const cell = (language: string, status: string) => screen.findByRole('button', { name: new RegExp(`^${CODE}, ${language}, כפולה 1: ${status}`) });
const datasetOf = async (view: View) => {
  const dataset = await view.databaseOf(STUDY_A.id).store.getDataset();
  if (dataset === null) throw new Error('missing dataset');
  return dataset;
};

describe('coverage page', () => {
  it('shows unknown approvals as unknown until a run is chosen, and then the approved combinations', async () => {
    const view = await openCoverage();
    const figure = (name: RegExp) => screen.getByRole('button', { name });
    expect(figure(/^צירופים שאושרו/)).toHaveTextContent('לא ידוע');
    expect(figure(/^מוכנים ל-H1/)).toHaveTextContent('נדרשת ריצת ניתוח');
    await selectRun(view);
    await waitFor(() => {
      expect(figure(/^צירופים שאושרו/)).toHaveTextContent('3');
    });
    expect(figure(/^מוכנים ל-H1/)).toHaveTextContent(/1.*מתוך 1 נבדקים/);
    expect(window.location.hash).not.toContain(CODE);
    expect(fetch).not.toHaveBeenCalled();
  }, TIMEOUT);

  it('reports the values of the analysis page for 8775, from the saved totals and without files', async () => {
    const view = await openCoverage();
    await selectRun(view);
    await tab(view, 'מוכנות לניתוח');
    await view.user.click(await screen.findByRole('button', { name: `סיכום של נבדק/ת ${CODE}` }));
    const fact = (name: string) => screen.getByText(name, { selector: 'dt' }).nextElementSibling;
    expect(fact('PA בעברית')).toHaveTextContent('0.2');
    expect(fact('PA באנגלית')).toHaveTextContent('0.1');
    expect(fact('ממוצע PA')).toHaveTextContent('0.15');
    expect(fact('משך מאושר על טקסט')).toHaveTextContent('1.30');
    expect(fact('משך מאושר על איור')).toHaveTextContent('6.70');
    expect(fact('הקלטות: עברית, אנגלית, כתב מומצא')).toHaveTextContent('2, 1, 0');
    await view.user.click(screen.getByRole('link', { name: 'הכנה לניתוח' }));
    await waitFor(() => {
      expect(childRow(CODE)).toHaveTextContent('0.2');
    });
    expect(childRow(CODE)).toHaveTextContent('0.15');
  }, TIMEOUT);

  it('joins both Hebrew recordings in one cell and records a decision without touching the approvals', async () => {
    const view = await openCoverage();
    await selectRun(view);
    await tab(view, 'מטריצת כיסוי');
    await view.user.click(await cell('עברית', 'מאושר'));
    const dialog = await screen.findByRole('dialog', { name: `נבדק/ת ${CODE} – כפולה 1` });
    expect(within(dialog).getByRole('button', { name: `פתיחת ההקלטה ${CODE}-S1-HE-1` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `פתיחת ההקלטה ${CODE}-S1-HE-2` })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/נספרים 2 מקטעים: 1\.00 שנ׳ על טקסט ו-5\.00|נספרים 2 מקטעים: 1\.00 שנ׳ על טקסט ו-4\.00/);
    const save = within(dialog).getByRole('button', { name: 'רישום ההחלטה' });
    await view.user.click(within(dialog).getByRole('radio', { name: /^החרגה/ }));
    expect(save).toBeDisabled();
    const reason = within(dialog).getByLabelText<HTMLSelectElement>('הסיבה');
    await view.user.selectOptions(reason, reason.options[1]?.value ?? '');
    const before = await datasetOf(view);
    await view.user.click(save);
    await waitFor(async () => {
      expect((await datasetOf(view)).spreadDecisions).toHaveLength(1);
    });
    const after = await datasetOf(view);
    expect(after.spreadDecisions?.[0]).toMatchObject({ decision: 'excluded', decidedBy: 'RA-01', revision: 1 });
    expect(after.analysisSectionReviews).toEqual(before.analysisSectionReviews);
    await waitFor(() => {
      expect(dialog).toHaveTextContent(/החרגה מהמעקב: .*RA-01/);
    });
  }, TIMEOUT);

  it('keeps the form when another researcher decided first, and overwrites nothing', async () => {
    const view = await openCoverage();
    await tab(view, 'מטריצת כיסוי');
    const button = await screen.findByRole('button', { name: new RegExp(`^${CODE}, אנגלית, כפולה 1:`) });
    await view.user.click(button);
    const dialog = await screen.findByRole('dialog', { name: `נבדק/ת ${CODE} – כפולה 1` });
    await view.user.click(within(dialog).getByRole('radio', { name: /^הכפולה הוצגה/ }));
    const dataset = await datasetOf(view);
    const edition = dataset.stimulusEditions.find((entry) => entry.printedLanguage === 'english');
    const condition = dataset.conditions.find((entry) => entry.type === 'english');
    const image = dataset.referenceImages.find((entry) => entry.editionId === edition?.id && entry.kind === 'spread');
    const changes = buildSpreadDecisionChanges(
      [{ conditionId: condition?.id ?? '', editionId: edition?.id ?? '', sequence: image?.sequence ?? 0, baseRevision: 0 }],
      'presented', null, 'RA-02', new Date('2026-12-28T08:00:00Z'),
    );
    await view.databaseOf(STUDY_A.id).saveAsOtherResearcher(planWriteOperations(changes));
    await view.user.click(within(dialog).getByRole('button', { name: 'רישום ההחלטה' }));
    expect(await within(dialog).findByRole('button', { name: /טעינת הגרסה/ })).toBeInTheDocument();
    const stored = (await datasetOf(view)).spreadDecisions ?? [];
    expect(stored.map((entry) => entry.decidedBy)).toEqual(['RA-02']);
  }, TIMEOUT);

  it('is read only for a viewer, without stored exports, tasks or an export', async () => {
    const view = await openCoverage({ role: 'viewer' });
    expect(screen.getByText(/לתפקיד צופה אין גישה/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ייצוא תפעולי' })).toBeNull();
    await tab(view, 'מטריצת כיסוי');
    await view.user.click(await screen.findByRole('button', { name: new RegExp(`^${CODE}, אנגלית, כפולה 1:`) }));
    const dialog = await screen.findByRole('dialog', { name: `נבדק/ת ${CODE} – כפולה 1` });
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'ייבוא העשרה' })).toBeNull();
    await view.user.keyboard('{Escape}');
    await tab(view, 'בעיות לטיפול');
    expect(screen.queryByRole('button', { name: /^יצירת משימה/ })).toBeNull();
  }, TIMEOUT);

  it('works before migration 0020 was run, without offering a decision', async () => {
    const view = await openCoverage({}, (dataset) => ({ ...dataset, spreadDecisions: null }));
    await tab(view, 'מטריצת כיסוי');
    await view.user.click(await screen.findByRole('button', { name: new RegExp(`^${CODE}, עברית, כפולה 1:`) }));
    expect(await screen.findByText(/מיגרציה 0020/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'רישום ההחלטה' })).toBeNull();
  }, TIMEOUT);

  it('creates a task from a finding only after an explicit save, and never twice', async () => {
    const view = await openCoverage();
    await tab(view, 'בעיות לטיפול');
    const [create] = await screen.findAllByRole('button', { name: /^יצירת משימה: .*שאלון/i }).catch(() => screen.findAllByRole('button', { name: /^יצירת משימה/ }));
    const count = screen.getAllByRole('button', { name: /^יצירת משימה/ }).length;
    if (create === undefined) throw new Error('no finding');
    await view.user.click(create);
    const dialog = await screen.findByRole('dialog');
    expect((await datasetOf(view)).tasks).toHaveLength(0);
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המשימה' }));
    expect(await screen.findByRole('link', { name: 'יש משימה פתוחה' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^יצירת משימה/ })).toHaveLength(count - 1);
    const { tasks } = await datasetOf(view);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).not.toContain(CODE);
  }, TIMEOUT);

  it('records the operational export before downloading, and downloads nothing when it is refused', async () => {
    captureDownloads();
    const view = await openCoverage({ role: 'admin', exportsEnabled: true });
    expect(screen.getByRole('button', { name: 'ייצוא תפעולי' })).toBeDisabled();
    await selectRun(view);
    await view.user.click(await screen.findByRole('button', { name: 'ייצוא תפעולי' }));
    const dialog = await screen.findByRole('dialog', { name: 'ייצוא תפעולי' });
    const submit = within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' });
    expect(submit).toBeDisabled();
    await view.user.click(within(dialog).getByRole('checkbox'));
    view.databaseOf(STUDY_A.id).analysisExportsEnabled = false;
    await view.user.click(submit);
    expect(await within(dialog).findByText(/ולכן דבר לא הורד/)).toBeInTheDocument();
    await expect(downloaded('Research_Coverage.csv')).rejects.toThrow();
    view.databaseOf(STUDY_A.id).analysisExportsEnabled = true;
    await view.user.click(submit);
    expect(await within(dialog).findByText(/הייצוא נרשם, והורדו/)).toBeInTheDocument();
    const rows = await rowsOf('Research_Coverage.csv');
    expect(rows.filter((row) => row.coverage_status === 'approved')).toHaveLength(2);
    const text = await downloaded('Research_Coverage.csv');
    expect(text).not.toMatch(/pc-8775|section-he|רמז/);
    expect((await datasetOf(view)).analysisExports).toHaveLength(1);
  }, TIMEOUT);

  it('shows nothing of one study in another', async () => {
    const { dataset } = await savedStudy();
    const databases = new Map<string, FakeDatabase>();
    const view = await signInTo('/coverage', { dataset, memory: new ResearchFileMemory({ stimuli: false, enrichments: false, eye_tracking: false }) }, { databases });
    await screen.findByRole('tab', { name: 'מטריצת כיסוי' });
    await tab(view, 'מטריצת כיסוי');
    await screen.findByRole('button', { name: new RegExp(`^${CODE}, עברית, כפולה 1:`) });
    expect(databases.has(STUDY_B.id)).toBe(false);
    await view.user.click(screen.getByRole('button', { name: 'יציאה' }));
    await screen.findByRole('button', { name: 'כניסה' });
    expect(document.body.textContent).not.toContain(CODE);
  }, TIMEOUT);

  it('starts empty after switching to another study, with no run, filter or child of the first', async () => {
    const { dataset } = await savedStudy();
    const second = datasetOf2({ participants: [child('OTHER', { code: '501' })] });
    const memory = new ResearchFileMemory({ stimuli: false, enrichments: false, eye_tracking: false });
    const { user } = await signInTo('/coverage', { dataset, memory }, { second });
    await user.click(await screen.findByRole('button', { name: new RegExp(STUDY_A.name) }));
    await user.selectOptions(await screen.findByLabelText('ריצת ניתוח'), 'LOCAL-1 · AOI מקומי מאושר');
    await tab({ user }, 'מוכנות לניתוח');
    expect(await screen.findByRole('button', { name: new RegExp(`^סיכום של.*${CODE}`) })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'הגדרות' }));
    await user.click(await screen.findByRole('button', { name: 'החלפת מחקר' }));
    await user.click(await screen.findByRole('button', { name: new RegExp(STUDY_B.name) }));
    await user.click(await screen.findByRole('link', { name: 'כיסוי נתוני המחקר' }));
    await tab({ user }, 'מוכנות לניתוח');
    expect(await screen.findByRole('button', { name: /^סיכום של.*501/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(CODE);
    expect(screen.queryByText(/LOCAL-1/)).not.toBeInTheDocument();
  }, TIMEOUT);
});

describe('coverage matrix in the demo', () => {
  const open = async () => {
    const view = renderApp({ route: '/coverage', dataset: generateDemoDataset({ referenceDate: '2026-12-28' }) });
    await tab(view, await screen.findByRole('tab', { name: 'מטריצת כיסוי' }).then(() => 'מטריצת כיסוי'));
    return { ...view, grid: await screen.findByRole('grid') };
  };
  const active = () => document.activeElement?.getAttribute('data-cell') ?? '';

  it('moves between cells with the keyboard, one tab stop only', async () => {
    const { user, grid } = await open();
    const stops = () => within(grid).getAllByRole('button').filter((button) => button.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    act(() => {
      stops()[0]?.focus();
    });
    const start = active();
    const [item = '', ordinal = ''] = start.split('-');
    await user.keyboard('{ArrowLeft}');
    expect(active()).toBe(`${item}-${String(Number(ordinal) + 1)}`);
    await user.keyboard('{ArrowRight}');
    expect(active()).toBe(start);
    await user.keyboard('{End}');
    expect(Number(active().split('-')[1])).toBeGreaterThan(5);
    await user.keyboard('{Home}{ArrowDown}');
    expect(Number(active().split('-')[0])).toBeGreaterThan(Number(item));
    await user.keyboard('{Control>}{End}{/Control}');
    await waitFor(() => {
      expect(Number(active().split('-')[0])).toBeGreaterThan(5);
    });
    expect(stops()).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  }, TIMEOUT);

  it('draws only the visible rows of a large study', async () => {
    const dataset = generateDemoDataset({ referenceDate: '2026-12-28', dyadCount: 400 });
    const { user } = renderApp({ route: '/coverage', dataset });
    await user.click(await screen.findByRole('tab', { name: 'מטריצת כיסוי' }));
    const grid = await screen.findByRole('grid');
    expect(Number(grid.getAttribute('aria-rowcount'))).toBeGreaterThan(400);
    expect(grid.querySelectorAll('tbody tr').length).toBeLessThan(60);
  }, TIMEOUT);

  it('filters by a status of the legend and keeps the filter after another page', async () => {
    const { user } = await open();
    const legend = screen.getByRole('group', { name: 'מקרא וסינון לפי סטטוס' });
    const [first] = within(legend).getAllByRole('button', { pressed: false });
    if (first === undefined) throw new Error('no status');
    await user.click(first);
    expect(first).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('link', { name: 'נבדקים' }));
    await user.click(await screen.findByRole('link', { name: 'כיסוי נתוני המחקר' }));
    const again = await screen.findByRole('group', { name: 'מקרא וסינון לפי סטטוס' });
    expect(within(again).getAllByRole('button', { pressed: true })).toHaveLength(1);
  }, TIMEOUT);

  it('explains columns of different books and never downloads a file on opening', async () => {
    const load = vi.spyOn(InMemoryResearchFileGateway.prototype, 'download');
    const { user } = await open();
    await user.selectOptions(screen.getByLabelText('קיבוץ לפי'), 'participant');
    expect(screen.getByText(/אותו מספר בספרים שונים אינו אותו תוכן/)).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  }, TIMEOUT);
});
