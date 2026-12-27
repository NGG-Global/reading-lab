import { useEffect, useRef, useState } from 'react';
import { useSceneStart } from '../../hooks/useSceneStart';
import type { Recording, ReferenceImage } from '../../models';
import type { BookMappingSession } from '../../services/bookMappingSession';
import { compareWithPupil, sampleFixations, summarizeCheck, type CheckedFixation } from '../../services/mappingCheck';
import type { SceneGazeTrack } from '../../services/sceneGaze';
import type { ReplayRecording } from '../../services/spreadReplay';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';

interface MappingCheckProps {
  session: BookMappingSession;
  track: SceneGazeTrack | null;
  replay: ReplayRecording | null;
  recording: Recording;
  images: readonly ReferenceImage[];
  onBusyChange: (isBusy: boolean) => void;
}

const share = (value: number | null) => (value === null ? '–' : `${(value * 100).toFixed(1)}%`);

/** בודק מדגם של קיבועים לאורך ההקלטה, ומשווה למיפוי של Pupil Cloud אם הוא פתוח. */
export function MappingCheck({ session, track, replay, recording, images, onBusyChange }: MappingCheckProps) {
  const [checked, setChecked] = useState<CheckedFixation[]>([]);
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'stopped' | 'failed'>('idle');
  const [total, setTotal] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const { timestamps } = useSceneStart(recording, true);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  if (track === null) return null;

  const run = async () => {
    const current = new AbortController();
    controller.current = current;
    const sample = sampleFixations(track);
    setTotal(sample.length);
    setChecked([]);
    setStatus('running');
    onBusyChange(true);
    const results: CheckedFixation[] = [];
    try {
      for (const fixation of sample) {
        const mapping = await session.mapAt(fixation.seconds, [fixation.at], current.signal);
        current.signal.throwIfAborted();
        results.push({ ...fixation, mapping });
        setChecked([...results]);
      }
      setStatus('done');
    } catch {
      setStatus(current.signal.aborted ? 'stopped' : 'failed');
    }
    onBusyChange(false);
  };

  const summary = summarizeCheck(checked);
  const comparison =
    replay === null || timestamps === null || checked.length === 0 ? null : compareWithPupil(checked, replay, timestamps.firstNs, images);
  const rows: [string, number][] = [
    ['קיבלו מקום על תמונת ספר', summary.mapped],
    ['מחוץ לתמונה שזוהתה', summary.offPage],
    ['אין די פרטים סביב הקיבוע', summary.unsupported],
    ['לא זוהתה תמונה', summary.notFound],
    ['זיהוי שאינו חד-משמעי', summary.ambiguous],
  ];
  return (
    <section aria-label="בדיקת המיפוי" className="space-y-3 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-3">
        {status === 'running' ? (
          <Button
            size="sm"
            onClick={() => {
              controller.current?.abort();
            }}
          >
            עצירה
          </Button>
        ) : (
          <Button size="sm" onClick={() => void run()}>
            {status === 'idle' ? 'בדיקת מדגם מההקלטה' : 'בדיקה חוזרת'}
          </Button>
        )}
        <p role="status" className="text-sm text-ink-2">
          {status === 'idle'
            ? 'עד 40 קיבועים לאורך ההקלטה.'
            : `נבדקו ${formatNumber(checked.length)} מתוך ${formatNumber(total)} קיבועים${status === 'stopped' ? ', והבדיקה נעצרה' : status === 'failed' ? ', והבדיקה נכשלה' : ''}.`}
        </p>
      </div>
      {checked.length === 0 ? null : (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink-2">{label}</dt>
              <dd className="text-end font-medium">{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {checked.length === 0 ? null : comparison === null ? (
        <p className="text-sm text-ink-2">
          להשוואה מול Pupil Cloud יש לפתוח למעלה ייצוא מיפוי של אותה הקלטה, עם קואורדינטות מאומתות.
        </p>
      ) : (
        <div className="space-y-1 border-t border-line pt-3 text-sm" data-testid="pupil-comparison">
          <h3 className="font-semibold">השוואה למיפוי של Pupil Cloud</h3>
          <p>
            {formatNumber(comparison.compared)} קיבועים הושוו. מרחק חציוני <LtrText>{share(comparison.medianShare)}</LtrText> מרוחב
            התמונה; 90% מהקיבועים קרובים מ-<LtrText>{share(comparison.p90Share)}</LtrText>.
          </p>
          <p className="text-ink-2">
            תמונה אחרת: {formatNumber(comparison.otherImage)} · רק ל-Pupil Cloud יש מקום: {formatNumber(comparison.onlyPupil)}
          </p>
          <p className="text-xs text-ink-2">המיפוי של Pupil Cloud הוא נקודת השוואה, ולא בהכרח המקום הנכון.</p>
        </div>
      )}
    </section>
  );
}
