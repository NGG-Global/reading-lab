import type {
  AoiCategory,
  AoiGeometryIssue,
  AoiGeometryIssueCode,
  AoiOverlap,
  AoiOverlapResolution,
  AoiPoint,
  AoiRegion,
  AoiShape,
} from '../models';
import { sha256Text } from '../utils/sha256';
import { isSha256Hex, MAX_IMAGE_SIDE_PX } from './stimulusRules';

/*
 * הגיאומטריה של אזורי העניין (שלב 16): בדיקת תקינות, שייכות של נקודה, חפיפות, הכרעות
 * וגיבוב קנוני. כל החישובים מדויקים: הקודקודים הם מספרים שלמים (עד 16,384, ולכן כל
 * מכפלה של הפרשים נשארת מדויקת במספר ממשי), וקואורדינטות של קיבוע נקראות מהטקסט כשבר
 * מדויק (`bigint`) ולעולם אינן מעוגלות.
 *
 * כלל הגבול (דטרמיניסטי): נקודה P שייכת לאזור אם ורק אם הנקודה P + (ε, δ), עבור
 * 0 < δ ≪ ε ≪ 1, נמצאת בפנים האזור. בפועל זהו מבחן הקרן הזוגי-אי-זוגי עם קרן לכיוון
 * x חיובי: צלע נספרת כשקצה אחד שלה מעל P וקצה אחד לא (`y > py`), ונקודת החיתוך נמצאת
 * מימין ל-P במובן החזק. התוצאות:
 *   - מלבן מ-(x0, y0) עד (x1, y1) הוא חצי-פתוח: [x0, x1) × [y0, y1). הצלע השמאלית
 *     והעליונה כלולות, הימנית והתחתונה לא, ולכן המלבן מכסה בדיוק את הפיקסלים
 *     x0 … x1−1 ו-y0 … y1−1.
 *   - שני אזורים שחולקים צלע או קודקוד בלבד לעולם אינם מכילים יחד אותה נקודה.
 *   - "קיימת נקודה בשני האזורים" אם ורק אם פני האזורים נחתכים בשטח חיובי – וזו בדיוק
 *     החפיפה שמחייבת הכרעה.
 *   - התמונה עצמה היא [0, רוחב) × [0, גובה): נקודה מחוץ לטווח זה מחוץ לתמונה.
 */

export const AOI_CATEGORIES: readonly AoiCategory[] = ['print', 'illustration', 'other_print', 'other_page', 'ignore'];

/** מספר האזורים המרבי בסט אחד. */
export const MAX_AOI_REGIONS = 300;

/** מספר הקודקודים המרבי במצולע. */
export const MAX_POLYGON_VERTICES = 500;

/** מזהה אזור בסט: `R` ואחריו מספר (1–9999). */
export const AOI_REGION_ID_PATTERN = /^R[1-9][0-9]{0,3}$/;

/** מספר הספרות אחרי הנקודה בקואורדינטות המנורמלות. */
export const AOI_NORMALIZED_DECIMALS = 9;

/** קטגוריות שמבט עליהן משויך לקטגוריית מבט (כל הקטגוריות מלבד `ignore`). */
export type AoiGazeCategory = Exclude<AoiCategory, 'ignore'>;

/* ---------- מספרים רציונליים מדויקים ---------- */

/** שבר מדויק `n / d`, עם `d > 0`. */
export interface Rational {
  n: bigint;
  d: bigint;
}

function rational(n: bigint, d = 1n): Rational {
  return d < 0n ? { n: -n, d: -d } : { n, d };
}

function compareRational(a: Rational, b: Rational): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

const DECIMAL = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d{1,3}))?$/;

/** המעריך המרבי (בערך מוחלט) של מספר בכתיב מדעי, כדי שהשבר לא יגדל ללא גבול. */
const MAX_EXPONENT = 40;

/**
 * קורא מספר עשרוני מטקסט כשבר מדויק, ללא עיגול. מקבל כתיב רגיל ומדעי (`12.5`, `-3`,
 * `1.25e2`). מחזיר `null` לטקסט שאינו מספר.
 */
export function parseExactDecimal(text: string): Rational | null {
  const match = DECIMAL.exec(text.trim());
  if (match === null) return null;
  const [, sign = '', whole = '', fraction = '', exponentText] = match;
  if (whole === '' && fraction === '') return null;
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (Math.abs(exponent) > MAX_EXPONENT) return null;
  let numerator = BigInt(`${whole}${fraction}` || '0');
  if (sign === '-') numerator = -numerator;
  const scale = fraction.length - exponent;
  return scale >= 0 ? rational(numerator, 10n ** BigInt(scale)) : rational(numerator * 10n ** BigInt(-scale));
}

/** מספר שלם (או מספר ממשי מדויק במחרוזת) כשבר. */
export function rationalFromNumber(value: number): Rational | null {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return rational(BigInt(value));
  return parseExactDecimal(String(value));
}

/* ---------- קואורדינטות מנורמלות ---------- */

/**
 * ערך מנורמל: `value / size`, מעוגל ל-9 ספרות אחרי הנקודה (חצי כלפי מעלה – הערכים אינם
 * שליליים), כמו `round(value::numeric / size, 9)` במסד הנתונים.
 */
export function normalizeCoordinate(value: number, size: number): number {
  const scale = 10n ** BigInt(AOI_NORMALIZED_DECIMALS);
  const numerator = BigInt(value) * scale * 2n + BigInt(size);
  const rounded = numerator / (2n * BigInt(size));
  const whole = rounded / scale;
  const fraction = (rounded % scale).toString().padStart(AOI_NORMALIZED_DECIMALS, '0').replace(/0+$/, '');
  return Number(fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`);
}

export function normalizePoints(points: readonly AoiPoint[], widthPx: number, heightPx: number): AoiPoint[] {
  return points.map((point) => ({
    x: normalizeCoordinate(point.x, widthPx),
    y: normalizeCoordinate(point.y, heightPx),
  }));
}

/** בונה אזור עם הקואורדינטות המנורמלות התואמות. */
export function buildRegion(
  id: string,
  category: AoiCategory,
  shape: AoiShape,
  points: readonly AoiPoint[],
  widthPx: number,
  heightPx: number,
): AoiRegion {
  return {
    id,
    category,
    shape,
    points: points.map((point) => ({ x: point.x, y: point.y })),
    normalized: normalizePoints(points, widthPx, heightPx),
  };
}

/* ---------- קודקודים ותיבות חוסמות ---------- */

/** קודקודי האזור לפי הסדר. מלבן – ארבע פינות, בכיוון השעון בתמונה (y כלפי מטה). */
export function regionVertices(region: Pick<AoiRegion, 'shape' | 'points'>): AoiPoint[] {
  if (region.shape === 'rectangle') {
    const [a, b] = region.points;
    if (a === undefined || b === undefined) return [];
    return [
      { x: a.x, y: a.y },
      { x: b.x, y: a.y },
      { x: b.x, y: b.y },
      { x: a.x, y: b.y },
    ];
  }
  return region.points.map((point) => ({ x: point.x, y: point.y }));
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundingBoxOf(vertices: readonly AoiPoint[]): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of vertices) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY };
}

/** השטח הכפול (חיובי) של מצולע, בנוסחת השרוך. מדויק לקודקודים שלמים. */
export function doubledArea(vertices: readonly AoiPoint[]): number {
  let sum = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    if (a === undefined || b === undefined) continue;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum);
}

/* ---------- בדיקות תקינות ---------- */

function orientation(a: AoiPoint, b: AoiPoint, c: AoiPoint): number {
  return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
}

function onSegment(a: AoiPoint, b: AoiPoint, p: AoiPoint): boolean {
  return (
    Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y)
  );
}

/** האם שני קטעים נחתכים או נוגעים (כולל קצוות וחפיפה על אותו ישר). */
function segmentsTouch(p1: AoiPoint, p2: AoiPoint, q1: AoiPoint, q2: AoiPoint): boolean {
  const o1 = orientation(p1, p2, q1);
  const o2 = orientation(p1, p2, q2);
  const o3 = orientation(q1, q2, p1);
  const o4 = orientation(q1, q2, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(p1, p2, q1)) ||
    (o2 === 0 && onSegment(p1, p2, q2)) ||
    (o3 === 0 && onSegment(q1, q2, p1)) ||
    (o4 === 0 && onSegment(q1, q2, p2))
  );
}

/** בדיקת מצולע: קודקודים שונים, ללא חיתוך עצמי וללא "קוצים", ושטח חיובי. */
export function polygonIssue(vertices: readonly AoiPoint[]): AoiGeometryIssueCode | null {
  const n = vertices.length;
  const keys = new Set(vertices.map((point) => `${String(point.x)},${String(point.y)}`));
  if (keys.size !== n) return 'polygon_repeated_vertex';
  const at = (index: number): AoiPoint => vertices[((index % n) + n) % n] ?? { x: 0, y: 0 };
  for (let i = 0; i < n; i += 1) {
    // צלעות סמוכות: אסור שימשיכו זו את זו לאחור על אותו ישר.
    const previous = at(i - 1);
    const vertex = at(i);
    const next = at(i + 1);
    const cross = (previous.x - vertex.x) * (next.y - vertex.y) - (previous.y - vertex.y) * (next.x - vertex.x);
    const dot = (previous.x - vertex.x) * (next.x - vertex.x) + (previous.y - vertex.y) * (next.y - vertex.y);
    if (cross === 0 && dot > 0) return 'polygon_self_intersecting';
  }
  for (let i = 0; i < n; i += 1) {
    for (let k = i + 1; k < n; k += 1) {
      // צלע i היא (i, i+1). צלעות סמוכות נבדקו למעלה.
      if (k === i + 1 || (i === 0 && k === n - 1)) continue;
      if (segmentsTouch(at(i), at(i + 1), at(k), at(k + 1))) return 'polygon_self_intersecting';
    }
  }
  if (doubledArea(vertices) === 0) return 'polygon_zero_area';
  return null;
}

/** בדיקת המבנה של אזור אחד (ללא חפיפות). */
export function regionIssues(region: AoiRegion, widthPx: number, heightPx: number): AoiGeometryIssueCode[] {
  const issues: AoiGeometryIssueCode[] = [];
  if (!AOI_REGION_ID_PATTERN.test(region.id)) issues.push('region_id_invalid');
  if (!AOI_CATEGORIES.includes(region.category)) issues.push('category_invalid');
  if (region.shape !== 'rectangle' && region.shape !== 'polygon') {
    issues.push('shape_invalid');
    return issues;
  }
  const count = region.points.length;
  if (
    (region.shape === 'rectangle' && count !== 2) ||
    (region.shape === 'polygon' && (count < 3 || count > MAX_POLYGON_VERTICES))
  ) {
    issues.push('point_count_invalid');
    return issues;
  }
  if (region.points.some((point) => !Number.isInteger(point.x) || !Number.isInteger(point.y))) {
    issues.push('coordinate_not_integer');
    return issues;
  }
  if (region.points.some((point) => point.x < 0 || point.y < 0 || point.x > widthPx || point.y > heightPx)) {
    issues.push('coordinate_out_of_bounds');
    return issues;
  }
  const expected = normalizePoints(region.points, widthPx, heightPx);
  if (
    region.normalized.length !== expected.length ||
    region.normalized.some((point, index) => point.x !== expected[index]?.x || point.y !== expected[index]?.y)
  ) {
    issues.push('normalized_mismatch');
  }
  if (region.shape === 'rectangle') {
    const [a, b] = region.points;
    if (a === undefined || b === undefined || !(a.x < b.x && a.y < b.y)) issues.push('rectangle_corners_invalid');
  } else {
    const issue = polygonIssue(region.points);
    if (issue !== null) issues.push(issue);
  }
  return issues;
}

/* ---------- אזור מוכן לחישוב ---------- */

interface PreparedRegion {
  id: string;
  category: AoiCategory;
  vertices: AoiPoint[];
  xs: bigint[];
  ys: bigint[];
  box: BoundingBox;
}

function prepareRegion(region: AoiRegion): PreparedRegion {
  const vertices = regionVertices(region);
  return {
    id: region.id,
    category: region.category,
    vertices,
    xs: vertices.map((point) => BigInt(point.x)),
    ys: vertices.map((point) => BigInt(point.y)),
    box: boundingBoxOf(vertices),
  };
}

/** נקודה מדויקת במכנה משותף: (X / D, Y / D). */
interface ExactPoint {
  X: bigint;
  Y: bigint;
  D: bigint;
}

function exactPoint(x: Rational, y: Rational): ExactPoint {
  return { X: x.n * y.d, Y: y.n * x.d, D: x.d * y.d };
}

/** שייכות לפי כלל הגבול (ראו בראש הקובץ). */
function containsExact(region: PreparedRegion, point: ExactPoint): boolean {
  const { X, Y, D } = point;
  const { box } = region;
  if (X < BigInt(box.minX) * D || X >= BigInt(box.maxX) * D) return false;
  if (Y < BigInt(box.minY) * D || Y >= BigInt(box.maxY) * D) return false;
  const n = region.xs.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = region.xs[i] ?? 0n;
    const yi = region.ys[i] ?? 0n;
    const xj = region.xs[j] ?? 0n;
    const yj = region.ys[j] ?? 0n;
    const aboveI = yi * D > Y;
    const aboveJ = yj * D > Y;
    if (aboveI === aboveJ) continue;
    // xint − px = [(xi·D − X)·dy + (Y − yi·D)·dx] / (D·dy)
    const dy = yj - yi;
    const value = (xi * D - X) * dy + (Y - yi * D) * (xj - xi);
    if (dy > 0n ? value > 0n : value < 0n) inside = !inside;
  }
  return inside;
}

/** האם האזור מכיל את הנקודה (קואורדינטות מדויקות), לפי כלל הגבול. */
export function regionContains(region: AoiRegion, x: Rational, y: Rational): boolean {
  return containsExact(prepareRegion(region), exactPoint(x, y));
}

/* ---------- חפיפה ---------- */

function midpoint(a: Rational, b: Rational): Rational {
  return rational(a.n * b.d + b.n * a.d, 2n * a.d * b.d);
}

/** נקודות החיתוך של המצולע עם הישר האופקי y (שאינו עובר בקודקוד), ממוינות. */
function crossSection(region: PreparedRegion, y: Rational): Rational[] {
  const xs: Rational[] = [];
  const n = region.xs.length;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = region.xs[i] ?? 0n;
    const yi = region.ys[i] ?? 0n;
    const xj = region.xs[j] ?? 0n;
    const yj = region.ys[j] ?? 0n;
    const belowI = yi * y.d < y.n;
    const belowJ = yj * y.d < y.n;
    if (belowI === belowJ) continue;
    const dy = yj - yi;
    // x = xi + (y − yi)·dx/dy
    xs.push(rational(xi * dy * y.d + (y.n - yi * y.d) * (xj - xi), dy * y.d));
  }
  return xs.sort(compareRational);
}

function intervalsOverlap(a: readonly Rational[], b: readonly Rational[]): boolean {
  let i = 0;
  let k = 0;
  while (i + 1 < a.length && k + 1 < b.length) {
    const aStart = a[i];
    const aEnd = a[i + 1];
    const bStart = b[k];
    const bEnd = b[k + 1];
    if (aStart === undefined || aEnd === undefined || bStart === undefined || bEnd === undefined) break;
    const start = compareRational(aStart, bStart) >= 0 ? aStart : bStart;
    const end = compareRational(aEnd, bEnd) <= 0 ? aEnd : bEnd;
    if (compareRational(start, end) < 0) return true;
    if (compareRational(aEnd, bEnd) <= 0) i += 2;
    else k += 2;
  }
  return false;
}

/** ערכי y של נקודות החיתוך בין צלע של A לצלע של B (קטעים שאינם מקבילים). */
function crossingYs(a: PreparedRegion, b: PreparedRegion, low: number, high: number): Rational[] {
  const result: Rational[] = [];
  const na = a.vertices.length;
  const nb = b.vertices.length;
  for (let i = 0; i < na; i += 1) {
    const p1 = a.vertices[i];
    const p2 = a.vertices[(i + 1) % na];
    if (p1 === undefined || p2 === undefined) continue;
    if (Math.max(p1.y, p2.y) < low || Math.min(p1.y, p2.y) > high) continue;
    for (let k = 0; k < nb; k += 1) {
      const q1 = b.vertices[k];
      const q2 = b.vertices[(k + 1) % nb];
      if (q1 === undefined || q2 === undefined) continue;
      if (Math.max(p1.x, p2.x) < Math.min(q1.x, q2.x) || Math.max(q1.x, q2.x) < Math.min(p1.x, p2.x)) continue;
      if (Math.max(p1.y, p2.y) < Math.min(q1.y, q2.y) || Math.max(q1.y, q2.y) < Math.min(p1.y, p2.y)) continue;
      const rx = p2.x - p1.x;
      const ry = p2.y - p1.y;
      const sx = q2.x - q1.x;
      const sy = q2.y - q1.y;
      let denominator = rx * sy - ry * sx;
      if (denominator === 0) continue;
      let t = (q1.x - p1.x) * sy - (q1.y - p1.y) * sx;
      let u = (q1.x - p1.x) * ry - (q1.y - p1.y) * rx;
      if (denominator < 0) {
        denominator = -denominator;
        t = -t;
        u = -u;
      }
      if (t < 0 || t > denominator || u < 0 || u > denominator) continue;
      result.push(rational(BigInt(p1.y) * BigInt(denominator) + BigInt(t) * BigInt(ry), BigInt(denominator)));
    }
  }
  return result;
}

function preparedOverlap(a: PreparedRegion, b: PreparedRegion): boolean {
  const low = Math.max(a.box.minY, b.box.minY);
  const high = Math.min(a.box.maxY, b.box.maxY);
  if (!(Math.max(a.box.minX, b.box.minX) < Math.min(a.box.maxX, b.box.maxX) && low < high)) return false;
  const lowQ = rational(BigInt(low));
  const highQ = rational(BigInt(high));
  const candidates: Rational[] = [lowQ, highQ];
  for (const point of [...a.vertices, ...b.vertices]) {
    if (point.y > low && point.y < high) candidates.push(rational(BigInt(point.y)));
  }
  for (const value of crossingYs(a, b, low, high)) {
    if (compareRational(value, lowQ) > 0 && compareRational(value, highQ) < 0) candidates.push(value);
  }
  candidates.sort(compareRational);
  // ברצועה פתוחה בין שני ערכים עוקבים אין קודקוד ואין חיתוך בין הצלעות, ולכן הסדר של
  // הצלעות קבוע לאורכה ומספיק לבדוק את חתך האמצע.
  for (let i = 0; i + 1 < candidates.length; i += 1) {
    const from = candidates[i];
    const to = candidates[i + 1];
    if (from === undefined || to === undefined || compareRational(from, to) === 0) continue;
    const y = midpoint(from, to);
    if (intervalsOverlap(crossSection(a, y), crossSection(b, y))) return true;
  }
  return false;
}

/** האם פני שני האזורים נחתכים בשטח חיובי. נגיעה בצלע או בקודקוד אינה חפיפה. */
export function regionsOverlap(a: AoiRegion, b: AoiRegion): boolean {
  return preparedOverlap(prepareRegion(a), prepareRegion(b));
}

/** מפתח של זוג אזורים, ללא תלות בסדר. */
export function pairKey(a: string, b: string): string {
  return compareRegionIds(a, b) <= 0 ? `${a}|${b}` : `${b}|${a}`;
}

/** סדר מזהי אזורים: לפי המספר (R2 לפני R10), ואחר כך לפי המחרוזת. */
export function compareRegionIds(a: string, b: string): number {
  const na = Number(a.slice(1));
  const nb = Number(b.slice(1));
  if (Number.isInteger(na) && Number.isInteger(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** כל החפיפות בשטח חיובי בין אזורי הסט, עם ההכרעה של כל זוג אם קיימת. */
export function findOverlaps(
  regions: readonly AoiRegion[],
  resolutions: readonly AoiOverlapResolution[],
): AoiOverlap[] {
  const prepared = regions.filter((region) => regionIssueFree(region)).map(prepareRegion);
  const winners = new Map(resolutions.map((entry) => [pairKey(entry.regionA, entry.regionB), entry.winner]));
  const overlaps: AoiOverlap[] = [];
  for (let i = 0; i < prepared.length; i += 1) {
    for (let k = i + 1; k < prepared.length; k += 1) {
      const a = prepared[i];
      const b = prepared[k];
      if (a === undefined || b === undefined || !preparedOverlap(a, b)) continue;
      const [first, second] = compareRegionIds(a.id, b.id) <= 0 ? [a, b] : [b, a];
      const incompatible = first.category !== second.category;
      overlaps.push({
        regionA: first.id,
        regionB: second.id,
        incompatible,
        winner: incompatible ? (winners.get(pairKey(first.id, second.id)) ?? null) : null,
      });
    }
  }
  return overlaps.sort(
    (x, y) => compareRegionIds(x.regionA, y.regionA) || compareRegionIds(x.regionB, y.regionB),
  );
}

/** אזור שאפשר לחשב עליו חפיפות (המבנה שלו תקין; ללא תלות במידות התמונה). */
function regionIssueFree(region: AoiRegion): boolean {
  if (!region.points.every((point) => Number.isInteger(point.x) && Number.isInteger(point.y))) return false;
  if (region.shape === 'rectangle') {
    const [a, b] = region.points;
    return region.points.length === 2 && a !== undefined && b !== undefined && a.x < b.x && a.y < b.y;
  }
  return (
    region.shape === 'polygon' &&
    region.points.length >= 3 &&
    region.points.length <= MAX_POLYGON_VERTICES &&
    polygonIssue(region.points) === null
  );
}

/** האם יש מעגל בגרף ההכרעות (מנצח → מפסיד). */
function hasCycle(resolutions: readonly AoiOverlapResolution[]): string[] | null {
  const edges = new Map<string, string[]>();
  for (const entry of resolutions) {
    const loser = entry.winner === entry.regionA ? entry.regionB : entry.regionA;
    const list = edges.get(entry.winner) ?? [];
    list.push(loser);
    edges.set(entry.winner, list);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (node: string): string[] | null => {
    state.set(node, 'visiting');
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const status = state.get(next);
      if (status === 'visiting') return stack.slice(stack.indexOf(next));
      if (status === undefined) {
        const found = visit(next);
        if (found !== null) return found;
      }
    }
    stack.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of [...edges.keys()].sort(compareRegionIds)) {
    if (state.get(node) === undefined) {
      const found = visit(node);
      if (found !== null) return found;
    }
  }
  return null;
}

export interface AoiGeometryInput {
  imageSha256: string;
  imageWidthPx: number;
  imageHeightPx: number;
  regions: readonly AoiRegion[];
  resolutions: readonly AoiOverlapResolution[];
}

/** קודי ממצאים מבניים: גיאומטריה כזו אינה נשמרת כלל, גם לא כטיוטה. */
export const STRUCTURAL_AOI_ISSUES: ReadonlySet<AoiGeometryIssueCode> = new Set([
  'image_dimensions_invalid',
  'image_hash_invalid',
  'too_many_regions',
  'region_id_invalid',
  'region_id_duplicate',
  'category_invalid',
  'shape_invalid',
  'point_count_invalid',
  'coordinate_not_integer',
  'coordinate_out_of_bounds',
  'normalized_mismatch',
  'rectangle_corners_invalid',
  'polygon_repeated_vertex',
  'polygon_self_intersecting',
  'polygon_zero_area',
  'resolution_invalid',
  'resolution_duplicate',
]);

export interface AoiGeometryReport {
  issues: AoiGeometryIssue[];
  overlaps: AoiOverlap[];
  /** אין ממצא מבני: אפשר לשמור כטיוטה. */
  savable: boolean;
  /** אין ממצא כלל: אפשר לסמן כנבדקת ולאשר. */
  approvable: boolean;
}

/**
 * בדיקה מלאה של הגיאומטריה: מבנה כל אזור, מזהים, הכרעות, חפיפות שלא הוכרעו ומעגלים
 * בהכרעות. פונקציה טהורה; אינה משנה דבר.
 */
export function validateAoiGeometry(input: AoiGeometryInput): AoiGeometryReport {
  const issues: AoiGeometryIssue[] = [];
  const add = (code: AoiGeometryIssueCode, regionIds: string[] = []) => {
    issues.push({ code, regionIds });
  };
  const { imageWidthPx: width, imageHeightPx: height } = input;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_SIDE_PX ||
    height > MAX_IMAGE_SIDE_PX
  ) {
    add('image_dimensions_invalid');
    return { issues, overlaps: [], savable: false, approvable: false };
  }
  if (!isSha256Hex(input.imageSha256)) add('image_hash_invalid');
  if (input.regions.length > MAX_AOI_REGIONS) add('too_many_regions');

  const ids = new Map<string, number>();
  for (const region of input.regions) ids.set(region.id, (ids.get(region.id) ?? 0) + 1);
  for (const [id, count] of ids) if (count > 1) add('region_id_duplicate', [id]);
  for (const region of input.regions) {
    for (const code of regionIssues(region, width, height)) add(code, [region.id]);
  }

  const categories = new Map(input.regions.map((region) => [region.id, region.category]));
  const seenPairs = new Set<string>();
  const validResolutions: AoiOverlapResolution[] = [];
  for (const entry of input.resolutions) {
    const pair = [entry.regionA, entry.regionB];
    if (
      !categories.has(entry.regionA) ||
      !categories.has(entry.regionB) ||
      entry.regionA === entry.regionB ||
      compareRegionIds(entry.regionA, entry.regionB) > 0 ||
      (entry.winner !== entry.regionA && entry.winner !== entry.regionB)
    ) {
      add('resolution_invalid', pair);
      continue;
    }
    const key = pairKey(entry.regionA, entry.regionB);
    if (seenPairs.has(key)) {
      add('resolution_duplicate', pair);
      continue;
    }
    seenPairs.add(key);
    validResolutions.push(entry);
  }

  const overlaps = findOverlaps(input.regions, validResolutions);
  const needed = new Set(overlaps.filter((entry) => entry.incompatible).map((entry) => pairKey(entry.regionA, entry.regionB)));
  for (const entry of validResolutions) {
    if (!needed.has(pairKey(entry.regionA, entry.regionB))) add('resolution_not_overlapping', [entry.regionA, entry.regionB]);
  }
  for (const overlap of overlaps) {
    if (overlap.incompatible && overlap.winner === null) add('overlap_unresolved', [overlap.regionA, overlap.regionB]);
  }
  const cycle = hasCycle(validResolutions);
  if (cycle !== null) add('resolution_cycle', [...cycle].sort(compareRegionIds));

  const savable = !issues.some((issue) => STRUCTURAL_AOI_ISSUES.has(issue.code));
  return { issues, overlaps, savable, approvable: issues.length === 0 };
}

/* ---------- הגיבוב הקנוני ---------- */

/** הייצוג הקנוני של הגיאומטריה. הקואורדינטות המנורמלות נגזרות ואינן חלק ממנו. */
export function canonicalAoiGeometry(input: AoiGeometryInput): string {
  const regions = [...input.regions]
    .sort((a, b) => compareRegionIds(a.id, b.id))
    .map((region) => ({
      id: region.id,
      category: region.category,
      shape: region.shape,
      points: region.points.map((point) => [point.x, point.y]),
    }));
  const resolutions = [...input.resolutions]
    .sort((a, b) => compareRegionIds(a.regionA, b.regionA) || compareRegionIds(a.regionB, b.regionB))
    .map((entry) => [entry.regionA, entry.regionB, entry.winner]);
  return JSON.stringify({
    format: 'reading-lab-aoi-geometry',
    version: 1,
    image: { sha256: input.imageSha256, widthPx: input.imageWidthPx, heightPx: input.imageHeightPx },
    regions,
    resolutions,
  });
}

/** SHA-256 של הייצוג הקנוני – זהה לאותה גיאומטריה בכל דפדפן, גודל מסך ורמת הגדלה. */
export function aoiGeometrySha256(input: AoiGeometryInput): string {
  return sha256Text(canonicalAoiGeometry(input));
}

/* ---------- סיווג נקודה ---------- */

export type AoiPointOutcome =
  | { kind: 'category'; category: AoiGazeCategory; regionIds: string[] }
  | { kind: 'ignored'; regionIds: string[] }
  | { kind: 'none' }
  | { kind: 'unresolved'; regionIds: string[] }
  | { kind: 'outside_image' };

export interface AoiClassifier {
  classify: (x: Rational, y: Rational) => AoiPointOutcome;
}

/**
 * מסווג נקודות מול סט: האזורים שמכילים את הנקודה, בלי אלה שהפסידו בהכרעה מול אזור אחר
 * שמכיל אותה. קטגוריה אחת בדיוק – זו התוצאה; שום אזור – `none` (לעולם לא איור); יותר
 * מקטגוריה אחת או מעגל – `unresolved`.
 */
export function createAoiClassifier(input: AoiGeometryInput): AoiClassifier {
  const prepared = input.regions.filter(regionIssueFree).map(prepareRegion);
  const beats = new Set(
    input.resolutions.map((entry) => {
      const loser = entry.winner === entry.regionA ? entry.regionB : entry.regionA;
      return `${entry.winner}>${loser}`;
    }),
  );
  const width = BigInt(input.imageWidthPx);
  const height = BigInt(input.imageHeightPx);
  return {
    classify: (x, y) => {
      const point = exactPoint(x, y);
      if (point.X < 0n || point.Y < 0n || point.X >= width * point.D || point.Y >= height * point.D) {
        return { kind: 'outside_image' };
      }
      const containing = prepared.filter((region) => containsExact(region, point));
      if (containing.length === 0) return { kind: 'none' };
      const unbeaten = containing.filter(
        (region) => !containing.some((other) => other !== region && beats.has(`${other.id}>${region.id}`)),
      );
      const regionIds = containing.map((region) => region.id).sort(compareRegionIds);
      const categories = new Set(unbeaten.map((region) => region.category));
      const [only] = categories;
      if (categories.size !== 1 || only === undefined) return { kind: 'unresolved', regionIds };
      const winners = unbeaten.map((region) => region.id).sort(compareRegionIds);
      return only === 'ignore' ? { kind: 'ignored', regionIds: winners } : { kind: 'category', category: only, regionIds: winners };
    },
  };
}
