import type { IsoDate } from './common';

export type SessionStatus = 'scheduled' | 'completed' | 'cancelled';

/** מפגש קריאה משותפת של צמד במעבדה. */
export interface Session {
  /** מזהה מפגש, למשל RL-S-0031. */
  id: string;
  dyadId: string;
  /** מספר סידורי של המפגש עבור הצמד (1, 2, ...). */
  sequence: number;
  status: SessionStatus;
  scheduledOn: IsoDate;
}
