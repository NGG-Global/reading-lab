import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferenceImage, ReferenceImageKind, StudyDataset } from '../models';
import { InMemoryResearchFileGateway, ResearchFileError, ResearchFileMemory } from '../repositories';
import { generateDemoDataset } from '../services/demoData';
import { buildSyntheticReferencePng } from '../services/syntheticImages';
import { IMAGE_SET_ISSUE_LABELS } from '../utils/labels';
import { sha256HexSync } from '../utils/sha256';
import {
  AS_OF,
  child,
  conditionsFor,
  datasetOf,
  recording,
  session,
  spreadSegment,
  stimulusEdition,
} from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, type FakeDatabase, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { buildZip } from './zipFixture';

/*
 * עמוד "ספרי הניסוי" (שלב 12). כל התמונות הן צורות סינתטיות שנוצרות בקוד, והארכיונים
 * נבנים בזיכרון; אין קבצים בתיקיית הבדיקות ואין פנייה לרשת.
 */

const encoder = new TextEncoder();

interface SyntheticSlot {
  sequence: number;
  kind: ReferenceImageKind;
  file: string;
  pageLabel: string | null;
  variant?: number;
}

const SLOTS: SyntheticSlot[] = [
  { sequence: 1, kind: 'cover', file: 'cover.png', pageLabel: null },
  { sequence: 2, kind: 'spread', file: 'spread-01.png', pageLabel: '2-3' },
  { sequence: 3, kind: 'spread', file: 'spread-02.png', pageLabel: '4-5' },
];

function png(slot: SyntheticSlot): Uint8Array {
  return buildSyntheticReferencePng({
    kind: slot.kind,
    sequence: slot.sequence,
    hue: 200,
    linesOnRight: true,
    variant: slot.variant ?? 0,
  });
}

function indexCsv(slots: readonly SyntheticSlot[], extraLine = ''): Uint8Array {
  const lines = [
    'order,kind,file,page_label,notes',
    ...slots.map((slot) => `${String(slot.sequence)},${slot.kind},${slot.file},${slot.pageLabel ?? ''},`),
  ];
  if (extraLine !== '') lines.push(extraLine);
  return encoder.encode(lines.join('\r\n'));
}

function zipFile(slots: readonly SyntheticSlot[], options: { extraLine?: string; name?: string } = {}): File {
  const zip = buildZip([
    { name: 'Book/index.csv', data: indexCsv(slots, options.extraLine) },
    { name: 'Book/Preview.jpg', data: encoder.encode('not an image at all') },
    ...slots.map((slot) => ({ name: `Book/References/${slot.file}`, data: png(slot) })),
  ]);
  return new File([zip.bytes.slice()], options.name ?? 'synthetic-book.zip', { type: 'application/zip' });
}

function folderFiles(slots: readonly SyntheticSlot[]): File[] {
  const entries: [string, Uint8Array][] = [
    ['Book/index.csv', indexCsv(slots)],
    ['Book/Preview.jpg', encoder.encode('not an image at all')],
    ...slots.map((slot): [string, Uint8Array] => [`Book/References/${slot.file}`, png(slot)]),
  ];
  return entries.map(([path, bytes]) => {
    const file = new File([bytes.slice()], path.split('/').at(-1) ?? path);
    Object.defineProperty(file, 'webkitRelativePath', { configurable: true, value: path });
    return file;
  });
}

/** הרשומות השמורות של הסט הסינתטי: גיבוב התוכן, מידות וגודל בלבד. */
function savedImages(editionId: string): ReferenceImage[] {
  return SLOTS.map((slot) => {
    const bytes = png(slot);
    return {
      id: `IMG-${String(slot.sequence)}`,
      editionId,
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

function libraryDataset(): StudyDataset {
  const conditions = conditionsFor('S-1', 'A');
  const hebrew = conditions.find((condition) => condition.type === 'hebrew');
  return datasetOf({
    participants: [child('RL-C-001')],
    sessions: [session('S-1', 'RL-C-001')],
    conditions,
    recordings: [recording('R-1', 'S-1', hebrew?.id ?? null)],
    stimulusEditions: [stimulusEdition('ED-1', { storyId: hebrew?.storyId ?? null, editionCode: 'TEST-HE-1' })],
    referenceImages: savedImages('ED-1'),
    spreadSegments: [spreadSegment('SEG-1', 'R-1', 'IMG-2', 1_000, 9_000)],
  });
}

const fetchSpy = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchSpy.mockReset();
});

function editionCard(): HTMLElement {
  return screen.getByRole('article', { name: /TEST-HE-1/ });
}

async function openDemoLibrary(dataset: StudyDataset) {
  const view = renderApp({ route: '/stimuli', dataset });
  await screen.findByRole('heading', { level: 1, name: 'ספרי הניסוי' });
  // העמוד נטען בנפרד: ממתינים לספרייה עצמה.
  await screen.findByText(/^(לא נטענו תמונות בביקור זה\.|תמונה אחת טעונה בזיכרון הדפדפן\.|\d+ תמונות טעונות בזיכרון הדפדפן\.)$/);
  return view;
}

describe('the "ספרי הניסוי" page (demo)', () => {
  it('appears in the research navigation', async () => {
    await openDemoLibrary(datasetOf());
    const navigation = screen.getByRole('navigation', { name: 'ניווט ראשי' });
    expect(within(navigation).getByRole('link', { name: 'ספרי הניסוי' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('אין עדיין מהדורות בספרייה')).toBeInTheDocument();
    expect(screen.getByText(/אחרת נשמרים מטא-נתונים וגיבוב התוכן בלבד/)).toBeInTheDocument();
  });

  it('creates an edition from a ZIP set, ignoring the preview image, and saves metadata and hashes only', async () => {
    const view = await openDemoLibrary(datasetOf());
    await view.user.click(screen.getByRole('button', { name: 'מהדורה חדשה' }));
    const dialog = await screen.findByRole('dialog', { name: 'מהדורה חדשה' });
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המהדורה' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'לא ניתן לשמור: יש לתקן את השדות המסומנים. יש לבחור סט תמונות תקין לפני השמירה.',
    );

    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'הספר' }), 'no_matter_what');
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'שפת ההדפסה' }), 'hebrew');
    await view.user.type(within(dialog).getByRole('textbox', { name: /קוד המהדורה/ }), 'TEST-HE-1');
    await view.user.upload(within(dialog).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    expect(await within(dialog).findByText(/נקראו 3 תמונות תקינות/)).toBeInTheDocument();
    expect(within(dialog).getByText('תמונת התצוגה המקדימה לא נקראה.')).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המהדורה' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'מהדורה חדשה' })).not.toBeInTheDocument();
    });
    const dataset = await view.repository.getDataset();
    expect(dataset?.stimulusEditions).toEqual([
      { id: 'RL-ED-001', storyId: 'no_matter_what', printedLanguage: 'hebrew', editionCode: 'TEST-HE-1', archivedOn: null },
    ]);
    expect(dataset?.referenceImages.map((image) => [image.sequence, image.kind, image.revision, image.sha256])).toEqual(
      SLOTS.map((slot) => [slot.sequence, slot.kind, 1, sha256HexSync(png(slot))]),
    );
    const saved = JSON.stringify(dataset);
    expect(saved).not.toMatch(/cover\.png|spread-01|Preview|synthetic-book|data:image/);
    // אחרי שהשמירה אושרה התמונות נמצאות בזיכרון הדפדפן בלבד.
    expect(within(editionCard()).getByText('נטענו בביקור זה: 3 מתוך 3')).toBeInTheDocument();
    expect(screen.getByText('3 תמונות טעונות בזיכרון הדפדפן.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects a set with a duplicate order or a missing image, and saves nothing', async () => {
    const view = await openDemoLibrary(datasetOf());
    await view.user.click(screen.getByRole('button', { name: 'מהדורה חדשה' }));
    const dialog = await screen.findByRole('dialog', { name: 'מהדורה חדשה' });
    await view.user.upload(
      within(dialog).getByLabelText('בחירת קובץ ZIP'),
      zipFile(SLOTS, { extraLine: '3,spread,spread-03.png,' }),
    );
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('הסט לא נקרא');
    expect(alert).toHaveTextContent(IMAGE_SET_ISSUE_LABELS.duplicate_order);
    expect(within(dialog).queryByText(/נקראו \d+ תמונות תקינות/)).not.toBeInTheDocument();
    expect((await view.repository.getDataset())?.stimulusEditions).toEqual([]);
  });

  it('asks for the images again after a reload, and loads only those whose content hash matches', async () => {
    const view = await openDemoLibrary(libraryDataset());
    expect(within(editionCard()).getByText('נטענו בביקור זה: 0 מתוך 3')).toBeInTheDocument();
    expect(within(editionCard()).getAllByText('התמונה לא נטענה בביקור זה').length).toBeGreaterThan(0);

    await view.user.upload(within(editionCard()).getByLabelText('בחירת תיקייה'), folderFiles(SLOTS));
    expect(await within(editionCard()).findByText('3 תמונות זהות לגרסאות שמורות ונטענו לזיכרון.')).toBeInTheDocument();
    expect(within(editionCard()).getByText('נטענו בביקור זה: 3 מתוך 3')).toBeInTheDocument();
    expect(within(editionCard()).getAllByRole('img').map((image) => image.getAttribute('src')?.slice(0, 22))).toContain(
      'data:image/png;base64,',
    );
  });

  it('saves a changed image as a new revision only after confirmation, and never moves a segment to it', async () => {
    const view = await openDemoLibrary(libraryDataset());
    const changed = SLOTS.map((slot) => (slot.sequence === 2 ? { ...slot, variant: 1 } : slot));
    await view.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(changed));
    expect(await within(editionCard()).findByText(/תמונה אחת שונה מהגרסה השמורה: כפולה 1\. היא לא נטענה/)).toBeInTheDocument();
    expect(within(editionCard()).getByText('נטענו בביקור זה: 2 מתוך 3')).toBeInTheDocument();

    await view.user.click(within(editionCard()).getByRole('button', { name: 'שמירה כגרסאות חדשות' }));
    const confirm = await screen.findByRole('dialog', { name: 'שמירת גרסאות חדשות של תמונות' });
    expect(confirm).toHaveTextContent('שום מקטע אינו מועבר לגרסה החדשה');
    expect((await view.repository.getDataset())?.referenceImages).toHaveLength(3);
    await view.user.click(within(confirm).getByRole('button', { name: 'שמירת הגרסאות' }));

    await waitFor(async () => {
      expect((await view.repository.getDataset())?.referenceImages).toHaveLength(4);
    });
    const dataset = await view.repository.getDataset();
    expect(dataset?.referenceImages.at(-1)).toMatchObject({
      editionId: 'ED-1',
      sequence: 2,
      revision: 2,
      sha256: sha256HexSync(png({ ...at2(), variant: 1 })),
    });
    // המקטע נשאר על הגרסה שסומנה.
    expect(dataset?.spreadSegments).toEqual(libraryDataset().spreadSegments);
    expect(await within(editionCard()).findByText(/נשמרה גרסה חדשה אחת\. המקטעים הקיימים נשארו/)).toBeInTheDocument();
    expect(within(editionCard()).getByText('נטענו בביקור זה: 3 מתוך 3')).toBeInTheDocument();
  });

  it('rejects a reselected set whose structure differs from the edition', async () => {
    const view = await openDemoLibrary(libraryDataset());
    const fewer = SLOTS.filter((slot) => slot.sequence !== 3);
    await view.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(fewer));
    const alert = await within(editionCard()).findByRole('alert');
    expect(alert).toHaveTextContent('מבנה הסט שנבחר שונה מהמהדורה');
    expect(alert).toHaveTextContent('מקום ברצף שחסר בסט שנבחר: order 3');
    expect(within(editionCard()).getByText('נטענו בביקור זה: 0 מתוך 3')).toBeInTheDocument();
    expect((await view.repository.getDataset())?.referenceImages).toHaveLength(3);
  });

  it('loads the synthetic demo images on request only', async () => {
    const dataset = generateDemoDataset({ referenceDate: AS_OF });
    const view = await openDemoLibrary(dataset);
    expect(screen.getByText('לא נטענו תמונות בביקור זה.')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'טעינת תמונות ההדגמה הסינתטיות' }));
    expect(
      screen.getByText(`${String(new Set(dataset.referenceImages.map((image) => image.sha256)).size)} תמונות טעונות בזיכרון הדפדפן.`),
    ).toBeInTheDocument();
  });
});

describe('the "ספרי הניסוי" page in the database workspace', () => {
  async function openAs(role: 'viewer' | 'researcher' | 'admin') {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/stimuli', dataset: libraryDataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('article', { name: /TEST-HE-1/ });
    return view;
  }

  it('lets a viewer reselect images to view them, without creating, revising or archiving', async () => {
    const view = await openAs('viewer');
    expect(screen.queryByRole('button', { name: 'מהדורה חדשה' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'טעינת תמונות ההדגמה הסינתטיות' })).not.toBeInTheDocument();
    expect(within(editionCard()).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    const changed = SLOTS.map((slot) => (slot.sequence === 3 ? { ...slot, variant: 2 } : slot));
    await view.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(changed));
    expect(await within(editionCard()).findByText('שמירת גרסה חדשה זמינה לחוקרים במחקר פעיל.')).toBeInTheDocument();
    expect(within(editionCard()).queryByRole('button', { name: 'שמירה כגרסאות חדשות' })).not.toBeInTheDocument();
    expect(within(editionCard()).getByText('נטענו בביקור זה: 2 מתוך 3')).toBeInTheDocument();
  });

  it('lets a researcher create editions but not archive them', async () => {
    await openAs('researcher');
    expect(screen.getByRole('button', { name: 'מהדורה חדשה' })).toBeInTheDocument();
    expect(within(editionCard()).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
  });

  it('lets an administrator archive an edition after confirmation, keeping its images and segments', async () => {
    const view = await openAs('admin');
    await view.user.click(within(editionCard()).getByRole('button', { name: 'העברה לארכיון' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת מהדורה לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.stimulusEditions[0]?.archivedOn).not.toBeNull();
    });
    const stored = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(stored?.referenceImages).toHaveLength(3);
    expect(stored?.spreadSegments).toHaveLength(1);
    expect(await screen.findByText('מהדורות בארכיון (1)')).toBeInTheDocument();
    expect(screen.getByText('אין עדיין מהדורות בספרייה')).toBeInTheDocument();
  });
});

function at2(): SyntheticSlot {
  const slot = SLOTS.find((entry) => entry.sequence === 2);
  if (!slot) throw new Error('fixture without slot 2');
  return slot;
}

/*
 * שמירה קבועה של התמונות (שלב 18C), מעל מאגר קבצים בזיכרון. הבדיקות מוודאות את התנהגות
 * הממשק; הן אינן מוכיחות את ההרשאות של Supabase Storage.
 */
describe('persistent reference images', () => {
  type Files = Map<string, ResearchFileMemory>;
  type Databases = Map<string, FakeDatabase>;
  const storage = (stimuli = true): Files =>
    new Map([[STUDY_A.id, new ResearchFileMemory({ stimuli, enrichments: false, eye_tracking: false })]]);
  const memoryOf = (files: Files) => {
    const memory = files.get(STUDY_A.id);
    if (!memory) throw new Error('memory expected');
    return memory;
  };

  async function openAs(
    role: 'viewer' | 'researcher' | 'admin',
    researchFiles: Files,
    options: { dataset?: () => StudyDataset; databases?: Databases; gateway?: Parameters<typeof renderDatabaseApp>[0] } = {},
  ) {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({
      auth,
      route: '/stimuli',
      dataset: options.dataset ?? libraryDataset,
      researchFiles,
      ...(options.databases ? { databases: options.databases } : {}),
      ...options.gateway,
    });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('heading', { level: 1, name: 'ספרי הניסוי' });
    return view;
  }

  /** פתיחת רשימת התמונות. ב-jsdom הלחיצה על `summary` אינה שולחת `toggle`. */
  function openImages() {
    const details = within(editionCard()).getByText(/^תמונות המהדורה/).closest('details');
    if (!details) throw new Error('details expected');
    details.open = true;
    fireEvent(details, new Event('toggle'));
  }

  it('attaches files to existing records, and a new visit loads them without selecting anything', async () => {
    const files = storage();
    const databases: Databases = new Map();
    const first = await openAs('researcher', files, { databases });
    expect(await within(editionCard()).findByText('שמורות במאגר: 0 מתוך 3')).toBeInTheDocument();
    await first.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    await first.user.click(await within(editionCard()).findByRole('button', { name: 'שמירת 3 תמונות במאגר המחקר' }));
    expect(await within(editionCard()).findByText('שמורות במאגר: 3 מתוך 3')).toBeInTheDocument();
    expect(await screen.findByText('שמירת הקבצים הסתיימה')).toBeInTheDocument();

    const { files: rows, objects } = memoryOf(files);
    expect(rows.map((file) => [file.referenceImageId, file.uploadStatus, file.uploadedBy])).toEqual([
      ['IMG-1', 'stored', 'RA-01'],
      ['IMG-2', 'stored', 'RA-01'],
      ['IMG-3', 'stored', 'RA-01'],
    ]);
    // הבתים נשמרו כפי שהם, והרשומות, המקטעים ואזורי העניין לא השתנו.
    expect([...objects.values()].map((bytes) => sha256HexSync(bytes))).toEqual(SLOTS.map((slot) => sha256HexSync(png(slot))));
    expect(JSON.stringify(rows)).not.toMatch(/cover\.png|spread-0|synthetic-book|Book/);
    expect(await first.databaseOf(STUDY_A.id).store.getDataset()).toEqual(libraryDataset());

    first.unmount();
    await openAs('viewer', files, { databases });
    // בלי לבחור דבר: תחילה הכריכה בלבד, ושאר התמונות רק כשפותחים את הרשימה.
    expect(await within(editionCard()).findByText('נטענו בביקור זה: 1 מתוך 3')).toBeInTheDocument();
    openImages();
    expect(await within(editionCard()).findByText('נטענו בביקור זה: 3 מתוך 3')).toBeInTheDocument();
    expect(within(editionCard()).queryByText('התמונה לא נטענה בביקור זה')).not.toBeInTheDocument();
  });

  it('stores the images of a new edition for the records the database created', async () => {
    const files = storage();
    const view = await openAs('researcher', files, {
      dataset: () => datasetOf(),
    });
    await view.user.click(await screen.findByRole('button', { name: 'מהדורה חדשה' }));
    const dialog = await screen.findByRole('dialog', { name: 'מהדורה חדשה' });
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'הספר' }), 'no_matter_what');
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'שפת ההדפסה' }), 'hebrew');
    await view.user.type(within(dialog).getByRole('textbox', { name: /קוד המהדורה/ }), 'TEST-HE-1');
    await view.user.upload(within(dialog).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    await within(dialog).findByText(/נקראו 3 תמונות תקינות/);
    expect(await within(dialog).findByRole('checkbox', { name: /^שמירת התמונות במאגר המחקר/ })).toBeChecked();
    expect(memoryOf(files).files).toHaveLength(0);
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המהדורה' }));
    expect(await screen.findByText('שמורות במאגר: 3 מתוך 3')).toBeInTheDocument();
    const saved = await view.databaseOf(STUDY_A.id).store.getDataset();
    expect(memoryOf(files).files.map((file) => file.referenceImageId)).toEqual(saved?.referenceImages.map((image) => image.id));
  });

  it('warns before creating an edition with the images of an existing one', async () => {
    const view = await openAs('researcher', storage());
    await view.user.click(await screen.findByRole('button', { name: 'מהדורה חדשה' }));
    const dialog = await screen.findByRole('dialog', { name: 'מהדורה חדשה' });
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'הספר' }), 'no_matter_what');
    await view.user.selectOptions(within(dialog).getByRole('combobox', { name: 'שפת ההדפסה' }), 'hebrew');
    await view.user.type(within(dialog).getByRole('textbox', { name: /קוד המהדורה/ }), 'ANOTHER');
    await view.user.upload(within(dialog).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    expect(await within(dialog).findByText(/אותן תמונות בדיוק כבר נמצאות במהדורה קיימת/)).toBeInTheDocument();
    await view.user.click(within(dialog).getByRole('button', { name: 'שמירת המהדורה' }));
    expect(within(dialog).getByText('המהדורה לא נשמרה: נדרש אישור.')).toBeInTheDocument();
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.stimulusEditions).toHaveLength(1);
  });

  it('attaches a single image to its position, and a wrong image is never attached', async () => {
    const files = storage();
    const view = await openAs('researcher', files);
    await within(editionCard()).findByText('שמורות במאגר: 0 מתוך 3');
    const [cover, spread] = SLOTS;
    if (!cover || !spread) throw new Error('slots expected');
    const asFile = (slot: SyntheticSlot) => new File([png(slot).slice()], slot.file, { type: 'image/png' });
    // תמונת הכפולה במקום של הכריכה: מוצגת כתמונה שונה, ואינה נשמרת בלי אישור של גרסה חדשה.
    await view.user.upload(within(editionCard()).getByLabelText(/בחירת תמונה אחת: כריכה/), asFile(spread));
    expect(await within(editionCard()).findByText(/תמונה אחת שונה מהגרסה השמורה: כריכה/)).toBeInTheDocument();
    expect(within(editionCard()).queryByRole('button', { name: /שמירת התמונה במאגר/ })).not.toBeInTheDocument();
    await view.user.upload(within(editionCard()).getByLabelText(/בחירת תמונה אחת: כריכה/), asFile(cover));
    await view.user.click(await within(editionCard()).findByRole('button', { name: 'שמירת התמונה במאגר המחקר' }));
    expect(await within(editionCard()).findByText('שמורות במאגר: 1 מתוך 3')).toBeInTheDocument();
    expect(memoryOf(files).files).toMatchObject([{ referenceImageId: 'IMG-1', source: 'single_image' }]);
  });

  it('refuses a stored image whose content changed, and offers another attempt', async () => {
    const files = storage();
    const databases: Databases = new Map();
    const first = await openAs('researcher', files, { databases });
    await first.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    await first.user.click(await within(editionCard()).findByRole('button', { name: /שמירת 3 תמונות/ }));
    await within(editionCard()).findByText('שמורות במאגר: 3 מתוך 3');
    first.unmount();
    const [damaged] = memoryOf(files).files;
    if (!damaged) throw new Error('file expected');
    memoryOf(files).objects.set(damaged.id, encoder.encode('damaged'));

    await openAs('researcher', files, { databases });
    // התמונות נטענות מעצמן, ולכן ייתכן שהקובץ הפגום כבר נדחה ברגע זה.
    await within(editionCard()).findByText(/שמורות במאגר: [23] מתוך 3/);
    openImages();
    expect(await within(editionCard()).findByText('נטענו בביקור זה: 2 מתוך 3')).toBeInTheDocument();
    // הכריכה מוצגת בראש הכרטיס וגם ברשימה, ושתיהן מדווחות על הכישלון.
    expect(await within(editionCard()).findAllByRole('button', { name: 'ניסיון חוזר' })).toHaveLength(2);
    expect(await within(editionCard()).findByText('שמורות במאגר: 2 מתוך 3')).toBeInTheDocument();
    expect(memoryOf(files).files[0]?.validation).toBe('invalid');
  });

  it('shows a full quota, keeps the reservation, and completes it on another attempt', async () => {
    const files = storage();
    let refuse = true;
    class FullGateway extends InMemoryResearchFileGateway {
      override async upload(...args: Parameters<InMemoryResearchFileGateway['upload']>): Promise<void> {
        if (refuse) throw new ResearchFileError('quota');
        await super.upload(...args);
      }
    }
    const view = await openAs('researcher', files, {
      gateway: { researchFileGateway: (memory, actor) => new FullGateway(memory, actor, { storage: 'shared' }) },
    });
    const [cover] = SLOTS;
    if (!cover) throw new Error('slot expected');
    await within(editionCard()).findByText('שמורות במאגר: 0 מתוך 3');
    await view.user.upload(
      within(editionCard()).getByLabelText(/בחירת תמונה אחת: כריכה/),
      new File([png(cover).slice()], 'cover.png', { type: 'image/png' }),
    );
    await view.user.click(await within(editionCard()).findByRole('button', { name: 'שמירת התמונה במאגר המחקר' }));
    expect(await screen.findByText(/מכסת האחסון או התעבורה של הפרויקט מוצתה/)).toBeInTheDocument();
    expect(memoryOf(files).files[0]?.uploadStatus).toBe('reserved');
    refuse = false;
    await view.user.click(screen.getByRole('button', { name: 'ניסיון חוזר: כריכה' }));
    expect(await within(editionCard()).findByText('שמורות במאגר: 1 מתוך 3')).toBeInTheDocument();
    expect(memoryOf(files).files).toHaveLength(1);
  });

  it('offers no storing while the switch is off, and none to a viewer', async () => {
    const off = await openAs('researcher', storage(false));
    await off.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    await within(editionCard()).findByText(/3 תמונות זהות לגרסאות שמורות/);
    expect(within(editionCard()).queryByRole('button', { name: /במאגר המחקר/ })).not.toBeInTheDocument();
    off.unmount();
    const viewer = await openAs('viewer', storage());
    await viewer.user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile(SLOTS));
    await within(editionCard()).findByText(/3 תמונות זהות לגרסאות שמורות/);
    expect(within(editionCard()).queryByRole('button', { name: /במאגר המחקר/ })).not.toBeInTheDocument();
  });
});
