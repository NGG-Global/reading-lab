import type {
  PupilCloudFailure,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
} from '../models';

/**
 * הגישה ל-Pupil Cloud.
 *
 * הדפדפן אינו פונה ל-Pupil Cloud ישירות ואינו מחזיק אסימון גישה. המימוש החי העתידי
 * יפנה אך ורק לפונקציות Supabase Edge Functions, שיחזיקו את האסימון בצד השרת
 * ויבדקו את ההרשאה למחקר. עד שהשירות יוגדר, מצב מסד הנתונים משתמש ב-
 * `NotConfiguredPupilCloudGateway`, שאינו שולח בקשות כלל. מצב ההדגמה משתמש
 * במימוש מדומה עם נתונים סינתטיים בלבד (`MockPupilCloudGateway`).
 *
 * השער מחזיר מטא־נתונים בלבד. הוא אינו כותב לנתוני המחקר: שיוך הקלטה לנבדק
 * נשמר דרך מאגר הנתונים, ורק לאחר אישור פרטני של חוקר/ת.
 */
export interface PupilCloudGateway {
  /** `demo` – נתונים סינתטיים בזיכרון; `live` – השירות בצד השרת. */
  readonly mode: 'demo' | 'live';
  /** המצב הידוע האחרון, ללא בדיקה חדשה. */
  getStatus(): Promise<PupilCloudStatus>;
  /** בדיקת חיבור. במצב הדגמה הבדיקה מדומה ואינה מדווחת "מחובר". */
  checkConnection(): Promise<PupilCloudStatus>;
  /** ההקלטות שנמצאו בסביבת העבודה של המחקר. נכשל ב-`PupilCloudError`. */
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

/**
 * השער של מצב מסד הנתונים כל עוד השירות המאובטח בצד השרת לא הוגדר. אינו שולח
 * בקשות לרשת, אינו מדווח על חיבור, וכל פעולה נדחית כ-`not_configured`.
 */
export class NotConfiguredPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'live';

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve({
      connection: 'not_configured',
      workspace: 'not_configured',
      lastSyncedAt: null,
      checkedAt: null,
    });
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
