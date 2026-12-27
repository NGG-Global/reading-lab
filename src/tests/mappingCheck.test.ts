import { describe, expect, it } from 'vitest';
import type { FrameMapping } from '../services/bookMapping';
import { compareWithPupil, sampleFixations, summarizeCheck, type CheckedFixation } from '../services/mappingCheck';
import type { SceneGazeTrack } from '../services/sceneGaze';
import type { ReplayRecording } from '../services/spreadReplay';

const ZERO = 1_767_225_600_000_000_000n;
const at = (seconds: number) => ZERO + BigInt(seconds * 1_000) * 1_000_000n;

function track(count: number): SceneGazeTrack {
  const starts = Float64Array.from({ length: count }, (_, index) => index * 500);
  return {
    spanMs: count * 500,
    gaze: { timeMs: new Float64Array(), x: new Float64Array(), y: new Float64Array(), worn: null },
    fixations: { startMs: starts, endMs: starts.map((start) => start + 400), x: starts.map((_, index) => (index === 1 ? Number.NaN : index)), y: starts },
  };
}
const mapping = (pageId: string, x: number, y: number, isAmbiguous = false): FrameMapping => ({
  pageId,
  places: 40,
  isAmbiguous,
  points: [{ status: 'mapped', x, y, spreadPx: 1, nearbyMatches: 9 }],
});
const checked = (seconds: number, found: FrameMapping | null): CheckedFixation => ({ seconds, at: { x: 0, y: 0 }, mapping: found });

/** קיבוע אחד לכל תמונה, בחלון של 400 אלפיות סביב השנייה הנתונה. */
function replayOf(entries: { imageId: string; seconds: number; x: number; y: number }[]): ReplayRecording {
  return {
    recordingId: 'R-1',
    tracks: entries.map(({ imageId, seconds, x, y }) => ({
      groupId: `${imageId}-${String(seconds)}`,
      view: { image: { id: imageId } },
      points: [{ point: { x, y }, startNs: at(seconds - 0.2), endNs: at(seconds + 0.2) }],
    })),
  } as unknown as ReplayRecording;
}

describe('checking the experimental mapping', () => {
  it('samples along the whole recording and skips fixations without a position', () => {
    expect(sampleFixations(track(4)).map((entry) => entry.seconds)).toEqual([0.2, 1.2, 1.7]);
    const sampled = sampleFixations(track(101), 10);
    expect(sampled).toHaveLength(10);
    expect(sampled[0]?.seconds).toBeLessThan(5);
    expect(sampled.at(-1)?.seconds).toBeGreaterThan(45);
  });

  it('separates an unrecognised frame from a fixation outside the image', () => {
    const off: FrameMapping = { ...mapping('A', 0, 0), points: [{ status: 'off_page' }] };
    const weak: FrameMapping = { ...mapping('A', 0, 0), points: [{ status: 'unsupported' }] };
    expect(summarizeCheck([checked(1, mapping('A', 1, 1, true)), checked(2, off), checked(3, weak), checked(4, null)])).toEqual({
      checked: 4, mapped: 1, offPage: 1, unsupported: 1, notFound: 1, ambiguous: 1,
    });
  });

  it('compares with Pupil Cloud as a share of the image width', () => {
    const images = [{ id: 'A', widthPx: 1000 }, { id: 'B', widthPx: 1000 }];
    const replay = replayOf([
      { imageId: 'A', seconds: 1, x: 100, y: 100 },
      { imageId: 'A', seconds: 2, x: 200, y: 200 },
      { imageId: 'B', seconds: 3, x: 300, y: 300 },
      { imageId: 'A', seconds: 4, x: 400, y: 400 },
    ]);
    const result = compareWithPupil(
      [checked(1, mapping('A', 103, 104)), checked(2, mapping('A', 220, 200)), checked(3, mapping('A', 300, 300)), checked(4, null), checked(9, mapping('A', 1, 1))],
      replay, ZERO, images,
    );
    expect(result).toEqual({ compared: 2, medianShare: 0.005, p90Share: 0.02, otherImage: 1, onlyPupil: 1 });
    expect(compareWithPupil([], replay, ZERO, images)).toMatchObject({ compared: 0, medianShare: null });
  });
});
