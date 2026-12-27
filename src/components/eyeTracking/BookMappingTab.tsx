import { useMemo, useState } from 'react';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import type { StudyDataset } from '../../models';
import type { FixationObservation } from '../../services/fixationDataset';
import type { PupilGroupReport } from '../../services/gazeImport';
import { mappingRecordings } from '../../services/mappingRecordings';
import { viewableImages } from '../../services/observationView';
import { replayRecordings } from '../../services/spreadReplay';
import { editionsForRecording, listActiveEditions } from '../../services/stimulusLibrary';
import { editionTitle } from '../stimuli/stimulusText';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';
import { BookMappingPanel } from './BookMappingPanel';

/** בידוד כיוון: מפתח או קוד מהדורה שמתחיל בספרות אינו מתהפך בתוך רשימה בעברית. */
const isolate = (text: string) => `\u2068${text}\u2069`;

interface BookMappingTabProps {
  dataset: StudyDataset;
  reports: readonly PupilGroupReport[];
  observations: readonly FixationObservation[];
}

/** מיפוי ניסיוני של המבט לתמונות הספר מתוך הווידאו, בלי enrichment (שלב 20A). */
export function BookMappingTab({ dataset, reports, observations }: BookMappingTabProps) {
  const { replayRecordingId, setReplayRecordingId } = useEyeTracking();
  const [editionId, setEditionId] = useState<string | null>(null);
  const recordings = useMemo(() => mappingRecordings(dataset), [dataset]);
  const replays = useMemo(
    () => replayRecordings(observations, viewableImages(dataset, reports, observations)),
    [dataset, reports, observations],
  );
  const editions = listActiveEditions(dataset);
  const chosen = recordings.find((entry) => entry.recording.id === replayRecordingId) ?? recordings[0];
  const { matching, preselected } =
    chosen === undefined ? { matching: [], preselected: null } : editionsForRecording(dataset, chosen.recording);
  const edition = editions.find((entry) => entry.id === (editionId ?? preselected?.id)) ?? null;
  return (
    <Card
      title="מיפוי ניסיוני"
      headingId="mapping-heading"
      description="המערכת מזהה את תמונת הספר בתוך הווידאו ומחשבת את מקום המבט עליה, בלי enrichment ב-Pupil Cloud. החישוב נעשה בדפדפן."
    >
      <div className="space-y-4">
        <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
          לתצוגה ולהשוואה בלבד. הדיוק טרם נבדק על הקלטה אמיתית, ולכן התוצאות אינן נשמרות, אינן נכנסות לניתוח ואינן מיוצאות.
        </p>
        {chosen === undefined ? (
          <p className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-sm text-ink-2">
            אין הקלטה שמקושרת ל-Pupil Cloud. קישור הקלטות נעשה בעמוד האינטגרציות.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="הקלטה למיפוי" className="w-full sm:w-80">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={chosen.recording.id}
                    options={recordings.map(({ recording, name, recordedAt }) => ({
                      value: recording.id,
                      label: recordedAt === null ? isolate(name) : `${isolate(name)} · ${isolate(recordedAt)}`,
                    }))}
                    onChange={(id) => {
                      setReplayRecordingId(id);
                      setEditionId(null);
                    }}
                  />
                )}
              </Field>
              <Field label="הספר שבהקלטה" className="w-full sm:w-96">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={edition?.id ?? ''}
                    options={[
                      { value: '', label: 'בחירת ספר' },
                      ...editions.map((entry) => ({ value: entry.id, label: editionTitle(entry, dataset.stories) })),
                    ]}
                    onChange={setEditionId}
                  />
                )}
              </Field>
            </div>
            {edition !== null && matching.length > 0 && !matching.includes(edition) ? (
              <p role="status" className="text-sm text-warning-ink">
                ההקלטה מסווגת לספר או לשפה אחרים.
              </p>
            ) : null}
            <BookMappingPanel
              key={`${chosen.recording.id}:${edition?.id ?? ''}`}
              dataset={dataset}
              recording={chosen.recording}
              participantCode={chosen.participantCode}
              edition={edition}
              replay={replays.find((entry) => entry.recordingId === chosen.recording.id) ?? null}
            />
          </>
        )}
      </div>
    </Card>
  );
}
