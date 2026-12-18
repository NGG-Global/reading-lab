import type { ParticipantStatus } from '../../models';
import { PARTICIPANT_STATUS_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { PARTICIPANT_STATUS_TONES } from './statusTones';

export function ParticipantStatusBadge({ status }: { status: ParticipantStatus }) {
  return (
    <Badge tone={PARTICIPANT_STATUS_TONES[status]} dot>
      {PARTICIPANT_STATUS_LABELS[status]}
    </Badge>
  );
}
