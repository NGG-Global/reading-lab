import type {
  ChildParticipant,
  ConditionType,
  MappingStatus,
  ParticipantStatus,
  ParticipationStatus,
  QualityReviewStatus,
  Questionnaire,
  QuestionnaireStatus,
  Recording,
  ResearchStatus,
  ResearchStatusReason,
  Session,
  SessionStatus,
  StudyDataset,
} from '../models';
import { listChildren } from './participants';
import {
  buildSessionConditionOverview,
  findConditionsMissingRecordings,
  type ConditionSlot,
} from './sessionConditions';

/** מפגש אחד של ילד/ה, עם שלושת תנאי הניסוי וההקלטות שלו. */
export interface SessionView {
  session: Session;
  slots: ConditionSlot[];
  recordings: Recording[];
  /** תנאים שהוצגו ואין להם קובץ הקלטה זמין. */
  missingRecordingTypes: ConditionType[];
}

/** שורה בטבלת הנבדקים: ילד/ה אחד/ת וכל המפגשים שלו/ה. */
export interface ParticipantTableRow {
  child: ChildParticipant;
  /** כל המפגשים, לפי המספר הסידורי. */
  sessions: SessionView[];
  /** המפגש המוצג כברירת מחדל. `null` – אין מפגשים. */
  relevantSessionId: string | null;
  questionnaire: Questionnaire | null;
  researchStatus: ResearchStatus;
  researchStatusReasons: ResearchStatusReason[];
}

function attended(view: SessionView): boolean {
  const { status, participation } = view.session;
  return status === 'completed' && (participation === 'full' || participation === 'partial');
}

/** הפריט שהתאריך שלו מאוחר ביותר. פריט ללא תאריך נחשב מוקדם מכל פריט מתוארך. */
function latestBy<T>(items: readonly T[], key: (item: T) => string | null): T | null {
  return items.reduce<T | null>(
    (latest, item) => (latest === null || (key(item) ?? '') >= (key(latest) ?? '') ? item : latest),
    null,
  );
}

/**
 * המפגש הרלוונטי להצגה: המפגש האחרון שהתקיים; אם אין – המפגש המתוכנן הקרוב;
 * אם אין – המפגש האחרון שנרשם.
 */
export function findRelevantSession(sessions: readonly SessionView[]): SessionView | null {
  const date = (view: SessionView) => view.session.experimentDate;
  const completed = sessions.filter((view) => view.session.status === 'completed');
  if (completed.length > 0) return latestBy(completed, date);
  const scheduled = sessions.filter((view) => view.session.status === 'scheduled');
  if (scheduled.length > 0) {
    // המפגש המתוכנן הקרוב; מפגש שתאריכו טרם נקבע בא אחרי מפגשים מתוארכים.
    const sortKey = (view: SessionView) => date(view) ?? '9999-12-31';
    return scheduled.reduce((earliest, view) =>
      sortKey(view) < sortKey(earliest) ? view : earliest,
    );
  }
  return latestBy(sessions, date);
}

/**
 * המפגש האחרון שבו הילד/ה השתתף/ה בפועל (באופן מלא או חלקי).
 * זהו המפגש שלפיו נקבעים הסטטוס המחקרי ושלבי העיבוד.
 */
export function findLatestAttendedSession(sessions: readonly SessionView[]): SessionView | null {
  return latestBy(sessions.filter(attended), (view) => view.session.experimentDate);
}

function deriveResearchStatus(
  child: ChildParticipant,
  sessions: readonly SessionView[],
  questionnaire: Questionnaire | null,
): Pick<ParticipantTableRow, 'researchStatus' | 'researchStatusReasons'> {
  if (child.archivedOn !== null) return { researchStatus: 'archived', researchStatusReasons: [] };
  if (child.status === 'withdrawn') {
    return { researchStatus: 'withdrawn', researchStatusReasons: [] };
  }
  if (sessions.length === 0) {
    return { researchStatus: 'awaiting_session', researchStatusReasons: [] };
  }

  const latestAttended = findLatestAttendedSession(sessions);
  if (!latestAttended) {
    if (sessions.some((view) => view.session.status === 'scheduled')) {
      return { researchStatus: 'session_scheduled', researchStatusReasons: [] };
    }
    const latestCompleted = latestBy(
      sessions.filter((view) => view.session.status === 'completed'),
      (view) => view.session.experimentDate,
    );
    const reason: ResearchStatusReason = !latestCompleted
      ? 'session_cancelled'
      : latestCompleted.session.participation === 'unknown'
        ? 'participation_unknown'
        : 'no_participation';
    return { researchStatus: 'needs_attention', researchStatusReasons: [reason] };
  }

  const available = latestAttended.recordings.filter((r) => r.availability === 'available');
  const approved = available.filter((r) => r.qualityReview === 'approved');
  const blocking: ResearchStatusReason[] = [];
  const pending: ResearchStatusReason[] = [];

  if (latestAttended.missingRecordingTypes.length > 0) blocking.push('missing_recording');
  if (approved.some((r) => r.mapping === 'failed')) blocking.push('mapping_failed');
  if (questionnaire?.status !== 'completed') pending.push('questionnaire_pending');
  if (
    available.some(
      (r) => r.qualityReview === 'not_reviewed' || r.qualityReview === 'requires_review',
    )
  ) {
    pending.push('review_pending');
  }
  if (approved.some((r) => r.mapping === 'not_started' || r.mapping === 'in_progress')) {
    pending.push('mapping_pending');
  }

  const reasons = [...blocking, ...pending];
  if (blocking.length > 0)
    return { researchStatus: 'needs_attention', researchStatusReasons: reasons };
  if (pending.length > 0)
    return { researchStatus: 'in_processing', researchStatusReasons: reasons };
  return { researchStatus: 'data_complete', researchStatusReasons: [] };
}

/** בונה את שורות הטבלה: שורה אחת לכל ילד/ה. הורים מלווים אינם מופיעים. */
export function buildParticipantTableRows(dataset: StudyDataset): ParticipantTableRow[] {
  return listChildren(dataset.participants).map((child) => {
    const sessions = dataset.sessions
      .filter((session) => session.childId === child.id)
      .sort((a, b) => a.sequence - b.sequence)
      .map((session): SessionView => {
        const overview = buildSessionConditionOverview(
          session,
          dataset.conditions,
          dataset.recordings,
        );
        return {
          session,
          slots: overview.slots,
          recordings: dataset.recordings.filter((recording) => recording.sessionId === session.id),
          missingRecordingTypes:
            session.status === 'completed'
              ? findConditionsMissingRecordings(overview).map((slot) => slot.type)
              : [],
        };
      });
    const questionnaire =
      dataset.questionnaires.find((q) => q.childId === child.id && q.type === 'CDI-III') ?? null;

    return {
      child,
      sessions,
      relevantSessionId: findRelevantSession(sessions)?.session.id ?? null,
      questionnaire,
      ...deriveResearchStatus(child, sessions, questionnaire),
    };
  });
}

/* ---------- סינון ---------- */

export const NO_RESEARCHER = '';

export interface ParticipantFilters {
  /** חיפוש לפי קוד נבדק (חלק מהקוד, ללא הבחנה בין אותיות גדולות לקטנות). */
  search: string;
  /** מזהי חוקרים. `NO_RESEARCHER` – מפגשים שלא נרשם בהם חוקר/ת. */
  researchers: string[];
  sessionStatuses: (SessionStatus | 'no_session')[];
  participation: ParticipationStatus[];
  registrationStatuses: ParticipantStatus[];
  questionnaireStatuses: (QuestionnaireStatus | 'no_record')[];
  qualityReview: QualityReviewStatus[];
  mapping: MappingStatus[];
  missingRecordings: boolean;
  includeArchived: boolean;
}

export const EMPTY_FILTERS: ParticipantFilters = {
  search: '',
  researchers: [],
  sessionStatuses: [],
  participation: [],
  registrationStatuses: [],
  questionnaireStatuses: [],
  qualityReview: [],
  mapping: [],
  missingRecordings: false,
  includeArchived: false,
};

/** מספר הסינונים הפעילים, לא כולל החיפוש. */
export function countActiveFilters(filters: ParticipantFilters): number {
  return (
    Number(filters.researchers.length > 0) +
    Number(filters.sessionStatuses.length > 0) +
    Number(filters.participation.length > 0) +
    Number(filters.registrationStatuses.length > 0) +
    Number(filters.questionnaireStatuses.length > 0) +
    Number(filters.qualityReview.length > 0) +
    Number(filters.mapping.length > 0) +
    Number(filters.missingRecordings) +
    Number(filters.includeArchived)
  );
}

function hasSessionCriteria(filters: ParticipantFilters): boolean {
  return (
    filters.researchers.length > 0 ||
    filters.participation.length > 0 ||
    filters.qualityReview.length > 0 ||
    filters.mapping.length > 0 ||
    filters.missingRecordings ||
    filters.sessionStatuses.some((status) => status !== 'no_session')
  );
}

/** האם מפגש אחד עומד בכל תנאי הסינון הנוגעים למפגש. */
function sessionMatches(view: SessionView, filters: ParticipantFilters): boolean {
  const { session } = view;
  if (
    filters.researchers.length > 0 &&
    !filters.researchers.includes(session.researcherId ?? NO_RESEARCHER)
  ) {
    return false;
  }
  const statuses = filters.sessionStatuses.filter((status) => status !== 'no_session');
  if (statuses.length > 0 && !statuses.includes(session.status)) return false;
  if (filters.participation.length > 0) {
    // מידת ההשתתפות נבחנת רק במפגשים שהתקיימו.
    if (session.status !== 'completed' || !filters.participation.includes(session.participation)) {
      return false;
    }
  }
  if (filters.missingRecordings && view.missingRecordingTypes.length === 0) return false;

  // איכות ומיפוי נבחנים רק בהקלטות שהקובץ שלהן זמין, כמו במדדי הסיכום.
  const available = view.recordings.filter((r) => r.availability === 'available');
  if (
    filters.qualityReview.length > 0 &&
    !available.some((r) => filters.qualityReview.includes(r.qualityReview))
  ) {
    return false;
  }
  if (
    filters.mapping.length > 0 &&
    !available.some((r) => r.qualityReview === 'approved' && filters.mapping.includes(r.mapping))
  ) {
    return false;
  }
  return true;
}

/** שורה שעברה את הסינון, עם המפגש שיוצג בה. */
export interface VisibleRow {
  row: ParticipantTableRow;
  /** המפגש המוצג: המפגש שנבחר ידנית, אחרת מפגש שעומד בסינון, אחרת המפגש הרלוונטי. */
  session: SessionView | null;
}

/**
 * מסנן את השורות. תנאי הסינון הנוגעים למפגש צריכים להתקיים יחד באותו מפגש.
 * `selectedSessions` – המפגש שהמשתמש בחר להציג לכל ילד/ה (לפי מזהה הילד/ה).
 */
export function filterParticipantRows(
  rows: readonly ParticipantTableRow[],
  filters: ParticipantFilters,
  selectedSessions: ReadonlyMap<string, string> = new Map(),
): VisibleRow[] {
  const search = filters.search.trim().toLowerCase();
  const sessionCriteria = hasSessionCriteria(filters);
  const allowsNoSession = filters.sessionStatuses.includes('no_session');
  const visible: VisibleRow[] = [];

  for (const row of rows) {
    const { child } = row;
    if (!filters.includeArchived && child.archivedOn !== null) continue;
    if (search !== '' && !child.code.toLowerCase().includes(search)) continue;
    if (
      filters.registrationStatuses.length > 0 &&
      !filters.registrationStatuses.includes(child.status)
    ) {
      continue;
    }
    if (
      filters.questionnaireStatuses.length > 0 &&
      !filters.questionnaireStatuses.includes(row.questionnaire?.status ?? 'no_record')
    ) {
      continue;
    }

    const matching = sessionCriteria
      ? row.sessions.filter((view) => sessionMatches(view, filters))
      : row.sessions;
    const onlyNoSessionRequested = allowsNoSession && !sessionCriteria;

    if (onlyNoSessionRequested) {
      if (row.sessions.length > 0) continue;
    } else if (sessionCriteria && matching.length === 0) {
      if (!(allowsNoSession && row.sessions.length === 0)) continue;
    }

    const selected = row.sessions.find(
      (view) => view.session.id === selectedSessions.get(child.id),
    );
    const relevant = row.sessions.find((view) => view.session.id === row.relevantSessionId);
    const preferred =
      sessionCriteria && matching.length > 0
        ? (matching.find((view) => view === relevant) ?? findRelevantSession(matching))
        : relevant;
    visible.push({ row, session: selected ?? preferred ?? null });
  }
  return visible;
}

/* ---------- מיון ---------- */

export type ParticipantSortKey =
  | 'code'
  | 'ageMonths'
  | 'sex'
  | 'sessionDate'
  | 'questionnaire'
  | 'researchStatus';

export interface ParticipantSort {
  key: ParticipantSortKey;
  direction: 'asc' | 'desc';
}

export const DEFAULT_SORT: ParticipantSort = { key: 'code', direction: 'asc' };

const RESEARCH_STATUS_ORDER: readonly ResearchStatus[] = [
  'needs_attention',
  'awaiting_session',
  'session_scheduled',
  'in_processing',
  'data_complete',
  'withdrawn',
  'archived',
];

const QUESTIONNAIRE_ORDER: readonly (QuestionnaireStatus | 'no_record')[] = [
  'no_record',
  'not_sent',
  'sent',
  'completed',
];

const codeCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function sortValue(entry: VisibleRow, key: ParticipantSortKey): string | number | null {
  switch (key) {
    case 'code':
      return entry.row.child.code;
    case 'ageMonths':
      return entry.session?.session.ageMonths ?? null;
    case 'sex':
      return entry.row.child.sex;
    case 'sessionDate':
      return entry.session?.session.experimentDate ?? null;
    case 'questionnaire':
      return QUESTIONNAIRE_ORDER.indexOf(entry.row.questionnaire?.status ?? 'no_record');
    case 'researchStatus':
      return RESEARCH_STATUS_ORDER.indexOf(entry.row.researchStatus);
  }
}

/**
 * ממיין את השורות. ערך חסר ממוין תמיד בסוף, בשני כיווני המיון, ואינו נחשב לאפס.
 * קודי נבדק ממוינים מיון טבעי (`2` לפני `10`), בלי לשנות את הקוד עצמו.
 */
export function sortParticipantRows(
  rows: readonly VisibleRow[],
  sort: ParticipantSort,
): VisibleRow[] {
  const factor = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (left === null || right === null) {
      if (left !== right) return left === null ? 1 : -1;
    } else if (typeof left === 'number' && typeof right === 'number') {
      if (left !== right) return (left - right) * factor;
    } else {
      const compared = codeCollator.compare(String(left), String(right));
      if (compared !== 0) return compared * factor;
    }
    return codeCollator.compare(a.row.child.code, b.row.child.code);
  });
}

/** מזהי החוקרים המופיעים במפגשים, ממוינים. */
export function listResearcherIds(dataset: StudyDataset): string[] {
  return [
    ...new Set(
      dataset.sessions
        .map((session) => session.researcherId)
        .filter((id): id is string => id !== null),
    ),
  ].sort(codeCollator.compare);
}

/* ---------- סינונים מוכנים לעמוד הסקירה הכללית ---------- */

export type DashboardMetricKey =
  | 'registered'
  | 'participating'
  | 'sessions'
  | 'questionnaires'
  | 'review'
  | 'mapping';

/** הסינון שמוחל על טבלת הנבדקים בלחיצה על מדד בעמוד הסקירה הכללית. */
export const DASHBOARD_FILTER_PRESETS: Record<DashboardMetricKey, ParticipantFilters> = {
  registered: EMPTY_FILTERS,
  participating: {
    ...EMPTY_FILTERS,
    participation: ['full', 'partial'],
    registrationStatuses: ['registered', 'active', 'completed'],
  },
  sessions: { ...EMPTY_FILTERS, sessionStatuses: ['completed'] },
  questionnaires: { ...EMPTY_FILTERS, questionnaireStatuses: ['completed'] },
  review: { ...EMPTY_FILTERS, qualityReview: ['not_reviewed', 'requires_review'] },
  mapping: { ...EMPTY_FILTERS, mapping: ['completed'] },
};
