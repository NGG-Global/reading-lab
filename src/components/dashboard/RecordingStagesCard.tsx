import type { RecordingStage, RecordingStageCount } from '../../models';
import { cn } from '../../utils/cn';
import { formatNumber, formatPercent, toPercent } from '../../utils/format';
import { RECORDING_STAGE_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';

interface RecordingStagesCardProps {
  stages: readonly RecordingStageCount[];
  className?: string;
}

/** צבע כל שלב בצנרת ההקלטות – זהה למקרא המצבים בשאר המסכים. */
const STAGE_COLORS: Record<RecordingStage, string> = {
  pending_review: 'bg-warning',
  awaiting_mapping: 'bg-teal-200',
  mapping_in_progress: 'bg-teal-400',
  mapped: 'bg-teal-600',
  rejected: 'bg-danger',
};

/**
 * צנרת ההקלטות: פס מפולח אחד (מימין לשמאל) ורשימת השלבים עם ערכיהם,
 * המשמשת גם כתצוגה הטבלאית של אותם נתונים.
 */
export function RecordingStagesCard({ stages, className }: RecordingStagesCardProps) {
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);

  return (
    <Card
      headingId="recording-stages-heading"
      title="הקלטות לפי שלב עיבוד"
      description={`סך הכול ${formatNumber(total)} הקלטות מעקב עיניים`}
      {...(className ? { className } : {})}
    >
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-navy-100" aria-hidden="true">
        {stages
          .filter((stage) => stage.count > 0)
          .map(({ stage, count }) => (
            <span
              key={stage}
              title={`${RECORDING_STAGE_LABELS[stage]}: ${formatNumber(count)}`}
              className={cn('animate-grow-x h-full', STAGE_COLORS[stage])}
              style={{ flexGrow: count, flexBasis: 0 }}
            />
          ))}
      </div>
      <dl className="mt-4 divide-y divide-line">
        {stages.map(({ stage, count }) => (
          <div key={stage} className="flex items-center gap-3 py-2 text-[0.8125rem]">
            <span
              className={cn('size-2.5 shrink-0 rounded-xs', STAGE_COLORS[stage])}
              aria-hidden="true"
            />
            <dt className="flex-1 text-ink-2">{RECORDING_STAGE_LABELS[stage]}</dt>
            <dd className="w-10 text-end text-xs text-ink-3 tabular-nums">
              {formatPercent(toPercent(count, total))}
            </dd>
            <dd className="w-8 text-end font-semibold text-ink tabular-nums">
              {formatNumber(count)}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
