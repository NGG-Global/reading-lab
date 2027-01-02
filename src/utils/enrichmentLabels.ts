import type { CollectionPhase, CollectionReviewReason } from '../services/enrichmentCollector';
import type { CloudReadiness, WorkspaceState } from '../services/enrichmentWorkspace';
import {
  ARCHIVE_PROBLEM_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_SERVICE_REASON_MESSAGES,
  RESEARCH_FILE_FAILURE_LABELS,
  STORAGE_BLOCKER_LABELS,
} from './labels';

/* התוויות של עמוד "ניהול העשרות" (שלב 22A). נפרדות מ-`labels.ts` כדי שייטענו רק עם העמוד. */

export const WORKSPACE_STATE_LABELS: Record<WorkspaceState, string> = {
  not_collected: 'טרם נאספה',
  downloaded_before: 'הורדה בעבר, הייצוא לא קושר',
  queued: 'ממתינה בתור',
  running: 'באיסוף',
  imported: 'יובאה',
  needs_review: 'ממתינה להחלטה',
  failed: 'האיסוף נכשל',
  kept_existing: 'נשארה הגרסה השמורה',
};

export const READINESS_LABELS: Record<CloudReadiness, string> = {
  ready: 'העיבוד הסתיים',
  not_ready: 'העיבוד לא הסתיים',
  unknown: 'מצב שאינו מוכר',
  not_listed: 'לא ברשימה שנטענה',
};

export const COLLECTION_PHASE_LABELS: Record<CollectionPhase, string> = {
  downloading: 'בהורדה',
  reading: 'בבדיקה',
  storing: 'בשמירה',
};

export const REVIEW_REASON_LABELS: Record<CollectionReviewReason, string> = {
  changed_revision: 'התוכן השתנה ב-Pupil Cloud, ויש מקטעים מאושרים שנשענים על הגרסה השמורה.',
  possible_revision: 'ייצוא שמור אחר נושא אותה תמונה וחולק איתו הקלטה. ייתכן שזו גרסה חדשה שלו, וייתכן שזו העשרה נפרדת.',
  reverted_content: 'התוכן זהה לגרסה קודמת שכבר הוחלפה. היא אינה מוחזרת אוטומטית.',
  several_exports: 'בארכיון אחד נמצאו כמה ייצואים. יש לייבא אותו ידנית ולבחור מה לשמור.',
  fixations_missing: 'בייצוא אין קובץ קיבועים ממופים. ייתכן שההעשרה אינה מסוג Reference Image Mapper, או שהעיבוד לא הסתיים.',
  recordings_missing: STORAGE_BLOCKER_LABELS.recordings_missing,
  unmatched_recording:
    'בייצוא יש הקלטות שאינן רשומות במחקר. יש לסנכרן אותן בעמוד "חיבורי מערכת" ולנסות שוב. הייצוא אינו נשמר חלקית.',
  ambiguous_recording: STORAGE_BLOCKER_LABELS.ambiguous_recording,
};

/** הסבר לקוד ששמור על פריט. הקוד נשמר במסד; הטקסט נבחר כאן. */
export function itemReasonText(code: string | null): string {
  if (code === null) return 'הסיבה לא נרשמה.';
  if (code in REVIEW_REASON_LABELS) return REVIEW_REASON_LABELS[code as CollectionReviewReason];
  if (code.startsWith('storage_')) {
    return (RESEARCH_FILE_FAILURE_LABELS as Record<string, string>)[code.slice('storage_'.length)] ?? RESEARCH_FILE_FAILURE_LABELS.failed;
  }
  return (
    (ARCHIVE_PROBLEM_LABELS as Record<string, string>)[code] ??
    (PUPIL_SERVICE_REASON_MESSAGES as Record<string, string>)[code] ??
    (PUPIL_CLOUD_FAILURE_MESSAGES as Record<string, string>)[code] ??
    `תקלה שאינה מוכרת (${code}).`
  );
}
