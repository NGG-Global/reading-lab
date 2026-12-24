import type { RawSamples } from './rawEyeTracking';

/*
 * פיזור הדגימות הגולמיות במצלמת הסצנה (שלב 18E). הציר הוא פיקסלים של המצלמה בלבד: המצלמה
 * זזה עם הראש, ולכן אותו מקום בתרשים אינו אותו מקום בספר, ואין כאן תמונת רקע.
 */

/** מספר התאים בצלע הארוכה של הטווח. */
export const SCENE_GRID = 320;
const INK: readonly [number, number, number] = [1, 90, 88];

export interface ScenePlot {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  columns: number;
  rows: number;
  /** RGBA, תא לכל פיקסל. האטימות לפי לוגריתם מספר הדגימות בתא. */
  pixels: Uint8Array;
  plotted: number;
  withoutPosition: number;
  maxPerCell: number;
}

/** `null` – אין אף דגימה עם מיקום. הטווח נקבע מהנתונים: גודל התמונה של המצלמה אינו בקובץ. */
export function buildScenePlot(samples: Pick<RawSamples, 'count' | 'sceneX' | 'sceneY'>): ScenePlot | null {
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  let plotted = 0;
  const at = (index: number): readonly [number, number] | null => {
    const x = samples.sceneX[index] ?? NaN;
    const y = samples.sceneY[index] ?? NaN;
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  };
  for (let index = 0; index < samples.count; index += 1) {
    const point = at(index);
    if (point === null) continue;
    plotted += 1;
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minY = Math.min(minY, point[1]);
    maxY = Math.max(maxY, point[1]);
  }
  if (plotted === 0) return null;
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const longest = Math.max(width, height);
  const columns = Math.max(1, Math.round((width / longest) * SCENE_GRID));
  const rows = Math.max(1, Math.round((height / longest) * SCENE_GRID));
  const counts = new Uint32Array(columns * rows);
  let maxPerCell = 0;
  for (let index = 0; index < samples.count; index += 1) {
    const point = at(index);
    if (point === null) continue;
    const column = Math.min(columns - 1, Math.floor(((point[0] - minX) / width) * columns));
    const row = Math.min(rows - 1, Math.floor(((point[1] - minY) / height) * rows));
    const next = (counts[row * columns + column] ?? 0) + 1;
    counts[row * columns + column] = next;
    if (next > maxPerCell) maxPerCell = next;
  }
  const pixels = new Uint8Array(counts.length * 4);
  counts.forEach((count, index) => {
    if (count === 0) return;
    const share = Math.log1p(count) / Math.log1p(maxPerCell);
    pixels.set([...INK, Math.round(255 * (0.35 + 0.65 * share))], index * 4);
  });
  return { minX, maxX, minY, maxY, columns, rows, pixels, plotted, withoutPosition: samples.count - plotted, maxPerCell };
}
