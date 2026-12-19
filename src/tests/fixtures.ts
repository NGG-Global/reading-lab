import type {
  CaregiverParticipant,
  ChildParticipant,
  CounterbalancingOrder,
  ExperimentalCondition,
  H3Decision,
  PageTurnCoding,
  Questionnaire,
  Recording,
  Session,
  StudyDataset,
} from '../models';
import { createStoryCatalogue, getPlannedSequence } from '../services/studyProtocol';

/**
 * בוני רשומות לבדיקות. הערכים נקבעים ידנית כדי שהתוצאות הצפויות יהיו ברורות;
 * כל הרשומות בדויות.
 */

export const AS_OF = '2026-12-18';

export function child(id: string, overrides: Partial<ChildParticipant> = {}): ChildParticipant {
  return {
    id,
    dyadId: id.replace('-C-', '-D-'),
    familyId: null,
    role: 'child',
    code: id.slice(-3),
    sex: 'female',
    languageExposure: [],
    status: 'active',
    registeredOn: '2026-11-01',
    archivedOn: null,
    ...overrides,
  };
}

export function caregiver(
  id: string,
  overrides: Partial<CaregiverParticipant> = {},
): CaregiverParticipant {
  return {
    id,
    dyadId: id.replace('-P-', '-D-'),
    familyId: null,
    role: 'caregiver',
    status: 'active',
    registeredOn: '2026-11-01',
    archivedOn: null,
    ...overrides,
  };
}

export function session(id: string, childId: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    childId,
    sequence: 1,
    status: 'completed',
    experimentDate: '2026-12-01',
    ageMonths: 33.4,
    researcherId: 'RA-01',
    protocolVersion: 'test-1',
    assignedOrder: 'A',
    participation: 'full',
    completionReason: 'protocol_completed',
    interruptionReasons: [],
    ...overrides,
  };
}

/** שלושת התנאים של מפגש, כפי שתוכננו בסדר האיזון הנתון, בהשתתפות מלאה. */
export function conditionsFor(
  sessionId: string,
  order: CounterbalancingOrder,
): ExperimentalCondition[] {
  return getPlannedSequence(order).map((planned) => ({
    id: `${sessionId}:${planned.type}`,
    sessionId,
    type: planned.type,
    storyId: planned.storyId,
    printedLanguage: planned.printedLanguage,
    presentationOrder: planned.presentationOrder,
    participation: 'full',
    spreadsPresented: 12,
    interruptionReason: null,
  }));
}

/** שלושת התנאים הצפויים ללא נתונים שנצפו. */
export function unobservedConditionsFor(
  sessionId: string,
  participation: ExperimentalCondition['participation'],
): ExperimentalCondition[] {
  return (['fictional_script', 'hebrew', 'english'] as const).map((type) => ({
    id: `${sessionId}:${type}`,
    sessionId,
    type,
    storyId: null,
    printedLanguage: null,
    presentationOrder: null,
    participation,
    spreadsPresented: null,
    interruptionReason: null,
  }));
}

export function recording(
  id: string,
  sessionId: string,
  conditionId: string | null,
  overrides: Partial<Recording> = {},
): Recording {
  return {
    id,
    pupilCloudId: null,
    sessionId,
    conditionId,
    durationSeconds: 300,
    recordedAt: null,
    availability: 'available',
    qualityReview: 'not_reviewed',
    mapping: 'not_started',
    aoiAnnotation: 'not_started',
    qualityFlags: [],
    classificationStatus: 'pending',
    observedStoryId: null,
    observedPrintedLanguage: null,
    ...overrides,
  };
}

/**
 * סקירת סיווג שאומתה לתנאי, כפי שתועד (ספר ושפה זהים לתיעוד התנאי). לשימוש כ-overrides
 * של `recording()`: `recording('R-1', 'S-1', null, verifiedAs(condition))`.
 */
export function verifiedAs(condition: ExperimentalCondition): Partial<Recording> {
  const printedLanguage = condition.printedLanguage ?? condition.type;
  return {
    conditionId: condition.id,
    classificationStatus: 'verified',
    observedPrintedLanguage: printedLanguage,
    observedStoryId: printedLanguage === 'fictional_script' ? null : condition.storyId,
  };
}

export function questionnaire(
  id: string,
  childId: string,
  overrides: Partial<Questionnaire> = {},
): Questionnaire {
  return {
    id,
    childId,
    sessionId: null,
    type: 'CDI-III',
    version: 'test-1',
    status: 'not_sent',
    completedOn: null,
    vocabularyScore: null,
    grammaticalComplexityScore: null,
    languageUseScore: null,
    ...overrides,
  };
}

export function datasetOf(parts: Partial<StudyDataset> = {}): StudyDataset {
  return {
    origin: 'synthetic',
    asOf: AS_OF,
    stories: createStoryCatalogue(),
    participants: [],
    sessions: [],
    conditions: [],
    recordings: [],
    questionnaires: [],
    tasks: [],
    pageTurnCodings: [],
    h3Decisions: [],
    ...parts,
  };
}

/** קידוד דפדוף (H3) בגרסת קידוד 1 (שלב 11), בערכים פשוטים לבדיקה. */
export function pageTurnCoding(
  id: string,
  conditionId: string,
  overrides: Partial<PageTurnCoding> = {},
): PageTurnCoding {
  return {
    id,
    conditionId,
    recordingId: null,
    direction: 'left_to_right',
    presentedOpenAtMiddle: 'yes',
    firstTurnTimeMs: null,
    startCaptured: null,
    assistance: null,
    coderId: 'RA-01',
    codingVersion: '1',
    codedOn: '2026-12-10',
    reviewedAt: null,
    archivedOn: null,
    ...overrides,
  };
}

/**
 * תצפית דפדוף בגרסת קידוד 2 (שלב 10C): דפדוף עצמאי משמאל לימין, תחילת ההצגה צולמה
 * והספר הוצג פתוח באמצע – כלומר תצפית ללא דגל לבדיקה.
 */
export function observation(
  id: string,
  conditionId: string,
  overrides: Partial<PageTurnCoding> = {},
): PageTurnCoding {
  return pageTurnCoding(id, conditionId, {
    codingVersion: '2',
    startCaptured: 'yes',
    assistance: 'independent',
    reviewedAt: '2026-12-10T09:00:00.000Z',
    ...overrides,
  });
}

/** הכרעת H3 שמאשרת תצפית, אחרי מועד הסקירה של `observation()`. */
export function h3Decision(
  id: string,
  childId: string,
  overrides: Partial<H3Decision> = {},
): H3Decision {
  return {
    id,
    childId,
    outcome: 'approved',
    codingId: null,
    reason: null,
    decidedBy: 'RA-02',
    decidedAt: '2026-12-11T10:00:00.000Z',
    archivedOn: null,
    ...overrides,
  };
}

/** מחזיר את הרשומה שבמקום הנתון, או נכשל בבדיקה כאשר היא חסרה. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`No item at index ${String(index)}`);
  }
  return item;
}
