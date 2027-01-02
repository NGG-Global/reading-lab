import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyDataset } from '../models';
import { ResearchFileMemory } from '../repositories';
import { generateDemoDataset } from '../services/demoData';
import { buildStructureChanges, suggestStructureDraft, validateStructureDraft } from '../services/editionStructure';
import { listEditionSlots } from '../services/stimulusLibrary';
import { planWriteOperations } from '../services/writePlan';
import { CODE, decision, savedStudy } from './coverageFixtures';
import { signInTo } from './eyeTrackingSteps';
import { at, spreadSegment } from './fixtures';
import { captureDownloads, downloaded } from './localMeasurementSteps';
import { renderApp } from './renderApp';
import { STUDY_A, type FakeDatabase } from './renderDatabaseApp';

/* עמוד תקינות נתוני המחקר וחסימת הייצוא (שלב 21B), על נבדק/ת 8775 הסינתטי/ת. */

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network'))));
});

const TIMEOUT = 40_000;
const RUN = 'LOCAL-1 · AOI מקומי מאושר';
type Options = NonNullable<Parameters<typeof signInTo>[2]>;

/** הכפולה האנגלית הוחרגה בכיסוי, אך המדידה שלה עדיין נספרת. */
async function open(route: string, options: Options = {}, change: (dataset: StudyDataset) => StudyDataset = (dataset) => dataset) {
  const { dataset, study } = await savedStudy();
  const image = at(dataset.referenceImages.filter((entry) => entry.id === study.child.englishImageId), 0);
  const conflicted = change({
    ...dataset,
    spreadDecisions: [decision(study.child.english.id, image.editionId, image.sequence, { decision: 'excluded', reason: 'recording_fault' })],
  });
  const memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });
  const databases = options.databases ?? new Map<string, FakeDatabase>();
  const view = await signInTo(route, { dataset: conflicted, memory }, { ...options, databases });
  const stored = async () => {
    const current = await view.databaseOf(STUDY_A.id).store.getDataset();
    if (current === null) throw new Error('missing dataset');
    return current;
  };
  return { ...view, stored, englishImageId: image.id };
}
type View = Awaited<ReturnType<typeof open>>;

async function openFinding(view: View): Promise<HTMLElement> {
  await view.user.selectOptions(await screen.findByLabelText('ריצת ניתוח'), RUN);
  await view.user.click(await screen.findByRole('button', { name: /^בדיקה וטיפול: כפולה שהוחרגה ונספרת במדידה/ }));
  return screen.findByRole('dialog', { name: 'כפולה שהוחרגה ונספרת במדידה' });
}

describe('research data integrity page', () => {
  it('shows unknown measurements as unknown, then the conflict, its files and an explicit decision with history', async () => {
    const view = await open('/integrity');
    const summary = await screen.findByRole('list', { name: 'סיכום תקינות הנתונים' });
    expect(within(summary).getByText('נתונים תקינים').closest('li')).toHaveTextContent('לא ידוע');
    for (const label of ['ממתינים לבדיקה', 'כפילויות', 'כפולות עם כיסוי חלקי', 'סתירות בנתונים', 'בעיות שיוך', 'מדידות חסרות', 'חסמים לייצוא']) {
      expect(within(summary).getByText(label)).toBeInTheDocument();
    }
    const dialog = await openFinding(view);
    expect(screen.getByRole('alert')).toHaveTextContent('H1_Paired_T_Test.csv');
    expect(dialog).toHaveTextContent('Daniel_Test_Master.csv');
    expect(dialog).toHaveTextContent('קובץ H3 אינו מושפע');
    const save = within(dialog).getByRole('button', { name: 'רישום: המדידה נשארת' });
    expect(save).toBeDisabled();
    await view.user.selectOptions(within(dialog).getByLabelText('מדוע המדידה נשארת כפי שהיא'), 'protocol_decision');
    const before = await view.stored();
    await view.user.click(save);
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    const after = await view.stored();
    expect(after.integrityDecisions).toMatchObject([{ findingType: 'excluded_but_counted', resolution: 'keep', reason: 'protocol_decision', decidedBy: 'RA-01', revision: 1 }]);
    expect(after.analysisSectionReviews).toEqual(before.analysisSectionReviews);
    expect(screen.getByRole('list', { name: 'החלטות' })).toHaveTextContent(/המדידה נשארת: החלטה של צוות המחקר.*RA-01/);
    expect(window.location.hash).not.toContain(CODE);
    expect(fetch).not.toHaveBeenCalled();
  }, TIMEOUT);

  it('withdraws the approval from the finding and keeps it in the history', async () => {
    const view = await open('/integrity');
    const dialog = await openFinding(view);
    await view.user.click(within(dialog).getByRole('button', { name: 'ביטול האישור של מקטע 1' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const stored = await view.stored();
    expect(stored.analysisSectionReviews.filter((review) => review.decision === 'withdrawn')).toHaveLength(1);
    expect(stored.analysisSectionReviews).toHaveLength(3);
    expect(screen.queryByRole('alert')).toBeNull();
  }, TIMEOUT);

  it('opens the affected spread in the coverage matrix', async () => {
    const view = await open('/integrity');
    const dialog = await openFinding(view);
    await view.user.click(within(dialog).getByRole('button', { name: 'פתיחת הכפולה בכיסוי הנתונים' }));
    expect(await screen.findByRole('dialog', { name: `נבדק/ת ${CODE} – כפולה 1` })).toBeInTheDocument();
  }, TIMEOUT);

  it('is read only for a viewer', async () => {
    const view = await open('/integrity', { role: 'viewer' });
    const dialog = await openFinding(view);
    expect(within(dialog).queryByRole('button', { name: /^רישום|^ביטול האישור/ })).toBeNull();
    expect(dialog).toHaveTextContent('רישום החלטה זמין לחוקרים ולמנהלי המחקר.');
  }, TIMEOUT);

  it('works before migration 0021 was run, without offering a decision', async () => {
    const view = await open('/integrity', {}, (dataset) => ({ ...dataset, integrityDecisions: null, editionStructures: null }));
    const dialog = await openFinding(view);
    expect(dialog).toHaveTextContent('מיגרציה 0021');
    expect(within(dialog).queryByRole('button', { name: /^רישום/ })).toBeNull();
  }, TIMEOUT);

  it('keeps the affected files out of the controlled export, and still exports H3', async () => {
    captureDownloads();
    const databases = new Map<string, FakeDatabase>();
    const view = await open('/analysis', { role: 'admin', exportsEnabled: true, databases });
    view.databaseOf(STUDY_A.id).analysisExportsEnabled = true;
    await view.user.selectOptions(await screen.findByLabelText('ריצה קיימת'), RUN);
    await view.user.click(screen.getByRole('button', { name: 'פתיחת הריצה' }));
    await view.user.click(await screen.findByRole('button', { name: 'ייצוא מבוקר…' }));
    const dialog = await screen.findByRole('dialog', { name: 'ייצוא ניתוח מבוקר' });
    expect(within(dialog).queryByRole('checkbox', { name: /H1_Paired_T_Test/ })).toBeNull();
    expect(within(dialog).getByRole('checkbox', { name: /Exclusions.csv.*H3 בלבד/ })).toBeChecked();
    await view.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await view.user.click(within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' }));
    await within(dialog).findByText(/הייצוא נרשם/);
    await expect(downloaded('H1_Paired_T_Test.csv')).rejects.toThrow();
    await expect(downloaded('H3_Binomial_Test.csv')).resolves.toContain('hebrew_consistent');
    expect(JSON.parse(await downloaded('Analysis_Manifest.json'))).toMatchObject({
      warnings: expect.arrayContaining([{ code: 'integrity_conflicts_open', count: 1 }]) as unknown,
    });
    const exported = at((await view.stored()).analysisExports, 0);
    expect(exported.files.map((file) => file.name)).not.toContain('Spread_Metrics.csv');
  }, TIMEOUT);
});

describe('visits in the coverage panel', () => {
  it('lists each visit and records what its measurement covers', async () => {
    const view = await open('/coverage', {}, (dataset) => ({
      ...dataset,
      spreadDecisions: [],
      spreadSegments: [32_000, 65_000].map((start, index) =>
        spreadSegment(`V${String(index + 1)}`, `R-${CODE}-EN`, dataset.conditions.length > 0 ? at(dataset.referenceImages.filter((image) => dataset.stimulusEditions.find((entry) => entry.id === image.editionId)?.printedLanguage === 'english'), 0).id : '', start, start + 7_000),
      ),
    }));
    await view.user.selectOptions(await screen.findByLabelText('ריצת ניתוח'), RUN);
    await view.user.click(screen.getByRole('tab', { name: 'מטריצת כיסוי' }));
    await view.user.click(await screen.findByRole('button', { name: new RegExp(`^${CODE}, אנגלית, כפולה 1:`) }));
    const dialog = await screen.findByRole('dialog', { name: `נבדק/ת ${CODE} – כפולה 1` });
    const visits = within(dialog).getByRole('list', { name: 'ביקורים בכפולה' });
    expect(visits).toHaveTextContent('0:32.0–0:39.0');
    expect(visits).toHaveTextContent('1:05.0–1:12.0');
    await view.user.click(within(visits).getByRole('button', { name: 'החלטה על ביקור 2' }));
    await view.user.selectOptions(within(visits).getByLabelText('היקף המדידה של ביקור 2'), 'visit_partial');
    await view.user.selectOptions(within(visits).getByLabelText('הסיבה'), 'video_compared');
    await view.user.click(within(visits).getByRole('button', { name: 'רישום ההחלטה' }));
    await waitFor(() => {
      expect(visits).toHaveTextContent(/נמדד בחלקו.*RA-01/);
    });
    expect((await view.stored()).integrityDecisions).toMatchObject([{ findingType: 'visit_coverage', resolution: 'visit_partial', recordingId: `R-${CODE}-EN` }]);
  }, TIMEOUT);
});

describe('research structure dialog', () => {
  const openStructure = async (view: Pick<View, 'user'>) => {
    await view.user.click(at(await screen.findAllByRole('button', { name: 'מבנה מחקרי' }), 0));
    return screen.findByRole('dialog', { name: 'מבנה מחקרי של המהדורה' });
  };

  it('suggests only on request, shows a preview and saves one revision', async () => {
    const view = await open('/stimuli', { role: 'admin' });
    const dialog = await openStructure(view);
    const preview = within(dialog).getByRole('button', { name: 'תצוגה מקדימה' });
    expect(preview).toBeDisabled();
    await view.user.click(within(dialog).getByRole('button', { name: 'מילוי הצעה לבדיקה' }));
    await view.user.selectOptions(within(dialog).getByLabelText('תפקיד תמונה 1'), 'opening_endpapers');
    await view.user.click(within(dialog).getByRole('button', { name: 'מספור רציף של כפולות הסיפור' }));
    expect(within(dialog).getByLabelText('מספר מחקרי של תמונה 2')).toHaveValue('1');
    await view.user.click(preview);
    expect(within(dialog).getByRole('list', { name: 'השינויים במבנה' })).toHaveTextContent(/לפני: לא הוגדר.*אחרי:/);
    // לתמונה הראשונה יש אישור שמור, והיא יוצאת מהכיסוי הנדרש.
    expect(within(dialog).getByRole('alert')).toHaveTextContent('יוצגו כסתירה');
    expect((await view.stored()).editionStructures).toEqual([]);
    const before = await view.stored();
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המבנה' }));
    await waitFor(async () => {
      expect((await view.stored()).editionStructures).toHaveLength(1);
    });
    const after = await view.stored();
    expect([after.referenceImages, after.aoiSets, after.analysisSectionReviews]).toEqual([before.referenceImages, before.aoiSets, before.analysisSectionReviews]);
  }, TIMEOUT);

  it('does not overwrite a structure another administrator saved first', async () => {
    const view = await open('/stimuli', { role: 'admin' });
    const dialog = await openStructure(view);
    const dataset = await view.stored();
    for (const edition of dataset.stimulusEditions) {
      const { entries } = validateStructureDraft(suggestStructureDraft(listEditionSlots(dataset, edition.id)));
      const changes = buildStructureChanges(edition.id, entries ?? [], 0, 'RA-02', new Date('2026-12-30T08:00:00Z'));
      await view.databaseOf(STUDY_A.id).saveAsOtherResearcher(planWriteOperations(changes));
    }
    await view.user.click(within(dialog).getByRole('button', { name: 'מילוי הצעה לבדיקה' }));
    await view.user.click(within(dialog).getByRole('button', { name: 'תצוגה מקדימה' }));
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המבנה' }));
    expect(await within(dialog).findByRole('button', { name: /טעינת הגרסה/ })).toBeInTheDocument();
    expect(new Set((await view.stored()).editionStructures?.map((entry) => entry.decidedBy))).toEqual(new Set(['RA-02']));
  }, TIMEOUT);

  it('shows the structure to a researcher without offering a change', async () => {
    const view = await open('/stimuli');
    const dialog = await openStructure(view);
    expect(dialog).toHaveTextContent('הגדרת המבנה זמינה למנהלי המחקר בלבד.');
    expect(within(dialog).queryByRole('button', { name: /תצוגה מקדימה|הצעה/ })).toBeNull();
    expect(within(dialog).getByLabelText('תפקיד תמונה 1')).toBeDisabled();
  }, TIMEOUT);
});

describe('integrity in the demo', () => {
  it('opens with the synthetic findings and decisions, and no request', async () => {
    renderApp({ route: '/integrity', dataset: generateDemoDataset({ referenceDate: '2026-12-20' }) });
    expect(await screen.findByRole('list', { name: 'סיכום תקינות הנתונים' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'החלטות' })).toHaveTextContent('הביקור הוחרג');
    expect(fetch).not.toHaveBeenCalled();
  }, TIMEOUT);
});
