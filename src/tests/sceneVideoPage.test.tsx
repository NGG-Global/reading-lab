import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyRole } from '../models';
import { ResearchFileMemory, SceneVideoError } from '../repositories';
import { FakeSceneVideoGateway, storedVideo } from './fakeSceneVideos';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { storeRawFiles } from './sceneGazeFixtures';

/*
 * עותק פרטי של וידאו הסצנה (שלב 18F): העתקה, צפייה ושכבת המבט. אין כאן וידאו אמיתי ואין
 * רשת: כתובות הצפייה בדויות, ונתוני הנגן נקבעים בבדיקה.
 */
const REF = '00000000-0000-4000-8000-0000000000a1';
const dataset = datasetOf({
  participants: [child('RL-C-007')],
  sessions: [session('S-1', 'RL-C-007')],
  conditions: conditionsFor('S-1', 'A'),
  recordings: [
    recording('R-1', 'S-1', null, { pupilCloudId: REF, durationSeconds: 0.3, recordedAt: '2026-12-15T08:00:00Z' }),
    recording('R-2', 'S-1', null, { pupilCloudId: null, durationSeconds: 60, recordedAt: '2026-12-15T08:10:00Z' }),
  ],
});

const fetchSpy = vi.fn();
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openAs(role: StudyRole, videos: FakeSceneVideoGateway, options: { memory?: ResearchFileMemory; archived?: boolean } = {}) {
  const auth = new FakeAuthRepository();
  auth.studies = [{ ...STUDY_A, isArchived: options.archived ?? false }];
  auth.memberships = [membershipIn(STUDY_A, { role })];
  const memory = options.memory ?? new ResearchFileMemory({ stimuli: false, enrichments: false, eye_tracking: false });
  const view = renderDatabaseApp({
    auth,
    route: '/recordings',
    dataset: () => dataset,
    sceneVideos: videos,
    researchFiles: new Map([[STUDY_A.id, memory]]),
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  await screen.findByRole('button', { name: /R-1/ });
  return view;
}
type View = Awaited<ReturnType<typeof openAs>>;

async function openSection(view: View, id = 'R-1') {
  await view.user.click(screen.getByRole('button', { name: new RegExp(id) }));
  const drawer = await screen.findByRole('dialog', { name: `הקלטה ${id}` });
  return within(drawer).getByRole('region', { name: 'וידאו הסצנה' });
}

function player(container: HTMLElement): HTMLVideoElement {
  const video = container.querySelector('video');
  if (video === null) throw new Error('no player');
  return video;
}

function loadMetadata(video: HTMLVideoElement, duration: number, size = { width: 1600, height: 1200 }) {
  for (const [name, value] of [['duration', duration], ['videoWidth', size.width], ['videoHeight', size.height]] as const) {
    Object.defineProperty(video, name, { configurable: true, value });
  }
  fireEvent.loadedMetadata(video);
}

describe('copying a scene video', () => {
  it('copies one recording after an explicit confirmation, and shows progress', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true });
    let release = () => undefined as void;
    videos.hold = ({ onProgress }) =>
      new Promise((resolve) => {
        onProgress(3_145_728);
        release = resolve;
      });
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    await view.user.click(await within(section).findByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' }));
    const dialog = await screen.findByRole('dialog', { name: 'העתקת וידאו הסצנה' });
    expect(dialog).toHaveTextContent('ההקלטה המקורית ב-Pupil Cloud אינה משתנה ואינה נמחקת');
    expect(videos.copied).toEqual([]);
    await view.user.click(within(dialog).getByRole('button', { name: 'העתקה' }));
    expect(await within(section).findByRole('status')).toHaveTextContent('הועתקו');
    expect(within(section).queryByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' })).not.toBeInTheDocument();
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(await within(section).findByText('עותק פרטי שמור')).toBeInTheDocument();
    expect(videos.copied).toEqual(['R-1']);
  });

  it('is not offered while the switch is off, and nothing can be watched', async () => {
    const view = await openAs('admin', new FakeSceneVideoGateway({ videos: [storedVideo('R-1')] }));
    const section = await openSection(view);
    expect(await within(section).findByText(/כבויות במחקר/)).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /העתקת|צפייה בווידאו$/ })).not.toBeInTheDocument();
  });

  it('needs a Pupil Cloud identifier', async () => {
    const view = await openAs('researcher', new FakeSceneVideoGateway({ enabled: true }));
    const section = await openSection(view, 'R-2');
    expect(await within(section).findByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' })).toBeDisabled();
  });

  it('explains a failure and offers another attempt', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true });
    videos.copyError = new SceneVideoError('several_videos');
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    await view.user.click(await within(section).findByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'העתקת וידאו הסצנה' })).getByRole('button', { name: 'העתקה' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent('כמה קובצי וידאו סצנה');
    expect(within(section).getByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' })).toBeEnabled();
  });

  it('can be cancelled, and stops at sign-out', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true });
    const signals: AbortSignal[] = [];
    videos.hold = ({ signal }) =>
      new Promise((_resolve, reject) => {
        signals.push(signal);
        signal.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    const start = async () => {
      await view.user.click(await within(section).findByRole('button', { name: 'העתקת הווידאו לאחסון הפרטי' }));
      await view.user.click(within(await screen.findByRole('dialog', { name: 'העתקת וידאו הסצנה' })).getByRole('button', { name: 'העתקה' }));
    };
    await start();
    await view.user.click(await within(section).findByRole('button', { name: 'ביטול ההעתקה' }));
    expect(await within(section).findByText('ההעתקה בוטלה.')).toBeInTheDocument();
    await start();
    act(() => {
      view.auth.endSessionExternally();
    });
    await waitFor(() => {
      expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    });
  });
});

describe('watching a stored copy', () => {
  it('streams the private copy, verified by the recording identifier, without choosing a file', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] });
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    await view.user.click(await within(section).findByRole('button', { name: 'צפייה בווידאו' }));
    await waitFor(() => {
      expect(section.querySelector('video')).not.toBeNull();
    });
    const video = player(section);
    expect(video.src).toBe(videos.urls[0]);
    loadMetadata(video, 0.3);
    expect(await within(section).findByText('שיוך מאומת לפי info.json')).toBeInTheDocument();
    expect(section).toHaveTextContent('אינו נשמר במחשב');
    // הכתובת הזמנית אינה מוצגת ואינה בכתובת העמוד.
    expect(document.body.textContent).not.toContain('token=');
    expect(window.location.href).not.toContain('token');
    await view.user.click(within(section).getByRole('button', { name: 'סגירת הנגן' }));
    expect(section.querySelector('video')).toBeNull();
  });

  it('renews an address that expired and continues from the same moment', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] });
    const view = await openAs('researcher', videos);
    const section = await openSection(view);
    await view.user.click(await within(section).findByRole('button', { name: 'צפייה בווידאו' }));
    await waitFor(() => {
      expect(section.querySelector('video')).not.toBeNull();
    });
    const video = player(section);
    loadMetadata(video, 0.3);
    video.currentTime = 0.2;
    fireEvent.timeUpdate(video);
    // תקלה מיד אחרי הפתיחה אינה כתובת שפגה.
    fireEvent.error(video);
    expect(await within(section).findByText(/אינו מצליח לנגן/)).toBeInTheDocument();
    expect(videos.urls).toHaveLength(1);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 1_900_000);
    fireEvent.error(video);
    await waitFor(() => {
      expect(video.src).toBe(videos.urls[1]);
    });
    video.currentTime = 0;
    loadMetadata(video, 0.3);
    expect(video.currentTime).toBeCloseTo(0.2);
    expect(within(section).queryByText(/אינו מצליח לנגן/)).not.toBeInTheDocument();
  });

  it('also plays in the classification queue', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] });
    const view = await openAs('researcher', videos);
    await view.user.click(screen.getByRole('tab', { name: /ממתינות לסיווג/ }));
    await view.user.click(await screen.findByRole('button', { name: 'צפייה בעותק השמור' }));
    await waitFor(() => {
      expect(document.querySelector('video')?.src).toBe(videos.urls[0]);
    });
    // עותק שמשכו שונה מהמתועד דורש אישור, כמו כל וידאו.
    loadMetadata(player(document.body), 50);
    expect(await screen.findByText('השיוך טרם אושר')).toBeInTheDocument();
  });

  it('is hidden from a viewer, without asking the server', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] });
    const section = await openSection(await openAs('viewer', videos));
    expect(section).toHaveTextContent('לחוקרים ולמנהלי המחקר בלבד');
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
    expect(videos.loads).toBe(0);
  });

  it('is blocked by an administrator, not by a researcher', async () => {
    const videos = new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] });
    const researcher = await openAs('researcher', videos);
    const section = await openSection(researcher);
    await within(section).findByRole('button', { name: 'צפייה בווידאו' });
    expect(within(section).queryByRole('button', { name: /חסימת הצפייה/ })).not.toBeInTheDocument();
    researcher.unmount();

    const admin = await openAs('admin', videos);
    const own = await openSection(admin);
    await admin.user.click(await within(own).findByRole('button', { name: /חסימת הצפייה/ }));
    await admin.user.click(within(await screen.findByRole('dialog', { name: 'חסימת הצפייה בעותק' })).getByRole('button', { name: 'חסימה' }));
    expect(await within(own).findByText('אין עותק שמור')).toBeInTheDocument();
  });

  it('a database without migration 0018 affects nothing else', async () => {
    const videos = new FakeSceneVideoGateway();
    videos.loadError = new SceneVideoError('not_ready');
    const section = await openSection(await openAs('researcher', videos));
    expect(await within(section).findByText(/מיגרציה 0018/)).toBeInTheDocument();
  });

  it('is explained in the demo, which has no video', async () => {
    const view = renderApp({ route: '/recordings', dataset });
    await view.user.click(await screen.findByRole('button', { name: /R-1/ }));
    const drawer = await screen.findByRole('dialog', { name: 'הקלטה R-1' });
    expect(within(drawer).getByRole('region', { name: 'וידאו הסצנה' })).toHaveTextContent('בהדגמה אין וידאו');
  });
});

describe('the gaze layer', () => {
  async function watching(kinds?: Parameters<typeof storeRawFiles>[3], size?: { width: number; height: number }, duration = 0.3) {
    const memory = new ResearchFileMemory({ stimuli: false, enrichments: false, eye_tracking: true });
    await storeRawFiles(memory, 'R-1', REF, kinds);
    const view = await openAs('researcher', new FakeSceneVideoGateway({ enabled: true, videos: [storedVideo('R-1')] }), { memory });
    const section = await openSection(view);
    await view.user.click(await within(section).findByRole('button', { name: 'צפייה בווידאו' }));
    await waitFor(() => {
      expect(section.querySelector('video')).not.toBeNull();
    });
    const video = player(section);
    loadMetadata(video, duration, size);
    return { view, section, video };
  }
  const marks = (section: HTMLElement) => [...section.querySelectorAll('[data-mark]')].map((mark) => mark.getAttribute('data-mark'));

  it('is switched on and off, and follows the time of the video', async () => {
    const { view, section, video } = await watching();
    expect(within(section).queryByTestId('scene-gaze-layer')).not.toBeInTheDocument();
    await view.user.click(within(section).getByRole('button', { name: 'הצגת המבט' }));
    await within(section).findByTestId('scene-gaze-layer');
    expect(marks(section)).toEqual(['fixation', 'gaze']);
    expect(section.querySelector('[data-mark="gaze"]')).toHaveAttribute('transform', 'translate(800 600)');
    expect(section).toHaveTextContent('להמחשה בלבד');
    video.currentTime = 0.11;
    fireEvent.timeUpdate(video);
    expect(section.querySelector('[data-mark="fixation"] circle')).toHaveAttribute('cx', '820');
    video.currentTime = 0.26;
    fireEvent.timeUpdate(video);
    expect(marks(section)).not.toContain('fixation');
    await view.user.click(within(section).getByRole('button', { name: 'הסתרת המבט' }));
    expect(within(section).queryByTestId('scene-gaze-layer')).not.toBeInTheDocument();
  });

  it('says which files are missing', async () => {
    const { view, section } = await watching(['raw_gaze']);
    await view.user.click(within(section).getByRole('button', { name: 'הצגת המבט' }));
    expect(await within(section).findByText(/נדרשים שלושה קבצים/)).toBeInTheDocument();
    expect(within(section).queryByTestId('scene-gaze-layer')).not.toBeInTheDocument();
  });

  it('is not drawn when the length or the frame size does not match', async () => {
    const long = await watching(undefined, undefined, 1.2);
    await long.view.user.click(within(long.section).getByRole('button', { name: 'הצגת המבט' }));
    expect(await within(long.section).findByText(/אינו תואם את זמני הפריימים/)).toBeInTheDocument();
    expect(within(long.section).queryByTestId('scene-gaze-layer')).not.toBeInTheDocument();
    long.view.unmount();
    const small = await watching(undefined, { width: 800, height: 600 });
    await small.view.user.click(within(small.section).getByRole('button', { name: 'הצגת המבט' }));
    expect(await within(small.section).findByText(/1600×1200/)).toBeInTheDocument();
  });

  it('is not offered without stored gaze files', async () => {
    const { section } = await watching([]);
    expect(within(section).queryByRole('button', { name: 'הצגת המבט' })).not.toBeInTheDocument();
  });
});
