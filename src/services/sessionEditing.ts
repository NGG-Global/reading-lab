import type {
  ConditionType,
  CounterbalancingOrder,
  DatasetChanges,
  ExperimentalCondition,
  InterruptionReason,
  IsoDate,
  ParticipationStatus,
  PrintedLanguage,
  ProtocolDeviationCode,
  Session,
  SessionCompletionReason,
  SessionStatus,
  StudyDataset,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { numberToInput, parseOptionalNumber } from '../utils/numbers';
import { detectProtocolDeviations } from './counterbalancing';
import { createIdAllocator } from './ids';
import { summarizeParticipation } from './sessionConditions';
import { CONDITION_TYPES, getPlannedSequence } from './studyProtocol';
import { checkIdentifier, type ValidationErrors } from './validationErrors';

/** מצב הטופס של תנאי ניסוי. מחרוזת ריקה מייצגת ערך שלא תועד (`null`). */
export interface ConditionDraft {
  type: ConditionType;
  storyId: string;
  printedLanguage: PrintedLanguage | '';
  presentationOrder: '' | '1' | '2' | '3';
  participation: ParticipationStatus;
  spreadsPresented: string;
  interruptionReason: InterruptionReason | '';
}

/** מצב הטופס של מפגש, כולל שלושת תנאי הניסוי שלו. */
export interface SessionDraft {
  status: SessionStatus;
  experimentDate: string;
  ageMonths: string;
  researcherId: string;
  protocolVersion: string;
  assignedOrder: CounterbalancingOrder | '';
  participation: ParticipationStatus;
  completionReason: SessionCompletionReason | '';
  interruptionReasons: InterruptionReason[];
  conditions: ConditionDraft[];
}

function toOrderInput(order: number | null): ConditionDraft['presentationOrder'] {
  return order === 1 || order === 2 || order === 3 ? (String(order) as '1' | '2' | '3') : '';
}

function emptyConditionDraft(type: ConditionType): ConditionDraft {
  return {
    type,
    storyId: '',
    printedLanguage: '',
    presentationOrder: '',
    participation: 'unknown',
    spreadsPresented: '',
    interruptionReason: '',
  };
}

/**
 * הסיבות לאופן סיום המפגש שמוצעות בטופס. זימון ותיאום מפגשים מתנהלים במערכת אחרת,
 * ולכן סיבות של מפגש שלא התקיים (אי־הגעה, ביטול, מחלה) אינן מוצעות; ערך כזה שכבר
 * שמור ברשומה ישנה מוצג ונשמר כפי שהוא.
 */
export const SESSION_COMPLETION_REASONS: readonly SessionCompletionReason[] = [
  'protocol_completed',
  'ended_early',
  'not_started',
];

/**
 * טופס לתיעוד ניסוי חדש. כל ניסוי מתקיים במפגש אחד, ורשומת המפגש מתעדת ניסוי
 * שהתקיים; תאריך הניסוי נגזר מההקלטה ואינו מוזן בטופס.
 */
export function createNewSessionDraft(experimentDate: string): SessionDraft {
  return {
    status: 'completed',
    experimentDate,
    ageMonths: '',
    researcherId: '',
    protocolVersion: '',
    assignedOrder: '',
    participation: 'unknown',
    completionReason: '',
    interruptionReasons: [],
    conditions: CONDITION_TYPES.map(emptyConditionDraft),
  };
}

/**
 * טופס לעריכת מפגש קיים. תנאי שחסרה לו רשומה מוצג ריק ואינו מושמט.
 * `recordingDate` – תאריך ההקלטה המוקדמת של המפגש (`deriveExperimentDate`). כשהוא
 * ידוע הוא תאריך הניסוי, ובשמירה הוא נשמר ברשומה גם אם נשמר בה קודם תאריך אחר.
 */
export function createSessionDraft(
  session: Session,
  conditions: readonly ExperimentalCondition[],
  recordingDate: IsoDate | null = null,
): SessionDraft {
  return {
    status: session.status,
    experimentDate: recordingDate ?? session.experimentDate ?? '',
    ageMonths: numberToInput(session.ageMonths),
    researcherId: session.researcherId ?? '',
    protocolVersion: session.protocolVersion ?? '',
    assignedOrder: session.assignedOrder ?? '',
    participation: session.participation,
    completionReason: session.completionReason ?? '',
    interruptionReasons: [...session.interruptionReasons],
    conditions: CONDITION_TYPES.map((type) => {
      const condition = conditions.find(
        (candidate) => candidate.sessionId === session.id && candidate.type === type,
      );
      if (!condition) return emptyConditionDraft(type);
      return {
        type,
        storyId: condition.storyId ?? '',
        printedLanguage: condition.printedLanguage ?? '',
        presentationOrder: toOrderInput(condition.presentationOrder),
        participation: condition.participation,
        spreadsPresented: numberToInput(condition.spreadsPresented),
        interruptionReason: condition.interruptionReason ?? '',
      };
    }),
  };
}

/**
 * ממלא בטופס את הספר, שפת ההדפסה וסדר ההצגה לפי סדר האיזון שהוקצה.
 * זוהי פעולה מפורשת של המשתמש; מידת ההשתתפות ושאר הנתונים שנצפו אינם משתנים.
 */
export function applyAssignedOrder(draft: SessionDraft): SessionDraft {
  if (draft.assignedOrder === '') return draft;
  const planned = getPlannedSequence(draft.assignedOrder);
  return {
    ...draft,
    conditions: draft.conditions.map((condition) => {
      const plan = planned.find((candidate) => candidate.type === condition.type);
      if (!plan) return condition;
      return {
        ...condition,
        storyId: plan.storyId ?? '',
        printedLanguage: plan.printedLanguage,
        presentationOrder: toOrderInput(plan.presentationOrder),
      };
    }),
  };
}

/**
 * `allowedResearchers` – קודי החוקרים שאפשר לשייך למפגש (במסד הנתונים: החוקרים
 * הפעילים במחקר וקוד שכבר שמור במפגש). `null` – אין רשימה מחייבת.
 */
export function validateSessionDraft(
  draft: SessionDraft,
  allowedResearchers: readonly string[] | null = null,
): ValidationErrors {
  const errors: ValidationErrors = {};

  // תאריך ריק פירושו שהתאריך לא תועד או טרם נקבע.
  if (draft.experimentDate.trim() !== '' && !isIsoDate(draft.experimentDate)) {
    errors.experimentDate = 'invalid_date';
  }

  const age = parseOptionalNumber(draft.ageMonths);
  if (!age.valid) {
    errors.ageMonths = 'invalid_number';
  } else if (age.value !== null && age.value <= 0) {
    errors.ageMonths = 'must_be_positive';
  }

  for (const field of ['researcherId', 'protocolVersion'] as const) {
    const value = draft[field].trim();
    if (value === '') continue;
    // גרסת פרוטוקול עשויה לכלול נקודה (למשל 1.2); מזהה חוקר/ת – לא.
    const error = checkIdentifier(field === 'protocolVersion' ? value.replaceAll('.', '-') : value);
    if (error) errors[field] = error;
  }
  const researcherError = checkResearcher(draft.researcherId, allowedResearchers);
  if (researcherError && !errors.researcherId) errors.researcherId = researcherError;

  for (const condition of draft.conditions) {
    const spreads = parseOptionalNumber(condition.spreadsPresented);
    const key = `conditions.${condition.type}.spreadsPresented`;
    if (!spreads.valid) {
      errors[key] = 'invalid_number';
    } else if (spreads.value !== null && spreads.value < 0) {
      errors[key] = 'must_not_be_negative';
    } else if (spreads.value !== null && !Number.isInteger(spreads.value)) {
      errors[key] = 'must_be_whole';
    }
  }

  return errors;
}

/** קוד חוקר/ת שאינו ברשימת החוקרים במחקר. שדה ריק תקין (לא תועד). */
export function checkResearcher(
  researcherId: string,
  allowedResearchers: readonly string[] | null,
): 'unknown_researcher' | null {
  const value = researcherId.trim();
  if (value === '' || allowedResearchers === null) return null;
  return allowedResearchers.includes(value) ? null : 'unknown_researcher';
}

function toSession(
  draft: SessionDraft,
  base: Pick<Session, 'id' | 'childId' | 'sequence'>,
): Session {
  const age = parseOptionalNumber(draft.ageMonths);
  return {
    ...base,
    status: draft.status,
    experimentDate: draft.experimentDate.trim() === '' ? null : draft.experimentDate,
    ageMonths: age.valid ? age.value : null,
    researcherId: draft.researcherId.trim() === '' ? null : draft.researcherId.trim(),
    protocolVersion: draft.protocolVersion.trim() === '' ? null : draft.protocolVersion.trim(),
    assignedOrder: draft.assignedOrder === '' ? null : draft.assignedOrder,
    participation: draft.participation,
    completionReason: draft.completionReason === '' ? null : draft.completionReason,
    interruptionReasons: [...draft.interruptionReasons],
  };
}

function toCondition(draft: ConditionDraft, id: string, sessionId: string): ExperimentalCondition {
  const spreads = parseOptionalNumber(draft.spreadsPresented);
  return {
    id,
    sessionId,
    type: draft.type,
    storyId: draft.storyId === '' ? null : draft.storyId,
    printedLanguage: draft.printedLanguage === '' ? null : draft.printedLanguage,
    presentationOrder: draft.presentationOrder === '' ? null : Number(draft.presentationOrder),
    participation: draft.participation,
    spreadsPresented: spreads.valid ? spreads.value : null,
    interruptionReason: draft.interruptionReason === '' ? null : draft.interruptionReason,
  };
}

export type SessionWarning =
  | { kind: 'deviation'; code: ProtocolDeviationCode }
  | { kind: 'participation_differs_from_conditions'; derived: ParticipationStatus }
  | { kind: 'participation_without_completed_session' };

/**
 * אזהרות שאינן חוסמות שמירה: חריגות מהפרוטוקול וסתירות בין סטטוסים.
 * הנתונים נשמרים כפי שהוזנו; האזהרה מפנה את תשומת הלב בלבד.
 */
export function getSessionWarnings(dataset: StudyDataset, draft: SessionDraft): SessionWarning[] {
  const session = toSession(draft, { id: 'draft', childId: 'draft', sequence: 1 });
  const conditions = draft.conditions.map((condition) =>
    toCondition(condition, `draft:${condition.type}`, 'draft'),
  );
  const warnings: SessionWarning[] = detectProtocolDeviations(
    session,
    conditions,
    dataset.stories,
  ).map((deviation) => ({ kind: 'deviation', code: deviation.code }));

  const derived = summarizeParticipation(conditions);
  if (session.status === 'completed') {
    if (
      session.participation !== 'unknown' &&
      derived !== 'unknown' &&
      derived !== session.participation
    ) {
      warnings.push({ kind: 'participation_differs_from_conditions', derived });
    }
  } else if (session.participation === 'full' || session.participation === 'partial') {
    warnings.push({ kind: 'participation_without_completed_session' });
  }
  return warnings;
}

export interface SavedSession {
  changes: DatasetChanges;
  sessionId: string;
}

/**
 * בונה את השינויים לשמירת מפגש – חדש (`sessionId` הוא `null`) או קיים.
 * שלוש רשומות התנאי נשמרות תמיד; רשומת תנאי חסרה נוצרת.
 */
export function buildSessionChanges(
  dataset: StudyDataset,
  childId: string,
  sessionId: string | null,
  draft: SessionDraft,
): SavedSession {
  const existing = sessionId === null ? null : dataset.sessions.find((s) => s.id === sessionId);
  if (sessionId !== null && !existing) {
    throw new RangeError(`Unknown session: ${sessionId}`);
  }

  const id =
    existing?.id ??
    createIdAllocator(
      'S',
      4,
      dataset.sessions.map((session) => session.id),
    )();
  const sequence =
    existing?.sequence ??
    Math.max(
      0,
      ...dataset.sessions
        .filter((session) => session.childId === childId)
        .map((session) => session.sequence),
    ) + 1;

  const allocateConditionId = createIdAllocator(
    'X',
    4,
    dataset.conditions.map((condition) => condition.id),
  );
  const conditions = draft.conditions.map((conditionDraft) => {
    const current = dataset.conditions.find(
      (condition) => condition.sessionId === id && condition.type === conditionDraft.type,
    );
    return toCondition(conditionDraft, current?.id ?? allocateConditionId(), id);
  });

  return {
    sessionId: id,
    changes: { sessions: [toSession(draft, { id, childId, sequence })], conditions },
  };
}
