import { createContext } from 'react';
import type { Recording, SceneVideoFailure } from '../models';
import type { RecordingView } from '../repositories';

export interface RecordingViewJob {
  recordingId: string;
  status: 'running' | 'failed' | 'cancelled';
  received: number;
  /** `null` – הגודל לא נמסר מראש. */
  total: number | null;
  failure: SceneVideoFailure | null;
}

/** הקלטות שנפתחו לצפייה בלי עותק (שלב 19B), בזיכרון הביקור בלבד. */
export interface RecordingViewsValue {
  /** צפייה מוצעת לחוקרים ולמנהלים, מול מסד הנתונים בלבד. */
  isOffered: boolean;
  /** ההעברה האחרונה. הקלטה אחת בכל פעם. */
  job: RecordingViewJob | null;
  viewOf: (recordingId: string) => RecordingView | null;
  open: (recording: Recording) => void;
  cancel: () => void;
  close: (recordingId: string) => void;
}

export const RecordingViewsContext = createContext<RecordingViewsValue | null>(null);
