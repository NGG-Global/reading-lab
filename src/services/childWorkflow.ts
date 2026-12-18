import type {
  AttentionKey,
  IsoDate,
  ParticipantStatus,
  Questionnaire,
  Recording,
  ResearchTask,
  StageState,
  WorkflowStage,
} from '../models';
import { addDays } from '../utils/dates';
import {
  EMPTY_FILTERS,
  filterParticipantRows,
  findLatestAttendedSession,
  type ParticipantFilters,
  type ParticipantTableRow,
  type SessionView,
} from './participantTable';

/** סדר השלבים בממשק. */
export const WORKFLOW_STAGES: readonly WorkflowStage[] = [
  'session',
  'recordings',
  'quality',
  'mapping',
  'cdi',
];

/** תמונת המצב של ילד/ה אחד/ת: שורת הטבלה שלו/ה ומצב כל שלב בתהליך העבודה. */
export interface ChildWorkflow {
  row: ParticipantTableRow;
  stages: Record<WorkflowStage, StageState>;
}

function isAvailable(recording: Recording): boolean {
  return recording.availability === 'available';
}

function awaitsReview(recording: Recording): boolean {
  return recording.qualityReview === 'not_reviewed' || recording.qualityReview === 'requires_review';
}

function sessionState(row: ParticipantTableRow, attended: SessionView | null): StageState {
  if (attended) return 'done';
  if (row.child.status === 'withdrawn') return 'none';
  if (row.sessions.some((view) => view.session.status === 'scheduled')) return 'active';
  // מפגשים שבוטלו, או שהתקיימו ללא השתתפות או ללא תיעוד שלה.
  if (row.sessions.length > 0) return 'issue';
  return 'todo';
}

function recordingsState(attended: SessionView | null): StageState {
  if (!attended) return 'none';
  if (attended.missingRecordingTypes.length > 0) return 'issue';
  return attended.recordings.some(isAvailable) ? 'done' : 'none';
}

/**
 * בקרת האיכות נבחנת רק בהקלטות שהקובץ שלהן זמין. הקלטה שאינה שמישה נחשבת לבעיה
 * רק כאשר לתנאי שלה אין הקלטה אחרת, שכן הקלטה עשויה להיקטע ולהתחיל מחדש.
 */
function qualityState(attended: SessionView | null): StageState {
  const available = attended?.recordings.filter(isAvailable) ?? [];
  if (available.length === 0) return 'none';

  const byCondition = new Map<string, Recording[]>();
  for (const recording of available) {
    // הקלטה שטרם שויכה לתנאי נבחנת בפני עצמה.
    const key = recording.conditionId ?? recording.id;
    byCondition.set(key, [...(byCondition.get(key) ?? []), recording]);
  }
  const hasLostCondition = [...byCondition.values()].some((group) =>
    group.every((recording) => recording.qualityReview === 'unusable'),
  );
  if (hasLostCondition) return 'issue';
  return available.some(awaitsReview) ? 'todo' : 'done';
}

/** המיפוי נבחן בהקלטות זמינות שאושרו בבקרת האיכות ושהמיפוי רלוונטי להן. */
function mappingState(attended: SessionView | null): StageState {
  const eligible = (attended?.recordings ?? []).filter(
    (recording) =>
      isAvailable(recording) &&
      recording.qualityReview === 'approved' &&
      recording.mapping !== 'not_applicable',
  );
  if (eligible.length === 0) return 'none';
  if (eligible.some((recording) => recording.mapping === 'failed')) return 'issue';
  if (eligible.every((recording) => recording.mapping === 'completed')) return 'done';
  if (eligible.some((recording) => recording.mapping === 'in_progress')) return 'active';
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

/**
 * גוזר את מצב שלבי העבודה של כל ילד/ה. שלבי ההקלטה והעיבוד נקבעים לפי המפגש האחרון
 * שבו הילד/ה השתתף/ה בפועל – אותו מפגש שלפיו נקבע הסטטוס המחקרי.
 */
export function buildChildWorkflows(rows: readonly ParticipantTableRow[]): ChildWorkflow[] {
  return rows.map((row) => {
    const attended = findLatestAttendedSession(row.sessions);
    return {
      row,
      stages: {
        session: sessionState(row, attended),
        recordings: recordingsState(attended),
        quality: qualityState(attended),
        mapping: mappingState(attended),
        cdi: cdiState(row.questionnaire),
      },
    };
  });
}

/** סדר הקבוצות במפת ההתקדמות: ילדים בתהליך תחילה, ילדים שפרשו בסוף. */
const STATUS_ORDER: Record<ParticipantStatus, number> = {
  active: 0,
  registered: 1,
  completed: 2,
  withdrawn: 3,
};

const codeCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export interface ChildWorkflowGroup {
  status: ParticipantStatus;
  children: ChildWorkflow[];
}

/** מקבץ את הילדים לפי סטטוס הרישום; בתוך כל קבוצה – לפי קוד הנבדק. */
export function groupWorkflowsByStatus(workflows: readonly ChildWorkflow[]): ChildWorkflowGroup[] {
  const groups = new Map<ParticipantStatus, ChildWorkflow[]>();
  for (const workflow of workflows) {
    const { status } = workflow.row.child;
    groups.set(status, [...(groups.get(status) ?? []), workflow]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => STATUS_ORDER[a] - STATUS_ORDER[b])
    .map(([status, children]) => ({
      status,
      children: children.sort((a, b) =>
        codeCollator.compare(a.row.child.code, b.row.child.code),
      ),
    }));
}

/** התפלגות המצבים בכל שלב – לפסי ההתקדמות בעמוד הסקירה. */
export function countStageStates(
  workflows: readonly ChildWorkflow[],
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
  for (const workflow of workflows) {
    for (const stage of WORKFLOW_STAGES) {
      result[stage][workflow.stages[stage]] += 1;
    }
  }
  return result;
}

/* ---------- רשימת "דורש טיפול" ---------- */

/** ילדים שפרשו אינם מסומנים לטיפול. */
const OPEN_REGISTRATION: ParticipantStatus[] = ['registered', 'active', 'completed'];

const OPEN_FILTERS: ParticipantFilters = {
  ...EMPTY_FILTERS,
  registrationStatuses: OPEN_REGISTRATION,
};

/**
 * הסינון שמוחל על טבלת הנבדקים בבחירת נושא מרשימת "דורש טיפול".
 * מספר הילדים שמוצג לצד כל נושא מחושב באותו סינון, ולכן תמיד תואם את הטבלה.
 */
export const ATTENTION_FILTER_PRESETS: Record<AttentionKey, ParticipantFilters> = {
  review_pending: { ...OPEN_FILTERS, qualityReview: ['not_reviewed', 'requires_review'] },
  missing_recording: { ...OPEN_FILTERS, missingRecordings: true },
  quality_unusable: { ...OPEN_FILTERS, qualityReview: ['unusable'] },
  mapping_failed: { ...OPEN_FILTERS, mapping: ['failed'] },
  mapping_waiting: { ...OPEN_FILTERS, mapping: ['not_started'] },
  // השאלון ממולא לאחר הניסוי, ולכן הוא נדרש רק מילדים שהשתתפו במפגש.
  cdi_incomplete: {
    ...OPEN_FILTERS,
    participation: ['full', 'partial'],
    questionnaireStatuses: ['no_record', 'not_sent', 'sent'],
  },
  unscheduled: { ...OPEN_FILTERS, sessionStatuses: ['no_session'] },
};

const ATTENTION_ORDER: readonly AttentionKey[] = [
  'review_pending',
  'missing_recording',
  'quality_unusable',
  'mapping_failed',
  'mapping_waiting',
  'cdi_incomplete',
  'unscheduled',
];

export interface AttentionItem {
  key: AttentionKey | 'tasks_due';
  /** מספר הרשומות (הקלטות, תנאים, ילדים או משימות) הדורשות טיפול. */
  count: number;
  /** מספר הילדים הקשורים – כמספר השורות שיוצגו בטבלת הנבדקים. */
  children: number;
}

/**
 * רשימת "דורש טיפול" לעמוד הסקירה, לפי סדר דחיפות קבוע.
 * מוחזרים רק פריטים שיש בהם רשומות. ילדים שפרשו ורשומות בארכיון אינם נכללים.
 */
export function computeAttentionItems(
  rows: readonly ParticipantTableRow[],
  tasks: readonly ResearchTask[],
  asOf: IsoDate,
  dueWithinDays = 3,
): AttentionItem[] {
  const open = rows.filter(
    (row) => row.child.archivedOn === null && row.child.status !== 'withdrawn',
  );
  const views = open.flatMap((row) => row.sessions);
  const available = views.flatMap((view) => view.recordings).filter(isAvailable);
  const approved = available.filter((recording) => recording.qualityReview === 'approved');

  const counts: Record<AttentionKey, number> = {
    review_pending: available.filter(awaitsReview).length,
    missing_recording: views.reduce((sum, view) => sum + view.missingRecordingTypes.length, 0),
    quality_unusable: available.filter((recording) => recording.qualityReview === 'unusable')
      .length,
    mapping_failed: approved.filter((recording) => recording.mapping === 'failed').length,
    mapping_waiting: approved.filter((recording) => recording.mapping === 'not_started').length,
    cdi_incomplete: open.filter(
      (row) =>
        findLatestAttendedSession(row.sessions) !== null &&
        row.questionnaire?.status !== 'completed',
    ).length,
    unscheduled: open.filter((row) => row.sessions.length === 0).length,
  };

  const items: AttentionItem[] = ATTENTION_ORDER.map((key) => ({
    key,
    count: counts[key],
    children: filterParticipantRows(rows, ATTENTION_FILTER_PRESETS[key]).length,
  }));

  const dueBy = addDays(asOf, dueWithinDays);
  const dueTasks = tasks.filter(
    (task) => task.status !== 'done' && task.dueOn !== null && task.dueOn <= dueBy,
  ).length;
  items.push({ key: 'tasks_due', count: dueTasks, children: 0 });

  return items.filter((item) => item.count > 0);
}
