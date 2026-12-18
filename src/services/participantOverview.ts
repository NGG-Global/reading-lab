import type {
  AttentionKey,
  IsoDate,
  Participant,
  ParticipantRole,
  ParticipantStatus,
  StageState,
  StudyDataset,
} from '../models';
import { buildDyadOverviews, type DyadOverview } from './dyadOverview';

/**
 * שורה בטבלת הנבדקים: פרטי הנבדק/ת בתוספת נתוני הצמד.
 * מפגשים, הקלטות ושאלונים שייכים לצמד; הם מוצגים בשורת הילד/ה בלבד.
 */
export interface ParticipantRow extends Participant {
  completedSessions: number;
  /** מפגשים שלא בוטלו (שהושלמו או מתוזמנים). */
  plannedSessions: number;
  nextSessionOn: IsoDate | null;
  recordingCount: number;
  quality: StageState;
  mapping: StageState;
  /** שאלון CDI-III – רלוונטי לשורת הילד/ה בלבד. */
  cdi: StageState;
  attention: AttentionKey[];
}

export type ParticipantRoleFilter = 'all' | ParticipantRole;

function rowFor(participant: Participant, dyad: DyadOverview | undefined): ParticipantRow {
  const sessions = dyad?.sessions ?? [];
  return {
    ...participant,
    completedSessions: dyad?.completedSessions ?? 0,
    plannedSessions: sessions.filter((session) => session.status !== 'cancelled').length,
    nextSessionOn: dyad?.nextSessionOn ?? null,
    recordingCount: sessions.filter((session) => session.recording).length,
    quality: dyad?.stages.quality ?? 'none',
    mapping: dyad?.stages.mapping ?? 'none',
    cdi: participant.role === 'child' ? (dyad?.stages.cdi ?? 'none') : 'none',
    attention: dyad?.attention ?? [],
  };
}

/** בונה את שורות טבלת הנבדקים, ממוינות לפי צמד – הילד/ה ולאחריו/ה ההורה המלווה. */
export function buildParticipantRows(dataset: StudyDataset): ParticipantRow[] {
  const dyads = new Map(buildDyadOverviews(dataset).map((dyad) => [dyad.dyadId, dyad]));
  return dataset.participants
    .map((participant) => rowFor(participant, dyads.get(participant.dyadId)))
    .sort(
      (a, b) =>
        a.dyadId.localeCompare(b.dyadId) ||
        Number(a.role === 'caregiver') - Number(b.role === 'caregiver'),
    );
}

export function filterParticipantRows(
  rows: readonly ParticipantRow[],
  role: ParticipantRoleFilter,
): ParticipantRow[] {
  return role === 'all' ? [...rows] : rows.filter((row) => row.role === role);
}

export interface ParticipantQuery {
  role: ParticipantRoleFilter;
  /** חיפוש לפי קוד נבדק או קוד צמד, ללא תלות ברישיות. */
  search: string;
  statuses: readonly ParticipantStatus[];
  /** סינון לפי נושא פתוח (מגיע, למשל, מרשימת "דורש טיפול"). */
  attention: AttentionKey | null;
}

export const EMPTY_PARTICIPANT_QUERY: ParticipantQuery = {
  role: 'all',
  search: '',
  statuses: [],
  attention: null,
};

/**
 * מחיל את כל המסננים. סינון לפי נושא פתוח מחזיר את שני בני הצמד,
 * כדי שההקשר (מי ההורה המלווה) לא יאבד.
 */
export function queryParticipantRows(
  rows: readonly ParticipantRow[],
  query: ParticipantQuery,
): ParticipantRow[] {
  const term = query.search.trim().toLowerCase();
  return filterParticipantRows(rows, query.role).filter(
    (row) =>
      (term === '' ||
        row.id.toLowerCase().includes(term) ||
        row.dyadId.toLowerCase().includes(term)) &&
      (query.statuses.length === 0 || query.statuses.includes(row.status)) &&
      (query.attention === null || row.attention.includes(query.attention)),
  );
}

export type ParticipantSortKey = 'id' | 'ageMonths' | 'status' | 'registeredOn' | 'sessions';
export type SortDirection = 'asc' | 'desc';

const STATUS_RANK: Record<ParticipantStatus, number> = {
  registered: 0,
  active: 1,
  completed: 2,
  withdrawn: 3,
};

function compareBy(key: ParticipantSortKey, a: ParticipantRow, b: ParticipantRow): number {
  switch (key) {
    case 'id':
      return a.dyadId.localeCompare(b.dyadId);
    case 'ageMonths':
      // הורים (ללא גיל) נשארים צמודים לילד/ה שלהם – המיון נעשה לפי גיל הילד/ה בצמד.
      return 0;
    case 'status':
      return STATUS_RANK[a.status] - STATUS_RANK[b.status];
    case 'registeredOn':
      return a.registeredOn.localeCompare(b.registeredOn);
    case 'sessions':
      return a.completedSessions - b.completedSessions;
  }
}

/**
 * ממיין את השורות בלי להפריד בין בני אותו צמד: המיון נעשה ברמת הצמד
 * (לפי שורת הילד/ה), ובתוך הצמד הילד/ה תמיד ראשון/ה.
 */
export function sortParticipantRows(
  rows: readonly ParticipantRow[],
  key: ParticipantSortKey,
  direction: SortDirection,
): ParticipantRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  const ageByDyad = new Map<string, number>();
  for (const row of rows) {
    if (row.ageMonths !== null) ageByDyad.set(row.dyadId, row.ageMonths);
  }
  const leadByDyad = new Map<string, ParticipantRow>();
  for (const row of rows) {
    const current = leadByDyad.get(row.dyadId);
    if (!current || row.role === 'child') leadByDyad.set(row.dyadId, row);
  }

  return [...rows].sort((a, b) => {
    if (a.dyadId !== b.dyadId) {
      const leadA = leadByDyad.get(a.dyadId) ?? a;
      const leadB = leadByDyad.get(b.dyadId) ?? b;
      const primary =
        key === 'ageMonths'
          ? (ageByDyad.get(a.dyadId) ?? -1) - (ageByDyad.get(b.dyadId) ?? -1)
          : compareBy(key, leadA, leadB);
      return primary * sign || a.dyadId.localeCompare(b.dyadId);
    }
    return Number(a.role === 'caregiver') - Number(b.role === 'caregiver');
  });
}
