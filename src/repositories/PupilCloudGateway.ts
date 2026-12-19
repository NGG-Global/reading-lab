import type {
  PupilCloudFailure,
  PupilCloudFeatures,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
} from '../models';

/**
 * הגישה ל-Pupil Cloud.
 *
 * הדפדפן אינו פונה ל-Pupil Cloud ישירות ואינו מחזיק אסימון גישה. מצב מסד הנתונים
 * משתמש ב-`EdgeFunctionPupilCloudGateway`, שפונה אך ורק לפונקציית Supabase Edge
 * Function בפרויקט של המחקר; האסימון, סביבת העבודה ופרויקט המחקר מוגדרים בצד השרת
 * בלבד. מצב ההדגמה משתמש במימוש מדומה עם נתונים סינתטיים בלבד
 * (`MockPupilCloudGateway`). `NotConfiguredPupilCloudGateway` אינו שולח בקשות כלל.
 *
 * השער מחזיר מטא־נתונים בלבד. הוא אינו כותב לנתוני המחקר: שיוך הקלטה לנבדק
 * נשמר דרך מאגר הנתונים, ורק לאחר אישור פרטני של חוקר/ת.
 */
export interface PupilCloudGateway {
  /** `demo` – נתונים סינתטיים בזיכרון; `live` – השירות בצד השרת. */
  readonly mode: 'demo' | 'live';
  /** הפעולות שהשער תומך בהן. בשער החי – בדיקת חיבור בלבד בשלב זה. */
  readonly features: PupilCloudFeatures;
  /** המצב הידוע האחרון, ללא בדיקה חדשה. */
  getStatus(): Promise<PupilCloudStatus>;
  /**
   * בדיקת חיבור. במצב הדגמה הבדיקה מדומה ואינה מדווחת "מחובר"; בשער החי "מחובר"
   * מוצג רק כאשר השירות בצד השרת אימת גם את פרויקט המחקר.
   */
  checkConnection(): Promise<PupilCloudStatus>;
  /** ההקלטות שנמצאו בפרויקט המחקר. נכשל ב-`PupilCloudError`. */
  listRecordings(): Promise<PupilCloudRecordingCandidate[]>;
  /** מתעד סנכרון שהושלם: ההקלטות שאושרו ונשמרו כהפניות במחקר. */
  recordSynchronization(linkedCloudIds: readonly string[]): Promise<void>;
}

/** פעולה מול Pupil Cloud שנכשלה. ההודעה טכנית ואינה מוצגת. */
export class PupilCloudError extends Error {
  readonly reason: PupilCloudFailure;

  constructor(reason: PupilCloudFailure) {
    super(reason);
    this.name = 'PupilCloudError';
    this.reason = reason;
  }
}

/** ממיר כל שגיאה לסיבה שאפשר להציג. */
export function toPupilCloudFailure(error: unknown): PupilCloudFailure {
  if (error instanceof PupilCloudError) return error.reason;
  if (error instanceof TypeError) return 'unavailable';
  return 'failed';
}

/** מצב התחלתי: אין בדיקה, אין סנכרון. */
export const EMPTY_PUPIL_CLOUD_STATUS: PupilCloudStatus = {
  connection: 'not_checked',
  reason: null,
  checks: null,
  projectRecordingCount: null,
  retryAfterSeconds: null,
  lastSyncedAt: null,
  checkedAt: null,
};

/**
 * שער שאינו מוגדר כלל: אינו שולח בקשות לרשת, אינו מדווח על חיבור, וכל פעולה
 * נדחית כ-`not_configured`. משמש בבדיקות כברירת מחדל של מצב מסד הנתונים.
 */
export class NotConfiguredPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'live';
  readonly features: PupilCloudFeatures = { connectionTest: false, discovery: false };

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve({ ...EMPTY_PUPIL_CLOUD_STATUS, connection: 'not_configured' });
  }

  checkConnection(): Promise<PupilCloudStatus> {
    return this.getStatus();
  }

  listRecordings(): Promise<PupilCloudRecordingCandidate[]> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }

  recordSynchronization(_linkedCloudIds: readonly string[]): Promise<void> {
    return Promise.reject(new PupilCloudError('not_configured'));
  }
}
