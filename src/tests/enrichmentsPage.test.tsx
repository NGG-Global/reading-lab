import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StudyDataset, StudyRecord, StudyRole } from '../models';
import { InMemoryResearchFileGateway, type ResearchFileMemory } from '../repositories';
import { storeResearchFile } from '../services/researchFileStore';
import { encodeRgbPng } from '../services/syntheticImages';
import { sha256HexSync } from '../utils/sha256';
import { enabledMemory } from './collectionHarness';
import { FakeAcquisitionCloud, zipOfFolder } from './fakeAcquisitionCloud';
import { at } from './fixtures';
import { HEBREW_PNG, localExportFiles, localFixture, placedFixations } from './localFixtures';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { renderApp } from './renderApp';

/** עמוד "ניהול העשרות" (שלב 22A), מול מאגר בזיכרון ו-Pupil Cloud מדומה. */

const TIMEOUT = 30_000;
const fixture = localFixture();
const files = localExportFiles(fixture);
const HE = '00000000-0000-4000-8000-00000000e001';
const EN = '00000000-0000-4000-8000-00000000e002';

function cloudOf() {
  const cloud = new FakeAcquisitionCloud();
  cloud.enrichments.set(HE, { name: 'NMW_HE_01', archive: zipOfFolder(files, 'rim_he') });
  cloud.enrichments.set(EN, { name: 'NMW_EN_01', archive: zipOfFolder(files, 'rim_en') });
  return cloud;
}

interface Options {
  role?: StudyRole;
  memory?: ResearchFileMemory;
  cloud?: FakeAcquisitionCloud;
  dataset?: StudyDataset;
  study?: StudyRecord;
}

async function open({ role = 'researcher', memory = enabledMemory(), cloud = cloudOf(), dataset = fixture.dataset, study = STUDY_A }: Options = {}) {
  const auth = new FakeAuthRepository();
  auth.studies = [study];
  auth.memberships = [membershipIn(study, { role })];
  const view = renderDatabaseApp({
    auth,
    route: '/enrichments',
    dataset: () => dataset,
    researchFiles: new Map([[study.id, memory]]),
    pupilCloud: cloud,
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  const actions = await screen.findByRole('region', { name: 'איסוף מרוכז' });
  return { ...view, memory, cloud, actions };
}

/** תמונת הספרייה שמורה בענן, ולכן היא נטענת להשוואה. */
async function storeLibraryImage(memory: ResearchFileMemory) {
  const gateway = new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' }));
  const outcome = await storeResearchFile(gateway, await gateway.load(), {
    kind: 'stimulus_image',
    sha256: sha256HexSync(HEBREW_PNG),
    mimeType: 'image/png',
    source: 'stimulus_set',
    replacesFileId: null,
    referenceImageId: fixture.child.hebrewImageId,
    mapperVariant: null,
    rowCount: null,
    widthPx: 64,
    heightPx: 40,
    recordingIds: [],
    validation: 'valid',
    processing: 'processed',
    read: () => Promise.resolve(HEBREW_PNG),
  });
  if (!outcome.ok) throw new Error(outcome.reason);
}

const list = () => screen.getByRole('region', { name: 'טבלת ההעשרות' });
const rowOf = (name: string) => {
  const row = within(list()).getByText(name).closest('tr');
  if (row === null) throw new Error('row expected');
  return row;
};
const refreshList = async (view: Awaited<ReturnType<typeof open>>) => {
  await view.user.click(within(view.actions).getByRole('button', { name: 'רענון רשימת העשרות' }));
  await within(await screen.findByRole('region', { name: 'טבלת ההעשרות' })).findByText('NMW_HE_01');
};

describe('collecting from the page', () => {
  it('lists, collects everything that is ready, approves one image and shows the summary', async () => {
    const view = await open();
    await refreshList(view);
    expect(rowOf('NMW_HE_01')).toHaveTextContent('טרם נאספה');
    expect(rowOf('NMW_HE_01')).toHaveTextContent('לפי השם בלבד');
    // שדות שהרשימה לא החזירה.
    expect(within(rowOf('NMW_HE_01')).getAllByText('לא זמין')).toHaveLength(2);
    expect(view.memory.files).toEqual([]);

    await view.user.click(within(view.actions).getByRole('button', { name: 'איסוף כל ההעשרות המוכנות (2)' }));
    await waitFor(() => {
      expect(rowOf('NMW_HE_01')).toHaveTextContent('יובאה');
      expect(rowOf('NMW_EN_01')).toHaveTextContent('יובאה');
    }, { timeout: 10_000 });
    expect(rowOf('NMW_HE_01')).toHaveTextContent('תוכן התמונה זהה');
    expect(view.memory.enrichments).toHaveLength(2);
    const summary = within(view.actions).getByLabelText('סיכום האצווה');
    expect(summary).toHaveTextContent('יובאו2');
    expect(summary).toHaveTextContent('שיוכים פתוחים2');
    expect(JSON.stringify([view.memory.collection, view.memory.enrichments, view.memory.files])).not.toContain('NMW');

    await view.user.click(screen.getByRole('button', { name: 'אישור כל התמונות הזהות בתוכנן לספרייה (2)' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'תמונות ייחוס לאישור (0)' })).toBeInTheDocument();
    });
    expect(view.memory.collection?.approvals).toHaveLength(2);
    expect(summary).toHaveTextContent('שיוכים פתוחים0');
    // שום מקטע לא אושר.
    expect(await view.databaseOf(STUDY_A.id).store.getDataset()).toMatchObject({ analysisRuns: [], analysisSectionReviews: [] });
  }, TIMEOUT);

  it('collects only what was selected, keeps a failure and retries it', async () => {
    const view = await open();
    await refreshList(view);
    await view.user.click(within(list()).getByRole('checkbox', { name: 'בחירת NMW_EN_01' }));
    view.cloud.failures.push('enrichment_not_in_project');
    await view.user.click(screen.getByRole('button', { name: 'הורדת העשרות נבחרות (1)' }));
    await waitFor(() => {
      expect(rowOf('NMW_EN_01')).toHaveTextContent('האיסוף נכשל');
    });
    expect(rowOf('NMW_HE_01')).toHaveTextContent('טרם נאספה');
    await view.user.click(await within(view.actions).findByRole('button', { name: 'ניסיון חוזר לפריטים שנכשלו (1)' }));
    await waitFor(() => {
      expect(rowOf('NMW_EN_01')).toHaveTextContent('יובאה');
    }, { timeout: 10_000 });
    expect(view.memory.enrichments).toHaveLength(1);
  }, TIMEOUT);

  it('continues after a reload, without the list and without duplicates', async () => {
    const memory = enabledMemory();
    const cloud = cloudOf();
    cloud.hold = new Promise(() => undefined);
    const first = await open({ memory, cloud });
    await refreshList(first);
    await first.user.click(within(first.actions).getByRole('button', { name: 'איסוף כל ההעשרות המוכנות (2)' }));
    await waitFor(() => {
      expect(cloud.downloads).toHaveLength(2);
    });
    first.unmount();
    cloud.hold = null;

    const second = await open({ memory, cloud });
    await second.user.click(await within(second.actions).findByRole('button', { name: 'המשך תהליך' }));
    await waitFor(() => {
      expect(memory.enrichments).toHaveLength(2);
    }, { timeout: 10_000 });
    expect(memory.collection?.batches).toHaveLength(1);
    expect(memory.files).toHaveLength(4);
  }, TIMEOUT);

  it('cancels a batch after a confirmation, and allows a new one', async () => {
    const view = await open();
    view.cloud.hold = new Promise(() => undefined);
    await refreshList(view);
    await view.user.click(within(view.actions).getByRole('button', { name: 'איסוף כל ההעשרות המוכנות (2)' }));
    await view.user.click(await within(view.actions).findByRole('button', { name: 'ביטול תהליך' }));
    await view.user.click(within(screen.getByRole('dialog', { name: 'ביטול תהליך האיסוף' })).getByRole('button', { name: 'ביטול התהליך' }));
    await waitFor(() => {
      expect(view.memory.collection?.items.map((item) => item.status)).toEqual(['cancelled', 'cancelled']);
    });
    expect(view.memory.files).toEqual([]);
    expect(await within(view.actions).findByRole('button', { name: 'איסוף כל ההעשרות המוכנות (2)' })).toBeEnabled();
  }, TIMEOUT);
});

describe('decisions', () => {
  it('asks about another export of the same image and recording, and stores it after a decision', async () => {
    const view = await open();
    await refreshList(view);
    await view.user.click(within(view.actions).getByRole('button', { name: 'איסוף כל ההעשרות המוכנות (2)' }));
    await waitFor(() => {
      expect(view.memory.enrichments).toHaveLength(2);
    }, { timeout: 10_000 });
    const other = HE.replace(/1$/, '3');
    view.cloud.enrichments.set(other, {
      name: 'NMW_HE_01_V2',
      archive: zipOfFolder(localExportFiles({ ...fixture, hebrewRows: placedFixations(fixture.child.hebrewRef, 'section-2', [['print', 9]]) }), 'rim_he'),
    });
    await view.user.click(within(view.actions).getByRole('button', { name: 'רענון רשימת העשרות' }));
    await screen.findByText('NMW_HE_01_V2');
    await view.user.click(await within(view.actions).findByRole('button', { name: 'איסוף כל ההעשרות המוכנות (1)' }));
    await view.user.click(await screen.findByRole('button', { name: 'שמירה כגרסה חדשה: NMW_HE_01_V2' }));
    expect(view.memory.enrichments).toHaveLength(2);
    await view.user.click(within(screen.getByRole('dialog', { name: 'שמירה כגרסה חדשה' })).getByRole('button', { name: 'שמירה כגרסה חדשה' }));
    await waitFor(() => {
      expect(view.memory.enrichments).toHaveLength(3);
    }, { timeout: 10_000 });
    expect(at(view.memory.enrichments, 2)).toMatchObject({ versionNumber: 2 });
  }, TIMEOUT);

  it('requires a comparison by eye when the image is not identical to the library', async () => {
    const recoded = encodeRgbPng(64, 40, new Uint8Array(64 * 40 * 3).fill(33));
    const cloud = new FakeAcquisitionCloud();
    cloud.enrichments.set(HE, { name: 'NMW_HE_01', archive: zipOfFolder({ ...files, 'rim_he/reference_image.png': recoded }, 'rim_he') });
    const memory = enabledMemory();
    await storeLibraryImage(memory);
    const view = await open({ cloud, memory });
    await refreshList(view);
    await view.user.click(within(view.actions).getByRole('button', { name: 'איסוף כל ההעשרות המוכנות (1)' }));
    await view.user.click(await screen.findByRole('button', { name: /^השוואה ואישור/ }, { timeout: 10_000 }));
    const dialog = screen.getByRole('dialog', { name: 'אישור תמונת ייחוס' });
    await within(dialog).findByAltText('תמונת הייחוס שבייצוא');
    const approve = within(dialog).getByRole('button', { name: 'אישור השיוך' });
    expect(approve).toBeDisabled();
    await view.user.selectOptions(within(dialog).getByLabelText('הכפולה בספרייה'), fixture.child.hebrewImageId);
    expect(approve).toBeDisabled();
    const compared = within(dialog).getByRole('checkbox', { name: /^השוויתי בעין/ });
    // אי אפשר להצהיר על השוואה לפני ששתי התמונות מוצגות.
    await waitFor(() => {
      expect(compared).toBeEnabled();
    });
    await view.user.click(compared);
    await view.user.click(approve);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(view.memory.collection?.approvals).toMatchObject([{ referenceImageId: fixture.child.hebrewImageId, decidedBy: 'RA-01', revision: 1 }]);

    // ביטול מחזיר את התמונה לתור ושומר את ההחלטה הקודמת.
    await view.user.click(await screen.findByText('שיוכים שאושרו (1)'));
    await view.user.click(screen.getByRole('button', { name: /^ביטול השיוך/ }));
    await view.user.click(within(screen.getByRole('dialog', { name: 'ביטול שיוך של תמונה' })).getByRole('button', { name: 'ביטול השיוך' }));
    expect(await screen.findByRole('region', { name: 'תמונות ייחוס לאישור (1)' })).toBeInTheDocument();
    expect(view.memory.collection?.approvals.map((entry) => entry.referenceImageId)).toEqual([fixture.child.hebrewImageId, null]);
  }, TIMEOUT);
});

describe('access', () => {
  it('offers a viewer nothing to collect or approve', async () => {
    const view = await open({ role: 'viewer' });
    expect(view.actions).toHaveTextContent('איסוף מ-Pupil Cloud זמין לחוקרים ולמנהלי המחקר');
    expect(within(view.actions).queryByRole('button', { name: 'רענון רשימת העשרות' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /^בחירת/ })).toBeNull();
    expect(view.cloud.downloads).toEqual([]);
  }, TIMEOUT);

  it('explains a missing migration, and keeps the manual import', async () => {
    const memory = enabledMemory();
    memory.collection = null;
    const view = await open({ memory });
    expect(view.actions).toHaveTextContent('מיגרציה 0022');
    expect(screen.getByRole('region', { name: 'ייבוא העשרות' })).toBeInTheDocument();
  }, TIMEOUT);

  it('blocks the collection while storing exports is switched off, and in an archived study', async () => {
    const memory = enabledMemory();
    memory.enabled = { ...memory.enabled, enrichments: false };
    const view = await open({ memory });
    await refreshList(view);
    expect(within(view.actions).getByRole('button', { name: /^איסוף כל ההעשרות המוכנות/ })).toBeDisabled();
    view.unmount();
    const archived = await open({ study: { ...STUDY_A, isArchived: true } });
    expect(within(archived.actions).queryByRole('button', { name: 'רענון רשימת העשרות' })).toBeNull();
  }, TIMEOUT);

  it('explains a refused list', async () => {
    const cloud = cloudOf();
    cloud.listFailure = 'experimental_disabled';
    const view = await open({ cloud });
    await view.user.click(within(view.actions).getByRole('button', { name: 'רענון רשימת העשרות' }));
    expect(await within(view.actions).findByRole('alert')).toHaveTextContent('הגישה הניסיונית להעשרות כבויה בשרת');
  }, TIMEOUT);

  it('opens in the demo without any request', async () => {
    renderApp({ route: '/enrichments', dataset: fixture.dataset });
    expect(await screen.findByRole('region', { name: 'איסוף מרוכז' })).toBeInTheDocument();
  }, TIMEOUT);
});
