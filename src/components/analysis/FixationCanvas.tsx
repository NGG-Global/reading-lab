import { Maximize, Minus, Plus } from 'lucide-react';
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
import type { AoiRegion } from '../../models';
import { regionVertices } from '../../services/aoiGeometry';
import {
  fitTransform,
  imageToScreen,
  panBy,
  pinchTransform,
  zoomAt,
  type ScreenPoint,
  type ViewTransform,
} from '../../services/aoiView';
import { pointRadius, scanpathSegments, type InspectionPoint } from '../../services/fixationInspection';
import { formatNumber } from '../../utils/format';
import { LOCAL_GAZE_CATEGORY_LABELS } from '../../utils/labels';
import { AOI_CATEGORY_STYLES } from '../aoi/aoiCategoryStyle';
import { fixationStyleOf } from './fixationStyle';

interface FixationCanvasProps {
  widthPx: number;
  heightPx: number;
  /** כתובת `data:` של תמונת הייחוס שבייצוא, מהזיכרון. */
  dataUrl: string | null;
  label: string;
  /** אזורי ה-AOI לציור. ריק – מוסתרים או שאין גרסה שניתן להחיל. */
  regions: readonly AoiRegion[];
  points: readonly InspectionPoint[];
  /** קו רצף בין קיבועים עוקבים של אותו מקטע (`scanpathSegments`). */
  showPath: boolean;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** שכבה בקואורדינטות התמונה, מתחת לאזורים ולקיבועים (מפת חום). */
  overlayUrl?: string | null;
  /** דגימת המבט ברגע המוצג, בפיקסלים של התמונה (שלב 19B). */
  gazePoint?: ScreenPoint | null;
  /** קיבוע במיקום שחושב במיפוי הניסיוני. אינו רשומה של קיבוע שיובא (שלב 20A). */
  estimatedFixation?: ScreenPoint | null;
  /** שם כל אזור על התמונה. */
  regionLabels?: boolean;
}

type Gesture =
  | { kind: 'pan'; pointerId: number; start: ScreenPoint; startTransform: ViewTransform; moved: boolean }
  | { kind: 'pinch'; startTransform: ViewTransform; ids: [number, number]; startA: ScreenPoint; startB: ScreenPoint };

/** מרחק (בפיקסלי מסך) שמתחתיו לחיצה אינה גרירה. */
const CLICK_TOLERANCE_PX = 6;
/** מרחק הבחירה של קיבוע בלחיצה, גם כשהעיגול קטן ממנו: אזור מגע של 44 פיקסלים. */
const HIT_RADIUS_PX = 22;
const FALLBACK_VIEWPORT = { width: 640, height: 400 };
/** האות מוצגת רק בעיגול שיש בו מקום. */
const MARK_MIN_RADIUS = 7;

/**
 * תמונת הייחוס שבייצוא, והקיבועים שמופו אליה במקום הרשום בקובץ. ההגדלה וההזזה משפיעות על
 * התצוגה בלבד; גודל העיגולים קבוע במסך ונקבע לפי משך הקיבוע. לקריאה בלבד.
 */
export function FixationCanvas({
  widthPx,
  heightPx,
  dataUrl,
  label,
  regions,
  points,
  showPath,
  selectedKey,
  onSelect,
  overlayUrl = null,
  regionLabels = false,
  gazePoint = null,
  estimatedFixation = null,
}: FixationCanvasProps) {
  const instructionsId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, ScreenPoint>());
  const gesture = useRef<Gesture | null>(null);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);
  const [manualTransform, setManualTransform] = useState<ViewTransform | null>(null);
  const transform = manualTransform ?? fitTransform(viewport.width, viewport.height, widthPx, heightPx);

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
    (update: (current: ViewTransform) => ViewTransform) => {
      setManualTransform((current) =>
        update(current ?? fitTransform(viewport.width, viewport.height, widthPx, heightPx)),
      );
    },
    [viewport, widthPx, heightPx],
  );
  const zoomBy = (factor: number) => {
    updateTransform((current) => zoomAt(current, factor, { x: viewport.width / 2, y: viewport.height / 2 }));
  };

  // האזנה שאינה פסיבית, כדי שהעמוד לא יגלול בזמן ההגדלה.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = root.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      updateTransform((current) => zoomAt(current, Math.exp(-event.deltaY * 0.0015), anchor));
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
    };
  }, [updateTransform]);

  const localPoint = (event: { clientX: number; clientY: number }): ScreenPoint => {
    const rect = rootRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };

  /** הקיבוע שמרכזו הקרוב ביותר ללחיצה, אם הלחיצה בתוך העיגול או באזור המגע שלו. */
  const selectAt = (screen: ScreenPoint) => {
    let best: { key: string; distance: number } | null = null;
    for (const point of points) {
      const centre = imageToScreen(transform, point);
      const distance = Math.hypot(centre.x - screen.x, centre.y - screen.y);
      if (distance > Math.max(HIT_RADIUS_PX, pointRadius(point.record.durationMs))) continue;
      if (best === null || distance < best.distance) best = { key: point.key, distance };
    }
    onSelect(best?.key ?? null);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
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
    const [first, second] = [...pointers.current.entries()];
    if (first && second) {
      gesture.current = {
        kind: 'pinch',
        startTransform: transform,
        ids: [first[0], second[0]],
        startA: first[1],
        startB: second[1],
      };
      return;
    }
    gesture.current = { kind: 'pan', pointerId: event.pointerId, start: point, startTransform: transform, moved: false };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = localPoint(event);
    pointers.current.set(event.pointerId, point);
    const current = gesture.current;
    if (current?.kind === 'pinch') {
      const a = pointers.current.get(current.ids[0]);
      const b = pointers.current.get(current.ids[1]);
      if (a && b) {
        const { startTransform, startA, startB } = current;
        updateTransform(() => pinchTransform(startTransform, startA, startB, a, b));
      }
      return;
    }
    if (current?.pointerId !== event.pointerId) return;
    const dx = point.x - current.start.x;
    const dy = point.y - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) < CLICK_TOLERANCE_PX) return;
    current.moved = true;
    const { startTransform } = current;
    updateTransform(() => panBy(startTransform, dx, dy));
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const current = gesture.current;
    if (current === null) return;
    if (current.kind === 'pinch') {
      if (current.ids.includes(event.pointerId)) gesture.current = null;
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (!current.moved) selectAt(localPoint(event));
  };

  const step = (direction: 1 | -1) => {
    if (points.length === 0) return;
    const index = points.findIndex((point) => point.key === selectedKey);
    const next = index === -1 ? (direction === 1 ? 0 : points.length - 1) : (index + direction + points.length) % points.length;
    onSelect(points[next]?.key ?? null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      '+': () => { zoomBy(1.25); },
      '=': () => { zoomBy(1.25); },
      '-': () => { zoomBy(0.8); },
      '0': () => { setManualTransform(null); },
      ArrowRight: () => { step(1); },
      ArrowDown: () => { step(1); },
      ArrowLeft: () => { step(-1); },
      ArrowUp: () => { step(-1); },
    };
    const action = actions[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  };

  const { scale, offsetX, offsetY } = transform;
  const screenPoints = points.map((point) => ({ point, at: imageToScreen(transform, point) }));
  const gazeAt = gazePoint === null ? null : imageToScreen(transform, gazePoint);
  const estimatedAt = estimatedFixation === null ? null : imageToScreen(transform, estimatedFixation);
  const paths = showPath ? scanpathSegments(points) : [];
  // העיגולים הגדולים מצוירים ראשונים, כדי שקטנים לא ייעלמו מתחתיהם; הנבחר – אחרון.
  const drawn = [...screenPoints].sort((a, b) => {
    if (a.point.key === selectedKey) return 1;
    if (b.point.key === selectedKey) return -1;
    return (b.point.record.durationMs ?? 0) - (a.point.record.durationMs ?? 0);
  });

  return (
    <div
      ref={rootRef}
      dir="ltr"
      tabIndex={0}
      role="application"
      aria-roledescription="תצוגת קיבועים"
      aria-label={label}
      aria-describedby={instructionsId}
      data-testid="fixation-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId);
        gesture.current = null;
      }}
      onKeyDown={handleKeyDown}
      className="relative h-full w-full cursor-grab touch-none overflow-hidden rounded-md border border-line bg-surface-sunken select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dt-focus)]"
    >
      <p id={instructionsId} className="sr-only">
        גלגלת או צביטה להגדלה, גרירה להזזה, לחיצה על קיבוע לפרטיו. חיצים עוברים בין הקיבועים לפי הסדר, 0 – התאמה למסך.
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
              // הפיקסלים מוצגים כפי שהם בקובץ: סיבוב לפי EXIF היה מזיז את התמונה מתחת לקואורדינטות.
              style={{ imageOrientation: 'none', imageRendering: scale >= 4 ? 'pixelated' : 'auto' }}
            />
          )}
          <rect
            x={0}
            y={0}
            width={widthPx}
            height={heightPx}
            fill="none"
            stroke="var(--dt-line-strong)"
            vectorEffect="non-scaling-stroke"
          />
          {overlayUrl === null ? null : (
            <image data-heatmap href={overlayUrl} x={0} y={0} width={widthPx} height={heightPx} preserveAspectRatio="none" />
          )}
          {regions.map((region) => {
            const style = AOI_CATEGORY_STYLES[region.category];
            return (
              <polygon
                key={region.id}
                data-aoi-region={region.id}
                points={regionVertices(region)
                  .map((vertex) => `${String(vertex.x)},${String(vertex.y)}`)
                  .join(' ')}
                fill={style.color}
                fillOpacity={0.12}
                stroke={style.color}
                strokeWidth={2}
                strokeDasharray={style.dash}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </g>
        {regionLabels
          ? regions.map((region) => {
              const [first, ...rest] = regionVertices(region);
              if (first === undefined) return null;
              // הפינה העליונה של האזור, בתוך גבולותיו.
              const corner = rest.reduce((best, vertex) => (vertex.y < best.y || (vertex.y === best.y && vertex.x < best.x) ? vertex : best), first);
              const at = imageToScreen(transform, corner);
              return (
                <text
                  key={`label-${region.id}`}
                  data-region-label={region.id}
                  x={at.x + 5}
                  y={at.y + 15}
                  fontSize={12}
                  fontWeight={600}
                  fill="var(--dt-ink)"
                  stroke="var(--dt-surface)"
                  strokeWidth={4}
                  paintOrder="stroke"
                >
                  {`${region.id} · ${LOCAL_GAZE_CATEGORY_LABELS[region.category]}`}
                </text>
              );
            })
          : null}
        {paths.map((path) => (
          <polyline
            key={path[0]?.key}
            data-scanpath
            points={path
              .map((point) => {
                const { x, y } = imageToScreen(transform, point);
                return `${String(x)},${String(y)}`;
              })
              .join(' ')}
            fill="none"
            stroke="var(--dt-ink-2)"
            strokeWidth={1.5}
            strokeOpacity={0.7}
          />
        ))}
        {drawn.map(({ point, at }) => {
          const style = fixationStyleOf(point.category);
          const radius = pointRadius(point.record.durationMs);
          const isSelected = point.key === selectedKey;
          return (
            <g key={point.key} data-fixation={point.key}>
              {isSelected ? (
                <circle cx={at.x} cy={at.y} r={radius + 5} fill="none" stroke="var(--dt-accent)" strokeWidth={3} />
              ) : null}
              <circle
                cx={at.x}
                cy={at.y}
                r={radius}
                fill={style.color}
                fillOpacity={0.45}
                stroke={style.color}
                strokeWidth={2}
                strokeDasharray={style.dash}
              />
              {radius >= MARK_MIN_RADIUS ? (
                <text
                  x={at.x}
                  y={at.y + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  fill="var(--dt-ink)"
                  stroke="var(--dt-surface)"
                  strokeWidth={3}
                  paintOrder="stroke"
                >
                  {style.mark}
                </text>
              ) : null}
              {showPath && radius >= MARK_MIN_RADIUS ? (
                <text
                  x={at.x + radius + 3}
                  y={at.y - radius + 6}
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                  fill="var(--dt-ink)"
                  stroke="var(--dt-surface)"
                  strokeWidth={3}
                  paintOrder="stroke"
                >
                  {point.order}
                </text>
              ) : null}
            </g>
          );
        })}
        {estimatedAt === null ? null : (
          <g data-estimated-fixation>
            <circle cx={estimatedAt.x} cy={estimatedAt.y} r={18} fill="var(--dt-accent)" fillOpacity={0.25} stroke="var(--dt-surface)" strokeWidth={5} />
            <circle cx={estimatedAt.x} cy={estimatedAt.y} r={18} fill="none" stroke="var(--dt-accent)" strokeWidth={2.5} strokeDasharray="5 3" />
          </g>
        )}
        {gazeAt === null ? null : (
          <g data-gaze-point fill="none">
            <circle cx={gazeAt.x} cy={gazeAt.y} r={10} stroke="var(--dt-surface)" strokeWidth={5} />
            <circle cx={gazeAt.x} cy={gazeAt.y} r={10} stroke="var(--dt-ink)" strokeWidth={2.5} />
            <circle cx={gazeAt.x} cy={gazeAt.y} r={2} fill="var(--dt-ink)" />
          </g>
        )}
      </svg>
      <div
        dir="rtl"
        className="absolute end-2 bottom-2 flex items-center gap-1 rounded-md border border-line bg-surface p-1 shadow-xs"
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
      >
        <ViewButton
          label="התאמה למסך"
          onClick={() => {
            setManualTransform(null);
          }}
        >
          <Maximize size={16} aria-hidden="true" />
        </ViewButton>
        <ViewButton
          label="הקטנה"
          onClick={() => {
            zoomBy(0.8);
          }}
        >
          <Minus size={16} aria-hidden="true" />
        </ViewButton>
        <span className="min-w-14 text-center text-xs text-ink-2 tabular-nums" data-testid="fixation-zoom">
          {`${formatNumber(Math.round(scale * 100))}%`}
        </span>
        <ViewButton
          label="הגדלה"
          onClick={() => {
            zoomBy(1.25);
          }}
        >
          <Plus size={16} aria-hidden="true" />
        </ViewButton>
      </div>
    </div>
  );
}

function ViewButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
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
