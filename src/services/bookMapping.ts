import { createSeededRandom } from '../utils/random';
import { undistortPoint, type SceneCamera } from './cameraModel';
import { applyHomography, findHomography, localDeterminant, type Homography, type PointPairs } from './homography';
import { descriptorDistance, detectFeatures, resizeGray, type GrayImage, type ImageFeatures } from './imageFeatures';

/*
 * מיפוי ניסיוני של נקודות מווידאו הסצנה לתמונת הספר, בלי enrichment (שלב 20A). המנוע מזהה
 * בפריים את אחת מתמונות המהדורה לפי פרטים חזותיים, מחשב את המעבר בין המישורים ומעביר דרכו
 * את נקודות המבט. לתצוגה ולהשוואה בלבד: התוצאה אינה נשמרת ואינה נכנסת למדידה או לייצוא.
 *
 * כשאין די התאמות – אין תוצאה. אין השלמה מפריימים שכנים, וחוסר תוצאה אינו הסטת מבט.
 */

/** גרסת החישוב. עולה בכל שינוי שעשוי לשנות מיקום. */
export const BOOK_MAPPING_ALGORITHM = 'book_mapping_1';

/** הצלע הארוכה של תמונת הספר בזמן הזיהוי. */
export const PAGE_WORKING_PX = 1000;
const PAGE_FEATURES = 1_500;
const FRAME_FEATURES = 1_500;
/** מרחק מרבי בין תיאורים, מתוך 256. */
const MAX_DISTANCE = 72;
const MAX_RATIO = 0.82;
/** סטייה מותרת מהמישור, כחלק מהצלע הארוכה: עמוד של ספר פתוח מתעקל. */
const PLANE_TOLERANCE = 0.012;
/**
 * המקומות הנפרדים שצריכים להסכים על אותו מישור לפני כל חיפוש מכוון. בפריימים סינתטיים ספר
 * אחר הגיע ל-7 לכל היותר והספר הנכון ל-52 לפחות; הסף לא נבדק על הקלטה אמיתית.
 */
export const MIN_PLACES = 15;
const PLACE_PX = 20;
/** בסינון הראשון נבדקת אחת מכל כמה נקודות של הפריים, ורק התמונות המתאימות ביותר נבדקות במלואן. */
const COARSE_STEP = 4;
const FULL_CHECKS = 3;
/** התאמות בסביבת הנקודה, שבלעדיהן מיקומה הוא ניחוש. */
export const MIN_NEARBY_MATCHES = 4;
const NEARBY = 0.18;
/** החלק הקטן ביותר של הציר הקצר של התמונה שההתאמות צריכות לפרוס. */
const MIN_SPREAD = 0.06;
const AMBIGUOUS_SHARE = 0.6;

export interface BookPage {
  id: string;
  /** הממדים של תמונת הייחוס השמורה; המיקומים מוחזרים בפיקסלים שלה. */
  widthPx: number;
  heightPx: number;
  /** התמונה, מוקטנת או מלאה. */
  image: GrayImage;
}

export interface ScenePosition {
  x: number;
  y: number;
}

export type PointOutcome =
  | {
      status: 'mapped';
      /** פיקסלים של תמונת הייחוס, מהפינה השמאלית העליונה. */
      x: number;
      y: number;
      /** סטיית ההתאמות שסביב הנקודה, בפיקסלים של תמונת הייחוס. מדד פנימי, לא שגיאה שנמדדה. */
      spreadPx: number;
      nearbyMatches: number;
    }
  /** הנקודה מחוץ לתמונת הספר. */
  | { status: 'off_page' }
  /** אין די התאמות ליד הנקודה. */
  | { status: 'unsupported' };

export interface FrameMapping {
  pageId: string;
  /** המקומות הנפרדים בתמונה שהסכימו על הזיהוי. */
  places: number;
  /** תמונה אחרת במהדורה מתאימה לפריים כמעט באותה מידה. */
  isAmbiguous: boolean;
  points: PointOutcome[];
}

interface PreparedPage {
  page: BookPage;
  features: ImageFeatures;
  longSide: number;
  shortSide: number;
}

interface Fit {
  page: PreparedPage;
  h: Homography;
  pairs: PointPairs;
  inliers: number[];
  places: number;
}

/** מאחד את הנקודות של כמה גרסאות מעוותות של אותה תמונה, במערכת הצירים של הראשונה. */
function mergeFeatures(parts: { features: ImageFeatures; scaleX: number; scaleY: number }[]): ImageFeatures {
  const count = parts.reduce((sum, part) => sum + part.features.count, 0);
  const merged: ImageFeatures = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    descriptors: new Uint32Array(count * 8),
  };
  let at = 0;
  for (const { features, scaleX, scaleY } of parts) {
    for (let index = 0; index < features.count; index += 1) {
      merged.x[at + index] = (features.x[index] ?? 0) * scaleX;
      merged.y[at + index] = (features.y[index] ?? 0) * scaleY;
    }
    merged.descriptors.set(features.descriptors, at * 8);
    at += features.count;
  }
  return merged;
}

function preparePage(page: BookPage): PreparedPage {
  const factor = Math.min(1, PAGE_WORKING_PX / Math.max(page.image.width, page.image.height));
  const width = Math.round(page.image.width * factor);
  const height = Math.round(page.image.height * factor);
  const image = factor === 1 ? page.image : resizeGray(page.image, width, height);
  // הספר מונח בדרך כלל בזווית למצלמה, ולכן מזהים גם את התמונה כפי שהיא נראית מהצד.
  const shapes = [
    [width, height],
    [width, Math.round(height * 0.6)],
    [Math.round(width * 0.6), height],
  ] as const;
  const features = mergeFeatures(
    shapes.map(([w, h], index) => ({
      features: detectFeatures(index === 0 ? image : resizeGray(image, w, h), index === 0 ? PAGE_FEATURES : PAGE_FEATURES * 0.6),
      scaleX: width / w,
      scaleY: height / h,
    })),
  );
  const long = Math.max(width, height);
  return { page: { ...page, image: { width, height, data: new Uint8Array(0) } }, features, longSide: long, shortSide: Math.min(width, height) };
}

/** זוגות של נקודות בפריים ובתמונה, כשההתאמה הטובה בולטת לעומת מקומות אחרים בתמונה. */
function matchFeatures(frame: ImageFeatures, page: PreparedPage, step = 1): PointPairs {
  const { features } = page;
  const apart = (page.longSide * 0.01) ** 2;
  const fromX: number[] = [];
  const fromY: number[] = [];
  const toX: number[] = [];
  const toY: number[] = [];
  for (let index = 0; index < frame.count; index += step) {
    if (Number.isNaN(frame.x[index])) continue;
    let best = -1;
    let bestDistance = MAX_DISTANCE + 1;
    let second = 257;
    for (let candidate = 0; candidate < features.count; candidate += 1) {
      const distance = descriptorDistance(frame.descriptors, index, features.descriptors, candidate, second);
      if (distance >= second) continue;
      // אותה פינה מופיעה בכמה גדלים; רק מקום אחר בתמונה הוא מתחרה.
      const isSamePlace =
        best !== -1 &&
        ((features.x[candidate] ?? 0) - (features.x[best] ?? 0)) ** 2 + ((features.y[candidate] ?? 0) - (features.y[best] ?? 0)) ** 2 < apart;
      if (distance < bestDistance) {
        if (!isSamePlace && best !== -1) second = bestDistance;
        best = candidate;
        bestDistance = distance;
      } else if (!isSamePlace) second = distance;
    }
    if (best === -1 || bestDistance > second * MAX_RATIO) continue;
    fromX.push(frame.x[index] ?? 0);
    fromY.push(frame.y[index] ?? 0);
    toX.push(features.x[best] ?? 0);
    toY.push(features.y[best] ?? 0);
  }
  return toPairs(fromX, fromY, toX, toY);
}

function toPairs(fromX: number[], fromY: number[], toX: number[], toY: number[]): PointPairs {
  return {
    count: fromX.length,
    fromX: Float64Array.from(fromX),
    fromY: Float64Array.from(fromY),
    toX: Float64Array.from(toX),
    toY: Float64Array.from(toY),
  };
}

/** אחרי שהמישור ידוע: מחפש לכל נקודה בפריים את ההתאמה בקרבת המקום הצפוי, ומוסיף התאמות. */
function guidedPairs(frame: ImageFeatures, page: PreparedPage, h: Homography, tolerance: number): PointPairs {
  const { features } = page;
  const cellPx = tolerance;
  const perRow = Math.ceil(page.page.image.width / cellPx) + 1;
  const cells = new Map<number, number[]>();
  for (let index = 0; index < features.count; index += 1) {
    const key = Math.floor((features.y[index] ?? 0) / cellPx) * perRow + Math.floor((features.x[index] ?? 0) / cellPx);
    const cell = cells.get(key);
    if (cell === undefined) cells.set(key, [index]);
    else cell.push(index);
  }
  const fromX: number[] = [];
  const fromY: number[] = [];
  const toX: number[] = [];
  const toY: number[] = [];
  for (let index = 0; index < frame.count; index += 1) {
    const x = frame.x[index] ?? Number.NaN;
    const y = frame.y[index] ?? Number.NaN;
    const at = applyHomography(h, x, y);
    if (!(at.w * (h[8] ?? 0) > 0) || at.x < 0 || at.y < 0 || at.x > page.page.image.width || at.y > page.page.image.height) continue;
    let best = -1;
    let bestDistance = MAX_DISTANCE + 1;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        for (const candidate of cells.get((Math.floor(at.y / cellPx) + dy) * perRow + Math.floor(at.x / cellPx) + dx) ?? []) {
          if (Math.hypot((features.x[candidate] ?? 0) - at.x, (features.y[candidate] ?? 0) - at.y) > tolerance) continue;
          const distance = descriptorDistance(frame.descriptors, index, features.descriptors, candidate, bestDistance);
          if (distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
          }
        }
      }
    }
    if (best === -1) continue;
    fromX.push(x);
    fromY.push(y);
    toX.push(features.x[best] ?? 0);
    toY.push(features.y[best] ?? 0);
  }
  return toPairs(fromX, fromY, toX, toY);
}

/**
 * מספר המקומות הנפרדים בתמונה שיש בהם התאמה. אותה פינה בכמה גדלים, או כמה פינות של אותה
 * אות, אינן ראיות נפרדות.
 */
function uniquePlaces(pairs: PointPairs, best: readonly number[], cellPx: number): number {
  return new Set(best.map((at) => Math.floor((pairs.toY[at] ?? 0) / cellPx) * 10_000 + Math.floor((pairs.toX[at] ?? 0) / cellPx))).size;
}

/** ההתאמות פרוסות על שטח של ממש, ולא מרוכזות בנקודה או לאורך קו. */
function isSpread(fit: Fit): boolean {
  const { pairs, inliers, page } = fit;
  const mean = (values: Float64Array) => inliers.reduce((sum, at) => sum + (values[at] ?? 0), 0) / inliers.length;
  const mx = mean(pairs.toX);
  const my = mean(pairs.toY);
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const at of inliers) {
    const dx = (pairs.toX[at] ?? 0) - mx;
    const dy = (pairs.toY[at] ?? 0) - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const n = inliers.length;
  const smaller = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
  return Math.sqrt(Math.max(0, smaller) / n) >= page.shortSide * MIN_SPREAD;
}

/** המיפוי שומר על כיוון (אינו מראה) ועל צד אחד של האופק בכל ההתאמות. */
function isPhysical({ h, pairs, inliers }: Fit): boolean {
  const sign = Math.sign(applyHomography(h, pairs.fromX[inliers[0] ?? 0] ?? 0, pairs.fromY[inliers[0] ?? 0] ?? 0).w);
  return inliers.every((at) => {
    const x = pairs.fromX[at] ?? 0;
    const y = pairs.fromY[at] ?? 0;
    return Math.sign(applyHomography(h, x, y).w) === sign && localDeterminant(h, x, y) * sign > 0;
  });
}

function fitPage(frame: ImageFeatures, page: PreparedPage): Fit | null {
  const tolerance = page.longSide * PLANE_TOLERANCE;
  const pairs = matchFeatures(frame, page);
  const seeded = createSeededRandom(7);
  const random = () => seeded.next();
  const found = findHomography(pairs, tolerance, random);
  if (found === null) return null;
  // ההחלטה אם זו התמונה נעשית כאן, לפני החיפוש המכוון: הוא מוצא התאמות גם במישור מקרי.
  const places = uniquePlaces(pairs, found.inliers, PLACE_PX);
  if (places < MIN_PLACES) return null;
  const guided = guidedPairs(frame, page, found.h, tolerance * 1.5);
  const refined = findHomography(guided, tolerance, random, 300);
  const fit: Fit =
    refined !== null && refined.inliers.length >= found.inliers.length
      ? { page, h: refined.h, pairs: guided, inliers: refined.inliers, places }
      : { page, h: found.h, pairs, inliers: found.inliers, places };
  return isPhysical(fit) && isSpread(fit) ? fit : null;
}

/**
 * המיקום של נקודה אחת: המישור, ותיקון לפי הסטייה של ההתאמות הקרובות (עמוד מתעקל). בלי די
 * התאמות קרובות אין תוצאה.
 */
function mapPoint(fit: Fit, x: number, y: number): PointOutcome {
  const { h, pairs, inliers, page } = fit;
  const first = inliers[0] ?? 0;
  const at = applyHomography(h, x, y);
  const side = applyHomography(h, pairs.fromX[first] ?? 0, pairs.fromY[first] ?? 0).w;
  const { width, height } = page.page.image;
  // נקודה מעבר לאופק של המישור אינה על הספר.
  if (at.w * side <= 0) return { status: 'off_page' };
  const reach = page.longSide * NEARBY;
  let weight = 0;
  let shiftX = 0;
  let shiftY = 0;
  let squares = 0;
  let nearby = 0;
  for (const index of inliers) {
    const px = pairs.toX[index] ?? 0;
    const py = pairs.toY[index] ?? 0;
    const distance = Math.hypot(px - at.x, py - at.y);
    if (distance > reach) continue;
    const predicted = applyHomography(h, pairs.fromX[index] ?? 0, pairs.fromY[index] ?? 0);
    const w = Math.exp(-((distance / (reach * 0.4)) ** 2));
    nearby += 1;
    weight += w;
    shiftX += w * (px - predicted.x);
    shiftY += w * (py - predicted.y);
    squares += w * ((px - predicted.x) ** 2 + (py - predicted.y) ** 2);
  }
  // התיקון נחלש כשיש מעט התאמות.
  const dx = shiftX / (weight + 1);
  const dy = shiftY / (weight + 1);
  const mx = at.x + dx;
  const my = at.y + dy;
  if (mx < 0 || my < 0 || mx >= width || my >= height) return { status: 'off_page' };
  if (nearby < MIN_NEARBY_MATCHES) return { status: 'unsupported' };
  const toFull = page.page.widthPx / width;
  return {
    status: 'mapped',
    x: mx * toFull,
    y: (my * page.page.heightPx) / height,
    spreadPx: Math.sqrt(squares / Math.max(weight, 1e-6)) * toFull,
    nearbyMatches: nearby,
  };
}

export interface BookMapper {
  pageCount: number;
  /**
   * מזהה את התמונה בפריים ומעביר אליה נקודות (בפיקסלים של הפריים). `null` – אף תמונה לא זוהתה.
   */
  locate: (frame: GrayImage, points: readonly ScenePosition[]) => FrameMapping | null;
}

export function createBookMapper(pages: readonly BookPage[], camera: SceneCamera | null): BookMapper {
  const prepared = pages.map(preparePage);
  const straight = (x: number, y: number) => (camera === null ? { x, y } : undistortPoint(camera, x, y));
  return {
    pageCount: prepared.length,
    locate: (frame, points) => {
      const features = detectFeatures(frame, FRAME_FEATURES);
      for (let index = 0; index < features.count; index += 1) {
        const at = straight(features.x[index] ?? 0, features.y[index] ?? 0);
        features.x[index] = at?.x ?? Number.NaN;
        features.y[index] = at?.y ?? Number.NaN;
      }
      // התמונה שזוהתה בפריים הקודם אינה מקבלת יתרון: כפולות של אותו ספר דומות זו לזו.
      const candidates =
        prepared.length <= FULL_CHECKS
          ? prepared
          : prepared
              .map((page) => ({ page, score: matchFeatures(features, page, COARSE_STEP).count }))
              .sort((a, b) => b.score - a.score)
              .slice(0, FULL_CHECKS)
              .map((entry) => entry.page);
      const fits = candidates.flatMap((page) => fitPage(features, page) ?? []).sort((a, b) => b.places - a.places);
      const best = fits[0];
      const second = fits[1]?.places ?? 0;
      if (best === undefined) return null;
      return {
        pageId: best.page.page.id,
        places: best.places,
        isAmbiguous: second >= best.places * AMBIGUOUS_SHARE,
        points: points.map(({ x, y }) => {
          const at = straight(x, y);
          return at === null ? { status: 'unsupported' } : mapPoint(best, at.x, at.y);
        }),
      };
    },
  };
}
