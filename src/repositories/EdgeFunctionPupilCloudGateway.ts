import type {
  PupilCloudFeatures,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
} from '../models';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  PupilCloudError,
  type PupilCloudGateway,
} from './PupilCloudGateway';
import {
  interpretConnectionTestResponse,
  type EdgeFunctionResponse,
} from './pupilConnectionResponse';

/** שם הפונקציה בפרויקט Supabase. אין בדפדפן כתובת או מזהה של Pupil Cloud. */
export const PUPIL_CONNECTION_TEST_FUNCTION = 'pupil-connection-test';

/** קריאה לפונקציית Edge Function עם ההתחברות הנוכחית. */
export type EdgeFunctionInvoker = (
  name: string,
  body: { studyId: string },
) => Promise<EdgeFunctionResponse>;

/**
 * השער החי: פונה רק לפונקציה `pupil-connection-test` בפרויקט Supabase של המחקר,
 * עם אסימון ההתחברות של המשתמש. הגוף כולל את מזהה המחקר בלבד; סביבת העבודה,
 * פרויקט המחקר ואסימון Pupil Cloud מוגדרים בצד השרת ואינם נשלחים מהדפדפן.
 *
 * גילוי הקלטות וסנכרון אינם פעילים בשלב זה.
 */
export class EdgeFunctionPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'live';
  readonly features: PupilCloudFeatures = { connectionTest: true, discovery: false };
  private status: PupilCloudStatus = EMPTY_PUPIL_CLOUD_STATUS;
  private readonly invoke: EdgeFunctionInvoker;
  private readonly studyId: string;
  private readonly now: () => string;

  constructor(
    invoke: EdgeFunctionInvoker,
    studyId: string,
    now: () => string = () => new Date().toISOString(),
  ) {
    this.invoke = invoke;
    this.studyId = studyId;
    this.now = now;
  }

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve(this.status);
  }

  async checkConnection(): Promise<PupilCloudStatus> {
    let response: EdgeFunctionResponse;
    try {
      response = await this.invoke(PUPIL_CONNECTION_TEST_FUNCTION, { studyId: this.studyId });
    } catch {
      response = { kind: 'network_error' };
    }
    this.status = interpretConnectionTestResponse(response, this.now());
    return this.status;
  }

  listRecordings(): Promise<PupilCloudRecordingCandidate[]> {
    return Promise.reject(new PupilCloudError('not_enabled'));
  }

  recordSynchronization(_linkedCloudIds: readonly string[]): Promise<void> {
    return Promise.reject(new PupilCloudError('not_enabled'));
  }
}
