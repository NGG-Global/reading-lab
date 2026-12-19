import type {
  DatasetChanges,
  IsoDate,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  StudyDataset,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { createIdAllocator } from './ids';
import {
  CURRENT_PAGE_TURN_CODING_VERSION,
  formatRecordingTime,
  parseRecordingTime,
} from './pageTurnCoding';
import { checkResearcher } from './sessionEditing';
import { checkIdentifier, type ValidationErrors } from './validationErrors';

/** מצב הטופס של קידוד דפדוף. מחרוזת ריקה – לא נבחר ערך. */
export interface PageTurnCodingDraft {
  direction: PageTurnDirection | '';
  presentedOpenAtMiddle: OpenAtMiddle;
  /** מזהה ההקלטה. מחרוזת ריקה – לא צוינה הקלטה. */
  recordingId: string;
  /** מועד האירוע כפי שהוזן (שניות, או דקות:שניות). ריק – לא ידוע. */
  firstTurnTime: string;
  coderId: string;
  codedOn: string;
}

export interface PageTurnDraftDefaults {
  /** קוד החוקר/ת המחובר/ת, כשהוא ידוע. */
  coderId: string | null;
  today: IsoDate;
}

export function createPageTurnCodingDraft(
  coding: PageTurnCoding | null,
  defaults: PageTurnDraftDefaults,
): PageTurnCodingDraft {
  if (!coding) {
    return {
      direction: '',
      presentedOpenAtMiddle: 'unknown',
      recordingId: '',
      firstTurnTime: '',
      coderId: defaults.coderId ?? '',
      codedOn: defaults.today,
    };
  }
  return {
    direction: coding.direction,
    presentedOpenAtMiddle: coding.presentedOpenAtMiddle,
    recordingId: coding.recordingId ?? '',
    firstTurnTime:
      coding.firstTurnTimeMs === null ? '' : formatRecordingTime(coding.firstTurnTimeMs),
    coderId: coding.coderId,
    codedOn: coding.codedOn,
  };
}

export interface PageTurnValidationContext {
  /** ההקלטות שאפשר לציין: ההקלטות שסווגו לתנאי, וההקלטה שכבר שמורה בקידוד. */
  recordingIds: readonly string[];
  /** קודי החוקרים המותרים. `null` – הרשימה אינה מוגבלת (הדגמה). */
  allowedCoders: readonly string[] | null;
}

/**
 * בודק את הטופס. הכיוון, המקודד/ת ותאריך הקידוד הם חובה. מועד אירוע נמדד
 * מתחילת הקלטה, ולכן מחייב הקלטה; כשלא היה דפדוף אין מועד אירוע.
 */
export function validatePageTurnCodingDraft(
  draft: PageTurnCodingDraft,
  context: PageTurnValidationContext,
): ValidationErrors {
  const errors: ValidationErrors = {};

  if (draft.direction === '') errors.direction = 'required';

  const coder = draft.coderId.trim();
  if (coder === '') {
    errors.coderId = 'required';
  } else {
    const error = checkIdentifier(coder) ?? checkResearcher(coder, context.allowedCoders);
    if (error) errors.coderId = error;
  }

  if (draft.codedOn.trim() === '') {
    errors.codedOn = 'required';
  } else if (!isIsoDate(draft.codedOn)) {
    errors.codedOn = 'invalid_date';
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

/**
 * בונה את השינויים לשמירת קידוד. קידוד חדש מקבל מזהה חדש ואת גרסת הקידוד
 * הנוכחית; עדכון שומר את גרסת הקידוד ואת מצב הארכיון של הקידוד הקיים.
 * יש לבדוק את הטופס לפני הקריאה.
 */
export function buildPageTurnCodingChanges(
  dataset: StudyDataset,
  conditionId: string,
  draft: PageTurnCodingDraft,
  existing: PageTurnCoding | null,
): DatasetChanges {
  if (draft.direction === '') {
    throw new RangeError('A page-turn coding needs a direction');
  }
  const time = parseRecordingTime(draft.firstTurnTime);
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
    firstTurnTimeMs: time.valid ? time.value : null,
    coderId: draft.coderId.trim(),
    codingVersion: existing?.codingVersion ?? CURRENT_PAGE_TURN_CODING_VERSION,
    codedOn: draft.codedOn,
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
