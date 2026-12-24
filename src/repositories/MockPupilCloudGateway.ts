import type {
  CloudAssetReport,
  CloudEnrichment,
  CloudEnrichmentList,
  DiscoveredRecording,
  PupilCloudFailure,
  PupilCloudFeatures,
  PupilCloudStatus,
  PupilDiagnostics,
  PupilDiagnosticsRequest,
  PupilServiceReason,
  RecordingDiscovery,
  RecordingSyncRequest,
  RecordingSyncResult,
  StudyDataset,
} from '../models';
import { buildDemoDiagnostics } from './demoDiagnostics';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  PupilCloudError,
  type ArchiveOptions,
  type DiscoveryOptions,
  type PupilCloudGateway,
} from './PupilCloudGateway';
import type { StudyRepository } from './StudyRepository';

/** בונה רשימת הקלטות סינתטית מנתוני ההדגמה. */
export type SyntheticListingBuilder = (
  dataset: StudyDataset,
) => DiscoveredRecording[] | Promise<DiscoveredRecording[]>;

/** ארכיונים סינתטיים להדגמת המשיכה. `null` – אין נתונים להקלטה או להעשרה. */
export interface DemoArchives {
  recording: (dataset: StudyDataset, cloudId: string) => Promise<Uint8Array | null>;
  enrichments: (dataset: StudyDataset) => Promise<CloudEnrichment[]>;
  enrichment: (dataset: StudyDataset, enrichmentId: string) => Promise<Uint8Array | null>;
}

interface MockOptions {
  archives?: DemoArchives;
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
  readonly features: PupilCloudFeatures;
  private lastSyncedAt: string | null = null;
  private checkedAt: string | null = null;
  private pendingFailure: PupilCloudFailure | null = null;
  private readonly repository: StudyRepository;
  private readonly buildListing: SyntheticListingBuilder;
  private readonly delayMs: number;
  private readonly archives: DemoArchives | null;

  constructor(
    repository: StudyRepository,
    buildListing: SyntheticListingBuilder,
    { delayMs = 0, archives }: MockOptions = {},
  ) {
    this.repository = repository;
    this.buildListing = buildListing;
    this.delayMs = delayMs;
    this.archives = archives ?? null;
    this.features = {
      connectionTest: true,
      discovery: true,
      serverSync: false,
      diagnostics: true,
      acquisition: archives !== undefined,
    };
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

  async checkRecordingAssets(recordingIds: readonly string[]): Promise<CloudAssetReport> {
    await this.settle();
    const { archives, dataset } = await this.demoData();
    const recordings: CloudAssetReport['recordings'] = [];
    for (const recordingId of recordingIds) {
      const base = { recordingId, processing: null, availability: null, files: null, eventCount: null };
      if ((await archives.recording(dataset, recordingId)) === null) {
        recordings.push({ ...base, issue: 'recording_not_in_project' });
        continue;
      }
      recordings.push({
        ...base,
        issue: null,
        processing: 'processed',
        availability: 'available',
        eventCount: 4,
        files: [
          { category: 'fixations', count: 2, bytes: 18_000 },
          { category: 'gaze', count: 2, bytes: 410_000 },
          { category: 'blinks', count: 2, bytes: 3_000 },
          { category: 'scene_video', count: 1, bytes: 96_000_000 },
          { category: 'other', count: 5, bytes: null },
        ],
      });
    }
    return {
      complete: true,
      stopReason: null,
      recordings,
      enrichmentAccess: true,
      retryAfterSeconds: null,
      checkedAt: new Date().toISOString(),
    };
  }

  async downloadRecordingData(recordingId: string, options: ArchiveOptions = {}): Promise<Uint8Array> {
    return this.demoArchive(({ archives, dataset }) => archives.recording(dataset, recordingId), 'recording_not_in_project', options);
  }

  async listEnrichments(): Promise<CloudEnrichmentList> {
    await this.settle();
    const { archives, dataset } = await this.demoData();
    const enrichments = await archives.enrichments(dataset);
    return { enrichments, total: enrichments.length, checkedAt: new Date().toISOString() };
  }

  async downloadEnrichment(enrichmentId: string, options: ArchiveOptions = {}): Promise<Uint8Array> {
    return this.demoArchive(({ archives, dataset }) => archives.enrichment(dataset, enrichmentId), 'address_not_found', options);
  }

  private async demoData(): Promise<{ archives: DemoArchives; dataset: StudyDataset }> {
    const dataset = await this.repository.getDataset();
    if (this.archives === null || dataset === null) throw new PupilCloudError('not_enabled');
    return { archives: this.archives, dataset };
  }

  private async demoArchive(
    build: (data: { archives: DemoArchives; dataset: StudyDataset }) => Promise<Uint8Array | null>,
    missing: PupilServiceReason,
    { signal, onProgress }: ArchiveOptions,
  ): Promise<Uint8Array> {
    onProgress?.({ received: 0, total: null });
    await this.settle();
    const bytes = await build(await this.demoData());
    signal?.throwIfAborted();
    if (bytes === null) throw new PupilCloudError('refused', missing);
    onProgress?.({ received: bytes.byteLength, total: bytes.byteLength });
    return bytes;
  }

  async recordSynchronization(): Promise<void> {
    await this.settle();
    this.lastSyncedAt = new Date().toISOString();
  }
}
