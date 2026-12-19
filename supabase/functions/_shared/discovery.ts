// Recording discovery (Phase 10A): reads the recordings of the authorized Pupil
// Cloud project, one bounded batch per request, and returns allowlisted metadata.
// It creates, changes and downloads nothing, in Pupil Cloud or in the database.

import type { FetchLike } from './boundedFetch.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import {
  openIntegrationScope,
  type ScopeFailureReason,
  type ScopeFailureState,
} from './integrationScope.ts';
import type { EnvReader } from './pupilSettings.ts';
import {
  createReaderContext,
  readRecordingsBounded,
  type RecordingIssue,
} from './recordingReader.ts';
import {
  recordingListFingerprint,
  type RecordingAvailability,
  type RecordingProcessing,
} from './recordingMetadata.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

/** Recordings read per request. 68 recordings take four requests. */
export const DISCOVERY_BATCH_SIZE = 20;
/** Parallel requests to Pupil Cloud within one batch. */
export const DISCOVERY_CONCURRENCY = 4;
/** No recording is started after this time; the rest is reported as not attempted. */
export const DISCOVERY_BUDGET_MS = 30_000;
export const DISCOVERY_SUPABASE_TIMEOUT_MS = 5_000;
export const DISCOVERY_PUPIL_TIMEOUT_MS = 8_000;

export type DiscoveryState = 'ok' | 'partial' | ScopeFailureState;
export type DiscoveryReason = ScopeFailureReason | 'invalid_request';

export interface DiscoveredItem {
  recordingId: string;
  /** `retrieved` – metadata read; `failed` – not readable; `not_attempted` – batch stopped. */
  status: 'retrieved' | 'failed' | 'not_attempted';
  issues: RecordingIssue[];
  participantCode: string | null;
  wearerRef: string | null;
  recordedAt: string | null;
  localDate: string | null;
  localTime: string | null;
  durationSeconds: number | null;
  processing: RecordingProcessing | null;
  availability: RecordingAvailability | null;
  /** Always true: only identifiers from the verified project are ever read. */
  projectVerified: true;
}

export interface DiscoveryResult {
  state: DiscoveryState;
  reason: DiscoveryReason | null;
  /** Number of recordings the verified project lists. `null` when not verified. */
  projectRecordingCount: number | null;
  /** Changes when the project's recording list changes between two batches. */
  fingerprint: string | null;
  offset: number;
  batchSize: number;
  /** Start of the next batch; `null` after the last one. */
  nextOffset: number | null;
  /** Where to continue after a stop (rate limit, time budget); `null` when complete. */
  resumeOffset: number | null;
  recordings: DiscoveredItem[];
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export interface DiscoveryDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  /** Milliseconds since an arbitrary origin, for the time budget. */
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  budgetMs?: number;
}

/** `{"studyId": "<uuid>", "offset": <integer>}` and nothing else. */
export function parseDiscoveryRequest(body: unknown): { studyId: string; offset: number } | null {
  if (!isJsonObject(body)) return null;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== 'offset' || keys[1] !== 'studyId') return null;
  const { studyId, offset } = body;
  if (!isUuid(studyId)) return null;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) {
    return null;
  }
  return { studyId, offset };
}

function emptyItem(recordingId: string, status: DiscoveredItem['status'], issues: RecordingIssue[]) {
  const item: DiscoveredItem = {
    recordingId,
    status,
    issues,
    participantCode: null,
    wearerRef: null,
    recordedAt: null,
    localDate: null,
    localTime: null,
    durationSeconds: null,
    processing: null,
    availability: null,
    projectVerified: true,
  };
  return item;
}

export async function handleDiscoverRecordings(
  request: Request,
  deps: DiscoveryDependencies,
): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();

  const respond = (
    state: DiscoveryState,
    reason: DiscoveryReason | null,
    httpStatus: number,
    extra: Partial<Omit<DiscoveryResult, 'state' | 'reason' | 'checkedAt'>> = {},
  ): Response => {
    const result: DiscoveryResult = {
      state,
      reason,
      projectRecordingCount: extra.projectRecordingCount ?? null,
      fingerprint: extra.fingerprint ?? null,
      offset: extra.offset ?? 0,
      batchSize: DISCOVERY_BATCH_SIZE,
      nextOffset: extra.nextOffset ?? null,
      resumeOffset: extra.resumeOffset ?? null,
      recordings: extra.recordings ?? [],
      retryAfterSeconds: extra.retryAfterSeconds ?? null,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseDiscoveryRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);

    const pupilTimeoutMs = deps.pupilTimeoutMs ?? DISCOVERY_PUPIL_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs: deps.supabaseTimeoutMs ?? DISCOVERY_SUPABASE_TIMEOUT_MS,
      pupilTimeoutMs,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { offset: parsed.offset, retryAfterSeconds });
    }
    const { scope } = opened;
    const total = scope.recordingIds.length;
    const fingerprint = await recordingListFingerprint(scope.recordingIds);
    const batch = scope.recordingIds.slice(parsed.offset, parsed.offset + DISCOVERY_BATCH_SIZE);
    const end = parsed.offset + batch.length;

    const context = createReaderContext({
      token: scope.settings.token,
      workspaceId: scope.settings.workspaceId,
      project: scope.project,
      fetchFn: deps.fetchFn,
      timeoutMs: pupilTimeoutMs,
    });
    const budget = deps.budgetMs ?? DISCOVERY_BUDGET_MS;
    const outcomes = await readRecordingsBounded(
      context,
      batch,
      DISCOVERY_CONCURRENCY,
      () => clock() - startedAt < budget,
    );

    let rateLimited = false;
    let retryAfterSeconds: number | null = null;
    let resumeIndex: number | null = null;
    const recordings: DiscoveredItem[] = [];
    for (const [index, recordingId] of batch.entries()) {
      const outcome = outcomes[index] ?? null;
      if (outcome === null || outcome.kind === 'rate_limited') {
        if (outcome !== null) {
          rateLimited = true;
          if (outcome.retryAfterSeconds !== null) {
            retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, outcome.retryAfterSeconds);
          }
        }
        resumeIndex ??= index;
        recordings.push(emptyItem(recordingId, 'not_attempted', []));
        continue;
      }
      if (outcome.kind === 'failed') {
        recordings.push(emptyItem(recordingId, 'failed', [outcome.issue]));
        continue;
      }
      const { recording } = outcome;
      recordings.push({
        recordingId,
        status: 'retrieved',
        issues: recording.issues,
        participantCode: recording.participantCode,
        wearerRef: recording.wearerRef,
        recordedAt: recording.time?.recordedAt ?? null,
        localDate: recording.time?.localDate ?? null,
        localTime: recording.time?.localTime ?? null,
        durationSeconds: recording.durationSeconds,
        processing: recording.processing,
        availability: recording.availability,
        projectVerified: true,
      });
    }
    // Stopped early: by a rate limit of Pupil Cloud, or by the time budget.
    const stoppedReason: DiscoveryReason | null =
      resumeIndex === null ? null : rateLimited ? 'rate_limited' : 'upstream_timeout';
    return respond(resumeIndex === null ? 'ok' : 'partial', stoppedReason, 200, {
      projectRecordingCount: total,
      fingerprint,
      offset: parsed.offset,
      nextOffset: end < total ? end : null,
      resumeOffset: resumeIndex === null ? null : parsed.offset + resumeIndex,
      recordings,
      retryAfterSeconds,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}
