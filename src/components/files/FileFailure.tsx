import { TriangleAlert } from 'lucide-react';
import type { ResearchFileFailure } from '../../models';
import { RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';

/** הודעה על פעולה שנכשלה במאגר הקבצים, לפי קוד בלבד. */
export function FileFailure({ failure }: { failure: ResearchFileFailure | null }) {
  if (failure === null) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger-ink"
    >
      <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{RESEARCH_FILE_FAILURE_LABELS[failure]}</span>
    </p>
  );
}
