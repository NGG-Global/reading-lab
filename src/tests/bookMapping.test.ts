import { beforeAll, describe, expect, it } from 'vitest';
import { createBookMapper, MIN_PLACES, type BookMapper, type FrameMapping } from '../services/bookMapping';
import { distortPoint, parseSceneCamera, undistortPoint } from '../services/cameraModel';
import { applyHomography, findHomography, fitHomography } from '../services/homography';
import { detectFeatures, toGray } from '../services/imageFeatures';
import { createSeededRandom } from '../utils/random';
import { pointsOnPage, SYNTHETIC_CAMERA, syntheticScene, syntheticSpread, type SceneOptions, type ScenePose } from './bookSceneFixtures';

/* המיפוי הניסיוני על תמונות סינתטיות שבהן המקום הנכון ידוע. אינו מעיד על הקלטה אמיתית. */

const PAGES = [100, 101, 102, 103, 104].map((seed) => syntheticSpread(seed));
const TARGET = 3;
let mapper: BookMapper;
beforeAll(() => {
  mapper = createBookMapper(
    PAGES.map((image, index) => ({ id: `P${String(index)}`, widthPx: image.width * 2, heightPx: image.height * 2, image })),
    SYNTHETIC_CAMERA,
  );
});

function measure(pose: ScenePose, options: SceneOptions = {}, by: BookMapper = mapper) {
  const page = PAGES[TARGET];
  if (page === undefined) throw new Error('fixture');
  const { frame, truth } = syntheticScene(page, pose, options);
  const points = pointsOnPage(truth);
  const mapping = by.locate(frame, points);
  // השגיאה כחלק מרוחב התמונה; התמונה השמורה גדולה פי שניים מזו שנמסרה.
  const errors = points
    .flatMap((point, index) => {
      const found = mapping?.points[index];
      return found?.status === 'mapped' ? [Math.hypot(found.x / 2 - point.page.x, found.y / 2 - point.page.y) / page.width] : [];
    })
    .sort((a, b) => a - b);
  return { mapping, points, errors, median: errors[Math.floor(errors.length / 2)] ?? 1, worst: errors.at(-1) ?? 1 };
}

describe('mapping a scene frame to a book image', () => {
  it.each<[string, ScenePose, SceneOptions]>([
    ['from above', { distance: 1.1, pitch: 0, yaw: 0, roll: 0 }, {}],
    ['at a reading angle', { distance: 1.3, pitch: -35, yaw: 8, roll: 10 }, {}],
    ['steep', { distance: 1.3, pitch: -50, yaw: 10, roll: -15 }, {}],
    ['upside down', { distance: 1.4, pitch: 30, yaw: 0, roll: 180 }, {}],
    ['blurred', { distance: 1.3, pitch: -35, yaw: 0, roll: 5 }, { blur: 3 }],
    ['noisy', { distance: 1.3, pitch: -35, yaw: 0, roll: 5 }, { noise: 14 }],
  ])('finds the right image and place: %s', (_name, pose, options) => {
    const { mapping, points, errors, median, worst } = measure(pose, options);
    expect(mapping?.pageId).toBe('P3');
    expect(mapping?.isAmbiguous).toBe(false);
    expect(errors.length).toBeGreaterThan(points.length * 0.9);
    expect(median).toBeLessThan(0.003);
    expect(worst).toBeLessThan(0.01);
  });

  it('follows a slightly curved page, and gives no place where the book is covered', () => {
    const curved = measure({ distance: 1.3, pitch: -35, yaw: 0, roll: 5 }, { curl: 0.03 });
    expect(curved.mapping?.pageId).toBe('P3');
    expect(curved.median).toBeLessThan(0.01);
    const covered = measure({ distance: 1.3, pitch: -35, yaw: 0, roll: 5 }, { covered: 0.5 });
    expect(covered.mapping?.points.filter((point) => point.status === 'unsupported').length).toBeGreaterThan(5);
    expect(covered.worst).toBeLessThan(0.01);
  });

  it('recognises nothing in another book, an empty table or a mirrored book', () => {
    const pose = { distance: 1.3, pitch: -35, yaw: 0, roll: 5 };
    for (const seed of [900, 901, 902]) expect(mapper.locate(syntheticScene(syntheticSpread(seed), pose).frame, [])).toBeNull();
    const blank = { width: 1600, height: 1200, data: new Uint8Array(1600 * 1200).fill(120) };
    expect(mapper.locate(blank, [{ x: 800, y: 600 }])).toBeNull();
    const page = PAGES[TARGET];
    if (page === undefined) throw new Error('fixture');
    const mirrored = { ...page, data: page.data.map((_, index) => page.data[Math.floor(index / page.width) * page.width + page.width - 1 - (index % page.width)] ?? 0) };
    expect(mapper.locate(syntheticScene(mirrored, pose).frame, [])).toBeNull();
  });

  it('marks two editions of the same image as ambiguous', () => {
    const page = PAGES[TARGET];
    if (page === undefined) throw new Error('fixture');
    const twins = createBookMapper(['A', 'B'].map((id) => ({ id, widthPx: page.width, heightPx: page.height, image: page })), SYNTHETIC_CAMERA);
    expect(measure({ distance: 1.2, pitch: -20, yaw: 0, roll: 0 }, {}, twins).mapping?.isAmbiguous).toBe(true);
  });

  it('puts a point beside the book off the page, and repeats exactly', () => {
    const page = PAGES[TARGET];
    if (page === undefined) throw new Error('fixture');
    const { frame } = syntheticScene(page, { distance: 1.9, pitch: -30, yaw: 0, roll: 0 });
    const run = (): FrameMapping | null => mapper.locate(frame, [{ x: 40, y: 600 }, { x: 800, y: 600 }]);
    const first = run();
    expect(first?.points.map((point) => point.status)).toEqual(['off_page', 'mapped']);
    expect(first?.places).toBeGreaterThanOrEqual(MIN_PLACES);
    expect(run()).toEqual(first);
  });
});

describe('the parts of the calculation', () => {
  it('recovers a homography among wrong pairs', () => {
    const truth = [1.1, 0.2, 30, -0.1, 0.9, 12, 0.0002, 0.0001, 1];
    const random = createSeededRandom(5);
    const from = Array.from({ length: 80 }, () => ({ x: random.next() * 900, y: random.next() * 700 }));
    const to = from.map(({ x, y }, index) => (index % 2 === 0 ? applyHomography(truth, x, y) : { x: random.next() * 900, y: random.next() * 700 }));
    const pairs = {
      count: 80,
      fromX: Float64Array.from(from, (point) => point.x),
      fromY: Float64Array.from(from, (point) => point.y),
      toX: Float64Array.from(to, (point) => point.x),
      toY: Float64Array.from(to, (point) => point.y),
    };
    const found = findHomography(pairs, 2, () => random.next());
    const at = applyHomography(found?.h ?? [], 400, 300);
    const expected = applyHomography(truth, 400, 300);
    expect(at.x).toBeCloseTo(expected.x, 0);
    expect(at.y).toBeCloseTo(expected.y, 0);
    expect(found?.inliers.length).toBeGreaterThanOrEqual(40);
    expect(fitHomography(pairs, [0, 0, 0, 0])).toBeNull();
  });

  it('reads the documented camera fields only, and removes the lens distortion', () => {
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const matrix = [[890, 0, 805], [0, 890, 595], [0, 0, 1]];
    const dist = [...SYNTHETIC_CAMERA.distortion];
    expect(parseSceneCamera(encode({ camera_matrix: matrix, dist_coefs: dist, serial_number: 'IGNORED' }))).toEqual(SYNTHETIC_CAMERA);
    expect(parseSceneCamera(encode({ camera_matrix: matrix, dist_coefs: [dist] }))).toEqual(SYNTHETIC_CAMERA);
    expect(parseSceneCamera(encode({ camera_matrix: matrix, distortion_coefficients: dist }))).toBeNull();
    expect(parseSceneCamera(encode({ camera_matrix: matrix, dist_coefs: dist.slice(0, 5) }))).toBeNull();
    expect(parseSceneCamera(new TextEncoder().encode('{'))).toBeNull();
    const straight = undistortPoint(SYNTHETIC_CAMERA, 150, 1100);
    const back = distortPoint(SYNTHETIC_CAMERA, straight?.x ?? 0, straight?.y ?? 0);
    expect(back.x).toBeCloseTo(150, 2);
    expect(back.y).toBeCloseTo(1100, 2);
  });

  it('finds no features in an image too small for them', () => {
    expect(detectFeatures(toGray(new Uint8Array(30 * 30 * 4), 30, 30), 100).count).toBe(0);
  });
});
