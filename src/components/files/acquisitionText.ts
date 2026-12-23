import type { AcquisitionProblem, AcquisitionResult } from '../../services/recordingAcquisition';
import type { CheckFailure } from '../../hooks/dataAcquisitionContext';
import { formatCount } from '../../utils/format';
import {
  ARCHIVE_PROBLEM_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_SERVICE_REASON_MESSAGES,
  RESEARCH_FILE_FAILURE_LABELS,
  RESEARCH_FILE_KIND_LABELS,
} from '../../utils/labels';

function retryText(seconds: number | null): string {
  return seconds === null ? '' : ` Pupil Cloud ביקש להמתין ${formatCount(seconds, 'שנייה אחת', 'שניות')}.`;
}

export function checkFailureText({ failure, reason, retryAfterSeconds }: CheckFailure): string {
  return (reason === null ? PUPIL_CLOUD_FAILURE_MESSAGES[failure] : PUPIL_SERVICE_REASON_MESSAGES[reason]) + retryText(retryAfterSeconds);
}

export function acquisitionProblemText(problem: AcquisitionProblem): string {
  if (problem.source === 'cloud') return checkFailureText(problem);
  return problem.source === 'storage' ? RESEARCH_FILE_FAILURE_LABELS[problem.failure] : ARCHIVE_PROBLEM_LABELS[problem.reason];
}

const files = (count: number) => formatCount(count, 'קובץ אחד', 'קבצים');

/** סיכום של משיכה שהסתיימה, במשפט אחד או שניים. */
export function acquisitionResultText(result: AcquisitionResult): string {
  const kinds = (list: AcquisitionResult['notFound']) => list.map((kind) => RESEARCH_FILE_KIND_LABELS[kind]).join(', ');
  const parts: string[] = [];
  if (result.outcome === 'cancelled') parts.push(result.stored > 0 ? `בוטל לאחר שנשמרו ${files(result.stored)}.` : 'בוטל. דבר לא נשמר.');
  if (result.outcome === 'stored') parts.push(`נשמרו ${files(result.stored)}.`);
  if (result.outcome === 'partial') parts.push(`נשמרו ${files(result.stored)}, ו-${files(result.failed)} לא נשמרו.`);
  if (result.outcome === 'nothing_new') parts.push('אין קבצים חדשים לשמירה.');
  if (result.problem !== null) parts.push(acquisitionProblemText(result.problem));
  if (result.notFound.length > 0 && result.outcome !== 'failed') parts.push(`לא נמצאו בייצוא: ${kinds(result.notFound)}.`);
  if (result.empty.length > 0) parts.push(`ללא נתונים בייצוא: ${kinds(result.empty)}.`);
  return parts.join(' ');
}
