import type { RecordingStage, RecordingStageCount } from '../../models';
import { formatNumber } from '../../utils/format';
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
 * התפלגות ההקלטות לפי שלב העיבוד.
 * העמודות נמשכות מימין לשמאל, בהתאם לכיוון הקריאה, והערך מוצג בקצה כל עמודה.
 */
export function RecordingStagesCard({ stages, className }: RecordingStagesCardProps) {
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);
  const max = Math.max(1, ...stages.map((stage) => stage.count));
  const visibleStages = stages.filter(({ stage, count }) => count > 0 || CORE_STAGES.has(stage));

  return (
    <Card
      headingId="recording-stages-heading"
      title="הקלטות לפי שלב עיבוד"
      description={`סך הכול ${formatNumber(total)} קובצי הקלטה`}
      {...(className ? { className } : {})}
    >
      <ul className="space-y-3.5">
        {visibleStages.map(({ stage, count }) => (
          <li key={stage}>
            <p className="text-sm text-slate-700">{RECORDING_STAGE_LABELS[stage]}</p>
            <div className="mt-1 flex items-center gap-2">
              <div
                aria-hidden="true"
                className="h-3 rounded-e bg-teal-700"
                style={{ width: `calc((100% - 2.5rem) * ${count / max})` }}
              />
              <span className="text-sm font-semibold text-navy-900 tabular-nums">
                {formatNumber(count)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
