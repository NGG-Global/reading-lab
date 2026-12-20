import { describe, expect, it } from 'vitest';
import type { AoiCategory, AoiOverlapResolution, AoiPoint, AoiRegion } from '../models';
import {
  aoiGeometrySha256,
  buildRegion,
  createAoiClassifier,
  findOverlaps,
  normalizeCoordinate,
  parseExactDecimal,
  regionContains,
  regionsOverlap,
  validateAoiGeometry,
  type AoiGeometryInput,
  type AoiPointOutcome,
  type Rational,
} from '../services/aoiGeometry';
import { encodeRgbPng } from '../services/syntheticImages';
import { createSeededRandom } from '../utils/random';
import { sha256HexSync } from '../utils/sha256';
import { at } from './fixtures';

const W = 400;
const H = 300;

function rect(id: string, category: AoiCategory, x0: number, y0: number, x1: number, y1: number): AoiRegion {
  return buildRegion(id, category, 'rectangle', [{ x: x0, y: y0 }, { x: x1, y: y1 }], W, H);
}

function poly(id: string, category: AoiCategory, points: AoiPoint[]): AoiRegion {
  return buildRegion(id, category, 'polygon', points, W, H);
}

function q(text: string): Rational {
  const value = parseExactDecimal(text);
  if (value === null) throw new Error(`not a number: ${text}`);
  return value;
}

function inside(region: AoiRegion, x: string, y: string): boolean {
  return regionContains(region, q(x), q(y));
}

function geometry(regions: AoiRegion[], resolutions: AoiOverlapResolution[] = []): AoiGeometryInput {
  return { imageSha256: 'a'.repeat(64), imageWidthPx: W, imageHeightPx: H, regions, resolutions };
}

function codes(input: AoiGeometryInput): string[] {
  return validateAoiGeometry(input).issues.map((issue) => issue.code);
}

describe('exact decimal coordinates', () => {
  it('reads plain and scientific notation without rounding', () => {
    expect(parseExactDecimal('12.5')).toEqual({ n: 125n, d: 10n });
    expect(parseExactDecimal('-3')).toEqual({ n: -3n, d: 1n });
    expect(parseExactDecimal('1.25e2')).toEqual({ n: 125n, d: 1n });
    expect(parseExactDecimal('.5')).toEqual({ n: 5n, d: 10n });
    expect(parseExactDecimal('7.')).toEqual({ n: 7n, d: 1n });
    expect(parseExactDecimal('2.5E-3')).toEqual({ n: 25n, d: 10000n });
  });

  it('rejects text that is not a number and absurd exponents', () => {
    for (const text of ['', '.', '-', 'abc', '1e', '1,5', '1e999', 'NaN']) {
      expect(parseExactDecimal(text)).toBeNull();
    }
  });

  it('normalises like numeric rounding to nine decimals, half up', () => {
    expect(normalizeCoordinate(1, 3)).toBe(0.333333333);
    expect(normalizeCoordinate(2, 3)).toBe(0.666666667);
    // 1 / 1024 = 0.0009765625 – an exact half at the tenth decimal.
    expect(normalizeCoordinate(1, 1024)).toBe(0.000976563);
    expect(normalizeCoordinate(0, 400)).toBe(0);
    expect(normalizeCoordinate(400, 400)).toBe(1);
    expect(normalizeCoordinate(100, 400)).toBe(0.25);
  });
});

describe('boundary rule for rectangles', () => {
  const box = rect('R1', 'print', 10, 10, 20, 20);

  it('includes the left and top edges and excludes the right and bottom edges', () => {
    expect(inside(box, '15', '15')).toBe(true);
    expect(inside(box, '10', '15')).toBe(true);
    expect(inside(box, '15', '10')).toBe(true);
    expect(inside(box, '20', '15')).toBe(false);
    expect(inside(box, '15', '20')).toBe(false);
    expect(inside(box, '10', '10')).toBe(true);
    expect(inside(box, '20', '10')).toBe(false);
    expect(inside(box, '10', '20')).toBe(false);
    expect(inside(box, '20', '20')).toBe(false);
    expect(inside(box, '9.999', '15')).toBe(false);
  });

  it('decides points closer to an edge than floating point can represent', () => {
    // As a double, 19.99999999999999999999 is 20 – the exact reading keeps it inside.
    expect(inside(box, '19.99999999999999999999', '15')).toBe(true);
    expect(inside(box, '20.00000000000000000001', '15')).toBe(false);
    expect(inside(box, '15', '9.99999999999999999999')).toBe(false);
  });

  it('covers exactly the pixels x0 … x1−1 and y0 … y1−1', () => {
    let count = 0;
    for (let x = 0; x <= 30; x += 1) {
      for (let y = 0; y <= 30; y += 1) {
        const hit = inside(box, String(x), String(y));
        if (hit) count += 1;
        expect(hit).toBe(x >= 10 && x < 20 && y >= 10 && y < 20);
      }
    }
    expect(count).toBe(100);
  });
});

describe('boundary rule for polygons', () => {
  const triangle = poly('R1', 'print', [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ]);

  it('applies the same perturbation rule on sloped edges and vertices', () => {
    expect(inside(triangle, '2', '2')).toBe(true);
    expect(inside(triangle, '5', '5')).toBe(false); // on the hypotenuse
    expect(inside(triangle, '4.9', '5')).toBe(true);
    expect(inside(triangle, '0', '5')).toBe(true); // left edge
    expect(inside(triangle, '5', '0')).toBe(true); // top edge
    expect(inside(triangle, '0', '0')).toBe(true);
    expect(inside(triangle, '10', '0')).toBe(false);
    expect(inside(triangle, '0', '10')).toBe(false);
  });

  it('handles a ray through a vertex', () => {
    const diamond = poly('R1', 'print', [
      { x: 5, y: 0 },
      { x: 10, y: 5 },
      { x: 5, y: 10 },
      { x: 0, y: 5 },
    ]);
    expect(inside(diamond, '2', '5')).toBe(true);
    expect(inside(diamond, '7', '5')).toBe(true);
    expect(inside(diamond, '0', '5')).toBe(true);
    expect(inside(diamond, '10', '5')).toBe(false);
    // (5 + ε, δ) with δ ≪ ε lies to the right of the top vertex, outside.
    expect(inside(diamond, '5', '0')).toBe(false);
    expect(inside(diamond, '5', '0.001')).toBe(true);
    expect(inside(diamond, '5', '10')).toBe(false);
    expect(inside(diamond, '1', '1')).toBe(false);
  });

  it('excludes the notch of a concave polygon', () => {
    const u = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 30 },
      { x: 20, y: 30 },
      { x: 20, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 30 },
      { x: 0, y: 30 },
    ]);
    expect(inside(u, '5', '20')).toBe(true);
    expect(inside(u, '25', '20')).toBe(true);
    expect(inside(u, '15', '20')).toBe(false);
    expect(inside(u, '15', '5')).toBe(true);
    expect(inside(u, '10', '20')).toBe(false); // right edge of the left arm
    expect(inside(u, '20', '20')).toBe(true); // left edge of the right arm
  });

  it('assigns every point of a tiled square to exactly one tile, boundaries included', () => {
    const tiles = [
      poly('R1', 'print', [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 0, y: 20 },
      ]),
      poly('R2', 'illustration', [
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ]),
    ];
    for (let x = 0; x < 20; x += 0.5) {
      for (let y = 0; y < 20; y += 0.5) {
        const owners = tiles.filter((tile) => inside(tile, String(x), String(y)));
        expect(owners).toHaveLength(1);
      }
    }
    expect(regionsOverlap(at(tiles, 0), at(tiles, 1))).toBe(false);
  });
});

describe('overlap detection', () => {
  it('finds a positive-area overlap and ignores touching edges and corners', () => {
    const a = rect('R1', 'print', 0, 0, 10, 10);
    expect(regionsOverlap(a, rect('R2', 'print', 0, 0, 10, 10))).toBe(true);
    expect(regionsOverlap(a, rect('R2', 'print', 2, 2, 4, 4))).toBe(true);
    expect(regionsOverlap(a, rect('R2', 'print', 9, 9, 20, 20))).toBe(true);
    expect(regionsOverlap(a, rect('R2', 'print', 10, 0, 20, 10))).toBe(false);
    expect(regionsOverlap(a, rect('R2', 'print', 10, 10, 20, 20))).toBe(false);
    expect(regionsOverlap(a, rect('R2', 'print', 0, 10, 10, 11))).toBe(false);
  });

  it('finds a crossing with no vertex of either region inside the other', () => {
    const horizontal = rect('R1', 'print', 0, 40, 100, 60);
    const vertical = rect('R2', 'illustration', 40, 0, 60, 100);
    expect(regionsOverlap(horizontal, vertical)).toBe(true);
  });

  it('separates interlocking polygons that only share edges', () => {
    const left = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 5, y: 5 },
      { x: 5, y: 10 },
      { x: 0, y: 10 },
    ]);
    const right = poly('R2', 'illustration', [
      { x: 10, y: 5 },
      { x: 10, y: 10 },
      { x: 5, y: 10 },
      { x: 5, y: 5 },
    ]);
    expect(regionsOverlap(left, right)).toBe(false);
    const moved = poly('R3', 'illustration', [
      { x: 9, y: 4 },
      { x: 10, y: 4 },
      { x: 10, y: 10 },
      { x: 9, y: 10 },
    ]);
    expect(regionsOverlap(left, moved)).toBe(true);
  });

  it('lists overlaps with the categories and resolutions of each pair', () => {
    const regions = [
      rect('R1', 'illustration', 0, 0, 100, 100),
      rect('R2', 'other_print', 20, 20, 40, 30),
      rect('R3', 'illustration', 50, 50, 150, 150),
    ];
    const overlaps = findOverlaps(regions, [{ regionA: 'R1', regionB: 'R2', winner: 'R2' }]);
    expect(overlaps).toEqual([
      { regionA: 'R1', regionB: 'R2', incompatible: true, winner: 'R2' },
      { regionA: 'R1', regionB: 'R3', incompatible: false, winner: null },
    ]);
  });
});

describe('geometry validation', () => {
  it('accepts a valid set', () => {
    const report = validateAoiGeometry(geometry([rect('R1', 'print', 0, 0, 10, 10)]));
    expect(report.issues).toEqual([]);
    expect(report.approvable).toBe(true);
  });

  it('rejects invalid polygons', () => {
    const bowtie = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]);
    expect(codes(geometry([bowtie]))).toEqual(['polygon_self_intersecting']);
    const repeated = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
    ]);
    expect(codes(geometry([repeated]))).toEqual(['polygon_repeated_vertex']);
    const spike = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 0 },
      { x: 5, y: 10 },
    ]);
    expect(codes(geometry([spike]))).toEqual(['polygon_self_intersecting']);
    const flat = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
    ]);
    expect(validateAoiGeometry(geometry([flat])).savable).toBe(false);
    const touching = poly('R1', 'print', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 5, y: 0 },
      { x: 0, y: 10 },
    ]);
    expect(codes(geometry([touching]))).toContain('polygon_self_intersecting');
  });

  it('rejects coordinates that are not whole pixels or leave the image', () => {
    const fractional = { ...rect('R1', 'print', 0, 0, 10, 10), points: [{ x: 0.5, y: 0 }, { x: 10, y: 10 }] };
    expect(codes(geometry([fractional]))).toEqual(['coordinate_not_integer']);
    expect(codes(geometry([rect('R1', 'print', 0, 0, 401, 10)]))).toEqual(['coordinate_out_of_bounds']);
    expect(codes(geometry([rect('R1', 'print', 10, 10, 5, 20)]))).toEqual(['rectangle_corners_invalid']);
    const shifted = { ...rect('R1', 'print', 0, 0, 10, 10), normalized: [{ x: 0, y: 0 }, { x: 0.03, y: 0.03 }] };
    expect(codes(geometry([shifted]))).toEqual(['normalized_mismatch']);
    expect(codes(geometry([rect('Q1', 'print', 0, 0, 10, 10)]))).toEqual(['region_id_invalid']);
    expect(codes(geometry([rect('R1', 'print', 0, 0, 10, 10), rect('R1', 'print', 20, 20, 30, 30)]))).toEqual([
      'region_id_duplicate',
    ]);
  });

  it('requires a resolution for overlaps between different categories only', () => {
    const sameCategory = geometry([rect('R1', 'print', 0, 0, 10, 10), rect('R2', 'print', 5, 5, 15, 15)]);
    expect(codes(sameCategory)).toEqual([]);
    const unresolved = geometry([rect('R1', 'print', 0, 0, 10, 10), rect('R2', 'illustration', 5, 5, 15, 15)]);
    expect(codes(unresolved)).toEqual(['overlap_unresolved']);
    expect(validateAoiGeometry(unresolved).savable).toBe(true);
    expect(validateAoiGeometry(unresolved).approvable).toBe(false);
    const resolved = geometry(unresolved.regions as AoiRegion[], [{ regionA: 'R1', regionB: 'R2', winner: 'R1' }]);
    expect(codes(resolved)).toEqual([]);
  });

  it('reports stale, invalid, duplicate and cyclic resolutions', () => {
    const regions = [
      rect('R1', 'print', 0, 0, 20, 20),
      rect('R2', 'illustration', 10, 0, 30, 20),
      rect('R3', 'other_print', 0, 10, 30, 30),
    ];
    const stale = geometry([rect('R1', 'print', 0, 0, 10, 10), rect('R2', 'illustration', 50, 50, 60, 60)], [
      { regionA: 'R1', regionB: 'R2', winner: 'R1' },
    ]);
    expect(codes(stale)).toEqual(['resolution_not_overlapping']);
    expect(codes(geometry(regions, [{ regionA: 'R1', regionB: 'R9', winner: 'R1' }]))).toContain('resolution_invalid');
    expect(codes(geometry(regions, [{ regionA: 'R2', regionB: 'R1', winner: 'R1' }]))).toContain('resolution_invalid');
    expect(
      codes(
        geometry(regions, [
          { regionA: 'R1', regionB: 'R2', winner: 'R1' },
          { regionA: 'R1', regionB: 'R2', winner: 'R2' },
        ]),
      ),
    ).toContain('resolution_duplicate');
    const cyclic = validateAoiGeometry(
      geometry(regions, [
        { regionA: 'R1', regionB: 'R2', winner: 'R1' },
        { regionA: 'R2', regionB: 'R3', winner: 'R2' },
        { regionA: 'R1', regionB: 'R3', winner: 'R3' },
      ]),
    );
    expect(cyclic.issues).toEqual([{ code: 'resolution_cycle', regionIds: ['R1', 'R2', 'R3'] }]);
    expect(cyclic.approvable).toBe(false);
  });
});

describe('canonical geometry hash', () => {
  const regions = [rect('R2', 'illustration', 0, 0, 100, 100), rect('R1', 'print', 10, 10, 20, 20)];
  const resolutions = [{ regionA: 'R1', regionB: 'R2', winner: 'R1' }];

  it('does not depend on the order of regions', () => {
    expect(aoiGeometrySha256(geometry(regions, resolutions))).toBe(
      aoiGeometrySha256(geometry([...regions].reverse(), resolutions)),
    );
  });

  it('changes with a vertex, a category, a resolution or the image', () => {
    const base = aoiGeometrySha256(geometry(regions, resolutions));
    expect(aoiGeometrySha256(geometry([at(regions, 0), rect('R1', 'print', 10, 10, 21, 20)], resolutions))).not.toBe(base);
    expect(aoiGeometrySha256(geometry([at(regions, 0), rect('R1', 'other_print', 10, 10, 20, 20)], resolutions))).not.toBe(base);
    expect(aoiGeometrySha256(geometry(regions, [{ regionA: 'R1', regionB: 'R2', winner: 'R2' }]))).not.toBe(base);
    expect(aoiGeometrySha256({ ...geometry(regions, resolutions), imageWidthPx: 401 })).not.toBe(base);
  });
});

/* ---------- תמונה סינתטית ---------- */

interface Block {
  category: AoiCategory;
  colour: [number, number, number];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** תמונה סינתטית: רקע אפור, איור גדול, שלט בתוך האיור, טקסט ומספר עמוד. */
const BLOCKS: Block[] = [
  { category: 'illustration', colour: [40, 120, 200], x0: 0, y0: 0, x1: 24, y1: 20 },
  { category: 'other_print', colour: [200, 160, 0], x0: 6, y0: 4, x1: 12, y1: 8 },
  { category: 'print', colour: [10, 10, 10], x0: 26, y0: 2, x1: 38, y1: 18 },
  { category: 'ignore', colour: [180, 0, 0], x0: 18, y0: 26, x1: 22, y1: 29 },
];
const IMAGE_W = 40;
const IMAGE_H = 30;

function syntheticReferenceImage(): Uint8Array {
  const rgb = new Uint8Array(IMAGE_W * IMAGE_H * 3).fill(220);
  // הבלוק האחרון שמכסה פיקסל קובע את צבעו (השלט מעל האיור).
  for (const block of BLOCKS) {
    for (let y = block.y0; y < block.y1; y += 1) {
      for (let x = block.x0; x < block.x1; x += 1) {
        rgb.set(block.colour, (y * IMAGE_W + x) * 3);
      }
    }
  }
  return encodeRgbPng(IMAGE_W, IMAGE_H, rgb);
}

describe('classification on a synthetic reference image', () => {
  const png = syntheticReferenceImage();
  const sha = sha256HexSync(png);
  const regions = BLOCKS.map((block, index) =>
    buildRegion(`R${String(index + 1)}`, block.category, 'rectangle', [
      { x: block.x0, y: block.y0 },
      { x: block.x1, y: block.y1 },
    ], IMAGE_W, IMAGE_H),
  );
  const input: AoiGeometryInput = {
    imageSha256: sha,
    imageWidthPx: IMAGE_W,
    imageHeightPx: IMAGE_H,
    regions,
    resolutions: [{ regionA: 'R1', regionB: 'R2', winner: 'R2' }],
  };
  const classifier = createAoiClassifier(input);
  const classify = (x: string, y: string): AoiPointOutcome => classifier.classify(q(x), q(y));

  it('is a valid, approvable set for the image', () => {
    expect(validateAoiGeometry(input).approvable).toBe(true);
  });

  it('agrees with the colour of every pixel centre', () => {
    const colourOf = (x: number, y: number): AoiCategory | null => {
      let found: AoiCategory | null = null;
      for (const block of BLOCKS) {
        if (x >= block.x0 && x < block.x1 && y >= block.y0 && y < block.y1) found = block.category;
      }
      return found;
    };
    for (let y = 0; y < IMAGE_H; y += 1) {
      for (let x = 0; x < IMAGE_W; x += 1) {
        const outcome = classify(`${String(x)}.5`, `${String(y)}.5`);
        const expected = colourOf(x, y);
        if (expected === null) expect(outcome.kind).toBe('none');
        else if (expected === 'ignore') expect(outcome.kind).toBe('ignored');
        else expect(outcome).toMatchObject({ kind: 'category', category: expected });
      }
    }
  });

  it('classifies known fixation coordinates inside, outside and on boundaries', () => {
    expect(classify('30', '10')).toMatchObject({ kind: 'category', category: 'print', regionIds: ['R3'] });
    expect(classify('26', '2')).toMatchObject({ kind: 'category', category: 'print' }); // top-left corner
    expect(classify('38', '10')).toEqual({ kind: 'none' }); // right edge of the text
    expect(classify('25', '10')).toEqual({ kind: 'none' }); // gap between illustration and text
    expect(classify('24', '10')).toEqual({ kind: 'none' }); // right edge of the illustration
    expect(classify('23.999', '10')).toMatchObject({ kind: 'category', category: 'illustration' });
    expect(classify('6', '4')).toMatchObject({ kind: 'category', category: 'other_print', regionIds: ['R2'] });
    expect(classify('12', '6')).toMatchObject({ kind: 'category', category: 'illustration', regionIds: ['R1'] });
    expect(classify('20', '27')).toEqual({ kind: 'ignored', regionIds: ['R4'] });
    expect(classify('-0.001', '5')).toEqual({ kind: 'outside_image' });
    expect(classify('40', '5')).toEqual({ kind: 'outside_image' });
    expect(classify('39.999', '29.999')).toEqual({ kind: 'none' });
  });

  it('never fills the unmarked area with illustration', () => {
    const outcomes = [];
    for (let x = 0; x < IMAGE_W; x += 1) outcomes.push(classify(String(x), '24.5'));
    expect(outcomes.some((outcome) => outcome.kind === 'category' && outcome.category === 'illustration')).toBe(false);
  });

  it('reports an unresolved overlap and a cycle as unresolved', () => {
    const unresolved = createAoiClassifier({ ...input, resolutions: [] });
    expect(unresolved.classify(q('8'), q('6'))).toEqual({ kind: 'unresolved', regionIds: ['R1', 'R2'] });
    const three = [
      rect('R1', 'print', 0, 0, 20, 20),
      rect('R2', 'illustration', 10, 0, 30, 20),
      rect('R3', 'other_print', 0, 10, 30, 30),
    ];
    const cyclic = createAoiClassifier(
      geometry(three, [
        { regionA: 'R1', regionB: 'R2', winner: 'R1' },
        { regionA: 'R2', regionB: 'R3', winner: 'R2' },
        { regionA: 'R1', regionB: 'R3', winner: 'R3' },
      ]),
    );
    expect(cyclic.classify(q('15'), q('15')).kind).toBe('unresolved');
    expect(cyclic.classify(q('5'), q('5'))).toMatchObject({ kind: 'category', category: 'print' });
  });

  it('gives the same answer for every coordinate written differently', () => {
    expect(classify('3e1', '1e1')).toEqual(classify('30.000', '10.0'));
  });
});

describe('overlap detection agrees with exhaustive sampling', () => {
  it('never misses a shared point of random triangles and rectangles', () => {
    const random = createSeededRandom(16);
    const shape = (id: string): AoiRegion => {
      if (random.int(0, 1) === 0) {
        const x0 = random.int(0, 10);
        const y0 = random.int(0, 10);
        return rect(id, 'print', x0, y0, x0 + random.int(1, 6), y0 + random.int(1, 6));
      }
      for (;;) {
        const points = [0, 1, 2].map(() => ({ x: random.int(0, 14), y: random.int(0, 14) }));
        const candidate = poly(id, 'illustration', points);
        if (validateAoiGeometry(geometry([candidate])).savable) return candidate;
      }
    };
    let agreedOverlaps = 0;
    for (let trial = 0; trial < 150; trial += 1) {
      const a = shape('R1');
      const b = shape('R2');
      const overlap = regionsOverlap(a, b);
      let shared = false;
      for (let x = 0; x <= 16 && !shared; x += 0.25) {
        for (let y = 0; y <= 16 && !shared; y += 0.25) {
          const px = q(String(x));
          const py = q(String(y));
          shared = regionContains(a, px, py) && regionContains(b, px, py);
        }
      }
      // A point in both regions exists only when the interiors overlap.
      if (shared) expect(overlap).toBe(true);
      if (!overlap) expect(shared).toBe(false);
      if (shared && overlap) agreedOverlaps += 1;
    }
    expect(agreedOverlaps).toBeGreaterThan(20);
  });
});
