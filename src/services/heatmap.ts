/*
 * מפת חום של משך הקיבועים על תמונת ייחוס (שלב 18E). תצוגה תיאורית בלבד: אין בה מבחן,
 * סף מובהקות או השוואה בין קבוצות.
 *
 * החישוב: משך כל קיבוע נצבר בתא שבו הוא נמצא, ברשת קבועה בקואורדינטות התמונה, ואז הרשת
 * מוחלקת בגרעין גאוס. הגרעין מנורמל לסכום 1 ונחתך ב-3 סטיות תקן; מה שגולש מעבר לקצה
 * התמונה אינו מוחזר פנימה. התוצאה אינה תלויה בהגדלה, בחלון או ברזולוציית המסך.
 */

/** מספר התאים בצלע הארוכה של התמונה. */
export const HEATMAP_GRID = 256;
/**
 * סטיית התקן של הגרעין, כחלק מהצלע הארוכה של התמונה. זו בחירה לתצוגה: מרחק הצפייה אינו
 * נרשם בייצוא, ולכן אי אפשר לבטא את הגרעין במעלות של זווית ראייה.
 */
export const HEATMAP_SIGMA_SHARE = 0.02;
const TRUNCATION = 3;

/**
 * `total_duration` – כל אלפית שנייה שווה, ולכן מי שהביט/ה זמן רב יותר משפיע/ה יותר.
 * `equal_participants` – המשכים של כל נבדק/ת מנורמלים לסכום 1 ואז ממוצעים בין הנבדקים.
 */
export type HeatmapWeighting = 'total_duration' | 'equal_participants';

export interface HeatPoint {
  x: number;
  y: number;
  durationMs: number;
  participant: string;
}

export interface Heatmap {
  columns: number;
  rows: number;
  /** הצפיפות בכל תא אחרי ההחלקה: אלפיות שנייה, או חלק מהזמן הממוצע של נבדק/ת. */
  values: Float64Array;
  max: number;
  /** סכום המשקל לפני ההחלקה. */
  total: number;
  pointCount: number;
  participantCount: number;
  sigmaPx: number;
}

function kernelOf(sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(sigma * TRUNCATION));
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let index = 0; index < kernel.length; index += 1) {
    const value = Math.exp(-((index - radius) ** 2) / (2 * sigma * sigma));
    kernel[index] = value;
    sum += value;
  }
  return kernel.map((value) => value / sum);
}

/** החלקה בציר אחד. `stride` – המרחק בין תאים סמוכים בציר, `lines` – תחילת כל שורה. */
function blur(source: Float64Array, length: number, stride: number, lines: number, lineStride: number, kernel: Float64Array): Float64Array {
  const target = new Float64Array(source.length);
  const radius = (kernel.length - 1) / 2;
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStride;
    for (let index = 0; index < length; index += 1) {
      const value = source[base + index * stride] ?? 0;
      if (value === 0) continue;
      const from = Math.max(0, index - radius);
      const to = Math.min(length - 1, index + radius);
      for (let cell = from; cell <= to; cell += 1) {
        const at = base + cell * stride;
        target[at] = (target[at] ?? 0) + value * (kernel[cell - index + radius] ?? 0);
      }
    }
  }
  return target;
}

/** `null` – אין קיבוע בתוך התמונה עם משך חיובי. קיבוע שמחוץ לתמונה אינו נכלל. */
export function buildHeatmap(
  points: readonly HeatPoint[],
  widthPx: number,
  heightPx: number,
  weighting: HeatmapWeighting,
): Heatmap | null {
  const longest = Math.max(widthPx, heightPx);
  if (!(longest > 0)) return null;
  const columns = Math.max(1, Math.round((widthPx / longest) * HEATMAP_GRID));
  const rows = Math.max(1, Math.round((heightPx / longest) * HEATMAP_GRID));
  const inside = points.filter(
    (point) => point.x >= 0 && point.y >= 0 && point.x < widthPx && point.y < heightPx && point.durationMs > 0,
  );
  if (inside.length === 0) return null;
  const totals = new Map<string, number>();
  for (const point of inside) totals.set(point.participant, (totals.get(point.participant) ?? 0) + point.durationMs);
  const grid = new Float64Array(columns * rows);
  let total = 0;
  for (const point of inside) {
    const column = Math.min(columns - 1, Math.floor((point.x / widthPx) * columns));
    const row = Math.min(rows - 1, Math.floor((point.y / heightPx) * rows));
    const weight =
      weighting === 'total_duration'
        ? point.durationMs
        : point.durationMs / (totals.get(point.participant) ?? 1) / totals.size;
    const at = row * columns + column;
    grid[at] = (grid[at] ?? 0) + weight;
    total += weight;
  }
  const kernel = kernelOf(HEATMAP_SIGMA_SHARE * HEATMAP_GRID);
  const values = blur(blur(grid, columns, 1, rows, columns, kernel), rows, columns, columns, 1, kernel);
  let max = 0;
  for (const value of values) if (value > max) max = value;
  return {
    columns,
    rows,
    values,
    max,
    total,
    pointCount: inside.length,
    participantCount: totals.size,
    sigmaPx: HEATMAP_SIGMA_SHARE * longest,
  };
}

/** סולם רציף מבהיר לכהה: הבהירות יורדת והאטימות עולה עם הצפיפות. */
const RAMP: readonly (readonly [number, number, number])[] = [
  [255, 214, 120],
  [240, 120, 60],
  [150, 20, 70],
];
/** מתחת לחלק הזה מהשיא התא שקוף, כדי שהספר יישאר קריא. */
const FLOOR = 0.03;

export function heatColor(share: number): [number, number, number, number] {
  if (!(share >= FLOOR)) return [0, 0, 0, 0];
  const position = Math.min(1, share) * (RAMP.length - 1);
  const index = Math.min(RAMP.length - 2, Math.floor(position));
  const from = RAMP[index] ?? [0, 0, 0];
  const to = RAMP[index + 1] ?? from;
  const part = position - index;
  const mix = (channel: 0 | 1 | 2) => Math.round(from[channel] + (to[channel] - from[channel]) * part);
  return [mix(0), mix(1), mix(2), Math.round(255 * (0.35 + 0.45 * Math.min(1, share)))];
}

/** הפיקסלים של המפה, תא לכל פיקסל. הצבע יחסי לשיא של אותה מפה בלבד. */
export function heatmapPixels(map: Heatmap): Uint8Array {
  const pixels = new Uint8Array(map.values.length * 4);
  map.values.forEach((value, index) => {
    pixels.set(heatColor(map.max === 0 ? 0 : value / map.max), index * 4);
  });
  return pixels;
}
