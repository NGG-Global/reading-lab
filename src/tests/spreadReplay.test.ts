import { describe, expect, it } from 'vitest';
import { buildFixationDataset } from '../services/fixationDataset';
import { viewableImages } from '../services/observationView';
import { atSeconds, mappedGazeAt, readMappedGaze, replayMoment, replayRecordings, trackAt, type ReplayRecording } from '../services/spreadReplay';
import { at } from './fixtures';
import { analyzeLocal, localExportFiles, localFixture, localGroups, localInput } from './localFixtures';
import { BASE_NS, csvText, NS_PER_MS } from './pupilFixtures';

/** הקיבועים והמבט על תמונת הספר לפי הזמן (שלב 19B). */

const ms = (value: number) => BASE_NS + BigInt(value) * NS_PER_MS;
const HEADERS = [
  'section id', 'recording id', 'timestamp [ns]', 'gaze detected in reference image',
  'gaze position in reference image x [px]', 'gaze position in reference image y [px]', 'fixation id',
];

async function recordings(verified = true): Promise<ReplayRecording[]> {
  const fixture = localFixture();
  const loaded = await localGroups(localExportFiles(fixture));
  const input = localInput(fixture.dataset, fixture.child, loaded);
  const measurement = verified ? input.measurement : { ...input.measurement, verifications: {} };
  const analysis = analyzeLocal(fixture.dataset, { ...input, measurement });
  const observations = buildFixationDataset({
    dataset: fixture.dataset, analysis, analyses: [], saved: null, runCode: null, verifications: measurement.verifications,
  });
  return replayRecordings(observations, viewableImages(fixture.dataset, analysis.pupilGroups, observations));
}

describe('fixations over the book in time', () => {
  it('holds, per recording, only fixations with a verified position', async () => {
    const found = await recordings();
    expect(found).toHaveLength(2);
    const hebrew = at(found.filter((entry) => entry.printedLanguage === 'hebrew'), 0);
    // 11 קיבועים, מהם אחד מחוץ לתמונת הייחוס ואחד בלי מיפוי.
    expect(at(hebrew.tracks, 0).points).toHaveLength(9);
    expect(hebrew.firstNs).toBe(ms(0));
    expect(await recordings(false)).toEqual([]);
  });

  it('shows the fixation of the moment, and none between fixations or while mapping is missing', async () => {
    const hebrew = at((await recordings()).filter((entry) => entry.printedLanguage === 'hebrew'), 0);
    const track = at(hebrew.tracks, 0);
    const orderAt = (value: number) => replayMoment(track, ms(value)).current?.order ?? null;
    expect([-1, 0, 599, 600, 605, 5700, 5865].map(orderAt)).toEqual([null, 1, 1, null, 2, null, 4]);
    expect(replayMoment(track, ms(5700)).points.map((point) => point.order)).toEqual([1, 2]);
    expect(replayMoment(track, ms(60_000)).points).toHaveLength(6);
  });

  it('follows the image the gaze moved to, and says when two exports disagree', async () => {
    const [first, second] = (await recordings()).map((entry) => at(entry.tracks, 0));
    if (first === undefined || second === undefined) throw new Error('fixture');
    const later = { ...second, points: second.points.map((entry) => ({ ...entry, startNs: entry.startNs + ms(20_000) - ms(0), endNs: entry.endNs + ms(20_000) - ms(0) })) };
    expect(trackAt([first, later], ms(-5))).toEqual({ track: first, ambiguous: false });
    expect(trackAt([first, later], ms(15_000)).track).toBe(first);
    expect(trackAt([first, later], ms(20_000))).toEqual({ track: later, ambiguous: false });
    expect(trackAt([first, second], ms(100)).ambiguous).toBe(true);
    expect(trackAt([], ms(0))).toEqual({ track: null, ambiguous: false });
  });

  it('keeps nanoseconds above 2^53', () => {
    expect(atSeconds(BASE_NS + 1n, 0.25)).toBe(BASE_NS + 250_000_001n);
  });
});

describe('mapped gaze', () => {
  const read = (rows: string[][], headers = HEADERS, options = {}) =>
    readMappedGaze(new TextEncoder().encode(csvText(headers, rows, options)), 'rec-a', new AbortController().signal);
  const row = (ref: string, time: number, detected: string, x: string, y: string) => ['s', ref, String(ms(time)), detected, x, y, '1'];

  it('reads one recording, and never fills a gap or an unmapped sample', async () => {
    const gaze = await read([row('rec-a', 10, 'True', '6', '7'), row('rec-b', 5, 'True', '1', '1'), row('rec-a', 0, 'true', '4.5', '5'), row('rec-a', 100, 'False', '90', '90')]);
    if (gaze === null) throw new Error('not read');
    expect(gaze.timeNs).toHaveLength(3);
    expect(mappedGazeAt(gaze, ms(2))).toEqual({ x: 4.5, y: 5 });
    expect(mappedGazeAt(gaze, ms(35))).toEqual({ x: 6, y: 7 });
    expect(mappedGazeAt(gaze, ms(36))).toBeNull();
    expect(mappedGazeAt(gaze, ms(100))).toBeNull();
  });

  it('reads quoted files the same way and refuses scene-camera gaze', async () => {
    expect((await read([row('rec-a', 0, 'true', '4', '5')], HEADERS, { quoteAll: true }))?.x[0]).toBe(4);
    expect(await read([['s', 'rec-a', String(ms(0)), '800', '600']], ['section id', 'recording id', 'timestamp [ns]', 'gaze x [px]', 'gaze y [px]'])).toBeNull();
  });
});
