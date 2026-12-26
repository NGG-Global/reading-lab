import { useMemo } from 'react';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import type { StudyDataset } from '../../models';
import type { FixationObservation } from '../../services/fixationDataset';
import type { PupilGroupReport } from '../../services/gazeImport';
import { viewableImages } from '../../services/observationView';
import { replayRecordings } from '../../services/spreadReplay';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';
import { RecordingReplay } from './RecordingReplay';

/** מפתח ההקלטה מתחיל בספרות, ובתוך רשימה בעברית סדר התווים היה מתהפך. */
const ltr = (key: string | null) => (key === null ? null : `\u2066${key}\u2069`);

interface ReplayTabProps {
  dataset: StudyDataset;
  reports: readonly PupilGroupReport[];
  observations: readonly FixationObservation[];
}

/** הווידאו של הקלטה אחת, ולצדו הקיבועים והמבט על תמונת הספר באותו רגע. */
export function ReplayTab({ dataset, reports, observations }: ReplayTabProps) {
  const { replayRecordingId, setReplayRecordingId } = useEyeTracking();
  const recordings = useMemo(
    () => replayRecordings(observations, viewableImages(dataset, reports, observations)),
    [dataset, reports, observations],
  );
  const wanted = recordings.find((entry) => entry.recordingId === replayRecordingId);
  const chosen = wanted ?? recordings[0];
  const recording = dataset.recordings.find((entry) => entry.id === chosen?.recordingId);
  const isMissing = replayRecordingId !== null && wanted === undefined;
  return (
    <Card
      title="וידאו וספר"
      headingId="replay-heading"
      description="הקיבועים והמבט ש-Pupil Cloud מיפה לתמונת הספר, לפי הזמן בווידאו. תצוגה בלבד: דבר אינו נמדד או נשמר כאן."
    >
      {chosen === undefined || recording === undefined ? (
        <p className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm text-ink-2">
          אין הקלטה להצגה. קיבועים מצוירים על הספר רק אחרי שהתמונה של הייצוא שויכה והקואורדינטות שלו אומתו בעמוד
          ההכנה לניתוח.
        </p>
      ) : (
        <div className="space-y-4">
          {isMissing ? (
            <p role="status" className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm text-ink-2">
              להקלטה שנבחרה בעמוד ההקלטות אין בייצואים הפתוחים קיבועים עם מיקום מאומת. מוצגת הקלטה אחרת.
            </p>
          ) : null}
          <Field label="הקלטה לצפייה" className="w-full sm:w-72">
            {(control) => (
              <SelectInput
                {...control}
                value={chosen.recordingId}
                options={recordings.map((entry) => ({ value: entry.recordingId, label: ltr(entry.recordingKey) ?? 'הקלטה ללא סיווג' }))}
                onChange={setReplayRecordingId}
              />
            )}
          </Field>
          <RecordingReplay key={chosen.recordingId} replay={chosen} recording={recording} />
        </div>
      )}
    </Card>
  );
}
