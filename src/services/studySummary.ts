import type {
  IsoDate,
  ParticipationStatus,
  Recording,
  RecordingStage,
  RecordingStageCount,
  Session,
  StudyDataset,
  StudySummary,
  WeeklySessionCount,
} from '../models';
import { addDays, startOfWeek } from '../utils/dates';
import { toPercentOrNull } from '../utils/format';
import { buildExperimentDates } from './experimentDate';
import { getFamilyKey, listChildren } from './participants';

function wasAttended(session: Session): boolean {
  return (
    session.status === 'completed' &&
    (session.participation === 'full' || session.participation === 'partial')
  );
}

/**
 * מחשב את מדדי הסיכום של עמוד הסקירה הכללית מתוך תמונת מצב של הנתונים.
 * ילדים, מפגשים והקלטות נספרים בנפרד; הורים מלווים אינם נספרים.
 */
export function computeStudySummary(dataset: StudyDataset): StudySummary {
  const { sessions, recordings, questionnaires } = dataset;
  const children = listChildren(dataset.participants);
  const childIds = new Set(children.map((child) => child.id));

  const completedSessions = sessions.filter((session) => session.status === 'completed');
  const attendedChildIds = new Set(sessions.filter(wasAttended).map((session) => session.childId));

  // מפגש שהתקיים אינו מעיד על השתתפות: ילד/ה שסירב/ה למשקפיים אינו/ה נספר/ת כמשתתף/ת.
  const participating = children.filter(
    (child) => child.status !== 'withdrawn' && attendedChildIds.has(child.id),
  ).length;

  const participation: Record<ParticipationStatus, number> = {
    unknown: 0,
    none: 0,
    partial: 0,
    full: 0,
  };
  for (const session of completedSessions) {
    participation[session.participation] += 1;
  }

  const cdiQuestionnaires = questionnaires.filter(
    (questionnaire) => questionnaire.type === 'CDI-III' && childIds.has(questionnaire.childId),
  );
  const childrenWithQuestionnaire = new Set(cdiQuestionnaires.map((q) => q.childId));
  const childrenWithCompletedQuestionnaire = new Set(
    cdiQuestionnaires.filter((q) => q.status === 'completed').map((q) => q.childId),
  );

  // איכות ההקלטה ומצב המיפוי נבחנים רק בהקלטות שהקובץ שלהן זמין.
  const available = recordings.filter((recording) => recording.availability === 'available');
  const approved = available.filter((recording) => recording.qualityReview === 'approved');
  const eligible = approved.filter((recording) => recording.mapping !== 'not_applicable');
  const mapped = eligible.filter((recording) => recording.mapping === 'completed').length;

  return {
    children: {
      registered: children.length,
      participating,
      withdrawn: children.filter((child) => child.status === 'withdrawn').length,
      families: new Set(children.map(getFamilyKey)).size,
    },
    sessions: {
      total: sessions.length,
      completed: completedSessions.length,
      participation,
    },
    cdi: {
      completed: childrenWithCompletedQuestionnaire.size,
      expected: children.length,
      missing: children.filter((child) => !childrenWithQuestionnaire.has(child.id)).length,
    },
    recordings: {
      total: recordings.length,
      notReviewed: available.filter((r) => r.qualityReview === 'not_reviewed').length,
      requiresReview: available.filter((r) => r.qualityReview === 'requires_review').length,
      approved: approved.length,
      unusable: available.filter((r) => r.qualityReview === 'unusable').length,
      unavailable: recordings.length - available.length,
    },
    mapping: {
      completed: mapped,
      inProgress: eligible.filter((recording) => recording.mapping === 'in_progress').length,
      notStarted: eligible.filter((recording) => recording.mapping === 'not_started').length,
      failed: eligible.filter((recording) => recording.mapping === 'failed').length,
      eligible: eligible.length,
      percent: toPercentOrNull(mapped, eligible.length),
    },
  };
}

/**
 * מספר הניסויים שהתקיימו בכל אחד מ-`weeks` השבועות האחרונים, מהמוקדם למאוחר.
 * השבוע האחרון הוא השבוע שבו חל `asOf`. תאריך הניסוי הוא תאריך ההקלטה
 * (`buildExperimentDates`); ניסוי ללא הקלטה עם מועד ידוע וללא תאריך שמור אינו
 * משויך לשבוע כלשהו.
 */
export function computeWeeklySessions(
  dataset: Pick<StudyDataset, 'sessions' | 'recordings'>,
  asOf: IsoDate,
  weeks = 8,
): WeeklySessionCount[] {
  const lastWeekStart = startOfWeek(asOf);
  const counts = new Map<IsoDate, number>();
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    counts.set(addDays(lastWeekStart, -7 * offset), 0);
  }

  const dates = buildExperimentDates(dataset);
  for (const session of dataset.sessions) {
    const date = dates.get(session.id)?.date ?? null;
    if (session.status !== 'completed' || date === null) continue;
    const weekStart = startOfWeek(date);
    const current = counts.get(weekStart);
    if (current !== undefined) {
      counts.set(weekStart, current + 1);
    }
  }

  return Array.from(counts, ([weekStart, count]) => ({ weekStart, count }));
}

const RECORDING_STAGE_ORDER: readonly RecordingStage[] = [
  'unavailable',
  'pending_review',
  'requires_review',
  'awaiting_mapping',
  'mapping_in_progress',
  'mapped',
  'mapping_failed',
  'mapping_not_applicable',
  'unusable',
];

/**
 * שלב העיבוד של הקלטה. זמינות הקובץ, בקרת האיכות והמיפוי הם שלושה משתנים
 * נפרדים: הקלטה שאושרה בבקרת האיכות עשויה להיכשל במיפוי, ולהפך אין משמעות.
 */
export function getRecordingStage(recording: Recording): RecordingStage {
  if (recording.availability !== 'available') return 'unavailable';
  switch (recording.qualityReview) {
    case 'not_reviewed':
      return 'pending_review';
    case 'requires_review':
      return 'requires_review';
    case 'unusable':
      return 'unusable';
    case 'approved':
      break;
  }
  switch (recording.mapping) {
    case 'not_started':
      return 'awaiting_mapping';
    case 'in_progress':
      return 'mapping_in_progress';
    case 'completed':
      return 'mapped';
    case 'failed':
      return 'mapping_failed';
    case 'not_applicable':
      return 'mapping_not_applicable';
  }
}

/** התפלגות ההקלטות לפי שלב העיבוד, בסדר קבוע של שלבי התהליך. */
export function computeRecordingStages(recordings: readonly Recording[]): RecordingStageCount[] {
  const counts = new Map<RecordingStage, number>(
    RECORDING_STAGE_ORDER.map((stage) => [stage, 0]),
  );
  for (const recording of recordings) {
    const stage = getRecordingStage(recording);
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return RECORDING_STAGE_ORDER.map((stage) => ({ stage, count: counts.get(stage) ?? 0 }));
}
