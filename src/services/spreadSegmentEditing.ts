import type { DatasetChanges, IsoDate, Recording, SpreadSegment, StudyDataset } from '../models';
import { createIdAllocator } from './ids';
import { formatRecordingTime, parseRecordingTime } from './pageTurnCoding';
import { listActiveSegments, segmentsOverlap } from './spreadTimeline';
import { isSupersededImage } from './stimulusLibrary';
import { MAX_SEGMENT_TIME_MS, SPREAD_TIMEBASE } from './stimulusRules';
import type { ValidationErrors } from './validationErrors';

/*
 * סימון ותיקון של מקטע בציר הכפולות (שלב 12). הזמנים הם אלפיות שנייה מתחילת וידאו
 * הסצנה (זמן הנגן), כפי שהוזנו או נקלטו מהנגן כשהוא עצור; הם נשארים ניתנים לעריכה.
 * הסוקר/ת הוא/היא החוקר/ת המחובר/ת בכל סימון ותיקון, ומועד הסקירה נקבע בשמירה (במסד
 * הנתונים – בשרת). מקטע אינו עובר לבדו לגרסה אחרת של התמונה.
 */

export interface SpreadSegmentDraft {
  /** גרסת התמונה שסומנה. ריק – לא נבחרה. */
  referenceImageId: string;
  /** תחילת ההצגה היציבה, כפי שהוזנה (`ד:שש.אאא`). */
  start: string;
  /** סוף ההצגה היציבה. */
  end: string;
}

export function createSpreadSegmentDraft(
  segment: SpreadSegment | null,
  referenceImageId = '',
): SpreadSegmentDraft {
  if (segment === null) return { referenceImageId, start: '', end: '' };
  return {
    referenceImageId: segment.referenceImageId,
    start: formatRecordingTime(segment.startMs),
    end: formatRecordingTime(segment.endMs),
  };
}

/** מציג זמן נגן (בשניות) כטקסט לשדה הזמן. */
export function playerSecondsToField(seconds: number): string {
  return formatRecordingTime(Math.max(0, Math.round(seconds * 1000)));
}

function parseTime(text: string): number | 'missing' | 'invalid' {
  const parsed = parseRecordingTime(text);
  if (!parsed.valid) return 'invalid';
  if (parsed.value === null) return 'missing';
  return parsed.value > MAX_SEGMENT_TIME_MS ? 'invalid' : parsed.value;
}

/** הזמנים שבטיוטה, כשהם תקינים. */
export function draftTimes(draft: SpreadSegmentDraft): { startMs: number; endMs: number } | null {
  const startMs = parseTime(draft.start);
  const endMs = parseTime(draft.end);
  if (typeof startMs !== 'number' || typeof endMs !== 'number' || endMs <= startMs) return null;
  return { startMs, endMs };
}

/**
 * בודק את הטופס. זמן חסר, לא תקין או סוף שאינו אחרי ההתחלה – חוסמים את השמירה.
 * סימון חדש נעשה רק על הגרסה העדכנית של התמונה; מקטע קיים שסומן על גרסה קודמת נשאר
 * עליה, אלא אם המשתמש/ת בוחר/ת במפורש תמונה אחרת.
 */
export function validateSpreadSegmentDraft(
  draft: SpreadSegmentDraft,
  dataset: StudyDataset,
  existing: SpreadSegment | null,
  reviewer: string | null,
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (reviewer === null || reviewer.trim() === '') errors.reviewer = 'reviewer_unknown';

  if (draft.referenceImageId === '') {
    errors.referenceImageId = 'required';
  } else {
    const image = dataset.referenceImages.find((candidate) => candidate.id === draft.referenceImageId);
    const edition =
      image === undefined
        ? undefined
        : dataset.stimulusEditions.find((candidate) => candidate.id === image.editionId);
    const keepsOwnImage = existing?.referenceImageId === draft.referenceImageId;
    if (image === undefined || edition?.archivedOn !== null) {
      errors.referenceImageId = 'invalid_identifier';
    } else if (!keepsOwnImage && isSupersededImage(dataset, image)) {
      errors.referenceImageId = 'image_not_current';
    }
  }

  const startMs = parseTime(draft.start);
  const endMs = parseTime(draft.end);
  if (startMs === 'missing') errors.start = 'required';
  else if (startMs === 'invalid') errors.start = 'segment_time_invalid';
  if (endMs === 'missing') errors.end = 'required';
  else if (endMs === 'invalid') errors.end = 'segment_time_invalid';
  else if (typeof startMs === 'number' && endMs <= startMs) errors.end = 'end_before_start';
  return errors;
}

/**
 * אזהרות שאינן חוסמות: חפיפה למקטע פעיל אחר של אותה הקלטה, וסוף אחרי משך ההקלטה
 * הידוע. השמירה מותרת, והממצא מוצג בציר עד שיתוקן.
 */
export function spreadSegmentWarnings(
  draft: SpreadSegmentDraft,
  dataset: StudyDataset,
  recording: Recording,
  existing: SpreadSegment | null,
): ('overlap' | 'beyond_recording')[] {
  const times = draftTimes(draft);
  if (times === null) return [];
  const warnings: ('overlap' | 'beyond_recording')[] = [];
  if (
    listActiveSegments(dataset, recording.id).some(
      (segment) => segment.id !== existing?.id && segmentsOverlap(times, segment),
    )
  ) {
    warnings.push('overlap');
  }
  if (recording.durationSeconds !== null && times.endMs > Math.round(recording.durationSeconds * 1000)) {
    warnings.push('beyond_recording');
  }
  return warnings;
}

/** בונה את השינוי של סימון חדש או של תיקון. יש לבדוק את הטופס לפני הקריאה. */
export function buildSpreadSegmentChanges(
  dataset: StudyDataset,
  recordingId: string,
  draft: SpreadSegmentDraft,
  existing: SpreadSegment | null,
  context: { reviewer: string; now: Date },
): DatasetChanges {
  const times = draftTimes(draft);
  if (times === null || draft.referenceImageId === '') {
    throw new RangeError('A spread segment needs an image and valid times');
  }
  const segment: SpreadSegment = {
    id:
      existing?.id ??
      createIdAllocator(
        'SEG',
        5,
        dataset.spreadSegments.map((candidate) => candidate.id),
      )(),
    recordingId: existing?.recordingId ?? recordingId,
    referenceImageId: draft.referenceImageId,
    startMs: times.startMs,
    endMs: times.endMs,
    timebase: SPREAD_TIMEBASE,
    reviewerId: context.reviewer,
    reviewedAt: context.now.toISOString(),
    archivedOn: existing?.archivedOn ?? null,
  };
  return { spreadSegments: [segment] };
}

/** העברה של מקטע לארכיון (מנהלי מחקר). הסוקר/ת והזמנים אינם משתנים. */
export function buildSegmentArchiveChanges(segment: SpreadSegment, today: IsoDate): DatasetChanges {
  return { spreadSegments: [{ ...segment, archivedOn: today }] };
}
