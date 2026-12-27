/*
 * עיוות העדשה של מצלמת הסצנה. הומוגרפיה בין הווידאו לעמוד מדויקת רק אחרי שהעיוות הוסר
 * מהנקודות. השמות `camera_matrix` ו-`dist_coefs` והסדר ‎(k1, k2, p1, p2, k3, k4, k5, k6)‎
 * לפי התיעוד של Pupil Labs, שנקרא ב-27 בדצמבר 2026. מבנה המטריצה בקובץ אינו מתועד, ולכן
 * מתקבלים 9 מספרים, ברצף או ב-3 שורות; קובץ אחר אינו משמש.
 */

export interface SceneCamera {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** 8 מקדמים. */
  distortion: readonly number[];
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function numbers(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const flat: unknown[] = value.flat(2);
  return flat.every(finite) ? flat : null;
}

/** קורא את `scene_camera.json`. `null` – מבנה שאינו המתועד; אין השלמה של ערכים. */
export function parseSceneCamera(bytes: Uint8Array): SceneCamera | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const matrix = numbers('camera_matrix' in parsed ? parsed.camera_matrix : null);
  const distortion = numbers('dist_coefs' in parsed ? parsed.dist_coefs : null);
  if (matrix?.length !== 9 || distortion?.length !== 8) return null;
  const [fx = 0, skew = 0, cx = 0, , fy = 0, cy = 0] = matrix;
  return fx > 0 && fy > 0 && skew === 0 ? { fx, fy, cx, cy, distortion } : null;
}

function distortNormalized(camera: SceneCamera, x: number, y: number): { x: number; y: number } {
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0, k4 = 0, k5 = 0, k6 = 0] = camera.distortion;
  const r2 = x * x + y * y;
  const radial = (1 + r2 * (k1 + r2 * (k2 + r2 * k3))) / (1 + r2 * (k4 + r2 * (k5 + r2 * k6)));
  return {
    x: x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x),
    y: y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y,
  };
}

export function distortPoint(camera: SceneCamera, x: number, y: number): { x: number; y: number } {
  const bent = distortNormalized(camera, (x - camera.cx) / camera.fx, (y - camera.cy) / camera.fy);
  return { x: bent.x * camera.fx + camera.cx, y: bent.y * camera.fy + camera.cy };
}

/** הנקודה כפי שהייתה נראית בעדשה בלי עיוות, באותם מוקד ומרכז. `null` – אין פתרון יציב. */
export function undistortPoint(camera: SceneCamera, x: number, y: number): { x: number; y: number } | null {
  const targetX = (x - camera.cx) / camera.fx;
  const targetY = (y - camera.cy) / camera.fy;
  let ux = targetX;
  let uy = targetY;
  for (let step = 0; step < 30; step += 1) {
    const bent = distortNormalized(camera, ux, uy);
    const dx = targetX - bent.x;
    const dy = targetY - bent.y;
    ux += dx;
    uy += dy;
    if (Math.abs(dx) + Math.abs(dy) < 1e-7) return { x: ux * camera.fx + camera.cx, y: uy * camera.fy + camera.cy };
  }
  return null;
}
