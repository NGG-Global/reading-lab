import type {
  DiscoveredRecording,
  PupilCloudFailure,
  PupilCloudFeatures,
  PupilCloudStatus,
  PupilDiagnostics,
  PupilDiagnosticsRequest,
  RecordingDiscovery,
  RecordingSyncRequest,
  RecordingSyncResult,
  StudyDataset,
} from '../models';
import { buildDemoDiagnostics } from './demoDiagnostics';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  PupilCloudError,
  type DiscoveryOptions,
  type PupilCloudGateway,
} from './PupilCloudGateway';
import type { StudyRepository } from './StudyRepository';

/** בונה רשימת הקלטות סינתטית מנתוני ההדגמה. */
export type SyntheticListingBuilder = (
  dataset: StudyDataset,
) => DiscoveredRecording[] | Promise<DiscoveredRecording[]>;

interface MockOptions {
  /** השהיה מדומה בכל פעולה, כדי שמצבי הטעינה ייראו. בבדיקות – 0. */
  delayMs?: number;
}

/** גודל קבוצה מדומה, כדי שההתקדמות תוצג כמו בשער החי. */
const DEMO_BATCH_SIZE = 20;

/**
 * Pupil Cloud מדומה למצב ההדגמה ולבדיקות. אינו פונה לרשת. הרשימה נבנית מנתוני
 * ההדגמה הסינתטיים שבמאגר המקומי, והמצב מדווח תמיד כ"מצב הדגמה" – לעולם לא
 * כ"מחובר". הסנכרון נשמר במאגר המקומי ולא כאן (`serverSync` כבוי).
 */
export class MockPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'demo';
  readonly features: PupilCloudFeatures = {
    connectionTest: true,
    discovery: true,
    serverSync: false,
    diagnostics: true,
  };
  private lastSyncedAt: string | null = null;
  private checkedAt: string | null = null;
  private pendingFailure: PupilCloudFailure | null = null;
  private readonly repository: StudyRepository;
  private readonly buildListing: SyntheticListingBuilder;
  private readonly delayMs: number;

  constructor(
    repository: StudyRepository,
    buildListing: SyntheticListingBuilder,
    { delayMs = 0 }: MockOptions = {},
  ) {
    this.repository = repository;
    this.buildListing = buildListing;
    this.delayMs = delayMs;
  }

  /** בבדיקות: הפעולה הבאה תיכשל בסיבה שנבחרה. */
  failNext(reason: PupilCloudFailure): void {
    this.pendingFailure = reason;
  }

  private async settle(): Promise<void> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    const failure = this.pendingFailure;
    if (failure) {
      this.pendingFailure = null;
      throw new PupilCloudError(failure);
    }
  }

  private status(): PupilCloudStatus {
    return {
      ...EMPTY_PUPIL_CLOUD_STATUS,
      connection: 'simulated',
      lastSyncedAt: this.lastSyncedAt,
      checkedAt: this.checkedAt,
    };
  }

  getStatus(): Promise<PupilCloudStatus> {
    return Promise.resolve(this.status());
  }

  async checkConnection(): Promise<PupilCloudStatus> {
    await this.settle();
    this.checkedAt = new Date().toISOString();
    return this.status();
  }

  async discoverRecordings(options: DiscoveryOptions = {}): Promise<RecordingDiscovery> {
    await this.settle();
    const dataset = await this.repository.getDataset();
    const recordings = dataset ? await this.buildListing(dataset) : [];
    const total = recordings.length;
    options.onProgress?.({ processed: 0, total });
    for (let processed = 0; processed < total; processed += DEMO_BATCH_SIZE) {
      if (options.signal?.aborted) throw new PupilCloudError('failed');
      options.onProgress?.({ processed: Math.min(total, processed + DEMO_BATCH_SIZE), total });
    }
    return {
      projectRecordingCount: total,
      recordings,
      complete: true,
      stopReason: null,
      stopDetail: null,
      retryAfterSeconds: null,
      discoveredAt: new Date().toISOString(),
    };
  }

  synchronize(_request: RecordingSyncRequest): Promise<RecordingSyncResult> {
    return Promise.reject(new PupilCloudError('not_enabled'));
  }

  async diagnoseRecording(request: PupilDiagnosticsRequest): Promise<PupilDiagnostics> {
    await this.settle();
    return buildDemoDiagnostics(request, new Date().toISOString());
  }

  async recordSynchronization(): Promise<void> {
    await this.settle();
    this.lastSyncedAt = new Date().toISOString();
  }
}
