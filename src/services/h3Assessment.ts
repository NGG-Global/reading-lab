import type {
  ChildParticipant,
  ExperimentalCondition,
  H3Decision,
  H3DecisionReason,
  H3ExclusionReason,
  H3Flag,
  PageTurnCoding,
  Recording,
  Session,
  StudyDataset,
} from '../models';
import { excludeArchived } from './archive';
import {
  compareKnownFirst,
  deriveHebrewConsistent,
  firstTurnOf,
  instantOf,
  type ObservedFirstTurn,
} from './pageTurnCoding';
import { listChildren } from './participants';
import { toCsv, type CsvCell } from './csv';
import { CSV_MIME_TYPE, type ExportFile } from './exportCsv';

export type { H3ExclusionReason, H3Flag } from '../models';

/*
 * הכרעה וזכאות להשערה H3 (שלב 10C).
 *
 * הילד/ה הוא/היא היחידה הסטטיסטית: לכל ילד/ה תוצאה אחת לכל היותר, גם כשיש כמה
 * קטעים, כמה מפגשים או כמה סוקרים. `hebrew_consistent` נגזר רק מתצפית שאושרה
 * במפורש, שהיא דפדוף עצמאי ותקף. מקרה שאינו חד-משמעי מסומן לבדיקה ולעולם אינו
 * מוכרע אוטומטית; ובכל מקרה שאינו תקף או ממתין הערך חסר.
 *
 * הזכאות אינה תלויה במיפוי, בבקרת האיכות של התנאים האחרים או בשאלון CDI-III.
 * ילד/ה שפרש/ה מהמחקר מוחרג/ת (כלל זמני, docs/data-model.md, שאלה פתוחה 30).
 * סדר כרונולוגי נקבע לפי מספר המפגש, רגע תחילת הקטע וזמן הנגן – לעולם לא לפי מזהה.
 */

export const H3_FLAGS = [
  'assisted_first_action',
  'start_not_captured',
  'chronology_uncertain',
  'later_clip',
  'non_standard_presentation',
  'multiple_sessions',
  'conflicting_observations',
  'multiple_decisions',
] as const satisfies readonly H3Flag[];

export const H3_DECISION_REASONS = [
  'first_observed_turn',
  'start_verified',
  'presentation_verified',
  'first_independent_after_assisted',
  'consensus_review',
  'protocol_session',
  'protocol_deviation',
  'video_insufficient',
  'other',
] as const satisfies readonly H3DecisionReason[];

/** תצפית אחת במקומה הכרונולוגי. */
export interface H3Observation {
  coding: PageTurnCoding;
  session: Session;
  condition: ExperimentalCondition;
  /** הקטע שבו נצפתה הפעולה. `null` – לא צוין. */
  recording: Recording | null;
  /** מקום הקטע בין קטעי התנאי לפי רגע ההתחלה (מ-1). `null` – לא ידוע. */
  clipPosition: number | null;
  /** מספר הקטעים שסווגו לתנאי. */
  clipCount: number;
  firstTurn: ObservedFirstTurn;
  /** דגלים של התצפית עצמה. */
  flags: H3Flag[];
}

export type H3Outcome =
  | {
      status: 'eligible';
      observation: H3Observation;
      firstTurn: 'left_to_right' | 'right_to_left';
      hebrewConsistent: 0 | 1;
      conventionVersion: string;
    }
  | { status: 'excluded'; reason: H3ExclusionReason; details: string[] };

export interface H3ChildAssessment {
  child: ChildParticipant;
  /** התצפיות הפעילות של הילד/ה, לפי סדר כרונולוגי. */
  observations: H3Observation[];
  /** דגלים ברמת הילד/ה (כמה מפגשים, תצפיות סותרות, פעולה ראשונה בסיוע). */
  childFlags: H3Flag[];
  /** ההכרעה הפעילה. `null` – אין הכרעה (או שיש כמה, ראו `multiple_decisions`). */
  decision: H3Decision | null;
  outcome: H3Outcome;
}

/* ---------- סדר כרונולוגי ---------- */

function clipOrder(recordings: readonly Recording[]): Recording[] {
  // מיון יציב: קטע ללא מועד התחלה נשאר בסוף, בסדר מערך הנתונים.
  return [...recordings].sort((a, b) =>
    compareKnownFirst(instantOf(a.recordedAt), instantOf(b.recordedAt)),
  );
}

/** האם סדר הקטעים של תנאי אינו ודאי: קטע ללא מועד, או שני קטעים באותו רגע. */
function isChronologyUncertain(clips: readonly Recording[]): boolean {
  if (clips.length < 2) return false;
  const instants = clips.map((clip) => instantOf(clip.recordedAt));
  if (instants.some((instant) => instant === null)) return true;
  return new Set(instants).size !== instants.length;
}

function observationFlags(
  coding: PageTurnCoding,
  clips: readonly Recording[],
  clipPosition: number | null,
): H3Flag[] {
  const flags: H3Flag[] = [];
  if (coding.startCaptured !== 'yes') flags.push('start_not_captured');
  if (clips.length > 1 && (coding.recordingId === null || isChronologyUncertain(clips))) {
    flags.push('chronology_uncertain');
  } else if (clipPosition !== null && clipPosition > 1) {
    // קטע מוקדם יותר של אותו תנאי עשוי להכיל את הפעולה הראשונה.
    flags.push('later_clip');
  }
  if (coding.presentedOpenAtMiddle !== 'yes') flags.push('non_standard_presentation');
  return flags;
}

/**
 * האם שתי תצפיות שונות במה שנצפה: קטע, כיוון, סיוע, תיעוד תחילת ההצגה או אופן
 * ההגשה. הבדל בזמן הנגן בלבד אינו סתירה (הזמן אינו מדויק לרמת פריים).
 */
function differs(a: PageTurnCoding, b: PageTurnCoding): boolean {
  return (
    a.recordingId !== b.recordingId ||
    a.direction !== b.direction ||
    (a.assistance ?? null) !== (b.assistance ?? null) ||
    (a.startCaptured ?? null) !== (b.startCaptured ?? null) ||
    a.presentedOpenAtMiddle !== b.presentedOpenAtMiddle
  );
}

/** התצפיות הפעילות של ילד/ה בתנאי הכתב המומצא, לפי סדר כרונולוגי. */
export function listChildObservations(dataset: StudyDataset, childId: string): H3Observation[] {
  const sessions = dataset.sessions
    .filter((session) => session.childId === childId)
    .sort((a, b) => a.sequence - b.sequence);
  const observations: H3Observation[] = [];

  for (const session of sessions) {
    const condition = dataset.conditions.find(
      (candidate) => candidate.sessionId === session.id && candidate.type === 'fictional_script',
    );
    if (!condition) continue;
    const clips = clipOrder(
      dataset.recordings.filter((recording) => recording.conditionId === condition.id),
    );
    const codings = dataset.pageTurnCodings.filter(
      (coding) => coding.conditionId === condition.id && coding.archivedOn === null,
    );
    const placed = codings.map((coding, index) => {
      const recording =
        coding.recordingId === null
          ? null
          : (dataset.recordings.find((candidate) => candidate.id === coding.recordingId) ?? null);
      const clipIndex = recording === null ? -1 : clips.indexOf(recording);
      const clipPosition =
        clipIndex === -1 || instantOf(recording?.recordedAt ?? null) === null
          ? null
          : clipIndex + 1;
      return {
        index,
        observation: {
          coding,
          session,
          condition,
          recording,
          clipPosition,
          clipCount: clips.length,
          firstTurn: firstTurnOf(coding),
          flags: observationFlags(coding, clips, clipPosition),
        },
      };
    });
    placed.sort(
      (a, b) =>
        compareKnownFirst(a.observation.clipPosition, b.observation.clipPosition) ||
        compareKnownFirst(
          a.observation.coding.firstTurnTimeMs,
          b.observation.coding.firstTurnTimeMs,
        ) ||
        a.index - b.index,
    );
    observations.push(...placed.map((entry) => entry.observation));
  }
  return observations;
}

function childLevelFlags(observations: readonly H3Observation[]): H3Flag[] {
  const flags: H3Flag[] = [];
  const [first, ...rest] = observations;
  if (first && rest.length > 0 && first.firstTurn === 'assisted') {
    flags.push('assisted_first_action');
  }
  if (new Set(observations.map((observation) => observation.session.id)).size > 1) {
    flags.push('multiple_sessions');
  }
  if (
    observations.some((a, index) =>
      observations.slice(index + 1).some((b) => differs(a.coding, b.coding)),
    )
  ) {
    flags.push('conflicting_observations');
  }
  return flags;
}

/** האם אישור תצפית זו מחייב נימוק: יש דגל ברמת הילד/ה או בתצפית עצמה. */
export function isReasonRequired(
  assessment: Pick<H3ChildAssessment, 'childFlags'>,
  observation: Pick<H3Observation, 'flags'> | null,
): boolean {
  return assessment.childFlags.length > 0 || (observation?.flags.length ?? 0) > 0;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** האם תצפית נסקרה או תוקנה אחרי ההכרעה. */
function changedAfter(observations: readonly H3Observation[], decision: H3Decision): boolean {
  const decidedAt = instantOf(decision.decidedAt);
  if (decidedAt === null) return true;
  return observations.some((observation) => {
    const reviewedAt = instantOf(observation.coding.reviewedAt);
    return reviewedAt !== null && reviewedAt > decidedAt;
  });
}

function outcomeOf(
  observations: readonly H3Observation[],
  childFlags: readonly H3Flag[],
  decision: H3Decision | null,
  decisionCount: number,
): H3Outcome {
  const excluded = (reason: H3ExclusionReason, details: readonly string[] = []): H3Outcome => ({
    status: 'excluded',
    reason,
    details: [...details],
  });
  const allFlags = unique([
    ...childFlags,
    ...observations.flatMap((observation) => observation.flags),
  ]);

  if (decisionCount > 1) return excluded('needs_adjudication', ['multiple_decisions']);
  if (observations.length === 0 && decision === null) return excluded('not_reviewed');
  if (decision === null) {
    return allFlags.length > 0
      ? excluded('needs_adjudication', allFlags)
      : excluded('pending_approval');
  }
  if (changedAfter(observations, decision)) return excluded('decision_outdated');
  if (decision.outcome === 'excluded') {
    return excluded('excluded_by_decision', decision.reason === null ? [] : [decision.reason]);
  }

  const selected = observations.find((observation) => observation.coding.id === decision.codingId);
  if (!selected) return excluded('decision_outdated');
  if (isReasonRequired({ childFlags: [...childFlags] }, selected) && decision.reason === null) {
    return excluded('needs_adjudication', unique([...childFlags, ...selected.flags]));
  }
  const { firstTurn } = selected;
  if (firstTurn !== 'left_to_right' && firstTurn !== 'right_to_left') {
    const independenceUnknown =
      selected.coding.assistance === 'unknown' &&
      (selected.coding.direction === 'left_to_right' ||
        selected.coding.direction === 'right_to_left');
    return excluded(independenceUnknown ? 'assistance_unknown' : firstTurn);
  }
  const derived = deriveHebrewConsistent(selected.coding);
  if (derived.value === null || derived.conventionVersion === null) {
    return excluded('unknown_convention');
  }
  return {
    status: 'eligible',
    observation: selected,
    firstTurn,
    hebrewConsistent: derived.value,
    conventionVersion: derived.conventionVersion,
  };
}

/** ההערכה של ילד/ה אחד/ת. */
export function assessChildH3(dataset: StudyDataset, child: ChildParticipant): H3ChildAssessment {
  const observations = listChildObservations(dataset, child.id);
  const activeDecisions = dataset.h3Decisions.filter(
    (decision) => decision.childId === child.id && decision.archivedOn === null,
  );
  const childFlags = childLevelFlags(observations);
  const [decision] = activeDecisions;
  const single = activeDecisions.length === 1 && decision ? decision : null;
  return {
    child,
    observations,
    childFlags: activeDecisions.length > 1 ? [...childFlags, 'multiple_decisions'] : childFlags,
    decision: single,
    // ילד/ה שפרש/ה אינו/ה נכלל/ת בניתוח, גם אם יש תצפית מאושרת (כלל זמני).
    outcome:
      child.status === 'withdrawn'
        ? { status: 'excluded', reason: 'withdrawn', details: [] }
        : outcomeOf(observations, childFlags, single, activeDecisions.length),
  };
}

/**
 * ההערכה של כל הילדים הפעילים במחקר, לפי סדר הרשומות. ילד/ה שהועבר/ה לארכיון
 * אינו/ה נכלל/ת. הורים מלווים אינם נבדקים ואינם נכללים.
 */
export function assessH3(source: StudyDataset): H3ChildAssessment[] {
  const dataset = excludeArchived(source);
  return listChildren(dataset.participants)
    .filter((child) => child.archivedOn === null)
    .map((child) => assessChildH3(dataset, child));
}

/* ---------- ייצוא לניתוח (הדגמה בלבד) ---------- */

export const H3_EXPORT_FILENAME = 'H3_Binomial_Test.csv';
export const H3_EXCLUSIONS_FILENAME = 'Exclusions.csv';

/** עמודות קובץ הניתוח. אין בו זמנים, מדיה או זהות של סוקרים. */
export const H3_EXPORT_HEADERS = ['participant_id', 'first_turn', 'hebrew_consistent'] as const;
export const H3_EXCLUSION_HEADERS = [
  'participant_id',
  'hypothesis',
  'reason_code',
  'detail_codes',
] as const;

/**
 * שורה אחת לכל ילד/ה זכאי/ת. `participant_id` הוא קוד הנבדק כטקסט, בדיוק כפי
 * שנשמר (אפסים מובילים וסיומת תאומים נשמרים); `hebrew_consistent` הוא 0 או 1.
 */
export function buildH3ExportRows(assessments: readonly H3ChildAssessment[]): CsvCell[][] {
  return assessments.flatMap((assessment) =>
    assessment.outcome.status === 'eligible'
      ? [[assessment.child.code, assessment.outcome.firstTurn, assessment.outcome.hebrewConsistent]]
      : [],
  );
}

/** שורה לכל ילד/ה שאינו/ה בקובץ הניתוח, עם קוד הסיבה וקודי הפירוט. */
export function buildH3ExclusionRows(assessments: readonly H3ChildAssessment[]): CsvCell[][] {
  return assessments.flatMap((assessment) =>
    assessment.outcome.status === 'excluded'
      ? [
          [
            assessment.child.code,
            'H3',
            assessment.outcome.reason,
            assessment.outcome.details.length === 0 ? null : assessment.outcome.details.join(';'),
          ],
        ]
      : [],
  );
}

/**
 * שני קובצי הייצוא של H3 מאותה הערכה, כך שהקובץ והמסך לעולם אינם שונים: קובץ הניתוח
 * (שורה לכל ילד/ה זכאי/ת) ודוח ההחרגות (שורה לכל ילד/ה אחר/ת). אין בהם זמנים, מדיה,
 * מזהי הקלטות או זהות של סוקרים. זמין בהדגמה בלבד (`canExport`).
 */
export function buildH3Exports(dataset: StudyDataset): { analysis: ExportFile; exclusions: ExportFile } {
  const assessments = assessH3(dataset);
  return {
    analysis: {
      filename: H3_EXPORT_FILENAME,
      mimeType: CSV_MIME_TYPE,
      content: toCsv(H3_EXPORT_HEADERS, buildH3ExportRows(assessments)),
    },
    exclusions: {
      filename: H3_EXCLUSIONS_FILENAME,
      mimeType: CSV_MIME_TYPE,
      content: toCsv(H3_EXCLUSION_HEADERS, buildH3ExclusionRows(assessments)),
    },
  };
}

/* ---------- קבוצות סטטוס לתצוגה ---------- */

/** קבוצת הסטטוס של ילד/ה במסך ההכרעה. */
export type H3StatusGroup = 'needs_adjudication' | 'pending_approval' | 'eligible' | 'excluded' | 'not_reviewed';

export const H3_STATUS_GROUPS = [
  'needs_adjudication',
  'pending_approval',
  'eligible',
  'excluded',
  'not_reviewed',
] as const satisfies readonly H3StatusGroup[];

export function h3StatusGroup(outcome: H3Outcome): H3StatusGroup {
  if (outcome.status === 'eligible') return 'eligible';
  switch (outcome.reason) {
    case 'needs_adjudication':
    case 'decision_outdated':
      return 'needs_adjudication';
    case 'pending_approval':
      return 'pending_approval';
    case 'not_reviewed':
      return 'not_reviewed';
    default:
      return 'excluded';
  }
}

/** מספר הילדים בכל קבוצה. היחידה היא הילד/ה; אין כאן ספירה של כיוונים. */
export function countH3StatusGroups(
  assessments: readonly H3ChildAssessment[],
): Record<H3StatusGroup, number> {
  const counts: Record<H3StatusGroup, number> = {
    needs_adjudication: 0,
    pending_approval: 0,
    eligible: 0,
    excluded: 0,
    not_reviewed: 0,
  };
  for (const assessment of assessments) counts[h3StatusGroup(assessment.outcome)] += 1;
  return counts;
}
