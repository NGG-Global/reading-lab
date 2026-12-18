import { Check, CircleDashed, CircleHelp, Minus } from 'lucide-react';
import type { ParticipationStatus } from '../../models';
import { Badge, type BadgeTone } from '../ui/Badge';

const PARTICIPATION_BADGES: Record<
  ParticipationStatus,
  { label: string; tone: BadgeTone; icon: typeof Check }
> = {
  full: { label: 'הושלם', tone: 'success', icon: Check },
  partial: { label: 'חלקי', tone: 'warning', icon: CircleDashed },
  none: { label: 'לא הוצג', tone: 'neutral', icon: Minus },
  unknown: { label: 'לא ידוע', tone: 'neutral', icon: CircleHelp },
};

/** תג מידת השתתפות. הסטטוס מוצג בטקסט ובסמל, לא בצבע בלבד. */
export function ParticipationBadge({ status }: { status: ParticipationStatus }) {
  const { label, tone, icon: Icon } = PARTICIPATION_BADGES[status];
  return (
    <Badge tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
      {label}
    </Badge>
  );
}
