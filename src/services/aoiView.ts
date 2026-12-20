import type { AoiPoint } from '../models';

/*
 * מערכת התצוגה של עורך ה-AOI (שלב 16). התצוגה היא העתקה פשוטה מקואורדינטות התמונה
 * לפיקסלים של CSS בתוך משטח העבודה: `screen = image · scale + offset`. אירועי מצביע
 * (עכבר, עט ומגע) מגיעים בפיקסלים של CSS, ולכן יחס הפיקסלים של המכשיר אינו משפיע; גודל
 * החלון ורמת ההגדלה משפיעים רק על התצוגה. הנקודות שנשמרות מוצמדות לפיקסל שלם של
 * התמונה המקורית, כך שהגיאומטריה השמורה אינה תלויה באף אחד מהם.
 */

export interface ViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** הגדלה מזערית ומרבית (פיקסלי CSS לפיקסל תמונה). */
export const MIN_VIEW_SCALE = 0.02;
export const MAX_VIEW_SCALE = 32;

function clampScale(scale: number): number {
  return Math.min(MAX_VIEW_SCALE, Math.max(MIN_VIEW_SCALE, scale));
}

/** התאמה למסך: התמונה כולה במרכז משטח העבודה, עם שוליים. */
export function fitTransform(
  viewWidth: number,
  viewHeight: number,
  imageWidth: number,
  imageHeight: number,
  padding = 16,
): ViewTransform {
  const availableWidth = Math.max(1, viewWidth - padding * 2);
  const availableHeight = Math.max(1, viewHeight - padding * 2);
  const scale = clampScale(Math.min(availableWidth / imageWidth, availableHeight / imageHeight));
  return {
    scale,
    offsetX: (viewWidth - imageWidth * scale) / 2,
    offsetY: (viewHeight - imageHeight * scale) / 2,
  };
}

/** גודל אמיתי (פיקסל תמונה אחד לפיקסל CSS אחד), במרכז משטח העבודה. */
export function actualSizeTransform(
  viewWidth: number,
  viewHeight: number,
  imageWidth: number,
  imageHeight: number,
): ViewTransform {
  return { scale: 1, offsetX: (viewWidth - imageWidth) / 2, offsetY: (viewHeight - imageHeight) / 2 };
}

export function screenToImage(transform: ViewTransform, point: ScreenPoint): ScreenPoint {
  return {
    x: (point.x - transform.offsetX) / transform.scale,
    y: (point.y - transform.offsetY) / transform.scale,
  };
}

export function imageToScreen(transform: ViewTransform, point: ScreenPoint): ScreenPoint {
  return {
    x: point.x * transform.scale + transform.offsetX,
    y: point.y * transform.scale + transform.offsetY,
  };
}

/** הגדלה או הקטנה סביב נקודה במסך: נקודת התמונה שמתחתיה נשארת במקומה. */
export function zoomAt(transform: ViewTransform, factor: number, anchor: ScreenPoint): ViewTransform {
  const scale = clampScale(transform.scale * factor);
  const image = screenToImage(transform, anchor);
  return { scale, offsetX: anchor.x - image.x * scale, offsetY: anchor.y - image.y * scale };
}

export function panBy(transform: ViewTransform, dx: number, dy: number): ViewTransform {
  return { ...transform, offsetX: transform.offsetX + dx, offsetY: transform.offsetY + dy };
}

/**
 * צביטה בשתי אצבעות: ההגדלה לפי יחס המרחקים, ונקודת התמונה שהייתה בין האצבעות
 * בתחילת המחווה עוקבת אחרי נקודת האמצע הנוכחית.
 */
export function pinchTransform(
  start: ViewTransform,
  startA: ScreenPoint,
  startB: ScreenPoint,
  currentA: ScreenPoint,
  currentB: ScreenPoint,
): ViewTransform {
  const startDistance = Math.hypot(startB.x - startA.x, startB.y - startA.y);
  const currentDistance = Math.hypot(currentB.x - currentA.x, currentB.y - currentA.y);
  const factor = startDistance > 0 ? currentDistance / startDistance : 1;
  const startMid = { x: (startA.x + startB.x) / 2, y: (startA.y + startB.y) / 2 };
  const currentMid = { x: (currentA.x + currentB.x) / 2, y: (currentA.y + currentB.y) / 2 };
  const image = screenToImage(start, startMid);
  const scale = clampScale(start.scale * factor);
  return { scale, offsetX: currentMid.x - image.x * scale, offsetY: currentMid.y - image.y * scale };
}

/**
 * הצמדה לפיקסל שלם של התמונה המקורית, בתוך גבולות התמונה. עיגול לשלם הקרוב (חצי
 * כלפי מעלה) – כלל אחד בכל רמת הגדלה.
 */
export function snapToImagePixel(point: ScreenPoint, imageWidth: number, imageHeight: number): AoiPoint {
  return {
    x: Math.min(imageWidth, Math.max(0, Math.round(point.x))),
    y: Math.min(imageHeight, Math.max(0, Math.round(point.y))),
  };
}

/** הנקודה במסך → פיקסל שלם של התמונה. */
export function screenToSnappedImagePoint(
  transform: ViewTransform,
  point: ScreenPoint,
  imageWidth: number,
  imageHeight: number,
): AoiPoint {
  return snapToImagePixel(screenToImage(transform, point), imageWidth, imageHeight);
}
