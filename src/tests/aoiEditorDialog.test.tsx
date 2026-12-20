import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AoiSet, ReferenceImage, ReferenceImageKind, StudyDataset } from '../models';
import { buildAoiGeometryFile } from '../services/aoiTransfer';
import { fitTransform, imageToScreen, zoomAt, type ViewTransform } from '../services/aoiView';
import { buildSyntheticReferencePng } from '../services/syntheticImages';
import { AOI_FILE_ERROR_LABELS, SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { sha256HexSync } from '../utils/sha256';
import { aoiSet, at, child, conditionsFor, datasetOf, rectRegion, recording, session, stimulusEdition } from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { buildZip } from './zipFixture';

/*
 * עורך ה-AOI (שלב 16) דרך הממשק המלא: תמונות סינתטיות שנבנות בקוד, ארכיון בזיכרון,
 * ואירועי מצביע מדומים (עכבר ומגע). jsdom אינו מודד רכיבים, ולכן משטח העבודה מקבל את
 * מידות ברירת המחדל (640 × 400) והתמונה מותאמת אליו; נקודות המסך מחושבות מאותה המרה.
 */

const encoder = new TextEncoder();

interface Slot {
  sequence: number;
  kind: ReferenceImageKind;
  file: string;
}

const SLOTS: Slot[] = [
  { sequence: 1, kind: 'cover', file: 'cover.png' },
  { sequence: 2, kind: 'spread', file: 'spread-01.png' },
  { sequence: 3, kind: 'spread', file: 'spread-02.png' },
];

function png(slot: Slot): Uint8Array {
  return buildSyntheticReferencePng({ kind: slot.kind, sequence: slot.sequence, hue: 200, linesOnRight: true, variant: 0 });
}

function zipFile(): File {
  const lines = ['order,kind,file,page_label', ...SLOTS.map((slot) => `${String(slot.sequence)},${slot.kind},${slot.file},`)];
  const zip = buildZip([
    { name: 'Book/index.csv', data: encoder.encode(`${lines.join('\r\n')}\r\n`) },
    ...SLOTS.map((slot) => ({ name: `Book/References/${slot.file}`, data: png(slot) })),
  ]);
  return new File([zip.bytes.slice()], 'synthetic-book.zip', { type: 'application/zip' });
}

const IMAGES: ReferenceImage[] = SLOTS.map((slot) => {
  const bytes = png(slot);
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
    pageLabel: null,
  };
});
const SPREAD = at(IMAGES, 2);

function libraryDataset(aoiSets: AoiSet[] = []): StudyDataset {
  const conditions = conditionsFor('S-1', 'A');
  const hebrew = conditions.find((condition) => condition.type === 'hebrew');
  return datasetOf({
    participants: [child('RL-C-001')],
    sessions: [session('S-1', 'RL-C-001')],
    conditions,
    recordings: [recording('R-1', 'S-1', hebrew?.id ?? null)],
    stimulusEditions: [stimulusEdition('ED-1', { storyId: hebrew?.storyId ?? null, editionCode: 'TEST-HE-1' })],
    referenceImages: IMAGES,
    aoiSets,
  });
}

const APPROVED_FIELDS = {
  status: 'approved',
  reviewedBy: 'RA-02',
  reviewedAt: '2026-12-12T10:00:00.000Z',
  approvedBy: 'RA-03',
  approvedAt: '2026-12-12T11:00:00.000Z',
} as const;

/** טקסט מימין ואיור משמאל, מאושרים (גרסה 1). */
function approvedV1(): AoiSet {
  return aoiSet('AOI-1', SPREAD, {
    ...APPROVED_FIELDS,
    regions: [rectRegion('R1', 'print', 52, 6, 92, 49, SPREAD), rectRegion('R2', 'illustration', 2, 4, 46, 32, SPREAD)],
  });
}

/** טיוטה: האיור נכנס לשטח הטקסט, והחפיפה טרם הוכרעה. */
function overlappingDraft(): AoiSet {
  return aoiSet('AOI-2', SPREAD, {
    versionNumber: 2,
    basedOnSetId: 'AOI-1',
    regions: [rectRegion('R1', 'print', 52, 6, 92, 49, SPREAD), rectRegion('R2', 'illustration', 2, 4, 60, 32, SPREAD)],
  });
}

const fetchSpy = vi.fn();
let downloads: { filename: string; text: Promise<string> }[] = [];
let pendingBlob: Blob | null = null;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
  downloads = [];
  pendingBlob = null;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    pendingBlob = blob;
    return 'blob:reading-lab-test';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (pendingBlob) downloads.push({ filename: this.download, text: pendingBlob.text() });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchSpy.mockReset();
});

function editionCard(): HTMLElement {
  return screen.getByRole('article', { name: /TEST-HE-1/ });
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog', { name: /^אזורי עניין \(AOI\)/ });
}

function canvas(): HTMLElement {
  return within(dialog()).getByTestId('aoi-canvas');
}

type User = ReturnType<typeof renderApp>['user'];

async function loadImagesAndOpen(user: User) {
  await user.upload(within(editionCard()).getByLabelText('בחירת קובץ ZIP'), zipFile());
  await within(editionCard()).findByText('נטענו בביקור זה: 3 מתוך 3');
  await user.click(within(editionCard()).getByRole('button', { name: /^אזורי עניין \(AOI\): כפולה 2/ }));
  await screen.findByRole('dialog', { name: /^אזורי עניין \(AOI\)/ });
}

async function openDemo(aoiSets: AoiSet[] = [], options: { loadImages?: boolean } = {}) {
  const view = renderApp({ route: '/stimuli', dataset: libraryDataset(aoiSets) });
  await screen.findByRole('article', { name: /TEST-HE-1/ });
  if (options.loadImages === false) {
    await view.user.click(within(editionCard()).getByRole('button', { name: /^אזורי עניין \(AOI\): כפולה 2/ }));
    await screen.findByRole('dialog', { name: /^אזורי עניין \(AOI\)/ });
  } else {
    await loadImagesAndOpen(view.user);
  }
  return view;
}

/** ההמרה של משטח העבודה ב-jsdom: מידות ברירת המחדל, התאמה למסך. */
const FIT: ViewTransform = fitTransform(640, 400, 96, 60);

function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Element, transform: ViewTransform, image: { x: number; y: number }, id = 1, pointerType = 'touch') {
  const screenPoint = imageToScreen(transform, image);
  fireEvent[type](target, { pointerId: id, pointerType, isPrimary: id === 1, button: 0, clientX: screenPoint.x, clientY: screenPoint.y });
}

function drag(transform: ViewTransform, from: { x: number; y: number }, to: { x: number; y: number }, pointerType = 'touch', target?: Element) {
  pointer('pointerDown', target ?? canvas(), transform, from, 1, pointerType);
  pointer('pointerMove', canvas(), transform, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 1, pointerType);
  pointer('pointerMove', canvas(), transform, to, 1, pointerType);
  pointer('pointerUp', canvas(), transform, to, 1, pointerType);
}

function regionCount(): string {
  return within(dialog()).getByRole('heading', { level: 3, name: /^האזורים/ }).textContent ?? '';
}

async function storedSets(view: { repository: { getDataset: () => Promise<StudyDataset | null> } }): Promise<AoiSet[]> {
  return (await view.repository.getDataset())?.aoiSets ?? [];
}

describe('drawing on a tablet (demo)', () => {
  it('draws rectangles by touch, at any zoom level, and saves exact image pixels only', async () => {
    const view = await openDemo();
    const editor = dialog();
    expect(within(editor).getByText('גרסה חדשה – טרם נשמרה')).toBeInTheDocument();
    await view.user.click(within(editor).getByRole('button', { name: 'שרטוט מלבן' }));
    await view.user.click(within(editor).getByRole('button', { name: 'טקסט הסיפור' }));
    drag(FIT, { x: 52, y: 6 }, { x: 92, y: 49 });
    expect(regionCount()).toBe('האזורים (1)');

    // הגדלה פי 1.25 סביב מרכז המשטח: אותן נקודות בתמונה נשמרות באותם פיקסלים.
    await view.user.click(within(editor).getByRole('button', { name: 'הגדלה' }));
    const zoomed = zoomAt(FIT, 1.25, { x: 320, y: 200 });
    await view.user.click(within(editor).getByRole('button', { name: 'איור' }));
    drag(zoomed, { x: 30.4, y: 8.6 }, { x: 46, y: 32 });
    expect(regionCount()).toBe('האזורים (2)');

    await view.user.click(within(editor).getByRole('button', { name: 'שמירת הגרסה כטיוטה' }));
    await within(editor).findByText('הגרסה נשמרה כטיוטה.');
    const [saved] = await storedSets(view);
    expect(saved?.status).toBe('draft');
    expect(saved?.imageSha256).toBe(SPREAD.sha256);
    expect([saved?.imageWidthPx, saved?.imageHeightPx]).toEqual([96, 60]);
    expect(saved?.regions.map((region) => [region.id, region.category, region.shape, region.points])).toEqual([
      ['R1', 'print', 'rectangle', [{ x: 52, y: 6 }, { x: 92, y: 49 }]],
      // נקודות שאינן שלמות נצמדות לפיקסל השלם הקרוב, ללא תלות בהגדלה.
      ['R2', 'illustration', 'rectangle', [{ x: 30, y: 9 }, { x: 46, y: 32 }]],
    ]);
    expect(saved?.regions[0]?.normalized).toEqual([{ x: 0.541666667, y: 0.1 }, { x: 0.958333333, y: 0.816666667 }]);
    expect(JSON.stringify(saved)).not.toMatch(/data:image|spread-02|synthetic-book/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('zooms with a two-finger pinch without drawing anything', async () => {
    const view = await openDemo();
    const editor = dialog();
    await view.user.click(within(editor).getByRole('button', { name: 'שרטוט מלבן' }));
    const zoomLabel = () => within(editor).getByTestId('aoi-zoom').textContent;
    const before = zoomLabel();
    pointer('pointerDown', canvas(), FIT, { x: 40, y: 30 }, 1);
    pointer('pointerDown', canvas(), FIT, { x: 50, y: 30 }, 2);
    pointer('pointerMove', canvas(), FIT, { x: 30, y: 30 }, 1);
    pointer('pointerMove', canvas(), FIT, { x: 60, y: 30 }, 2);
    pointer('pointerUp', canvas(), FIT, { x: 30, y: 30 }, 1);
    pointer('pointerUp', canvas(), FIT, { x: 60, y: 30 }, 2);
    expect(zoomLabel()).not.toBe(before);
    expect(regionCount()).toBe('האזורים (0)');
    await view.user.click(within(editor).getByRole('button', { name: 'התאמה למסך' }));
    expect(zoomLabel()).toBe(before);
  });

  it('draws a polygon by taps, undoes, redoes and deletes only after confirmation', async () => {
    const view = await openDemo();
    const editor = dialog();
    await view.user.click(within(editor).getByRole('button', { name: 'שרטוט מצולע' }));
    for (const point of [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 25, y: 40 }]) {
      pointer('pointerDown', canvas(), FIT, point);
      pointer('pointerUp', canvas(), FIT, point);
    }
    await view.user.click(within(editor).getByRole('button', { name: 'סגירת המצולע' }));
    expect(regionCount()).toBe('האזורים (1)');
    await view.user.click(within(editor).getByRole('button', { name: /^ביטול הפעולה האחרונה/ }));
    expect(regionCount()).toBe('האזורים (0)');
    await view.user.click(within(editor).getByRole('button', { name: /^ביצוע מחדש/ }));
    expect(regionCount()).toBe('האזורים (1)');

    await view.user.click(within(editor).getByRole('button', { name: 'מחיקת האזור הנבחר' }));
    const confirm = await screen.findByRole('dialog', { name: 'מחיקת האזור R1' });
    await view.user.click(within(confirm).getByRole('button', { name: 'ביטול' }));
    expect(regionCount()).toBe('האזורים (1)');
    await view.user.click(within(editor).getByRole('button', { name: 'מחיקת האזור הנבחר' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'מחיקת האזור R1' })).getByRole('button', { name: 'מחיקת האזור' }));
    expect(regionCount()).toBe('האזורים (0)');
  });
});

describe('editing, overlaps and versions (demo)', () => {
  it('resizes a rectangle by its corner handle and moves it, then saves the draft', async () => {
    const draft = aoiSet('AOI-1', SPREAD, { regions: [rectRegion('R1', 'print', 50, 10, 80, 40, SPREAD)] });
    const view = await openDemo([draft]);
    const editor = dialog();
    await view.user.click(within(within(editor).getByRole('list', { name: 'האזורים' })).getByRole('button', { name: /R1/ }));
    const handle = canvas().querySelector('[data-handle="corner:2"]');
    if (handle === null) throw new Error('no corner handle');
    drag(FIT, { x: 80, y: 40 }, { x: 90, y: 50 }, 'mouse', handle);
    const region = canvas().querySelector('[data-region-id="R1"]');
    if (region === null) throw new Error('no region');
    drag(FIT, { x: 60, y: 20 }, { x: 58, y: 21 }, 'mouse', region);
    await view.user.click(within(editor).getByRole('button', { name: 'שמירת הטיוטה' }));
    await within(editor).findByText('הטיוטה נשמרה.');
    const [saved] = await storedSets(view);
    expect(saved?.regions[0]?.points).toEqual([{ x: 48, y: 11 }, { x: 88, y: 51 }]);
  });

  it('requires an explicit resolution of overlapping categories before review and approval', async () => {
    const v1 = approvedV1();
    const view = await openDemo([v1, overlappingDraft()]);
    const editor = dialog();
    expect(within(editor).getByText('חפיפה אחת בין קטגוריות שונות ממתינה להכרעה.')).toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: 'סימון כנבדקת' })).toBeDisabled();

    await view.user.click(within(editor).getByRole('radio', { name: 'R1 – טקסט הסיפור' }));
    await view.user.click(within(editor).getByRole('button', { name: 'שמירת הטיוטה' }));
    await within(editor).findByText('הטיוטה נשמרה.');
    await view.user.click(within(editor).getByRole('button', { name: 'סימון כנבדקת' }));
    await within(editor).findByText('הגרסה סומנה כנבדקת וממתינה לאישור.');
    await view.user.click(within(editor).getByRole('button', { name: 'אישור הגרסה' }));
    const confirm = await screen.findByRole('dialog', { name: 'אישור גרסה 2' });
    await view.user.click(within(confirm).getByRole('button', { name: 'אישור הגרסה' }));
    await within(editor).findByText('הגרסה אושרה. היא אינה משתנה עוד.');

    const sets = await storedSets(view);
    const second = sets.find((set) => set.id === 'AOI-2');
    const first = sets.find((set) => set.id === 'AOI-1');
    expect(second?.status).toBe('approved');
    expect(second?.resolutions).toEqual([{ regionA: 'R1', regionB: 'R2', winner: 'R1' }]);
    expect(second?.reviewedBy).toBe('RA-01');
    expect(second?.approvedBy).toBe('RA-01');
    // הגרסה הקודמת הוחלפה ונשמרה כפי שהייתה.
    expect(first?.status).toBe('superseded');
    expect(first?.supersededBySetId).toBe('AOI-2');
    expect(first?.regions).toEqual(v1.regions);
    expect(first?.geometrySha256).toBe(v1.geometrySha256);
    // גרסה מאושרת מוצגת לקריאה בלבד.
    expect(within(editor).queryByRole('button', { name: 'שמירת הטיוטה' })).not.toBeInTheDocument();
    expect(within(editor).getByText('גרסה מאושרת אינה משתנה. שינוי נעשה בגרסה חדשה על בסיסה.')).toBeInTheDocument();
  });

  it('starts a new version from an approved one and never changes the approved geometry', async () => {
    const v1 = approvedV1();
    const view = await openDemo([v1]);
    const editor = dialog();
    expect(within(editor).queryByRole('button', { name: 'מחיקת האזור הנבחר' })).toBeDisabled();
    await view.user.click(within(editor).getByRole('button', { name: 'גרסה חדשה על בסיס זו' }));
    expect(within(editor).getByText('גרסה חדשה על בסיס גרסה 1 – טרם נשמרה')).toBeInTheDocument();
    await view.user.click(within(within(editor).getByRole('list', { name: 'האזורים' })).getByRole('button', { name: /R2/ }));
    await view.user.click(within(editor).getByRole('button', { name: 'מחיקת האזור הנבחר' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'מחיקת האזור R2' })).getByRole('button', { name: 'מחיקת האזור' }));
    await view.user.click(within(editor).getByRole('button', { name: 'שמירת הגרסה כטיוטה' }));
    await within(editor).findByText('הגרסה נשמרה כטיוטה.');
    const sets = await storedSets(view);
    expect(sets.map((set) => [set.versionNumber, set.status, set.basedOnSetId, set.regions.map((region) => region.id)])).toEqual([
      [1, 'approved', null, ['R1', 'R2']],
      [2, 'draft', 'AOI-1', ['R1']],
    ]);
    expect(sets[0]).toEqual(v1);
  });

  it('refuses to edit or classify with a version drawn on another image', async () => {
    const wrong = aoiSet('AOI-1', SPREAD, { imageSha256: 'f'.repeat(64) });
    await openDemo([wrong]);
    const editor = dialog();
    expect(within(editor).getByText(/ההגדרות אינן תואמות את גרסת התמונה/)).toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'שמירת הטיוטה' })).not.toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'סימון כנבדקת' })).not.toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: 'שרטוט מלבן' })).toBeDisabled();
  });

  it('checks a point against the exact boundary rule', async () => {
    const view = await openDemo([approvedV1()]);
    const editor = dialog();
    await view.user.type(within(editor).getByLabelText('x (פיקסלים)'), '52');
    await view.user.type(within(editor).getByLabelText('y (פיקסלים)'), '6');
    expect(within(editor).getByText(/בתוך אזור: טקסט הסיפור/)).toBeInTheDocument();
    await view.user.clear(within(editor).getByLabelText('x (פיקסלים)'));
    await view.user.type(within(editor).getByLabelText('x (פיקסלים)'), '92');
    expect(within(editor).getByText(/מחוץ לכל אזור/)).toBeInTheDocument();
  });

  it('shows the editor read only until the images are chosen on the device', async () => {
    await openDemo([overlappingDraft()], { loadImages: false });
    expect(within(dialog()).getByText(/יש לבחור את תמונות המהדורה במכשיר/)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'שמירת הטיוטה' })).not.toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'שרטוט מלבן' })).toBeDisabled();
  });
});

describe('JSON geometry files (demo)', () => {
  it('downloads a saved version and opens a file as a new unsaved draft only', async () => {
    const v1 = approvedV1();
    const view = await openDemo([v1]);
    const editor = dialog();
    await view.user.click(within(editor).getByRole('button', { name: 'הורדת הגרסה כקובץ JSON' }));
    expect(downloads.map((entry) => entry.filename)).toEqual([`AOI_${SPREAD.sha256.slice(0, 12)}_v1.json`]);
    const text = await downloads[0]?.text;
    expect(text).toBe(buildAoiGeometryFile(v1).content);

    const file = new File([buildAoiGeometryFile(v1).content], 'AOI.json', { type: 'application/json' });
    await view.user.upload(within(editor).getByLabelText('בחירת קובץ JSON מהמכשיר'), file);
    await view.user.click(await within(editor).findByRole('button', { name: 'פתיחה כטיוטה חדשה (טרם נשמרה)' }));
    // הקובץ נפתח כגרסה חדשה שטרם נשמרה; דבר אינו נשמר בלי פעולה מפורשת.
    expect(within(editor).getByText('גרסה חדשה – טרם נשמרה')).toBeInTheDocument();
    expect(regionCount()).toBe('האזורים (2)');
    expect(await storedSets(view)).toEqual([v1]);
  });

  it('rejects a file of another image', async () => {
    const view = await openDemo([approvedV1()]);
    const other = { ...approvedV1(), imageSha256: 'e'.repeat(64) };
    const file = new File([buildAoiGeometryFile(other).content], 'AOI.json', { type: 'application/json' });
    await view.user.upload(within(dialog()).getByLabelText('בחירת קובץ JSON מהמכשיר'), file);
    expect(await within(dialog()).findByText(AOI_FILE_ERROR_LABELS.image_hash_mismatch)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'פתיחה כטיוטה חדשה (טרם נשמרה)' })).not.toBeInTheDocument();
  });
});

describe('the AOI editor in the database workspace', () => {
  async function openAs(role: 'viewer' | 'researcher' | 'admin', aoiSets: AoiSet[] = [approvedV1(), overlappingDraft()]) {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/stimuli', dataset: () => libraryDataset(aoiSets) });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('article', { name: /TEST-HE-1/ });
    await loadImagesAndOpen(view.user);
    return view;
  }

  it('lets a viewer look and check points, without editing, importing or exporting', async () => {
    await openAs('viewer');
    const editor = dialog();
    expect(within(editor).getByText('צפייה בלבד: עריכה זמינה לחוקרים במחקר פעיל.')).toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'שמירת הטיוטה' })).not.toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'סימון כנבדקת' })).not.toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: 'שרטוט מלבן' })).toBeDisabled();
    expect(within(editor).queryByRole('button', { name: 'הורדת הגרסה כקובץ JSON' })).not.toBeInTheDocument();
    expect(within(editor).queryByLabelText('בחירת קובץ JSON מהמכשיר')).not.toBeInTheDocument();
  });

  it('lets a researcher import a file but not download one, and not archive', async () => {
    await openAs('researcher', [approvedV1()]);
    const editor = dialog();
    expect(within(editor).getByLabelText('בחירת קובץ JSON מהמכשיר')).toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'הורדת הגרסה כקובץ JSON' })).not.toBeInTheDocument();
    expect(within(editor).getByText(/ייצוא קבצים זמין בשלב זה בסביבת ההדגמה בלבד/)).toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
  });

  it('keeps the draft when another researcher saved the same version first', async () => {
    const view = await openAs('researcher');
    const editor = dialog();
    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.snapshot();
    const stored = snapshot.dataset.aoiSets.find((set) => set.id === 'AOI-2');
    if (stored === undefined) throw new Error('no draft');
    await database.saveAsOtherResearcher([
      { kind: 'update', entity: 'aoiSet', expectedVersion: snapshot.versions['AOI-2'] ?? 0, record: { ...stored, resolutions: [{ regionA: 'R1', regionB: 'R2', winner: 'R2' }] } },
    ]);
    await view.user.click(within(editor).getByRole('radio', { name: 'R1 – טקסט הסיפור' }));
    await view.user.click(within(editor).getByRole('button', { name: 'שמירת הטיוטה' }));
    expect(await within(editor).findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    expect(within(editor).getByRole('radio', { name: 'R1 – טקסט הסיפור' })).toBeChecked();
    const after = (await database.store.getDataset())?.aoiSets.find((set) => set.id === 'AOI-2');
    expect(after?.resolutions).toEqual([{ regionA: 'R1', regionB: 'R2', winner: 'R2' }]);
  });

  it('lets an administrator archive an open draft after confirmation, keeping it', async () => {
    const view = await openAs('admin');
    const editor = dialog();
    await view.user.click(within(editor).getByRole('button', { name: 'העברה לארכיון' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'העברת גרסה 2 לארכיון' })).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      const draft = (await view.databaseOf(STUDY_A.id).store.getDataset())?.aoiSets.find((set) => set.id === 'AOI-2');
      expect(draft?.archivedOn).not.toBeNull();
    });
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.aoiSets).toHaveLength(2);
  });
});
