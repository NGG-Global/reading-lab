import type { LocalGazeCategory } from '../../models';
import { FIXATION_STYLES } from './fixationStyle';

/** סימן המקרא של קטגוריה: צבע, קו ואות, כמו העיגול שעל התמונה. */
export function CategoryMark({ category }: { category: LocalGazeCategory }) {
  const style = FIXATION_STYLES[category];
  return (
    <svg width={22} height={22} aria-hidden="true" className="shrink-0">
      <circle cx={11} cy={11} r={9} fill={style.color} fillOpacity={0.3} stroke={style.color} strokeWidth={2} strokeDasharray={style.dash} />
      <text x={11} y={15} textAnchor="middle" fontSize={11} fontWeight={700} fontFamily="var(--font-mono)" fill="var(--dt-ink)">
        {style.mark}
      </text>
    </svg>
  );
}
