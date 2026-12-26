import { CircleCheck, CircleX, Clock, LoaderCircle, RotateCw, X } from 'lucide-react';
import type { BookUploadJob } from '../../hooks/bookUploadsContext';
import { useBookUploads } from '../../hooks/useBookUploads';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { Button } from '../ui/Button';
import { Meter } from '../ui/Meter';
import { bookJobText, percentOf } from './bookText';

function StatusIcon({ status }: { status: BookUploadJob['status'] }) {
  const common = { size: 16, 'aria-hidden': true } as const;
  if (status === 'waiting') return <Clock {...common} className="mt-0.5 shrink-0" />;
  if (status === 'done') return <CircleCheck {...common} className="mt-0.5 shrink-0 text-success" />;
  if (status === 'failed' || status === 'cancelled') {
    return <CircleX {...common} className="mt-0.5 shrink-0 text-danger" />;
  }
  return <LoaderCircle {...common} className="mt-0.5 shrink-0" />;
}

/** התקדמות ההעלאה של ספרים לענן. מוצגת בכל המסכים, כי ההעלאה נמשכת גם במעבר בין עמודים. */
export function BookUploadPanel() {
  const { jobs, isActive, cancel, retry, clearFinished } = useBookUploads();
  const { storage } = useResearchFiles();
  if (jobs.length === 0) return null;
  return (
    <section aria-label="העלאת ספרים לענן" className="mb-5 space-y-3 rounded-lg border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink">{isActive ? 'העלאת ספרים לענן מתבצעת' : 'העלאת הספרים לענן'}</h2>
          <p className="text-sm text-ink-2">
            {storage === 'memory'
              ? 'הדגמה: הקבצים נשמרים בזיכרון הדפדפן בלבד, ושום קובץ אינו נשלח.'
              : isActive
                ? 'אפשר לעבור בין עמודים. אין לסגור או לרענן את הדף עד הסיום.'
                : 'העלאה שנעצרה ממשיכה מהמקום שבו נעצרה, גם אחרי בחירה חוזרת של אותו קובץ.'}
          </p>
        </div>
        {isActive ? null : (
          <Button size="sm" onClick={clearFinished}>
            סגירה
          </Button>
        )}
      </div>
      <ul className="divide-y divide-line">
        {jobs.map((job) => {
          const open = job.status !== 'done' && job.status !== 'failed' && job.status !== 'cancelled';
          return (
            <li key={job.id} className="space-y-2 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-start gap-2 text-ink">
                  <StatusIcon status={job.status} />
                  <span className="min-w-0">
                    <span className="block font-medium">{job.title}</span>
                    <span role={open ? undefined : 'status'} className="block text-ink-2">
                      {bookJobText(job)}
                    </span>
                  </span>
                </span>
                {open ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<X size={15} aria-hidden="true" />}
                    aria-label={`ביטול ההעלאה: ${job.title}`}
                    onClick={() => {
                      cancel(job.id);
                    }}
                  >
                    ביטול
                  </Button>
                ) : job.status === 'done' ? null : (
                  <Button
                    size="sm"
                    icon={<RotateCw size={15} aria-hidden="true" />}
                    aria-label={`ניסיון חוזר: ${job.title}`}
                    onClick={() => {
                      retry(job.id);
                    }}
                  >
                    ניסיון חוזר
                  </Button>
                )}
              </div>
              {job.status === 'uploading' ? <Meter percent={percentOf(job.progress)} label={`התקדמות: ${job.title}`} /> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
