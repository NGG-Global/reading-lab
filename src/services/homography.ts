/*
 * מיפוי מישור למישור (הומוגרפיה) מתוך זוגות נקודות, עם סינון של זוגות שגויים. חישוב טהור;
 * ההגרלה נעשית בזרע קבוע, ולכן אותו קלט נותן תמיד אותה תוצאה.
 */

/** 9 מקדמים לפי שורות. */
export type Homography = readonly number[];

export interface PointPairs {
  count: number;
  fromX: Float64Array;
  fromY: Float64Array;
  toX: Float64Array;
  toY: Float64Array;
}

export function applyHomography(h: Homography, x: number, y: number): { x: number; y: number; w: number } {
  const w = (h[6] ?? 0) * x + (h[7] ?? 0) * y + (h[8] ?? 0);
  return {
    x: ((h[0] ?? 0) * x + (h[1] ?? 0) * y + (h[2] ?? 0)) / w,
    y: ((h[3] ?? 0) * x + (h[4] ?? 0) * y + (h[5] ?? 0)) / w,
    w,
  };
}

/** פתרון מערכת לינארית `size`×`size` (העמודה האחרונה – אגף ימין). `null` – המערכת מנוונת. */
export function solveLinear(rows: Float64Array[], size: number): Float64Array | null {
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) pivot = row;
    }
    const chosen = rows[pivot];
    const current = rows[column];
    if (chosen === undefined || current === undefined || Math.abs(chosen[column] ?? 0) < 1e-11) return null;
    rows[pivot] = current;
    rows[column] = chosen;
    for (let row = 0; row < size; row += 1) {
      const target = rows[row];
      if (row === column || target === undefined) continue;
      const factor = (target[column] ?? 0) / (chosen[column] ?? 1);
      if (factor === 0) continue;
      for (let at = column; at <= size; at += 1) target[at] = (target[at] ?? 0) - factor * (chosen[at] ?? 0);
    }
  }
  return Float64Array.from({ length: size }, (_, row) => (rows[row]?.[size] ?? 0) / (rows[row]?.[row] ?? 1));
}

interface Scaling {
  scale: number;
  x: number;
  y: number;
}

function scalingOf(xs: Float64Array, ys: Float64Array, chosen: ArrayLike<number>): Scaling {
  const count = chosen.length;
  let x = 0;
  let y = 0;
  for (let index = 0; index < count; index += 1) {
    x += (xs[chosen[index] ?? 0] ?? 0) / count;
    y += (ys[chosen[index] ?? 0] ?? 0) / count;
  }
  let distance = 0;
  for (let index = 0; index < count; index += 1) {
    const at = chosen[index] ?? 0;
    distance += Math.hypot((xs[at] ?? 0) - x, (ys[at] ?? 0) - y) / count;
  }
  return { scale: distance > 0 ? Math.SQRT2 / distance : 1, x, y };
}

/** ההומוגרפיה בריבועים פחותים (שגיאה אלגברית, אחרי נרמול) של הזוגות שנבחרו. */
export function fitHomography(pairs: PointPairs, chosen: ArrayLike<number>): Homography | null {
  const from = scalingOf(pairs.fromX, pairs.fromY, chosen);
  const to = scalingOf(pairs.toX, pairs.toY, chosen);
  const normal = Array.from({ length: 8 }, () => new Float64Array(9));
  const add = (row: readonly number[]) => {
    for (let i = 0; i < 8; i += 1) {
      const target = normal[i];
      const value = row[i] ?? 0;
      if (target === undefined || value === 0) continue;
      for (let j = 0; j < 9; j += 1) target[j] = (target[j] ?? 0) + value * (row[j] ?? 0);
    }
  };
  for (const at of Array.from(chosen)) {
    const x = ((pairs.fromX[at] ?? 0) - from.x) * from.scale;
    const y = ((pairs.fromY[at] ?? 0) - from.y) * from.scale;
    const u = ((pairs.toX[at] ?? 0) - to.x) * to.scale;
    const v = ((pairs.toY[at] ?? 0) - to.y) * to.scale;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    add([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const solved = solveLinear(normal, 8);
  if (solved === null) return null;
  const n = [...solved, 1];
  // ביטול הנרמול: ‎T_to⁻¹ · N · T_from‎.
  const cell = (row: number, column: number) => n[row * 3 + column] ?? 0;
  const half = [0, 1, 2].map((row) => {
    const a = cell(row, 0) * from.scale;
    const b = cell(row, 1) * from.scale;
    return [a, b, cell(row, 2) - a * from.x - b * from.y];
  });
  const [r0 = [], r1 = [], r2 = []] = half;
  const columns = [0, 1, 2];
  const h = [
    ...columns.map((column) => (r0[column] ?? 0) / to.scale + to.x * (r2[column] ?? 0)),
    ...columns.map((column) => (r1[column] ?? 0) / to.scale + to.y * (r2[column] ?? 0)),
    ...columns.map((column) => r2[column] ?? 0),
  ];
  return h.every(Number.isFinite) ? h : null;
}

/** הדטרמיננטה המקומית: חיובית כשהמיפוי אינו הופך את התמונה כמו מראה. */
export function localDeterminant(h: Homography, x: number, y: number): number {
  const { x: u, y: v, w } = applyHomography(h, x, y);
  const [a = 0, b = 0, , d = 0, e = 0, , g = 0, i = 0] = h;
  return ((a - u * g) * (e - v * i) - (b - u * i) * (d - v * g)) / (w * w);
}

function inliersOf(h: Homography, pairs: PointPairs, threshold: number): number[] {
  const result: number[] = [];
  const limit = threshold * threshold;
  for (let index = 0; index < pairs.count; index += 1) {
    const at = applyHomography(h, pairs.fromX[index] ?? 0, pairs.fromY[index] ?? 0);
    const dx = at.x - (pairs.toX[index] ?? 0);
    const dy = at.y - (pairs.toY[index] ?? 0);
    if (dx * dx + dy * dy <= limit) result.push(index);
  }
  return result;
}

const turn = (xs: Float64Array, ys: Float64Array, a: number, b: number, c: number) =>
  ((xs[b] ?? 0) - (xs[a] ?? 0)) * ((ys[c] ?? 0) - (ys[a] ?? 0)) -
  ((ys[b] ?? 0) - (ys[a] ?? 0)) * ((xs[c] ?? 0) - (xs[a] ?? 0));

/** ארבע נקודות מתאימות למבט על מישור מצדו הקדמי: אין שלוש על קו, והסיבוב נשמר. */
function isPlausibleSample(pairs: PointPairs, [a, b, c, d]: readonly [number, number, number, number]): boolean {
  for (const [i, j, k] of [[a, b, c], [a, b, d], [a, c, d], [b, c, d]] as const) {
    const from = turn(pairs.fromX, pairs.fromY, i, j, k);
    const to = turn(pairs.toX, pairs.toY, i, j, k);
    if (Math.abs(from) < 50 || Math.abs(to) < 50 || from > 0 !== to > 0) return false;
  }
  return true;
}

/** ההומוגרפיה שמסכימים עליה הכי הרבה זוגות, במרחק עד `threshold`, והזוגות עצמם. */
export function findHomography(
  pairs: PointPairs,
  threshold: number,
  random: () => number,
  maxRounds = 1_500,
): { h: Homography; inliers: number[] } | null {
  if (pairs.count < 8) return null;
  let best: { h: Homography; inliers: number[] } | null = null;
  let rounds = maxRounds;
  const pick = () => Math.min(pairs.count - 1, Math.floor(random() * pairs.count));
  for (let round = 0; round < rounds; round += 1) {
    const sample = [pick(), pick(), pick(), pick()] as const;
    if (new Set(sample).size < 4 || !isPlausibleSample(pairs, sample)) continue;
    const h = fitHomography(pairs, sample);
    if (h === null) continue;
    const inliers = inliersOf(h, pairs, threshold);
    if (inliers.length <= (best?.inliers.length ?? 7)) continue;
    best = { h, inliers };
    const share = inliers.length / pairs.count;
    rounds = Math.min(rounds, Math.ceil(Math.log(0.002) / Math.log(1 - Math.min(share ** 4, 0.999999))) + 20);
  }
  for (let step = 0; best !== null && step < 4; step += 1) {
    const h = fitHomography(pairs, best.inliers);
    if (h === null) break;
    const inliers = inliersOf(h, pairs, threshold);
    if (inliers.length < best.inliers.length) break;
    const isSettled = inliers.length === best.inliers.length;
    best = { h, inliers };
    if (isSettled) break;
  }
  return best;
}
