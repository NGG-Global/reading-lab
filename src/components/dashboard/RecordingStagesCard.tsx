import type { RecordingStage, RecordingStageCount } from '../../models';
import { cn } from '../../utils/cn';
import { formatNumber, formatPercent, toPercentOrNull } from '../../utils/format';
import { RECORDING_STAGE_LABELS } from '../../utils/labels';
import { Card } from '../ui/Card';

/** שלבי הליבה מוצגים תמיד; שלבים חריגים מוצגים רק כאשר יש בהם הקלטות. */
const CORE_STAGES: ReadonlySet<RecordingStage> = new Set<RecordingStage>([
  'pending_review',
  'awaiting_mapping',
  'mapping_in_progress',
  'mapped',
]);

interface RecordingStagesCardProps {
  stages: readonly RecordingStageCount[];
  className?: string;
}

/**
 * צבע כל שלב בצנרת ההקלטות – זהה למקרא המצבים בשאר המסכים:
 * טורקיז להתקדמות, כתום לעבודה שממתינה לצוות, אדום לבעיה הדורשת החלטה.
 */
const STAGE_COLORS: Record<RecordingStage, string> = {
  unavailable: 'bg-danger',
  pending_review: 'bg-warning',
  requires_review: 'bg-warning/60',
  awaiting_mapping: 'bg-teal-200',
  mapping_in_progress: 'bg-teal-400',
  mapped: 'bg-teal-600',
  mapping_failed: 'bg-danger/70',
  mapping_not_applicable: 'bg-navy-300',
  unusable: 'bg-navy-500',
};

/**
 * צנרת ההקלטות: פס מפולח אחד (מימין לשמאל) ורשימת השלבים עם ערכיהם,
 * המשמשת גם כתצוגה הטבלאית של אותם נתונים.
 */
export function RecordingStagesCard({ stages, className }: RecordingStagesCardProps) {
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);
  const visibleStages = stages.filter(({ stage, count }) => count > 0 || CORE_STAGES.has(stage));

  return (
    <Card
      headingId="recording-stages-heading"
      title="הקלטות לפי שלב עיבוד"
      description={`סך הכול ${formatNumber(total)} קובצי הקלטה`}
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
        {visibleStages.map(({ stage, count }) => (
          <div key={stage} className="flex items-center gap-3 py-2 text-[0.8125rem]">
            <span
              className={cn('size-2.5 shrink-0 rounded-xs', STAGE_COLORS[stage])}
              aria-hidden="true"
            />
            <dt className="flex-1 text-ink-2">{RECORDING_STAGE_LABELS[stage]}</dt>
            <dd className="w-10 text-end text-xs text-ink-3 tabular-nums">
              {formatPercent(toPercentOrNull(count, total))}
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
