import type { Participant, ParticipantRole, StudyDataset } from '../models';

/** שורה בטבלת הנבדקים: פרטי הנבדק/ת בתוספת מספר המפגשים שהצמד השלים. */
export interface ParticipantRow extends Participant {
  completedSessions: number;
}

export type ParticipantRoleFilter = 'all' | ParticipantRole;

/** בונה את שורות טבלת הנבדקים, ממוינות לפי צמד – הילד/ה ולאחריו/ה ההורה המלווה. */
export function buildParticipantRows(dataset: StudyDataset): ParticipantRow[] {
  const completedByDyad = new Map<string, number>();
  for (const session of dataset.sessions) {
    if (session.status === 'completed') {
      completedByDyad.set(session.dyadId, (completedByDyad.get(session.dyadId) ?? 0) + 1);
    }
  }

  return dataset.participants
    .map((participant) => ({
      ...participant,
      completedSessions: completedByDyad.get(participant.dyadId) ?? 0,
    }))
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
