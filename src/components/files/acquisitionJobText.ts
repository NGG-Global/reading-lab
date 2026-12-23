import type { AcquisitionJob } from '../../hooks/dataAcquisitionContext';
import { formatFileSize } from '../../utils/format';
import { acquisitionResultText } from './acquisitionText';

export function jobStatusText(job: AcquisitionJob): string {
  if (job.status === 'waiting') return 'ממתינה בתור';
  if (job.status === 'running') {
    if (job.phase === 'storing') return 'הקבצים שנבחרו נשמרים במאגר';
    if (job.phase === 'reading') return 'הארכיון נבדק בדפדפן';
    return `מורידה: ${formatFileSize(job.receivedBytes)}${job.totalBytes === null ? '' : ` מתוך ${formatFileSize(job.totalBytes)}`}`;
  }
  const text = job.result === null ? 'ההקלטה אינה מופיעה עוד במחקר.' : acquisitionResultText(job.result);
  return job.historyFailed ? `${text} הרישום ביומן המשיכות נכשל; הקבצים שנשמרו אינם מושפעים.` : text;
}

/** ניסיון חוזר מדלג על מה שכבר נשמר. */
export function canRetryJob(job: AcquisitionJob): boolean {
  const outcome = job.result?.outcome;
  return job.status === 'finished' && (outcome === 'failed' || outcome === 'partial' || outcome === 'cancelled');
}
