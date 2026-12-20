import { Maximize, Minus, Plus, Scan } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { AoiCategory, AoiPoint, AoiRegion } from '../../models';
import { boundingBoxOf, regionVertices } from '../../services/aoiGeometry';
import {
  insertVertex,
  moveVertex,
  rectangleFromDrag,
  resizeRectangle,
  translatePoints,
  type AoiEditorAction,
} from '../../services/aoiEditor';
import {
  actualSizeTransform,
  fitTransform,
  imageToScreen,
  panBy,
  pinchTransform,
  screenToImage,
  snapToImagePixel,
  zoomAt,
  type ScreenPoint,
  type ViewTransform,
} from '../../services/aoiView';
import { formatNumber } from '../../utils/format';
import { AOI_CATEGORY_LABELS } from '../../utils/labels';
import { AOI_CATEGORY_STYLES } from './aoiCategoryStyle';

export type AoiTool = 'select' | 'pan' | 'rectangle' | 'polygon';

/** מיקום המצביע בתמונה, לבדיקת הקואורדינטות. */
export interface AoiPointerInfo {
  /** הנקודה הרציפה בקואורדינטות התמונה. */
  image: ScreenPoint;
  /** הקודקוד שיוצמד אליו בלחיצה (עיגול לפיקסל השלם הקרוב). */
  snapped: AoiPoint;
  inside: boolean;
}

interface AoiCanvasProps {
  widthPx: number;
  heightPx: number;
  /** כתובת `data:` של התמונה מהזיכרון, או `null` כשלא נבחרה בביקור זה. */
  dataUrl: string | null;
  label: string;
  regions: readonly AoiRegion[];
  hiddenCategories: ReadonlySet<AoiCategory>;
  /** שקיפות המילוי (0–1). */
  opacity: number;
  showLabels: boolean;
  selectedId: string | null;
  /** אזורים בחפיפה שלא הוכרעה – מסומנים במסגרת נוספת. */
  flaggedIds: ReadonlySet<string>;
  tool: AoiTool;
  drawCategory: AoiCategory;
  readOnly: boolean;
  onSelect: (regionId: string | null) => void;
  onAction: (action: AoiEditorAction) => void;
  onRequestDelete: (regionId: string) => void;
  onPointerInfo: (info: AoiPointerInfo | null) => void;
}

type Gesture =
  | {
      kind: 'pan';
      pointerId: number;
      start: ScreenPoint;
      startTransform: ViewTransform;
      moved: boolean;
      onClick: 'deselect' | 'polygon_vertex' | 'none';
    }
  | { kind: 'pinch'; startTransform: ViewTransform; ids: [number, number]; startA: ScreenPoint; startB: ScreenPoint }
  | { kind: 'move'; pointerId: number; regionId: string; start: ScreenPoint; original: AoiPoint[] }
  | { kind: 'corner'; pointerId: number; regionId: string; corner: number; original: AoiPoint[] }
  | { kind: 'vertex'; pointerId: number; regionId: string; index: number; base: AoiPoint[] }
  | { kind: 'rect'; pointerId: number; start: AoiPoint };

/** מרחק (בפיקסלי מסך) שמתחתיו לחיצה אינה גרירה. */
const CLICK_TOLERANCE_PX = 6;
/** מרחק מהקודקוד הראשון שבו לחיצה סוגרת את המצולע. */
const CLOSE_POLYGON_PX = 14;
/** גודל משטח העבודה כשאין מדידה (למשל בסביבת בדיקות). */
const FALLBACK_VIEWPORT = { width: 640, height: 400 };
/** רדיוס אזור הלחיצה של ידית: 44 פיקסלים לפחות, גם במגע. */
const HANDLE_HIT_RADIUS = 22;

function samePointList(a: readonly AoiPoint[], b: readonly AoiPoint[]): boolean {
  return a.length === b.length && a.every((point, index) => point.x === b[index]?.x && point.y === b[index]?.y);
}

function pointsAttribute(points: readonly AoiPoint[]): string {
  return points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ');
}

/**
 * משטח העבודה של עורך ה-AOI. התמונה והאזורים מצוירים בקואורדינטות התמונה, וההעתקה
 * למסך (הגדלה והזזה) משפיעה על התצוגה בלבד. כל נקודה שנשמרת מוצמדת לפיקסל שלם של
 * התמונה המקורית, ולכן התוצאה אינה תלויה בגודל החלון, ברמת ההגדלה או ביחס הפיקסלים
 * של המכשיר. גרירה שלמה היא פעולה אחת בהיסטוריית הביטול.
 */
export function AoiCanvas({
  widthPx,
  heightPx,
  dataUrl,
  label,
  regions,
  hiddenCategories,
  opacity,
  showLabels,
  selectedId,
  flaggedIds,
  tool,
  drawCategory,
  readOnly,
  onSelect,
  onAction,
  onRequestDelete,
  onPointerInfo,
}: AoiCanvasProps) {
  const instructionsId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, ScreenPoint>());
  const gesture = useRef<Gesture | null>(null);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);
  // `null` – התאמה למסך, גם כשגודל המשטח משתנה; אחרת – התצוגה שהמשתמש/ת קבע/ה.
  const [manualTransform, setManualTransform] = useState<ViewTransform | null>(null);
  const transform = manualTransform ?? fitTransform(viewport.width, viewport.height, widthPx, heightPx);
  const [preview, setPreview] = useState<{ regionId: string; points: AoiPoint[] } | null>(null);
  const [rectDraft, setRectDraft] = useState<AoiPoint[] | null>(null);
  const [polygonDraft, setPolygonDraft] = useState<AoiPoint[]>([]);
  const [hover, setHover] = useState<AoiPoint | null>(null);
  const size = { widthPx, heightPx };

  // מדידת המשטח. ללא ResizeObserver (סביבת בדיקות) – מדידה אחת, או ברירת מחדל.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const rect = root.getBoundingClientRect();
      const next =
        rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height } : FALLBACK_VIEWPORT;
      setViewport((current) => (current.width === next.width && current.height === next.height ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => {
      observer.disconnect();
    };
  }, []);

  const updateTransform = useCallback(
    (next: ViewTransform | ((current: ViewTransform) => ViewTransform)) => {
      setManualTransform((current) =>
        typeof next === 'function'
          ? next(current ?? fitTransform(viewport.width, viewport.height, widthPx, heightPx))
          : next,
      );
    },
    [viewport, widthPx, heightPx],
  );

  const fit = () => {
    setManualTransform(null);
  };
  const actualSize = () => {
    updateTransform(actualSizeTransform(viewport.width, viewport.height, widthPx, heightPx));
  };
  const zoomBy = (factor: number) => {
    updateTransform((current) => zoomAt(current, factor, { x: viewport.width / 2, y: viewport.height / 2 }));
  };

  // גלגלת העכבר או מחוות הגדלה במשטח מגע: האזנה שאינה פסיבית, כדי שהעמוד לא יגלול.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = root.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const factor = Math.exp(-event.deltaY * 0.0015);
      updateTransform((current) => zoomAt(current, factor, anchor));
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
    };
  }, [updateTransform]);

  // החלפת כלי או מצב קריאה בלבד מבטלת שרטוט שלא הושלם.
  const [mode, setMode] = useState({ tool, readOnly });
  if (mode.tool !== tool || mode.readOnly !== readOnly) {
    setMode({ tool, readOnly });
    setPolygonDraft([]);
    setRectDraft(null);
    setHover(null);
  }

  const localPoint = (event: { clientX: number; clientY: number }): ScreenPoint => {
    const rect = rootRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const snapped = (point: ScreenPoint) => snapToImagePixel(screenToImage(transform, point), widthPx, heightPx);

  const reportPointer = (point: ScreenPoint) => {
    const image = screenToImage(transform, point);
    onPointerInfo({
      image,
      snapped: snapToImagePixel(image, widthPx, heightPx),
      inside: image.x >= 0 && image.y >= 0 && image.x < widthPx && image.y < heightPx,
    });
  };

  const finishPolygon = (points: readonly AoiPoint[]) => {
    if (points.length >= 3) onAction({ type: 'add', shape: 'polygon', category: drawCategory, points: [...points] });
    setPolygonDraft([]);
    setHover(null);
  };

  const addPolygonVertex = (screen: ScreenPoint) => {
    const point = snapped(screen);
    const first = polygonDraft[0];
    if (first !== undefined && polygonDraft.length >= 3) {
      const firstOnScreen = imageToScreen(transform, first);
      if (Math.hypot(firstOnScreen.x - screen.x, firstOnScreen.y - screen.y) <= CLOSE_POLYGON_PX) {
        finishPolygon(polygonDraft);
        return;
      }
    }
    // קודקוד שחוזר על אחד הקודמים אינו נוסף: מצולע אינו חוזר על נקודה.
    if (polygonDraft.some((vertex) => vertex.x === point.x && vertex.y === point.y)) return;
    setPolygonDraft([...polygonDraft, point]);
  };

  const regionById = (id: string) => regions.find((region) => region.id === id);

  const cancelGesture = () => {
    gesture.current = null;
    setPreview(null);
    setRectDraft(null);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const isMiddle = event.pointerType === 'mouse' && event.button === 1;
    if (event.pointerType === 'mouse' && event.button !== 0 && !isMiddle) return;
    const root = rootRef.current;
    if (!root) return;
    root.focus({ preventScroll: true });
    const point = localPoint(event);
    pointers.current.set(event.pointerId, point);
    if (typeof root.setPointerCapture === 'function') {
      try {
        root.setPointerCapture(event.pointerId);
      } catch {
        // מצביע שכבר שוחרר: אין מה ללכוד.
      }
    }
    if (pointers.current.size === 2) {
      // שתי אצבעות: צביטה להגדלה. גרירה שהתחילה מתבטלת ואינה נשמרת.
      const [first, second] = [...pointers.current.entries()];
      if (first && second) {
        cancelGesture();
        gesture.current = {
          kind: 'pinch',
          startTransform: transform,
          ids: [first[0], second[0]],
          startA: first[1],
          startB: second[1],
        };
      }
      return;
    }
    if (pointers.current.size > 2) return;

    const pan = (onClick: 'deselect' | 'polygon_vertex' | 'none'): Gesture => ({
      kind: 'pan',
      pointerId: event.pointerId,
      start: point,
      startTransform: transform,
      moved: false,
      onClick,
    });
    if (isMiddle || tool === 'pan') {
      gesture.current = pan('none');
      return;
    }
    if (readOnly) {
      const regionElement = event.target instanceof Element ? event.target.closest('[data-region-id]') : null;
      const regionId = regionElement?.getAttribute('data-region-id') ?? null;
      if (regionId !== null) onSelect(regionId);
      gesture.current = pan(regionId === null ? 'deselect' : 'none');
      return;
    }
    if (tool === 'rectangle') {
      gesture.current = { kind: 'rect', pointerId: event.pointerId, start: snapped(point) };
      return;
    }
    if (tool === 'polygon') {
      gesture.current = pan('polygon_vertex');
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const handle = target?.closest('[data-handle]')?.getAttribute('data-handle') ?? null;
    const selected = selectedId === null ? undefined : regionById(selectedId);
    if (handle !== null && selected) {
      const [kind, indexText] = handle.split(':');
      const index = Number(indexText);
      if (kind === 'corner') {
        gesture.current = { kind: 'corner', pointerId: event.pointerId, regionId: selected.id, corner: index, original: selected.points };
      } else if (kind === 'vertex') {
        gesture.current = { kind: 'vertex', pointerId: event.pointerId, regionId: selected.id, index, base: selected.points };
      } else if (kind === 'mid') {
        // ידית אמצע הצלע: קודקוד חדש נוסף שם, והגרירה ממשיכה להזיז אותו.
        const next = selected.points[(index + 1) % selected.points.length];
        const current = selected.points[index];
        if (current && next) {
          const midpoint = { x: Math.round((current.x + next.x) / 2), y: Math.round((current.y + next.y) / 2) };
          const base = insertVertex(selected.points, index, midpoint);
          gesture.current = { kind: 'vertex', pointerId: event.pointerId, regionId: selected.id, index: index + 1, base };
          setPreview({ regionId: selected.id, points: base });
        }
      }
      return;
    }
    const regionId = target?.closest('[data-region-id]')?.getAttribute('data-region-id') ?? null;
    const region = regionId === null ? undefined : regionById(regionId);
    if (region) {
      onSelect(region.id);
      gesture.current = { kind: 'move', pointerId: event.pointerId, regionId: region.id, start: point, original: region.points };
      return;
    }
    gesture.current = pan('deselect');
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const point = localPoint(event);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, point);
    if (event.isPrimary) reportPointer(point);
    const current = gesture.current;
    if (!current) {
      if (tool === 'polygon' && polygonDraft.length > 0) setHover(snapped(point));
      return;
    }
    if (current.kind === 'pinch') {
      const a = pointers.current.get(current.ids[0]);
      const b = pointers.current.get(current.ids[1]);
      if (a && b) updateTransform(pinchTransform(current.startTransform, current.startA, current.startB, a, b));
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    switch (current.kind) {
      case 'pan': {
        const dx = point.x - current.start.x;
        const dy = point.y - current.start.y;
        if (!current.moved && Math.hypot(dx, dy) < CLICK_TOLERANCE_PX) return;
        current.moved = true;
        updateTransform(panBy(current.startTransform, dx, dy));
        return;
      }
      case 'move': {
        const dx = (point.x - current.start.x) / transform.scale;
        const dy = (point.y - current.start.y) / transform.scale;
        setPreview({ regionId: current.regionId, points: translatePoints(current.original, dx, dy, size) });
        return;
      }
      case 'corner':
        setPreview({
          regionId: current.regionId,
          points: resizeRectangle(current.original, current.corner, snapped(point), size),
        });
        return;
      case 'vertex':
        setPreview({ regionId: current.regionId, points: moveVertex(current.base, current.index, snapped(point)) });
        return;
      case 'rect':
        setRectDraft(rectangleFromDrag(current.start, snapped(point)));
        return;
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const point = localPoint(event);
    pointers.current.delete(event.pointerId);
    const current = gesture.current;
    if (!current) return;
    if (current.kind === 'pinch') {
      if (current.ids.includes(event.pointerId)) gesture.current = null;
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    gesture.current = null;
    switch (current.kind) {
      case 'pan':
        if (!current.moved) {
          if (current.onClick === 'deselect') onSelect(null);
          if (current.onClick === 'polygon_vertex') addPolygonVertex(point);
        }
        return;
      case 'move':
      case 'corner':
      case 'vertex': {
        const region = regionById(current.regionId);
        const next = preview?.regionId === current.regionId ? preview.points : null;
        setPreview(null);
        if (region && next && !samePointList(region.points, next)) {
          onAction({ type: 'set_points', regionId: region.id, points: next });
        }
        return;
      }
      case 'rect': {
        const points = rectangleFromDrag(current.start, snapped(point));
        setRectDraft(null);
        if (points) onAction({ type: 'add', shape: 'rectangle', category: drawCategory, points });
        return;
      }
    }
  };

  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    cancelGesture();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const modifier = event.ctrlKey || event.metaKey;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (modifier && (event.key === 'z' || event.key === 'Z')) {
      consume();
      onAction({ type: event.shiftKey ? 'redo' : 'undo' });
      return;
    }
    if (modifier && (event.key === 'y' || event.key === 'Y')) {
      consume();
      onAction({ type: 'redo' });
      return;
    }
    if (modifier) return;
    if (polygonDraft.length > 0) {
      if (event.key === 'Escape') {
        // ביטול המצולע שבשרטוט בלבד – החלון אינו נסגר.
        consume();
        setPolygonDraft([]);
        setHover(null);
        return;
      }
      if (event.key === 'Enter') {
        consume();
        finishPolygon(polygonDraft);
        return;
      }
      if (event.key === 'Backspace') {
        consume();
        setPolygonDraft(polygonDraft.slice(0, -1));
        return;
      }
    }
    if (event.key === '+' || event.key === '=') {
      consume();
      zoomBy(1.25);
      return;
    }
    if (event.key === '-') {
      consume();
      zoomBy(0.8);
      return;
    }
    if (event.key === '0') {
      consume();
      fit();
      return;
    }
    const selected = selectedId === null ? undefined : regionById(selectedId);
    if (!selected || readOnly) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      consume();
      onRequestDelete(selected.id);
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      consume();
      const points = translatePoints(selected.points, move[0], move[1], size);
      if (!samePointList(points, selected.points)) onAction({ type: 'set_points', regionId: selected.id, points });
    }
  };

  const visible = regions.filter((region) => !hiddenCategories.has(region.category));
  const selected = selectedId === null ? undefined : visible.find((region) => region.id === selectedId);
  const pointsOf = (region: AoiRegion) => (preview?.regionId === region.id ? preview.points : region.points);
  const { scale, offsetX, offsetY } = transform;
  const toScreen = (point: AoiPoint) => imageToScreen(transform, point);
  const draftStyle = AOI_CATEGORY_STYLES[drawCategory];

  const handles: { key: string; handle: string; at: ScreenPoint; small: boolean }[] = [];
  if (selected && !readOnly && tool === 'select') {
    const points = pointsOf(selected);
    if (selected.shape === 'rectangle') {
      regionVertices({ shape: 'rectangle', points }).forEach((vertex, index) => {
        handles.push({ key: `c${String(index)}`, handle: `corner:${String(index)}`, at: toScreen(vertex), small: false });
      });
    } else {
      points.forEach((vertex, index) => {
        handles.push({ key: `v${String(index)}`, handle: `vertex:${String(index)}`, at: toScreen(vertex), small: false });
        const next = points[(index + 1) % points.length];
        if (next) {
          handles.push({
            key: `m${String(index)}`,
            handle: `mid:${String(index)}`,
            at: toScreen({ x: (vertex.x + next.x) / 2, y: (vertex.y + next.y) / 2 }),
            small: true,
          });
        }
      });
    }
  }

  return (
    <div
      ref={rootRef}
      dir="ltr"
      tabIndex={0}
      role="application"
      aria-roledescription="משטח עריכה"
      aria-label={label}
      aria-describedby={instructionsId}
      data-testid="aoi-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={() => {
        onPointerInfo(null);
        setHover(null);
      }}
      onKeyDown={handleKeyDown}
      className="relative h-full w-full touch-none overflow-hidden rounded-md border border-line bg-surface-sunken select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dt-focus)]"
      style={{ cursor: tool === 'pan' ? 'grab' : tool === 'select' ? 'default' : 'crosshair' }}
    >
      <p id={instructionsId} className="sr-only">
        גלגלת או צביטה להגדלה, גרירה ברקע להזזת התצוגה. מלבן: גרירה. מצולע: לחיצה לכל קודקוד,
        Enter או לחיצה על הקודקוד הראשון לסגירה, Escape לביטול. חיצים מזיזים את האזור הנבחר
        בפיקסל (עם Shift – עשרה), Delete מוחק לאחר אישור, Ctrl+Z ו-Ctrl+Y לביטול ולביצוע מחדש.
      </p>
      <svg width="100%" height="100%" className="block" aria-hidden="true">
        <g transform={`matrix(${String(scale)} 0 0 ${String(scale)} ${String(offsetX)} ${String(offsetY)})`}>
          {dataUrl === null ? (
            <rect x={0} y={0} width={widthPx} height={heightPx} fill="var(--dt-surface)" />
          ) : (
            <image
              href={dataUrl}
              x={0}
              y={0}
              width={widthPx}
              height={heightPx}
              preserveAspectRatio="none"
              style={{ imageRendering: scale >= 4 ? 'pixelated' : 'auto' }}
            />
          )}
          <rect
            x={0}
            y={0}
            width={widthPx}
            height={heightPx}
            fill="none"
            stroke="var(--dt-line-strong)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          {visible.map((region) => {
            const style = AOI_CATEGORY_STYLES[region.category];
            const vertices = pointsAttribute(regionVertices({ shape: region.shape, points: pointsOf(region) }));
            const isSelected = region.id === selectedId;
            return (
              <g key={region.id}>
                {flaggedIds.has(region.id) ? (
                  <polygon
                    points={vertices}
                    fill="none"
                    stroke="var(--color-danger)"
                    strokeWidth={6}
                    strokeOpacity={0.45}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ) : null}
                <polygon
                  data-region-id={region.id}
                  points={vertices}
                  fill={style.color}
                  fillOpacity={opacity}
                  stroke={isSelected ? 'var(--dt-accent)' : style.color}
                  strokeWidth={isSelected ? 3 : 2}
                  strokeDasharray={style.dash}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents={tool === 'select' || readOnly ? 'all' : 'none'}
                />
              </g>
            );
          })}
          {rectDraft ? (
            <polygon
              points={pointsAttribute(regionVertices({ shape: 'rectangle', points: rectDraft }))}
              fill={draftStyle.color}
              fillOpacity={Math.max(0.15, opacity)}
              stroke={draftStyle.color}
              strokeWidth={2}
              strokeDasharray="6 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ) : null}
          {polygonDraft.length > 0 ? (
            <polyline
              points={pointsAttribute(hover ? [...polygonDraft, hover] : polygonDraft)}
              fill="none"
              stroke={draftStyle.color}
              strokeWidth={2}
              strokeDasharray="6 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ) : null}
        </g>
        {showLabels
          ? visible.map((region) => {
              const box = boundingBoxOf(pointsOf(region));
              const corner = toScreen({ x: box.minX, y: box.minY });
              if ((box.maxX - box.minX) * scale < 28) return null;
              const style = AOI_CATEGORY_STYLES[region.category];
              const text = `${region.id} ${style.code}`;
              return (
                <g key={`label-${region.id}`} pointerEvents="none">
                  <rect
                    x={corner.x + 2}
                    y={corner.y + 2}
                    width={text.length * 6.6 + 8}
                    height={16}
                    rx={3}
                    fill="var(--dt-surface)"
                    fillOpacity={0.88}
                  />
                  <text x={corner.x + 6} y={corner.y + 14} fontSize={11} fill={style.color} fontFamily="var(--font-mono)">
                    {text}
                  </text>
                </g>
              );
            })
          : null}
        {polygonDraft.map((vertex, index) => {
          const at = toScreen(vertex);
          return (
            <circle
              key={`draft-${String(index)}`}
              cx={at.x}
              cy={at.y}
              r={index === 0 && polygonDraft.length >= 3 ? 7 : 4}
              fill="var(--dt-surface)"
              stroke={draftStyle.color}
              strokeWidth={2}
              pointerEvents="none"
            />
          );
        })}
        {handles.map((entry) => (
          <g key={entry.key} data-handle={entry.handle}>
            <circle cx={entry.at.x} cy={entry.at.y} r={HANDLE_HIT_RADIUS} fill="transparent" />
            {entry.small ? (
              <circle
                cx={entry.at.x}
                cy={entry.at.y}
                r={4}
                fill="var(--dt-surface)"
                stroke="var(--dt-accent)"
                strokeWidth={1.5}
              />
            ) : (
              <rect
                x={entry.at.x - 5}
                y={entry.at.y - 5}
                width={10}
                height={10}
                fill="var(--dt-surface)"
                stroke="var(--dt-accent)"
                strokeWidth={2}
              />
            )}
          </g>
        ))}
      </svg>

      {dataUrl === null ? (
        <p className="pointer-events-none absolute inset-x-0 top-3 mx-auto w-fit rounded-md border border-line bg-surface px-3 py-1.5 text-center text-xs text-ink-2" dir="rtl">
          התמונה לא נטענה בביקור זה: מוצגים קווי המתאר בלבד, במידות התמונה.
        </p>
      ) : null}
      {tool === 'polygon' && polygonDraft.length > 0 && !readOnly ? (
        <div dir="rtl" className="absolute inset-x-0 top-3 mx-auto flex w-fit items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink-2 shadow-xs">
          <span>{`מצולע בשרטוט: ${formatNumber(polygonDraft.length)} קודקודים`}</span>
          <button
            type="button"
            className="min-h-10 rounded-md px-2 font-medium text-accent-ink hover:bg-surface-hover disabled:text-ink-3"
            disabled={polygonDraft.length < 3}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={() => {
              finishPolygon(polygonDraft);
            }}
          >
            סגירת המצולע
          </button>
          <button
            type="button"
            className="min-h-10 rounded-md px-2 text-ink-2 hover:bg-surface-hover"
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={() => {
              setPolygonDraft([]);
              setHover(null);
            }}
          >
            ביטול
          </button>
        </div>
      ) : null}

      <div
        dir="rtl"
        className="absolute end-2 bottom-2 flex items-center gap-1 rounded-md border border-line bg-surface p-1 shadow-xs"
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
      >
        <ZoomButton label="התאמה למסך" onClick={fit}>
          <Maximize size={16} aria-hidden="true" />
        </ZoomButton>
        <ZoomButton label="גודל אמיתי (פיקסל תמונה לפיקסל מסך)" onClick={actualSize}>
          <Scan size={16} aria-hidden="true" />
        </ZoomButton>
        <ZoomButton
          label="הקטנה"
          onClick={() => {
            zoomBy(0.8);
          }}
        >
          <Minus size={16} aria-hidden="true" />
        </ZoomButton>
        <span className="min-w-14 text-center text-xs text-ink-2 tabular-nums" aria-live="polite" data-testid="aoi-zoom">
          {`${formatNumber(Math.round(scale * 100))}%`}
        </span>
        <ZoomButton
          label="הגדלה"
          onClick={() => {
            zoomBy(1.25);
          }}
        >
          <Plus size={16} aria-hidden="true" />
        </ZoomButton>
      </div>
      <span className="sr-only" aria-live="polite">
        {selectedId === null
          ? ''
          : `נבחר ${selectedId}${regionById(selectedId) ? `, ${AOI_CATEGORY_LABELS[regionById(selectedId)?.category ?? 'print']}` : ''}`}
      </span>
    </div>
  );
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-10 items-center justify-center rounded-md text-ink-2 hover:bg-surface-hover hover:text-ink"
    >
      {children}
    </button>
  );
}
