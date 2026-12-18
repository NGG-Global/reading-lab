import { useMemo, useState, type FocusEvent, type MouseEvent } from 'react';
import {
  groupWorkflowsByStatus,
  WORKFLOW_STAGES,
  type ChildWorkflow,
} from '../../services/childWorkflow';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import {
  PARTICIPANT_STATUS_GROUP_LABELS,
  PARTICIPANT_STATUS_LABELS,
  RESEARCH_STATUS_LABELS,
  STAGE_STATE_DETAIL_LABELS,
  WORKFLOW_STAGE_LABELS,
  WORKFLOW_STAGE_SHORT_LABELS,
} from '../../utils/labels';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { StageLegend } from '../workflow/StageLegend';
import { StageMarker } from '../workflow/StageMarker';

interface CoverageMatrixProps {
  workflows: readonly ChildWorkflow[];
  /** נקרא עם המזהה הפנימי של הילד/ה. הבחירה נשמרת במצב הרכיב בלבד, לא בכתובת העמוד. */
  onSelect: (childId: string) => void;
  className?: string;
}

const COLUMN = 'min-w-5 2xl:min-w-6';

/**
 * מפת ההתקדמות: כל עמודה היא ילד/ה, כל שורה היא שלב בתהליך העבודה.
 * הילדים מקובצים לפי סטטוס הרישום. מעבר על עמודה מציג את פרטיה בשורת הסיכום,
 * ובחירה בה פותחת את פרטי הנבדק/ת. אותה פעולה זמינה גם בטבלת הנבדקים.
 */
export function CoverageMatrix({ workflows, onSelect, className }: CoverageMatrixProps) {
  const groups = useMemo(() => groupWorkflowsByStatus(workflows), [workflows]);
  const ordered = useMemo(() => groups.flatMap((group) => group.children), [groups]);
  const groupStarts = useMemo(
    () => new Set(groups.slice(1).map((group) => group.children[0]?.row.child.id)),
    [groups],
  );
  const [inspected, setInspected] = useState<string | null>(null);
  const inspectedWorkflow = ordered.find(({ row }) => row.child.id === inspected) ?? null;

  const track = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-child]');
    setInspected(cell?.dataset.child ?? null);
  };

  return (
    <Card
      headingId="coverage-heading"
      title="מפת התקדמות הנבדקים"
      description="כל עמודה מייצגת ילד/ה לפי קוד הנבדק, וכל שורה – שלב בתהליך. בחירה בעמודה פותחת את פרטי הנבדק/ת."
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
            מצב כל ילד/ה בכל שלב. השורות: מפגש הניסוי, קובצי הקלטה, בקרת איכות, מיפוי ושאלון CDI-III.
          </caption>
          <thead>
            <tr>
              <td className="sticky start-0 z-10 w-px bg-surface" rowSpan={2} />
              {groups.map((group, index) => (
                <th
                  key={group.status}
                  scope="colgroup"
                  colSpan={group.children.length}
                  className={cn(
                    'pb-1 text-start text-2xs font-medium whitespace-nowrap text-ink-3',
                    index > 0 && 'ps-2',
                  )}
                >
                  <span className="border-b border-line pb-1">
                    {PARTICIPANT_STATUS_GROUP_LABELS[group.status]}{' '}
                    <span className="tabular-nums">{formatNumber(group.children.length)}</span>
                  </span>
                </th>
              ))}
            </tr>
            <tr>
              {ordered.map(({ row }) => {
                const { child } = row;
                return (
                  <th
                    key={child.id}
                    scope="col"
                    data-child={child.id}
                    className={cn(COLUMN, 'p-0 align-bottom', groupStarts.has(child.id) && 'ps-2')}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(child.id);
                      }}
                      aria-label={`נבדק ${child.code}, ${PARTICIPANT_STATUS_LABELS[child.status]} – פתיחת פרטים`}
                      className={cn(
                        'flex min-h-10 w-full items-end justify-center rounded-t-sm pb-1.5 text-ink-3 transition-colors duration-150 hover:text-ink',
                        inspected === child.id && 'bg-accent-soft text-accent-ink',
                      )}
                    >
                      {/* הקוד נכתב לאורך העמודה, כדי שגם קוד ארוך לא ירחיב אותה. */}
                      <span className="rotate-180 font-mono text-[0.625rem] leading-none [writing-mode:vertical-rl]">
                        {child.code}
                      </span>
                    </button>
                  </th>
                );
              })}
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
                {ordered.map(({ row, stages }) => {
                  const { child } = row;
                  return (
                    <td
                      key={child.id}
                      data-child={child.id}
                      onClick={() => {
                        onSelect(child.id);
                      }}
                      className={cn(
                        COLUMN,
                        'h-7 cursor-pointer p-0 transition-colors duration-150',
                        groupStarts.has(child.id) && 'ps-2',
                        child.status === 'withdrawn' && 'opacity-55',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-7 items-center justify-center',
                          inspected === child.id && 'bg-accent-soft',
                        )}
                      >
                        <StageMarker state={stages[stage]} />
                        <span className="sr-only">
                          {`${WORKFLOW_STAGE_LABELS[stage]}: ${STAGE_STATE_DETAIL_LABELS[stage][stages[stage]]}`}
                        </span>
                      </span>
                    </td>
                  );
                })}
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
        {inspectedWorkflow ? (
          <>
            <span className="font-medium text-ink">
              נבדק <LtrText mono>{inspectedWorkflow.row.child.code}</LtrText>
            </span>
            <span>{PARTICIPANT_STATUS_LABELS[inspectedWorkflow.row.child.status]}</span>
            <span>{RESEARCH_STATUS_LABELS[inspectedWorkflow.row.researchStatus]}</span>
            <span className="hidden h-3 w-px bg-line-strong sm:inline-block" aria-hidden="true" />
            {WORKFLOW_STAGES.map((stage) => (
              <span key={stage} className="inline-flex items-center gap-1">
                <StageMarker state={inspectedWorkflow.stages[stage]} className="size-3" />
                {WORKFLOW_STAGE_SHORT_LABELS[stage]}:{' '}
                {STAGE_STATE_DETAIL_LABELS[stage][inspectedWorkflow.stages[stage]]}
              </span>
            ))}
          </>
        ) : (
          <span className="text-ink-3">
            מעבר עם הסמן על עמודה מציג כאן את מצב הנבדק/ת. הקשה או לחיצה פותחות את הפרטים.
          </span>
        )}
      </div>

      <StageLegend className="mt-3" />
    </Card>
  );
}
