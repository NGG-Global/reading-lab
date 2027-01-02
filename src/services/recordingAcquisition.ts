import type {
  AcquisitionOutcome,
  NewResearchAcquisition,
  PupilCloudFailure,
  PupilServiceReason,
  Recording,
  ResearchFileFailure,
  ResearchFileSnapshot,
} from '../models';
import { PupilCloudError, type ArchiveOptions } from '../repositories';
import type { RecordingDataKind } from '../utils/researchFileKinds';
import { sha256Hex } from '../utils/sha256';
import { storedKindsOf } from './dataAcquisition';
import { pupilZipEntries } from './pupilExport';
import { rawReplacementOf, readRawRecordingExport, storageRequest, type StorableFile } from './pupilStorage';
import type { StoreFileRequest } from './researchFileStore';
import { MAX_RESEARCH_FILE_BYTES } from './researchFiles';

/*
 * משיכה של נתוני הקלטה אחת (שלב 18D.2): הורדה → בדיקת הארכיון → שמירת הקבצים שנבחרו
 * במסלול של שלב 18C → רישום ביומן.
 *
 * - סוגים שכבר שמורים אינם נמשכים שוב, אלא אם התבקשה גרסה חדשה. אם הכול שמור אין הורדה.
 * - הארכיון שייך להקלטה אחת. קובץ שיש בו הקלטה אחרת פוסל את כל הארכיון.
 * - הארכיון עצמו אינו נשמר. נשמרים רק הקבצים שנבחרו, בבתים המקוריים שלהם.
 * - כישלון אינו פוגע במה שכבר נשמר, וניסיון חוזר ממשיך מהקבצים החסרים.
 */

export type ArchiveProblem = 'archive_unreadable' | 'recording_mismatch' | 'files_not_found' | 'several_files';

export type AcquisitionProblem =
  | { source: 'cloud'; failure: PupilCloudFailure; reason: PupilServiceReason | null; retryAfterSeconds: number | null }
  | { source: 'storage'; failure: ResearchFileFailure }
  | { source: 'archive'; reason: ArchiveProblem };

export interface AcquisitionResult {
  outcome: AcquisitionOutcome;
  problem: AcquisitionProblem | null;
  archiveSha256: string | null;
  archiveBytes: number | null;
  found: number;
  stored: number;
  alreadyStored: number;
  failed: number;
  /** סוגים שהתבקשו ולא היו בארכיון. */
  notFound: RecordingDataKind[];
  /** סוגים שהקובץ שלהם הגיע בלי שורות (למשל הקלטה בלי מצמוצים). אינם נשמרים. */
  empty: RecordingDataKind[];
}

export type AcquisitionPhase = 'downloading' | 'reading' | 'storing';

export interface AcquisitionDeps {
  download: (cloudId: string, options: ArchiveOptions) => Promise<Uint8Array>;
  /** מצב המרשם העדכני. */
  snapshot: () => ResearchFileSnapshot | null;
  upload: (
    files: readonly { file: StorableFile; request: StoreFileRequest }[],
    signal: AbortSignal,
  ) => Promise<{ stored: number; alreadyStored: number; failed: number; failure: ResearchFileFailure | null }>;
  signal: AbortSignal;
  onPhase: (phase: AcquisitionPhase) => void;
  onProgress: NonNullable<ArchiveOptions['onProgress']>;
}

export const EMPTY_ACQUISITION: Omit<AcquisitionResult, 'outcome' | 'problem'> = {
  archiveSha256: null,
  archiveBytes: null,
  found: 0,
  stored: 0,
  alreadyStored: 0,
  failed: 0,
  notFound: [],
  empty: [],
};

/** השגיאה של השער כקוד. ביטול מוחזר כ-`null`. */
export function cloudProblemOf(error: unknown, signal: AbortSignal | undefined): AcquisitionProblem | null {
  if (signal?.aborted === true) return null;
  if (error instanceof PupilCloudError) {
    return { source: 'cloud', failure: error.reason, reason: error.detail, retryAfterSeconds: error.retryAfterSeconds };
  }
  return { source: 'cloud', failure: 'failed', reason: null, retryAfterSeconds: null };
}

export async function acquireRecording(
  recording: Recording,
  kinds: readonly RecordingDataKind[],
  refresh: boolean,
  deps: AcquisitionDeps,
): Promise<AcquisitionResult> {
  const before = deps.snapshot();
  if (recording.pupilCloudId === null || before === null) {
    return { ...EMPTY_ACQUISITION, outcome: 'failed', problem: { source: 'storage', failure: 'not_ready' } };
  }
  const cloudId = recording.pupilCloudId;
  const present = storedKindsOf(before, recording.id);
  const wanted = kinds.filter((kind) => refresh || !present.has(kind));
  if (wanted.length === 0) return { ...EMPTY_ACQUISITION, outcome: 'nothing_new', problem: null };

  deps.onPhase('downloading');
  let bytes: Uint8Array;
  try {
    bytes = await deps.download(cloudId, { signal: deps.signal, onProgress: deps.onProgress });
  } catch (error) {
    const problem = cloudProblemOf(error, deps.signal);
    return { ...EMPTY_ACQUISITION, outcome: problem === null ? 'cancelled' : 'failed', problem };
  }

  deps.onPhase('reading');
  const base = { ...EMPTY_ACQUISITION, archiveSha256: await sha256Hex(bytes), archiveBytes: bytes.byteLength };
  const refuse = (reason: ArchiveProblem): AcquisitionResult => ({
    ...base,
    outcome: 'failed',
    problem: { source: 'archive', reason },
  });
  const archive = pupilZipEntries(bytes);
  if (!archive.ok) return refuse('archive_unreadable');
  const { files } = await readRawRecordingExport(archive.entries, wanted);
  if (files.some((file) => file.recordingRefs.some((ref) => ref.toLowerCase() !== cloudId.toLowerCase()))) return refuse('recording_mismatch');

  const filled = files.filter((file) => file.recordingRefs.length > 0);
  const empty = wanted.filter((kind) => files.some((file) => file.kind === kind) && !filled.some((file) => file.kind === kind));
  const notFound = wanted.filter((kind) => !files.some((file) => file.kind === kind));
  if (files.length === 0) return refuse('files_not_found');
  // שני קבצים שונים מאותו סוג באותה הקלטה: אין דרך לדעת מי הנכון, ולכן אף אחד לא נשמר.
  const single = filled.filter((file) => filled.filter((other) => other.kind === file.kind).length === 1);
  const storable = single.filter((file) => file.byteSize <= MAX_RESEARCH_FILE_BYTES);
  const refused = filled.length - storable.length;
  const refusal: AcquisitionProblem | null =
    single.length < filled.length
      ? { source: 'archive', reason: 'several_files' }
      : refused > 0
        ? { source: 'storage', failure: 'too_large' }
        : null;
  if (deps.signal.aborted) return { ...base, outcome: 'cancelled', problem: null, notFound, empty };

  deps.onPhase('storing');
  const snapshot = deps.snapshot() ?? before;
  const result = await deps.upload(
    storable.map((file) => ({
      file,
      request: {
        ...storageRequest(file, [recording.id], { snapshot, replaces: null }),
        // משיכה חוזרת בתוכן שונה נשמרת כגרסה חדשה; הקובץ הקודם נשאר.
        replacesFileId: rawReplacementOf(snapshot, file, [recording.id])?.id ?? null,
      },
    })),
    deps.signal,
  );
  const failed = result.failed + refused;
  const counts = { ...base, found: filled.length, stored: result.stored, alreadyStored: result.alreadyStored, failed, notFound, empty };
  if (result.failure === 'cancelled') return { ...counts, outcome: 'cancelled', problem: null };
  const problem: AcquisitionProblem | null =
    result.failure === null ? refusal : { source: 'storage', failure: result.failure };
  if (failed > 0) return { ...counts, outcome: result.stored > 0 ? 'partial' : 'failed', problem };
  return { ...counts, outcome: result.stored > 0 ? 'stored' : 'nothing_new', problem: null };
}

/** קוד קבוע ליומן. אינו כולל טקסט של השרת. */
export function reasonCodeOf(problem: AcquisitionProblem | null): string | null {
  if (problem === null) return null;
  if (problem.source === 'cloud') return problem.reason ?? problem.failure;
  return problem.source === 'archive' ? problem.reason : `storage_${problem.failure}`;
}

/** הרשומה ביומן. `null` – לא נשלחה בקשה ל-Pupil Cloud, ולכן אין מה לרשום. */
export function acquisitionRecordOf(
  target: { recordingId: string } | { enrichmentId: string },
  result: AcquisitionResult,
): NewResearchAcquisition | null {
  if (result.archiveSha256 === null && result.problem === null) return null;
  const isRecording = 'recordingId' in target;
  return {
    source: isRecording ? 'recording_data' : 'enrichment_export',
    evidence: isRecording ? 'specification' : 'official_example',
    recordingId: isRecording ? target.recordingId : null,
    enrichmentId: isRecording ? null : target.enrichmentId,
    archiveSha256: result.archiveSha256,
    archiveBytes: result.archiveBytes,
    foundCount: result.found,
    storedCount: result.stored,
    alreadyStoredCount: result.alreadyStored,
    failedCount: result.failed,
    outcome: result.outcome,
    reasonCode: reasonCodeOf(result.problem),
  };
}

const RECORDING_ONLY = new Set<PupilServiceReason>([
  'enrichment_not_in_project',
  'recording_not_in_project',
  'recording_not_in_study',
  'recording_unavailable',
  'recording_trashed',
  'recording_not_uploaded',
  'recording_processing',
  'recording_processing_failed',
  'export_not_ready',
  'address_not_found',
  'access_denied',
  'redirected',
  'file_too_large',
  'unexpected_answer',
  'transfer_interrupted',
  'upstream_timeout',
]);

/**
 * תקלה שתחזור גם בהקלטה הבאה (הגבלת קצב, מכסה, התחברות, הגדרות): התור נעצר, וההקלטות
 * שנותרו ממתינות להמשך יזום.
 */
export function stopsQueue(problem: AcquisitionProblem | null): boolean {
  if (problem === null || problem.source === 'archive') return false;
  if (problem.source === 'cloud') return problem.reason === null || !RECORDING_ONLY.has(problem.reason);
  return ['quota', 'rate_limited', 'network', 'session_expired', 'disabled', 'not_ready', 'forbidden'].includes(problem.failure);
}
