import { Info } from 'lucide-react';
import { useMemo } from 'react';
import { useCanEdit, useReviewerCode } from '../../hooks/useWorkspace';
import type { ExperimentalCondition, Recording, StudyDataset } from '../../models';
import { listChildObservations } from '../../services/h3Assessment';
import { canCorrectCoding } from '../../services/pageTurnCodingEditing';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';
import { ObservationDetails } from './ObservationDetails';
import { PageTurnObservationForm } from './PageTurnObservationForm';

interface PageTurnObservationPanelProps {
  dataset: StudyDataset;
  /** הקטע המוצג. הלוח מוצג רק כשהקטע סווג לתנאי הכתב המומצא. */
  recording: Recording;
  condition: ExperimentalCondition;
  /** זמן הנגן המושהה בשניות, כשהווידאו אושר כשייך לקטע. */
  playerTime: number | null;
  saveBlockedReason: string | null;
  onDirtyChange: (isDirty: boolean) => void;
}

/**
 * תצפית הדפדוף הראשון (H3) בתור הסיווג, לקטע שסווג לתנאי הכתב המומצא בלבד. מוצגות
 * כל התצפיות של התנאי, מכל הקטעים, לפי סדר הקטעים; לכל קטע נרשמת תצפית של הסוקר/ת
 * המחובר/ת, וניתן לתקן רק תצפית שלו/ה. הלוח אינו מכריע בין תצפיות.
 */
export function PageTurnObservationPanel({
  dataset,
  recording,
  condition,
  playerTime,
  saveBlockedReason,
  onDirtyChange,
}: PageTurnObservationPanelProps) {
  const canEdit = useCanEdit();
  const reviewer = useReviewerCode();
  const session = dataset.sessions.find((entry) => entry.id === condition.sessionId);
  const observations = useMemo(
    () =>
      session
        ? listChildObservations(dataset, session.childId).filter(
            (observation) => observation.condition.id === condition.id,
          )
        : [],
    [dataset, session, condition.id],
  );
  const own = observations.find(
    (observation) =>
      observation.coding.recordingId === recording.id &&
      canCorrectCoding(observation.coding, reviewer),
  );

  return (
    <section
      aria-labelledby={`h3-panel-${recording.id}`}
      className="space-y-4 rounded-lg border border-line bg-surface p-3 md:p-4"
    >
      <div>
        <h4 id={`h3-panel-${recording.id}`} className="text-[0.9375rem] font-semibold text-ink">
          תצפית הדפדוף הראשון בספר הכתב המומצא (H3)
        </h4>
        <p className="mt-1 flex items-start gap-2 text-sm text-ink-2">
          <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          <span>
            נרשמת הפעולה הראשונה עם הספר כפי שנראתה בקטע: לאיזה צד נע הגיליון מנקודת המבט של
            הילד/ה, האם הייתה עצמאית והאם תחילת ההצגה צולמה. התצפיות נשמרות לכל קטע בנפרד, וההכרעה
            איזו תצפית נכנסת לניתוח נעשית בלשונית "הכרעת H3".
          </span>
        </p>
      </div>

      {observations.length === 0 ? (
        <p className="text-sm text-ink-2">טרם נרשמה תצפית בתנאי זה.</p>
      ) : (
        <div>
          <p className="text-sm font-medium text-ink">
            {`תצפיות בתנאי זה (${formatNumber(observations.length)}), לפי סדר הקטעים`}
          </p>
          <ol className="mt-2 space-y-2">
            {observations.map((observation) => {
              const here = observation.coding.recordingId === recording.id;
              return (
                <li
                  key={observation.coding.id}
                  aria-current={here ? 'true' : undefined}
                  className={cn(
                    'rounded-md border p-3',
                    here ? 'border-accent bg-accent-soft' : 'border-line bg-surface-sunken',
                  )}
                >
                  <p className="mb-1.5 text-xs text-ink-2">
                    {here ? 'בקטע המוצג' : 'בקטע אחר של התנאי'}
                  </p>
                  <ObservationDetails
                    coding={observation.coding}
                    clipPosition={observation.clipPosition}
                    clipCount={observation.clipCount}
                  />
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {canEdit ? (
        <div className="border-t border-line pt-4">
          <h5 className="mb-3 text-sm font-semibold text-ink">
            {own ? 'תיקון התצפית שלך בקטע זה' : 'רישום תצפית בקטע זה'}
          </h5>
          <PageTurnObservationForm
            key={recording.id}
            dataset={dataset}
            condition={condition}
            fixedRecording={recording}
            coding={own?.coding ?? null}
            playerTime={playerTime}
            saveBlockedReason={saveBlockedReason}
            onDirtyChange={onDirtyChange}
          />
        </div>
      ) : null}
    </section>
  );
}
