import type { IsoDate } from './common';

/** כל צמד במחקר כולל ילד/ה והורה מלווה. */
export type ParticipantRole = 'child' | 'caregiver';

export type ParticipantStatus = 'registered' | 'active' | 'completed' | 'withdrawn';

/**
 * נבדק/ת במחקר.
 * המודל אינו כולל שדות מזהים (שם, טלפון, כתובת וכדומה) – זיהוי נעשה באמצעות קוד מחקר בלבד.
 */
export interface Participant {
  /** קוד מחקר, למשל RL-C-014. */
  id: string;
  /** קוד הצמד (ילד/ה + הורה), למשל RL-D-014. */
  dyadId: string;
  role: ParticipantRole;
  status: ParticipantStatus;
  /** גיל בחודשים במועד הרישום. רלוונטי לילדים בלבד. */
  ageMonths: number | null;
  registeredOn: IsoDate;
}
