import type {
  CloudRecordingAssets,
  Recording,
  ResearchAcquisition,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileKind,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { isRecordingDataKind, RECORDING_DATA_KINDS, type RecordingDataKind } from '../utils/researchFileKinds';
import { excludeArchived } from './archive';
import { categoryOfKind, filesOfEnrichment, filesOfRecording, isAvailableFile, storableRecordingKinds } from './researchFiles';

/*
 * מצב נתוני המחקר של הקלטה ותכנון משיכה (שלב 18D). פונקציות טהורות בלבד.
 *
 * לכל נתון שני מצבים נפרדים: מה ידוע על המקור ב-Pupil Cloud, ומה שמור במערכת. נתון שלא
 * נבדק, שהבדיקה שלו נכשלה או שאין דרך מתועדת לבדוק אותו אינו מוצג לעולם כ"חסר".
 */

export type AssetKey =
  | RecordingDataKind
  | 'mapped_fixations'
  | 'export_reference_image'
  | 'sections'
  | 'scene_video'
  | 'camera_calibration';

export type CloudAssetState =
  | 'not_checked'
  | 'available'
  | 'processing'
  | 'requires_mapping'
  | 'enrichment_import'
  | 'manual_export'
  | 'unsupported'
  | 'denied'
  | 'failed'
  | 'unknown'
  | 'not_linked';

export type StoredAssetState =
  | 'stored'
  | 'not_stored'
  | 'incomplete'
  | 'invalid'
  | 'disabled'
  | 'not_ready'
  | 'hidden'
  | 'unsupported';

export interface AssetRow {
  key: AssetKey;
  cloud: CloudAssetState;
  storage: StoredAssetState;
  /** הקובץ השמור. `null` – אין עותק זמין. */
  file: ResearchFile | null;
}

/** תוצאת הבדיקה של הקלטה, ומה שנבדק באותה בקשה. */
export interface CloudCheck {
  assets: CloudRecordingAssets;
  enrichmentAccess: boolean;
  checkedAt: string;
}

export const ENRICHMENT_ASSETS = ['mapped_fixations', 'export_reference_image', 'sections'] as const;

/** סדר ההצגה הוא סדר העדיפות למדידה. */
export const ASSET_KEYS: readonly AssetKey[] = [
  ...ENRICHMENT_ASSETS,
  ...RECORDING_DATA_KINDS,
  'scene_video',
  'camera_calibration',
];

/** ייצואי ההעשרה השמורים שיש בהם את ההקלטה, מהחדש לישן. */
export function enrichmentsOfRecording(snapshot: ResearchFileSnapshot, recordingId: string): ResearchEnrichment[] {
  return snapshot.enrichments
    .filter(
      (entry) =>
        entry.archivedAt === null &&
        filesOfEnrichment(snapshot.files, entry).files.some((file) => file.recordingIds.includes(recordingId)),
    )
    .sort((a, b) => b.storedAt.localeCompare(a.storedAt));
}

function recordingCloudState(recording: Recording, check: CloudCheck | null): CloudAssetState {
  if (recording.pupilCloudId === null) return 'not_linked';
  if (check === null) return 'not_checked';
  const { issue, processing, availability } = check.assets;
  if (issue === 'access_denied') return 'denied';
  if (issue === 'not_attempted') return 'not_checked';
  if (issue !== null || availability === 'trashed' || processing === 'error') return 'failed';
  if (availability === 'upload_incomplete' || processing === 'processing') return 'processing';
  return availability === 'available' && processing === 'processed' ? 'available' : 'unknown';
}

/** נתונים ממופים מגיעים מייצוא העשרה בלבד. אין דרך מתועדת לשאול אם הם קיימים. */
function mappedCloudState(recording: Recording, check: CloudCheck | null): CloudAssetState {
  if (recording.pupilCloudId === null) return 'not_linked';
  if (recording.mapping === 'not_applicable') return 'unsupported';
  if (recording.mapping !== 'completed') return 'requires_mapping';
  if (check === null) return 'not_checked';
  return check.enrichmentAccess ? 'enrichment_import' : 'manual_export';
}

function storedState(
  files: readonly ResearchFile[],
  kind: ResearchFileKind,
  snapshot: ResearchFileSnapshot | null,
  canSeeRawFiles: boolean,
): { storage: StoredAssetState; file: ResearchFile | null } {
  if (snapshot === null) return { storage: 'not_ready', file: null };
  if (!canSeeRawFiles) return { storage: 'hidden', file: null };
  const own = files.filter((file) => file.kind === kind);
  const available = own.filter(isAvailableFile).sort((a, b) => b.versionNumber - a.versionNumber || b.reservedAt.localeCompare(a.reservedAt));
  const [latest] = available;
  if (latest !== undefined) return { storage: 'stored', file: latest };
  if (own.some((file) => file.validation === 'invalid')) return { storage: 'invalid', file: null };
  if (own.some((file) => file.uploadStatus === 'reserved')) return { storage: 'incomplete', file: null };
  if (!snapshot.enabled[categoryOfKind(kind)]) return { storage: 'disabled', file: null };
  if (isRecordingDataKind(kind) && !storableRecordingKinds(snapshot).includes(kind)) return { storage: 'not_ready', file: null };
  return { storage: 'not_stored', file: null };
}

/** המצב של כל נתוני המחקר של הקלטה. */
export function assessRecordingAssets(
  recording: Recording,
  context: { snapshot: ResearchFileSnapshot | null; canSeeRawFiles: boolean; check: CloudCheck | null },
): AssetRow[] {
  const { snapshot, canSeeRawFiles, check } = context;
  const own = filesOfRecording(snapshot?.files ?? [], recording.id);
  // תמונת הייחוס אינה נושאת מזהה הקלטה: היא נמצאת דרך הייצוא שההקלטה כלולה בו.
  const exported =
    snapshot === null
      ? []
      : enrichmentsOfRecording(snapshot, recording.id).flatMap((entry) => filesOfEnrichment(snapshot.files, entry).files);
  return ASSET_KEYS.map((key): AssetRow => {
    if (key === 'scene_video' || key === 'camera_calibration') {
      return { key, cloud: 'unsupported', storage: 'unsupported', file: null };
    }
    const isRaw = isRecordingDataKind(key);
    return {
      key,
      cloud: isRaw ? recordingCloudState(recording, check) : mappedCloudState(recording, check),
      ...storedState(isRaw ? own : [...own, ...exported], key, snapshot, canSeeRawFiles),
    };
  });
}

/* ---------- תכנון ---------- */

/** למה הקלטה לא תימשך. `all_stored` – אין מה למשוך. */
export type AcquisitionBlocker = 'not_linked' | 'ambiguous' | 'all_stored' | 'processing' | 'denied' | 'failed';

export interface PlannedRecording {
  recording: Recording;
  /** הסוגים שיימשכו. ריק כשיש חסימה. */
  kinds: RecordingDataKind[];
  storedKinds: RecordingDataKind[];
  blocker: AcquisitionBlocker | null;
  /** הערכה לפי קבצים דומים שכבר שמורים. `null` – אין על מה לבסס הערכה. */
  estimatedBytes: number | null;
}

/** הסוגים שמסומנים מראש: כולם מלבד המבט הגולמי, שהוא הגדול ביותר. */
export function defaultAcquisitionKinds(snapshot: ResearchFileSnapshot): RecordingDataKind[] {
  return storableRecordingKinds(snapshot).filter((kind) => kind !== 'raw_gaze');
}

export function storedKindsOf(snapshot: ResearchFileSnapshot, recordingId: string): Set<RecordingDataKind> {
  const kinds = new Set<RecordingDataKind>();
  for (const file of filesOfRecording(snapshot.files, recordingId)) {
    if (isRecordingDataKind(file.kind) && isAvailableFile(file)) kinds.add(file.kind);
  }
  return kinds;
}

/** בתים לשנייה של הקלטה, לכל סוג, לפי הקבצים השמורים במחקר. */
function bytesPerSecond(dataset: StudyDataset, snapshot: ResearchFileSnapshot): Map<RecordingDataKind, number> {
  const durations = new Map(dataset.recordings.map((entry) => [entry.id, entry.durationSeconds]));
  const totals = new Map<RecordingDataKind, { bytes: number; seconds: number }>();
  for (const file of snapshot.files) {
    const [only] = file.recordingIds;
    const seconds = only === undefined || file.recordingIds.length !== 1 ? null : (durations.get(only) ?? null);
    if (!isRecordingDataKind(file.kind) || !isAvailableFile(file) || seconds === null || seconds <= 0) continue;
    const total = totals.get(file.kind) ?? { bytes: 0, seconds: 0 };
    totals.set(file.kind, { bytes: total.bytes + file.byteSize, seconds: total.seconds + seconds });
  }
  return new Map([...totals].map(([kind, { bytes, seconds }]) => [kind, bytes / seconds]));
}

export function planAcquisition(
  source: StudyDataset,
  snapshot: ResearchFileSnapshot,
  recordings: readonly Recording[],
  kinds: readonly RecordingDataKind[],
  options: { checks: ReadonlyMap<string, CloudCheck>; refresh: boolean },
): PlannedRecording[] {
  const dataset = excludeArchived(source);
  const rates = bytesPerSecond(dataset, snapshot);
  return recordings.map((recording) => {
    const stored = storedKindsOf(snapshot, recording.id);
    const wanted = kinds.filter((kind) => options.refresh || !stored.has(kind));
    const cloud = recordingCloudState(recording, options.checks.get(recording.id) ?? null);
    const blocker: AcquisitionBlocker | null =
      cloud === 'not_linked'
        ? 'not_linked'
        : dataset.recordings.filter((entry) => entry.pupilCloudId === recording.pupilCloudId).length !== 1
          ? 'ambiguous'
          : wanted.length === 0
            ? 'all_stored'
            : cloud === 'processing' || cloud === 'denied' || cloud === 'failed'
              ? cloud
              : null;
    const seconds = recording.durationSeconds;
    const sizes = wanted.map((kind) => {
      const rate = rates.get(kind);
      return rate === undefined || seconds === null ? null : rate * seconds;
    });
    return {
      recording,
      kinds: blocker === null ? wanted : [],
      storedKinds: RECORDING_DATA_KINDS.filter((kind) => stored.has(kind)),
      blocker,
      estimatedBytes:
        blocker !== null || sizes.includes(null) ? null : Math.round(sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)),
    };
  });
}

export interface AcquisitionPlanSummary {
  selected: number;
  ready: number;
  filesToStore: number;
  filesStored: number;
  blocked: Partial<Record<AcquisitionBlocker, number>>;
  /** `null` – לפחות להקלטה אחת אין הערכה. */
  estimatedBytes: number | null;
}

export function summarizePlan(plan: readonly PlannedRecording[]): AcquisitionPlanSummary {
  const ready = plan.filter((entry) => entry.blocker === null);
  const blocked: Partial<Record<AcquisitionBlocker, number>> = {};
  for (const entry of plan) if (entry.blocker !== null) blocked[entry.blocker] = (blocked[entry.blocker] ?? 0) + 1;
  return {
    selected: plan.length,
    ready: ready.length,
    filesToStore: ready.reduce((sum, entry) => sum + entry.kinds.length, 0),
    filesStored: plan.reduce((sum, entry) => sum + entry.storedKinds.length, 0),
    blocked,
    estimatedBytes: ready.some((entry) => entry.estimatedBytes === null)
      ? null
      : ready.reduce((sum, entry) => sum + (entry.estimatedBytes ?? 0), 0),
  };
}

/** המשיכות של הקלטה, מהחדשה לישנה. */
export function acquisitionsOfRecording(snapshot: ResearchFileSnapshot | null, recordingId: string): ResearchAcquisition[] {
  return (snapshot?.acquisitions ?? [])
    .filter((entry) => entry.recordingId === recordingId)
    .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt));
}
