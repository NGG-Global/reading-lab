import type { AoiCategory, AoiOverlapResolution, AoiPoint, AoiRegion, AoiShape } from '../models';
import { boundingBoxOf, buildRegion, compareRegionIds, findOverlaps, pairKey } from './aoiGeometry';

/*
 * מצב העריכה של עורך ה-AOI (שלב 16): האזורים וההכרעות של טיוטה, עם היסטוריית ביטול
 * וביצוע מחדש. כל פעולה יוצרת צעד אחד בהיסטוריה (גרירה שלמה היא צעד אחד). הפונקציות
 * טהורות; השמירה במחקר נעשית רק בלחיצה מפורשת.
 */

export interface AoiDraftGeometry {
  regions: AoiRegion[];
  resolutions: AoiOverlapResolution[];
}

export interface AoiEditorState {
  present: AoiDraftGeometry;
  past: AoiDraftGeometry[];
  future: AoiDraftGeometry[];
  /** המספר הגבוה ביותר של מזהה אזור שהופיע בעריכה, כדי שמזהה לא יחזור לשימוש בה. */
  lastRegionNumber: number;
}

/** מספר צעדי הביטול המרבי. */
export const MAX_UNDO_STEPS = 100;

export interface ImageSize {
  widthPx: number;
  heightPx: number;
}

export type AoiEditorAction =
  | { type: 'add'; shape: AoiShape; category: AoiCategory; points: AoiPoint[] }
  | { type: 'set_points'; regionId: string; points: AoiPoint[] }
  | { type: 'set_category'; regionId: string; category: AoiCategory }
  | { type: 'delete'; regionId: string }
  | { type: 'resolve'; regionA: string; regionB: string; winner: string | null }
  | { type: 'undo' }
  | { type: 'redo' };

function regionNumber(id: string): number {
  const value = Number(id.slice(1));
  return Number.isInteger(value) ? value : 0;
}

export function createEditorState(geometry: AoiDraftGeometry): AoiEditorState {
  return {
    present: geometry,
    past: [],
    future: [],
    lastRegionNumber: geometry.regions.reduce((max, region) => Math.max(max, regionNumber(region.id)), 0),
  };
}

/**
 * מסיר הכרעות שאינן תקפות עוד אחרי שינוי: אזור שנמחק, זוג שאינו חופף עוד, או זוג
 * שהפך לאותה קטגוריה. הכרעה נמחקת רק כחלק מאותו צעד עריכה, ולכן ביטול מחזיר אותה.
 */
export function pruneResolutions(geometry: AoiDraftGeometry): AoiDraftGeometry {
  if (geometry.resolutions.length === 0) return geometry;
  const needed = new Set(
    findOverlaps(geometry.regions, geometry.resolutions)
      .filter((overlap) => overlap.incompatible)
      .map((overlap) => pairKey(overlap.regionA, overlap.regionB)),
  );
  const resolutions = geometry.resolutions.filter((entry) => needed.has(pairKey(entry.regionA, entry.regionB)));
  return resolutions.length === geometry.resolutions.length ? geometry : { ...geometry, resolutions };
}

function commit(state: AoiEditorState, next: AoiDraftGeometry, lastRegionNumber = state.lastRegionNumber): AoiEditorState {
  return {
    present: pruneResolutions(next),
    past: [...state.past, state.present].slice(-MAX_UNDO_STEPS),
    future: [],
    lastRegionNumber,
  };
}

export function reduceAoiEditor(state: AoiEditorState, action: AoiEditorAction, size: ImageSize): AoiEditorState {
  const { present } = state;
  switch (action.type) {
    case 'undo': {
      const previous = state.past.at(-1);
      if (previous === undefined) return state;
      return { ...state, present: previous, past: state.past.slice(0, -1), future: [present, ...state.future] };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (next === undefined) return state;
      return { ...state, present: next, past: [...state.past, present], future: rest };
    }
    case 'add': {
      const number = state.lastRegionNumber + 1;
      const region = buildRegion(`R${String(number)}`, action.category, action.shape, action.points, size.widthPx, size.heightPx);
      return commit(state, { ...present, regions: [...present.regions, region] }, number);
    }
    case 'set_points': {
      const target = present.regions.find((region) => region.id === action.regionId);
      if (target === undefined || samePoints(target.points, action.points)) return state;
      const regions = present.regions.map((region) =>
        region.id === action.regionId
          ? buildRegion(region.id, region.category, region.shape, action.points, size.widthPx, size.heightPx)
          : region,
      );
      return commit(state, { ...present, regions });
    }
    case 'set_category': {
      const target = present.regions.find((region) => region.id === action.regionId);
      if (target === undefined || target.category === action.category) return state;
      const regions = present.regions.map((region) =>
        region.id === action.regionId ? { ...region, category: action.category } : region,
      );
      return commit(state, { ...present, regions });
    }
    case 'delete': {
      if (!present.regions.some((region) => region.id === action.regionId)) return state;
      return commit(state, {
        regions: present.regions.filter((region) => region.id !== action.regionId),
        resolutions: present.resolutions.filter(
          (entry) => entry.regionA !== action.regionId && entry.regionB !== action.regionId,
        ),
      });
    }
    case 'resolve': {
      const [regionA, regionB] =
        compareRegionIds(action.regionA, action.regionB) <= 0
          ? [action.regionA, action.regionB]
          : [action.regionB, action.regionA];
      const key = pairKey(regionA, regionB);
      const others = present.resolutions.filter((entry) => pairKey(entry.regionA, entry.regionB) !== key);
      const current = present.resolutions.find((entry) => pairKey(entry.regionA, entry.regionB) === key);
      if ((current?.winner ?? null) === action.winner) return state;
      const resolutions =
        action.winner === null ? others : [...others, { regionA, regionB, winner: action.winner }];
      return commit(state, { ...present, resolutions });
    }
  }
}

function samePoints(a: readonly AoiPoint[], b: readonly AoiPoint[]): boolean {
  return a.length === b.length && a.every((point, index) => point.x === b[index]?.x && point.y === b[index]?.y);
}

/* ---------- פעולות על נקודות ---------- */

/** הזזה של כל נקודות האזור, כך שהאזור כולו נשאר בתוך התמונה. */
export function translatePoints(points: readonly AoiPoint[], dx: number, dy: number, size: ImageSize): AoiPoint[] {
  const box = boundingBoxOf(points);
  const clampedX = Math.min(size.widthPx - box.maxX, Math.max(-box.minX, Math.round(dx)));
  const clampedY = Math.min(size.heightPx - box.maxY, Math.max(-box.minY, Math.round(dy)));
  return points.map((point) => ({ x: point.x + clampedX, y: point.y + clampedY }));
}

/**
 * שינוי גודל של מלבן בגרירת פינה (0 שמאלית עליונה, 1 ימנית עליונה, 2 ימנית תחתונה,
 * 3 שמאלית תחתונה). הפינה הנגדית נשארת במקומה, והמלבן נשאר ברוחב ובגובה של פיקסל
 * אחד לפחות.
 */
export function resizeRectangle(points: readonly AoiPoint[], corner: number, target: AoiPoint, size: ImageSize): AoiPoint[] {
  const [a, b] = points;
  if (a === undefined || b === undefined) return [...points];
  const anchor = {
    x: corner === 0 || corner === 3 ? b.x : a.x,
    y: corner === 0 || corner === 1 ? b.y : a.y,
  };
  let x = Math.min(size.widthPx, Math.max(0, target.x));
  let y = Math.min(size.heightPx, Math.max(0, target.y));
  if (x === anchor.x) x = anchor.x + (anchor.x < size.widthPx ? 1 : -1);
  if (y === anchor.y) y = anchor.y + (anchor.y < size.heightPx ? 1 : -1);
  return [
    { x: Math.min(x, anchor.x), y: Math.min(y, anchor.y) },
    { x: Math.max(x, anchor.x), y: Math.max(y, anchor.y) },
  ];
}

/** מלבן משתי נקודות שנגררו, עם פיקסל אחד לפחות בכל ציר. `null` – גרירה ללא שטח. */
export function rectangleFromDrag(start: AoiPoint, end: AoiPoint): AoiPoint[] | null {
  if (start.x === end.x || start.y === end.y) return null;
  return [
    { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) },
    { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) },
  ];
}

/** הזזת קודקוד של מצולע. */
export function moveVertex(points: readonly AoiPoint[], index: number, target: AoiPoint): AoiPoint[] {
  return points.map((point, position) => (position === index ? { x: target.x, y: target.y } : point));
}

/** הוספת קודקוד אחרי הקודקוד `index` (על הצלע שאחריו). */
export function insertVertex(points: readonly AoiPoint[], index: number, point: AoiPoint): AoiPoint[] {
  return [...points.slice(0, index + 1), { x: point.x, y: point.y }, ...points.slice(index + 1)];
}

/** הסרת קודקוד ממצולע; מצולע נשאר עם שלושה קודקודים לפחות. */
export function removeVertex(points: readonly AoiPoint[], index: number): AoiPoint[] {
  if (points.length <= 3) return [...points];
  return points.filter((_, position) => position !== index);
}

/** האם יש שינויים לעומת הגיאומטריה ההתחלתית (לפי הייצוג של האזורים וההכרעות). */
export function geometryChanged(a: AoiDraftGeometry, b: AoiDraftGeometry): boolean {
  const key = (geometry: AoiDraftGeometry) =>
    JSON.stringify({
      regions: [...geometry.regions]
        .sort((x, y) => compareRegionIds(x.id, y.id))
        .map((region) => [region.id, region.category, region.shape, region.points]),
      resolutions: [...geometry.resolutions]
        .sort((x, y) => compareRegionIds(x.regionA, y.regionA) || compareRegionIds(x.regionB, y.regionB))
        .map((entry) => [entry.regionA, entry.regionB, entry.winner]),
    });
  return key(a) !== key(b);
}
