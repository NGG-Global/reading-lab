import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recording, StudyDataset } from '../models';
import { STORY_IDS } from '../services/studyProtocol';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import { at, child, conditionsFor, datasetOf, recording, session, verifiedAs } from './fixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';
import { setViewportWidth } from './viewport';

/*
 * התור "ממתינות לסיווג" (שלב 10B.1), מעל נתונים בדויים. לילד 027 מפגש אחד (סדר A:
 * "לא משנה מה" בעברית, "החיבוק הכי שווה" באנגלית) עם חמישה קטעים ממתינים שמזהיהם
 * ממוינים הפוך לסדר הצילום; הקטע השלישי נקטע. לילד 012A קטע שסווג ואומת. קובצי
 * הווידאו בבדיקות הם קבצים סינתטיים בזיכרון, ואין פנייה לרשת.
 */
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
      recording('R-Z', 'S-27', null, { recordedAt: '2026-12-15T08:00:00Z', durationSeconds: 40 }),
      recording('R-Y', 'S-27', null, { recordedAt: '2026-12-15T08:05:00Z', durationSeconds: 300 }),
      recording('R-X', 'S-27', null, {
        recordedAt: '2026-12-15T08:20:00Z',
        durationSeconds: 80,
        qualityFlags: ['recording_interrupted'],
      }),
      recording('R-B', 'S-27', null, { recordedAt: '2026-12-15T08:30:00Z', durationSeconds: 240 }),
      recording('R-A', 'S-27', null, { recordedAt: null, durationSeconds: 200 }),
      recording('R-12', 'S-12', null, {
        ...verifiedAs(at(conditions012.filter((condition) => condition.type === 'hebrew'), 0)),
        recordedAt: '2026-12-10T08:00:00Z',
      }),
    ],
  });
}

type DemoView = ReturnType<typeof renderApp>;
type DatabaseView = ReturnType<typeof renderDatabaseApp>;

const createdUrls: string[] = [];
const revokedUrls: string[] = [];
const fetchSpy = vi.fn();
const xhrOpen = vi.fn();
const createdFiles: unknown[] = [];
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

async function openQueue(view: { user: DemoView['user'] }) {
  await view.user.click(await screen.findByRole('tab', { name: /ממתינות לסיווג/ }));
  return screen.findByRole('region', { name: 'רשימת הקטעים בתצוגה' });
}

async function openDemoQueue(dataset = queueDataset()) {
  const view = renderApp({ route: '/recordings', dataset });
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await openQueue(view);
  return view;
}

async function openDatabaseQueue(role: 'viewer' | 'researcher' | 'admin', auth = new FakeAuthRepository()) {
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/recordings', dataset: queueDataset });
  await signIn(view);
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await openQueue(view);
  return view;
}

async function signIn(view: { user: DatabaseView['user'] }) {
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
}

function reviewHeading(): string {
  return screen.getByRole('heading', { level: 3, name: /נבדק .* · מפגש/ }).textContent;
}

function queueList(): HTMLElement {
  return screen.getByRole('region', { name: 'רשימת הקטעים בתצוגה' });
}

async function selectClip(view: { user: DemoView['user'] }, id: string) {
  const button = within(queueList())
    .getAllByRole('button')
    .find((candidate) => candidate.textContent.includes(id));
  if (!button) throw new Error(`clip ${id} is not listed`);
  await view.user.click(button);
}

async function classifyAs(view: { user: DemoView['user'] }, edition: string) {
  await view.user.click(screen.getByRole('radio', { name: /סווגה ואומתה/ }));
  await view.user.click(screen.getByRole('radio', { name: edition }));
}

async function stored(
  repository: { getDataset: () => Promise<StudyDataset | null> },
  id: string,
): Promise<Recording | undefined> {
  return (await repository.getDataset())?.recordings.find((entry) => entry.id === id);
}

async function chooseVideo(view: { user: DemoView['user'] }, name: string, durationSeconds: number) {
  await view.user.upload(
    screen.getByLabelText(/קובץ וידאו מהמכשיר|החלפת קובץ הווידאו/),
    new File(['synthetic scene video'], name, { type: 'video/mp4' }),
  );
  const video = document.querySelector('video');
  if (!video) throw new Error('No video element');
  Object.defineProperty(video, 'duration', { configurable: true, value: durationSeconds });
  fireEvent.loadedMetadata(video);
  return video;
}

describe('the queue "ממתינות לסיווג" (demo)', () => {
  it('lists the pending clips by child and session, in recording order and never by identifier', async () => {
    await openDemoQueue();
    expect(screen.getByRole('tab', { name: 'ממתינות לסיווג (5)' })).toBeInTheDocument();
    expect(screen.getByText('5 קטעים ממתינים לסיווג במחקר')).toBeInTheDocument();
    const clips = within(queueList())
      .getAllByRole('button')
      .map((button) => within(button).getByText(/^R-/).textContent);
    expect(clips).toEqual(['R-Z', 'R-Y', 'R-X', 'R-B', 'R-A']);
    expect(within(queueList()).getByText(/נבדק/).textContent).toMatch(/027.*מפגש 1/);
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    expect(screen.getByText('1 מתוך 5 בתצוגה')).toBeInTheDocument();
    // הקטע שנקטע מופיע בתור כרגיל: הדגל הוא ממצא ולא הוצאה מהמחקר.
    expect(within(queueList()).getByText('1 דגלים')).toBeInTheDocument();
    // הספר אינו נבחר אוטומטית: התוצאה ממתינה, ואין בחירת ספר עד לאימות.
    expect(screen.getByRole('radio', { name: /^ממתינה לסיווג/ })).toBeChecked();
    expect(screen.queryByRole('group', { name: 'הספר שנראה בקטע' })).not.toBeInTheDocument();
  });

  it('separates the four review statuses', async () => {
    const view = await openDemoQueue();
    const statuses = screen.getByRole('group', { name: 'סטטוס הסיווג המוצג' });
    expect(within(statuses).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'ממתינה לסיווג5',
      'סווגה ואומתה1',
      'קטע בדיקה0',
      'לא ניתן לקבוע0',
    ]);
    await view.user.click(within(statuses).getByRole('button', { name: /סווגה ואומתה/ }));
    expect(reviewHeading()).toBe('נבדק 012A · מפגש 1 · קטע 1 מתוך 1');
    await view.user.click(within(statuses).getByRole('button', { name: /קטע בדיקה/ }));
    expect(screen.getByText('אין קטעים בסטטוס זה')).toBeInTheDocument();
  });

  it('links two clips of the same book to the same condition, without creating a recording', async () => {
    const view = await openDemoQueue();
    const before = (await view.repository.getDataset())?.recordings.length;
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    expect(screen.getByText(/הקטע ישויך לתנאי שתועד במפגש/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    });
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    // התנאי כבר משויך לקטע אחר, וזה תקין: כמה קטעים לאותו תנאי.
    expect(screen.getByText(/1 הקלטות נוספות משויכות/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 3 מתוך 5');
    });

    for (const id of ['R-Z', 'R-Y']) {
      expect(await stored(view.repository, id)).toMatchObject({
        classificationStatus: 'verified',
        conditionId: 'S-27:english',
        observedStoryId: STORY_IDS.secondStory,
        observedPrintedLanguage: 'english',
      });
    }
    expect((await view.repository.getDataset())?.recordings.length).toBe(before);
    expect(screen.getByRole('tab', { name: 'ממתינות לסיווג (3)' })).toBeInTheDocument();
  });

  it('saves the interruption flag with the classification, and keeps the clip in the study', async () => {
    const view = await openDemoQueue();
    await selectClip(view, 'R-X');
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 3 מתוך 5');
    expect(screen.getByRole('checkbox', { name: 'ההקלטה נקטעה' })).toBeChecked();
    await classifyAs(view, 'לא משנה מה · מודפס בעברית');
    await view.user.click(screen.getByRole('checkbox', { name: 'נדרשת בדיקה ידנית' }));
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(async () => {
      expect(await stored(view.repository, 'R-X')).toMatchObject({
        classificationStatus: 'verified',
        conditionId: 'S-27:hebrew',
        qualityFlags: ['recording_interrupted', 'manual_review_required'],
        qualityReview: 'not_reviewed',
        availability: 'available',
      });
    });
  });

  it('asks for the condition explicitly when the edition seen was not documented, and keeps the deviation', async () => {
    const view = await openDemoQueue();
    await classifyAs(view, 'לא משנה מה · מודפס באנגלית');
    expect(screen.getByText(/אינם תואמים אף תנאי שתועד במפגש/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    // אין בחירה אוטומטית: השמירה נעצרת עד שנבחר תנאי.
    expect(await screen.findByText('שדה חובה.')).toBeInTheDocument();
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    await view.user.selectOptions(screen.getByLabelText('התנאי שאליו שייך הקטע'), 'S-27:hebrew');
    expect(screen.getByText('שפת ההדפסה שנראתה בקטע שונה מהשפה שתועדה לתנאי.')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(async () => {
      expect(await stored(view.repository, 'R-Z')).toMatchObject({
        conditionId: 'S-27:hebrew',
        observedStoryId: STORY_IDS.noMatterWhat,
        observedPrintedLanguage: 'english',
      });
    });
    // תיעוד התנאי אינו מתוקן.
    expect(
      (await view.repository.getDataset())?.conditions.find((condition) => condition.id === 'S-27:hebrew'),
    ).toMatchObject({ printedLanguage: 'hebrew' });
  });

  it('skips a clip without saving, and warns before leaving unsaved changes', async () => {
    const view = await openDemoQueue();
    const before = await stored(view.repository, 'R-Z');
    await view.user.click(screen.getByRole('radio', { name: /קטע בדיקה/ }));
    await view.user.click(screen.getByRole('button', { name: 'הבאה' }));
    expect(screen.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'המשך עריכה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    expect(screen.getByRole('radio', { name: /קטע בדיקה/ })).toBeChecked();

    await view.user.click(screen.getByRole('button', { name: 'דילוג ללא שמירה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    await view.user.click(screen.getByRole('button', { name: 'הקודמת' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    // הקטע נשאר ממתין, כרשומה תקינה, ושום דבר לא נשמר.
    expect(screen.getByRole('radio', { name: /^ממתינה לסיווג/ })).toBeChecked();
    expect(await stored(view.repository, 'R-Z')).toEqual(before);
  });

  it('marks a test clip and a clip that cannot be determined without a condition', async () => {
    const view = await openDemoQueue();
    await view.user.click(screen.getByRole('radio', { name: /קטע בדיקה/ }));
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    });
    await view.user.click(screen.getByRole('radio', { name: /לא ניתן לקבוע/ }));
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(async () => {
      expect(await stored(view.repository, 'R-Y')).toMatchObject({
        classificationStatus: 'cannot_determine',
        conditionId: null,
      });
    });
    expect(await stored(view.repository, 'R-Z')).toMatchObject({ classificationStatus: 'test_clip', conditionId: null });
  });
});

describe('local scene video (demo)', () => {
  it('plays a chosen file from memory only, with touch controls and the player time', async () => {
    const view = await openDemoQueue();
    expect(document.querySelector('video')).toBeNull();
    const video = await chooseVideo(view, 'synthetic-027-clip1.mp4', 40.2);
    expect(createdFiles).toEqual([expect.any(File)]);
    expect(video.getAttribute('src')).toBe(createdUrls[0]);
    expect(screen.getByText('synthetic-027-clip1.mp4')).toBeInTheDocument();
    // הפער קטן מהסף: אין אזהרה.
    expect(screen.queryByText(/משך הווידאו שונה ממשך ההקלטה/)).not.toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: 'הפעלה' }));
    expect(playCalls).toBe(1);
    expect(screen.getByRole('button', { name: 'השהיה' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: '5 שניות קדימה' }));
    expect(video.currentTime).toBe(5);
    expect(screen.getByRole('timer', { name: 'הזמן בנגן' })).toHaveTextContent('00:05.000 / 00:40.200');
    await view.user.click(screen.getByRole('button', { name: '5 שניות אחורה' }));
    expect(video.currentTime).toBe(0);
    fireEvent.change(screen.getByRole('slider', { name: 'מיקום בווידאו' }), { target: { value: '12.5' } });
    expect(video.currentTime).toBe(12.5);
    await view.user.selectOptions(screen.getByLabelText('מהירות'), '1.5');
    expect(video.playbackRate).toBe(1.5);
    await view.user.click(screen.getByRole('button', { name: 'השהיה' }));
    expect(pauseCalls).toBe(1);
    expect(screen.getByText(/אינו חותמת הזמן של משקפי המעקב ואינו מדויק לרמת פריים/)).toBeInTheDocument();
  });

  it('warns about a wrong file, blocks the save until the association is confirmed, and saves no media', async () => {
    const view = await openDemoQueue();
    await chooseVideo(view, 'synthetic-other-recording.mp4', 300);
    expect(screen.getByRole('alert')).toHaveTextContent('משך הווידאו שונה ממשך ההקלטה שתועד');
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeDisabled();
    expect(screen.getByText(/יש לאשר שהווידאו שנבחר שייך להקלטה זו/)).toBeInTheDocument();

    // החלפה בקובץ הנכון: הכתובת הקודמת משוחררת והאישור מתאפס.
    await chooseVideo(view, 'synthetic-027-clip1.mp4', 40);
    expect(revokedUrls).toEqual([createdUrls[0]]);
    expect(screen.queryByText(/משך הווידאו שונה ממשך ההקלטה/)).not.toBeInTheDocument();
    const confirm = screen.getByRole('checkbox', { name: /אישרתי שהווידאו שנבחר הוא של ההקלטה R-Z/ });
    expect(confirm).not.toBeChecked();
    await view.user.click(confirm);
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    });
    // מעבר לקטע הבא מסיר את הווידאו ומשחרר את הכתובת.
    expect(revokedUrls).toEqual(createdUrls);
    expect(document.querySelector('video')).toBeNull();

    // דבר מהקובץ אינו נשמר ואינו נשלח: לא שם, לא כתובת ולא תוכן.
    const saved = JSON.stringify(await view.repository.getDataset());
    expect(saved).not.toMatch(/synthetic-027|synthetic-other|blob:|scene video/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a video', async () => {
    await openDemoQueue();
    const input = screen.getByLabelText('בחירת קובץ וידאו מהמכשיר');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['x'], 'notes.txt', { type: 'text/plain' })],
    });
    fireEvent.change(input);
    expect(screen.getByRole('alert')).toHaveTextContent('הקובץ שנבחר אינו קובץ וידאו');
    expect(createdUrls).toEqual([]);
    expect(document.querySelector('video')).toBeNull();
  });

  it('removes the video and revokes its address on request and when leaving the page', async () => {
    const view = await openDemoQueue();
    await chooseVideo(view, 'synthetic-027-clip1.mp4', 40);
    await view.user.click(screen.getByRole('button', { name: 'הסרת הווידאו' }));
    expect(revokedUrls).toEqual([createdUrls[0]]);
    expect(document.querySelector('video')).toBeNull();

    await chooseVideo(view, 'synthetic-027-clip1.mp4', 40);
    await view.user.click(screen.getByRole('tab', { name: /כל ההקלטות/ }));
    expect(revokedUrls).toEqual(createdUrls);
  });

  it('lays out the review first on a phone, with the list after it', async () => {
    setViewportWidth(390);
    await openDemoQueue();
    const review = screen.getByRole('heading', { level: 3, name: /נבדק 027/ });
    expect(review.compareDocumentPosition(queueList()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'הבאה' })).toBeInTheDocument();
  });
});

describe('the queue in the shared database', () => {
  it('moves to the next clip only after the database confirmed the versioned save', async () => {
    const view = await openDatabaseQueue('researcher');
    await selectClip(view, 'R-X');
    await classifyAs(view, 'לא משנה מה · מודפס בעברית');
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    let release = () => undefined as void;
    repository.holdSave = new Promise((resolve) => {
      release = resolve;
    });
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 3 מתוך 5');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeDisabled();

    release();
    await waitFor(() => {
      expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 4 מתוך 5');
    });
    expect(repository.savedBatches).toEqual([
      [
        expect.objectContaining({
          kind: 'update',
          entity: 'recording',
          expectedVersion: expect.any(Number) as number,
          record: expect.objectContaining({
            id: 'R-X',
            classificationStatus: 'verified',
            conditionId: 'S-27:hebrew',
            observedStoryId: STORY_IDS.noMatterWhat,
            observedPrintedLanguage: 'hebrew',
            qualityFlags: ['recording_interrupted'],
          }) as Recording,
        }),
      ],
    ]);
  });

  it('keeps the clip and the draft when the save fails', async () => {
    const view = await openDatabaseQueue('researcher');
    const repository = view.repositories[0];
    if (!repository) throw new Error('No repository');
    repository.nextSaveFailure = 'network';
    await classifyAs(view, 'החיבוק הכי שווה · מודפס באנגלית');
    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.network)).toBeInTheDocument();
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    expect(screen.getByRole('radio', { name: 'החיבוק הכי שווה · מודפס באנגלית' })).toBeChecked();
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.recordings.find((entry) => entry.id === 'R-Z'))
      .toMatchObject({ classificationStatus: 'pending' });
  });

  it('keeps the draft on a concurrent review by another researcher, and offers the latest version', async () => {
    const view = await openDatabaseQueue('researcher');
    await view.user.click(screen.getByRole('radio', { name: /קטע בדיקה/ }));

    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.snapshot();
    const other = snapshot.dataset.recordings.find((entry) => entry.id === 'R-Z');
    if (!other) throw new Error('No R-Z');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'recording',
        expectedVersion: snapshot.versions['R-Z'] ?? 0,
        record: {
          ...other,
          classificationStatus: 'verified',
          conditionId: 'S-27:fictional_script',
          observedStoryId: null,
          observedPrintedLanguage: 'fictional_script',
        },
      },
    ]);

    await view.user.click(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' }));
    expect(await screen.findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    // הקטע נשאר מוצג עם הטיוטה, גם אחרי שעבר לסטטוס אחר בטעינה מחדש.
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    expect(screen.getByRole('radio', { name: /קטע בדיקה/ })).toBeChecked();
    expect(screen.getByText('הקטע אינו בסטטוס המוצג עוד')).toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: 'טעינת הגרסה העדכנית' }));
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /סווגה ואומתה/ })).toBeChecked();
    });
    expect(screen.getByRole('radio', { name: 'הספר בכתב המומצא' })).toBeChecked();
    expect((await database.store.getDataset())?.recordings.find((entry) => entry.id === 'R-Z')).toMatchObject({
      classificationStatus: 'verified',
    });
  });

  it('is read-only for a viewer, who may still watch a local file', async () => {
    const view = await openDatabaseQueue('viewer');
    expect(screen.queryByRole('button', { name: 'שמירה ומעבר לבאה' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText('תוצאת הסקירה')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'הבאה' }));
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    await chooseVideo(view, 'synthetic-027-clip2.mp4', 300);
    expect(document.querySelector('video')).not.toBeNull();
    expect(view.repositories[0]?.savedBatches).toEqual([]);
  });

  it('removes the video on sign-out, and shows nothing of it to the next user', async () => {
    const auth = new FakeAuthRepository();
    const view = await openDatabaseQueue('researcher', auth);
    await chooseVideo(view, 'synthetic-027-clip1.mp4', 40);
    expect(document.querySelector('video')).not.toBeNull();

    const [header] = screen.getAllByRole('banner');
    if (!header) throw new Error('No header');
    await view.user.click(within(header).getByRole('button', { name: 'יציאה' }));
    await screen.findByRole('form', { name: 'כניסה למערכת' });
    expect(revokedUrls).toEqual(createdUrls);
    expect(document.querySelector('video')).toBeNull();

    // משתמש/ת אחר/ת נכנס/ת באותו דפדפן: התור מתחיל מחדש, ללא וידאו וללא בחירת קובץ.
    auth.memberships = [membershipIn(STUDY_A, { role: 'researcher' })];
    await signIn(view);
    await screen.findByRole('region', { name: 'טבלת ההקלטות' });
    await openQueue(view);
    expect(document.querySelector('video')).toBeNull();
    expect(screen.queryByText('synthetic-027-clip1.mp4')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('page-turn observation in the queue (Phase 10C)', () => {
  const PANEL = 'תצפית הדפדוף הראשון בספר הכתב המומצא (H3)';
  const DIRECTION = 'תנועת הגיליון בפעולה הראשונה, מנקודת המבט של הילד/ה';

  function observationPanel(): HTMLElement {
    return screen.getByRole('region', { name: PANEL });
  }

  async function choose(view: { user: DemoView['user'] }, legend: string, label: string) {
    const radio = within(within(observationPanel()).getByRole('group', { name: legend }))
      .getAllByRole('radio')
      .find((candidate) => candidate.closest('label')?.textContent.startsWith(label));
    if (!radio) throw new Error(`no choice "${label}" in "${legend}"`);
    await view.user.click(radio);
  }

  async function classifyFictional(view: { user: DemoView['user'] }) {
    await classifyAs(view, 'הספר בכתב המומצא');
    await view.user.click(screen.getByRole('button', { name: 'שמירה והמשך לתצפית הדפדוף' }));
    await screen.findByText(/הסיווג נשמר\. הקטע סווג לתנאי הכתב המומצא/);
  }

  it('shows the panel only for the fictional-script condition, and stays on the clip after classifying it', async () => {
    const view = await openDemoQueue();
    expect(screen.queryByRole('region', { name: PANEL })).not.toBeInTheDocument();
    await classifyAs(view, 'לא משנה מה · מודפס בעברית');
    expect(screen.getByRole('button', { name: 'שמירה ומעבר לבאה' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: PANEL })).not.toBeInTheDocument();

    await classifyFictional(view);
    expect(await stored(view.repository, 'R-Z')).toMatchObject({
      classificationStatus: 'verified',
      conditionId: 'S-27:fictional_script',
    });
    // הקטע נשאר מוצג לרישום התצפית, אף שאינו עוד בתור הממתינות.
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 1 מתוך 5');
    expect(within(observationPanel()).getByText('טרם נרשמה תצפית בתנאי זה.')).toBeInTheDocument();
    expect(within(observationPanel()).getByText(/R-Z/)).toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: 'מעבר לקטע הבא' }));
    // הקטע הבא בסדר הצילום, כמו בשמירה של תנאי אחר.
    expect(reviewHeading()).toBe('נבדק 027 · מפגש 1 · קטע 2 מתוך 5');
    expect(screen.queryByRole('region', { name: PANEL })).not.toBeInTheDocument();
  });

  it('captures the paused player time only for a confirmed video, allows correcting it, and saves no media', async () => {
    const view = await openDemoQueue();
    await classifyFictional(view);
    const capture = within(observationPanel()).getByRole('button', { name: 'קליטת הזמן מהנגן המושהה' });
    expect(capture).toBeDisabled();
    expect(within(observationPanel()).getByText(/הקליטה זמינה כשהווידאו אושר כשייך לקטע/)).toBeInTheDocument();
    expect(within(observationPanel()).getByText(/אינו חותמת הזמן של משקפי המעקב, ואינו מדויק לרמת פריים/)).toBeInTheDocument();

    await chooseVideo(view, 'synthetic-027-clip1.mp4', 40);
    fireEvent.change(screen.getByRole('slider', { name: 'מיקום בווידאו' }), { target: { value: '12.5' } });
    // הווידאו טרם אושר כשייך לקטע: אין קליטה, והשמירה חסומה.
    expect(capture).toBeDisabled();
    await view.user.click(screen.getByRole('checkbox', { name: /אישרתי שהווידאו שנבחר הוא של ההקלטה R-Z/ }));
    expect(capture).toBeEnabled();

    // בזמן ניגון אין קליטה: הזמן נקלט מנגן מושהה בלבד.
    await view.user.click(screen.getByRole('button', { name: 'הפעלה' }));
    expect(capture).toBeDisabled();
    await view.user.click(screen.getByRole('button', { name: 'השהיה' }));
    await view.user.click(capture);
    const time = within(observationPanel()).getByRole('textbox', { name: 'זמן הפעולה בווידאו (לא חובה)' });
    expect(time).toHaveValue('0:12.500');
    expect(within(observationPanel()).getByText(/הזמן נקלט מהנגן, ואפשר לתקן אותו ידנית/)).toBeInTheDocument();
    await view.user.clear(time);
    await view.user.type(time, '0:12.4');

    await choose(view, DIRECTION, 'הדף עבר מצד ימין של הילד/ה אל צד שמאל');
    await choose(view, 'מי הפך/ה את הדף', 'הילד/ה הפך/ה את הדף לבד');
    await choose(view, 'האם הקטע מתעד את תחילת ההצגה של הספר?', 'כן');
    await choose(view, 'האם הספר הוגש לילד/ה פתוח באמצע?', 'כן');
    await view.user.click(within(observationPanel()).getByRole('button', { name: 'שמירת התצפית' }));

    await waitFor(async () => {
      expect((await view.repository.getDataset())?.pageTurnCodings).toEqual([
        expect.objectContaining({
          conditionId: 'S-27:fictional_script',
          recordingId: 'R-Z',
          direction: 'right_to_left',
          assistance: 'independent',
          startCaptured: 'yes',
          presentedOpenAtMiddle: 'yes',
          firstTurnTimeMs: 12_400,
          coderId: 'RA-01',
          codingVersion: '2',
        }),
      ]);
    });
    // אחרי השמירה התצפית מוצגת ואפשר לתקן אותה.
    expect(within(observationPanel()).getByText('תיקון התצפית שלך בקטע זה')).toBeInTheDocument();
    expect(within(observationPanel()).getByRole('button', { name: 'שמירת התיקון' })).toBeDisabled();
    const saved = JSON.stringify(await view.repository.getDataset());
    expect(saved).not.toMatch(/synthetic-027|blob:|scene video/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
  });

  it('keeps the observations of every clip of the condition, in clip order', async () => {
    const view = await openDemoQueue();
    await classifyFictional(view);
    await choose(view, DIRECTION, 'לא היה דפדוף בקטע');
    await view.user.click(within(observationPanel()).getByRole('button', { name: 'שמירת התצפית' }));
    await within(observationPanel()).findByText('תיקון התצפית שלך בקטע זה');

    await view.user.click(screen.getByRole('button', { name: 'מעבר לקטע הבא' }));
    await classifyFictional(view);
    const panel = observationPanel();
    expect(within(panel).getByText('תצפיות בתנאי זה (1), לפי סדר הקטעים')).toBeInTheDocument();
    expect(within(panel).getByText('בקטע אחר של התנאי')).toBeInTheDocument();
    expect(within(panel).getByText(/קטע 1 מתוך 2 בתנאי/)).toBeInTheDocument();
    expect(within(panel).getByText('רישום תצפית בקטע זה')).toBeInTheDocument();

    await choose(view, DIRECTION, 'הדף עבר מצד שמאל של הילד/ה אל צד ימין');
    await choose(view, 'מי הפך/ה את הדף', 'הילד/ה הפך/ה את הדף לבד');
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת התצפית' }));
    await waitFor(() => {
      expect(within(observationPanel()).getByText('תצפיות בתנאי זה (2), לפי סדר הקטעים')).toBeInTheDocument();
    });
    // שתי התצפיות נשמרות כפי שנרשמו; התור אינו מכריע ביניהן.
    const codings = (await view.repository.getDataset())?.pageTurnCodings ?? [];
    expect(codings.map((coding) => [coding.recordingId, coding.direction])).toEqual([
      ['R-Z', 'no_turn'],
      ['R-Y', 'left_to_right'],
    ]);
    expect((await view.repository.getDataset())?.h3Decisions).toEqual([]);
  });

  it('warns before leaving an unsaved observation', async () => {
    const view = await openDemoQueue();
    await classifyFictional(view);
    await choose(view, DIRECTION, 'לא היה דפדוף בקטע');
    await view.user.click(screen.getByRole('button', { name: 'מעבר לקטע הבא' }));
    expect(screen.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'המשך עריכה' }));
    expect(within(observationPanel()).getByRole('button', { name: 'שמירת התצפית' })).toBeEnabled();
  });

  it('shows the observations to a viewer without a form', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role: 'viewer' })];
    const dataset = (): StudyDataset => {
      const base = queueDataset();
      return {
        ...base,
        recordings: base.recordings.map((entry) =>
          entry.id === 'R-Z'
            ? { ...entry, classificationStatus: 'verified', conditionId: 'S-27:fictional_script' }
            : entry,
        ),
        pageTurnCodings: [
          {
            id: 'RL-PT-001',
            conditionId: 'S-27:fictional_script',
            recordingId: 'R-Z',
            direction: 'left_to_right',
            presentedOpenAtMiddle: 'yes',
            firstTurnTimeMs: 4_200,
            startCaptured: 'yes',
            assistance: 'independent',
            coderId: 'RA-02',
            codingVersion: '2',
            codedOn: '2026-12-16',
            reviewedAt: '2026-12-16T09:00:00.000Z',
            archivedOn: null,
          },
        ],
      };
    };
    const view = renderDatabaseApp({ auth, route: '/recordings', dataset });
    await signIn(view);
    await screen.findByRole('region', { name: 'טבלת ההקלטות' });
    await openQueue(view);
    const statuses = screen.getByRole('group', { name: 'סטטוס הסיווג המוצג' });
    await view.user.click(within(statuses).getByRole('button', { name: /סווגה ואומתה/ }));
    await selectClip(view, 'R-Z');
    const panel = observationPanel();
    expect(within(panel).getByText('בקטע המוצג')).toBeInTheDocument();
    expect(within(panel).getByText('0:04.200')).toBeInTheDocument();
    expect(within(panel).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /שמירת/ })).not.toBeInTheDocument();
  });
});
