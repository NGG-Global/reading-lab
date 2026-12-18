import { Check, TriangleAlert } from 'lucide-react';
import type { ResearchStatus } from '../../models';
import type { ParticipantTableRow } from '../../services/participantTable';
import { RESEARCH_STATUS_LABELS, RESEARCH_STATUS_REASON_LABELS } from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';

const ICON_SIZE = 12;

const RESEARCH_STATUS_TONES: Record<ResearchStatus, BadgeTone> = {
  archived: 'neutral',
  withdrawn: 'neutral',
  awaiting_session: 'pending',
  session_scheduled: 'info',
  needs_attention: 'danger',
  in_processing: 'info',
  data_complete: 'success',
};

/** תג הסטטוס המחקרי הכולל, עם הסיבות שהובילו אליו. */
export function ResearchStatusBadge({ row }: { row: ParticipantTableRow }) {
  const badge = (
    <Badge
      tone={RESEARCH_STATUS_TONES[row.researchStatus]}
      {...(row.researchStatus === 'needs_attention'
        ? { icon: <TriangleAlert size={ICON_SIZE} aria-hidden="true" /> }
        : row.researchStatus === 'data_complete'
          ? { icon: <Check size={ICON_SIZE} aria-hidden="true" /> }
          : {})}
    >
      {RESEARCH_STATUS_LABELS[row.researchStatus]}
    </Badge>
  );
  if (row.researchStatusReasons.length === 0) return badge;
  return (
    <Tooltip
      content={
        <span className="flex flex-col gap-0.5">
          {row.researchStatusReasons.map((reason) => (
            <span key={reason}>{RESEARCH_STATUS_REASON_LABELS[reason]}</span>
          ))}
        </span>
      }
    >
      {badge}
    </Tooltip>
  );
}
