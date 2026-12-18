import type { ParticipantStatus } from '../../models';
import type { BadgeTone } from '../ui/Badge';

/** גוון קבוע לכל מצב השתתפות, בכל המסכים. */
export const PARTICIPANT_STATUS_TONES: Record<ParticipantStatus, BadgeTone> = {
  registered: 'pending',
  active: 'info',
  completed: 'success',
  withdrawn: 'neutral',
};
