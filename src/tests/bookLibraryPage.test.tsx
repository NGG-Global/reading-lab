import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferenceImage, ResearchFileFailure, StudyDataset } from '../models';
import { InMemoryResearchFileGateway, ResearchFileError, ResearchFileMemory } from '../repositories';
import { bookContentSha256, openBookPackage } from '../services/bookPackageReader';
import { sha256HexSync } from '../utils/sha256';
import { bookSlots, bookZip, indexCsv, picked, slotPng, zipFileOf, type BookSlot } from './bookFixtures';
import { aoiSet, child, conditionsFor, datasetOf, present, recording, session, spreadSegment, stimulusEdition } from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, type FakeDatabase, membershipIn, renderDatabaseApp, STUDY_A, STUDY_B, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/*
 * ספריית הספרים בענן (שלב 19A), על חבילות סינתטיות ומאגר בזיכרון. הבדיקות אינן מוכיחות את
 * ההרשאות של Supabase Storage.
 */

const HEBREW = bookSlots(200);
const CODE = 'TEST-HE-1';

function savedImages(slots: readonly BookSlot[]): ReferenceImage[] {
  return slots.map((slot) => {
    const bytes = slotPng(slot);
    return {
      id: `IMG-${String(slot.sequence)}`,
      editionId: 'ED-1',
      sequence: slot.sequence,
      kind: slot.kind,
      revision: 1,
      sha256: sha256HexSync(bytes),
      widthPx: 96,
      heightPx: 60,
      byteSize: bytes.length,
      pageLabel: slot.pageLabel,
    };
  });
}

/** מהדורה רשומה עם AOI מאושר ומקטע, בלי שום קובץ שמור. */
function existingBook(): StudyDataset {
  const conditions = conditionsFor('S-1', 'A');
  const hebrew = conditions.find((condition) => condition.type === 'hebrew');
  const images = savedImages(HEBREW);
  const spread = images[2];
  if (!spread) throw new Error('spread expected');
  return datasetOf({
    participants: [child('RL-C-001')],
    sessions: [session('S-1', 'RL-C-001')],
    conditions,
    recordings: [recording('R-1', 'S-1', hebrew?.id ?? null)],
    stimulusEditions: [stimulusEdition('ED-1', { storyId: 'no_matter_what', editionCode: CODE })],
    referenceImages: images,
    spreadSegments: [spreadSegment('SEG-1', 'R-1', 'IMG-3', 1_000, 9_000)],
    aoiSets: [aoiSet('AOI-1', spread, { status: 'approved', reviewedBy: 'RA-02', approvedBy: 'RA-01' })],
  });
}

type Files = Map<string, ResearchFileMemory>;
type Databases = Map<string, FakeDatabase>;
const storage = (stimuli = true): Files =>
  new Map([[STUDY_A.id, new ResearchFileMemory({ stimuli, enrichments: false, eye_tracking: false })]]);
const memoryOf = (files: Files) => present(files.get(STUDY_A.id));

const fetchSpy = vi.fn();
const downloads: { name: string; blob: Blob }[] = [];
beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
  downloads.length = 0;
  const blobs = new Map<string, Blob>();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:synthetic-${String(blobs.size)}`;
    blobs.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (blob) downloads.push({ name: this.download, blob });
  });
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchSpy.mockReset();
});

interface OpenOptions {
  dataset?: (studyId: string) => StudyDataset;
  databases?: Databases;
  gateway?: Parameters<typeof renderDatabaseApp>[0];
  route?: string;
  heading?: string;
}

async function openAs(role: 'viewer' | 'researcher' | 'admin', files: Files, options: OpenOptions = {}) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({
    auth,
    route: options.route ?? '/stimuli',
    dataset: options.dataset ?? (() => datasetOf()),
    researchFiles: files,
    ...(options.databases ? { databases: options.databases } : {}),
    ...options.gateway,
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('heading', { level: 1, name: options.heading ?? 'ספרי הניסוי' });
  return view;
}

type User = Awaited<ReturnType<typeof openAs>>['user'];
const card = (code = CODE) => screen.getByRole('article', { name: new RegExp(code) });
const reviewOf = (name: string) => screen.findByRole('article', { name: `ספר לבדיקה: ${name}` });

async function openUpload(user: User) {
  await user.click(await screen.findByRole('button', { name: 'העלאת ספר לענן' }));
  return screen.findByRole('dialog', { name: 'העלאת ספר לענן' });
}

async function describeBook(user: User, review: HTMLElement, book: string, language: string | null, code: string) {
  await user.selectOptions(await within(review).findByRole('combobox', { name: 'הספר' }), book);
  if (language !== null) await user.selectOptions(within(review).getByRole('combobox', { name: 'שפת ההדפסה' }), language);
  await user.type(within(review).getByRole('textbox', { name: /קוד המהדורה/ }), code);
}

async function confirm(user: User, dialog: HTMLElement) {
  await user.click(await within(dialog).findByRole('checkbox', { name: /^בדקתי את הפרטים/ }));
  await user.click(within(dialog).getByRole('button', { name: 'אישור והעלאה לענן' }));
}

const progress = () => screen.findByRole('region', { name: 'העלאת ספרים לענן' });

describe('uploading a book to the cloud', () => {
  it('uploads nothing by selection, stores after approval, and opens on another device without files', async () => {
    const files = storage();
    const databases: Databases = new Map();
    const first = await openAs('researcher', files, { databases });
    const dialog = await openUpload(first.user);
    const zip = bookZip(HEBREW);
    await first.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(zip, 'secret-name.zip'));
    const review = await reviewOf('secret-name.zip');
    expect(await within(review).findByText(/נבדק ונמצא תקין · קובץ ZIP/)).toBeInTheDocument();
    expect(within(review).getByRole('img', { name: 'כריכת הספר שנבחר' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/));
    expect(within(review).getByText('כריכה: 1 · עמוד שער: 1 · כפולה: 3')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'אישור והעלאה לענן' })).toBeDisabled();

    await describeBook(first.user, review, 'no_matter_what', 'hebrew', CODE);
    expect(within(review).getByText('תיווצר מהדורה חדשה בספרייה.')).toBeInTheDocument();
    await first.user.click(within(dialog).getByRole('button', { name: 'אישור והעלאה לענן' }));
    expect(within(dialog).getByText('דבר לא הועלה: נדרש אישור.')).toBeInTheDocument();
    expect(memoryOf(files).files).toHaveLength(0);
    expect(memoryOf(files).packages).toHaveLength(0);

    await confirm(first.user, dialog);
    expect(await within(await progress()).findByText(/הספר שמור בענן\. הועלו 5 תמונות\. גם קובץ ה-ZIP המקורי שמור\./)).toBeInTheDocument();
    expect(within(card()).getByText('שמור בענן')).toBeInTheDocument();
    expect([...memoryOf(files).objects.values()].map(sha256HexSync)).toEqual(HEBREW.map((slot) => sha256HexSync(slotPng(slot))));
    const saved = await first.databaseOf(STUDY_A.id).store.getDataset();
    expect(memoryOf(files).files.map((file) => file.referenceImageId)).toEqual(saved?.referenceImages.map((image) => image.id));
    expect(memoryOf(files).packages?.[0]?.referenceImageIds).toEqual(saved?.referenceImages.map((image) => image.id));
    expect(JSON.stringify([memoryOf(files), saved])).not.toMatch(/secret-name|cover\.png|References/);
    first.unmount();

    // מכשיר אחר וחשבון אחר: הספר נפתח בלי לבחור קובץ.
    const second = await openAs('viewer', files, { databases });
    await second.user.click(await within(await screen.findByRole('article', { name: new RegExp(CODE) })).findByRole('button', { name: 'צפייה בכפולות' }));
    const viewer = await screen.findByRole('dialog', { name: 'צפייה בכפולות' });
    expect(await within(viewer).findByRole('img', { name: 'כפולה 1, גרסת תמונה 1' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/));
    await second.user.click(within(viewer).getByRole('button', { name: 'הבאה' }));
    expect(await within(viewer).findByRole('img', { name: 'כפולה 2, גרסת תמונה 1' })).toHaveAttribute('src');
    expect(within(viewer).getByText('2 מתוך 3')).toBeInTheDocument();
  });

  it('uploads several separate books, including the invented script, in one approval', async () => {
    const files = storage();
    const view = await openAs('researcher', files);
    const dialog = await openUpload(view.user);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), [
      zipFileOf(bookZip(HEBREW), 'a.zip'),
      zipFileOf(bookZip(bookSlots(20)), 'b.zip'),
      zipFileOf(bookZip(bookSlots(120)), 'c.zip'),
    ]);
    await describeBook(view.user, await reviewOf('a.zip'), 'no_matter_what', 'hebrew', 'HE-1');
    await describeBook(view.user, await reviewOf('b.zip'), 'no_matter_what', 'english', 'EN-1');
    await describeBook(view.user, await reviewOf('c.zip'), 'fictional_script', null, 'DUMMY-1');
    expect(within(dialog).getByText(/^יועלו 3 ספרים\./)).toBeInTheDocument();
    await confirm(view.user, dialog);
    await waitFor(async () => {
      expect(within(await progress()).getAllByText(/^הספר שמור בענן/)).toHaveLength(3);
    });
    const saved = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(saved?.stimulusEditions.map((edition) => [edition.storyId, edition.printedLanguage, edition.editionCode])).toEqual([
      ['no_matter_what', 'hebrew', 'HE-1'],
      ['no_matter_what', 'english', 'EN-1'],
      [null, 'fictional_script', 'DUMMY-1'],
    ]);
    expect(memoryOf(files).packages?.map((entry) => entry.status)).toEqual(['complete', 'complete', 'complete']);
    await view.user.selectOptions(screen.getByRole('combobox', { name: 'שפה' }), 'english');
    expect(screen.queryByRole('article', { name: /HE-1/ })).not.toBeInTheDocument();
    expect(card('EN-1')).toBeInTheDocument();
  });

  it('joins two parts only when they are declared as one book', async () => {
    const files = storage();
    const view = await openAs('researcher', files);
    const dialog = await openUpload(view.user);
    const parts = [
      zipFileOf(bookZip(HEBREW.slice(0, 3), [], HEBREW), 'one.zip'),
      zipFileOf(bookZip(HEBREW.slice(3), [], null), 'two.zip'),
    ];
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), parts);
    expect(await within(await reviewOf('one.zip')).findByText('הבדיקה מצאה בעיות')).toBeInTheDocument();
    expect(await within(await reviewOf('two.zip')).findByText('הבדיקה מצאה בעיות')).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: 'הסרה: one.zip' }));
    await view.user.click(within(dialog).getByRole('button', { name: 'הסרה: two.zip' }));

    await view.user.click(within(dialog).getByRole('radio', { name: /ספר אחד בכמה קבצים/ }));
    await view.user.upload(within(dialog).getByLabelText('הוספת חלקים של הספר'), parts);
    await view.user.click(within(dialog).getByRole('button', { name: 'אלה חלקים של אותו ספר – בדיקה יחד' }));
    const review = await reviewOf('one.zip + two.zip');
    expect(await within(review).findByText(/נבדק ונמצא תקין · קובצי ZIP משלימים/)).toBeInTheDocument();
    await describeBook(view.user, review, 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    expect(await within(await progress()).findByText(/הספר שמור בענן/)).toBeInTheDocument();
    expect(memoryOf(files).packages).toMatchObject([{ source: 'complementary_zips', archiveCount: 2, status: 'complete' }]);
    // שני הקבצים המקוריים יורדים בדיוק כפי שהועלו.
    await view.user.click(within(card()).getByRole('button', { name: 'הורדת הספר כ-ZIP' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'הורדת הספר כ-ZIP' })).getByRole('button', { name: 'הורדת הקובץ המקורי' }));
    expect(await screen.findByText('הקובץ נבדק והורד.')).toBeInTheDocument();
    expect(downloads.map((entry) => entry.name)).toEqual([`${CODE}-original-1.zip`, `${CODE}-original-2.zip`]);
    for (const [index, part] of parts.entries()) {
      expect(sha256HexSync(new Uint8Array(await present(downloads[index]?.blob).arrayBuffer()))).toBe(
        sha256HexSync(new Uint8Array(await part.arrayBuffer())),
      );
    }
  });

  it('uploads an extracted folder, and rebuilds a ZIP from the stored images', async () => {
    const files = storage();
    const view = await openAs('researcher', files);
    const dialog = await openUpload(view.user);
    await view.user.click(within(dialog).getByRole('radio', { name: /תיקייה/ }));
    const folder = [
      ['Book/index.csv', indexCsv(HEBREW)] as const,
      ...HEBREW.map((slot) => [`Book/References/${slot.file}`, slotPng(slot)] as const),
    ].map(([path, bytes]) => {
      const file = new File([bytes.slice()], path.split('/').at(-1) ?? path);
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    });
    await view.user.upload(within(dialog).getByLabelText('בחירת תיקיית הספר'), folder);
    const review = await reviewOf('Book');
    await describeBook(view.user, review, 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    expect(memoryOf(files).packages).toMatchObject([{ source: 'folder', archiveCount: 0, status: 'complete' }]);
    await view.user.click(within(card()).getByRole('button', { name: 'הורדת הספר כ-ZIP' }));
    const download = await screen.findByRole('dialog', { name: 'הורדת הספר כ-ZIP' });
    expect(within(download).queryByRole('button', { name: 'הורדת הקובץ המקורי' })).not.toBeInTheDocument();
    await view.user.click(within(download).getByRole('button', { name: 'הורדת ZIP מהתמונות' }));
    await within(download).findByText('הקובץ נבדק והורד.');
    const rebuilt = new Uint8Array(await present(downloads[0]?.blob).arrayBuffer());
    const opened = await openBookPackage({ source: 'single_zip', files: [picked(rebuilt)] });
    expect(opened.images.map((image) => sha256HexSync(image.bytes))).toEqual(HEBREW.map((slot) => sha256HexSync(slotPng(slot))));
    expect(await bookContentSha256(opened.images)).toBe(memoryOf(files).packages?.[0]?.contentSha256);
  });

  it('explains why an original with unchecked files is not kept, and stores the images', async () => {
    const files = storage();
    const view = await openAs('researcher', files);
    const dialog = await openUpload(view.user);
    const bytes = bookZip(HEBREW, [{ name: 'Book/notes.txt', data: new TextEncoder().encode('private note') }]);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bytes, 'x.zip'));
    const review = await reviewOf('x.zip');
    expect(await within(review).findByText('יש בקובץ קבצים שאינם תמונות של הספר, ותוכנם לא נבדק')).toBeInTheDocument();
    expect(within(review).queryByRole('checkbox', { name: /שמירת קובץ ה-ZIP המקורי/ })).not.toBeInTheDocument();
    await describeBook(view.user, review, 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    expect(memoryOf(files).partObjects.size).toBe(0);
    const stored = [...memoryOf(files).objects.values()].map((value) => new TextDecoder().decode(value)).join('');
    expect(stored).not.toContain('private note');
  });
});

describe('existing editions', () => {
  const attach = async (user: User, button: string, bytes: Uint8Array) => {
    await user.click(await within(card()).findByRole('button', { name: button }));
    const dialog = await screen.findByRole('dialog', { name: button });
    await user.upload(within(dialog).getByLabelText('בחירת קובץ הספר'), zipFileOf(bytes, 'again.zip'));
    await within(await reviewOf('again.zip')).findByText(/נבדק ונמצא תקין/);
    return dialog;
  };

  it('attaches files to the registered images and changes no record, AOI or segment', async () => {
    const files = storage();
    const view = await openAs('researcher', files, { dataset: existingBook });
    await screen.findByRole('article', { name: new RegExp(CODE) });
    expect(await within(card()).findByText('טרם הועלה')).toBeInTheDocument();
    expect(within(card()).getByText(/^AOI מאושר ב-1 מתוך 3 כפולות/)).toBeInTheDocument();
    const dialog = await attach(view.user, 'שמירת תמונות הספר בענן', bookZip(HEBREW));
    expect(within(dialog).getByText(/כל התמונות זהות למהדורה הקיימת/)).toBeInTheDocument();
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    expect(await view.databaseOf(STUDY_A.id).store.getDataset()).toEqual(existingBook());
    expect(memoryOf(files).files.map((file) => file.referenceImageId)).toEqual(['IMG-1', 'IMG-2', 'IMG-3', 'IMG-4', 'IMG-5']);
    expect(within(card()).getByText('שמור בענן')).toBeInTheDocument();
  });

  it('proposes the existing edition when the same book is uploaded from the general button', async () => {
    const files = storage();
    const view = await openAs('researcher', files, { dataset: existingBook });
    const dialog = await openUpload(view.user);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bookZip(HEBREW), 'same.zip'));
    const review = await reviewOf('same.zip');
    expect(await within(review).findByRole('checkbox', { name: /צירוף הקבצים למהדורה הקיימת/ })).toBeChecked();
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.stimulusEditions).toHaveLength(1);
  });

  it('creates a revision only when it is allowed, and leaves the AOI on the earlier image', async () => {
    const files = storage();
    const view = await openAs('researcher', files, { dataset: existingBook });
    await screen.findByRole('article', { name: new RegExp(CODE) });
    const changed = HEBREW.map((slot) => (slot.sequence === 3 ? { ...slot, variant: 1 } : slot));
    const dialog = await attach(view.user, 'העלאת גרסה חדשה', bookZip(changed));
    expect(within(dialog).getByText(/^תמונה אחת שונה מהגרסה הרשומה: כפולה 1\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/יש אזורי עניין מאושרים\. הם יישארו על הגרסה הקודמת/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'אישור והעלאה לענן' })).toBeDisabled();
    await view.user.click(within(dialog).getByRole('checkbox', { name: 'יצירת גרסאות חדשות לתמונות שהשתנו' }));
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    const saved = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(saved?.referenceImages).toHaveLength(6);
    expect(saved?.referenceImages.at(-1)).toMatchObject({ sequence: 3, revision: 2 });
    expect(saved?.aoiSets).toEqual(existingBook().aoiSets);
    expect(saved?.spreadSegments).toEqual(existingBook().spreadSegments);
    expect(within(card()).getByText(/^AOI מאושר ב-0 מתוך 3 כפולות/)).toBeInTheDocument();
    expect(memoryOf(files).packages?.[0]?.referenceImageIds).toContain(saved?.referenceImages.at(-1)?.id);
    expect(memoryOf(files).packages?.[0]?.referenceImageIds).not.toContain('IMG-3');
  });
});

describe('interruptions, roles and studies', () => {
  class InterruptedGateway extends InMemoryResearchFileGateway {
    static failures: (ResearchFileFailure | null)[] = [];
    override async upload(...args: Parameters<InMemoryResearchFileGateway['upload']>) {
      const reason = InterruptedGateway.failures.shift() ?? null;
      if (reason !== null) throw new ResearchFileError(reason);
      await super.upload(...args);
    }
  }
  const interrupted: Parameters<typeof renderDatabaseApp>[0] = {
    researchFileGateway: (memory, actor) => new InterruptedGateway(memory, actor, { storage: 'shared' }),
  };

  it('shows a failed upload as an error, and completes it from the same file or after a new sign-in', async () => {
    InterruptedGateway.failures = [null, null, 'quota'];
    const files = storage();
    const databases: Databases = new Map();
    const first = await openAs('researcher', files, { databases, gateway: interrupted });
    const dialog = await openUpload(first.user);
    await first.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await describeBook(first.user, await reviewOf('a.zip'), 'no_matter_what', 'hebrew', CODE);
    await confirm(first.user, dialog);
    expect(await within(await progress()).findByRole('button', { name: /^ניסיון חוזר/ })).toBeInTheDocument();
    expect(within(card()).getByText('שגיאה בהעלאה')).toBeInTheDocument();
    first.unmount();

    const second = await openAs('researcher', files, { databases, gateway: interrupted });
    expect(await within(await screen.findByRole('article', { name: new RegExp(CODE) })).findByText('נדרשת השלמת קבצים')).toBeInTheDocument();
    await second.user.click(within(card()).getByRole('button', { name: 'השלמת קבצים חסרים' }));
    const repair = await screen.findByRole('dialog', { name: 'השלמת קבצים חסרים' });
    await second.user.upload(within(repair).getByLabelText('בחירת קובץ הספר'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await confirm(second.user, repair);
    expect(await within(await progress()).findByText(/הועלו 3 תמונות, ו-2 כבר היו שמורות/)).toBeInTheDocument();
    expect(memoryOf(files).packages).toMatchObject([{ status: 'complete' }]);
    expect((await second.databaseOf(STUDY_A.id).store.getDataset())?.stimulusEditions).toHaveLength(1);
  });

  it('retries in place without choosing the file again', async () => {
    InterruptedGateway.failures = ['quota'];
    const files = storage();
    const view = await openAs('researcher', files, { gateway: interrupted });
    const dialog = await openUpload(view.user);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await describeBook(view.user, await reviewOf('a.zip'), 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    await view.user.click(await within(await progress()).findByRole('button', { name: /^ניסיון חוזר/ }));
    expect(await within(await progress()).findByText(/הספר שמור בענן/)).toBeInTheDocument();
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.stimulusEditions).toHaveLength(1);
  });

  it('stops the upload and forgets the book when the session ends', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let uploads = 0;
    class HeldGateway extends InMemoryResearchFileGateway {
      override async upload(...args: Parameters<InMemoryResearchFileGateway['upload']>) {
        uploads += 1;
        await gate;
        await super.upload(...args);
      }
    }
    const files = storage();
    const view = await openAs('researcher', files, {
      gateway: { researchFileGateway: (memory, actor) => new HeldGateway(memory, actor, { storage: 'shared' }) },
    });
    const dialog = await openUpload(view.user);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await describeBook(view.user, await reviewOf('a.zip'), 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    await waitFor(() => {
      expect(uploads).toBe(1);
    });
    act(() => {
      view.auth.endSessionExternally();
    });
    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    release();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(uploads).toBe(1);
    expect(memoryOf(files).packages).toMatchObject([{ status: 'incomplete' }]);
    expect(document.querySelector('img[src^="data:"]')).toBeNull();
  });

  it('offers a viewer the images only', async () => {
    await openAs('viewer', storage(), { dataset: existingBook });
    await screen.findByRole('article', { name: new RegExp(CODE) });
    expect(within(card()).getByRole('button', { name: 'פתיחת הספר' })).toBeInTheDocument();
    for (const name of ['שמירת תמונות הספר בענן', 'העלאת גרסה חדשה', 'הורדת הספר כ-ZIP', 'העברה לארכיון']) {
      expect(within(card()).queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'העלאת ספר לענן' })).not.toBeInTheDocument();
  });

  it('keeps the upload off, with an explanation, until the study turns storage on', async () => {
    const view = await openAs('admin', storage(false), { dataset: existingBook });
    expect(await screen.findByText(/^שמירת ספרים בענן כבויה במחקר זה/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'העלאת ספר לענן' })).toBeDisabled();
    expect(within(card()).queryByRole('button', { name: 'שמירת תמונות הספר בענן' })).not.toBeInTheDocument();
    expect(view.researchFiles.get(STUDY_A.id)?.files).toHaveLength(0);
  });

  it('shows no book of another study', async () => {
    const files = storage();
    const other = new ResearchFileMemory({ stimuli: true, enrichments: false, eye_tracking: false });
    files.set(STUDY_B.id, other);
    const gateway = new InMemoryResearchFileGateway(other, () => ({ role: 'researcher', memberCode: 'RB-01' }));
    await gateway.reservePackage({ editionId: 'ED-1', source: 'folder', contentSha256: 'a'.repeat(64), referenceImageIds: ['x'], archives: [] });
    await openAs('admin', files, { dataset: existingBook, route: '/files', heading: 'מרכז הקבצים' });
    const section = (await screen.findByRole('heading', { name: 'אחסון הספרים' })).closest('section') ?? document.body;
    expect(within(section).getByText(/^לא נרשמו חבילות ספרים/)).toBeInTheDocument();
  });

  it('lets an administrator archive a package in the file center without deleting anything', async () => {
    const files = storage();
    const databases: Databases = new Map();
    const memory = memoryOf(files);
    const gateway = new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' }));
    await gateway.reservePackage({
      editionId: 'ED-1',
      source: 'folder',
      contentSha256: 'a'.repeat(64),
      referenceImageIds: savedImages(HEBREW).map((image) => image.id),
      archives: [],
    });
    const view = await openAs('admin', files, { dataset: existingBook, databases, route: '/files', heading: 'מרכז הקבצים' });
    await view.user.click(await screen.findByRole('button', { name: /^העברה לארכיון: .*TEST-HE-1/ }));
    const dialog = await screen.findByRole('dialog', { name: 'העברת חבילת ספר לארכיון' });
    expect(dialog).toHaveTextContent('דבר אינו נמחק');
    await view.user.click(within(dialog).getByRole('button', { name: 'העברה לארכיון' }));
    expect(await screen.findByRole('button', { name: /^שחזור מהארכיון: .*TEST-HE-1/ })).toBeInTheDocument();
    expect(memory.packages).toHaveLength(1);
  });

  it('works in the demo without any request', async () => {
    const view = renderApp({ route: '/stimuli', dataset: datasetOf() });
    const dialog = await openUpload(view.user);
    await view.user.upload(within(dialog).getByLabelText('בחירת קובצי ספרים'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await describeBook(view.user, await reviewOf('a.zip'), 'no_matter_what', 'hebrew', CODE);
    await confirm(view.user, dialog);
    expect(await within(await progress()).findByText(/הספר שמור בענן/)).toBeInTheDocument();
    expect(screen.getByText('הדגמה: הקבצים נשמרים בזיכרון הדפדפן בלבד, ושום קובץ אינו נשלח.')).toBeInTheDocument();
  });

  it('opens the AOI editor on the stored image without a file from the device', async () => {
    const files = storage();
    const databases: Databases = new Map();
    const memory = memoryOf(files);
    const view = await openAs('researcher', files, { dataset: existingBook, databases });
    await view.user.click(await within(await screen.findByRole('article', { name: new RegExp(CODE) })).findByRole('button', { name: 'שמירת תמונות הספר בענן' }));
    const dialog = await screen.findByRole('dialog', { name: 'שמירת תמונות הספר בענן' });
    await view.user.upload(within(dialog).getByLabelText('בחירת קובץ הספר'), zipFileOf(bookZip(HEBREW), 'a.zip'));
    await confirm(view.user, dialog);
    await within(await progress()).findByText(/הספר שמור בענן/);
    expect(memory.files).toHaveLength(5);
    view.unmount();

    const next = await openAs('researcher', files, { dataset: existingBook, databases });
    await next.user.click(await within(await screen.findByRole('article', { name: new RegExp(CODE) })).findByRole('button', { name: 'עריכת אזורי עניין' }));
    const list = await screen.findByRole('dialog', { name: 'עריכת אזורי עניין' });
    await next.user.click(within(list).getByRole('button', { name: 'פתיחת אזורי העניין: כפולה 1, גרסת תמונה 1' }));
    const editor = await screen.findByRole('dialog', { name: /אזורי עניין/ });
    await waitFor(() => {
      expect(editor.querySelector('image, img')).not.toBeNull();
    });
  });
});
