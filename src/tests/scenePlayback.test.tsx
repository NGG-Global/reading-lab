import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recording, StudyDataset } from '../models';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { at, child, conditionsFor, datasetOf, recording, session, verifiedAs } from './fixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  STUDY_B,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';

/*
 * שלב 15: וידאו סצנה מתיקיית ייצוא שנבחרה במכשיר, משויך לקטע לפי מזהה ההקלטה שב-info.json.
 * תיקיות הייצוא, קובצי ה-info.json והווידאו כאן סינתטיים ובזיכרון בלבד; המזהים סינתטיים
 * בעליל, ואין שום פנייה לרשת – גם לא ל-Pupil Cloud.
 */
const ID_Z = '00000000-0000-4000-8000-00000000002a';
const ID_Y = '00000000-0000-4000-8000-00000000002b';
const ID_B = '00000000-0000-4000-8000-00000000002c';
const ID_STUDY_B = '00000000-0000-4000-8000-0000000000b1';
const NS = 1_000_000_000;

function queueDataset(): StudyDataset {
  const conditions012 = conditionsFor('S-12', 'B');
  return datasetOf({
    participants: [child('RL-C-027', { code: '027' }), child('RL-C-012', { code: '012A' })],
    sessions: [
      session('S-27', 'RL-C-027', { experimentDate: '2026-12-15' }),
      session('S-12', 'RL-C-012', { experimentDate: '2026-12-10' }),
    ],
    conditions: [...conditionsFor('S-27', 'A'), ...conditions012],
    recordings: [
      recording('R-Z', 'S-27', null, { pupilCloudId: ID_Z, recordedAt: '2026-12-15T08:00:00Z', durationSeconds: 40 }),
      recording('R-Y', 'S-27', null, { pupilCloudId: ID_Y, recordedAt: '2026-12-15T08:05:00Z', durationSeconds: 300 }),
      recording('R-X', 'S-27', null, { pupilCloudId: null, recordedAt: '2026-12-15T08:20:00Z', durationSeconds: 80 }),
      recording('R-B', 'S-27', null, { pupilCloudId: ID_B, recordedAt: '2026-12-15T08:30:00Z', durationSeconds: 240 }),
      recording('R-12', 'S-12', null, {
        ...verifiedAs(at(conditions012.filter((condition) => condition.type === 'hebrew'), 0)),
        recordedAt: '2026-12-10T08:00:00Z',
      }),
    ],
  });
}

function studyBDataset(): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-501', { code: '501' })],
    sessions: [session('S-501', 'RL-C-501', { experimentDate: '2026-12-16' })],
    conditions: conditionsFor('S-501', 'A'),
    recordings: [
      recording('R-501', 'S-501', null, { pupilCloudId: ID_STUDY_B, recordedAt: '2026-12-16T08:00:00Z', durationSeconds: 60 }),
    ],
  });
}

const createdUrls: string[] = [];
const revokedUrls: string[] = [];
const createdFiles: unknown[] = [];
const fetchSpy = vi.fn();
const xhrOpen = vi.fn();
let playCalls = 0;
let pauseCalls = 0;

beforeEach(() => {
  createdUrls.length = 0;
  revokedUrls.length = 0;
  createdFiles.length = 0;
  playCalls = 0;
  pauseCalls = 0;
  URL.createObjectURL = vi.fn((file: Blob | MediaSource) => {
    createdFiles.push(file);
    const url = `blob:reading-lab-test/${String(createdUrls.length + 1)}`;
    createdUrls.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revokedUrls.push(url);
  });
  // jsdom אינו מנגן מדיה: ההפעלה וההשהיה מדומות, כולל המאפיין `paused`.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    playCalls += 1;
    Object.defineProperty(this, 'paused', { configurable: true, value: false });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    pauseCalls += 1;
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  });
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(xhrOpen);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchSpy.mockReset();
  xhrOpen.mockReset();
});

const SCENE = (prefix: string) => `${prefix}_1765785600000000000-1765785640000000000.mp4`;

function exportFile(path: string, content: string, type: string): File {
  const file = new File([content], path.split('/').pop() ?? path, { type });
  Object.defineProperty(file, 'webkitRelativePath', { configurable: true, value: path });
  return file;
}

function infoJson(id: string, durationSeconds: number): string {
  return JSON.stringify({
    recording_id: id,
    duration: durationSeconds * NS,
    wearer_name: 'PRIVATE-WEARER',
    template_data: { answer: 'PRIVATE-TEMPLATE' },
  });
}

/** תיקיית הקלטה כמו בהורדת "Timeseries Data + Scene Video": info.json ווידאו סצנה. */
function recordingFolder(folder: string, id: string, durationSeconds: number, videoNames = [SCENE('a1b2c3d4')]) {
  return [
    exportFile(`pupil-export/${folder}/info.json`, infoJson(id, durationSeconds), 'application/json'),
    ...videoNames.map((name) => exportFile(`pupil-export/${folder}/${name}`, `synthetic scene video ${folder}`, 'video/mp4')),
  ];
}

function standardExport(): File[] {
  return [
    ...recordingFolder('PRIVATE-NAME-027-z', ID_Z, 40),
    ...recordingFolder('PRIVATE-NAME-027-y', ID_Y, 300),
    ...recordingFolder('other-project', '00000000-0000-4000-8000-00000000ffff', 50),
  ];
}

interface View {
  user: ReturnType<typeof renderApp>['user'];
}

function folderInput(): HTMLElement {
  return screen.getByLabelText(/בחירת תיקיית ייצוא|בחירת תיקייה אחרת/);
}

async function chooseExport(view: View, files: File[]) {
  await view.user.upload(folderInput(), files);
  await screen.findByText(/נקראו \d+ תיקיות הקלטה|לא נמצאו בתיקייה/);
}

function batchCard(): HTMLElement {
  return screen.getByRole('region', { name: 'וידאו הסצנה מתיקיית ייצוא' });
}

function reviewHeading(): string {
  return screen.getByRole('heading', { level: 3, name: /נבדק .* · מפגש/ }).textContent;
}

function queueList(): HTMLElement {
  return screen.getByRole('region', { name: 'רשימת הקטעים בתצוגה' });
}

function videoElement(): HTMLVideoElement {
  const video = document.querySelector('video');
  if (!video) throw new Error('No video element');
  return video;
}

function loadMetadata(durationSeconds: number): HTMLVideoElement {
  const video = videoElement();
  Object.defineProperty(video, 'duration', { configurable: true, value: durationSeconds });
  fireEvent.loadedMetadata(video);
  return video;
}

function stage(): HTMLElement {
  return screen.getByRole('group', { name: /נגן הווידאו של/ });
}

async function classifyAs(view: View, edition: string) {
  await view.user.click(screen.getByRole('radio', { name: /סווגה ואומתה/ }));
  await view.user.click(screen.getByRole('radio', { name: edition }));
}

async function stored(repository: { getDataset: () => Promise<StudyDataset | null> }, id: string): Promise<Recording | undefined> {
  return (await repository.getDataset())?.recordings.find((entry) => entry.id === id);
}

async function openDemoQueue(dataset = queueDataset()) {
  const view = renderApp({ route: '/recordings', dataset });
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await view.user.click(await screen.findByRole('tab', { name: /ממתינות לסיווג/ }));
  await screen.findByRole('region', { name: 'רשימת הקטעים בתצוגה' });
  return view;
}

async function signIn(view: View) {
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
}

async function openRecordingsQueue(view: View) {
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await view.user.click(await screen.findByRole('tab', { name: /ממתינות לסיווג/ }));
  await screen.findByRole('region', { name: 'רשימת הקטעים בתצוגה' });
}

async function openDatabaseQueue(role: 'viewer' | 'researcher' | 'admin', auth = new FakeAuthRepository()) {
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/recordings', dataset: queueDataset });
  await signIn(view);
  await openRecordingsQueue(view);
  return view;
}

function noNetwork() {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrOpen).not.toHaveBeenCalled();
}

describe('scene video from an export folder (demo)', () => {
  it('associates each clip with the video whose info.json names it, and moves on with save and next', async () => {
    const view = await openDemoQueue();
    const files = standardExport();
    await chooseExport(view, files);

    expect(within(batchCard()).getByText(/נקראו 3 תיקיות הקלטה\. נמצא וידאו ל-2 קטעים במחקר, מהם 2 בתצוגה/)).toBeInTheDocument();
    expect(within(batchCard()).getByText(/1 תיקיות של הקלטות שאינן בין ההקלטות הפעילות של מחקר זה/)).toBeInTheDocument();
    // שמות התיקיות (שכוללים את שם ההקלטה) ושדות ה-info.json האחרים אינם מוצגים.
    expect(document.body.textContent).not.toMatch(/PRIVATE|pupil-export|other-project/);
    const marked = within(queueList())
      .getAllByRole('button')
      .filter((button) => within(button).queryByText('וידאו מאומת זמין'))
      .map((button) => within(button).getByText(/^R-/).textContent);
    expect(marked).toEqual(['R-Z', 'R-Y']);

    // הקטע הראשון נטען עם הקובץ מתיקייתו, והשיוך מאומת בלי סימון ידני.
    expect(createdFiles).toEqual([files[1]]);
    expect(videoElement().getAttribute('src')).toBe(createdUrls[0]);
    loadMetadata(40.2);
    expect(within(stage()).getByText('מוצג כעת: נבדק 027 · מפגש 1, קטע 1 מתוך 4')).toBeInTheDocument();
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /אישרתי שהווידאו שנבחר/ })).not.toBeInTheDocument();

    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 4');
    });
    // הקטע הבא נטען עם הווידאו שלו, והכתובת של הקודם שוחררה.
    expect(createdFiles).toEqual([files[1], files[3]]);
    expect(revokedUrls).toEqual([createdUrls[0]]);
    expect(within(stage()).getByText('מוצג כעת: נבדק 027 · מפגש 1, קטע 2 מתוך 4')).toBeInTheDocument();

    // קטע בלי מזהה Pupil Cloud אינו מקבל וידאו מהתיקייה.
    await view.user.click(screen.getByRole('button', { name: 'הבאה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 3 מתוך 4');
    expect(document.querySelector('video')).toBeNull();
    expect(screen.getByText(/לקטע זה לא נשמר מזהה Pupil Cloud/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'הבאה' }));
    expect(screen.getByText(/בתיקייה שנבחרה אין וידאו סצנה שקובץ ה-info.json שלו מצביע על קטע זה/)).toBeInTheDocument();

    expect(revokedUrls).toEqual(createdUrls);
    const saved = JSON.stringify(await view.repository.getDataset());
    expect(saved).not.toMatch(/PRIVATE|pupil-export|blob:|synthetic scene video|a1b2c3d4_/);
    expect(await stored(view.repository, 'R-Z')).toMatchObject({ classificationStatus: 'verified', conditionId: 'S-27:english' });
    noNetwork();
  });

  it('asks for a manual confirmation when a duration does not agree, and blocks the save until then', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, recordingFolder('z', ID_Z, 300));
    expect(screen.getByRole('alert')).toHaveTextContent('המשך הרשום בקובץ info.json שונה ממשך ההקלטה שתועד');
    expect(within(stage()).getByText('השיוך טרם אושר')).toBeInTheDocument();
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeDisabled();
    await view.user.click(screen.getByRole('checkbox', { name: /אישרתי שהווידאו שנבחר הוא של ההקלטה R-Z/ }));
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeEnabled();
  });

  it('downgrades a verified association when the video itself is of a different length', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, recordingFolder('z', ID_Z, 40));
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    loadMetadata(300);
    expect(screen.getByRole('alert')).toHaveTextContent('משך הווידאו שונה ממשך ההקלטה שתועד');
    expect(within(stage()).getByText('השיוך טרם אושר')).toBeInTheDocument();
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeDisabled();
  });

  it('lets the reviewer choose among several section videos of one recording', async () => {
    const view = await openDemoQueue();
    const files = recordingFolder('z', ID_Z, 40, [SCENE('aa11'), SCENE('bb22')]);
    await chooseExport(view, files);
    expect(document.querySelector('video')).toBeNull();
    const select = screen.getByLabelText('וידאו המקטע מתיקיית הייצוא');
    await view.user.selectOptions(select, SCENE('bb22'));
    expect(createdFiles).toEqual([files[2]]);
    loadMetadata(40);
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
  });

  it('never codes against a hand-picked file without confirmation, and can return to the verified video', async () => {
    const view = await openDemoQueue();
    const files = recordingFolder('z', ID_Z, 40);
    await chooseExport(view, files);
    loadMetadata(40);
    await view.user.upload(
      screen.getByLabelText('החלפת קובץ הווידאו'),
      new File(['synthetic other video'], 'synthetic-other.mp4', { type: 'video/mp4' }),
    );
    expect(within(stage()).getByText('השיוך טרם אושר')).toBeInTheDocument();
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeDisabled();
    expect(revokedUrls).toEqual([createdUrls[0]]);

    await view.user.click(screen.getByRole('button', { name: 'טעינת הווידאו מתיקיית הייצוא' }));
    expect(createdFiles.at(-1)).toBe(files[1]);
    loadMetadata(40);
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeEnabled();
  });

  it('seeks by slider, five seconds, frames and keys, shows milliseconds, and changes speed', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, recordingFolder('z', ID_Z, 40));
    const video = loadMetadata(40);

    await view.user.click(screen.getByRole('button', { name: 'פריים קדימה' }));
    expect(video.currentTime).toBeCloseTo(1 / 30, 6);
    expect(screen.getByLabelText('זמן הנגן באלפיות שנייה')).toHaveTextContent('33 ms');
    expect(screen.getByRole('timer', { name: 'הזמן בנגן' })).toHaveTextContent('00:00.033 / 00:40.000');
    await view.user.click(screen.getByRole('button', { name: 'פריים אחורה' }));
    expect(video.currentTime).toBe(0);
    await view.user.click(screen.getByRole('button', { name: 'פריים אחורה' }));
    expect(video.currentTime).toBe(0);

    fireEvent.change(screen.getByRole('slider', { name: 'מיקום בווידאו' }), { target: { value: '12.345' } });
    expect(video.currentTime).toBe(12.345);
    expect(screen.getByLabelText('זמן הנגן באלפיות שנייה')).toHaveTextContent('12,345 ms');
    await view.user.click(screen.getByRole('button', { name: '5 שניות קדימה' }));
    expect(video.currentTime).toBeCloseTo(17.345, 6);

    // קיצורי מקלדת לפי מיקום המקש, כך שהם פועלים גם בפריסה העברית.
    fireEvent.keyDown(stage(), { code: 'KeyJ', key: 'ח' });
    expect(video.currentTime).toBeCloseTo(12.345, 6);
    fireEvent.keyDown(stage(), { code: 'Period', key: 'ץ' });
    expect(video.currentTime).toBeCloseTo(12.345 + 1 / 30, 6);
    fireEvent.keyDown(stage(), { code: 'KeyK', key: 'ל' });
    expect(playCalls).toBe(1);
    // צעד פריים בזמן ניגון משהה קודם.
    fireEvent.keyDown(stage(), { code: 'Comma', key: 'ת' });
    expect(pauseCalls).toBe(1);
    fireEvent.keyDown(stage(), { code: 'KeyL', key: 'ך' });
    expect(video.currentTime).toBeCloseTo(17.345, 6);
    fireEvent.keyDown(stage(), { code: 'KeyL', key: 'ך', ctrlKey: true });
    expect(video.currentTime).toBeCloseTo(17.345, 6);

    await view.user.selectOptions(screen.getByLabelText('מהירות'), '0.25');
    expect(video.playbackRate).toBe(0.25);
    noNetwork();
  });

  it('plays full screen with the clip label and its controls, and leaves full screen with the clip', async () => {
    let current: Element | null = null;
    const enabled = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenEnabled');
    const element = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
    const originalRequest = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'requestFullscreen');
    const originalExit = Object.getOwnPropertyDescriptor(Document.prototype, 'exitFullscreen');
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current });
    const request = vi.fn((target: HTMLElement) => {
      current = target;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value(this: HTMLElement) {
        return request(this);
      },
    });
    const exit = vi.fn(() => {
      current = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    document.exitFullscreen = exit;
    try {
      const view = await openDemoQueue();
      await chooseExport(view, recordingFolder('z', ID_Z, 40));
      loadMetadata(40);
      await view.user.click(screen.getByRole('button', { name: 'מסך מלא' }));
      expect(current).toBe(stage());
      expect(within(stage()).getByText('מוצג כעת: נבדק 027 · מפגש 1, קטע 1 מתוך 4')).toBeInTheDocument();
      expect(within(stage()).getByRole('button', { name: 'הפעלה' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'יציאה ממסך מלא' })).toBeInTheDocument();
      await view.user.click(screen.getByRole('button', { name: 'יציאה ממסך מלא' }));
      expect(current).toBeNull();

      await view.user.click(screen.getByRole('button', { name: 'מסך מלא' }));
      await view.user.click(screen.getByRole('button', { name: 'דילוג ללא שמירה' }));
      // המעבר לקטע אחר יוצא ממסך מלא, כך שווידאו של קטע קודם לא נשאר על המסך.
      expect(current).toBeNull();
      expect(exit).toHaveBeenCalledTimes(2);
    } finally {
      delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled;
      delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
      if (enabled) Object.defineProperty(Document.prototype, 'fullscreenEnabled', enabled);
      if (element) Object.defineProperty(Document.prototype, 'fullscreenElement', element);
      if (originalRequest) Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalRequest);
      else delete (HTMLElement.prototype as Partial<HTMLElement>).requestFullscreen;
      delete (document as Partial<Document>).exitFullscreen;
      if (originalExit) Object.defineProperty(Document.prototype, 'exitFullscreen', originalExit);
    }
  });

  it('pins the player above the forms while scrolling', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, recordingFolder('z', ID_Z, 40));
    const pin = screen.getByRole('button', { name: 'הצמדת הנגן' });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await view.user.click(pin);
    expect(screen.getByRole('button', { name: 'ביטול ההצמדה' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'צפייה בווידאו מקומי' })).toHaveClass('sticky');
  });

  it('captures the paused time of a verified video for the H3 observation, and gives the next clip its own video', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, [...recordingFolder('z', ID_Z, 40), ...recordingFolder('y', ID_Y, 300)]);
    loadMetadata(40);
    await classifyAs(view, 'הספר בכתב המומצא');
    await view.user.click(screen.getByRole('button', { name: 'שמירה והמשך לתצפית הדפדוף' }));
    await screen.findByText(/הסיווג נשמר\. הקטע סווג לתנאי הכתב המומצא/);
    const panel = screen.getByRole('region', { name: 'תצפית הדפדוף הראשון בספר הכתב המומצא (H3)' });
    // הווידאו נשאר טעון אחרי השמירה, באותו קטע.
    expect(createdFiles).toHaveLength(1);
    fireEvent.change(screen.getByRole('slider', { name: 'מיקום בווידאו' }), { target: { value: '12.5' } });
    await view.user.click(within(panel).getByRole('button', { name: 'קליטת הזמן מהנגן המושהה' }));
    expect(within(panel).getByRole('textbox', { name: 'זמן הפעולה בווידאו (לא חובה)' })).toHaveValue('0:12.500');

    await view.user.click(screen.getByRole('button', { name: 'מעבר לקטע הבא' }));
    expect(screen.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'יציאה ללא שמירה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 4');
    expect(within(stage()).getByText('מוצג כעת: נבדק 027 · מפגש 1, קטע 2 מתוך 4')).toBeInTheDocument();
  });

  it('changes nothing when the folder picker is cancelled, and drops a reading that was cancelled', async () => {
    const view = await openDemoQueue();
    const input = folderInput();
    Object.defineProperty(input, 'files', { configurable: true, value: [] });
    fireEvent.change(input);
    expect(within(batchCard()).queryByRole('status')).not.toBeInTheDocument();

    let release = (_buffer: ArrayBuffer) => undefined as void;
    const slow = exportFile('pupil-export/z/info.json', infoJson(ID_Z, 40), 'application/json');
    Object.defineProperty(slow, 'arrayBuffer', {
      configurable: true,
      value: () =>
        new Promise<ArrayBuffer>((resolve) => {
          release = resolve;
        }),
    });
    const video = exportFile(`pupil-export/z/${SCENE('aa')}`, 'synthetic scene video', 'video/mp4');
    await view.user.upload(folderInput(), [slow, video]);
    expect(within(batchCard()).getByRole('status')).toHaveTextContent('קורא את קובצי info.json');
    await view.user.click(within(batchCard()).getByRole('button', { name: 'הסרת התיקייה מהזיכרון' }));
    await act(async () => {
      release(new TextEncoder().encode(infoJson(ID_Z, 40)).buffer);
      await Promise.resolve();
    });
    expect(within(batchCard()).queryByText(/נקראו/)).not.toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
    expect(createdUrls).toEqual([]);
  });

  it('removes the folder from memory on request and releases the playing video', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, recordingFolder('z', ID_Z, 40));
    expect(document.querySelector('video')).not.toBeNull();
    await view.user.click(within(batchCard()).getByRole('button', { name: 'הסרת התיקייה מהזיכרון' }));
    expect(document.querySelector('video')).toBeNull();
    expect(revokedUrls).toEqual(createdUrls);
    expect(within(queueList()).queryByText('וידאו מאומת זמין')).not.toBeInTheDocument();
  });

  it('reports a folder without anything it can use', async () => {
    const view = await openDemoQueue();
    await chooseExport(view, [
      exportFile('native/Neon Scene Camera v1 ps1.mp4', 'synthetic', 'video/mp4'),
      exportFile('native/Neon Sensor Module v1 ps1.mp4', 'synthetic', 'video/mp4'),
    ]);
    expect(within(batchCard()).getByText(/לא נמצאו בתיקייה קובצי info.json או וידאו סצנה בשם המתועד/)).toBeInTheDocument();
    expect(within(batchCard()).getByText(/2 קובצי MP4 בשם שאינו השם המתועד/)).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
  });
});

describe('scene video from an export folder (shared database)', () => {
  it('offers watching a linked clip in Pupil Cloud, by a plain link and without any request', async () => {
    await openDatabaseQueue('researcher');
    const link = screen.getByRole('link', { name: /צפייה ב-Pupil Cloud/ });
    expect(link).toHaveAttribute('href', 'https://cloud.pupil-labs.com/');
    expect(screen.getByText(/לאיתור ההקלטה/).textContent).toContain('027');
    noNetwork();
  });

  it('lets a viewer watch the verified video, without saving anything', async () => {
    const view = await openDatabaseQueue('viewer');
    await chooseExport(view, standardExport());
    loadMetadata(40);
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'שמירה ומעבר לבאה' })).not.toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'הפעלה' }));
    expect(playCalls).toBe(1);
    expect(view.repositories[0]?.savedBatches).toEqual([]);
    noNetwork();
  });

  it('keeps the verified video and the draft when the network fails during a save', async () => {
    const view = await openDatabaseQueue('researcher');
    await chooseExport(view, standardExport());
    loadMetadata(40);
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    repository.nextSaveFailure = 'network';
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.network)).toBeInTheDocument();
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 4');
    expect(videoElement().getAttribute('src')).toBe(createdUrls[0]);
    expect(within(stage()).getByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    expect(revokedUrls).toEqual([]);

    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 4');
    });
    expect(within(stage()).getByText('מוצג כעת: נבדק 027 · מפגש 1, קטע 2 מתוך 4')).toBeInTheDocument();
    noNetwork();
  });

  it('forgets the folder and releases the video on sign-out, and shows nothing of it to the next user', async () => {
    const auth = new FakeAuthRepository();
    const view = await openDatabaseQueue('researcher', auth);
    await chooseExport(view, standardExport());
    expect(document.querySelector('video')).not.toBeNull();

    const [header] = screen.getAllByRole('banner');
    if (!header) throw new Error('No header');
    await view.user.click(within(header).getByRole('button', { name: 'יציאה' }));
    await screen.findByRole('form', { name: 'כניסה למערכת' });
    expect(revokedUrls).toEqual(createdUrls);
    expect(document.querySelector('video')).toBeNull();

    await signIn(view);
    await openRecordingsQueue(view);
    expect(within(batchCard()).getByLabelText('בחירת תיקיית ייצוא')).toBeInTheDocument();
    expect(within(batchCard()).queryByText(/נקראו/)).not.toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
    expect(within(queueList()).queryByText('וידאו מאומת זמין')).not.toBeInTheDocument();
  });

  it('forgets the folder when the session expires', async () => {
    const view = await openDatabaseQueue('researcher');
    await chooseExport(view, standardExport());
    act(() => {
      view.auth.endSessionExternally();
    });
    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('פג תוקף ההתחברות');
    expect(document.querySelector('video')).toBeNull();
    expect(revokedUrls).toEqual(createdUrls);
    expect(view.repositories[0]?.isDisposed).toBe(true);
  });

  it('never plays a recording of another study, and forgets the folder when the study changes', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A), membershipIn(STUDY_B)];
    const view = renderDatabaseApp({
      auth,
      route: '/settings',
      dataset: (studyId) => (studyId === STUDY_B.id ? studyBDataset() : queueDataset()),
    });
    await signIn(view);
    await view.user.click(await screen.findByRole('button', { name: new RegExp(STUDY_A.name) }));
    await view.user.click(await screen.findByRole('link', { name: 'הקלטות' }));
    await openRecordingsQueue(view);

    // תיקייה של הקלטה ממחקר אחר אינה משויכת לשום קטע, ואינה מוצגת.
    await chooseExport(view, recordingFolder('b', ID_STUDY_B, 60));
    expect(within(batchCard()).getByText(/נמצא וידאו ל-0 קטעים במחקר/)).toBeInTheDocument();
    expect(within(batchCard()).getByText(/1 תיקיות של הקלטות שאינן בין ההקלטות הפעילות של מחקר זה/)).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
    expect(createdUrls).toEqual([]);

    await chooseExport(view, standardExport());
    expect(document.querySelector('video')).not.toBeNull();
    await view.user.click(screen.getByRole('link', { name: 'הגדרות' }));
    await view.user.click(await screen.findByRole('button', { name: 'החלפת מחקר' }));
    await view.user.click(await screen.findByRole('button', { name: new RegExp(STUDY_B.name) }));
    await view.user.click(await screen.findByRole('link', { name: 'הקלטות' }));
    await openRecordingsQueue(view);
    expect(view.repositories[1]?.scope.studyId).toBe(STUDY_B.id);
    expect(within(batchCard()).queryByText(/נקראו/)).not.toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
    expect(revokedUrls).toEqual(createdUrls);
    noNetwork();
  });
});
