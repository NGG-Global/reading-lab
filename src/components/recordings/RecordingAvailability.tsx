import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleMinus, CircleX, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { Recording, StudyDataset } from '../../models';
import { assessRecordingAvailability, type AvailabilityStatus } from '../../services/recordingAvailability';
import { cn } from '../../utils/cn';
import { AVAILABILITY_ITEM_LABELS, AVAILABILITY_REASON_LABELS, AVAILABILITY_STATUS_LABELS } from '../../utils/labels';

/** לכל מצב סמל בצורה שונה, כך שהוא אינו נבדל בצבע בלבד. */
const STATUS_MARKS: Record<AvailabilityStatus, { icon: LucideIcon; className: string }> = {
  available: { icon: CircleCheck, className: 'text-success-ink' },
  missing: { icon: CircleX, className: 'text-warning-ink' },
  unknown: { icon: CircleHelp, className: 'text-ink-2' },
  not_checked: { icon: CircleDashed, className: 'text-pending-ink' },
  invalid: { icon: CircleAlert, className: 'text-danger-ink' },
  not_applicable: { icon: CircleMinus, className: 'text-ink-3' },
};

/** זמינות הנתונים של הקלטה: עשרה פריטים נפרדים, כל אחד עם מצב והסבר. */
export function RecordingAvailability({ dataset, recording }: { dataset: StudyDataset; recording: Recording }) {
  const { snapshot } = useResearchFiles();
  const canSeeRawFiles = useCanSeeRawFiles();
  const items = useMemo(
    () => assessRecordingAvailability(dataset, recording, { snapshot, canSeeRawFiles }),
    [dataset, recording, snapshot, canSeeRawFiles],
  );
  return (
    <ul aria-label={`זמינות הנתונים של ${recording.id}`} className="divide-y divide-line rounded-md border border-line">
      {items.map((item) => {
        const { icon: Icon, className } = STATUS_MARKS[item.status];
        return (
          <li key={item.key} className="grid gap-x-3 gap-y-0.5 px-3 py-2 text-sm sm:grid-cols-[1fr_auto]">
            <span className="min-w-0">
              <span className="block font-medium text-ink">{AVAILABILITY_ITEM_LABELS[item.key]}</span>
              <span className="block text-xs text-ink-2">{AVAILABILITY_REASON_LABELS[item.reason]}</span>
            </span>
            <span className={cn('inline-flex items-center gap-1.5 font-medium whitespace-nowrap', className)}>
              <Icon size={16} className="shrink-0" aria-hidden="true" />
              {AVAILABILITY_STATUS_LABELS[item.status]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
