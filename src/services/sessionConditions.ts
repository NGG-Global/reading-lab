import type {
  ConditionType,
  ExperimentalCondition,
  ParticipationStatus,
  Recording,
  Session,
} from '../models';
import { CONDITION_TYPES } from './studyProtocol';

/** משבצת של תנאי צפוי במפגש, עם ההקלטות ששויכו אליו. */
export interface ConditionSlot {
  type: ConditionType;
  /** `null` – חסרה רשומה לתנאי הצפוי. המשבצת מוצגת בכל זאת. */
  condition: ExperimentalCondition | null;
  /** כל ההקלטות של התנאי; ייתכנו כמה, כאשר הקלטה נקטעה והתחילה מחדש. */
  recordings: Recording[];
}

export interface SessionConditionOverview {
  /** תמיד שלוש משבצות, בסדר הקבוע: כתב מומצא, עברית, אנגלית. */
  slots: ConditionSlot[];
  /** הקלטות של המפגש שטרם שויכו לתנאי. */
  unassignedRecordings: Recording[];
}

/**
 * בונה את תצוגת שלושת התנאים הצפויים של מפגש.
 * תנאי שלא הוצג או שאין לו הקלטה מיוצג במשבצת משלו ואינו מושמט.
 */
export function buildSessionConditionOverview(
  session: Session,
  conditions: readonly ExperimentalCondition[],
  recordings: readonly Recording[],
): SessionConditionOverview {
  const ownConditions = conditions.filter((condition) => condition.sessionId === session.id);
  const ownRecordings = recordings.filter((recording) => recording.sessionId === session.id);

  const slots = CONDITION_TYPES.map((type): ConditionSlot => {
    const condition = ownConditions.find((candidate) => candidate.type === type) ?? null;
    return {
      type,
      condition,
      recordings: condition
        ? ownRecordings.filter((recording) => recording.conditionId === condition.id)
        : [],
    };
  });

  const assignedIds = new Set(slots.flatMap((slot) => slot.recordings.map((r) => r.id)));
  return {
    slots,
    unassignedRecordings: ownRecordings.filter((recording) => !assignedIds.has(recording.id)),
  };
}

/** תנאים שהוצגו לילד/ה (מלא או חלקי) אך אין להם אף קובץ הקלטה זמין. */
export function findConditionsMissingRecordings(overview: SessionConditionOverview): ConditionSlot[] {
  return overview.slots.filter(
    (slot) =>
      slot.condition !== null &&
      (slot.condition.participation === 'full' || slot.condition.participation === 'partial') &&
      !slot.recordings.some((recording) => recording.availability === 'available'),
  );
}

/**
 * מידת ההשתתפות במפגש, כפי שהיא נגזרת משלושת התנאים הצפויים.
 * תנאי חסר או תנאי שמידת ההשתתפות בו אינה ידועה מניב `unknown` – לא `none`.
 */
export function summarizeParticipation(
  conditions: readonly (ExperimentalCondition | null)[],
): ParticipationStatus {
  if (conditions.length === 0) return 'unknown';
  if (conditions.some((condition) => condition === null || condition.participation === 'unknown')) {
    return 'unknown';
  }
  const statuses = conditions.map((condition) => condition?.participation);
  if (statuses.every((status) => status === 'full')) return 'full';
  if (statuses.every((status) => status === 'none')) return 'none';
  return 'partial';
}
