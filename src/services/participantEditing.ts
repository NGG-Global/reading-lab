import type {
  CaregiverParticipant,
  ChildParticipant,
  CounterbalancingOrder,
  DatasetChanges,
  ExperimentalCondition,
  IsoDate,
  LanguageExposure,
  ParticipantStatus,
  Session,
  Sex,
  StudyDataset,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { numberToInput, parseOptionalNumber } from '../utils/numbers';
import { normalizeParticipantCode } from './datasetValidation';
import { createIdAllocator } from './ids';
import { isCaregiver, listChildren } from './participants';
import { CONDITION_TYPES } from './studyProtocol';
import { checkIdentifier, type ValidationErrors } from './validationErrors';

const PERCENT_TOLERANCE = 0.5;

export interface LanguageExposureDraft {
  language: string;
  /** טקסט השדה. ריק – האחוז לא דווח. */
  percent: string;
}

/** מצב הטופס של פרטי ילד/ה. שדות מספריים נשמרים כטקסט עד לבדיקה. */
export interface ChildDraft {
  code: string;
  sex: Sex;
  familyId: string;
  status: ParticipantStatus;
  registeredOn: string;
  languageExposure: LanguageExposureDraft[];
}

/** תיאום מפגש ראשון בעת הוספת נבדק/ת. */
export interface FirstSessionDraft {
  experimentDate: string;
  researcherId: string;
  assignedOrder: CounterbalancingOrder | '';
}

export function createChildDraft(child: ChildParticipant | null, today: IsoDate): ChildDraft {
  return {
    code: child?.code ?? '',
    sex: child?.sex ?? 'unknown',
    familyId: child?.familyId ?? '',
    status: child?.status ?? 'registered',
    // ברשומה קיימת, תאריך שלא תועד נשאר ריק; בנבדק/ת חדש/ה מוצע התאריך של היום.
    registeredOn: child ? (child.registeredOn ?? '') : today,
    languageExposure: (child?.languageExposure ?? []).map((entry) => ({
      language: entry.language,
      percent: numberToInput(entry.percent),
    })),
  };
}

export function createFirstSessionDraft(): FirstSessionDraft {
  return { experimentDate: '', researcherId: '', assignedOrder: '' };
}

/**
 * בודק קוד נבדק מול הקודים הקיימים. הקוד נבדק כפי שהוזן (ללא רווחים בקצוות):
 * קוד זהה נדחה, וכך גם קוד הנבדל רק באפסים מובילים או בגודל האות.
 */
export function validateParticipantCode(
  code: string,
  children: readonly ChildParticipant[],
  editedChildId: string | null,
): ValidationErrors[string] | null {
  const trimmed = code.trim();
  if (trimmed === '') return 'required';
  const formatError = checkIdentifier(trimmed);
  if (formatError) return formatError;

  const others = children.filter((child) => child.id !== editedChildId);
  if (others.some((child) => child.code === trimmed)) return 'duplicate_code';
  const normalized = normalizeParticipantCode(trimmed);
  if (others.some((child) => normalizeParticipantCode(child.code) === normalized)) {
    return 'ambiguous_code';
  }
  return null;
}

function validateLanguageExposure(drafts: readonly LanguageExposureDraft[]): ValidationErrors {
  const errors: ValidationErrors = {};
  const seen = new Set<string>();
  const percents: (number | null)[] = [];

  drafts.forEach((draft, index) => {
    const language = draft.language.trim().toLowerCase();
    if (language === '') {
      errors[`languageExposure.${String(index)}.language`] = 'required';
    } else if (seen.has(language)) {
      errors[`languageExposure.${String(index)}.language`] = 'duplicate_language';
    }
    seen.add(language);

    const percent = parseOptionalNumber(draft.percent);
    if (!percent.valid) {
      errors[`languageExposure.${String(index)}.percent`] = 'invalid_number';
    } else if (percent.value !== null && (percent.value < 0 || percent.value > 100)) {
      errors[`languageExposure.${String(index)}.percent`] = 'percent_out_of_range';
    } else {
      percents.push(percent.value);
    }
  });

  if (Object.keys(errors).length === 0 && percents.length > 0) {
    const known = percents.filter((percent): percent is number => percent !== null);
    const total = known.reduce((sum, percent) => sum + percent, 0);
    const allKnown = known.length === percents.length;
    if (total > 100 + PERCENT_TOLERANCE || (allKnown && Math.abs(total - 100) > PERCENT_TOLERANCE)) {
      errors.languageExposure = 'percent_total';
    }
  }
  return errors;
}

export function validateChildDraft(
  draft: ChildDraft,
  dataset: StudyDataset,
  editedChildId: string | null,
): ValidationErrors {
  const errors: ValidationErrors = {};

  const codeError = validateParticipantCode(
    draft.code,
    listChildren(dataset.participants),
    editedChildId,
  );
  if (codeError) errors.code = codeError;

  const familyId = draft.familyId.trim();
  if (familyId !== '') {
    const familyError = checkIdentifier(familyId);
    if (familyError) errors.familyId = familyError;
  }

  // תאריך רישום ריק פירושו שהתאריך לא תועד.
  if (draft.registeredOn.trim() !== '' && !isIsoDate(draft.registeredOn)) {
    errors.registeredOn = 'invalid_date';
  }

  return { ...errors, ...validateLanguageExposure(draft.languageExposure) };
}

export function validateFirstSessionDraft(
  draft: FirstSessionDraft,
  allowedResearchers: readonly string[] | null = null,
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (draft.experimentDate.trim() === '') {
    errors['session.experimentDate'] = 'required';
  } else if (!isIsoDate(draft.experimentDate)) {
    errors['session.experimentDate'] = 'invalid_date';
  }
  const researcherId = draft.researcherId.trim();
  if (researcherId !== '') {
    const researcherError = checkIdentifier(researcherId);
    if (researcherError) errors['session.researcherId'] = researcherError;
    else if (allowedResearchers !== null && !allowedResearchers.includes(researcherId)) {
      errors['session.researcherId'] = 'unknown_researcher';
    }
  }
  return errors;
}

function toLanguageExposure(drafts: readonly LanguageExposureDraft[]): LanguageExposure[] {
  return drafts.map((draft) => {
    const percent = parseOptionalNumber(draft.percent);
    return {
      language: draft.language.trim().toLowerCase(),
      percent: percent.valid ? percent.value : null,
    };
  });
}

/** שלוש רשומות התנאי הצפויות של מפגש שטרם התקיים: ללא נתונים שנצפו. */
export function createUnobservedConditions(
  sessionId: string,
  allocateId: () => string,
): ExperimentalCondition[] {
  return CONDITION_TYPES.map((type) => ({
    id: allocateId(),
    sessionId,
    type,
    storyId: null,
    printedLanguage: null,
    presentationOrder: null,
    participation: 'unknown',
    spreadsPresented: null,
    interruptionReason: null,
  }));
}

export interface CreatedChild {
  changes: DatasetChanges;
  childId: string;
}

/**
 * מקצה את המספר הסידורי הבא של צמד. הילד/ה, ההורה והצמד חולקים מספר אחד,
 * ולכן המספר הבא נקבע מול כל המזהים הקיימים.
 */
export function createDyadNumberAllocator(dataset: StudyDataset): () => string {
  const allocate = createIdAllocator('N', 3, [
    ...dataset.participants.map((participant) => participant.id.replace(/^RL-[CP]-/, 'RL-N-')),
    ...dataset.participants.map((participant) => participant.dyadId.replace(/^RL-D-/, 'RL-N-')),
  ]);
  return () => allocate().replace('RL-N-', '');
}

/** רשומת הילד/ה ורשומת ההורה המלווה של צמד חדש. */
export function buildDyad(
  number: string,
  draft: ChildDraft,
): [ChildParticipant, CaregiverParticipant] {
  const registeredOn = draft.registeredOn.trim() === '' ? null : draft.registeredOn;
  const dyadId = `RL-D-${number}`;
  const familyId = draft.familyId.trim() === '' ? null : draft.familyId.trim();
  return [
    {
      id: `RL-C-${number}`,
      dyadId,
      familyId,
      role: 'child',
      code: draft.code.trim(),
      sex: draft.sex,
      languageExposure: toLanguageExposure(draft.languageExposure),
      status: draft.status,
      registeredOn,
      archivedOn: null,
    },
    {
      id: `RL-P-${number}`,
      dyadId,
      familyId,
      role: 'caregiver',
      status: draft.status,
      registeredOn,
      archivedOn: null,
    },
  ];
}

/**
 * בונה את השינויים להוספת ילד/ה: רשומת הילד/ה, רשומת ההורה המלווה של הצמד,
 * ואם התבקש – מפגש מתוכנן עם שלושת תנאי הניסוי הצפויים.
 * יש לקרוא לפונקציה רק לאחר שהטופס עבר בדיקה.
 */
export function buildCreateChildChanges(
  dataset: StudyDataset,
  draft: ChildDraft,
  firstSession: FirstSessionDraft | null,
): CreatedChild {
  const [child, caregiver] = buildDyad(createDyadNumberAllocator(dataset)(), draft);
  const childId = child.id;
  const changes: DatasetChanges = { participants: [child, caregiver] };

  if (firstSession) {
    const sessionId = createIdAllocator(
      'S',
      4,
      dataset.sessions.map((session) => session.id),
    )();
    const session: Session = {
      id: sessionId,
      childId,
      sequence: 1,
      status: 'scheduled',
      experimentDate: firstSession.experimentDate,
      // הגיל נרשם ביום הניסוי עצמו; במפגש מתוכנן הוא עדיין אינו ידוע.
      ageMonths: null,
      researcherId: firstSession.researcherId.trim() === '' ? null : firstSession.researcherId.trim(),
      protocolVersion: null,
      assignedOrder: firstSession.assignedOrder === '' ? null : firstSession.assignedOrder,
      participation: 'unknown',
      completionReason: null,
      interruptionReasons: [],
    };
    changes.sessions = [session];
    changes.conditions = createUnobservedConditions(
      sessionId,
      createIdAllocator(
        'X',
        4,
        dataset.conditions.map((condition) => condition.id),
      ),
    );
  }

  return { changes, childId };
}

function findCaregiver(dataset: StudyDataset, child: ChildParticipant): CaregiverParticipant[] {
  return dataset.participants.filter(isCaregiver).filter((p) => p.dyadId === child.dyadId);
}

function findChild(dataset: StudyDataset, childId: string): ChildParticipant {
  const child = listChildren(dataset.participants).find((candidate) => candidate.id === childId);
  if (!child) {
    throw new RangeError(`Unknown child: ${childId}`);
  }
  return child;
}

/** בונה את השינויים לעדכון פרטי ילד/ה. רשומת ההורה המלווה מתעדכנת בהתאם. */
export function buildUpdateChildChanges(
  dataset: StudyDataset,
  childId: string,
  draft: ChildDraft,
): DatasetChanges {
  const child = findChild(dataset, childId);
  const familyId = draft.familyId.trim() === '' ? null : draft.familyId.trim();
  const shared = {
    familyId,
    status: draft.status,
    registeredOn: draft.registeredOn.trim() === '' ? null : draft.registeredOn,
  };

  return {
    participants: [
      {
        ...child,
        ...shared,
        code: draft.code.trim(),
        sex: draft.sex,
        languageExposure: toLanguageExposure(draft.languageExposure),
      },
      ...findCaregiver(dataset, child).map((caregiver) => ({ ...caregiver, ...shared })),
    ],
  };
}

/**
 * העברה לארכיון או שחזור ממנו. הרשומות, המפגשים וההקלטות נשמרים במלואם;
 * דבר אינו נמחק.
 */
export function buildArchiveChanges(
  dataset: StudyDataset,
  childId: string,
  archivedOn: IsoDate | null,
): DatasetChanges {
  const child = findChild(dataset, childId);
  return {
    participants: [
      { ...child, archivedOn },
      ...findCaregiver(dataset, child).map((caregiver) => ({ ...caregiver, archivedOn })),
    ],
  };
}
