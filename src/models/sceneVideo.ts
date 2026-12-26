import type { PupilServiceReason } from './pupilCloud';

/*
 * עותקים פרטיים של וידאו הסצנה (שלב 18F, מיגרציה 0018). המקור נשאר ב-Pupil Cloud ואינו
 * משתנה; השרת מעתיק הקלטה אחת לאחסון הפרטי של המחקר, בפעולה מפורשת.
 */

export type SceneVideoStatus = 'reserved' | 'stored' | 'failed' | 'missing';

export interface SceneVideo {
  id: string;
  recordingId: string;
  status: SceneVideoStatus;
  /** `null` – העותק לא אושר. */
  byteSize: number | null;
  crc32: string | null;
  /** קוד החוקר/ת שהעתיק/ה. */
  copiedBy: string | null;
  reservedAt: string;
  storedAt: string | null;
  archivedAt: string | null;
  version: number;
}

export interface SceneVideoSnapshot {
  /** מתג המחקר `video_storage_enabled`. כבוי – אין העתקה ואין צפייה. */
  enabled: boolean;
  videos: readonly SceneVideo[];
}

export type SceneVideoFailure =
  | PupilServiceReason
  | 'video_copy_disabled'
  | 'video_view_disabled'
  | 'already_stored'
  | 'copy_in_progress'
  | 'participant_withdrawn'
  | 'not_permitted'
  | 'storage_refused'
  | 'storage_quota'
  | 'storage_unavailable'
  | 'video_not_found'
  | 'several_videos'
  | 'recording_mismatch'
  | 'archive_damaged'
  | 'archive_unsupported'
  | 'time_limit'
  | 'not_confirmed'
  /** קודים של הדפדפן. */
  | 'copy_interrupted'
  | 'cancelled'
  | 'session_expired'
  | 'conflict'
  | 'not_ready'
  | 'network'
  | 'failed';
