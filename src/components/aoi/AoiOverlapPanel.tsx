import { CircleCheck, TriangleAlert } from 'lucide-react';
import type { AoiGeometryIssue, AoiOverlap, AoiRegion } from '../../models';
import { formatNumber } from '../../utils/format';
import { AOI_CATEGORY_LABELS, AOI_ISSUE_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

interface AoiOverlapPanelProps {
  regions: readonly AoiRegion[];
  overlaps: readonly AoiOverlap[];
  issues: readonly AoiGeometryIssue[];
  readOnly: boolean;
  onResolve: (regionA: string, regionB: string, winner: string | null) => void;
  onSelect: (regionId: string) => void;
}

/**
 * חפיפות וממצאים. חפיפה בין אזורים מאותה קטגוריה היא איחוד ואינה דורשת דבר. חפיפה בין
 * קטגוריות שונות דורשת הכרעה מפורשת: בשטח המשותף חל האזור שנבחר. אין הכרעה אוטומטית,
 * וגרסה עם חפיפה שלא הוכרעה אינה מסומנת כנבדקת ואינה מאושרת.
 */
export function AoiOverlapPanel({ regions, overlaps, issues, readOnly, onResolve, onSelect }: AoiOverlapPanelProps) {
  const categoryOf = (id: string) => regions.find((region) => region.id === id)?.category;
  const incompatible = overlaps.filter((overlap) => overlap.incompatible);
  const unions = overlaps.filter((overlap) => !overlap.incompatible);
  const open = incompatible.filter((overlap) => overlap.winner === null).length;
  const otherIssues = issues.filter((issue) => issue.code !== 'overlap_unresolved');

  const regionLabel = (id: string) => {
    const category = categoryOf(id);
    return `${id} – ${category === undefined ? '' : AOI_CATEGORY_LABELS[category]}`;
  };

  return (
    <div className="space-y-3">
      <p role="status" className="flex items-start gap-2 text-sm">
        {open > 0 ? (
          <>
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
            <span className="text-danger-ink">
              {open === 1 ? 'חפיפה אחת בין קטגוריות שונות ממתינה להכרעה.' : `${formatNumber(open)} חפיפות בין קטגוריות שונות ממתינות להכרעה.`}
            </span>
          </>
        ) : (
          <>
            <CircleCheck size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
            <span className="text-ink-2">
              {incompatible.length === 0 ? 'אין חפיפות בין קטגוריות שונות.' : 'כל החפיפות בין קטגוריות שונות הוכרעו.'}
            </span>
          </>
        )}
      </p>

      {incompatible.length > 0 ? (
        <ul className="space-y-2">
          {incompatible.map((overlap) => {
            const name = `overlap-${overlap.regionA}-${overlap.regionB}`;
            return (
              <li key={name} className="rounded-md border border-line bg-surface-sunken p-2.5">
                <fieldset disabled={readOnly}>
                  <legend className="flex flex-wrap items-center gap-1 text-sm font-medium text-ink">
                    <span>חפיפה בין</span>
                    <button
                      type="button"
                      className="rounded-xs underline underline-offset-2"
                      onClick={() => {
                        onSelect(overlap.regionA);
                      }}
                    >
                      <LtrText mono>{overlap.regionA}</LtrText>
                    </button>
                    <span>ל-</span>
                    <button
                      type="button"
                      className="rounded-xs underline underline-offset-2"
                      onClick={() => {
                        onSelect(overlap.regionB);
                      }}
                    >
                      <LtrText mono>{overlap.regionB}</LtrText>
                    </button>
                  </legend>
                  <p className="mt-0.5 mb-1.5 text-xs text-ink-2">בשטח המשותף חל:</p>
                  <div className="space-y-1">
                    {[overlap.regionA, overlap.regionB].map((id) => (
                      <label key={id} className="flex min-h-10 items-center gap-2 text-sm text-ink">
                        <input
                          type="radio"
                          name={name}
                          className="size-4 accent-[var(--dt-accent)]"
                          checked={overlap.winner === id}
                          onChange={() => {
                            onResolve(overlap.regionA, overlap.regionB, id);
                          }}
                        />
                        {regionLabel(id)}
                      </label>
                    ))}
                    <label className="flex min-h-10 items-center gap-2 text-sm text-ink-2">
                      <input
                        type="radio"
                        name={name}
                        className="size-4 accent-[var(--dt-accent)]"
                        checked={overlap.winner === null}
                        onChange={() => {
                          onResolve(overlap.regionA, overlap.regionB, null);
                        }}
                      />
                      טרם הוכרע
                    </label>
                  </div>
                </fieldset>
              </li>
            );
          })}
        </ul>
      ) : null}

      {unions.length > 0 ? (
        <p className="text-xs text-ink-2">
          {`חפיפות בין אזורים מאותה קטגוריה (איחוד, ללא צורך בהכרעה): `}
          {unions.map((overlap, index) => (
            <span key={`${overlap.regionA}-${overlap.regionB}`}>
              {index > 0 ? ', ' : ''}
              <LtrText mono>{`${overlap.regionA}+${overlap.regionB}`}</LtrText>
            </span>
          ))}
        </p>
      ) : null}

      {otherIssues.length > 0 ? (
        <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink">
          <p className="font-medium">ממצאים בגיאומטריה</p>
          <ul className="mt-1 space-y-0.5">
            {otherIssues.map((issue, index) => (
              <li key={`${issue.code}-${String(index)}`}>
                {AOI_ISSUE_LABELS[issue.code]}
                {issue.regionIds.length > 0 ? (
                  <>
                    {' '}
                    <LtrText mono>{issue.regionIds.join(', ')}</LtrText>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
