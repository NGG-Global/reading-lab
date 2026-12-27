import { undistortPoint, type SceneCamera } from '../services/cameraModel';
import type { GrayImage } from '../services/imageFeatures';
import { createSeededRandom } from '../utils/random';

/*
 * כפולות ופריימים סינתטיים, שבהם המיקום הנכון של כל נקודה ידוע מהבנייה. הצורות נוצרות בקוד:
 * אין בהן ספר, ילד/ה או הקלטה אמיתיים, והתוצאות אינן מעידות על הדיוק בהקלטה אמיתית.
 */

/** מצלמה סינתטית בסדר גודל של שדה הראייה המתועד. אלה אינם כיולים של מכשיר. */
export const SYNTHETIC_CAMERA: SceneCamera = {
  fx: 890,
  fy: 890,
  cx: 805,
  cy: 595,
  distortion: [-0.13, 0.11, 0.0002, -0.0003, 0.01, 0.17, 0.05, 0.02],
};

/** כפולה: שורות של סימנים בצד אחד, וצורות בגוונים שונים בצד השני. */
export function syntheticSpread(seed: number, { width = 1200, height = 750, textOnRight = true } = {}): GrayImage {
  const random = createSeededRandom(seed);
  const data = new Uint8Array(width * height).fill(236);
  const half = width / 2;
  const artLeft = textOnRight ? 0 : half;
  const textLeft = textOnRight ? half : 0;
  for (let shape = 0; shape < 46; shape += 1) {
    const cx = artLeft + random.next() * half;
    const cy = random.next() * height;
    const rx = 12 + random.next() * 80;
    const ry = 12 + random.next() * 80;
    const angle = random.next() * Math.PI;
    const tone = 40 + random.next() * 190;
    const isBox = random.next() < 0.4;
    const reach = Math.max(rx, ry) * 1.5;
    for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(height, cy + reach); y += 1) {
      for (let x = Math.max(artLeft, Math.floor(cx - reach)); x < Math.min(artLeft + half, cx + reach); x += 1) {
        const u = ((x - cx) * Math.cos(angle) + (y - cy) * Math.sin(angle)) / rx;
        const v = ((y - cy) * Math.cos(angle) - (x - cx) * Math.sin(angle)) / ry;
        if (isBox ? Math.abs(u) < 1 && Math.abs(v) < 1 : u * u + v * v < 1) data[y * width + x] = tone + 12 * u;
      }
    }
  }
  const bar = (x0: number, y0: number, w: number, h: number) => {
    for (let y = Math.floor(y0); y < Math.min(height, y0 + h); y += 1) {
      for (let x = Math.floor(x0); x < Math.min(width, x0 + w); x += 1) data[y * width + x] = 30;
    }
  };
  for (let y = 110; y < height - 160; y += 62) {
    for (let x = textLeft + 60; x < textLeft + half - 80; x += 24) {
      if (random.next() < 0.17) continue;
      if (random.next() < 0.8) bar(x, y, 15, 4);
      if (random.next() < 0.6) bar(x, y, 4, 26);
      if (random.next() < 0.6) bar(x + 12, y, 4, 26);
      if (random.next() < 0.5) bar(x, y + 22, 15, 4);
      if (random.next() < 0.2) bar(x + 5, y + 9, 5, 5);
    }
  }
  return { width, height, data };
}

export interface ScenePose {
  /** מרחק הספר מהמצלמה, ביחידות של רוחב הכפולה. */
  distance: number;
  /** זוויות במעלות: הטיה קדימה, סיבוב הצידה וסיבוב במישור. */
  pitch: number;
  yaw: number;
  roll: number;
  offsetX?: number;
  offsetY?: number;
}

export interface SceneOptions {
  noise?: number;
  /** בהירות משתנה לרוחב הפריים, כחלק מהבהירות. */
  shade?: number;
  /** רדיוס טשטוש בפיקסלים, כמו בתנועה או בחוסר מיקוד. */
  blur?: number;
  /** גובה הקימור של כל עמוד, ביחידות של רוחב הכפולה. */
  curl?: number;
  /** חלק הפריים שמוסתר, מלמטה. */
  covered?: number;
  camera?: SceneCamera;
}

/** פריים של מצלמת הסצנה, והפונקציה שמחזירה את המיקום הנכון של נקודה בפריים על הכפולה. */
export function syntheticScene(page: GrayImage, pose: ScenePose, options: SceneOptions = {}) {
  const { noise = 4, shade = 0.25, blur = 0.8, curl = 0, covered = 0, camera = SYNTHETIC_CAMERA } = options;
  const width = 1600;
  const height = 1200;
  const rad = Math.PI / 180;
  const [cp, sp] = [Math.cos(pose.pitch * rad), Math.sin(pose.pitch * rad)];
  const [cy, sy] = [Math.cos(pose.yaw * rad), Math.sin(pose.yaw * rad)];
  const [cr, sr] = [Math.cos(pose.roll * rad), Math.sin(pose.roll * rad)];
  // העמודות של הסיבוב: ציר הרוחב, ציר הגובה והאנך של הספר, במערכת המצלמה.
  const right = [cy * cr, sp * sy * cr + cp * sr, -cp * sy * cr + sp * sr];
  const down = [-cy * sr, -sp * sy * sr + cp * cr, cp * sy * sr + sp * cr];
  const normal = [sy, -sp * cy, cp * cy];
  const centre = [pose.offsetX ?? 0, pose.offsetY ?? 0, pose.distance];
  const dot = (a: readonly number[], b: readonly number[]) => (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
  const ratio = page.height / page.width;
  const truth = (x: number, y: number): { x: number; y: number } | null => {
    const flat = undistortPoint(camera, x, y);
    if (flat === null) return null;
    const ray = [(flat.x - camera.cx) / camera.fx, (flat.y - camera.cy) / camera.fy, 1];
    let lift = 0;
    let u = 0;
    let v = 0;
    for (let step = 0; step < (curl === 0 ? 1 : 8); step += 1) {
      const depth = (dot(centre, normal) - lift) / dot(ray, normal);
      if (!(depth > 0)) return null;
      const hit = ray.map((value, axis) => value * depth - (centre[axis] ?? 0));
      u = dot(hit, right);
      v = dot(hit, down);
      // כל עמוד מתרומם באמצעו ויורד אל השדרה ואל השוליים.
      lift = curl * Math.sin(Math.PI * Math.min(1, Math.abs(u) * 2)) ** 2;
    }
    if (Math.abs(u) >= 0.5 || Math.abs(v) >= ratio / 2) return null;
    return { x: (u + 0.5) * page.width, y: (v + ratio / 2) * page.width };
  };
  const random = createSeededRandom(99);
  const raw = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = truth(x + 0.5, y + 0.5);
      let value = 105 + 25 * Math.sin(x / 47) * Math.cos(y / 61);
      if (at !== null) {
        const px = Math.min(Math.max(at.x - 0.5, 0), page.width - 1.01);
        const py = Math.min(Math.max(at.y - 0.5, 0), page.height - 1.01);
        const corner = Math.floor(py) * page.width + Math.floor(px);
        const wx = px % 1;
        const wy = py % 1;
        value =
          ((page.data[corner] ?? 0) * (1 - wx) + (page.data[corner + 1] ?? 0) * wx) * (1 - wy) +
          ((page.data[corner + page.width] ?? 0) * (1 - wx) + (page.data[corner + page.width + 1] ?? 0) * wx) * wy;
      }
      if (y > height * (1 - covered)) value = 150;
      raw[y * width + x] = value;
    }
  }
  const radius = Math.ceil(blur * 2);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, index) => Math.exp(-((index - radius) ** 2) / (2 * Math.max(blur, 0.01) ** 2)));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  const pass = (source: Float32Array, step: number) => {
    const result = new Float32Array(source.length);
    for (let index = 0; index < source.length; index += 1) {
      let sum = 0;
      for (let k = 0; k < kernel.length; k += 1) sum += (kernel[k] ?? 0) * (source[index + (k - radius) * step] ?? source[index] ?? 0);
      result[index] = sum / total;
    }
    return result;
  };
  const smooth = blur > 0 ? pass(pass(raw, 1), width) : raw;
  const data = new Uint8Array(width * height);
  for (let index = 0; index < data.length; index += 1) {
    const light = 1 - shade * ((index % width) / width);
    data[index] = Math.min(255, Math.max(0, (smooth[index] ?? 0) * light + (random.next() + random.next() - 1) * noise * 2.4));
  }
  return { frame: { width, height, data } satisfies GrayImage, truth };
}

/** נקודות בפריים שנמצאות על הכפולה, ברשת קבועה, עם המיקום הנכון שלהן. */
export function pointsOnPage(truth: (x: number, y: number) => { x: number; y: number } | null, step = 70) {
  const result: { x: number; y: number; page: { x: number; y: number } }[] = [];
  for (let y = step / 2; y < 1200; y += step) {
    for (let x = step / 2; x < 1600; x += step) {
      const page = truth(x, y);
      if (page !== null) result.push({ x, y, page });
    }
  }
  return result;
}
