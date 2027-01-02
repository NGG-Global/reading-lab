import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StudyDataset, StudyRole } from '../models';
import { ResearchFileMemory } from '../repositories';
import { followUpOf, reviewExport } from '../services/enrichmentImport';
import { emptyResearchFileSnapshot } from '../services/researchFiles';
import { encodeRgbPng } from '../services/syntheticImages';
import { FakeAcquisitionCloud, zipOfFiles, zipOfFolder } from './fakeAcquisitionCloud';
import { at } from './fixtures';
import { localExportFiles, localFixture, localGroups } from './localFixtures';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/** ייבוא העשרות למאגר (שלב 18D.3): קבצים, מזהים וארכיונים סינתטיים בלבד. */

const fixture = localFixture();
const files = localExportFiles(fixture);
const HEBREW_ID = '00000000-0000-4000-8000-00000000e001';
const enabled = () => new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });

function cloudWith(archive = zipOfFolder(files, 'rim_he')) {
  const cloud = new FakeAcquisitionCloud();
  cloud.enrichments.set(HEBREW_ID, { name: 'העשרה סינתטית', archive });
  return cloud;
}

async function openAs(role: StudyRole, memory: ResearchFileMemory, cloud: FakeAcquisitionCloud, dataset: StudyDataset = fixture.dataset, route = '/files') {
  const auth = new FakeAuthRepository();
  auth.studies = [STUDY_A];
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({
    auth,
    route,
    dataset: () => dataset,
    researchFiles: new Map([[STUDY_A.id, memory]]),
    pupilCloud: cloud,
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  if (route === '/files') await screen.findByRole('region', { name: 'הקבצים' });
  return view;
}

const card = () => screen.getByRole('region', { name: 'ייבוא העשרות' });
const saveAll = () => within(card()).getByRole('button', { name: /^שמירת הייצואים שסומנו/ });

describe('reviewing an export', () => {
  const snapshot = { ...emptyResearchFileSnapshot(), enabled: { stimuli: true, enrichments: true, eye_tracking: true }, acquisitions: [] };

  it('links the recording, the book and the identical library image, and approves nothing', async () => {
    const { hebrew } = await localGroups(files);
    const review = reviewExport(fixture.dataset, snapshot, hebrew);
    expect(review).toMatchObject({ blocker: null, stored: null, hasImage: true, hasGaze: false, candidates: [] });
    expect(review.recordings.map((entry) => [entry.participantCode, entry.book?.printedLanguage])).toEqual([['007', 'hebrew']]);
    expect(review.imageMatches.map((entry) => entry.imageId)).toEqual([fixture.child.hebrewImageId]);
  });

  it('refuses an export with a recording that is not in the study, and one without fixations', async () => {
    const foreign = { ...fixture.dataset, recordings: fixture.dataset.recordings.filter((entry) => entry.pupilCloudId !== fixture.child.hebrewRef) };
    const { hebrew } = await localGroups(files);
    expect(reviewExport(foreign, snapshot, hebrew).blocker).toBe('unmatched_recording');
    const without = { ...hebrew, files: hebrew.files.filter((file) => file.kind !== 'fixations') };
    expect(reviewExport(fixture.dataset, snapshot, without).blocker).toBe('fixations_missing');
  });

  it('leaves a re-encoded image to a manual choice', async () => {
    const other = encodeRgbPng(64, 40, new Uint8Array(64 * 40 * 3).fill(9));
    const { hebrew } = await localGroups({ ...files, 'rim_he/reference_image.png': other });
    expect(reviewExport(fixture.dataset, snapshot, hebrew)).toMatchObject({ blocker: null, hasImage: true, imageMatches: [] });
  });
});

describe('importing from Pupil Cloud', () => {
  it('lists, downloads, reviews, stores, records and opens the fixations', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const view = await openAs('researcher', memory, cloudWith());
    await view.user.click(within(card()).getByRole('button', { name: 'הצגת ההעשרות בפרויקט' }));
    await view.user.click(await within(card()).findByRole('button', { name: 'הורדה ובדיקה: העשרה סינתטית' }));
    expect(await within(card()).findByText('מוכן לשמירה')).toBeInTheDocument();
    // עד כאן דבר לא נשמר.
    expect(memory.files).toEqual([]);
    expect(memory.acquisitions).toEqual([]);

    await view.user.click(saveAll());
    expect(await within(card()).findByText('007: נשמרו 2 קבצים.')).toBeInTheDocument();
    expect(memory.files.map((file) => file.kind).sort()).toEqual(['export_reference_image', 'mapped_fixations']);
    expect(memory.enrichments).toHaveLength(1);
    expect(memory.acquisitions).toEqual([
      expect.objectContaining({ source: 'enrichment_export', evidence: 'official_example', enrichmentId: HEBREW_ID, outcome: 'stored', storedCount: 2 }),
    ]);
    // שם ההעשרה אינו נשמר.
    expect(JSON.stringify(memory.acquisitions)).not.toContain('סינתטית');
    expect(within(card()).getByText(/^יובאה ב-|יובאה ב-/)).toBeInTheDocument();

    const next = within(card()).getByRole('region', { name: 'לקראת מדידה' });
    expect(next).toHaveTextContent('תוכן זהה; השיוך ממתין לאישור');
    await view.user.click(within(next).getByRole('button', { name: /^צפייה בפיקסציות של / }));
    expect(await screen.findByRole('dialog', { name: /קיבועים/ }, { timeout: 10_000 })).toBeInTheDocument();
    expect(followUpOf(fixture.dataset, { ...emptyResearchFileSnapshot(), files: memory.files, enrichments: memory.enrichments }, at(memory.enrichments, 0))).toMatchObject({
      reference: { status: 'exact' },
      approvedAoi: { id: 'AOI-HE-1' },
    });
  });

  it('downloads the selected ones in order from the coverage page, keeps a failure selected and retries it', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const cloud = new FakeAcquisitionCloud();
    const englishId = HEBREW_ID.replace(/1$/, '2');
    cloud.enrichments.set(HEBREW_ID, { name: 'NMW_HE_01', archive: zipOfFolder(files, 'rim_he') });
    cloud.enrichments.set(englishId, { name: 'ללא תבנית', archive: zipOfFolder(files, 'rim_en') });
    // הראשונה נכשלת בתקלה שלה בלבד, ולכן התור ממשיך לשנייה.
    cloud.failures.push('upstream_timeout');
    const view = await openAs('researcher', memory, cloud, fixture.dataset, '/coverage');
    await view.user.click(await screen.findByRole('tab', { name: 'ייצואים וחוסרים' }));
    await view.user.click(await within(await screen.findByRole('region', { name: 'ייבוא העשרות' })).findByRole('button', { name: 'הצגת ההעשרות בפרויקט' }));
    expect(await within(card()).findByText(/לפי השם: .*עברית, כפולה 1 \(לפי המקום, טרם הוגדר מספור מחקרי\) \(הצעה בלבד\)/)).toBeInTheDocument();
    await view.user.click(within(card()).getByRole('button', { name: 'סימון מה שלא יובא' }));
    await view.user.click(within(card()).getByRole('button', { name: 'הורדה ובדיקה של המסומנות (2)' }));
    expect(await within(card()).findByText(/^העשרה אחת לא הורדה/)).toBeInTheDocument();
    expect(within(card()).getAllByText('מוכן לשמירה')).toHaveLength(1);

    await view.user.click(within(card()).getByRole('button', { name: 'הורדה ובדיקה של המסומנות (1)' }));
    await waitFor(() => {
      expect(within(card()).getAllByText('מוכן לשמירה')).toHaveLength(2);
    });
    expect(memory.files).toEqual([]);
    await view.user.click(saveAll());
    await waitFor(() => {
      expect(memory.enrichments).toHaveLength(2);
    });
    // השורות מופיעות ברשימה, לא אושרו, והשם מ-Pupil Cloud אינו נשמר.
    const table = await screen.findByRole('region', { name: 'טבלת ההעשרות' });
    expect(within(table).getAllByRole('button', { name: /^סקירה של/ })).toHaveLength(2);
    expect(JSON.stringify([memory.enrichments, memory.files, memory.acquisitions])).not.toMatch(/NMW_HE|ללא תבנית/);
  });

  it('explains that the experimental access is off, and records the refusal of an identifier', async () => {
    const memory = enabled();
    const cloud = cloudWith();
    cloud.listFailure = 'experimental_disabled';
    cloud.failures.push('experimental_disabled');
    const view = await openAs('researcher', memory, cloud);
    await view.user.click(within(card()).getByRole('button', { name: 'הצגת ההעשרות בפרויקט' }));
    expect(await within(card()).findByRole('alert')).toHaveTextContent('הגישה הניסיונית להעשרות כבויה בשרת');
    const byId = within(card()).getByRole('button', { name: 'הורדה ובדיקה לפי מזהה' });
    await view.user.type(within(card()).getByLabelText('או מזהה העשרה'), 'not-an-id');
    expect(byId).toBeDisabled();
    await view.user.clear(within(card()).getByLabelText('או מזהה העשרה'));
    await view.user.type(within(card()).getByLabelText('או מזהה העשרה'), HEBREW_ID.toUpperCase());
    await view.user.click(byId);
    await waitFor(() => {
      expect(memory.acquisitions).toEqual([expect.objectContaining({ outcome: 'failed', reasonCode: 'experimental_disabled', archiveSha256: null })]);
    });
    expect(memory.files).toEqual([]);
  });

  it('refuses a mixed archive whole and keeps nothing of it', async () => {
    const memory = enabled();
    const foreign = '99999999-0000-4000-8000-000000000001';
    const text = files['rim_he/fixations.csv'];
    if (typeof text !== 'string') throw new Error('fixations expected');
    const row = at(text.trim().split(/\r?\n/), 1).replace(fixture.child.hebrewRef, foreign);
    const mixed = zipOfFolder({ ...files, 'rim_he/fixations.csv': `${text.trimEnd()}\n${row}\n` }, 'rim_he');
    const view = await openAs('researcher', memory, cloudWith(mixed));
    await view.user.type(within(card()).getByLabelText('או מזהה העשרה'), HEBREW_ID);
    await view.user.click(within(card()).getByRole('button', { name: 'הורדה ובדיקה לפי מזהה' }));
    expect(await within(card()).findByText('לא ניתן לשמירה')).toBeInTheDocument();
    expect(within(card()).getByText(foreign)).toBeInTheDocument();
    expect(saveAll()).toBeDisabled();
    expect(memory.files).toEqual([]);
  });

  it('cancels a download', async () => {
    const cloud = cloudWith();
    cloud.hold = new Promise(() => undefined);
    const memory = enabled();
    const view = await openAs('researcher', memory, cloud);
    await view.user.type(within(card()).getByLabelText('או מזהה העשרה'), HEBREW_ID);
    await view.user.click(within(card()).getByRole('button', { name: 'הורדה ובדיקה לפי מזהה' }));
    await view.user.click(await within(card()).findByRole('button', { name: 'ביטול ההורדה' }));
    await waitFor(() => {
      expect(within(card()).queryByRole('button', { name: 'ביטול ההורדה' })).not.toBeInTheDocument();
    });
    expect(within(card()).queryByRole('alert')).not.toBeInTheDocument();
    expect(memory.acquisitions).toEqual([]);
  });
});

describe('importing several exports from the device', () => {
  const zip = (name: string, content: Uint8Array) => new File([content.slice()], name, { type: 'application/zip' });

  it('reviews them together, stores the chosen ones and recognises what is stored', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const view = await openAs('researcher', memory, new FakeAcquisitionCloud());
    const picker = () => within(card()).getByLabelText('בחירת קובצי ZIP של העשרות');
    await view.user.upload(picker(), [zip('a.zip', zipOfFiles(files)), zip('b.zip', new Uint8Array([1, 2]))]);
    expect(await within(card()).findByText('סקירה לפני השמירה (2)')).toBeInTheDocument();
    expect(within(card()).getByText(/^ארכיון אחד לא נקרא/)).toBeInTheDocument();
    await view.user.click(within(card()).getByRole('checkbox', { name: /rim_en/ }));
    await view.user.click(saveAll());
    await within(card()).findByText('007: נשמרו 2 קבצים.');
    expect(memory.enrichments).toHaveLength(1);
    // ייצוא מהמכשיר אינו משיכה מהענן, ולכן אינו ביומן המשיכות.
    expect(memory.acquisitions).toEqual([]);
    await view.user.upload(picker(), [zip('a.zip', zipOfFiles(files))]);
    expect(await within(card()).findByText('כבר שמור במאגר')).toBeInTheDocument();
    expect(within(card()).getByText('ייצוא אחד כבר מופיע בסקירה.')).toBeInTheDocument();
  });

  it('asks how a changed export relates to the stored one before saving', { timeout: 30_000 }, async () => {
    const memory = enabled();
    const view = await openAs('researcher', memory, new FakeAcquisitionCloud());
    const picker = () => within(card()).getByLabelText('בחירת קובצי ZIP של העשרות');
    await view.user.upload(picker(), [zip('a.zip', zipOfFolder(files, 'rim_he'))]);
    await within(card()).findByText('מוכן לשמירה');
    await view.user.click(saveAll());
    await within(card()).findByText('007: נשמרו 2 קבצים.');
    const changed = localExportFiles({ ...fixture, hebrewRows: fixture.hebrewRows.slice(0, -1) });
    await view.user.upload(picker(), [zip('b.zip', zipOfFolder(changed, 'rim_he'))]);
    const relation = await within(card()).findByLabelText('היחס לייצוא שמור של אותן הקלטות');
    expect(saveAll()).toBeDisabled();
    await view.user.selectOptions(relation, at(memory.enrichments, 0).id);
    await view.user.click(saveAll());
    await waitFor(() => {
      expect(memory.enrichments).toHaveLength(2);
    });
    expect(at(memory.enrichments, 1)).toMatchObject({ replacesEnrichmentId: at(memory.enrichments, 0).id, versionNumber: 2 });
  });
});

describe('roles and switches', () => {
  it('is not offered to a viewer, and explains a closed switch', async () => {
    const viewer = await openAs('viewer', enabled(), cloudWith());
    expect(screen.queryByRole('region', { name: 'ייבוא העשרות' })).not.toBeInTheDocument();
    viewer.unmount();
    await openAs('admin', new ResearchFileMemory({ stimuli: true, enrichments: false, eye_tracking: true }), cloudWith());
    expect(card()).toHaveTextContent('שמירת ייצוא העשרות כבויה במחקר');
  });
});
