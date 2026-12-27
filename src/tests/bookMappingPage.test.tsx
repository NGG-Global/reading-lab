import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as frameSourceModule from '../services/frameSource';
import { generateDemoDataset } from '../services/demoData';
import { FrameSourceError } from '../services/frameSource';
import { syntheticScene, syntheticSpread, SYNTHETIC_CAMERA } from './bookSceneFixtures';
import { FakeSceneVideoGateway } from './fakeSceneVideos';
import { fixture, openExplorer, storedStudy } from './eyeTrackingSteps';
import type { RecordingView } from '../repositories';
import { renderApp } from './renderApp';
import { STUDY_A } from './renderDatabaseApp';
import { FAKE_MP4, viewEntries } from './recordingViewFixtures';

/* הלשונית "מיפוי ניסיוני" (שלב 20A), עם המנוע עצמו על פריים סינתטי. jsdom אינו מפענח וידאו. */

const source = vi.hoisted(() => ({ frameAt: vi.fn(), close: vi.fn(), open: vi.fn(), decode: vi.fn() }));
vi.mock('../services/frameSource', async (original) => ({
  ...(await original<typeof frameSourceModule>()),
  openFrameSource: source.open,
  decodeBookImage: source.decode,
}));
vi.mock('../hooks/useReferenceImageStore', () => ({
  useReferenceImageStore: () => ({ get: (sha256: string) => ({ sha256, dataUrl: `data:${sha256}` }), stateOf: () => 'loaded' }),
  useStoredReferenceImages: () => undefined,
}));

const fetchSpy = vi.fn();
const page = syntheticSpread(31);
const scene = syntheticScene(page, { distance: 1.2, pitch: -25, yaw: 0, roll: 3 });
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:view');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', fetchSpy);
  source.frameAt.mockImplementation(() => Promise.resolve({ ...scene.frame, data: scene.frame.data.slice() }));
  source.open.mockImplementation(() => Promise.resolve({ frameAt: source.frameAt, close: source.close }));
  let decoded = 0;
  source.decode.mockImplementation(() => Promise.resolve(syntheticSpread(31 + (decoded += 1) - 1)));
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const videos = new FakeSceneVideoGateway();
  const ref = fixture.child.hebrewRef;
  const camera = { camera_matrix: [[SYNTHETIC_CAMERA.fx, 0, SYNTHETIC_CAMERA.cx], [0, SYNTHETIC_CAMERA.fy, SYNTHETIC_CAMERA.cy], [0, 0, 1]], dist_coefs: SYNTHETIC_CAMERA.distortion };
  const entries = await viewEntries(ref);
  // jsdom: ה-`Uint8Array` של `TextEncoder` אינו זה של הסביבה.
  const bytesOf = (name: string) => Uint8Array.from(entries.find((entry) => entry.name === `rec/${name}`)?.data ?? []);
  const view: RecordingView = {
    video: new Blob([FAKE_MP4], { type: 'video/mp4' }),
    infoDurationSeconds: null,
    data: {
      raw_gaze: bytesOf('gaze.csv'),
      raw_fixations: bytesOf('fixations.csv'),
      scene_timestamps: bytesOf('world_timestamps.csv'),
      scene_camera: Uint8Array.from(new TextEncoder().encode(JSON.stringify(camera))),
    },
  };
  videos.viewResult = () => Promise.resolve(view);
  const study = await storedStudy();
  const app = await openExplorer(study, { sceneVideos: videos });
  await app.user.click(screen.getByRole('tab', { name: 'מיפוי ניסיוני' }));
  const recording = study.dataset.recordings.find((entry) => entry.pupilCloudId === ref);
  await app.user.selectOptions(await screen.findByLabelText('הקלטה למיפוי'), recording?.id ?? '');
  return app;
}

async function openVideo(app: Awaited<ReturnType<typeof open>>, duration = 0.3) {
  await app.user.click(screen.getByRole('button', { name: 'צפייה בווידאו מ-Pupil Cloud' }));
  await app.user.click(await screen.findByRole('button', { name: 'פתיחת הווידאו' }));
  await waitFor(() => { expect(document.querySelector('video')).not.toBeNull(); });
  const video = document.querySelector('video');
  if (video === null) throw new Error('no player');
  for (const [name, value] of [['duration', duration], ['videoWidth', 1600], ['videoHeight', 1200]] as const) {
    Object.defineProperty(video, name, { configurable: true, value });
  }
  fireEvent.loadedMetadata(video);
  // אורך הווידאו הסינתטי שונה מאורך ההקלטה, ולכן נדרש אישור ידני.
  await app.user.click(await screen.findByRole('checkbox', { name: /ההקלטה/ }));
}

describe('the experimental mapping tab', () => {
  it('needs no enrichment: recognises the spread, places the gaze and checks a sample without saving', async () => {
    const app = await open();
    const area = screen.getByRole('region', { name: 'המקום על תמונת הספר' });
    expect(within(area).getByRole('button', { name: 'התחלת המיפוי' })).toBeDisabled();
    expect(screen.getByText(/אינן נשמרות, אינן נכנסות לניתוח/)).toBeInTheDocument();
    await openVideo(app);
    const start = within(area).getByRole('button', { name: 'התחלת המיפוי' });
    await waitFor(() => { expect(start).toBeEnabled(); });
    await app.user.click(start);
    const moment = await screen.findByTestId('mapping-moment');
    expect(moment).toHaveTextContent(/מקומות תואמים/);
    await waitFor(() => { expect(screen.getByTestId('mapping-moment')).toHaveTextContent('מבט (עיגול שחור)'); });
    expect(area).not.toHaveTextContent('כיול המצלמה');
    await app.user.click(within(area).getByRole('button', { name: 'בדיקת מדגם מההקלטה' }));
    await within(area).findByRole('button', { name: 'בדיקה חוזרת' });
    expect(area).toHaveTextContent('קיבלו מקום על תמונת ספר');
    expect(area).toHaveTextContent('להשוואה מול Pupil Cloud יש לפתוח');
    expect(app.databaseOf(STUDY_A.id).saveCount).toBe(0);
    // מעבר לשונית סוגר את קריאת הפריימים.
    await app.user.click(screen.getByRole('tab', { name: 'פיקסציות' }));
    expect(source.close).toHaveBeenCalled();
  });

  it('says that no image was recognised, and explains a video of another size', async () => {
    source.open.mockImplementationOnce(() => Promise.reject(new FrameSourceError('size')));
    const blank = { width: 1600, height: 1200, data: new Uint8Array(1600 * 1200) };
    source.frameAt.mockImplementation(() => Promise.resolve({ ...blank, data: blank.data.slice() }));
    const app = await open();
    await openVideo(app);
    const start = screen.getByRole('button', { name: 'התחלת המיפוי' });
    await waitFor(() => { expect(start).toBeEnabled(); });
    await app.user.click(start);
    expect(await screen.findByText(/גודל הפריים אינו 1600×1200/)).toBeInTheDocument();
    await app.user.click(start);
    expect(await screen.findByText(/אף תמונה של הספר לא זוהתה/)).toHaveTextContent('אין בכך עדות להסטת מבט');
  });

  it('opens in the demo with nothing to map', async () => {
    const { user } = renderApp({ route: '/eye-tracking', dataset: generateDemoDataset({ referenceDate: '2026-12-15' }) });
    await user.click(await screen.findByRole('tab', { name: 'מיפוי ניסיוני' }));
    expect(await screen.findByRole('button', { name: 'התחלת המיפוי' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'צפייה בווידאו מ-Pupil Cloud' })).not.toBeInTheDocument();
  });
});
