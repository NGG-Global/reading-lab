import { useMemo, useState, type FocusEvent, type MouseEvent } from 'react';
import type { DyadOverview } from '../../services/dyadOverview';
import { groupDyadsByStatus, WORKFLOW_STAGES } from '../../services/dyadOverview';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import {
  PARTICIPANT_STATUS_GROUP_LABELS,
  PARTICIPANT_STATUS_LABELS,
  STAGE_STATE_DETAIL_LABELS,
  WORKFLOW_STAGE_LABELS,
  WORKFLOW_STAGE_SHORT_LABELS,
} from '../../utils/labels';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { StageLegend } from '../workflow/StageLegend';
import { StageMarker } from '../workflow/StageMarker';

interface CoverageMatrixProps {
  dyads: readonly DyadOverview[];
  onSelect: (dyadId: string) => void;
  className?: string;
}

/** מספר הצמד לכותרת העמודה: RL-D-014 → 14. */
function shortNumber(dyadId: string): string {
  const digits = /(\d+)$/.exec(dyadId)?.[1];
  return digits ? String(Number(digits)) : dyadId;
}

const COLUMN = 'min-w-5 2xl:min-w-6';

/**
 * מפת ההתקדמות: כל עמודה היא צמד, כל שורה היא שלב בתהליך העבודה.
 * הצמדים מקובצים לפי מצב ההשתתפות. מעבר על עמודה מציג את פרטיה בשורת הסיכום,
 * ובחירה בה פותחת את חלונית הצמד. אותה פעולה זמינה גם בטבלת הנבדקים.
 */
export function CoverageMatrix({ dyads, onSelect, className }: CoverageMatrixProps) {
  const groups = useMemo(() => groupDyadsByStatus(dyads), [dyads]);
  const ordered = useMemo(() => groups.flatMap((group) => group.dyads), [groups]);
  const groupStarts = useMemo(
    () => new Set(groups.slice(1).map((group) => group.dyads[0]?.dyadId)),
    [groups],
  );
  const [inspected, setInspected] = useState<string | null>(null);
  const inspectedDyad = ordered.find((dyad) => dyad.dyadId === inspected) ?? null;

  const track = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-dyad]');
    setInspected(cell?.dataset.dyad ?? null);
  };

  return (
    <Card
      headingId="coverage-heading"
      title="מפת התקדמות הצמדים"
      description="כל עמודה מייצגת צמד, וכל שורה – שלב בתהליך. בחירה בעמודה פותחת את פרטי הצמד."
      {...(className ? { className } : {})}
    >
      <div
        className="scroll-thin relative -mx-4 overflow-x-auto px-4 md:-mx-5 md:px-5"
        role="region"
        aria-label="טבלת מפת ההתקדמות (נגללת לרוחב)"
        tabIndex={0}
        onMouseOver={track}
        onFocus={track}
        onMouseLeave={() => {
          setInspected(null);
        }}
      >
        <table className="w-full border-separate border-spacing-0">
          <caption className="sr-only">
            מצב כל צמד בכל שלב. השורות: מפגש ראשון, מפגש שני, בקרת איכות, מיפוי ושאלון CDI-III.
          </caption>
          <thead>
            <tr>
              <td className="sticky start-0 z-10 w-px bg-surface" rowSpan={2} />
              {groups.map((group, index) => (
                <th
                  key={group.status}
                  scope="colgroup"
                  colSpan={group.dyads.length}
                  className={cn(
                    'pb-1 text-start text-2xs font-medium whitespace-nowrap text-ink-3',
                    index > 0 && 'ps-2',
                  )}
                >
                  <span className="border-b border-line pb-1">
                    {PARTICIPANT_STATUS_GROUP_LABELS[group.status]}{' '}
                    <span className="tabular-nums">{formatNumber(group.dyads.length)}</span>
                  </span>
                </th>
              ))}
            </tr>
            <tr>
              {ordered.map((dyad) => (
                <th
                  key={dyad.dyadId}
                  scope="col"
                  data-dyad={dyad.dyadId}
                  className={cn(COLUMN, 'p-0', groupStarts.has(dyad.dyadId) && 'ps-2')}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(dyad.dyadId);
                    }}
                    aria-label={`צמד ${dyad.dyadId}, ${PARTICIPANT_STATUS_LABELS[dyad.status]} – פתיחת פרטים`}
                    className={cn(
                      'flex h-7 w-full items-end justify-center rounded-t-sm pb-1 font-mono text-[0.625rem] leading-none text-ink-3 transition-colors duration-150 hover:text-ink',
                      inspected === dyad.dyadId && 'bg-accent-soft text-accent-ink',
                    )}
                  >
                    {shortNumber(dyad.dyadId)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WORKFLOW_STAGES.map((stage) => (
              <tr key={stage}>
                <th
                  scope="row"
                  className="sticky start-0 z-10 w-px bg-surface py-0 pe-4 text-start text-xs font-medium whitespace-nowrap text-ink-2"
                >
                  <span className="hidden sm:inline">{WORKFLOW_STAGE_LABELS[stage]}</span>
                  <span className="sm:hidden">{WORKFLOW_STAGE_SHORT_LABELS[stage]}</span>
                </th>
                {ordered.map((dyad) => (
                  <td
                    key={dyad.dyadId}
                    data-dyad={dyad.dyadId}
                    onClick={() => {
                      onSelect(dyad.dyadId);
                    }}
                    className={cn(
                      COLUMN,
                      'h-7 cursor-pointer p-0 transition-colors duration-150',
                      groupStarts.has(dyad.dyadId) && 'ps-2',
                      dyad.status === 'withdrawn' && 'opacity-55',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-7 items-center justify-center',
                        inspected === dyad.dyadId && 'bg-accent-soft',
                      )}
                    >
                      <StageMarker state={dyad.stages[stage]} />
                      <span className="sr-only">
                        {`${WORKFLOW_STAGE_LABELS[stage]}: ${STAGE_STATE_DETAIL_LABELS[stage][dyad.stages[stage]]}`}
                      </span>
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* שורת הסיכום: פרטי הצמד שהסמן נמצא מעליו. */}
      <div
        className="mt-3 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-surface-sunken px-3 py-1.5 text-xs text-ink-2"
        aria-live="polite"
      >
        {inspectedDyad ? (
          <>
            <LtrText mono className="font-medium text-ink">
              {inspectedDyad.dyadId}
            </LtrText>
            <span>{PARTICIPANT_STATUS_LABELS[inspectedDyad.status]}</span>
            {inspectedDyad.child?.ageMonths != null ? (
              <span>גיל {formatNumber(inspectedDyad.child.ageMonths)} חודשים</span>
            ) : null}
            <span className="hidden h-3 w-px bg-line-strong sm:inline-block" aria-hidden="true" />
            {WORKFLOW_STAGES.map((stage) => (
              <span key={stage} className="inline-flex items-center gap-1">
                <StageMarker state={inspectedDyad.stages[stage]} className="size-3" />
                {WORKFLOW_STAGE_SHORT_LABELS[stage]}:{' '}
                {STAGE_STATE_DETAIL_LABELS[stage][inspectedDyad.stages[stage]]}
              </span>
            ))}
          </>
        ) : (
          <span className="text-ink-3">
            מעבר עם הסמן על עמודה מציג כאן את מצב הצמד. הקשה או לחיצה פותחות את פרטיו.
          </span>
        )}
      </div>

      <StageLegend className="mt-3" />
    </Card>
  );
}
