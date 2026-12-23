import { CircleCheck, CircleX, Clock, LoaderCircle, RotateCw, X } from 'lucide-react';
import type { UploadJob } from '../../hooks/researchFilesContext';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { formatCount, formatFileSize, formatNumber } from '../../utils/format';
import { RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Meter } from '../ui/Meter';

function statusText(job: UploadJob): string {
  switch (job.status) {
    case 'waiting':
      return 'ממתין';
    case 'uploading':
      return `נשלחו ${formatFileSize(job.sentBytes)} מתוך ${formatFileSize(job.byteSize)}`;
    case 'done':
      return job.alreadyStored ? 'כבר היה שמור; לא הועלה שוב' : 'נשמר';
    case 'cancelled':
      return 'בוטל. הקובץ לא נשמר';
    case 'failed':
      return `לא נשמר. ${RESEARCH_FILE_FAILURE_LABELS[job.failure ?? 'failed']}`;
  }
}

function StatusIcon({ job }: { job: UploadJob }) {
  const common = { size: 16, className: 'mt-0.5 shrink-0', 'aria-hidden': true } as const;
  switch (job.status) {
    case 'waiting':
      return <Clock {...common} />;
    case 'uploading':
      return <LoaderCircle {...common} />;
    case 'done':
      return <CircleCheck {...common} className="mt-0.5 shrink-0 text-success" />;
    default:
      return <CircleX {...common} className="mt-0.5 shrink-0 text-danger" />;
  }
}

/**
 * תור ההעלאה למאגר הקבצים. הוא מוצג מעל תוכן העמוד בכל המסכים, משום שההעלאה נמשכת גם
 * במעבר בין עמודים. שמות הקבצים אינם מוצגים כאן ואינם נשלחים.
 */
export function UploadQueuePanel() {
  const { uploads, isUploading, storage, cancelUpload, retryUpload, clearFinishedUploads } = useResearchFiles();
  if (uploads.length === 0) return null;
  const done = uploads.filter((job) => job.status === 'done').length;
  const problems = uploads.filter((job) => job.status === 'failed' || job.status === 'cancelled').length;
  const total = uploads.reduce((sum, job) => sum + job.byteSize, 0);
  const sent = uploads.reduce((sum, job) => sum + (job.status === 'done' ? job.byteSize : job.sentBytes), 0);
  // קבצים שהסתיימו מסוכמים בשורה אחת; מוצגים בנפרד רק קבצים פתוחים או כאלה שלא נשמרו.
  const shown = uploads.filter((job) => job.status !== 'done');
  return (
    <section aria-label="העלאת קבצים" className="mb-5 space-y-3 rounded-lg border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            {isUploading ? 'שמירת קבצים מתבצעת' : problems > 0 ? 'חלק מהקבצים לא נשמרו' : 'שמירת הקבצים הסתיימה'}
          </h2>
          <p role="status" className="text-sm text-ink-2">
            {`${formatNumber(done)} מתוך ${formatCount(uploads.length, 'קובץ אחד', 'קבצים')} נשמרו`}
            {storage === 'memory' ? ' · הדגמה: בזיכרון הדפדפן בלבד, שום קובץ אינו נשלח' : ''}
          </p>
        </div>
        {isUploading ? null : (
          <Button size="sm" onClick={clearFinishedUploads}>
            סגירה
          </Button>
        )}
      </div>
      <Meter percent={total === 0 ? 0 : (sent / total) * 100} label="התקדמות השמירה" />
      {shown.length > 0 ? (
        <ul className="scroll-thin relative max-h-60 divide-y divide-line overflow-y-auto">
          {shown.map((job) => (
            <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="flex min-w-0 flex-1 items-start gap-2 text-ink">
                <StatusIcon job={job} />
                <span className="min-w-0">
                  <span className="block font-medium">{job.label}</span>
                  <span className="block text-ink-2">{statusText(job)}</span>
                </span>
              </span>
              {job.status === 'waiting' || job.status === 'uploading' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<X size={15} aria-hidden="true" />}
                  aria-label={`ביטול השמירה: ${job.label}`}
                  onClick={() => {
                    cancelUpload(job.id);
                  }}
                >
                  ביטול
                </Button>
              ) : (
                <Button
                  size="sm"
                  icon={<RotateCw size={15} aria-hidden="true" />}
                  aria-label={`ניסיון חוזר: ${job.label}`}
                  onClick={() => {
                    retryUpload(job.id);
                  }}
                >
                  ניסיון חוזר
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
