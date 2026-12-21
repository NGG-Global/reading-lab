import type {
  DiscoveredRecording,
  DiscoveryStopReason,
  PupilCloudFeatures,
  PupilCloudStatus,
  PupilDiagnostics,
  PupilDiagnosticsRequest,
  PupilServiceReason,
  RecordingDiscovery,
  RecordingSyncRequest,
  RecordingSyncResult,
} from '../models';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  PupilCloudError,
  type DiscoveryOptions,
  type PupilCloudGateway,
} from './PupilCloudGateway';
import {
  interpretConnectionTestResponse,
  type EdgeFunctionResponse,
} from './pupilConnectionResponse';
import { parseDiagnosticsBody } from './pupilDiagnosticsResponse';
import {
  DISCOVERY_BATCH_SIZE,
  parseDiscoveryBody,
  parseSyncBody,
  serviceError,
} from './pupilServiceResponses';

/** שמות הפונקציות בפרויקט Supabase. אין בדפדפן כתובת או מזהה של Pupil Cloud. */
export const PUPIL_CONNECTION_TEST_FUNCTION = 'pupil-connection-test';
export const PUPIL_DISCOVER_FUNCTION = 'pupil-discover-recordings';
export const PUPIL_SYNC_FUNCTION = 'pupil-sync-recordings';
export const PUPIL_DIAGNOSTICS_FUNCTION = 'pupil-data-diagnostics';

/** קריאה לפונקציית Edge Function עם ההתחברות הנוכחית. הגוף – JSON בלבד. */
export type EdgeFunctionInvoker = (
  name: string,
  body: Readonly<Record<string, unknown>>,
) => Promise<EdgeFunctionResponse>;

/**
 * השער החי: פונה רק לארבע הפונקציות בפרויקט Supabase של המחקר, עם אסימון
 * ההתחברות של המשתמש. הגוף כולל את מזהה המחקר, מיקום בגילוי, או מזהי הקלטות
 * והחלטות שיוך בסנכרון; סביבת העבודה, פרויקט המחקר ואסימון Pupil Cloud מוגדרים
 * בצד השרת בלבד, והשרת קורא מחדש את פרטי ההקלטות לפני כל שמירה.
 */
export class EdgeFunctionPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'live';
  readonly features: PupilCloudFeatures = {
    connectionTest: true,
    discovery: true,
    serverSync: true,
    diagnostics: true,
  };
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

  private async call(
    name: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<EdgeFunctionResponse> {
    try {
      return await this.invoke(name, body);
    } catch {
      return { kind: 'network_error' };
    }
  }

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve(this.status);
  }

  async checkConnection(): Promise<PupilCloudStatus> {
    const response = await this.call(PUPIL_CONNECTION_TEST_FUNCTION, { studyId: this.studyId });
    this.status = {
      ...interpretConnectionTestResponse(response, this.now()),
      lastSyncedAt: this.status.lastSyncedAt,
    };
    return this.status;
  }

  /**
   * גילוי בקבוצות של 20 הקלטות. קבוצה שנעצרה במגבלת הזמן של השרת ממשיכה מהמקום
   * שבו נעצרה; מגבלת קצב של Pupil Cloud, שינוי ברשימת הפרויקט או תקלה עוצרים את
   * הגילוי, והתוצאה מסומנת כחלקית – לעולם לא כשלמה.
   */
  async discoverRecordings({ onProgress, signal }: DiscoveryOptions = {}): Promise<RecordingDiscovery> {
    const byId = new Map<string, DiscoveredRecording>();
    let total: number | null = null;
    let fingerprint: string | null = null;
    let offset = 0;
    let calls = 0;
    let maxCalls = 3;
    let stop: {
      reason: DiscoveryStopReason;
      detail: PupilServiceReason | null;
      retryAfterSeconds: number | null;
    } | null = null;
    const processed = () =>
      [...byId.values()].filter((item) => item.retrieval !== 'not_attempted').length;
    onProgress?.({ processed: 0, total: null });

    for (;;) {
      if (signal?.aborted) throw new PupilCloudError('failed');
      calls += 1;
      const response = await this.call(PUPIL_DISCOVER_FUNCTION, { studyId: this.studyId, offset });
      if (signal?.aborted) throw new PupilCloudError('failed');
      const parsed = response.kind === 'response' ? parseDiscoveryBody(response.body) : null;
      if (parsed?.kind !== 'batch' || parsed.offset !== offset) {
        const error = serviceError(response, parsed?.kind === 'failure' ? parsed : null);
        // לפני שנבדקה הקלטה כלשהי אין תוצאה חלקית להציג.
        if (total === null) throw error;
        stop = { reason: 'service_error', detail: error.detail, retryAfterSeconds: error.retryAfterSeconds };
        break;
      }
      if (fingerprint === null || total === null) {
        fingerprint = parsed.fingerprint;
        total = parsed.projectRecordingCount;
        maxCalls = Math.ceil(total / DISCOVERY_BATCH_SIZE) * 3 + 3;
      } else if (parsed.fingerprint !== fingerprint || parsed.projectRecordingCount !== total) {
        stop = { reason: 'listing_changed', detail: 'listing_changed', retryAfterSeconds: null };
        break;
      }

      const before = processed();
      for (const item of parsed.recordings) {
        const known = byId.get(item.cloudId);
        if (
          !known ||
          known.retrieval === 'not_attempted' ||
          (known.retrieval === 'failed' && item.retrieval === 'retrieved')
        ) {
          byId.set(item.cloudId, item);
        }
      }
      onProgress?.({ processed: processed(), total });

      if (!parsed.complete) {
        if (parsed.stopReason === 'rate_limited') {
          stop = { reason: 'rate_limited', detail: 'rate_limited', retryAfterSeconds: parsed.retryAfterSeconds };
          break;
        }
        // מגבלת הזמן של השרת: ממשיכים מאותה נקודה, אם הייתה התקדמות.
        if (processed() === before || calls >= maxCalls || parsed.resumeOffset === null) {
          stop = { reason: 'time_limit', detail: 'upstream_timeout', retryAfterSeconds: null };
          break;
        }
        offset = parsed.resumeOffset;
        continue;
      }
      if (parsed.nextOffset === null) break;
      if (calls >= maxCalls) {
        stop = { reason: 'time_limit', detail: 'upstream_timeout', retryAfterSeconds: null };
        break;
      }
      offset = parsed.nextOffset;
    }

    const recordings = [...byId.values()];
    const projectRecordingCount = total ?? 0;
    const complete =
      stop === null &&
      recordings.length === projectRecordingCount &&
      recordings.every((item) => item.retrieval !== 'not_attempted');
    return {
      projectRecordingCount,
      recordings,
      complete,
      stopReason: complete ? null : (stop?.reason ?? 'service_error'),
      stopDetail: complete ? null : (stop?.detail ?? null),
      retryAfterSeconds: stop?.retryAfterSeconds ?? null,
      discoveredAt: this.now(),
    };
  }

  async synchronize(request: RecordingSyncRequest): Promise<RecordingSyncResult> {
    const response = await this.call(PUPIL_SYNC_FUNCTION, {
      studyId: this.studyId,
      participants: request.participants,
      sessions: request.sessions,
      recordings: request.recordings,
    });
    const parsed =
      response.kind === 'response'
        ? parseSyncBody(
            response.body,
            request.recordings.map((entry) => entry.recordingId),
          )
        : null;
    if (parsed?.kind === 'result') return parsed.result;
    throw serviceError(response, parsed?.kind === 'failure' ? parsed : null);
  }

  async diagnoseRecording(request: PupilDiagnosticsRequest): Promise<PupilDiagnostics> {
    const response = await this.call(PUPIL_DIAGNOSTICS_FUNCTION, {
      studyId: this.studyId,
      recordingId: request.recordingId,
      enrichmentId: request.enrichmentId,
      includeExampleEndpoints: request.includeExampleEndpoints,
    });
    const parsed = response.kind === 'response' ? parseDiagnosticsBody(response.body) : null;
    if (parsed?.kind === 'report') return parsed.report;
    throw serviceError(response, parsed);
  }

  recordSynchronization(): Promise<void> {
    this.status = { ...this.status, lastSyncedAt: this.now() };
    return Promise.resolve();
  }
}
