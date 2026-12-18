import type {
  AttentionKey,
  IsoDate,
  Participant,
  ParticipantStatus,
  Questionnaire,
  Recording,
  ResearchTask,
  Session,
  StageState,
  StudyDataset,
  WorkflowStage,
} from '../models';
import { addDays } from '../utils/dates';

/** סדר השלבים בממשק. */
export const WORKFLOW_STAGES: readonly WorkflowStage[] = [
  'session1',
  'session2',
  'quality',
  'mapping',
  'cdi',
];

export interface SessionDetail extends Session {
  /** ההקלטה שנאספה במפגש, אם קיימת. */
  recording: Recording | null;
}

export interface DyadOverview {
  dyadId: string;
  child: Participant | null;
  caregiver: Participant | null;
  /** מצב ההשתתפות של הצמד (לפי רשומת הילד/ה). */
  status: ParticipantStatus;
  sessions: SessionDetail[];
  cdi: Questionnaire | null;
  stages: Record<WorkflowStage, StageState>;
  completedSessions: number;
  /** המפגש המתוזמן הקרוב, אם יש. */
  nextSessionOn: IsoDate | null;
  /** הנושאים הפתוחים של הצמד. צמד שפרש אינו מסומן לטיפול. */
  attention: AttentionKey[];
}

function sessionState(session: Session | undefined): StageState {
  if (!session) return 'none';
  switch (session.status) {
    case 'completed':
      return 'done';
    case 'scheduled':
      return 'active';
    case 'cancelled':
      return 'issue';
  }
}

function qualityState(recordings: readonly Recording[]): StageState {
  if (recordings.length === 0) return 'none';
  if (recordings.some((recording) => recording.qualityReview === 'rejected')) return 'issue';
  if (recordings.some((recording) => recording.qualityReview === 'pending')) return 'todo';
  return 'done';
}

function mappingState(recordings: readonly Recording[]): StageState {
  const approved = recordings.filter((recording) => recording.qualityReview === 'approved');
  if (approved.length === 0) return 'none';
  if (approved.every((recording) => recording.mapping === 'completed')) return 'done';
  if (approved.some((recording) => recording.mapping === 'in_progress')) return 'active';
  return 'todo';
}

function cdiState(questionnaire: Questionnaire | null): StageState {
  if (!questionnaire) return 'none';
  switch (questionnaire.status) {
    case 'completed':
      return 'done';
    case 'sent':
      return 'active';
    case 'not_sent':
      return 'todo';
  }
}

function attentionFor(
  status: ParticipantStatus,
  sessions: readonly SessionDetail[],
  cdi: Questionnaire | null,
): AttentionKey[] {
  if (status === 'withdrawn') return [];
  const recordings = sessions.flatMap((session) => (session.recording ? [session.recording] : []));
  const keys: AttentionKey[] = [];
  if (recordings.some((recording) => recording.qualityReview === 'pending')) {
    keys.push('quality_pending');
  }
  if (recordings.some((recording) => recording.qualityReview === 'rejected')) {
    keys.push('quality_rejected');
  }
  if (
    recordings.some(
      (recording) => recording.qualityReview === 'approved' && recording.mapping === 'not_started',
    )
  ) {
    keys.push('mapping_waiting');
  }
  if (cdi && cdi.status !== 'completed') keys.push('cdi_incomplete');
  if (sessions.every((session) => session.status === 'cancelled')) keys.push('unscheduled');
  if (sessions.some((session) => session.status === 'completed' && !session.recording)) {
    keys.push('missing_recording');
  }
  return keys;
}

/** מאחד את כל הרשומות של כל צמד לתמונת מצב אחת, ממוינת לפי קוד הצמד. */
export function buildDyadOverviews(dataset: StudyDataset): DyadOverview[] {
  const recordingBySession = new Map(
    dataset.recordings.map((recording) => [recording.sessionId, recording]),
  );
  const sessionsByDyad = new Map<string, Session[]>();
  for (const session of dataset.sessions) {
    const list = sessionsByDyad.get(session.dyadId) ?? [];
    list.push(session);
    sessionsByDyad.set(session.dyadId, list);
  }
  const cdiByChild = new Map(
    dataset.questionnaires
      .filter((questionnaire) => questionnaire.type === 'CDI-III')
      .map((questionnaire) => [questionnaire.childId, questionnaire]),
  );

  const dyads = new Map<string, { child: Participant | null; caregiver: Participant | null }>();
  for (const participant of dataset.participants) {
    const entry = dyads.get(participant.dyadId) ?? { child: null, caregiver: null };
    entry[participant.role] = participant;
    dyads.set(participant.dyadId, entry);
  }

  return [...dyads.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dyadId, { child, caregiver }]) => {
      const sessions: SessionDetail[] = (sessionsByDyad.get(dyadId) ?? [])
        .slice()
        .sort((a, b) => a.sequence - b.sequence)
        .map((session) => ({ ...session, recording: recordingBySession.get(session.id) ?? null }));
      const recordings = sessions.flatMap((session) =>
        session.recording ? [session.recording] : [],
      );
      const cdi = child ? (cdiByChild.get(child.id) ?? null) : null;
      const status = child?.status ?? caregiver?.status ?? 'registered';
      const scheduled = sessions
        .filter((session) => session.status === 'scheduled')
        .map((session) => session.scheduledOn)
        .sort();

      return {
        dyadId,
        child,
        caregiver,
        status,
        sessions,
        cdi,
        stages: {
          session1: sessionState(sessions.find((session) => session.sequence === 1)),
          session2: sessionState(sessions.find((session) => session.sequence === 2)),
          quality: qualityState(recordings),
          mapping: mappingState(recordings),
          cdi: cdiState(cdi),
        },
        completedSessions: sessions.filter((session) => session.status === 'completed').length,
        nextSessionOn: scheduled[0] ?? null,
        attention: attentionFor(status, sessions, cdi),
      };
    });
}

/** סדר הקבוצות במטריצה: צמדים פעילים תחילה, צמדים שפרשו בסוף. */
const STATUS_ORDER: Record<ParticipantStatus, number> = {
  active: 0,
  registered: 1,
  completed: 2,
  withdrawn: 3,
};

export interface DyadGroup {
  status: ParticipantStatus;
  dyads: DyadOverview[];
}

export function groupDyadsByStatus(dyads: readonly DyadOverview[]): DyadGroup[] {
  const groups = new Map<ParticipantStatus, DyadOverview[]>();
  for (const dyad of dyads) {
    const list = groups.get(dyad.status) ?? [];
    list.push(dyad);
    groups.set(dyad.status, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => STATUS_ORDER[a] - STATUS_ORDER[b])
    .map(([status, list]) => ({ status, dyads: list }));
}

export interface AttentionItem {
  key: AttentionKey | 'tasks_due';
  /** מספר הרשומות (הקלטות, שאלונים, צמדים או משימות) הדורשות טיפול. */
  count: number;
  /** מספר הצמדים הקשורים. */
  dyads: number;
}

/**
 * רשימת "דורש טיפול" לעמוד הסקירה, לפי סדר דחיפות קבוע.
 * מוחזרים רק פריטים שיש בהם רשומות. צמדים שפרשו אינם נכללים.
 */
export function computeAttentionItems(
  dyads: readonly DyadOverview[],
  tasks: readonly ResearchTask[],
  asOf: IsoDate,
  dueWithinDays = 3,
): AttentionItem[] {
  const open = dyads.filter((dyad) => dyad.status !== 'withdrawn');
  const recordings = open.flatMap((dyad) =>
    dyad.sessions.flatMap((session) => (session.recording ? [session.recording] : [])),
  );
  const dyadsWith = (key: AttentionKey) =>
    open.filter((dyad) => dyad.attention.includes(key)).length;

  const counts: Record<AttentionKey, number> = {
    quality_pending: recordings.filter((recording) => recording.qualityReview === 'pending').length,
    missing_recording: open.reduce(
      (sum, dyad) =>
        sum +
        dyad.sessions.filter((session) => session.status === 'completed' && !session.recording)
          .length,
      0,
    ),
    quality_rejected: recordings.filter((recording) => recording.qualityReview === 'rejected')
      .length,
    mapping_waiting: recordings.filter(
      (recording) => recording.qualityReview === 'approved' && recording.mapping === 'not_started',
    ).length,
    cdi_incomplete: open.filter((dyad) => dyad.cdi && dyad.cdi.status !== 'completed').length,
    unscheduled: dyadsWith('unscheduled'),
  };

  const order: AttentionKey[] = [
    'quality_pending',
    'missing_recording',
    'quality_rejected',
    'mapping_waiting',
    'cdi_incomplete',
    'unscheduled',
  ];

  const items: AttentionItem[] = order.map((key) => ({
    key,
    count: counts[key],
    dyads: dyadsWith(key),
  }));

  const dueBy = addDays(asOf, dueWithinDays);
  const dueTasks = tasks.filter(
    (task) => task.status !== 'done' && task.dueOn !== null && task.dueOn <= dueBy,
  ).length;
  items.push({ key: 'tasks_due', count: dueTasks, dyads: 0 });

  return items.filter((item) => item.count > 0);
}

/** התפלגות המצבים בכל שלב – לפסי ההתקדמות בעמוד הסקירה. */
export function countStageStates(
  dyads: readonly DyadOverview[],
): Record<WorkflowStage, Record<StageState, number>> {
  const empty = (): Record<StageState, number> => ({
    done: 0,
    active: 0,
    todo: 0,
    issue: 0,
    none: 0,
  });
  const result = Object.fromEntries(WORKFLOW_STAGES.map((stage) => [stage, empty()])) as Record<
    WorkflowStage,
    Record<StageState, number>
  >;
  for (const dyad of dyads) {
    for (const stage of WORKFLOW_STAGES) {
      result[stage][dyad.stages[stage]] += 1;
    }
  }
  return result;
}
