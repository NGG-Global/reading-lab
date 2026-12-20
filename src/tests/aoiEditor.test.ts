import { describe, expect, it } from 'vitest';
import {
  createEditorState,
  geometryChanged,
  insertVertex,
  MAX_UNDO_STEPS,
  moveVertex,
  rectangleFromDrag,
  reduceAoiEditor,
  removeVertex,
  resizeRectangle,
  translatePoints,
  type AoiEditorAction,
  type AoiEditorState,
} from '../services/aoiEditor';
import { aoiGeometrySha256 } from '../services/aoiGeometry';
import {
  fitTransform,
  imageToScreen,
  pinchTransform,
  screenToImage,
  screenToSnappedImagePoint,
  zoomAt,
  type ViewTransform,
} from '../services/aoiView';

const SIZE = { widthPx: 400, heightPx: 300 };

function run(actions: AoiEditorAction[], start: AoiEditorState = createEditorState({ regions: [], resolutions: [] })) {
  return actions.reduce((state, action) => reduceAoiEditor(state, action, SIZE), start);
}

describe('view transform', () => {
  it('fits the image inside the work area with its aspect ratio', () => {
    const fit = fitTransform(832, 632, 400, 300);
    expect(fit.scale).toBe(2);
    expect(imageToScreen(fit, { x: 0, y: 0 })).toEqual({ x: 16, y: 16 });
    expect(imageToScreen(fit, { x: 400, y: 300 })).toEqual({ x: 816, y: 616 });
  });

  it('keeps the image point under the cursor when zooming', () => {
    const start: ViewTransform = { scale: 1.5, offsetX: 20, offsetY: -10 };
    const anchor = { x: 300, y: 200 };
    const before = screenToImage(start, anchor);
    const zoomed = zoomAt(start, 3, anchor);
    const after = screenToImage(zoomed, anchor);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(zoomAt(start, 1000, anchor).scale).toBe(32);
  });

  it('follows two fingers in a pinch', () => {
    const start: ViewTransform = { scale: 1, offsetX: 0, offsetY: 0 };
    const pinched = pinchTransform(start, { x: 100, y: 100 }, { x: 200, y: 100 }, { x: 50, y: 150 }, { x: 250, y: 150 });
    expect(pinched.scale).toBe(2);
    // The image point that was between the fingers (150, 100) is now under the new midpoint.
    expect(imageToScreen(pinched, { x: 150, y: 100 })).toEqual({ x: 150, y: 150 });
  });

  it('stores the same whole image pixel at any zoom level, window size or pixel ratio', () => {
    const target = { x: 123, y: 87 };
    const transforms: ViewTransform[] = [
      fitTransform(390, 500, 400, 300),
      fitTransform(1280, 800, 400, 300),
      { scale: 0.37, offsetX: 3.25, offsetY: -40 },
      { scale: 7.5, offsetX: -812, offsetY: -611.5 },
      { scale: 32, offsetX: -3900, offsetY: -2700 },
    ];
    for (const transform of transforms) {
      // A pointer event reports CSS pixels; the device pixel ratio never enters the mapping.
      const screen = imageToScreen(transform, { x: target.x + 0.2, y: target.y - 0.3 });
      expect(screenToSnappedImagePoint(transform, screen, 400, 300)).toEqual(target);
    }
  });

  it('clamps snapped points to the image frame', () => {
    const transform: ViewTransform = { scale: 2, offsetX: 0, offsetY: 0 };
    expect(screenToSnappedImagePoint(transform, { x: -50, y: 10_000 }, 400, 300)).toEqual({ x: 0, y: 300 });
  });
});

describe('editing operations', () => {
  it('draws a rectangle from a drag in any direction and refuses a drag without area', () => {
    expect(rectangleFromDrag({ x: 50, y: 40 }, { x: 10, y: 20 })).toEqual([
      { x: 10, y: 20 },
      { x: 50, y: 40 },
    ]);
    expect(rectangleFromDrag({ x: 10, y: 20 }, { x: 10, y: 80 })).toBeNull();
  });

  it('moves a region without leaving the image', () => {
    const points = [
      { x: 10, y: 10 },
      { x: 50, y: 40 },
    ];
    expect(translatePoints(points, 5, -3, SIZE)).toEqual([
      { x: 15, y: 7 },
      { x: 55, y: 37 },
    ]);
    expect(translatePoints(points, -100, 1000, SIZE)).toEqual([
      { x: 0, y: 270 },
      { x: 40, y: 300 },
    ]);
  });

  it('resizes a rectangle from each corner and keeps at least one pixel', () => {
    const points = [
      { x: 10, y: 10 },
      { x: 50, y: 40 },
    ];
    expect(resizeRectangle(points, 2, { x: 70, y: 90 }, SIZE)).toEqual([
      { x: 10, y: 10 },
      { x: 70, y: 90 },
    ]);
    expect(resizeRectangle(points, 0, { x: 0, y: 5 }, SIZE)).toEqual([
      { x: 0, y: 5 },
      { x: 50, y: 40 },
    ]);
    // Dragging past the opposite corner flips the rectangle instead of inverting it.
    expect(resizeRectangle(points, 1, { x: 0, y: 60 }, SIZE)).toEqual([
      { x: 0, y: 40 },
      { x: 10, y: 60 },
    ]);
    expect(resizeRectangle(points, 2, { x: 10, y: 10 }, SIZE)).toEqual([
      { x: 10, y: 10 },
      { x: 11, y: 11 },
    ]);
  });

  it('moves, inserts and removes polygon vertices', () => {
    const triangle = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ];
    expect(moveVertex(triangle, 1, { x: 12, y: 2 })[1]).toEqual({ x: 12, y: 2 });
    expect(insertVertex(triangle, 1, { x: 6, y: 6 })).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 6, y: 6 },
      { x: 0, y: 10 },
    ]);
    expect(removeVertex(triangle, 0)).toHaveLength(3);
  });
});

describe('editor history', () => {
  const add: AoiEditorAction = {
    type: 'add',
    shape: 'rectangle',
    category: 'print',
    points: [
      { x: 10, y: 10 },
      { x: 50, y: 40 },
    ],
  };

  it('assigns new identifiers that are never reused in the session', () => {
    const state = run([add, add, { type: 'delete', regionId: 'R2' }, add]);
    expect(state.present.regions.map((region) => region.id)).toEqual(['R1', 'R3']);
  });

  it('undoes and redoes every step, including a deletion', () => {
    const drawn = run([add, { type: 'set_category', regionId: 'R1', category: 'illustration' }]);
    const deleted = run([{ type: 'delete', regionId: 'R1' }], drawn);
    expect(deleted.present.regions).toEqual([]);
    const undone = run([{ type: 'undo' }], deleted);
    expect(undone.present.regions[0]?.category).toBe('illustration');
    const twice = run([{ type: 'undo' }], undone);
    expect(twice.present.regions[0]?.category).toBe('print');
    const redone = run([{ type: 'redo' }, { type: 'redo' }], twice);
    expect(redone.present.regions).toEqual([]);
    expect(run([{ type: 'redo' }], redone)).toBe(redone);
  });

  it('drops the redo steps after a new change and keeps a bounded history', () => {
    const state = run([add, { type: 'undo' }, add]);
    expect(state.future).toEqual([]);
    const long = run(Array.from({ length: MAX_UNDO_STEPS + 20 }, () => add));
    expect(long.past).toHaveLength(MAX_UNDO_STEPS);
  });

  it('removes a resolution that no longer applies and restores it on undo', () => {
    const overlapping = run([
      add,
      {
        type: 'add',
        shape: 'rectangle',
        category: 'illustration',
        points: [
          { x: 30, y: 30 },
          { x: 80, y: 80 },
        ],
      },
      { type: 'resolve', regionA: 'R2', regionB: 'R1', winner: 'R1' },
    ]);
    expect(overlapping.present.resolutions).toEqual([{ regionA: 'R1', regionB: 'R2', winner: 'R1' }]);
    const moved = run(
      [
        {
          type: 'set_points',
          regionId: 'R2',
          points: [
            { x: 100, y: 100 },
            { x: 150, y: 150 },
          ],
        },
      ],
      overlapping,
    );
    expect(moved.present.resolutions).toEqual([]);
    expect(run([{ type: 'undo' }], moved).present.resolutions).toHaveLength(1);
  });

  it('keeps the normalised coordinates in step with every change', () => {
    const state = run([
      add,
      {
        type: 'set_points',
        regionId: 'R1',
        points: [
          { x: 100, y: 75 },
          { x: 200, y: 150 },
        ],
      },
    ]);
    expect(state.present.regions[0]?.normalized).toEqual([
      { x: 0.25, y: 0.25 },
      { x: 0.5, y: 0.5 },
    ]);
  });

  it('detects changes against the starting geometry, independent of order', () => {
    const state = run([add, add]);
    const reversed = { ...state.present, regions: [...state.present.regions].reverse() };
    expect(geometryChanged(state.present, reversed)).toBe(false);
    expect(geometryChanged(state.present, run([add]).present)).toBe(true);
    const hash = (regions: typeof state.present.regions) =>
      aoiGeometrySha256({ imageSha256: 'b'.repeat(64), imageWidthPx: 400, imageHeightPx: 300, regions, resolutions: [] });
    expect(hash(state.present.regions)).toBe(hash(reversed.regions));
  });
});
