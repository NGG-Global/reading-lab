import type {
  IsoDate,
  Recording,
  RecordingStage,
  RecordingStageCount,
  Session,
  StudyDataset,
  StudySummary,
  WeeklySessionCount,
} from '../models';
import { addDays, startOfWeek } from '../utils/dates';
import { toPercent } from '../utils/format';

/** מחשב את מדדי הסיכום של עמוד הסקירה הכללית מתוך תמונת מצב של הנתונים. */
export function computeStudySummary(dataset: StudyDataset): StudySummary {
  const { participants, sessions, recordings, questionnaires } = dataset;

  const children = participants.filter((participant) => participant.role === 'child');
  const caregivers = participants.filter((participant) => participant.role === 'caregiver');

  const completedSessions = sessions.filter((session) => session.status === 'completed');
  const dyadsWithCompletedSession = new Set(completedSessions.map((session) => session.dyadId));

  // ילד/ה שפרש/ה מהמחקר אינו/ה נספר/ת כמשתתף/ת, גם אם השלים/ה מפגש.
  const participatingChildren = children.filter(
    (child) => child.status !== 'withdrawn' && dyadsWithCompletedSession.has(child.dyadId),
  ).length;

  const cdiQuestionnaires = questionnaires.filter(
    (questionnaire) => questionnaire.type === 'CDI-III',
  );

  const approved = recordings.filter((recording) => recording.qualityReview === 'approved');
  const mapped = approved.filter((recording) => recording.mapping === 'completed').length;

  return {
    participants: {
      registered: participants.length,
      children: children.length,
      caregivers: caregivers.length,
    },
    participatingChildren,
    sessions: {
      completed: completedSessions.length,
      scheduled: sessions.filter((session) => session.status === 'scheduled').length,
      cancelled: sessions.filter((session) => session.status === 'cancelled').length,
    },
    cdi: {
      completed: cdiQuestionnaires.filter((questionnaire) => questionnaire.status === 'completed')
        .length,
      total: cdiQuestionnaires.length,
    },
    recordings: {
      total: recordings.length,
      pendingReview: recordings.filter((recording) => recording.qualityReview === 'pending').length,
      approved: approved.length,
      rejected: recordings.filter((recording) => recording.qualityReview === 'rejected').length,
    },
    mapping: {
      completed: mapped,
      inProgress: approved.filter((recording) => recording.mapping === 'in_progress').length,
      notStarted: approved.filter((recording) => recording.mapping === 'not_started').length,
      eligible: approved.length,
      percent: toPercent(mapped, approved.length),
    },
  };
}

/**
 * מספר המפגשים שהושלמו בכל אחד מ-`weeks` השבועות האחרונים, מהמוקדם למאוחר.
 * השבוע האחרון הוא השבוע שבו חל `asOf`.
 */
export function computeWeeklySessions(
  sessions: readonly Session[],
  asOf: IsoDate,
  weeks = 8,
): WeeklySessionCount[] {
  const lastWeekStart = startOfWeek(asOf);
  const counts = new Map<IsoDate, number>();
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    counts.set(addDays(lastWeekStart, -7 * offset), 0);
  }

  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const weekStart = startOfWeek(session.scheduledOn);
    const current = counts.get(weekStart);
    if (current !== undefined) {
      counts.set(weekStart, current + 1);
    }
  }

  return Array.from(counts, ([weekStart, count]) => ({ weekStart, count }));
}

const RECORDING_STAGE_ORDER: readonly RecordingStage[] = [
  'pending_review',
  'awaiting_mapping',
  'mapping_in_progress',
  'mapped',
  'rejected',
];

export function getRecordingStage(recording: Recording): RecordingStage {
  if (recording.qualityReview === 'pending') return 'pending_review';
  if (recording.qualityReview === 'rejected') return 'rejected';
  switch (recording.mapping) {
    case 'not_started':
      return 'awaiting_mapping';
    case 'in_progress':
      return 'mapping_in_progress';
    case 'completed':
      return 'mapped';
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
