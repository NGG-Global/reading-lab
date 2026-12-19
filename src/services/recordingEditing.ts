import type {
  AoiAnnotationStatus,
  DatasetChanges,
  ExperimentalCondition,
  MappingStatus,
  QualityFlag,
  QualityReviewStatus,
  Recording,
  RecordingAvailability,
  StudyDataset,
} from '../models';
import { numberToInput, parseOptionalNumber } from '../utils/numbers';
import { createIdAllocator } from './ids';
import { CONDITION_TYPES } from './studyProtocol';
import type { ValidationErrors } from './validationErrors';

const MAX_CLOUD_ID_LENGTH = 64;

/** כל דגלי האיכות, בסדר התצוגה בטפסים ובמסננים. */
export const QUALITY_FLAGS: readonly QualityFlag[] = [
  'short_duration',
  'glasses_removed',
  'glasses_displaced',
  'book_partially_visible',
  'book_out_of_view',
  'tracking_interrupted',
  'recording_interrupted',
  'incomplete_reading',
  'poor_calibration',
  'gaze_data_loss',
  'scene_camera_obstructed',
  'manual_review_required',
  'other',
];

/**
 * מצב הטופס של הפניה להקלטה. הטופס מתעד מטא־נתונים בלבד:
 * קובצי וידאו אינם מועלים ואינם נקראים.
 */
export interface RecordingDraft {
  pupilCloudId: string;
  durationSeconds: string;
  availability: RecordingAvailability;
  qualityReview: QualityReviewStatus;
  mapping: MappingStatus;
  aoiAnnotation: AoiAnnotationStatus;
  qualityFlags: QualityFlag[];
}

export function createRecordingDraft(recording: Recording | null): RecordingDraft {
  return {
    pupilCloudId: recording?.pupilCloudId ?? '',
    durationSeconds: numberToInput(recording?.durationSeconds ?? null),
    availability: recording?.availability ?? 'available',
    qualityReview: recording?.qualityReview ?? 'not_reviewed',
    mapping: recording?.mapping ?? 'not_started',
    aoiAnnotation: recording?.aoiAnnotation ?? 'not_started',
    qualityFlags: [...(recording?.qualityFlags ?? [])],
  };
}

export function validateRecordingDraft(draft: RecordingDraft): ValidationErrors {
  const errors: ValidationErrors = {};

  const cloudId = draft.pupilCloudId.trim();
  if (cloudId.length > MAX_CLOUD_ID_LENGTH) {
    errors.pupilCloudId = 'too_long';
  } else if (cloudId !== '' && !/^[A-Za-z0-9_-]+$/.test(cloudId)) {
    errors.pupilCloudId = 'invalid_identifier';
  }

  const duration = parseOptionalNumber(draft.durationSeconds);
  if (!duration.valid) {
    errors.durationSeconds = 'invalid_number';
  } else if (duration.value !== null && duration.value < 0) {
    errors.durationSeconds = 'must_not_be_negative';
  }
  return errors;
}

export interface SavedRecording {
  changes: DatasetChanges;
  recordingId: string;
}

/** בונה את השינויים לשמירת הפניה להקלטה – חדשה (`recordingId` הוא `null`) או קיימת. */
export function buildRecordingChanges(
  dataset: StudyDataset,
  target: { sessionId: string; conditionId: string | null },
  recordingId: string | null,
  draft: RecordingDraft,
): SavedRecording {
  const existing =
    recordingId === null ? null : dataset.recordings.find((r) => r.id === recordingId);
  if (recordingId !== null && !existing) {
    throw new RangeError(`Unknown recording: ${recordingId}`);
  }
  const id =
    existing?.id ??
    createIdAllocator(
      'R',
      4,
      dataset.recordings.map((recording) => recording.id),
    )();
  const duration = parseOptionalNumber(draft.durationSeconds);

  const recording: Recording = {
    id,
    pupilCloudId: draft.pupilCloudId.trim() === '' ? null : draft.pupilCloudId.trim(),
    sessionId: existing?.sessionId ?? target.sessionId,
    conditionId: existing ? existing.conditionId : target.conditionId,
    durationSeconds: duration.valid ? duration.value : null,
    // מועד ההתחלה מגיע מ-Pupil Cloud בלבד ואינו נערך בטופס.
    recordedAt: existing?.recordedAt ?? null,
    availability: draft.availability,
    qualityReview: draft.qualityReview,
    mapping: draft.mapping,
    aoiAnnotation: draft.aoiAnnotation,
    qualityFlags: [...draft.qualityFlags],
  };
  return { recordingId: id, changes: { recordings: [recording] } };
}

/** הסרת הפניה להקלטה. מוסרת רשומת ההפניה בלבד; המערכת אינה מחזיקה קבצים. */
export function buildRemoveRecordingChanges(recordingId: string): DatasetChanges {
  return { removedRecordingIds: [recordingId] };
}

/**
 * בקרת האיכות של הקלטה: הסטטוס והדגלים בלבד. דגל אינו משנה את הסטטוס ואינו
 * מוציא את ההקלטה מהמחקר – ההחלטה נשארת בידי הצוות.
 */
export interface QualityReviewDraft {
  qualityReview: QualityReviewStatus;
  qualityFlags: QualityFlag[];
}

export function createQualityReviewDraft(recording: Recording): QualityReviewDraft {
  return {
    qualityReview: recording.qualityReview,
    // סדר קבוע, כדי שסימון והסרה של אותו דגל לא ייראו כשינוי.
    qualityFlags: QUALITY_FLAGS.filter((flag) => recording.qualityFlags.includes(flag)),
  };
}

/** בונה את השינוי של בקרת האיכות. שאר שדות ההקלטה נשמרים כפי שהם. */
export function buildQualityReviewChanges(
  recording: Recording,
  draft: QualityReviewDraft,
): DatasetChanges {
  return {
    recordings: [
      {
        ...recording,
        qualityReview: draft.qualityReview,
        qualityFlags: QUALITY_FLAGS.filter((flag) => draft.qualityFlags.includes(flag)),
      },
    ],
  };
}

/** ערך הבחירה "ממתינה לסיווג" בטופס הסיווג (מזהה תנאי אינו יכול להיות ריק). */
export const UNCLASSIFIED = '';

/**
 * תנאי הניסוי שאפשר לסווג אליהם הקלטה: שלושת התנאים של המפגש שלה בלבד, בסדר
 * התנאים הקבוע. כמה הקלטות יכולות להיות משויכות לאותו תנאי.
 */
export function listClassificationTargets(
  dataset: StudyDataset,
  recording: Recording,
): ExperimentalCondition[] {
  return CONDITION_TYPES.flatMap((type) =>
    dataset.conditions.filter(
      (condition) => condition.sessionId === recording.sessionId && condition.type === type,
    ),
  );
}

/**
 * סיווג ידני של הקלטה לתנאי ניסוי של המפגש שלה, או החזרתה ל"ממתינה לסיווג ספר"
 * (`null`). רק השיוך לתנאי משתנה: בקרת האיכות, הדגלים, המיפוי וסימון אזורי העניין
 * נשמרים כפי שהם. תנאי ממפגש אחר נדחה – ההקלטה אינה עוברת מפגש בסיווג.
 */
export function buildRecordingClassificationChanges(
  dataset: StudyDataset,
  recording: Recording,
  conditionId: string | null,
): DatasetChanges {
  if (
    conditionId !== null &&
    !listClassificationTargets(dataset, recording).some((condition) => condition.id === conditionId)
  ) {
    throw new RangeError(`Condition ${conditionId} is not part of the recording's session`);
  }
  return { recordings: [{ ...recording, conditionId }] };
}
