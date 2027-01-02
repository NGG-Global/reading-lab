import { describe, expect, it } from 'vitest';
import type { ResearchFileSnapshot } from '../models';
import { buildDemoTimeseries } from '../services/demoRawExport';
import { readRawSamples } from '../services/rawEyeTracking';
import {
  buildSceneGazeTrack,
  fixationPointAt,
  gazePointAt,
  readSceneTimestamps,
  sceneGazeFiles,
  sceneGazeMismatch,
} from '../services/sceneGaze';
import { child, datasetOf, recording, session } from './fixtures';
import { storedRawFile } from './sceneGazeFixtures';

/** שכבת המבט מעל הווידאו (שלב 18F): זמן, מיקום וסירוב. נתונים סינתטיים בלבד. */

const REF = '00000000-0000-4000-8000-0000000000a1';
const clip = recording('R-1', 'S-1', null, { pupilCloudId: REF, durationSeconds: 0.3 });
const DATASET = datasetOf({ participants: [child('RL-C-007')], sessions: [session('S-1', 'RL-C-007')], recordings: [clip] });
const bytes = (text: string) => new TextEncoder().encode(text);

async function demoTrack(ref = REF) {
  const read = async (name: string) => {
    const result = await buildDemoTimeseries(ref, 0).find((entry) => entry.path.endsWith(`/${name}`))?.read();
    if (!result?.ok) throw new Error(name);
    return result.data;
  };
  const gaze = await readRawSamples(DATASET, await read('gaze.csv'), 'raw_gaze');
  const fixations = await readRawSamples(DATASET, await read('fixations.csv'), 'raw_fixations');
  const timestamps = readSceneTimestamps(await read('world_timestamps.csv'));
  if (!gaze.ok || !fixations.ok || timestamps === null) throw new Error('synthetic files expected');
  return { gaze: gaze.samples, fixations: fixations.samples, timestamps };
}

async function track() {
  const parts = await demoTrack();
  const built = buildSceneGazeTrack(clip, parts.gaze, parts.fixations, parts.timestamps);
  if (!built.ok) throw new Error(built.problem);
  return built.track;
}

describe('gaze over the scene video', () => {
  it('counts time from the first frame, without losing nanoseconds before the subtraction', async () => {
    const result = await track();
    expect(result.spanMs).toBe(270);
    expect([...result.gaze.timeMs.slice(0, 3)]).toEqual([0, 5, 10]);
    expect([...result.fixations.startMs]).toEqual([0, 105]);
    expect([...result.fixations.endMs]).toEqual([100, 195]);
  });

  it('shows the recorded pixel of the moment, and nothing where there is no sample', async () => {
    const result = await track();
    expect(gazePointAt(result, 52)).toEqual({ x: 800, y: 600 });
    expect(gazePointAt(result, -26)).toBeNull();
    expect(gazePointAt(result, 60_000)).toBeNull();
    // בין שני קיבועים ואחרי האחרון אין קיבוע; הסוף אינו כלול.
    expect(fixationPointAt(result, 99.9)).toEqual({ x: 800, y: 600 });
    expect(fixationPointAt(result, 100)).toBeNull();
    expect(fixationPointAt(result, 105)).toEqual({ x: 820, y: 610 });
    expect(fixationPointAt(result, 195)).toBeNull();
  });

  it('never fills a missing position or shows gaze of glasses that were taken off', async () => {
    const result = await track();
    result.gaze.x[0] = Number.NaN;
    expect(gazePointAt(result, 0)).toBeNull();
    if (result.gaze.worn === null) throw new Error('worn expected');
    result.gaze.worn[4] = 0;
    expect(gazePointAt(result, 20)).toBeNull();
    expect(gazePointAt(result, 25)).not.toBeNull();
  });

  it('refuses files of another recording and samples that are not in order', async () => {
    const own = await demoTrack();
    const other = await demoTrack('00000000-0000-4000-8000-0000000000a2');
    expect(buildSceneGazeTrack(clip, other.gaze, own.fixations, own.timestamps)).toEqual({ ok: false, problem: 'other_recording' });
    expect(buildSceneGazeTrack({ ...clip, pupilCloudId: null }, own.gaze, own.fixations, own.timestamps)).toMatchObject({ ok: false });
    own.gaze.startNs.reverse();
    expect(buildSceneGazeTrack(clip, own.gaze, own.fixations, own.timestamps)).toEqual({ ok: false, problem: 'unreadable' });
  });

  it('is not drawn on a video of another length or frame size', async () => {
    const result = await track();
    const video = { widthPx: 1600, heightPx: 1200, durationSeconds: 0.3 };
    expect(sceneGazeMismatch(result, video)).toBeNull();
    expect(sceneGazeMismatch(result, { ...video, durationSeconds: 1 })).toBe('duration');
    expect(sceneGazeMismatch(result, { ...video, widthPx: 800, heightPx: 600 })).toBe('size');
  });

  it('reads frame times strictly', () => {
    const head = 'section id,recording id,timestamp [ns]\n';
    expect(readSceneTimestamps(bytes(`${head}s,r,1767225600000000001\ns,r,1767225600000000002\n`))).toEqual({
      recordingRef: 'r',
      firstNs: 1767225600000000001n,
      lastNs: 1767225600000000002n,
    });
    for (const text of [`${head}s,r,2\ns,r,1\n`, `${head}s,r,1\ns,q,2\n`, `${head}s,r,x\n`, 'a,b\n1,2\n', head]) {
      expect(readSceneTimestamps(bytes(text))).toBeNull();
    }
  });

  it('uses the newest available file of each kind', () => {
    const files = [
      storedRawFile('f-1', 'raw_gaze', 'R-1', { storedAt: '2026-12-24T08:00:00Z' }),
      storedRawFile('f-2', 'raw_gaze', 'R-1', { storedAt: '2026-12-25T08:00:00Z' }),
      storedRawFile('f-3', 'raw_gaze', 'R-1', { storedAt: '2026-12-26T08:00:00Z', archivedAt: '2026-12-26T09:00:00Z' }),
      storedRawFile('f-4', 'raw_fixations', 'R-2'),
    ];
    const snapshot: ResearchFileSnapshot = { enabled: { stimuli: false, enrichments: false, eye_tracking: true }, files, enrichments: [], acquisitions: [], packages: [], collection: null };
    const found = sceneGazeFiles(snapshot, clip);
    expect([found.raw_gaze?.id, found.raw_fixations, found.scene_timestamps]).toEqual(['f-2', null, null]);
    expect(sceneGazeFiles(null, clip).raw_gaze).toBeNull();
  });
});
