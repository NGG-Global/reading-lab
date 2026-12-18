import type {
  IsoDate,
  ParticipantRole,
  ParticipantStatus,
  Session,
  Sex,
  StudyDataset,
} from '../models';
import { isChild } from './participants';

/**
 * שורה בטבלת הנבדקים. ילד/ה הוא/היא הנבדק/ת; ההורה המלווה מוצג/ת כרשומה נלווית
 * של אותו צמד, ללא קוד נבדק, מין או גיל.
 */
export interface ParticipantRow {
  id: string;
  dyadId: string;
  familyId: string | null;
  role: ParticipantRole;
  status: ParticipantStatus;
  registeredOn: IsoDate;
  /** קוד הנבדק במחקר. `null` בשורת הורה מלווה. */
  code: string | null;
  sex: Sex | null;
  /** הגיל בחודשים במפגש האחרון שהתקיים. `null` – אין מפגש כזה או שהגיל לא תועד. */
  latestAgeMonths: number | null;
  /** מספר המפגשים שהתקיימו עם הילד/ה של הצמד. */
  completedSessions: number;
}

export type ParticipantRoleFilter = 'all' | ParticipantRole;

/** המפגש האחרון שהתקיים עם הילד/ה, או `null` אם לא התקיים מפגש. */
export function findLatestCompletedSession(
  sessions: readonly Session[],
  childId: string,
): Session | null {
  return sessions
    .filter((session) => session.childId === childId && session.status === 'completed')
    .reduce<Session | null>(
      (latest, session) =>
        latest === null || session.experimentDate >= latest.experimentDate ? session : latest,
      null,
    );
}

/** בונה את שורות טבלת הנבדקים, ממוינות לפי צמד – הילד/ה ולאחריו/ה ההורה המלווה. */
export function buildParticipantRows(dataset: StudyDataset): ParticipantRow[] {
  const completedByChild = new Map<string, number>();
  for (const session of dataset.sessions) {
    if (session.status === 'completed') {
      completedByChild.set(session.childId, (completedByChild.get(session.childId) ?? 0) + 1);
    }
  }
  const childIdByDyad = new Map(
    dataset.participants.filter(isChild).map((child) => [child.dyadId, child.id]),
  );

  return dataset.participants
    .map((participant): ParticipantRow => {
      const childId = childIdByDyad.get(participant.dyadId);
      const child = isChild(participant) ? participant : null;
      return {
        id: participant.id,
        dyadId: participant.dyadId,
        familyId: participant.familyId,
        role: participant.role,
        status: participant.status,
        registeredOn: participant.registeredOn,
        code: child?.code ?? null,
        sex: child?.sex ?? null,
        latestAgeMonths: child
          ? (findLatestCompletedSession(dataset.sessions, child.id)?.ageMonths ?? null)
          : null,
        completedSessions: childId === undefined ? 0 : (completedByChild.get(childId) ?? 0),
      };
    })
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
