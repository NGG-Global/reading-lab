import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { cn } from '../../utils/cn';
import {
  LOGO_BOOT_ACCENT_LETTERS,
  LOGO_BOOT_DARK_LETTERS,
  LOGO_BOOT_EYE_PATH,
  LOGO_BOOT_I_DOT_PATH,
  LOGO_BOOT_LETTER_CLIP,
  LOGO_BOOT_NODES,
  LOGO_BOOT_SILHOUETTE_PATH,
  LOGO_BOOT_VIEWBOX,
} from './logoBootPaths';
import { buildLogoBootTimeline } from './logoBootTimeline';
import { LOGO_COLORS } from './logoPaths';

interface LogoBootAnimationProps {
  reducedMotion: boolean;
  /** נקרא פעם אחת כשהרצף הסתיים (לא כשהרכיב הוסר לפני כן). */
  onComplete: () => void;
  className?: string;
}

/** הגדלה, התכווצות והיפתחות סביב מרכז הצורה עצמה. */
const AROUND_OWN_CENTRE: CSSProperties = { transformBox: 'fill-box', transformOrigin: 'center' };

const LETTERS = [
  ...LOGO_BOOT_DARK_LETTERS.map((d) => ({ d, fill: LOGO_COLORS.navy })),
  ...LOGO_BOOT_ACCENT_LETTERS.map((d) => ({ d, fill: LOGO_COLORS.tealWord })),
];

function linkPath(from: number, to: number): string {
  const start = LOGO_BOOT_NODES[from];
  const end = LOGO_BOOT_NODES[to];
  if (!start || !end) return '';
  return `M${String(start[0])} ${String(start[1])}L${String(end[0])} ${String(end[1])}`;
}

/**
 * הלוגו המלא, מונפש פעם אחת מרגע ההצגה (Web Animations API, ללא ספריות).
 * דקורטיבי: אינו נושא מידע, ונקודות נתיב המבט הן חלק מהלוגו – לא נתוני מבט.
 * העין צבועה בצבע הרקע, כמו החלל שבלוגו הסטטי.
 */
export function LogoBootAnimation({ reducedMotion, onComplete, className }: LogoBootAnimationProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const onCompleteRef = useRef(onComplete);
  // מזהה ייחודי לנתיב החיתוך, בתווים שבטוחים בתוך url(#...).
  const clipId = `dt-boot-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  // לפני הציור הראשון, כדי שהלוגו השלם לא יהבהב לפני תחילת הרצף.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    let active = true;
    const animations: Animation[] = [];
    try {
      for (const { part, keyframes, options } of buildLogoBootTimeline(reducedMotion)) {
        const target = svg.querySelector(`[data-boot="${part}"]`);
        if (target) animations.push(target.animate(keyframes, options));
      }
    } catch {
      // דפדפן שאינו תומך באחד המאפיינים: מציגים את הלוגו כמות שהוא וממשיכים.
      for (const animation of animations) animation.cancel();
      onCompleteRef.current();
      return undefined;
    }
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (active) onCompleteRef.current();
      },
      () => undefined,
    );
    return () => {
      active = false;
      for (const animation of animations) animation.cancel();
    };
  }, [reducedMotion]);

  const pupil = LOGO_BOOT_NODES[2];

  return (
    <svg
      ref={svgRef}
      viewBox={LOGO_BOOT_VIEWBOX}
      className={cn('block h-auto w-full overflow-visible', className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <rect {...LOGO_BOOT_LETTER_CLIP} />
        </clipPath>
      </defs>
      <g data-boot="logo">
        {reducedMotion ? null : (
          <path
            data-boot="outline"
            d={LOGO_BOOT_SILHOUETTE_PATH}
            pathLength={1}
            fill="none"
            stroke={LOGO_COLORS.navy}
            strokeWidth={5}
            strokeLinejoin="round"
          />
        )}
        <path
          data-boot="silhouette"
          d={LOGO_BOOT_SILHOUETTE_PATH}
          fill={LOGO_COLORS.navy}
          style={AROUND_OWN_CENTRE}
        />
        <path
          data-boot="eye"
          d={LOGO_BOOT_EYE_PATH}
          fill="var(--dt-canvas)"
          style={AROUND_OWN_CENTRE}
        />
        <path
          data-boot="link-0"
          d={linkPath(0, 1)}
          pathLength={1}
          fill="none"
          stroke={LOGO_COLORS.tealMark}
          strokeWidth={14}
          strokeLinecap="round"
        />
        <path
          data-boot="link-1"
          d={linkPath(1, 2)}
          pathLength={1}
          fill="none"
          stroke={LOGO_COLORS.tealMark}
          strokeWidth={15}
          strokeLinecap="round"
        />
        {LOGO_BOOT_NODES.map(([cx, cy, r], index) => (
          <circle
            key={`${String(cx)}-${String(cy)}`}
            data-boot={`node-${String(index)}`}
            cx={cx}
            cy={cy}
            r={r}
            fill={LOGO_COLORS.tealMark}
            style={AROUND_OWN_CENTRE}
          />
        ))}
        {pupil ? (
          <circle
            data-boot="ring"
            cx={pupil[0]}
            cy={pupil[1]}
            r={pupil[2]}
            fill="none"
            stroke={LOGO_COLORS.tealMark}
            strokeWidth={5}
            opacity={0}
            style={AROUND_OWN_CENTRE}
          />
        ) : null}
        <g clipPath={`url(#${clipId})`}>
          {LETTERS.map(({ d, fill }, index) => (
            <path
              key={d}
              data-boot={`letter-${String(index)}`}
              d={d}
              fill={fill}
              fillRule="evenodd"
            />
          ))}
        </g>
        <path
          data-boot="i-dot"
          d={LOGO_BOOT_I_DOT_PATH}
          fill={LOGO_COLORS.navy}
          style={AROUND_OWN_CENTRE}
        />
      </g>
    </svg>
  );
}
