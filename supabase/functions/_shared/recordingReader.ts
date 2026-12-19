// Reads the metadata of recordings of the authorized project, one recording at a
// time, with a bounded number of parallel requests and a cache of wearer lookups
// that lives for one request only. Used by discovery and by synchronisation, so
// that both apply exactly the same scope checks and the same allowlist.
//
// Requests per recording: GET /workspaces/{ws}/recordings/{rid} and, unless the
// wearer was already read in this request, GET /workspaces/{ws}/wearers/{wid}.
// A recording is requested only if the verified project lists it.

import type { FetchLike } from './boundedFetch.ts';
import type { VerifiedProject } from './projectScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import {
  readRecordingFields,
  readWearer,
  wearerReference,
  type RecordingAvailability,
  type RecordingProcessing,
  type RecordingTime,
} from './recordingMetadata.ts';
import { checkRecordingDetail, isRecordingInProject } from './recordingScope.ts';
import { isJsonObject } from './validation.ts';

/** Why the metadata of one recording could not be used, or what is missing in it. */
export const RECORDING_ISSUES = [
  // the recording could not be read
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'scope_mismatch',
  'fetch_timeout',
  'fetch_failed',
  // read, but incomplete
  'wearer_missing',
  'wearer_unavailable',
  'wearer_name_invalid',
  'recorded_at_missing',
  'duration_missing',
] as const;
export type RecordingIssue = (typeof RECORDING_ISSUES)[number];

/** The normalised, allowlisted metadata of one project recording. */
export interface ProjectRecording {
  /** Lower-case Pupil Cloud recording UUID. */
  recordingId: string;
  /** The wearer name when it is a valid participant code; otherwise `null`. */
  participantCode: string | null;
  /** Opaque wearer reference (never the Pupil Cloud wearer identifier). */
  wearerRef: string | null;
  time: RecordingTime | null;
  durationSeconds: number | null;
  processing: RecordingProcessing;
  availability: RecordingAvailability;
  /** Missing or invalid values; the recording itself was read. */
  issues: RecordingIssue[];
}

export type RecordingReadOutcome =
  | { kind: 'retrieved'; recording: ProjectRecording }
  | { kind: 'failed'; recordingId: string; issue: RecordingIssue }
  | { kind: 'rate_limited'; recordingId: string; retryAfterSeconds: number | null };

type WearerOutcome =
  | { kind: 'ok'; participantCode: string | null }
  | { kind: 'unavailable' }
  | { kind: 'rate_limited'; retryAfterSeconds: number | null };

export interface RecordingReaderContext {
  token: string;
  workspaceId: string;
  project: VerifiedProject;
  fetchFn: FetchLike;
  timeoutMs: number;
  /** Wearer lookups of this request, by wearer UUID. Never shared between requests. */
  wearers: Map<string, Promise<WearerOutcome>>;
}

export function createReaderContext(
  options: Omit<RecordingReaderContext, 'wearers'>,
): RecordingReaderContext {
  return { ...options, wearers: new Map() };
}

function readWearerOnce(context: RecordingReaderContext, wearerId: string): Promise<WearerOutcome> {
  const cached = context.wearers.get(wearerId);
  if (cached) return cached;
  const pending = (async (): Promise<WearerOutcome> => {
    const response = await getPupilResource(
      { kind: 'wearer', workspaceId: context.workspaceId, wearerId },
      context.token,
      context.fetchFn,
      context.timeoutMs,
    );
    if (response.kind === 'http_error' && response.status === 429) {
      return { kind: 'rate_limited', retryAfterSeconds: response.retryAfterSeconds };
    }
    if (response.kind !== 'ok') return { kind: 'unavailable' };
    const wearer = readWearer(response.body, wearerId, context.workspaceId);
    return wearer.ok ? { kind: 'ok', participantCode: wearer.participantCode } : { kind: 'unavailable' };
  })();
  context.wearers.set(wearerId, pending);
  return pending;
}

/** Reads one recording of the verified project and its wearer. Never throws. */
export async function readProjectRecording(
  context: RecordingReaderContext,
  recordingId: string,
): Promise<RecordingReadOutcome> {
  const id = recordingId.toLowerCase();
  if (!isRecordingInProject(context.project, id)) {
    return { kind: 'failed', recordingId: id, issue: 'recording_not_in_project' };
  }
  const response = await getPupilResource(
    { kind: 'recording', workspaceId: context.workspaceId, recordingId: id },
    context.token,
    context.fetchFn,
    context.timeoutMs,
  );
  if (response.kind !== 'ok') {
    if (response.kind === 'http_error') {
      if (response.status === 429) {
        return { kind: 'rate_limited', recordingId: id, retryAfterSeconds: response.retryAfterSeconds };
      }
      if (response.status === 404 || response.status === 410) {
        return { kind: 'failed', recordingId: id, issue: 'recording_not_found' };
      }
      if (response.status === 401 || response.status === 403) {
        return { kind: 'failed', recordingId: id, issue: 'access_denied' };
      }
      return { kind: 'failed', recordingId: id, issue: 'fetch_failed' };
    }
    return {
      kind: 'failed',
      recordingId: id,
      issue: response.kind === 'timeout' ? 'fetch_timeout' : 'fetch_failed',
    };
  }
  const detail = checkRecordingDetail(response.body, id, context.project, context.workspaceId);
  if (!detail.ok) {
    return {
      kind: 'failed',
      recordingId: id,
      issue: detail.reason === 'malformed_response' ? 'fetch_failed' : 'scope_mismatch',
    };
  }
  // checkRecordingDetail has confirmed an object; only allowlisted fields are read.
  const fields = readRecordingFields(isJsonObject(response.body) ? response.body : {});
  const issues: RecordingIssue[] = [];
  let participantCode: string | null = null;
  let wearerRef: string | null = null;
  if (fields.wearerId === null) {
    issues.push('wearer_missing');
  } else {
    const wearer = await readWearerOnce(context, fields.wearerId);
    if (wearer.kind === 'rate_limited') {
      return { kind: 'rate_limited', recordingId: id, retryAfterSeconds: wearer.retryAfterSeconds };
    }
    if (wearer.kind === 'unavailable') {
      issues.push('wearer_unavailable');
    } else {
      wearerRef = await wearerReference(context.project.id, fields.wearerId);
      participantCode = wearer.participantCode;
      if (participantCode === null) issues.push('wearer_name_invalid');
    }
  }
  if (fields.time === null) issues.push('recorded_at_missing');
  if (fields.durationSeconds === null) issues.push('duration_missing');
  return {
    kind: 'retrieved',
    recording: {
      recordingId: id,
      participantCode,
      wearerRef,
      time: fields.time,
      durationSeconds: fields.durationSeconds,
      processing: fields.processing,
      availability: fields.availability,
      issues,
    },
  };
}

/**
 * Reads recordings with at most `concurrency` requests in flight. `shouldStart` is
 * asked before each recording (the caller's time budget). After a rate limit no
 * further recording is started. Recordings that were not started are reported as
 * `null`; nothing is retried.
 */
export async function readRecordingsBounded(
  context: RecordingReaderContext,
  recordingIds: readonly string[],
  concurrency: number,
  shouldStart: () => boolean,
): Promise<(RecordingReadOutcome | null)[]> {
  const results: (RecordingReadOutcome | null)[] = recordingIds.map(() => null);
  let next = 0;
  let rateLimited = false;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (rateLimited || !shouldStart()) return;
      const index = next;
      next += 1;
      const recordingId = recordingIds[index];
      if (recordingId === undefined) return;
      const outcome = await readProjectRecording(context, recordingId);
      if (outcome.kind === 'rate_limited') rateLimited = true;
      results[index] = outcome;
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, recordingIds.length)) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}
