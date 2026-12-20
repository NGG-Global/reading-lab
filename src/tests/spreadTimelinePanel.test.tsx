import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpreadSegment, StudyDataset } from '../models';
import { SAVE_FAILURE_MESSAGES } from '../utils/labels';
import {
  child,
  conditionsFor,
  datasetOf,
  recording,
  referenceImage,
  session,
  spreadSegment,
  stimulusEdition,
} from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/*
 * ציר הכפולות בתור הסיווג (שלב 12), מעל נתונים בדויים. לילד 031 מפגש אחד; התנאי
 * העברי הוקלט בשני קטעים (ההקראה נקטעה), שניהם ממתינים לאימות ומשויכים לתנאי. למהדורה
 * העברית הבדויה כריכה, עמוד שער וארבע כפולות; התמונות עצמן אינן נטענות בבדיקות.
 * הווידאו הוא קובץ סינתטי בזיכרון, ואין פנייה לרשת.
 */
const CONDITIONS = conditionsFor('S-31', 'A');
const HEBREW = CONDITIONS.find((condition) => condition.type === 'hebrew');
if (!HEBREW) throw new Error('fixture without a Hebrew condition');
const HEBREW_ID = HEBREW.id;

function panelDataset(segments: SpreadSegment[] = []): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-031', { code: '031' })],
    sessions: [session('S-31', 'RL-C-031', { experimentDate: '2026-12-15' })],
    conditions: CONDITIONS,
    recordings: [
      recording('R-1', 'S-31', HEBREW_ID, { recordedAt: '2026-12-15T08:00:00Z', durationSeconds: 60 }),
      recording('R-2', 'S-31', HEBREW_ID, { recordedAt: '2026-12-15T08:03:00Z', durationSeconds: 90 }),
    ],
    stimulusEditions: [stimulusEdition('ED-HE', { storyId: HEBREW?.storyId ?? null, editionCode: 'TEST-HE-1' })],
    referenceImages: [
      referenceImage('IMG-C', 'ED-HE', 1, { kind: 'cover' }),
      referenceImage('IMG-T', 'ED-HE', 2, { kind: 'title', pageLabel: '1' }),
      referenceImage('IMG-S1', 'ED-HE', 3, { pageLabel: '2-3' }),
      referenceImage('IMG-S2', 'ED-HE', 4, { pageLabel: '4-5' }),
      referenceImage('IMG-S3', 'ED-HE', 5, { pageLabel: '6-7' }),
      referenceImage('IMG-S4', 'ED-HE', 6, { pageLabel: '8-9' }),
    ],
    spreadSegments: segments,
  });
}

type DemoView = ReturnType<typeof renderApp>;

const fetchSpy = vi.fn();
let playCalls = 0;
let pauseCalls = 0;

beforeEach(() => {
  playCalls = 0;
  pauseCalls = 0;
  let count = 0;
  URL.createObjectURL = vi.fn(() => {
    count += 1;
    return `blob:reading-lab-test/${String(count)}`;
  });
  URL.revokeObjectURL = vi.fn();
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
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchSpy.mockReset();
});

function panel(): HTMLElement {
  return screen.getByRole('region', { name: 'ציר הכפולות' });
}

async function openQueue(user: DemoView['user']) {
  await user.click(await screen.findByRole('tab', { name: /ממתינות לסיווג/ }));
  await screen.findByRole('region', { name: 'רשימת הקטעים בתצוגה' });
  return screen.findByRole('region', { name: 'ציר הכפולות' });
}

async function openDemo(dataset = panelDataset()) {
  const view = renderApp({ route: '/recordings', dataset });
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await openQueue(view.user);
  return view;
}

async function openDatabase(role: 'viewer' | 'researcher' | 'admin', dataset = panelDataset()) {
  const auth = new FakeAuthRepository();
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/recordings', dataset: () => dataset });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  await openQueue(view.user);
  return view;
}

async function chooseConfirmedVideo(user: DemoView['user'], clipId: string, durationSeconds: number) {
  await user.upload(
    screen.getByLabelText(/קובץ וידאו מהמכשיר|החלפת קובץ הווידאו/),
    new File(['synthetic scene video'], `synthetic-${clipId}.mp4`, { type: 'video/mp4' }),
  );
  const video = document.querySelector('video');
  if (!video) throw new Error('No video element');
  Object.defineProperty(video, 'duration', { configurable: true, value: durationSeconds });
  fireEvent.loadedMetadata(video);
  await user.click(screen.getByRole('checkbox', { name: new RegExp(`אישרתי שהווידאו שנבחר הוא של ההקלטה ${clipId}`) }));
  return video;
}

function seek(seconds: number) {
  fireEvent.change(screen.getByRole('slider', { name: 'מיקום בווידאו' }), { target: { value: String(seconds) } });
}

function segmentItems(): string[] {
  const list = within(panel()).getByRole('heading', { name: /המקטעים בקטע זה/ }).nextElementSibling;
  if (!(list instanceof HTMLElement)) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

describe('spread timeline in the classification queue (demo)', () => {
  it('marks the start and end of stable display from the paused player, in video milliseconds, and moves on', async () => {
    const view = await openDemo();
    expect(within(panel()).getByRole('combobox', { name: /המהדורה שהוצגה/ })).toHaveValue('ED-HE');
    expect(within(panel()).getByText(/1 מתוך 6 ברצף/)).toBeInTheDocument();
    // התמונה אינה נשמרת ואינה נטענת מעצמה: יש לבחור אותה מהמכשיר בעמוד ספרי הניסוי.
    expect(within(panel()).getByText('התמונה לא נטענה בביקור זה')).toBeInTheDocument();
    expect(within(panel()).getByText(/לא חותמת הזמן של משקפי המעקב/)).toBeInTheDocument();
    expect(within(panel()).getByText(/מיפוי מאומת בין שני צירי הזמן/)).toBeInTheDocument();

    const captureStart = within(panel()).getByRole('button', { name: 'קליטת ההתחלה מהנגן' });
    expect(captureStart).toBeDisabled();
    await chooseConfirmedVideo(view.user, 'R-1', 60);
    seek(1.25);
    await view.user.click(captureStart);
    seek(9.5);
    await view.user.click(within(panel()).getByRole('button', { name: 'קליטת הסוף מהנגן' }));
    expect(within(panel()).getByRole('textbox', { name: /תחילת ההצגה היציבה/ })).toHaveValue('0:01.250');
    const end = within(panel()).getByRole('textbox', { name: /סוף ההצגה היציבה/ });
    expect(end).toHaveValue('0:09.500');
    // הזמן נשאר ניתן לתיקון ידני.
    await view.user.clear(end);
    await view.user.type(end, '0:09.4');
    await view.user.click(within(panel()).getByRole('button', { name: 'שמירה ומעבר לכפולה הבאה' }));

    await waitFor(async () => {
      expect((await view.repository.getDataset())?.spreadSegments).toEqual([
        expect.objectContaining({
          recordingId: 'R-1',
          referenceImageId: 'IMG-C',
          startMs: 1_250,
          endMs: 9_400,
          timebase: 'scene_video_ms',
          reviewerId: 'RA-01',
          archivedOn: null,
        }),
      ]);
    });
    expect(await within(panel()).findByText('המקטע של כריכה נשמר.')).toBeInTheDocument();
    expect(within(panel()).getByText(/2 מתוך 6 ברצף/)).toBeInTheDocument();
    expect(segmentItems()).toEqual([expect.stringContaining('כריכה, ביקור 1')]);
    const saved = JSON.stringify(await view.repository.getDataset());
    expect(saved).not.toMatch(/synthetic-R-1|blob:|scene video/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('replays a segment, corrects it in place, and moves between images', async () => {
    const view = await openDemo(
      panelDataset([
        spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-2', 'R-1', 'IMG-S2', 10_500, 19_000),
      ]),
    );
    // הסימון ממשיך מהתמונה שאחרי האחרונה שסומנה.
    expect(within(panel()).getByText(/5 מתוך 6 ברצף/)).toBeInTheDocument();
    expect(segmentItems()).toEqual([
      expect.stringContaining('כפולה 1, ביקור 1'),
      expect.stringContaining('פער של 0:01.500'),
      expect.stringContaining('כפולה 2, ביקור 1'),
    ]);
    const replay = within(panel()).getByRole('button', { name: 'הפעלה חוזרת: כפולה 2, ביקור 1' });
    expect(replay).toBeDisabled();

    const video = await chooseConfirmedVideo(view.user, 'R-1', 60);
    expect(replay).toBeEnabled();
    await view.user.click(replay);
    expect(video.currentTime).toBe(10.5);
    expect(playCalls).toBe(1);
    // הנגן עוצר בסוף המקטע ונעמד בדיוק עליו, גם כשהעדכון הגיע מעט אחריו.
    video.currentTime = 19.2;
    fireEvent.timeUpdate(video);
    expect(pauseCalls).toBe(1);
    expect(video.currentTime).toBe(19);

    await view.user.click(within(panel()).getByRole('button', { name: 'תיקון: כפולה 2, ביקור 1' }));
    const save = within(panel()).getByRole('button', { name: 'שמירת התיקון' });
    expect(save).toBeDisabled();
    const end = within(panel()).getByRole('textbox', { name: /סוף ההצגה היציבה/ });
    expect(end).toHaveValue('0:19.000');
    await view.user.clear(end);
    await view.user.type(end, '0:18.750');
    await view.user.click(save);
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.spreadSegments.find((entry) => entry.id === 'SEG-2')).toMatchObject({
        referenceImageId: 'IMG-S2',
        startMs: 10_500,
        endMs: 18_750,
        reviewerId: 'RA-01',
      });
    });
    expect(await within(panel()).findByText('התיקון נשמר.')).toBeInTheDocument();
    expect((await view.repository.getDataset())?.spreadSegments).toHaveLength(2);

    const previous = within(panel()).getByRole('button', { name: 'התמונה הקודמת' });
    await view.user.click(previous);
    await view.user.click(previous);
    expect(within(panel()).getByText(/3 מתוך 6 ברצף/)).toBeInTheDocument();
    expect(within(panel()).getByText(/ביקורים בתנאי: 1/)).toBeInTheDocument();
    await view.user.click(within(panel()).getByRole('button', { name: 'התמונה הבאה' }));
    expect(within(panel()).getByText(/4 מתוך 6 ברצף/)).toBeInTheDocument();
  });

  it('records a return to an earlier spread as another visit', async () => {
    const view = await openDemo(
      panelDataset([
        spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-2', 'R-1', 'IMG-S2', 10_500, 19_000),
      ]),
    );
    const previous = within(panel()).getByRole('button', { name: 'התמונה הקודמת' });
    await view.user.click(previous);
    await view.user.click(previous);
    await view.user.type(within(panel()).getByRole('textbox', { name: /תחילת ההצגה היציבה/ }), '0:20.500');
    await view.user.type(within(panel()).getByRole('textbox', { name: /סוף ההצגה היציבה/ }), '0:27');
    await view.user.click(within(panel()).getByRole('button', { name: 'שמירה ומעבר לכפולה הבאה' }));
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.spreadSegments).toHaveLength(3);
    });
    expect(segmentItems().at(-1)).toContain('כפולה 1, ביקור 2');
    expect(within(panel()).getByText(/4 מתוך 6 ברצף/)).toBeInTheDocument();
  });

  it('blocks invalid times, and warns about overlap and times past the recording without blocking', async () => {
    const view = await openDemo(panelDataset([spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000)]));
    const start = within(panel()).getByRole('textbox', { name: /תחילת ההצגה היציבה/ });
    const end = within(panel()).getByRole('textbox', { name: /סוף ההצגה היציבה/ });
    await view.user.type(start, '0:05');
    await view.user.type(end, '0:04');
    await view.user.click(within(panel()).getByRole('button', { name: 'שמירה ומעבר לכפולה הבאה' }));
    expect(within(panel()).getByRole('alert')).toHaveTextContent('לא ניתן לשמור');
    expect(within(panel()).getByText('סוף ההצגה חייב להיות אחרי תחילתה.')).toBeInTheDocument();
    expect((await view.repository.getDataset())?.spreadSegments).toHaveLength(1);

    await view.user.clear(start);
    await view.user.type(start, '0:08');
    await view.user.clear(end);
    await view.user.type(end, '1:01');
    expect(within(panel()).getByText(/חופף למקטע אחר בהקלטה\. אפשר לשמור/)).toBeInTheDocument();
    expect(within(panel()).getByText(/מסתיים אחרי משך ההקלטה\. אפשר לשמור/)).toBeInTheDocument();
    await view.user.click(within(panel()).getByRole('button', { name: 'שמירה ומעבר לכפולה הבאה' }));
    await waitFor(async () => {
      expect((await view.repository.getDataset())?.spreadSegments).toHaveLength(2);
    });
    expect(within(panel()).getAllByText('חופף למקטע אחר בהקלטה')).toHaveLength(2);
    expect(within(panel()).getByText('מסתיים אחרי משך ההקלטה')).toBeInTheDocument();
  });

  it('continues visits across interrupted clips in recording order, and reports a skipped spread', async () => {
    const view = await openDemo(
      panelDataset([
        spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-2', 'R-1', 'IMG-S2', 10_500, 19_000),
        spreadSegment('SEG-3', 'R-2', 'IMG-S2', 2_000, 8_000),
        spreadSegment('SEG-4', 'R-2', 'IMG-S4', 9_000, 17_000),
      ]),
    );
    expect(within(panel()).getByRole('heading', { name: 'קטעי התנאי, לפי מועד ההתחלה' })).toBeInTheDocument();
    expect(within(panel()).getByText(/יש כפולה שלא סומנה/)).toHaveTextContent('(כפולה 3)');

    const clip = within(screen.getByRole('region', { name: 'רשימת הקטעים בתצוגה' }))
      .getAllByRole('button')
      .find((button) => button.textContent.includes('R-2'));
    if (!clip) throw new Error('clip R-2 is not listed');
    await view.user.click(clip);
    expect(segmentItems()).toEqual([
      expect.stringContaining('כפולה 2, ביקור 2'),
      expect.stringContaining('פער של 0:01.000'),
      expect.stringContaining('כפולה 4, ביקור 1'),
    ]);
  });
});

describe('spread timeline in the database workspace', () => {
  const marked = () =>
    panelDataset([
      spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000),
      spreadSegment('SEG-2', 'R-1', 'IMG-S2', 10_500, 19_000),
    ]);

  it('lets a viewer read the timeline without marking, correcting or archiving', async () => {
    await openDatabase('viewer', marked());
    expect(segmentItems()).toHaveLength(3);
    expect(within(panel()).queryByRole('textbox', { name: /תחילת ההצגה היציבה/ })).not.toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: /^תיקון:/ })).not.toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: /^העברה לארכיון:/ })).not.toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'התמונה הקודמת' })).toBeEnabled();
  });

  it('lets a researcher correct, but not archive, and keeps the form on a conflict', async () => {
    const view = await openDatabase('researcher', marked());
    expect(within(panel()).queryByRole('button', { name: /^העברה לארכיון:/ })).not.toBeInTheDocument();
    await view.user.click(within(panel()).getByRole('button', { name: 'תיקון: כפולה 1, ביקור 1' }));
    const end = within(panel()).getByRole('textbox', { name: /סוף ההצגה היציבה/ });
    await view.user.clear(end);
    await view.user.type(end, '0:08.5');

    const database = view.databaseOf(STUDY_A.id);
    const snapshot = await database.snapshot();
    const current = snapshot.dataset.spreadSegments.find((entry) => entry.id === 'SEG-1');
    if (!current) throw new Error('fixture has no segment');
    await database.saveAsOtherResearcher([
      {
        kind: 'update',
        entity: 'spreadSegment',
        record: { ...current, startMs: 1_200, reviewerId: 'RA-02' },
        expectedVersion: snapshot.versions[current.id] ?? 0,
      },
    ]);
    await view.user.click(within(panel()).getByRole('button', { name: 'שמירת התיקון' }));
    expect(await within(panel()).findByText(SAVE_FAILURE_MESSAGES.conflict)).toBeInTheDocument();
    expect(end).toHaveValue('0:08.5');
    expect((await database.store.getDataset())?.spreadSegments.find((entry) => entry.id === 'SEG-1')).toMatchObject({
      startMs: 1_200,
      endMs: 9_000,
      reviewerId: 'RA-02',
    });
  });

  it('lets an administrator archive a segment after confirmation, without deleting it', async () => {
    const view = await openDatabase('admin', marked());
    await view.user.click(within(panel()).getByRole('button', { name: 'העברה לארכיון: כפולה 1, ביקור 1' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת מקטע לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(async () => {
      expect(
        (await view.databaseOf(STUDY_A.id).store.getDataset())?.spreadSegments.find((entry) => entry.id === 'SEG-1')
          ?.archivedOn,
      ).not.toBeNull();
    });
    expect(await within(panel()).findByText('מקטע אחד של קטע זה הועבר לארכיון ואינו מוצג.')).toBeInTheDocument();
    expect(segmentItems()).toEqual([expect.stringContaining('כפולה 2, ביקור 1')]);
    expect((await view.databaseOf(STUDY_A.id).store.getDataset())?.spreadSegments).toHaveLength(2);
  });
});
