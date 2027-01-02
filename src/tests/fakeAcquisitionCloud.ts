import type { CloudAssetReport, CloudEnrichmentList, PupilServiceReason } from '../models';
import { NotConfiguredPupilCloudGateway, PupilCloudError, type ArchiveOptions } from '../repositories';
import { buildStoredZip } from '../services/zipWriter';

/** Pupil Cloud מדומה למשיכת נתונים: ארכיונים שנקבעים בבדיקה. אין פנייה לרשת. */
export class FakeAcquisitionCloud extends NotConfiguredPupilCloudGateway {
  override readonly features = {
    connectionTest: false,
    discovery: false,
    serverSync: false,
    diagnostics: false,
    acquisition: true,
  };
  readonly recordings = new Map<string, Uint8Array>();
  readonly enrichments = new Map<string, { name: string; archive: Uint8Array; status?: string | null; updatedAt?: string }>();
  /** תקלות לפי סדר: ההורדה הבאה נכשלת בסיבה הראשונה. */
  readonly failures: PupilServiceReason[] = [];
  readonly downloads: string[] = [];
  listFailure: PupilServiceReason | null = null;
  enrichmentAccess = true;
  /** כאשר מוגדר, ההורדה ממתינה לו (לבדיקת ביטול). */
  hold: Promise<void> | null = null;

  override checkRecordingAssets(ids: readonly string[]): Promise<CloudAssetReport> {
    return Promise.resolve({
      complete: true,
      stopReason: null,
      enrichmentAccess: this.enrichmentAccess,
      retryAfterSeconds: null,
      checkedAt: '2026-12-23T10:00:00Z',
      recordings: ids.map((recordingId) =>
        this.recordings.has(recordingId)
          ? { recordingId, issue: null, processing: 'processed', availability: 'available', files: null, eventCount: null }
          : { recordingId, issue: 'recording_not_in_project', processing: null, availability: null, files: null, eventCount: null },
      ),
    });
  }

  private async serve(id: string, bytes: Uint8Array | undefined, options: ArchiveOptions): Promise<Uint8Array> {
    this.downloads.push(id);
    const reason = this.failures.shift();
    if (reason !== undefined) throw new PupilCloudError('unavailable', reason);
    if (this.hold !== null) {
      await Promise.race([
        this.hold,
        new Promise((_resolve, reject: (reason: DOMException) => void) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('cancelled', 'AbortError'));
          });
        }),
      ]);
    }
    if (bytes === undefined) throw new PupilCloudError('failed', 'address_not_found');
    options.onProgress?.({ received: bytes.byteLength, total: bytes.byteLength });
    return bytes;
  }

  override downloadRecordingData(id: string, options: ArchiveOptions = {}): Promise<Uint8Array> {
    return this.serve(id, this.recordings.get(id), options);
  }

  override listEnrichments(): Promise<CloudEnrichmentList> {
    if (this.listFailure !== null) return Promise.reject(new PupilCloudError('unavailable', this.listFailure));
    return Promise.resolve({
      enrichments: [...this.enrichments].map(([enrichmentId, { name, status = 'SUCCESS', updatedAt = null }]) => ({
        enrichmentId,
        name,
        reportedType: 'reference-image-mapper',
        reportedStatus: status,
        reportedCreatedAt: null,
        reportedUpdatedAt: updatedAt,
      })),
      total: this.enrichments.size,
      checkedAt: '2026-12-23T10:00:00Z',
    });
  }

  override downloadEnrichment(id: string, options: ArchiveOptions = {}): Promise<Uint8Array> {
    return this.serve(id, this.enrichments.get(id)?.archive, options);
  }
}

export function zipOfFiles(files: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  const encoder = new TextEncoder();
  return buildStoredZip(
    Object.entries(files).map(([path, content]) => ({ path, data: typeof content === 'string' ? encoder.encode(content) : content })),
  );
}

/** הקבצים של תיקייה אחת, בשורש הארכיון – כמו ייצוא של העשרה אחת. */
export function zipOfFolder(files: Readonly<Record<string, string | Uint8Array>>, folder: string): Uint8Array {
  const prefix = `${folder}/`;
  return zipOfFiles(
    Object.fromEntries(Object.entries(files).flatMap(([path, content]) => (path.startsWith(prefix) ? [[path.slice(prefix.length), content]] : []))),
  );
}
