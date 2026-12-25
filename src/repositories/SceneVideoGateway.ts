import type { Recording, SceneVideo, SceneVideoFailure, SceneVideoSnapshot } from '../models';

/** פעולה שנכשלה. הקוד בלבד; הודעת השרת אינה נשמרת ואינה מוצגת. */
export class SceneVideoError extends Error {
  readonly reason: SceneVideoFailure;

  constructor(reason: SceneVideoFailure) {
    super(reason);
    this.name = 'SceneVideoError';
    this.reason = reason;
  }
}

export function toSceneVideoFailure(error: unknown): SceneVideoFailure {
  if (error instanceof SceneVideoError) return error.reason;
  if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
  return error instanceof TypeError ? 'network' : 'failed';
}

export interface CopyOptions {
  signal: AbortSignal;
  /** בתים שהועתקו בצד השרת. */
  onProgress: (bytes: number) => void;
}

/**
 * העותקים הפרטיים של וידאו הסצנה במחקר אחד. ההעתקה מתבצעת כולה בשרת: הווידאו אינו עובר
 * במחשב של החוקר/ת. אין כאן מחיקה. בהדגמה אין שער כזה.
 */
export interface SceneVideoGateway {
  load(): Promise<SceneVideoSnapshot>;
  copy(recording: Recording, options: CopyOptions): Promise<void>;
  /**
   * כתובת צפייה זמנית לעותק אחד, תחת ההרשאות של המשתמש/ת. מוחזקת בזיכרון הנגן בלבד; אינה
   * מוצגת, אינה נשמרת ואינה נרשמת.
   */
  playbackUrl(video: SceneVideo): Promise<string>;
  /** העברה לארכיון חוסמת את הצפייה. הקובץ עצמו אינו נמחק. מנהלי מחקר בלבד. */
  archive(video: SceneVideo): Promise<void>;
}
