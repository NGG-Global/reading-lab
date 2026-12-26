import type { BookUploadFailure, BookUploadJob } from '../../hooks/bookUploadsContext';
import type { ArchivePurityIssue, BookCloudStatus, BookPackageSource } from '../../models';
import type { AoiProgress } from '../../services/bookLibrary';
import type { BookUploadProgress, OriginalOutcome } from '../../services/bookPackageStore';
import { formatFileSize, formatNumber } from '../../utils/format';
import { REFERENCE_IMAGE_KIND_LABELS, RESEARCH_FILE_FAILURE_LABELS, SAVE_FAILURE_MESSAGES } from '../../utils/labels';
import type { BadgeTone } from '../ui/Badge';

/* הטקסטים של ספריית הספרים בענן (שלב 19A). */

export const BOOK_CLOUD_STATUS_LABELS: Record<BookCloudStatus, string> = {
  unknown: 'מצב הענן אינו ידוע',
  stored: 'שמור בענן',
  partial: 'שמור חלקית',
  not_stored: 'טרם הועלה',
  pending_verification: 'ממתין לאימות',
  uploading: 'העלאה בתהליך',
  error: 'שגיאה בהעלאה',
  needs_files: 'נדרשת השלמת קבצים',
};

export const BOOK_CLOUD_STATUS_TONES: Record<BookCloudStatus, BadgeTone> = {
  unknown: 'neutral',
  stored: 'success',
  partial: 'warning',
  not_stored: 'neutral',
  pending_verification: 'pending',
  uploading: 'info',
  error: 'danger',
  needs_files: 'warning',
};

export const AOI_PROGRESS_LABELS: Record<AoiProgress, string> = {
  none: 'אין AOI מאושר',
  partial: 'AOI מאושר בחלק מהכפולות',
  complete: 'AOI מאושר בכל הכפולות',
};

export const ARCHIVE_PURITY_LABELS: Record<ArchivePurityIssue, string> = {
  extra_files: 'יש בקובץ קבצים שאינם תמונות של הספר, ותוכנם לא נבדק',
  invalid_preview: 'תמונת התצוגה המקדימה אינה JPEG תקין ושלם',
  archive_comment: 'לקובץ מצורפת הערת ארכיון',
  hidden_data: 'יש בקובץ נתונים שאינם שייכים לאף רשומה',
  entry_metadata: 'לרשומות בקובץ מצורפים שדות או הערות שאינם מוכרים',
  index_columns: 'באינדקס יש עמודות שאינן מוכרות, או שורות פגומות',
};

export const BOOK_SOURCE_LABELS: Record<BookPackageSource, string> = {
  single_zip: 'קובץ ZIP',
  complementary_zips: 'קובצי ZIP משלימים',
  folder: 'תיקייה',
};

export function bookUploadFailureText(failure: BookUploadFailure): string {
  switch (failure.kind) {
    case 'files':
      return RESEARCH_FILE_FAILURE_LABELS[failure.reason];
    case 'library':
      return SAVE_FAILURE_MESSAGES[failure.reason];
    case 'package_changed':
      return 'הקובץ השתנה מאז הבדיקה, או שאינו תקין עוד. יש לבחור אותו שוב.';
    case 'edition_differs':
      return 'המהדורה בספרייה שונה מהספר שנבחר. התמונות הקיימות לא שונו. יש לבחור את הספר שוב ולאשר במפורש גרסה חדשה.';
  }
}

export function currentItemText(progress: BookUploadProgress): string {
  const { current } = progress;
  if (current === null) return 'מאמת את החבילה';
  if (current.kind === 'image') {
    return `${REFERENCE_IMAGE_KIND_LABELS[current.image.kind]}, מקום ${formatNumber(current.image.sequence)} ברצף`;
  }
  return `קובץ מקורי ${formatNumber(current.archive)}, חלק ${formatNumber(current.part)} מתוך ${formatNumber(current.count)}`;
}

export function percentOf(progress: BookUploadProgress | null): number {
  if (progress === null) return 0;
  return progress.totalBytes === 0 ? 100 : (progress.sentBytes / progress.totalBytes) * 100;
}

const ORIGINAL_TEXT: Record<OriginalOutcome, string> = {
  not_requested: '',
  stored: ' גם קובץ ה-ZIP המקורי שמור.',
  different: ' קובץ ה-ZIP המקורי לא נשמר, כי לחבילה כבר רשום מקור אחר עם אותן תמונות.',
  not_available: ' קובץ ה-ZIP המקורי לא נשמר, כי מיגרציה 0019 טרם הורצה.',
};

export function bookJobText(job: BookUploadJob): string {
  switch (job.status) {
    case 'waiting':
      return 'ממתין לתור';
    case 'checking':
      return 'קורא ובודק את הקובץ';
    case 'registering':
      return 'רושם את המהדורה בספרייה';
    case 'uploading':
      return job.progress === null
        ? 'בודק מה כבר שמור בענן'
        : `${String(Math.floor(percentOf(job.progress)))}% · ${formatFileSize(job.progress.sentBytes)} מתוך ${formatFileSize(job.progress.totalBytes)} · ${currentItemText(job.progress)}`;
    case 'done': {
      const uploaded = job.result?.uploadedImages ?? 0;
      const known = job.result?.alreadyStoredImages ?? 0;
      const images = uploaded === 0 ? 'כל התמונות כבר היו שמורות.' : `הועלו ${formatNumber(uploaded)} תמונות${known > 0 ? `, ו-${formatNumber(known)} כבר היו שמורות` : ''}.`;
      return `הספר שמור בענן. ${images}${ORIGINAL_TEXT[job.result?.original ?? 'not_requested']}`;
    }
    case 'cancelled':
      return 'ההעלאה נעצרה. מה שנשמר נשאר, וניסיון חוזר ימשיך משם.';
    case 'failed':
      return job.failure === null ? 'ההעלאה נכשלה.' : bookUploadFailureText(job.failure);
  }
}
