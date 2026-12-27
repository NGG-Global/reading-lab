import { createSeededRandom } from '../utils/random';

/*
 * נקודות מזוהות בתמונה אפורה, ותיאור של 256 סיביות לכל אחת (פינות FAST, כיוון לפי מרכז
 * הבהירות והשוואות בהירות מסובבות, לפי הרעיון של ORB). חישוב טהור וקבוע: אותה תמונה נותנת
 * תמיד אותן נקודות. המיקומים בפיקסלים של התמונה שנמסרה, עם ראשית בפינה השמאלית העליונה
 * וקואורדינטות על שפות הפיקסלים, כמו בהגדרות ה-AOI.
 */

export interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface ImageFeatures {
  count: number;
  x: Float32Array;
  y: Float32Array;
  /** 8 מילים של 32 סיביות לכל נקודה, מהחזקה לחלשה. */
  descriptors: Uint32Array;
}

export const DESCRIPTOR_WORDS = 8;
const PATCH_RADIUS = 15;
/** השוליים שבהם אי אפשר לחשב תיאור: הדגימות מסתובבות עם הנקודה. */
const BORDER = 20;
const ANGLE_STEPS = 32;
const SCALE = 1.25;
const FAST_THRESHOLD = 14;
const CELL_PX = 32;

/** רוחב השורה של עיגול ברדיוס `PATCH_RADIUS`, לכל מרחק אנכי. */
const HALF_WIDTHS = Array.from({ length: PATCH_RADIUS + 1 }, (_, dy) =>
  Math.floor(Math.sqrt(PATCH_RADIUS * PATCH_RADIUS - dy * dy)),
);

/** 256 זוגות נקודות להשוואה, בהתפלגות נורמלית סביב המרכז, לכל אחד מכיווני הסיבוב. */
const PATTERNS: readonly Int8Array[] = (() => {
  const seeded = createSeededRandom(20_261_227);
  const random = () => seeded.next();
  const normal = () => {
    for (;;) {
      const value = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()) * 6.2;
      if (Math.abs(value) <= 12) return value;
    }
  };
  const base = Array.from({ length: 256 * 4 }, normal);
  return Array.from({ length: ANGLE_STEPS }, (_, step) => {
    const angle = (step * 2 * Math.PI) / ANGLE_STEPS;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rotated = new Int8Array(base.length);
    for (let index = 0; index < base.length; index += 2) {
      const x = base[index] ?? 0;
      const y = base[index + 1] ?? 0;
      rotated[index] = Math.round(x * cos - y * sin);
      rotated[index + 1] = Math.round(x * sin + y * cos);
    }
    return rotated;
  });
})();

export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let index = 0, offset = 0; index < data.length; index += 1, offset += 4) {
    data[index] = ((rgba[offset] ?? 0) * 77 + (rgba[offset + 1] ?? 0) * 150 + (rgba[offset + 2] ?? 0) * 29) >> 8;
  }
  return { width, height, data };
}

/** הקטנה או עיוות אחיד בדגימה בילינארית. מיועד ליחסים קרובים ל-1; הקטנה גדולה נעשית בשלבים. */
export function resizeGray(source: GrayImage, width: number, height: number): GrayImage {
  if (source.width > width * 2 || source.height > height * 2) {
    return resizeGray(halve(source, source.width > width * 2, source.height > height * 2), width, height);
  }
  const data = new Uint8Array(width * height);
  const columns = new Int32Array(width);
  const weights = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const at = Math.min(Math.max(((x + 0.5) * source.width) / width - 0.5, 0), source.width - 1.001);
    columns[x] = Math.floor(at);
    weights[x] = at - Math.floor(at);
  }
  const from = source.data;
  for (let y = 0; y < height; y += 1) {
    const at = Math.min(Math.max(((y + 0.5) * source.height) / height - 0.5, 0), source.height - 1.001);
    const top = Math.floor(at) * source.width;
    const wy = at - Math.floor(at);
    for (let x = 0; x < width; x += 1) {
      const left = top + (columns[x] ?? 0);
      const wx = weights[x] ?? 0;
      const upper = (from[left] ?? 0) * (1 - wx) + (from[left + 1] ?? 0) * wx;
      const lower = (from[left + source.width] ?? 0) * (1 - wx) + (from[left + source.width + 1] ?? 0) * wx;
      data[y * width + x] = upper * (1 - wy) + lower * wy + 0.5;
    }
  }
  return { width, height, data };
}

function halve(source: GrayImage, inX: boolean, inY: boolean): GrayImage {
  const stepX = inX ? 2 : 1;
  const stepY = inY ? 2 : 1;
  const width = Math.floor(source.width / stepX);
  const height = Math.floor(source.height / stepY);
  const data = new Uint8Array(width * height);
  const count = stepX * stepY;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = count >> 1;
      for (let dy = 0; dy < stepY; dy += 1) {
        for (let dx = 0; dx < stepX; dx += 1) sum += source.data[(y * stepY + dy) * source.width + x * stepX + dx] ?? 0;
      }
      data[y * width + x] = sum / count;
    }
  }
  return { width, height, data };
}

/** טשטוש 5×5, כדי שהשוואה של פיקסל בודד לא תיקבע לפי רעש. */
function blur({ width, height, data }: GrayImage): Uint8Array {
  const rows = new Uint16Array(data.length);
  const result = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    const line = y * width;
    for (let x = 2; x < width - 2; x += 1) {
      const at = line + x;
      rows[at] =
        (data[at - 2] ?? 0) + (data[at + 2] ?? 0) + 4 * ((data[at - 1] ?? 0) + (data[at + 1] ?? 0)) + 6 * (data[at] ?? 0);
    }
  }
  for (let y = 2; y < height - 2; y += 1) {
    const line = y * width;
    for (let x = 2; x < width - 2; x += 1) {
      const at = line + x;
      result[at] =
        ((rows[at - 2 * width] ?? 0) +
          (rows[at + 2 * width] ?? 0) +
          4 * ((rows[at - width] ?? 0) + (rows[at + width] ?? 0)) +
          6 * (rows[at] ?? 0) +
          128) >>
        8;
    }
  }
  return result;
}

interface Corner {
  x: number;
  y: number;
  score: number;
}

/** פינות FAST-9: 9 פיקסלים רצופים על מעגל, שכולם בהירים או כהים מהמרכז. */
function corners({ width, height, data }: GrayImage): Corner[] {
  if (width <= 2 * BORDER || height <= 2 * BORDER) return [];
  const circle = [
    [0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3],
    [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3],
  ].map(([dx = 0, dy = 0]) => dy * width + dx);
  const ring = Int32Array.from([...circle, ...circle.slice(0, 8)]);
  const [north = 0, east = 0, south = 0, west = 0] = [circle[0], circle[4], circle[8], circle[12]];
  const scores = new Uint16Array(data.length);
  const found: number[] = [];
  for (let y = BORDER; y < height - BORDER; y += 1) {
    for (let x = BORDER, at = y * width + BORDER; x < width - BORDER; x += 1, at += 1) {
      const centre = data[at] ?? 0;
      const high = centre + FAST_THRESHOLD;
      const low = centre - FAST_THRESHOLD;
      const n = data[at + north] ?? 0;
      const s = data[at + south] ?? 0;
      const e = data[at + east] ?? 0;
      const w = data[at + west] ?? 0;
      // רצף של 9 מתוך 16 מכסה לפחות אחת משתי הנקודות הנגדיות בכל ציר.
      const mayBeBright = (n > high || s > high) && (e > high || w > high);
      const mayBeDark = (n < low || s < low) && (e < low || w < low);
      if (!mayBeBright && !mayBeDark) continue;
      let bright = 0;
      let dark = 0;
      let isCorner = false;
      let sum = 0;
      for (let index = 0; index < 24; index += 1) {
        const value = data[at + (ring[index] ?? 0)] ?? 0;
        bright = value > high ? bright + 1 : 0;
        dark = value < low ? dark + 1 : 0;
        if (bright >= 9 || dark >= 9) isCorner = true;
        if (index < 16) {
          const difference = Math.abs(value - centre) - FAST_THRESHOLD;
          if (difference > 0) sum += difference;
        }
      }
      if (!isCorner) continue;
      scores[at] = sum + 1;
      found.push(at);
    }
  }
  const result: Corner[] = [];
  for (const at of found) {
    const score = scores[at] ?? 0;
    const isPeak =
      score > (scores[at - 1] ?? 0) &&
      score >= (scores[at + 1] ?? 0) &&
      score > (scores[at - width] ?? 0) &&
      score > (scores[at - width - 1] ?? 0) &&
      score > (scores[at - width + 1] ?? 0) &&
      score >= (scores[at + width] ?? 0) &&
      score >= (scores[at + width - 1] ?? 0) &&
      score >= (scores[at + width + 1] ?? 0);
    if (isPeak) result.push({ x: at % width, y: Math.floor(at / width), score });
  }
  return result;
}

/** בוחר עד `limit` פינות, בסבבים בין תאים, כדי שאזור עמוס בטקסט לא יקבל את כולן. */
function spread(found: Corner[], width: number, limit: number): Corner[] {
  const cells = new Map<number, Corner[]>();
  const perRow = Math.ceil(width / CELL_PX);
  for (const corner of found) {
    const key = Math.floor(corner.y / CELL_PX) * perRow + Math.floor(corner.x / CELL_PX);
    const cell = cells.get(key);
    if (cell === undefined) cells.set(key, [corner]);
    else cell.push(corner);
  }
  const ranked: { corner: Corner; round: number }[] = [];
  for (const cell of cells.values()) {
    cell.sort((a, b) => b.score - a.score);
    cell.forEach((corner, round) => ranked.push({ corner, round }));
  }
  ranked.sort((a, b) => a.round - b.round || b.corner.score - a.corner.score);
  return ranked.slice(0, limit).map((entry) => entry.corner);
}

function angleStep(data: Uint8Array, width: number, at: number): number {
  let mx = 0;
  let my = 0;
  for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy += 1) {
    const half = HALF_WIDTHS[Math.abs(dy)] ?? 0;
    let row = 0;
    for (let dx = -half; dx <= half; dx += 1) {
      const value = data[at + dy * width + dx] ?? 0;
      mx += dx * value;
      row += value;
    }
    my += dy * row;
  }
  return (Math.round((Math.atan2(my, mx) * ANGLE_STEPS) / (2 * Math.PI)) + ANGLE_STEPS) % ANGLE_STEPS;
}

export function detectFeatures(image: GrayImage, maxFeatures: number, levels = 6): ImageFeatures {
  const x = new Float32Array(maxFeatures);
  const y = new Float32Array(maxFeatures);
  const descriptors = new Uint32Array(maxFeatures * DESCRIPTOR_WORDS);
  const share = (1 - 1 / SCALE) / (1 - SCALE ** -levels);
  let count = 0;
  let level = image;
  for (let index = 0; index < levels; index += 1) {
    if (index > 0) {
      const factor = SCALE ** index;
      const width = Math.round(image.width / factor);
      const height = Math.round(image.height / factor);
      if (Math.min(width, height) <= 2 * BORDER + 8) break;
      level = resizeGray(level, width, height);
    }
    const limit = Math.min(maxFeatures - count, Math.ceil(maxFeatures * share * SCALE ** -index));
    const chosen = spread(corners(level), level.width, limit);
    if (chosen.length === 0) continue;
    const smooth = blur(level);
    const scaleX = image.width / level.width;
    const scaleY = image.height / level.height;
    for (const corner of chosen) {
      const at = corner.y * level.width + corner.x;
      const pattern = PATTERNS[angleStep(level.data, level.width, at)] ?? new Int8Array(0);
      for (let word = 0, step = 0; word < DESCRIPTOR_WORDS; word += 1) {
        let bits = 0;
        for (let bit = 0; bit < 32; bit += 1, step += 4) {
          const a = smooth[at + (pattern[step + 1] ?? 0) * level.width + (pattern[step] ?? 0)] ?? 0;
          const b = smooth[at + (pattern[step + 3] ?? 0) * level.width + (pattern[step + 2] ?? 0)] ?? 0;
          bits = (bits << 1) | (a < b ? 1 : 0);
        }
        descriptors[count * DESCRIPTOR_WORDS + word] = bits;
      }
      x[count] = (corner.x + 0.5) * scaleX;
      y[count] = (corner.y + 0.5) * scaleY;
      count += 1;
    }
  }
  return {
    count,
    x: x.slice(0, count),
    y: y.slice(0, count),
    descriptors: descriptors.slice(0, count * DESCRIPTOR_WORDS),
  };
}

function bitCount(value: number): number {
  let bits = value - ((value >>> 1) & 0x55555555);
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return Math.imul((bits + (bits >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** מספר הסיביות השונות, או ערך שאינו קטן מ-`limit` ברגע שהוא נחצה. */
export function descriptorDistance(a: Uint32Array, ai: number, b: Uint32Array, bi: number, limit = 257): number {
  let distance = 0;
  const from = ai * DESCRIPTOR_WORDS;
  const to = bi * DESCRIPTOR_WORDS;
  for (let word = 0; word < DESCRIPTOR_WORDS; word += 1) {
    distance += bitCount(((a[from + word] ?? 0) ^ (b[to + word] ?? 0)) >>> 0);
    if (distance >= limit) return distance;
  }
  return distance;
}
