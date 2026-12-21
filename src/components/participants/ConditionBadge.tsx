import { TriangleAlert } from 'lucide-react';
import type { Session, Story } from '../../models';
import type { ConditionSlot } from '../../services/sessionConditions';
import { formatNumber } from '../../utils/format';
import { INTERRUPTION_REASON_LABELS, PRINTED_LANGUAGE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';
import { ParticipationBadge } from './ParticipationBadge';

const ICON_SIZE = 12;

function getStoryTitle(stories: readonly Story[], storyId: string | null): string | null {
  if (storyId === null) return null;
  return stories.find((story) => story.id === storyId)?.titleHe ?? storyId;
}

interface ConditionBadgeProps {
  slot: ConditionSlot;
  session: Session;
  isRecordingMissing: boolean;
  stories: readonly Story[];
}

/** תג מצב של תנאי ניסוי בטבלה, עם הסבר מפורט הנפתח בריחוף, במיקוד או בהקשה. */
export function ConditionBadge({
  slot,
  session,
  isRecordingMissing,
  stories,
}: ConditionBadgeProps) {
  const { condition } = slot;

  // רשומה ישנה של מפגש מתוכנן או מבוטל: זימון מפגשים אינו חלק מהמערכת.
  if (session.status !== 'completed') {
    return (
      <Tooltip content="רשומה ישנה שאינה מסומנת כניסוי שהתקיים. אפשר לעדכן אותה בלשונית מהלך הניסוי.">
        <Badge>לא התקיים</Badge>
      </Tooltip>
    );
  }
  if (!condition) {
    return (
      <Tooltip content="לא נמצאה רשומה לתנאי זה במפגש.">
        <Badge tone="warning" icon={<TriangleAlert size={ICON_SIZE} aria-hidden="true" />}>
          חסרה רשומה
        </Badge>
      </Tooltip>
    );
  }

  const details: string[] = [];
  const story = getStoryTitle(stories, condition.storyId);
  if (story) details.push(`ספר: ${story}`);
  if (condition.printedLanguage) {
    details.push(`שפת ההדפסה: ${PRINTED_LANGUAGE_LABELS[condition.printedLanguage]}`);
  }
  if (condition.presentationOrder !== null) {
    details.push(`מקום בסדר ההצגה: ${formatNumber(condition.presentationOrder)}`);
  }
  if (condition.spreadsPresented !== null) {
    details.push(`כפולות שהוצגו: ${formatNumber(condition.spreadsPresented)}`);
  }
  if (condition.interruptionReason) {
    details.push(`סיבת ההפסקה: ${INTERRUPTION_REASON_LABELS[condition.interruptionReason]}`);
  }
  details.push(
    slot.recordings.length === 0
      ? 'אין הפניות להקלטה'
      : `הפניות להקלטה: ${formatNumber(slot.recordings.length)}`,
  );

  return (
    <Tooltip
      content={
        <span className="flex flex-col gap-0.5">
          {details.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      }
    >
      <span className="inline-flex flex-wrap items-center gap-1">
        <ParticipationBadge status={condition.participation} />
        {isRecordingMissing ? (
          <Badge tone="warning" icon={<TriangleAlert size={ICON_SIZE} aria-hidden="true" />}>
            חסרה הקלטה
          </Badge>
        ) : null}
      </span>
    </Tooltip>
  );
}
