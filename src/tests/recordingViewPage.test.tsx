import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyRole } from '../models';
import { SceneVideoError, type RecordingView, type ViewOptions } from '../repositories';
import { fixture, openExplorer, openRunFiles, storedStudy, textEntry } from './eyeTrackingSteps';
import { FakeSceneVideoGateway } from './fakeSceneVideos';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';
import { BASE_NS, csvText, NS_PER_MS } from './pupilFixtures';
import { readRecordingView } from '../repositories/recordingView';
import { VIEW_REF, viewArchive } from './recordingViewFixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/* צפייה בהקלטה בלי עותק, והקיבועים על הספר לפי זמן הווידאו (שלב 19B). הווידאו סינתטי ואין רשת. */

const dataset = datasetOf({
  participants: [child('RL-C-007')],
  sessions: [session('S-1', 'RL-C-007')],
  conditions: conditionsFor('S-1', 'A'),
  recordings: ['R-1', 'R-2'].map((id, index) =>
    recording(id, 'S-1', null, { pupilCloudId: index === 0 ? VIEW_REF : VIEW_REF.replace('a1', 'b2'), durationSeconds: 0.3, recordedAt: `2026-12-15T08:0${String(index)}:00Z` }),
  ),
});

const fetchSpy = vi.fn();
const revoked: string[] = [];
let created = 0;
beforeEach(() => {
  revoked.length = 0;
  created = 0;
  URL.createObjectURL = vi.fn(() => `blob:view-${String((created += 1))}`);
  URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url));
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function syntheticView(): Promise<RecordingView> {
  return readRecordingView(new Response((await viewArchive()).slice()).body ?? new ReadableStream(), VIEW_REF);
}

async function openAs(role: StudyRole, videos: FakeSceneVideoGateway) {
  const auth = new FakeAuthRepository();
  auth.studies = [STUDY_A];
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const view = renderDatabaseApp({ auth, route: '/recordings', dataset: () => dataset, sceneVideos: videos });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('button', { name: /R-1/ });
  return view;
}
type View = Awaited<ReturnType<typeof openAs>>;

async function openSection(view: View, id = 'R-1') {
  await view.user.click(screen.getByRole('button', { name: new RegExp(id) }));
  return within(await screen.findByRole('dialog', { name: `הקלטה ${id}` })).getByRole('region', { name: 'וידאו הסצנה' });
}

const WATCH = 'צפייה בווידאו מ-Pupil Cloud';
async function start(view: { user: View['user'] }, area: HTMLElement) {
  await view.user.click(within(area).getByRole('button', { name: WATCH }));
  const dialog = await screen.findByRole('dialog', { name: WATCH });
  expect(dialog).toHaveTextContent('לא נשמר מהם עותק');
  await view.user.click(within(dialog).getByRole('button', { name: 'פתיחת הווידאו' }));
}

function loadMetadata(area: HTMLElement, duration: number): HTMLVideoElement {
  const video = area.querySelector('video');
  if (video === null) throw new Error('no player');
  for (const [name, value] of [['duration', duration], ['videoWidth', 1600], ['videoHeight', 1200]] as const) {
    Object.defineProperty(video, name, { configurable: true, value });
  }
  fireEvent.loadedMetadata(video);
  return video;
}

describe('watching a recording from Pupil Cloud', () => {
  it('plays it with the gaze at once, needs no storage switch, and is gone after closing', async () => {
    const videos = new FakeSceneVideoGateway();
    videos.viewResult = () => syntheticView();
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    expect(videos.viewed).toEqual([]);
    await start(view, section);
    await waitFor(() => { expect(section.querySelector('video')?.src).toBe('blob:view-1'); });
    loadMetadata(section, 0.3);
    expect(await within(section).findByTestId('scene-gaze-layer')).toBeInTheDocument();
    expect(section).toHaveTextContent('מקור: Pupil Cloud, בלי עותק שמור');
    expect(within(section).queryByRole('button', { name: WATCH })).not.toBeInTheDocument();
    expect(videos.copied).toEqual([]);
    // הכפתור שנלחץ כבר אינו קיים, והמיקוד נשאר בתוך המגירה.
    expect(section.contains(document.activeElement)).toBe(true);
    await view.user.click(within(section).getByRole('button', { name: 'סגירה והסרה מהזיכרון' }));
    expect(section.querySelector('video')).toBeNull();
    expect(revoked).toContain('blob:view-1');
    expect(within(section).getByRole('button', { name: WATCH })).toBeEnabled();
  });

  it('stays open for the queue without another transfer, and asks about a different length', async () => {
    const videos = new FakeSceneVideoGateway();
    videos.viewResult = () => syntheticView();
    const view = await openAs('researcher', videos);
    await view.user.click(screen.getByRole('tab', { name: /ממתינות לסיווג/ }));
    await start(view, document.body);
    await waitFor(() => { expect(document.querySelector('video')).not.toBeNull(); });
    loadMetadata(document.body, 50);
    expect(await screen.findByText('השיוך טרם אושר')).toBeInTheDocument();
    expect(videos.viewed).toEqual(['R-1']);
  });

  it('shows progress, allows one transfer at a time, and can be cancelled', async () => {
    const videos = new FakeSceneVideoGateway();
    let options: ViewOptions | null = null;
    videos.viewResult = (_recording, given) => {
      options = given;
      return new Promise((_resolve, reject) => {
        given.signal.addEventListener('abort', () => { reject(new SceneVideoError('cancelled')); });
      });
    };
    const view = await openAs('admin', videos);
    const section = await openSection(view);
    await start(view, section);
    expect(await within(section).findByText(/מכין את ההקלטה/)).toBeInTheDocument();
    act(() => { options?.onProgress(1_048_576, 1_048_576); });
    expect(await within(section).findByText(/100/)).toBeInTheDocument();
    await view.user.keyboard('{Escape}');
    const other = await openSection(view, 'R-2');
    expect(within(other).getByRole('button', { name: WATCH })).toBeDisabled();
    await view.user.keyboard('{Escape}');
    const again = await openSection(view);
    await view.user.click(within(again).getByRole('button', { name: 'ביטול ההעברה' }));
    expect(await within(again).findByText('ההעברה בוטלה.')).toBeInTheDocument();
    expect(again.querySelector('video')).toBeNull();
  });

  it('stops at sign-out', async () => {
    const videos = new FakeSceneVideoGateway();
    let signal: AbortSignal | null = null;
    videos.viewResult = (_recording, given) => {
      signal = given.signal;
      return new Promise(() => undefined);
    };
    const view = await openAs('researcher', videos);
    await start(view, await openSection(view));
    await waitFor(() => { expect(signal).not.toBeNull(); });
    view.unmount();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
  });

  it('explains a function that was not deployed', async () => {
    const view = await openAs('researcher', new FakeSceneVideoGateway());
    const section = await openSection(view);
    await start(view, section);
    expect(await within(section).findByRole('alert')).toHaveTextContent('pupil-view-recording');
  });

  it('is not offered to a viewer or in the demo', async () => {
    const view = await openAs('viewer', new FakeSceneVideoGateway());
    const section = await openSection(view);
    expect(within(section).queryByRole('button', { name: WATCH })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'קיבועים ומבט על הספר' })).not.toBeInTheDocument();
    view.unmount();
    renderApp({ route: '/recordings', dataset });
    await screen.findByRole('tab', { name: /ממתינות לסיווג/ });
    expect(screen.queryByRole('button', { name: WATCH })).not.toBeInTheDocument();
  });
});

describe('the video next to the book', () => {
  const at = (ms: number) => String(BASE_NS + BigInt(ms) * NS_PER_MS);
  const ref = fixture.child.hebrewRef;
  const gazeFile = textEntry(
    'rim_he/gaze.csv',
    csvText(
      ['section id', 'recording id', 'timestamp [ns]', 'gaze detected in reference image', 'gaze position in reference image x [px]', 'gaze position in reference image y [px]', 'fixation id'],
      [0, 20, 40].map((ms) => ['section-he-0001', ref, at(ms), 'True', String(44 + ms / 20), '20', '1']),
    ),
  );
  const seconds = (view: HTMLElement = document.body) => within(view).getByTestId('replay-moment');
  const selected = () => document.querySelectorAll('[data-fixation]').length;

  async function openReplay(sceneVideos?: FakeSceneVideoGateway) {
    const view = await openExplorer(await storedStudy([gazeFile]), sceneVideos ? { sceneVideos } : {});
    await openRunFiles(view);
    await view.user.click(screen.getByRole('tab', { name: 'וידאו וספר' }));
    const list = await screen.findByRole('combobox', { name: 'הקלטה לצפייה' });
    const option = within(list).getAllByRole('option').find((entry) => entry.textContent.includes('HE'));
    await view.user.selectOptions(list, option ?? list);
    return view;
  }

  it('has its own clock without a video, and adds the gaze point on request only', async () => {
    const view = await openReplay();
    expect(seconds()).toHaveTextContent('0.00');
    expect(seconds()).toHaveTextContent('600 ms');
    expect(document.querySelector('[data-gaze-point]')).toBeNull();
    await view.user.click(screen.getByRole('button', { name: 'הוספת נקודת המבט' }));
    await waitFor(() => { expect(document.querySelector('[data-gaze-point]')).not.toBeNull(); });
    await view.user.click(screen.getByRole('button', { name: 'הקיבוע הבא' }));
    expect(seconds()).toHaveTextContent('5,000 ms');
    expect(selected()).toBe(2);
    // אין דגימת מבט ברגע זה, ולכן אין נקודה.
    expect(document.querySelector('[data-gaze-point]')).toBeNull();
    fireEvent.change(screen.getByRole('slider', { name: 'מיקום ברצף הקיבועים' }), { target: { value: '5.7' } });
    expect(seconds()).toHaveTextContent('אין ברגע זה קיבוע ממופה');
    expect(document.body.textContent).not.toContain(ref);
  }, 30_000);

  it('follows the video once its frame times are known', async () => {
    const videos = new FakeSceneVideoGateway();
    const base = await syntheticView();
    const worldTimes = csvText(['section id', 'recording id', 'timestamp [ns]'], [['s', ref, at(-1000)], ['s', ref, at(299_000)]]);
    videos.viewResult = () => Promise.resolve({ ...base, infoDurationSeconds: null, data: { scene_timestamps: new TextEncoder().encode(worldTimes) } });
    const view = await openReplay(videos);
    await start(view, document.body);
    await waitFor(() => { expect(document.querySelector('video')).not.toBeNull(); });
    const video = loadMetadata(document.body, 300);
    expect(await screen.findByText(/הספר מתקדם עם הווידאו/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'ניגון הקיבועים' })).not.toBeInTheDocument();
    // הקיבוע הראשון מתחיל שנייה אחרי הפריים הראשון.
    expect(selected()).toBe(0);
    video.currentTime = 1.7;
    fireEvent.timeUpdate(video);
    expect(seconds()).toHaveTextContent('1.70');
    expect(seconds()).toHaveTextContent('5,000 ms');
    expect(selected()).toBe(2);
  }, 30_000);
});
