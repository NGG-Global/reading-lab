import type {
  PupilCloudFailure,
  PupilCloudFeatures,
  PupilCloudRecordingCandidate,
  PupilCloudStatus,
  StudyDataset,
} from '../models';
import {
  EMPTY_PUPIL_CLOUD_STATUS,
  PupilCloudError,
  type PupilCloudGateway,
} from './PupilCloudGateway';
import type { StudyRepository } from './StudyRepository';

/** בונה רשימת הקלטות סינתטית מנתוני ההדגמה. */
export type SyntheticListingBuilder = (
  dataset: StudyDataset,
) => PupilCloudRecordingCandidate[] | Promise<PupilCloudRecordingCandidate[]>;

interface MockOptions {
  /** השהיה מדומה בכל פעולה, כדי שמצבי הטעינה ייראו. בבדיקות – 0. */
  delayMs?: number;
}

/**
 * Pupil Cloud מדומה למצב ההדגמה ולבדיקות. אינו פונה לרשת. הרשימה נבנית מנתוני
 * ההדגמה הסינתטיים שבמאגר המקומי, והמצב מדווח תמיד כ"מצב הדגמה" – לעולם לא
 * כ"מחובר".
 */
export class MockPupilCloudGateway implements PupilCloudGateway {
  readonly mode = 'demo';
  readonly features: PupilCloudFeatures = { connectionTest: true, discovery: true };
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

  async listRecordings(): Promise<PupilCloudRecordingCandidate[]> {
    await this.settle();
    const dataset = await this.repository.getDataset();
    return dataset ? await this.buildListing(dataset) : [];
  }

  async recordSynchronization(_linkedCloudIds: readonly string[]): Promise<void> {
    await this.settle();
    this.lastSyncedAt = new Date().toISOString();
  }
}
