import { useState } from 'react';
import type { StageState, WorkflowStage } from '../../models';
import { WORKFLOW_STAGES } from '../../services/childWorkflow';
import { formatNumber, formatPercent, toPercentOrNull } from '../../utils/format';
import { STAGE_STATE_LABELS, WORKFLOW_STAGE_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StageLegend } from '../workflow/StageLegend';

const STATE_ORDER: readonly StageState[] = ['done', 'active', 'todo', 'issue', 'none'];

/** מילוי המקטעים. "טרם רלוונטי" מוצג כמקטע ריק עם מסגרת, כדי שלא ייראה כנתון. */
const SEGMENT_CLASSES: Record<StageState, string> = {
  done: 'bg-teal-600',
  active: 'bg-teal-300',
  todo: 'bg-warning',
  issue: 'bg-danger',
  none: 'bg-navy-100',
};

const VIEW_OPTIONS = [
  { value: 'chart', label: 'תרשים' },
  { value: 'table', label: 'טבלה' },
] as const;

interface WorkflowProgressCardProps {
  counts: Record<WorkflowStage, Record<StageState, number>>;
  childCount: number;
  className?: string;
}

/**
 * התקדמות הילדים בכל שלב בתהליך, כפסים מפולחים.
 * הפסים נמשכים מימין לשמאל, בהתאם לכיוון הקריאה; לכל תרשים יש תצוגת טבלה מקבילה.
 */
export function WorkflowProgressCard({
  counts,
  childCount,
  className,
}: WorkflowProgressCardProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart');

  return (
    <Card
      headingId="workflow-progress-heading"
      title="התקדמות לפי שלב"
      description={`מצב ${formatNumber(childCount)} הילדים הרשומים בכל אחד משלבי העבודה`}
      actions={
        <SegmentedControl
          label="אופן הצגת ההתקדמות"
          options={VIEW_OPTIONS}
          value={view}
          onChange={setView}
        />
      }
      {...(className ? { className } : {})}
    >
      {view === 'chart' ? (
        <>
          <ul className="space-y-4">
            {WORKFLOW_STAGES.map((stage) => {
              const row = counts[stage];
              const done = toPercentOrNull(row.done, childCount);
              return (
                <li key={stage}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[0.8125rem]">
                    <span className="font-medium text-ink">{WORKFLOW_STAGE_LABELS[stage]}</span>
                    <span className="text-ink-3 tabular-nums">
                      <span className="font-semibold text-ink">{formatPercent(done)}</span> הושלמו
                    </span>
                  </div>
                  <div
                    className="flex h-2.5 gap-0.5 overflow-hidden rounded-full"
                    role="img"
                    aria-label={`${WORKFLOW_STAGE_LABELS[stage]}: ${STATE_ORDER.map(
                      (state) => `${STAGE_STATE_LABELS[state]} ${formatNumber(row[state])}`,
                    ).join(', ')}`}
                  >
                    {STATE_ORDER.filter((state) => row[state] > 0).map((state) => (
                      <span
                        key={state}
                        title={`${STAGE_STATE_LABELS[state]}: ${formatNumber(row[state])}`}
                        className={`animate-grow-x h-full first:rounded-s-full last:rounded-e-full ${SEGMENT_CLASSES[state]}`}
                        style={{ flexGrow: row[state], flexBasis: 0 }}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          <StageLegend className="mt-5 border-t border-line pt-3.5" />
        </>
      ) : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full border-collapse text-[0.8125rem]">
            <thead>
              <tr className="border-b border-line-strong text-ink-2">
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  שלב
                </th>
                {STATE_ORDER.map((state) => (
                  <th
                    key={state}
                    scope="col"
                    className="px-2 py-2 text-end font-medium whitespace-nowrap"
                  >
                    {STAGE_STATE_LABELS[state]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {WORKFLOW_STAGES.map((stage) => (
                <tr key={stage}>
                  <th
                    scope="row"
                    className="py-2 pe-3 text-start font-medium whitespace-nowrap text-ink"
                  >
                    {WORKFLOW_STAGE_LABELS[stage]}
                  </th>
                  {STATE_ORDER.map((state) => (
                    <td key={state} className="px-2 py-2 text-end text-ink-2 tabular-nums">
                      {formatNumber(counts[stage][state])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
