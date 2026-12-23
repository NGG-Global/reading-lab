import { CircleCheck, CircleX, Clock, LoaderCircle, Play, RotateCw, X } from 'lucide-react';
import { useDataAcquisition, type AcquisitionJob } from '../../hooks/dataAcquisitionContext';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { canRetryJob, jobStatusText } from './acquisitionJobText';

function JobIcon({ job }: { job: AcquisitionJob }) {
  const common = { size: 16, 'aria-hidden': true } as const;
  if (job.status === 'waiting') return <Clock {...common} className="mt-0.5 shrink-0 text-ink-2" />;
  if (job.status === 'running') return <LoaderCircle {...common} className="mt-0.5 shrink-0 text-ink-2" />;
  return job.result?.outcome === 'stored' || job.result?.outcome === 'nothing_new' ? (
    <CircleCheck {...common} className="mt-0.5 shrink-0 text-success" />
  ) : (
    <CircleX {...common} className="mt-0.5 shrink-0 text-danger" />
  );
}

/** מה שפעיל או דורש טיפול מוצג ראשון, כדי שלא ייעלם מתחת להקלטות שהסתיימו. */
function rankOf(job: AcquisitionJob): number {
  if (job.status === 'running') return 0;
  if (job.status === 'waiting') return 2;
  return canRetryJob(job) ? 1 : 3;
}

/** תור המשיכה מ-Pupil Cloud. מוצג בכל העמודים, משום שהמשיכה נמשכת גם במעבר ביניהם. */
export function AcquisitionQueuePanel() {
  const { jobs, isRunning, isPaused, cancel, cancelAll, retry, resume, clearFinished } = useDataAcquisition();
  if (jobs.length === 0) return null;
  const finished = jobs.filter((job) => job.status === 'finished').length;
  return (
    <section aria-label="משיכת נתונים מ-Pupil Cloud" className="mb-5 space-y-3 rounded-lg border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            {isRunning ? 'משיכת נתונים מתבצעת' : isPaused ? 'המשיכה נעצרה' : 'משיכת הנתונים הסתיימה'}
          </h2>
          <p role="status" className="text-sm text-ink-2">
            {`${formatNumber(finished)} מתוך ${formatNumber(jobs.length)} הקלטות טופלו.`}
            {isPaused ? ' התקלה האחרונה עלולה לחזור גם בהקלטה הבאה, ולכן ההמשך הוא רק לפי בקשה.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isPaused ? (
            <Button size="sm" variant="primary" icon={<Play size={15} aria-hidden="true" />} onClick={resume}>
              המשך המשיכה
            </Button>
          ) : null}
          {isRunning || isPaused ? (
            <Button size="sm" icon={<X size={15} aria-hidden="true" />} onClick={cancelAll}>
              ביטול הכול
            </Button>
          ) : (
            <Button size="sm" onClick={clearFinished}>
              סגירה
            </Button>
          )}
        </div>
      </div>
      <ul className="scroll-thin relative max-h-60 divide-y divide-line overflow-y-auto">
        {[...jobs].sort((a, b) => rankOf(a) - rankOf(b)).map((job) => (
          <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="flex min-w-0 flex-1 items-start gap-2 text-ink">
              <JobIcon job={job} />
              <span className="min-w-0">
                <LtrText mono className="font-medium">
                  {job.recordingId}
                </LtrText>
                <span className="block text-ink-2">{jobStatusText(job)}</span>
              </span>
            </span>
            {job.status !== 'finished' ? (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`ביטול המשיכה של ${job.recordingId}`}
                onClick={() => {
                  cancel(job.id);
                }}
              >
                ביטול
              </Button>
            ) : canRetryJob(job) ? (
              <Button
                size="sm"
                icon={<RotateCw size={15} aria-hidden="true" />}
                aria-label={`ניסיון חוזר: ${job.recordingId}`}
                onClick={() => {
                  retry(job.id);
                }}
              >
                ניסיון חוזר
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
