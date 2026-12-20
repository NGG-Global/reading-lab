import { useId } from 'react';
import type { AoiCategory, AoiRegion } from '../../models';
import { AOI_CATEGORIES } from '../../services/aoiGeometry';
import { formatNumber } from '../../utils/format';
import { AOI_CATEGORY_LABELS } from '../../utils/labels';
import { AOI_CATEGORY_STYLES } from './aoiCategoryStyle';

interface AoiDisplayPanelProps {
  regions: readonly AoiRegion[];
  opacity: number;
  onOpacity: (opacity: number) => void;
  hidden: ReadonlySet<AoiCategory>;
  onToggle: (category: AoiCategory) => void;
  showLabels: boolean;
  onShowLabels: (show: boolean) => void;
}

/** תצוגה בלבד: שקיפות המילוי, הסתרת קטגוריות ותוויות. אינה משנה את הגיאומטריה. */
export function AoiDisplayPanel({ regions, opacity, onOpacity, hidden, onToggle, showLabels, onShowLabels }: AoiDisplayPanelProps) {
  const opacityId = useId();
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={opacityId} className="flex items-center justify-between text-xs font-medium text-ink-2">
          <span>שקיפות המילוי</span>
          <span className="tabular-nums" dir="ltr">{`${formatNumber(Math.round(opacity * 100))}%`}</span>
        </label>
        <input
          id={opacityId}
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(opacity * 100)}
          onChange={(event) => {
            onOpacity(Number(event.target.value) / 100);
          }}
          className="mt-1 h-10 w-full accent-[var(--dt-accent)]"
        />
      </div>
      <fieldset>
        <legend className="mb-1 text-xs font-medium text-ink-2">קטגוריות מוצגות</legend>
        <ul className="space-y-0.5">
          {AOI_CATEGORIES.map((category) => {
            const count = regions.filter((region) => region.category === category).length;
            const style = AOI_CATEGORY_STYLES[category];
            return (
              <li key={category}>
                <label className="flex min-h-10 items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--dt-accent)]"
                    checked={!hidden.has(category)}
                    onChange={() => {
                      onToggle(category);
                    }}
                  />
                  <span aria-hidden="true" className="size-3 rounded-xs" style={{ backgroundColor: style.color }} />
                  {AOI_CATEGORY_LABELS[category]}
                  <span className="text-xs text-ink-3">{`(${formatNumber(count)})`}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <label className="flex min-h-10 items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          className="size-4 accent-[var(--dt-accent)]"
          checked={showLabels}
          onChange={(event) => {
            onShowLabels(event.target.checked);
          }}
        />
        תוויות על האזורים
      </label>
    </div>
  );
}
