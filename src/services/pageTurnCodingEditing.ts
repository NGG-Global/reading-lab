import type {
  DatasetChanges,
  IsoDate,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  StartCaptured,
  StudyDataset,
  TurnAssistance,
} from '../models';
import { toIsoDate } from '../utils/dates';
import { createIdAllocator } from './ids';
import {
  CURRENT_PAGE_TURN_CODING_VERSION,
  formatRecordingTime,
  parseRecordingTime,
} from './pageTurnCoding';
import type { ValidationErrors } from './validationErrors';

/*
 * תצפית על הפעולה הראשונה בספר בכתב המומצא (גרסת קידוד 2, שלב 10C).
 *
 * הסוקר/ת הוא/היא החוקר/ת המחובר/ת – לא שדה בטופס. מועד הסקירה נקבע בשמירה
 * (במסד הנתונים – בשרת). הזמן הוא זמן הנגן בקובץ הווידאו של ההקלטה, ואינו חותמת
 * זמן של משקפי המעקב.
 */

/** מצב הטופס של תצפית. מחרוזת ריקה – לא נבחר ערך. */
export interface PageTurnCodingDraft {
  direction: PageTurnDirection | '';
  assistance: TurnAssistance | '';
  startCaptured: StartCaptured;
  presentedOpenAtMiddle: OpenAtMiddle;
  /** מזהה ההקלטה. מחרוזת ריקה – לא צוינה הקלטה. */
  recordingId: string;
  /** זמן הנגן כפי שהוזן או נקלט (שניות, או דקות:שניות). ריק – לא ידוע. */
  firstTurnTime: string;
}

export function createPageTurnCodingDraft(
  coding: PageTurnCoding | null,
  defaults: { recordingId: string | null } = { recordingId: null },
): PageTurnCodingDraft {
  if (!coding) {
    return {
      direction: '',
      assistance: '',
      startCaptured: 'unknown',
      presentedOpenAtMiddle: 'unknown',
      recordingId: defaults.recordingId ?? '',
      firstTurnTime: '',
    };
  }
  return {
    direction: coding.direction,
    assistance: coding.direction === 'no_turn' ? '' : (coding.assistance ?? ''),
    startCaptured: coding.startCaptured ?? 'unknown',
    presentedOpenAtMiddle: coding.presentedOpenAtMiddle,
    recordingId: coding.recordingId ?? '',
    firstTurnTime:
      coding.firstTurnTimeMs === null ? '' : formatRecordingTime(coding.firstTurnTimeMs),
  };
}

export interface PageTurnValidationContext {
  /** ההקלטות שאפשר לציין: ההקלטות שסווגו לתנאי, וההקלטה שכבר שמורה בתצפית. */
  recordingIds: readonly string[];
  /** קוד החוקר/ת המחובר/ת. `null` – לא ידוע, ולכן אי אפשר לשמור. */
  reviewer: string | null;
}

/**
 * בודק את הטופס. הכיוון חובה; הסיוע חובה כשהיה דפדוף. זמן נמדד מתחילת הקלטה,
 * ולכן מחייב הקלטה; כשלא היה דפדוף אין זמן. אין שמירה בלי סוקר/ת מזוהה/ת.
 */
export function validatePageTurnCodingDraft(
  draft: PageTurnCodingDraft,
  context: PageTurnValidationContext,
): ValidationErrors {
  const errors: ValidationErrors = {};

  if (context.reviewer === null || context.reviewer.trim() === '') {
    errors.coderId = 'reviewer_unknown';
  }
  if (draft.direction === '' || draft.direction === 'assisted') {
    errors.direction = 'required';
  }
  if (draft.direction !== 'no_turn' && draft.assistance === '') {
    errors.assistance = 'required';
  }
  if (draft.recordingId !== '' && !context.recordingIds.includes(draft.recordingId)) {
    errors.recordingId = 'recording_not_in_condition';
  }

  const time = parseRecordingTime(draft.firstTurnTime);
  if (!time.valid) {
    errors.firstTurnTime = 'invalid_time';
  } else if (time.value !== null && draft.direction === 'no_turn') {
    errors.firstTurnTime = 'time_not_applicable';
  } else if (time.value !== null && draft.recordingId === '') {
    errors.firstTurnTime = 'time_requires_recording';
  }
  return errors;
}

/** האם החוקר/ת יכול/ה לתקן תצפית: רק תצפית פעילה שלו/ה, בגרסה הנוכחית. */
export function canCorrectCoding(coding: PageTurnCoding, reviewer: string | null): boolean {
  return (
    reviewer !== null &&
    coding.archivedOn === null &&
    coding.codingVersion === CURRENT_PAGE_TURN_CODING_VERSION &&
    coding.coderId === reviewer
  );
}

/**
 * בונה את השינויים לשמירת תצפית. תצפית חדשה מקבלת מזהה חדש, את גרסת הקידוד
 * הנוכחית ואת הסוקר/ת המחובר/ת; תיקון שומר את המזהה, התנאי, הגרסה, הסוקר/ת
 * ומצב הארכיון. מועד הסקירה ותאריכה הם רגע השמירה. יש לבדוק את הטופס לפני הקריאה.
 */
export function buildPageTurnCodingChanges(
  dataset: StudyDataset,
  conditionId: string,
  draft: PageTurnCodingDraft,
  existing: PageTurnCoding | null,
  context: { reviewer: string; now: Date },
): DatasetChanges {
  if (draft.direction === '' || draft.direction === 'assisted') {
    throw new RangeError('An observation needs a physical direction');
  }
  const time = parseRecordingTime(draft.firstTurnTime);
  const noTurn = draft.direction === 'no_turn';
  const coding: PageTurnCoding = {
    id:
      existing?.id ??
      createIdAllocator(
        'PT',
        3,
        dataset.pageTurnCodings.map((candidate) => candidate.id),
      )(),
    conditionId: existing?.conditionId ?? conditionId,
    recordingId: draft.recordingId === '' ? null : draft.recordingId,
    direction: draft.direction,
    presentedOpenAtMiddle: draft.presentedOpenAtMiddle,
    firstTurnTimeMs: time.valid && !noTurn ? time.value : null,
    startCaptured: draft.startCaptured,
    // כשלא היה דפדוף אין פעולה שאפשר לסייע בה; נשמר "לא ניתן לקבוע".
    assistance: noTurn || draft.assistance === '' ? 'unknown' : draft.assistance,
    coderId: existing?.coderId ?? context.reviewer,
    codingVersion: existing?.codingVersion ?? CURRENT_PAGE_TURN_CODING_VERSION,
    codedOn: toIsoDate(context.now),
    reviewedAt: context.now.toISOString(),
    archivedOn: existing?.archivedOn ?? null,
  };
  return { pageTurnCodings: [coding] };
}

/** העברת קידוד לארכיון: הרשומה נשמרת, ואינה נספרת עוד כקידוד פעיל. */
export function buildPageTurnCodingArchiveChanges(
  coding: PageTurnCoding,
  today: IsoDate,
): DatasetChanges {
  return { pageTurnCodings: [{ ...coding, archivedOn: today }] };
}
