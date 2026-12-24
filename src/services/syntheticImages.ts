import type { ReferenceImageKind } from '../models';
import { encodeRgbPng } from './pngEncoder';

export { encodeRgbPng, zlibStored } from './pngEncoder';

/*
 * תמונות ייחוס סינתטיות להדגמה ולבדיקות. אלה צורות גאומטריות שנוצרות בקוד – אין בהן
 * סריקה של ספר, טקסט או איור אמיתי. הן נבנות כ-PNG אמיתי (RGB, 8 סיביות, דחיסת zlib
 * מסוג "stored"), כדי שהייבוא, הבדיקות והתצוגה יעבדו עליהן בדיוק כמו על קובץ אמיתי.
 */

/** רוחב וגובה התמונות הסינתטיות (יחס של כפולה פתוחה). */
export const SYNTHETIC_IMAGE_WIDTH = 96;
export const SYNTHETIC_IMAGE_HEIGHT = 60;

export interface SyntheticImageSpec {
  kind: ReferenceImageKind;
  /** המקום ברצף. משנה את הצבע ואת מיקום הצורות, כך שכל תמונה שונה מהאחרות. */
  sequence: number;
  /** גוון בסיס (0–359) של המהדורה, כדי שמהדורות שונות ייראו שונות. */
  hue: number;
  /** פס "שורות" בצד ימין (עברית) או שמאל (אנגלית) של הכפולה. צורה בלבד, לא טקסט. */
  linesOnRight: boolean;
  /** גרסה: משנה פרט קטן, לבדיקה של תמונה שהשתנתה. */
  variant?: number;
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const h = (((hue % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] =
    h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const m = lightness - c / 2;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/**
 * תמונת ייחוס סינתטית: כריכה (משטח צבע עם פס כותרת), עמוד שער (פסים במרכז) או כפולה
 * (קו אמצע, "איור" מלבני בצד אחד ו"שורות" בצד השני). צורות בלבד.
 */
export function buildSyntheticReferencePng(spec: SyntheticImageSpec): Uint8Array {
  const width = SYNTHETIC_IMAGE_WIDTH;
  const height = SYNTHETIC_IMAGE_HEIGHT;
  const rgb = new Uint8Array(width * height * 3);
  const paper = hslToRgb(spec.hue, 0.25, 0.95);
  const ink = hslToRgb(spec.hue, 0.35, 0.3);
  const accent = hslToRgb(spec.hue + spec.sequence * 37, 0.55, 0.55);
  const set = (x: number, y: number, colour: readonly [number, number, number]) => {
    const offset = (y * width + x) * 3;
    rgb[offset] = colour[0];
    rgb[offset + 1] = colour[1];
    rgb[offset + 2] = colour[2];
  };
  const fill = (x0: number, y0: number, x1: number, y1: number, colour: readonly [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) set(x, y, colour);
    }
  };

  fill(0, 0, width, height, paper);
  if (spec.kind === 'cover') {
    fill(4, 4, width - 4, height - 4, accent);
    fill(14, 10, width - 14, 18, ink);
  } else if (spec.kind === 'title') {
    for (let line = 0; line < 3; line += 1) fill(30, 20 + line * 8, width - 30, 23 + line * 8, ink);
  } else {
    fill(width / 2 - 1, 0, width / 2 + 1, height, ink);
    const picture = spec.linesOnRight ? 4 : width / 2 + 4;
    const lines = spec.linesOnRight ? width / 2 + 6 : 6;
    const shift = (spec.sequence * 5) % 14;
    fill(picture, 6 + shift, picture + width / 2 - 8, 30 + shift, accent);
    for (let line = 0; line < 5; line += 1) {
      fill(lines, 8 + line * 9, lines + width / 2 - 12, 11 + line * 9, ink);
    }
  }
  // סימון המקום ברצף כנקודות בפינה (לזיהוי חזותי בלבד).
  for (let dot = 0; dot < Math.min(spec.sequence, 20); dot += 1) {
    fill(2 + (dot % 10) * 3, height - 4 - Math.floor(dot / 10) * 3, 4 + (dot % 10) * 3, height - 2 - Math.floor(dot / 10) * 3, ink);
  }
  if (spec.variant !== undefined && spec.variant > 0) {
    fill(width - 8, 2, width - 2, 8, hslToRgb(spec.hue + 180, 0.8, 0.45));
  }
  return encodeRgbPng(width, height, rgb);
}
