import { createContext } from 'react';
import type { Recording, SceneVideo, SceneVideoFailure } from '../models';

/**
 * `demo` – בהדגמה אין עותקים. `hidden` – התפקיד אינו רשאי לראות וידאו. `not_ready` –
 * מיגרציה 0018 לא הורצה. בכל מצב שאר המערכת פועלת כרגיל.
 */
export type SceneVideosStatus = 'demo' | 'hidden' | 'loading' | 'ready' | 'not_ready' | 'error';

export interface SceneVideoJob {
  recordingId: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  copiedBytes: number;
  failure: SceneVideoFailure | null;
}

export interface SceneVideosValue {
  status: SceneVideosStatus;
  /** מתג המחקר. */
  enabled: boolean;
  /** העתקה זמינה: מתג פעיל והרשאת עריכה. נאכף גם בשרת ובמסד. */
  canCopy: boolean;
  /** ההעתקה האחרונה בביקור. העתקה אחת בכל פעם. */
  job: SceneVideoJob | null;
  /** העותק הפעיל של ההקלטה: שמור, או בהעתקה. */
  videoOf: (recordingId: string) => SceneVideo | null;
  copy: (recording: Recording) => void;
  cancelCopy: () => void;
  playbackUrl: (video: SceneVideo) => Promise<string>;
  archive: (video: SceneVideo) => Promise<SceneVideoFailure | null>;
  refresh: () => Promise<void>;
}

export const SceneVideosContext = createContext<SceneVideosValue | null>(null);
