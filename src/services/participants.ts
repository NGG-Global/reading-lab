import type { CaregiverParticipant, ChildParticipant, Participant } from '../models';

export function isChild(participant: Participant): participant is ChildParticipant {
  return participant.role === 'child';
}

export function isCaregiver(participant: Participant): participant is CaregiverParticipant {
  return participant.role === 'caregiver';
}

/** הילדים בלבד. הורים מלווים לעולם אינם נכללים. */
export function listChildren(participants: readonly Participant[]): ChildParticipant[] {
  return participants.filter(isChild);
}

/**
 * מפתח המשפחה של ילד/ה. תאומים ואחים חולקים `familyId`;
 * ילד/ה ללא `familyId` נחשב/ת למשפחה נפרדת (לפי קוד הצמד).
 */
export function getFamilyKey(child: ChildParticipant): string {
  return child.familyId ?? `dyad:${child.dyadId}`;
}

/** ילדים אחרים מאותה משפחה (תאומים או אחים). */
export function findSiblings(
  children: readonly ChildParticipant[],
  child: ChildParticipant,
): ChildParticipant[] {
  if (child.familyId === null) return [];
  return children.filter((other) => other.id !== child.id && other.familyId === child.familyId);
}
