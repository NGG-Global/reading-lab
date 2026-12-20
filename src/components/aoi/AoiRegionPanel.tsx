import { Trash2 } from 'lucide-react';
import type { AoiCategory, AoiGeometryIssue, AoiRegion } from '../../models';
import { AOI_CATEGORIES, regionVertices } from '../../services/aoiGeometry';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import { AOI_CATEGORY_LABELS, AOI_ISSUE_LABELS, AOI_SHAPE_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { AOI_CATEGORY_STYLES } from './aoiCategoryStyle';

interface AoiRegionPanelProps {
  regions: readonly AoiRegion[];
  issues: readonly AoiGeometryIssue[];
  selectedId: string | null;
  readOnly: boolean;
  onSelect: (regionId: string) => void;
  onSetCategory: (regionId: string, category: AoiCategory) => void;
  onRequestDelete: (regionId: string) => void;
}

/** מספר עם עד 9 ספרות אחרי הנקודה, ללא כתיב מדעי (קואורדינטה מנורמלת). */
function formatNormalized(value: number): string {
  return value.toFixed(9).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * רשימת האזורים והאזור הנבחר: קטגוריה, צורה, הקודקודים בפיקסלים של התמונה המקורית
 * ובקואורדינטות מנורמלות. העריכה של הנקודות עצמן נעשית במשטח העבודה.
 */
export function AoiRegionPanel({
  regions,
  issues,
  selectedId,
  readOnly,
  onSelect,
  onSetCategory,
  onRequestDelete,
}: AoiRegionPanelProps) {
  const selected = selectedId === null ? undefined : regions.find((region) => region.id === selectedId);
  const issuesOf = (regionId: string) => issues.filter((issue) => issue.regionIds.includes(regionId));

  return (
    <div className="space-y-3">
      {regions.length === 0 ? (
        <p className="text-sm text-ink-2">
          לא שורטטו אזורים. שטח שלא שורטט אינו מסווג – לא כאיור ולא כדבר אחר.
        </p>
      ) : (
        <ul className="max-h-60 space-y-1 overflow-y-auto pe-1" aria-label="האזורים">
          {regions.map((region) => {
            const style = AOI_CATEGORY_STYLES[region.category];
            const regionIssues = issuesOf(region.id);
            return (
              <li key={region.id}>
                <button
                  type="button"
                  aria-pressed={region.id === selectedId}
                  onClick={() => {
                    onSelect(region.id);
                  }}
                  className={cn(
                    'flex min-h-10 w-full items-center gap-2 rounded-md border px-2 text-start text-sm',
                    region.id === selectedId ? 'border-accent bg-accent-soft' : 'border-transparent hover:bg-surface-hover',
                  )}
                >
                  <span aria-hidden="true" className="size-3 shrink-0 rounded-xs" style={{ backgroundColor: style.color }} />
                  <LtrText mono className="text-ink">
                    {region.id}
                  </LtrText>
                  <span className="text-ink-2">{AOI_CATEGORY_LABELS[region.category]}</span>
                  <span className="text-xs text-ink-3">{AOI_SHAPE_LABELS[region.shape]}</span>
                  {regionIssues.length > 0 ? (
                    <span className="ms-auto text-xs text-danger-ink">{regionIssues.length === 1 ? 'ממצא אחד' : `${formatNumber(regionIssues.length)} ממצאים`}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {selected ? (
        <section aria-label={`האזור ${selected.id}`} className="space-y-2 rounded-md border border-line bg-surface-sunken p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-ink">
              <LtrText mono>{selected.id}</LtrText>
              {` · ${AOI_SHAPE_LABELS[selected.shape]}`}
            </p>
            {readOnly ? null : (
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 size={15} aria-hidden="true" />}
                onClick={() => {
                  onRequestDelete(selected.id);
                }}
              >
                מחיקה
              </Button>
            )}
          </div>
          <label className="block text-xs font-medium text-ink-2">
            קטגוריה
            <select
              value={selected.category}
              disabled={readOnly}
              onChange={(event) => {
                const next = AOI_CATEGORIES.find((category) => category === event.target.value);
                if (next) onSetCategory(selected.id, next);
              }}
              className="mt-1 block min-h-10 w-full rounded-md border border-line-strong bg-surface px-2 text-sm text-ink disabled:bg-surface-sunken"
            >
              {AOI_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {AOI_CATEGORY_LABELS[category]}
                </option>
              ))}
            </select>
          </label>
          {issuesOf(selected.id).length > 0 ? (
            <ul className="space-y-0.5 text-xs text-danger-ink">
              {issuesOf(selected.id).map((issue, index) => (
                <li key={`${issue.code}-${String(index)}`}>{AOI_ISSUE_LABELS[issue.code]}</li>
              ))}
            </ul>
          ) : null}
          <div className="relative overflow-x-auto">
            <table className="w-full text-xs" dir="ltr">
              <caption className="sr-only">קודקודי האזור</caption>
              <thead>
                <tr className="text-ink-3">
                  <th scope="col" className="px-1.5 py-1 text-left font-medium">#</th>
                  <th scope="col" className="px-1.5 py-1 text-left font-medium">x px</th>
                  <th scope="col" className="px-1.5 py-1 text-left font-medium">y px</th>
                  <th scope="col" className="px-1.5 py-1 text-left font-medium">x / W</th>
                  <th scope="col" className="px-1.5 py-1 text-left font-medium">y / H</th>
                </tr>
              </thead>
              <tbody className="font-mono text-ink">
                {regionVertices(selected).map((vertex, index) => {
                  // מלבן נשמר בשתי פינות; הטבלה מציגה את ארבע הפינות שנגזרות מהן.
                  const normalized =
                    selected.shape === 'polygon'
                      ? selected.normalized[index]
                      : {
                          x: (index === 0 || index === 3 ? selected.normalized[0] : selected.normalized[1])?.x,
                          y: (index === 0 || index === 1 ? selected.normalized[0] : selected.normalized[1])?.y,
                        };
                  return (
                    <tr key={index} className="border-t border-line">
                      <td className="px-1.5 py-1 text-ink-3">{index + 1}</td>
                      <td className="px-1.5 py-1">{vertex.x}</td>
                      <td className="px-1.5 py-1">{vertex.y}</td>
                      <td className="px-1.5 py-1">{normalized?.x === undefined ? '–' : formatNormalized(normalized.x)}</td>
                      <td className="px-1.5 py-1">{normalized?.y === undefined ? '–' : formatNormalized(normalized.y)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
