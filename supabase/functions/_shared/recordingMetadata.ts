// Normalisation of Pupil Cloud recording and wearer metadata (Phase 10A).
//
// Only an allowlist of fields is read from an upstream response, and every value
// is validated before it is used. Names, files, URLs, thumbnails, template data,
// device details and photographs are never read. The research participant code
// is the wearer name, accepted only when it looks like a code (see below).

import { isJsonObject, isUuid } from './validation.ts';

/** The time zone of the laboratory: local experiment dates are derived in it. */
export const RESEARCH_TIME_ZONE = 'Asia/Jerusalem';

/**
 * A participant code as the database accepts it (participants_code_valid), and with
 * at least one digit. The second rule keeps a wearer name that is a personal name
 * ("Dana", "Lab tablet") out of every response: such a name is never returned.
 */
const PARTICIPANT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** Upper bound of `recordings.duration_seconds` (numeric(9,3)). */
const MAX_DURATION_SECONDS = 999_999.999;

/** RFC 3339 date-time with an explicit offset, as the specification's `date-time`. */
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * The research participant code stored in the wearer name, exactly as entered:
 * no trimming, no case folding, no removal of leading zeros. `null` when the name
 * is not a valid code; the name itself is then discarded.
 */
export function participantCodeFromWearerName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  if (!PARTICIPANT_CODE_PATTERN.test(name) || !/\d/.test(name)) return null;
  return name;
}

/**
 * `duration_ns` (integer nanoseconds) in seconds, rounded to milliseconds.
 * `null` when the value is missing, not a non-negative integer, or out of range.
 */
export function durationSecondsFromNs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  const seconds = Math.round(value / 1_000_000) / 1000;
  return seconds <= MAX_DURATION_SECONDS ? seconds : null;
}

export interface RecordingTime {
  /** The original `recorded_at` value, unchanged. */
  recordedAt: string;
  /** Local experiment date in Asia/Jerusalem (YYYY-MM-DD). */
  localDate: string;
  /** Local start time in Asia/Jerusalem (HH:MM:SS, 24-hour clock). */
  localTime: string;
}

const LOCAL_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: RESEARCH_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Date and time of an instant in the research time zone. */
export function toResearchLocalTime(instant: Date): { localDate: string; localTime: string } {
  const parts = new Map<string, string>(
    LOCAL_FORMAT.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  const get = (type: string) => parts.get(type) ?? '';
  return {
    localDate: `${get('year')}-${get('month')}-${get('day')}`,
    localTime: `${get('hour')}:${get('minute')}:${get('second')}`,
  };
}

/**
 * Validates `recorded_at` and derives the local date and time. The original string is
 * kept as the stored value; an invalid or implausible value gives `null`.
 */
export function normalizeRecordedAt(value: unknown): RecordingTime | null {
  if (typeof value !== 'string') return null;
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  // A day that does not exist (31 February) is rolled over by Date; reject it.
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1) return null;
  return { recordedAt: value, ...toResearchLocalTime(instant) };
}

/** Processing state from `gazepipeline_status`, or `is_processed` when it is absent. */
export type RecordingProcessing = 'processed' | 'processing' | 'error' | 'unknown';

export function processingOf(recording: Record<string, unknown>): RecordingProcessing {
  switch (recording.gazepipeline_status) {
    case 'done':
      return 'processed';
    case 'queued':
    case 'processing':
      return 'processing';
    case 'error':
      return 'error';
    default:
      return recording.is_processed === true ? 'processed' : 'unknown';
  }
}

/**
 * `available` – uploaded and not in the trash; `upload_incomplete` – the upload has
 * not finished (`is_uploaded` false); `trashed` – moved to the trash in Pupil Cloud.
 */
export type RecordingAvailability = 'available' | 'upload_incomplete' | 'trashed';

export function availabilityOf(recording: Record<string, unknown>): RecordingAvailability {
  if (recording.trashed_at !== undefined && recording.trashed_at !== null) return 'trashed';
  return recording.is_uploaded === false ? 'upload_incomplete' : 'available';
}

/** The allowlisted fields of a recording detail, already validated. */
export interface RecordingFields {
  wearerId: string | null;
  time: RecordingTime | null;
  durationSeconds: number | null;
  processing: RecordingProcessing;
  availability: RecordingAvailability;
}

/** Reads the allowlisted fields of `RecordingWithFilesResponse`. Nothing else is kept. */
export function readRecordingFields(result: Record<string, unknown>): RecordingFields {
  return {
    wearerId: isUuid(result.wearer_id) ? result.wearer_id.toLowerCase() : null,
    time: normalizeRecordedAt(result.recorded_at),
    durationSeconds: durationSecondsFromNs(result.duration_ns),
    processing: processingOf(result),
    availability: availabilityOf(result),
  };
}

export type WearerCheck =
  | { ok: true; participantCode: string | null }
  | { ok: false; reason: 'workspace_mismatch' | 'wearer_mismatch' | 'malformed_response' };

/**
 * `result` of `GET /workspaces/{ws}/wearers/{id}` (schema `Wearer`). Only `id`,
 * `workspace_id` and `name` are read; the photo and every other field are ignored.
 */
export function readWearer(result: unknown, wearerId: string, workspaceId: string): WearerCheck {
  if (!isJsonObject(result) || !isUuid(result.id) || typeof result.name !== 'string') {
    return { ok: false, reason: 'malformed_response' };
  }
  if (result.id.toLowerCase() !== wearerId.toLowerCase()) return { ok: false, reason: 'wearer_mismatch' };
  if (result.workspace_id !== undefined && result.workspace_id !== null) {
    if (!isUuid(result.workspace_id) || result.workspace_id.toLowerCase() !== workspaceId.toLowerCase()) {
      return { ok: false, reason: 'workspace_mismatch' };
    }
  }
  return { ok: true, participantCode: participantCodeFromWearerName(result.name) };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * An opaque, stable reference to a wearer within the authorized project: lets the
 * application notice two wearers with the same code without receiving a Pupil Cloud
 * identifier. 16 hexadecimal characters of SHA-256 over the project and wearer UUIDs.
 */
export async function wearerReference(projectId: string, wearerId: string): Promise<string> {
  const hash = await sha256Hex(`wearer:${projectId.toLowerCase()}:${wearerId.toLowerCase()}`);
  return hash.slice(0, 16);
}

/** A short fingerprint of the project's recording list, to notice changes between batches. */
export async function recordingListFingerprint(sortedIds: readonly string[]): Promise<string> {
  const hash = await sha256Hex(`recordings:${sortedIds.join(',')}`);
  return hash.slice(0, 16);
}
