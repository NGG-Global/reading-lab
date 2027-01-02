import type {
  AoiAnnotationStatus,
  ChildParticipant,
  ConditionType,
  CounterbalancingOrder,
  ExperimentalCondition,
  InterruptionReason,
  IsoDate,
  LanguageExposure,
  MappingStatus,
  H3Decision,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  Participant,
  ParticipantStatus,
  ParticipationStatus,
  PrintedLanguage,
  QualityFlag,
  QualityReviewStatus,
  Questionnaire,
  QuestionnaireStatus,
  Recording,
  RecordingAvailability,
  ResearchTask,
  Session,
  SessionCompletionReason,
  SessionStatus,
  Sex,
  StartCaptured,
  StoryId,
  StudyDataset,
  TaskCategory,
  TaskStatus,
  TurnAssistance,
} from '../models';
import type { LocalStudyRepository } from '../repositories';
import { addDays, diffInDays, toIsoDate } from '../utils/dates';
import { createSeededRandom, type SeededRandom } from '../utils/random';
import { summarizeParticipation } from './sessionConditions';
import {
  CONDITION_TYPES,
  COUNTERBALANCING_ORDERS,
  createStoryCatalogue,
  getPlannedSequence,
} from './studyProtocol';
import { buildDemoAoiSets } from './demoAoi';
import { buildDemoStimuli } from './demoStimuli';
import { buildDemoIntegrity } from './demoIntegrity';
import { buildDemoSpreadDecisions } from './demoSpreadDecisions';
import { assessH3 } from './h3Assessment';
import { CURRENT_PAGE_TURN_CODING_VERSION } from './pageTurnCoding';

/**
 * נתוני הדגמה סינתטיים.
 *
 * כל הרשומות נוצרות באופן אלגוריתמי ואינן מבוססות על נבדקים, על מפגשים או על
 * תוצאות אמיתיות. ההתפלגויות (גילים, שיעורי השלמה, משכי הקלטה), מספרי
 * הכפולות וציוני השאלון שרירותיים ונועדו להמחשת הממשק בלבד – אין להסיק מהם
 * דבר על המחקר, על הספרים או על סולם הציונים של שאלון CDI-III.
 */

export const DEMO_DYAD_COUNT = 40;
export const DEMO_SEED = 20_260_101;

/** מזהים בדויים של חוקרים, גרסת פרוטוקול וגרסת שאלון לצורכי הדגמה. */
export const DEMO_RESEARCHER_IDS = ['RA-01', 'RA-02', 'RA-03'] as const;
/** קוד החוקר/ת שבשמו/ה נרשמות תצפיות והכרעות במצב הדגמה, שבו אין כניסה למערכת. */
export const DEMO_REVIEWER_CODE = 'RA-01';
export const DEMO_PROTOCOL_VERSION = 'demo-1.0';
export const DEMO_QUESTIONNAIRE_VERSION = 'demo-1.0';

/** מספר כפולות שרירותי לתנאי שהוצג במלואו. אינו משקף את אורך הספרים בפועל. */
const DEMO_FULL_SPREADS = 12;
const DAYS_PER_MONTH = 30.4375;

/**
 * מקרי הקצה המתוסרטים, לפי המספר הסידורי של הילד/ה בנתוני ההדגמה.
 * מקרה שמספרו גדול מ-`dyadCount` אינו נוצר.
 */
export const DEMO_SCENARIOS = {
  /** הילד/ה סירב/ה להרכיב את המשקפיים: הניסוי התקיים, אף תנאי לא הוצג ואין הקלטות. */
  refusedGlasses: 3,
  partialParticipation: 5,
  twinA: 7,
  twinB: 8,
  restartedRecording: 10,
  conditionWithoutRecording: 11,
  recordingFileMissing: 14,
  recordingPendingTransfer: 15,
  orderDiffersFromAssignment: 16,
  fictionalScriptNotFirst: 17,
  noQuestionnaireRecord: 18,
  unknownSexAndExposure: 19,
  undocumentedSession: 20,
  /** ילד/ה שנוסף/ה לתיעוד וטרם תועד לו/ה ניסוי (הרישום והזימון במערכת אחרת). */
  noExperimentYet: 21,
  questionnaireZeroScore: 22,
  questionnaireScoresNotEntered: 23,
  corruptedRecordingAndFailedMapping: 24,
  /** ילד/ה שפרש/ה מהמחקר לפני הניסוי: אין רשומת ניסוי. */
  withdrawnBeforeExperiment: 26,
  /**
   * קידודי דפדוף (H3), שמוחלים על מפגש שהושלם של ילד/ה שכבר מופיע/ה כאן: שני
   * מקודדים לאותו תנאי (ללא הכרעה), ותנאי שבו לא היה דפדוף.
   */
  pageTurnTwoCoders: 16,
  pageTurnNoTurn: 17,
  /**
   * הכרעת H3 (שלב 10C), בסוף רשימת הילדים: תצפית שבה תחילת ההצגה לא צולמה; תצפית
   * שבה ספר הכתב המומצא לא הוצג פתוח באמצע; ושני קטעים בתנאי הכתב המומצא, שבראשון
   * הפעולה הראשונה נעשתה בסיוע ובשני נצפה דפדוף עצמאי. שלושתם ממתינים להכרעה ואינם
   * נכנסים לניתוח מעצמם.
   */
  h3StartNotCaptured: 38,
  h3NotOpenAtMiddle: 39,
  h3AssistedFirstTwoClips: 40,
  /**
   * תור הסיווג (שלב 10B.1): ניסוי מלפני יומיים שרוב קטעיו ממתינים לסיווג – קטע קצר
   * בתחילתו, ספר שהקלטתו נקטעה לשני קטעים, ושאר הספרים – ושני קטעים שכבר נסקרו: קטע
   * בדיקה וקטע שלא ניתן היה לקבוע את הספר שבו.
   */
  postSessionCodingQueue: 27,
  /**
   * ציר הכפולות (שלב 12), על מפגשים שהושלמו של ילדים שכבר מופיעים כאן: הקראה שנקטעה
   * לשני קטעים (הכפולה האחרונה בראשון נפתחת שוב בשני), חזרה לכפולה קודמת (שני
   * ביקורים באותה כפולה), כפולה שדולגה, ומקטע על גרסה קודמת של תמונה שהוחלפה.
   */
  spreadInterruptedClips: 10,
  spreadRevisit: 16,
  spreadSkipped: 17,
  spreadSupersededRevision: 16,
  /**
   * החלטות על כפולות (שלב 21A), על הילדים של ציר הכפולות: הכפולה שדולגה תועדה כלא
   * הוצגה, כפולה אחת הוחרגה בשל תקלה בהקלטה, והחרגה אחת בוטלה. בשאר הכפולות נשאר
   * "טרם נקבע אם הוצגה".
   */
  spreadDecisionSkipped: 17,
  spreadDecisionExcluded: 10,
  /**
   * תקינות הנתונים (שלב 21B): מבנה מחקרי למהדורה אחת (מקומה ברשימה), שבה הכפולה הראשונה
   * היא דפי בטנה והמספור המחקרי מתחיל אחריה; והחרגה של הביקור השני בכפולה שהילד/ה חזר/ה אליה.
   */
  structuredEdition: 2,
  excludedVisit: 16,
  /**
   * הגדרות AOI (שלב 16), לפי המקום ברצף במהדורה העברית הראשונה (3 היא הכפולה
   * הראשונה, שתמונתה כלולה גם בייצוא Pupil Cloud של ההדגמה): גרסה מאושרת עם טיוטה
   * חדשה שמבוססת עליה, טיוטה עם חפיפה בין טקסט לאיור שלא הוכרעה, וגרסה נבדקת.
   */
  aoiApprovedWithDraft: 3,
  aoiUnresolvedOverlap: 4,
  aoiReviewed: 5,
} as const;

/** חלק המפגשים שהושלמו שיש להם קידוד דפדוף בנתוני ההדגמה. שרירותי. */
const DEMO_PAGE_TURN_CODED_SHARE = 0.7;
/** חלק הילדים עם תצפית אחת ללא דגלים שכבר אושרה בהכרעה בנתוני ההדגמה. שרירותי. */
const DEMO_H3_APPROVED_SHARE = 0.6;

export interface DemoDatasetOptions {
  /** התאריך שביחס אליו נוצרים הנתונים. ברירת המחדל: היום. */
  referenceDate?: IsoDate;
  seed?: number;
  dyadCount?: number;
  /** שם התצוגה באנגלית של הספר השני. ברירת המחדל מוגדרת ב-`studyProtocol`. */
  secondStoryTitleEn?: string;
}

function code(prefix: string, index: number, width: number): string {
  return `RL-${prefix}-${String(index).padStart(width, '0')}`;
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/* ---------- תוכניות ביניים: מתארות ילד/ה ומפגשים לפני הקצאת מזהים ---------- */

interface RecordingPlan {
  availability: RecordingAvailability;
  durationSeconds: number | null;
  inCloud: boolean;
  qualityReview?: QualityReviewStatus;
  mapping?: MappingStatus;
  qualityFlags?: QualityFlag[];
  /**
   * תוצאת סקירת הסיווג, כשהקטע אינו משויך לתנאי שבו תוכנן. ללא ערך: הקטע אומת
   * בתנאי שבו תוכנן (ראו `demoClassification`).
   */
  classification?: 'pending' | 'test_clip' | 'cannot_determine';
}

interface ConditionPlan {
  type: ConditionType;
  storyId: StoryId | null;
  printedLanguage: PrintedLanguage | null;
  presentationOrder: number | null;
  participation: ParticipationStatus;
  spreadsPresented: number | null;
  interruptionReason: InterruptionReason | null;
  recordings: RecordingPlan[];
}

interface SessionPlan {
  status: SessionStatus;
  experimentDate: IsoDate;
  /** `false` – פרטי המפגש (גיל, חוקר/ת, גרסת פרוטוקול) לא תועדו. */
  documented: boolean;
  assignedOrder: CounterbalancingOrder | null;
  completionReason: SessionCompletionReason | null;
  interruptionReasons: InterruptionReason[];
  conditions: ConditionPlan[];
}

interface QuestionnairePlan {
  status: QuestionnaireStatus;
  scores: 'arbitrary' | 'not_entered' | 'includes_zero';
}

interface ChildPlan {
  status: ParticipantStatus;
  sex: Sex;
  familyId: string | null;
  codeSuffix: string;
  /** `true` – חולק/ת את מספר קוד הנבדק עם הילד/ה הקודם/ת (תאומים). */
  sharesCodeNumber: boolean;
  languageExposure: LanguageExposure[];
  ageAtFirstSession: number;
  /** הניסוי של הילד/ה: לכל היותר אחד. ריק – טרם תועד ניסוי. */
  sessions: SessionPlan[];
  questionnaire: QuestionnairePlan | null;
}

interface PlanContext {
  referenceDate: IsoDate;
  random: SeededRandom;
  order: CounterbalancingOrder;
}

function recordingPlan(random: SeededRandom, overrides: Partial<RecordingPlan> = {}): RecordingPlan {
  return {
    availability: 'available',
    durationSeconds: random.int(150, 480),
    inCloud: true,
    ...overrides,
  };
}

/** שלושת התנאים כפי שתוכננו בסדר האיזון, בהשתתפות מלאה והקלטה אחת לכל תנאי. */
function presentedConditions(order: CounterbalancingOrder, random: SeededRandom): ConditionPlan[] {
  return getPlannedSequence(order).map((planned) => ({
    type: planned.type,
    storyId: planned.storyId,
    printedLanguage: planned.printedLanguage,
    presentationOrder: planned.presentationOrder,
    participation: 'full',
    spreadsPresented: DEMO_FULL_SPREADS,
    interruptionReason: null,
    recordings: [recordingPlan(random)],
  }));
}

/** שלושת התנאים הצפויים ללא נתונים שנצפו: ניסוי שבו לא הוצג דבר, או ניסוי שלא תועד. */
function unobservedConditions(participation: ParticipationStatus): ConditionPlan[] {
  return CONDITION_TYPES.map((type) => ({
    type,
    storyId: null,
    printedLanguage: null,
    presentationOrder: null,
    participation,
    spreadsPresented: null,
    interruptionReason: null,
    recordings: [],
  }));
}

function findCondition(session: SessionPlan, order: number): ConditionPlan {
  const condition = session.conditions.find((c) => c.presentationOrder === order);
  if (!condition) {
    throw new RangeError(`לא נמצא תנאי במקום ${String(order)} בתוכנית ההדגמה.`);
  }
  return condition;
}

/** מסמן תנאי כהשתתפות חלקית, ואת התנאים שאחריו כתנאים שלא הוצגו. */
function interruptAt(
  session: SessionPlan,
  order: number,
  reason: InterruptionReason,
  spreads: number,
): void {
  for (const condition of session.conditions) {
    if (condition.presentationOrder === null || condition.presentationOrder < order) continue;
    if (condition.presentationOrder === order) {
      condition.participation = 'partial';
      condition.spreadsPresented = spreads;
      condition.interruptionReason = reason;
      for (const recording of condition.recordings) {
        recording.qualityFlags = ['short_duration'];
        recording.durationSeconds = Math.round((recording.durationSeconds ?? 0) / 3);
      }
    } else {
      condition.participation = 'none';
      condition.spreadsPresented = 0;
      condition.presentationOrder = null;
      condition.recordings = [];
    }
  }
  session.completionReason = 'ended_early';
}

function completedSession(context: PlanContext, daysAgo: number): SessionPlan {
  return {
    status: 'completed',
    experimentDate: addDays(context.referenceDate, -daysAgo),
    documented: true,
    assignedOrder: context.order,
    completionReason: 'protocol_completed',
    interruptionReasons: [],
    conditions: presentedConditions(context.order, context.random),
  };
}

/** מפגש שהתקיים אך הילד/ה סירב/ה להרכיב את המשקפיים: אף תנאי לא הוצג ואין הקלטות. */
function refusedGlassesSession(context: PlanContext, daysAgo: number): SessionPlan {
  return {
    ...completedSession(context, daysAgo),
    completionReason: 'not_started',
    interruptionReasons: ['refused_glasses'],
    conditions: unobservedConditions('none'),
  };
}

const SPONTANEOUS_INTERRUPTIONS: readonly InterruptionReason[] = [
  'child_fatigue',
  'loss_of_interest',
  'removed_glasses',
];

/**
 * הניסוי של הילד/ה, לפי מצבו/ה. הרישום והזימון מתנהלים במערכת אחרת: ילד/ה שטרם
 * השתתף/ה בניסוי מופיע/ה ללא רשומת ניסוי, ואין מפגשים מתוכננים או מבוטלים.
 */
function draftSessions(status: ParticipantStatus, context: PlanContext): SessionPlan[] {
  const { random } = context;
  switch (status) {
    case 'registered':
      return [];
    case 'active': {
      const session = completedSession(context, random.int(0, 45));
      if (random.next() < 0.12) {
        const reason = SPONTANEOUS_INTERRUPTIONS[random.int(0, SPONTANEOUS_INTERRUPTIONS.length - 1)];
        interruptAt(session, random.int(2, 3), reason ?? 'other', random.int(3, 9));
      }
      return [session];
    }
    case 'completed':
      return [completedSession(context, random.int(7, 45))];
    case 'withdrawn':
      if (random.next() < 0.5) {
        const session = completedSession(context, random.int(15, 45));
        interruptAt(session, 2, 'caregiver_request', random.int(2, 6));
        return [session];
      }
      // פרש/ה לפני הניסוי.
      return [];
  }
}

function draftLanguageExposure(random: SeededRandom): LanguageExposure[] {
  return random.weighted<LanguageExposure[]>([
    [[{ language: 'he', percent: 100 }], 45],
    [
      [
        { language: 'he', percent: 80 },
        { language: 'en', percent: 20 },
      ],
      20,
    ],
    [
      [
        { language: 'he', percent: 60 },
        { language: 'ru', percent: 40 },
      ],
      15,
    ],
    [
      [
        { language: 'he', percent: 70 },
        { language: 'ar', percent: 30 },
      ],
      10,
    ],
    [[], 10],
  ]);
}

function draftQuestionnaireStatus(
  status: ParticipantStatus,
  random: SeededRandom,
): QuestionnaireStatus {
  switch (status) {
    case 'registered':
      return 'not_sent';
    case 'active':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 60],
        ['sent', 35],
        ['not_sent', 5],
      ]);
    case 'completed':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 90],
        ['sent', 10],
      ]);
    case 'withdrawn':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 30],
        ['sent', 30],
        ['not_sent', 40],
      ]);
  }
}

function draftChild(context: PlanContext): ChildPlan {
  const { random } = context;
  const status = random.weighted<ParticipantStatus>([
    ['registered', 20],
    ['active', 35],
    ['completed', 38],
    ['withdrawn', 7],
  ]);
  return {
    status,
    sex: random.weighted<Sex>([
      ['female', 50],
      ['male', 50],
    ]),
    familyId: null,
    codeSuffix: '',
    sharesCodeNumber: false,
    languageExposure: draftLanguageExposure(random),
    ageAtFirstSession: roundToTenth(30 + random.next() * 7.9),
    sessions: draftSessions(status, context),
    questionnaire: { status: draftQuestionnaireStatus(status, random), scores: 'arbitrary' },
  };
}

/* ---------- מקרי קצה מתוסרטים ---------- */

type Scenario = (plan: ChildPlan, context: PlanContext) => void;

function otherOrder(order: CounterbalancingOrder): CounterbalancingOrder {
  // סדר שבו ספר הסיפור הראשון שונה, כך שהסטייה מההקצאה ניכרת כבר בתנאי השני.
  const swapped: Record<CounterbalancingOrder, CounterbalancingOrder> = {
    A: 'C',
    B: 'D',
    C: 'A',
    D: 'B',
  };
  return swapped[order];
}

const DEMO_TWIN_FAMILY_ID = code('F', 1, 3);

function twinScenario(suffix: 'A' | 'B', sex: Sex): Scenario {
  return (plan, context) => {
    plan.status = 'completed';
    plan.sex = sex;
    plan.familyId = DEMO_TWIN_FAMILY_ID;
    plan.codeSuffix = suffix;
    plan.sharesCodeNumber = suffix === 'B';
    plan.languageExposure = [
      { language: 'he', percent: 70 },
      { language: 'en', percent: 30 },
    ];
    plan.ageAtFirstSession = 33.5;
    // התאומים נבדקים באותו יום, כל אחד/ת בניסוי משלו/ה.
    plan.sessions = [completedSession(context, 24)];
    plan.questionnaire = { status: 'completed', scores: 'arbitrary' };
  };
}

const SCENARIOS: ReadonlyMap<number, Scenario> = new Map<number, Scenario>([
  [
    DEMO_SCENARIOS.h3StartNotCaptured,
    (plan, context) => {
      plan.status = 'active';
      plan.sessions = [completedSession(context, 25)];
    },
  ],
  [
    DEMO_SCENARIOS.h3NotOpenAtMiddle,
    (plan, context) => {
      plan.status = 'completed';
      plan.sessions = [completedSession(context, 14)];
      plan.questionnaire = { status: 'completed', scores: 'arbitrary' };
    },
  ],
  [
    DEMO_SCENARIOS.h3AssistedFirstTwoClips,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 22);
      // ההקלטה בתנאי הכתב המומצא נקטעה: שני קטעים, שניהם סווגו לתנאי.
      findCondition(session, 1).recordings = [
        recordingPlan(context.random, { durationSeconds: 70, qualityFlags: ['recording_interrupted'] }),
        recordingPlan(context.random),
      ];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.refusedGlasses,
    (plan, context) => {
      plan.status = 'completed';
      plan.sessions = [refusedGlassesSession(context, 30)];
      plan.questionnaire = { status: 'completed', scores: 'arbitrary' };
    },
  ],
  [
    DEMO_SCENARIOS.partialParticipation,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 12);
      interruptAt(session, 3, 'child_fatigue', 5);
      plan.sessions = [session];
    },
  ],
  [DEMO_SCENARIOS.twinA, twinScenario('A', 'female')],
  [DEMO_SCENARIOS.twinB, twinScenario('B', 'male')],
  [
    DEMO_SCENARIOS.restartedRecording,
    (plan, context) => {
      plan.status = 'completed';
      const session = completedSession(context, 35);
      // ההקלטה נקטעה והתחילה מחדש: שני קבצים לאותו תנאי.
      findCondition(session, 2).recordings = [
        recordingPlan(context.random, {
          durationSeconds: 95,
          qualityReview: 'requires_review',
          qualityFlags: ['recording_interrupted', 'short_duration'],
        }),
        recordingPlan(context.random, { qualityReview: 'approved', mapping: 'completed' }),
      ];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.postSessionCodingQueue,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 2);
      // הסיווג נעשה אחרי הניסוי, בצפייה בווידאו: קטע הבדיקה וקטע שלא ניתן לקבוע בו את
      // הספר כבר נסקרו, ושאר הקטעים ממתינים.
      findCondition(session, 1).recordings = [
        recordingPlan(context.random, { durationSeconds: 25, classification: 'test_clip' }),
        recordingPlan(context.random, { durationSeconds: 40, classification: 'pending' }),
        recordingPlan(context.random, { classification: 'pending' }),
      ];
      findCondition(session, 2).recordings = [
        recordingPlan(context.random, {
          durationSeconds: 80,
          qualityFlags: ['recording_interrupted'],
          classification: 'pending',
        }),
        recordingPlan(context.random, { classification: 'pending' }),
      ];
      findCondition(session, 3).recordings = [
        recordingPlan(context.random, { classification: 'cannot_determine' }),
        recordingPlan(context.random, { classification: 'pending' }),
      ];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.conditionWithoutRecording,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 18);
      // התנאי הוצג במלואו, אך לא נמצאה עבורו אף רשומת הקלטה.
      findCondition(session, 3).recordings = [];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.recordingFileMissing,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 20);
      findCondition(session, 1).recordings = [
        { availability: 'missing', durationSeconds: null, inCloud: false },
      ];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.recordingPendingTransfer,
    (plan, context) => {
      plan.status = 'active';
      const session = completedSession(context, 1);
      for (const condition of session.conditions) {
        condition.recordings = [
          { availability: 'pending_transfer', durationSeconds: null, inCloud: false },
        ];
      }
      plan.sessions = [session];
      plan.questionnaire = { status: 'sent', scores: 'arbitrary' };
    },
  ],
  [
    DEMO_SCENARIOS.orderDiffersFromAssignment,
    (plan, context) => {
      plan.status = 'completed';
      const session = completedSession(context, 28);
      session.conditions = presentedConditions(otherOrder(context.order), context.random);
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.fictionalScriptNotFirst,
    (plan, context) => {
      plan.status = 'completed';
      const session = completedSession(context, 26);
      // הכתב המומצא הוצג שני, אחרי ספר הסיפור הראשון.
      const fictionalScript = findCondition(session, 1);
      const firstStorybook = findCondition(session, 2);
      fictionalScript.presentationOrder = 2;
      firstStorybook.presentationOrder = 1;
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.noQuestionnaireRecord,
    (plan, context) => {
      plan.status = 'active';
      plan.sessions = [completedSession(context, 22)];
      plan.questionnaire = null;
    },
  ],
  [
    DEMO_SCENARIOS.unknownSexAndExposure,
    (plan) => {
      plan.sex = 'unknown';
      // השפות דווחו, אך אחוזי החשיפה לא דווחו.
      plan.languageExposure = [
        { language: 'he', percent: null },
        { language: 'ru', percent: null },
      ];
    },
  ],
  [
    DEMO_SCENARIOS.undocumentedSession,
    (plan, context) => {
      plan.status = 'active';
      plan.sessions = [
        {
          ...completedSession(context, 40),
          documented: false,
          completionReason: null,
          conditions: unobservedConditions('unknown'),
        },
      ];
      plan.questionnaire = { status: 'sent', scores: 'arbitrary' };
    },
  ],
  [
    DEMO_SCENARIOS.noExperimentYet,
    (plan) => {
      plan.status = 'registered';
      plan.sessions = [];
      plan.questionnaire = { status: 'not_sent', scores: 'arbitrary' };
    },
  ],
  [
    DEMO_SCENARIOS.questionnaireZeroScore,
    (plan, context) => {
      plan.status = 'completed';
      plan.sessions = [completedSession(context, 33)];
      plan.questionnaire = { status: 'completed', scores: 'includes_zero' };
    },
  ],
  [
    DEMO_SCENARIOS.questionnaireScoresNotEntered,
    (plan, context) => {
      plan.status = 'completed';
      plan.sessions = [completedSession(context, 31)];
      plan.questionnaire = { status: 'completed', scores: 'not_entered' };
    },
  ],
  [
    DEMO_SCENARIOS.corruptedRecordingAndFailedMapping,
    (plan, context) => {
      plan.status = 'completed';
      const session = completedSession(context, 44);
      findCondition(session, 1).recordings = [
        { availability: 'corrupted', durationSeconds: null, inCloud: true },
      ];
      // ההקלטה אושרה בבקרת האיכות, ובכל זאת המיפוי נכשל.
      findCondition(session, 2).recordings = [
        recordingPlan(context.random, { qualityReview: 'approved', mapping: 'failed' }),
      ];
      plan.sessions = [session];
    },
  ],
  [
    DEMO_SCENARIOS.withdrawnBeforeExperiment,
    (plan) => {
      plan.status = 'withdrawn';
      plan.sessions = [];
      plan.questionnaire = { status: 'not_sent', scores: 'arbitrary' };
    },
  ],
]);

/* ---------- מצב העיבוד של הקלטה ---------- */

function draftQualityReview(daysSinceSession: number, random: SeededRandom): QualityReviewStatus {
  return daysSinceSession <= 10
    ? random.weighted<QualityReviewStatus>([
        ['not_reviewed', 75],
        ['approved', 25],
      ])
    : random.weighted<QualityReviewStatus>([
        ['approved', 80],
        ['requires_review', 8],
        ['unusable', 7],
        ['not_reviewed', 5],
      ]);
}

function draftMapping(daysSinceSession: number, random: SeededRandom): MappingStatus {
  return daysSinceSession > 21
    ? random.weighted<MappingStatus>([
        ['completed', 72],
        ['in_progress', 15],
        ['not_started', 10],
        ['failed', 3],
      ])
    : random.weighted<MappingStatus>([
        ['completed', 25],
        ['in_progress', 35],
        ['not_started', 40],
      ]);
}

const REVIEW_FLAGS: readonly QualityFlag[] = [
  'poor_calibration',
  'gaze_data_loss',
  'glasses_displaced',
  'scene_camera_obstructed',
  'book_out_of_view',
];

function draftProcessing(
  plan: RecordingPlan,
  daysSinceSession: number,
  random: SeededRandom,
): Pick<Recording, 'qualityReview' | 'mapping' | 'aoiAnnotation' | 'qualityFlags'> {
  if (plan.availability !== 'available') {
    // קובץ שאינו זמין לא נבדק ולא מופה.
    return {
      qualityReview: 'not_reviewed',
      mapping: 'not_started',
      aoiAnnotation: 'not_started',
      qualityFlags: plan.qualityFlags ?? [],
    };
  }

  const qualityReview = plan.qualityReview ?? draftQualityReview(daysSinceSession, random);
  const flags = [...(plan.qualityFlags ?? [])];
  if (flags.length === 0 && (qualityReview === 'requires_review' || qualityReview === 'unusable')) {
    flags.push(REVIEW_FLAGS[random.int(0, REVIEW_FLAGS.length - 1)] ?? 'other');
  }

  if (qualityReview === 'unusable') {
    return {
      qualityReview,
      mapping: 'not_applicable',
      aoiAnnotation: 'not_applicable',
      qualityFlags: flags,
    };
  }
  if (qualityReview !== 'approved') {
    return { qualityReview, mapping: 'not_started', aoiAnnotation: 'not_started', qualityFlags: flags };
  }

  const mapping = plan.mapping ?? draftMapping(daysSinceSession, random);
  const aoiAnnotation: AoiAnnotationStatus =
    mapping === 'completed'
      ? random.weighted<AoiAnnotationStatus>([
          ['completed', 40],
          ['in_progress', 30],
          ['not_started', 30],
        ])
      : 'not_started';
  return { qualityReview, mapping, aoiAnnotation, qualityFlags: flags };
}

/**
 * סקירת הסיווג של קטע סינתטי. קטע שתוכנן בתנאי ושקובצו זמין "אומת" עם הספר והשפה
 * שתועדו לתנאי; קטע שקובצו אינו זמין, או שהתנאי שלו לא תועד, ממתין לסקירה (ונשאר
 * משויך לתנאי שבו נוצר). קטע עם `classification` אינו משויך לתנאי.
 */
function demoClassification(
  plan: RecordingPlan,
  condition: ExperimentalCondition,
): Pick<Recording, 'conditionId' | 'classificationStatus' | 'observedStoryId' | 'observedPrintedLanguage'> {
  if (plan.classification) {
    return {
      conditionId: null,
      classificationStatus: plan.classification,
      observedStoryId: null,
      observedPrintedLanguage: null,
    };
  }
  const language = condition.printedLanguage;
  const documented =
    language !== null && (language === 'fictional_script') === (condition.storyId === null);
  if (plan.availability === 'available' && documented) {
    return {
      conditionId: condition.id,
      classificationStatus: 'verified',
      observedStoryId: condition.storyId,
      observedPrintedLanguage: language,
    };
  }
  return {
    conditionId: condition.id,
    classificationStatus: 'pending',
    observedStoryId: null,
    observedPrintedLanguage: null,
  };
}

function sessionParticipation(
  status: SessionStatus,
  conditions: readonly ExperimentalCondition[],
): ParticipationStatus {
  switch (status) {
    case 'completed':
      return summarizeParticipation(conditions);
    case 'cancelled':
      return 'none';
    case 'scheduled':
      return 'unknown';
  }
}

/** מזהה בדוי בתבנית שאינה דומה למזהה אמיתי של Pupil Cloud. */
/**
 * מועד התחלה סינתטי (UTC) ביום המפגש: שעת הפתיחה נגזרת ממספר המפגש, וכל תנאי
 * וכל הקלטה נוספת מתחילים מאוחר יותר. בשעות אלה התאריך בירושלים זהה לתאריך המפגש.
 */
function demoRecordedAt(
  experimentDate: IsoDate,
  sessionIndex: number,
  presentationOrder: number | null,
  recordingIndex: number,
): string {
  const minutes =
    (6 + (sessionIndex % 5)) * 60 + ((presentationOrder ?? 4) - 1) * 12 + recordingIndex * 5;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${experimentDate}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00Z`;
}

/**
 * מזהה Pupil Cloud סינתטי בעליל בתבנית UUID, כמו מזהה הקלטה אמיתי, כדי שאפשר יהיה להדגים
 * שיוך וידאו מתיקיית ייצוא לפי info.json (שלב 15). האפסים בתחילתו מסמנים שאינו אמיתי.
 */
function demoCloudId(random: SeededRandom): string {
  return `00000000-0000-4000-8000-000000${random.int(0, 0xffffff).toString(16).padStart(6, '0')}`;
}

function demoScores(
  plan: QuestionnairePlan,
  random: SeededRandom,
): Pick<Questionnaire, 'vocabularyScore' | 'grammaticalComplexityScore' | 'languageUseScore'> {
  if (plan.status !== 'completed' || plan.scores === 'not_entered') {
    return { vocabularyScore: null, grammaticalComplexityScore: null, languageUseScore: null };
  }
  // ערכים שרירותיים בלבד; אינם משקפים את טווח הציונים של השאלון.
  return {
    vocabularyScore: random.int(5, 40),
    grammaticalComplexityScore: plan.scores === 'includes_zero' ? 0 : random.int(1, 10),
    languageUseScore: random.int(1, 10),
  };
}

const TASK_TEMPLATES: readonly {
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  dueInDays: number | null;
}[] = [
  { title: 'בקרת איכות להקלטות מהשבוע האחרון', category: 'quality_review', status: 'in_progress', dueInDays: 2 },
  { title: 'שליחת תזכורת להורים שטרם מילאו את שאלון CDI-III', category: 'questionnaires', status: 'open', dueInDays: 3 },
  { title: 'קישור הקלטות מ-Pupil Cloud לניסויים מהשבוע האחרון', category: 'sessions', status: 'open', dueInDays: 5 },
  { title: 'מיפוי הקלטות שאושרו בבקרת האיכות', category: 'mapping', status: 'in_progress', dueInDays: 7 },
  { title: 'השלמת סדר הספרים בניסויים שתועדו בלעדיו', category: 'sessions', status: 'open', dueInDays: 10 },
  { title: 'בדיקה חוזרת של הקלטות שסומנו כדורשות בדיקה', category: 'quality_review', status: 'open', dueInDays: null },
  { title: 'כיול משקפי מעקב העיניים לפני סבב הניסויים', category: 'sessions', status: 'done', dueInDays: -6 },
  { title: 'עדכון נוהל המיפוי לספרי המחקר', category: 'mapping', status: 'done', dueInDays: -12 },
];

/* ---------- קידוד הדפדוף הראשון (H3) ---------- */

/** מועד סקירה סינתטי: שעה קבועה ביום הקידוד (UTC), ללא שימוש במחולל האקראי. */
function demoReviewedAt(codedOn: IsoDate): string {
  return `${codedOn}T08:30:00.000Z`;
}

interface DemoObservation {
  direction: PageTurnDirection;
  assistance: TurnAssistance;
  startCaptured: StartCaptured;
  presentedOpenAtMiddle?: OpenAtMiddle;
  firstTurnTimeMs: number | null;
  coderId: string;
  daysAfter: number;
  /** מיקום הקטע בתנאי (מ-0). ללא ערך – הקטע הראשון. */
  clipIndex?: number;
}

/**
 * תצפיות דפדוף סינתטיות בגרסת קידוד 2. הכיוונים, המועדים ושיעור הקידוד שרירותיים
 * לחלוטין ואינם משקפים תוצאות. נוצרים במחולל אקראי נפרד, כך ששאר ערכי ההדגמה
 * אינם משתנים.
 */
function draftPageTurnCodings(
  dataset: Pick<StudyDataset, 'sessions' | 'conditions' | 'recordings'>,
  referenceDate: IsoDate,
  random: SeededRandom,
): PageTurnCoding[] {
  const codings: PageTurnCoding[] = [];
  const childOf = (scenario: number) => code('C', scenario, 3);
  const scripted = new Map<string, (sequence: number) => DemoObservation[]>([
    [
      childOf(DEMO_SCENARIOS.pageTurnTwoCoders),
      () => [
        { direction: 'left_to_right', assistance: 'independent', startCaptured: 'yes', firstTurnTimeMs: 14_250, coderId: 'RA-01', daysAfter: 2 },
        { direction: 'unclear', assistance: 'unknown', startCaptured: 'yes', firstTurnTimeMs: null, coderId: 'RA-02', daysAfter: 2 },
      ],
    ],
    [
      childOf(DEMO_SCENARIOS.pageTurnNoTurn),
      () => [
        { direction: 'no_turn', assistance: 'unknown', startCaptured: 'yes', firstTurnTimeMs: null, coderId: 'RA-03', daysAfter: 1 },
      ],
    ],
    [
      childOf(DEMO_SCENARIOS.h3StartNotCaptured),
      () => [
        { direction: 'left_to_right', assistance: 'independent', startCaptured: 'no', firstTurnTimeMs: 2_400, coderId: 'RA-02', daysAfter: 3 },
      ],
    ],
    [
      childOf(DEMO_SCENARIOS.h3NotOpenAtMiddle),
      () => [
        { direction: 'right_to_left', assistance: 'independent', startCaptured: 'yes', presentedOpenAtMiddle: 'no', firstTurnTimeMs: 21_800, coderId: 'RA-01', daysAfter: 2 },
      ],
    ],
    [
      childOf(DEMO_SCENARIOS.h3AssistedFirstTwoClips),
      () => [
        { direction: 'left_to_right', assistance: 'assisted', startCaptured: 'yes', firstTurnTimeMs: 9_400, coderId: 'RA-03', daysAfter: 1 },
        { direction: 'right_to_left', assistance: 'independent', startCaptured: 'no', firstTurnTimeMs: 4_200, coderId: 'RA-03', daysAfter: 1, clipIndex: 1 },
      ],
    ],
  ]);

  for (const session of dataset.sessions) {
    const date = session.experimentDate;
    if (session.status !== 'completed' || date === null) continue;
    // הקידוד נעשה אחרי המפגש: מפגשים מהימים האחרונים טרם קודדו.
    if (diffInDays(date, referenceDate) < 3) continue;
    const condition = dataset.conditions.find(
      (candidate) => candidate.sessionId === session.id && candidate.type === 'fictional_script',
    );
    if (condition?.participation !== 'full' && condition?.participation !== 'partial') continue;
    const clips = dataset.recordings.filter(
      (candidate) => candidate.conditionId === condition.id && candidate.availability === 'available',
    );

    const add = (observation: DemoObservation) => {
      const recording = clips[observation.clipIndex ?? 0];
      const maxTimeMs =
        recording?.durationSeconds === null || recording === undefined
          ? 0
          : recording.durationSeconds * 1000 - 1000;
      const codedOn = addDays(date, observation.daysAfter);
      const codedOnBounded = codedOn > referenceDate ? referenceDate : codedOn;
      const time = observation.firstTurnTimeMs;
      codings.push({
        id: code('PT', codings.length + 1, 3),
        conditionId: condition.id,
        recordingId: recording?.id ?? null,
        direction: observation.direction,
        presentedOpenAtMiddle: observation.presentedOpenAtMiddle ?? 'yes',
        firstTurnTimeMs: recording && time !== null && time < maxTimeMs ? time : null,
        startCaptured: observation.startCaptured,
        assistance: observation.assistance,
        coderId: observation.coderId,
        codingVersion: CURRENT_PAGE_TURN_CODING_VERSION,
        codedOn: codedOnBounded,
        reviewedAt: demoReviewedAt(codedOnBounded),
        archivedOn: null,
      });
    };

    const scenario = scripted.get(session.childId);
    if (scenario) {
      scenario(session.sequence).forEach(add);
      continue;
    }
    if (random.next() >= DEMO_PAGE_TURN_CODED_SHARE) continue;

    const direction = random.weighted<PageTurnDirection>([
      ['left_to_right', 55],
      ['right_to_left', 25],
      ['no_turn', 10],
      ['unclear', 10],
    ]);
    const turned = direction === 'left_to_right' || direction === 'right_to_left';
    const maxTimeMs = Math.min(90_000, (clips[0]?.durationSeconds ?? 0) * 1000 - 1000);
    add({
      direction,
      assistance: turned
        ? random.weighted<TurnAssistance>([
            ['independent', 88],
            ['assisted', 8],
            ['unknown', 4],
          ])
        : 'unknown',
      startCaptured: random.weighted<StartCaptured>([
        ['yes', 90],
        ['unknown', 5],
        ['no', 5],
      ]),
      presentedOpenAtMiddle: random.weighted<OpenAtMiddle>([
        ['yes', 85],
        ['unknown', 10],
        ['no', 5],
      ]),
      firstTurnTimeMs: turned && maxTimeMs > 3000 ? random.int(3000, maxTimeMs) : null,
      coderId: DEMO_RESEARCHER_IDS[random.int(0, DEMO_RESEARCHER_IDS.length - 1)] ?? 'RA-01',
      daysAfter: random.int(1, 6),
    });
  }
  return codings;
}

/**
 * הכרעות H3 סינתטיות: חלק מהילדים שיש להם תצפית אחת בלי דגל לבדיקה כבר אושרו,
 * ותצפית "אין דפדוף" אושרה כתצפית הפרוטוקול. מקרים שמחייבים בדיקה (תרחישי 10C,
 * שני מקודדים) נשארים ללא הכרעה. אין כאן הכרעה אוטומטית של האפליקציה: אלה רשומות
 * הדגמה שמייצגות הכרעות של צוות המחקר.
 */
function draftH3Decisions(
  dataset: StudyDataset,
  referenceDate: IsoDate,
  random: SeededRandom,
): H3Decision[] {
  const decisions: H3Decision[] = [];
  const noTurnChild = code('C', DEMO_SCENARIOS.pageTurnNoTurn, 3);
  for (const assessment of assessH3(dataset)) {
    if (assessment.outcome.status !== 'excluded') continue;
    if (assessment.outcome.reason !== 'pending_approval') continue;
    const [observation] = assessment.observations;
    if (!observation || assessment.observations.length !== 1) continue;
    const scripted = assessment.child.id === noTurnChild;
    if (!scripted && random.next() >= DEMO_H3_APPROVED_SHARE) continue;
    const decidedOn = addDays(observation.coding.codedOn, scripted ? 1 : random.int(0, 3));
    decisions.push({
      id: code('H3', decisions.length + 1, 3),
      childId: assessment.child.id,
      outcome: 'approved',
      codingId: observation.coding.id,
      reason: null,
      decidedBy: scripted
        ? 'RA-01'
        : (DEMO_RESEARCHER_IDS[random.int(0, DEMO_RESEARCHER_IDS.length - 1)] ?? 'RA-01'),
      decidedAt: `${decidedOn > referenceDate ? referenceDate : decidedOn}T12:00:00.000Z`,
      archivedOn: null,
    });
  }
  return decisions;
}

/** יוצר מערך נתוני הדגמה סינתטי ודטרמיניסטי (אותו קלט מניב תמיד אותו פלט). */
export function generateDemoDataset(options: DemoDatasetOptions = {}): StudyDataset {
  const referenceDate = options.referenceDate ?? toIsoDate(new Date());
  const dyadCount = options.dyadCount ?? DEMO_DYAD_COUNT;
  const random = createSeededRandom(options.seed ?? DEMO_SEED);

  const participants: Participant[] = [];
  const sessions: Session[] = [];
  const conditions: ExperimentalCondition[] = [];
  const recordings: Recording[] = [];
  const questionnaires: Questionnaire[] = [];
  let codeNumber = 0;

  for (let index = 1; index <= dyadCount; index += 1) {
    const order = COUNTERBALANCING_ORDERS[(index - 1) % COUNTERBALANCING_ORDERS.length] ?? 'A';
    const context: PlanContext = { referenceDate, random, order };
    const plan = draftChild(context);
    SCENARIOS.get(index)?.(plan, context);

    const dyadId = code('D', index, 3);
    const childId = code('C', index, 3);
    if (!plan.sharesCodeNumber) codeNumber += 1;

    const firstSessionDate = plan.sessions[0]?.experimentDate ?? referenceDate;
    // הרישום מתנהל במערכת אחרת, ולכן אין תאריך רישום.
    const registeredOn = null;

    const child: ChildParticipant = {
      id: childId,
      dyadId,
      familyId: plan.familyId,
      role: 'child',
      // קוד הנבדק נשמר כמחרוזת: אפסים מובילים וסיומת אות נשמרים כפי שהם.
      code: `${String(codeNumber).padStart(3, '0')}${plan.codeSuffix}`,
      sex: plan.sex,
      languageExposure: plan.languageExposure,
      status: plan.status,
      registeredOn,
      archivedOn: null,
    };
    participants.push(child, {
      id: code('P', index, 3),
      dyadId,
      familyId: plan.familyId,
      role: 'caregiver',
      status: plan.status,
      registeredOn,
      archivedOn: null,
    });

    let firstCompletedSessionId: string | null = null;
    let lastCompletedSessionDate: IsoDate | null = null;

    plan.sessions.forEach((sessionPlan, sessionIndex) => {
      const sessionId = code('S', sessions.length + 1, 4);
      const daysSinceSession = diffInDays(sessionPlan.experimentDate, referenceDate);
      const monthsSinceFirst =
        diffInDays(firstSessionDate, sessionPlan.experimentDate) / DAYS_PER_MONTH;

      const sessionConditions = sessionPlan.conditions.map((conditionPlan): ExperimentalCondition => {
        const condition: ExperimentalCondition = {
          id: code('X', conditions.length + 1, 4),
          sessionId,
          type: conditionPlan.type,
          storyId: conditionPlan.storyId,
          printedLanguage: conditionPlan.printedLanguage,
          presentationOrder: conditionPlan.presentationOrder,
          participation: conditionPlan.participation,
          spreadsPresented: conditionPlan.spreadsPresented,
          interruptionReason: conditionPlan.interruptionReason,
        };
        conditions.push(condition);

        conditionPlan.recordings.forEach((recording, recordingIndex) => {
          recordings.push({
            id: code('R', recordings.length + 1, 4),
            pupilCloudId: recording.inCloud ? demoCloudId(random) : null,
            sessionId,
            durationSeconds: recording.durationSeconds,
            // מועד התחלה רק להקלטה שבענן, ממוקם ביום המפגש ללא שימוש במחולל האקראי –
            // כך שאר ערכי הדמו אינם משתנים.
            recordedAt: recording.inCloud
              ? demoRecordedAt(
                  sessionPlan.experimentDate,
                  sessions.length,
                  conditionPlan.presentationOrder,
                  recordingIndex,
                )
              : null,
            availability: recording.availability,
            ...draftProcessing(recording, daysSinceSession, random),
            ...demoClassification(recording, condition),
          });
        });
        return condition;
      });

      const conditionReasons = sessionConditions
        .map((condition) => condition.interruptionReason)
        .filter((reason): reason is InterruptionReason => reason !== null);

      sessions.push({
        id: sessionId,
        childId,
        sequence: sessionIndex + 1,
        status: sessionPlan.status,
        experimentDate: sessionPlan.experimentDate,
        ageMonths: sessionPlan.documented
          ? roundToTenth(plan.ageAtFirstSession + monthsSinceFirst)
          : null,
        researcherId: sessionPlan.documented
          ? (DEMO_RESEARCHER_IDS[random.int(0, DEMO_RESEARCHER_IDS.length - 1)] ?? null)
          : null,
        protocolVersion: sessionPlan.documented ? DEMO_PROTOCOL_VERSION : null,
        assignedOrder: sessionPlan.assignedOrder,
        participation: sessionParticipation(sessionPlan.status, sessionConditions),
        completionReason: sessionPlan.completionReason,
        interruptionReasons: [...new Set([...sessionPlan.interruptionReasons, ...conditionReasons])],
      });

      if (sessionPlan.status === 'completed') {
        firstCompletedSessionId ??= sessionId;
        lastCompletedSessionDate = sessionPlan.experimentDate;
      }
    });

    if (plan.questionnaire) {
      const completedOn =
        plan.questionnaire.status === 'completed'
          ? addDays(lastCompletedSessionDate ?? addDays(referenceDate, -20), random.int(0, 6))
          : null;
      questionnaires.push({
        id: code('Q', questionnaires.length + 1, 3),
        childId,
        sessionId: firstCompletedSessionId,
        type: 'CDI-III',
        version: DEMO_QUESTIONNAIRE_VERSION,
        status: plan.questionnaire.status,
        completedOn: completedOn !== null && completedOn > referenceDate ? referenceDate : completedOn,
        ...demoScores(plan.questionnaire, random),
      });
    }
  }

  const pageTurnCodings = draftPageTurnCodings(
    { sessions, conditions, recordings },
    referenceDate,
    createSeededRandom((options.seed ?? DEMO_SEED) + 1),
  );

  const tasks: ResearchTask[] = TASK_TEMPLATES.map((template, index) => ({
    id: code('T', index + 1, 3),
    title: template.title,
    category: template.category,
    status: template.status,
    dueOn: template.dueInDays === null ? null : addDays(referenceDate, template.dueInDays),
    assigneeId: null,
    participantId: null,
    recordingId: null,
  }));

  const dataset: StudyDataset = {
    origin: 'synthetic',
    asOf: referenceDate,
    stories: createStoryCatalogue(
      options.secondStoryTitleEn === undefined
        ? {}
        : { secondStoryTitleEn: options.secondStoryTitleEn },
    ),
    participants,
    sessions,
    conditions,
    recordings,
    questionnaires,
    tasks,
    pageTurnCodings,
    h3Decisions: [],
    ...buildDemoStimuli(
      {
        referenceDate,
        sessions,
        conditions,
        recordings,
        childIdOf: (index) => code('C', index, 3),
        idOf: code,
      },
      {
        interruptedClips: DEMO_SCENARIOS.spreadInterruptedClips,
        revisit: DEMO_SCENARIOS.spreadRevisit,
        skipped: DEMO_SCENARIOS.spreadSkipped,
        supersededRevision: DEMO_SCENARIOS.spreadSupersededRevision,
      },
    ),
    // סביבת הניתוח נבנית בעמוד "הכנה לניתוח" מקובצי ההדגמה; היא מתחילה ריקה.
    analysisRuns: [],
    analysisSourceFiles: [],
    analysisLabelAssignments: [],
    analysisReferenceConfirmations: [],
    analysisCoordinateVerifications: [],
    analysisAoiVersions: [],
    analysisSectionReviews: [],
    analysisReviewHistory: [],
    analysisSessionChoices: [],
    analysisExports: [],
    aoiSets: [],
    spreadDecisions: [],
    editionStructures: [],
    integrityDecisions: [],
  };
  return {
    ...dataset,
    spreadDecisions: buildDemoSpreadDecisions(dataset, (index) => code('C', index, 3), {
      skipped: DEMO_SCENARIOS.spreadDecisionSkipped,
      excluded: DEMO_SCENARIOS.spreadDecisionExcluded,
    }),
    ...buildDemoIntegrity(dataset, (index) => code('C', index, 3), {
      structuredEdition: DEMO_SCENARIOS.structuredEdition,
      excludedVisitChild: DEMO_SCENARIOS.excludedVisit,
    }),
    aoiSets: buildDemoAoiSets(
      { referenceDate, stimulusEditions: dataset.stimulusEditions, referenceImages: dataset.referenceImages, idOf: code },
      {
        approvedWithDraft: DEMO_SCENARIOS.aoiApprovedWithDraft,
        unresolvedOverlap: DEMO_SCENARIOS.aoiUnresolvedOverlap,
        reviewed: DEMO_SCENARIOS.aoiReviewed,
      },
    ),
    h3Decisions: draftH3Decisions(
      dataset,
      referenceDate,
      createSeededRandom((options.seed ?? DEMO_SEED) + 2),
    ),
  };
}

/** טוען נתוני הדגמה סינתטיים אל מאגר הנתונים, במקום הנתונים הקיימים. */
export async function loadDemoData(
  repository: LocalStudyRepository,
  options: DemoDatasetOptions = {},
): Promise<void> {
  await repository.replaceDataset(generateDemoDataset(options));
}
