// The raw time series of one recording (Phase 18D): fixations, gaze, blinks, saccades,
// events and scene timestamps as the CSV files of "Timeseries Data", without the scene
// video. The archive of Pupil Cloud is passed on as a stream after every check; it is
// not opened, collected, stored or logged here. The browser reads it in memory, shows
// what it holds and stores only the chosen files through the private storage of the
// study (Phase 18C), under the user's own rights.

import {
  ARCHIVE_OPEN_TIMEOUT_MS,
  ARCHIVE_TOTAL_TIMEOUT_MS,
  archiveResponse,
  checkStorageSwitch,
  checkStudyRecording,
  JSON_TIMEOUT_MS,
  MAX_ARCHIVE_BYTES,
  streamFailure,
  type AcquisitionDependencies,
  type AcquisitionReason,
} from './acquisitionAccess.ts';
import { acquisitionUrl } from './acquisitionEndpoints.ts';
import { openArchiveStream } from './boundedStream.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type ScopeFailureState } from './integrationScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import { readRecordingFields } from './recordingMetadata.ts';
import { checkRecordingDetail, isRecordingInProject } from './recordingScope.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

/** The answer when no archive is sent. */
export interface ImportRefusal {
  state: ScopeFailureState;
  reason: AcquisitionReason;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export function parseRecordingImportRequest(body: unknown): { studyId: string; recordingId: string } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingId,studyId') return null;
  const { studyId, recordingId } = body;
  return isUuid(studyId) && isUuid(recordingId) ? { studyId, recordingId: recordingId.toLowerCase() } : null;
}

export async function handleRecordingImport(request: Request, deps: AcquisitionDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const refuse = (
    state: ScopeFailureState,
    reason: AcquisitionReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): Response => {
    const refusal: ImportRefusal = { state, reason, retryAfterSeconds, checkedAt: deps.now().toISOString() };
    return jsonResponse(refusal, httpStatus);
  };
  try {
    if (request.method !== 'POST') return refuse('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return refuse('unauthorized', 'not_authenticated', 401);
    const parsed = parseRecordingImportRequest(await readSmallJsonBody(request));
    if (parsed === null) return refuse('error', 'invalid_request', 400);
    const { studyId, recordingId } = parsed;
    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return refuse(state, reason, httpStatus, retryAfterSeconds);
    }
    const { settings, project, supabase } = opened.scope;
    const access = { supabase, accessToken, studyId, fetchFn: deps.fetchFn, timeoutMs: supabaseTimeoutMs };
    if (!isRecordingInProject(project, recordingId)) return refuse('refused', 'recording_not_in_project', 403);
    const refusal = (await checkStorageSwitch(access, 'eye_tracking')) ?? (await checkStudyRecording(access, recordingId));
    if (refusal !== null) {
      return refusal === 'study_data_unavailable' ? refuse('error', refusal, 503) : refuse('refused', refusal, 403);
    }

    const detail = await getPupilResource(
      { kind: 'recording', workspaceId: settings.workspaceId, recordingId },
      settings.token,
      deps.fetchFn,
      pupilTimeoutMs,
    );
    if (detail.kind !== 'ok') {
      if (detail.kind === 'timeout') return refuse('error', 'upstream_timeout');
      if (detail.kind === 'http_error' && detail.status === 429) {
        return refuse('error', 'rate_limited', 200, detail.retryAfterSeconds);
      }
      return refuse('error', 'recording_unavailable');
    }
    const checked = checkRecordingDetail(detail.body, recordingId, project, settings.workspaceId);
    if (!checked.ok || !isJsonObject(detail.body)) return refuse('refused', 'recording_not_in_project', 403);
    const { availability, processing } = readRecordingFields(detail.body);
    if (availability === 'trashed') return refuse('refused', 'recording_trashed');
    if (availability === 'upload_incomplete') return refuse('refused', 'recording_not_uploaded');
    if (processing === 'processing') return refuse('refused', 'recording_processing');
    if (processing === 'error') return refuse('refused', 'recording_processing_failed');

    const archive = await openArchiveStream({
      fetchFn: deps.fetchFn,
      url: acquisitionUrl(settings, { kind: 'timeseries_export', recordingId }),
      token: settings.token,
      openTimeoutMs: deps.openTimeoutMs ?? ARCHIVE_OPEN_TIMEOUT_MS,
      totalTimeoutMs: deps.totalTimeoutMs ?? ARCHIVE_TOTAL_TIMEOUT_MS,
      maxBytes: deps.maxArchiveBytes ?? MAX_ARCHIVE_BYTES,
      signal: request.signal,
    });
    if (archive.kind !== 'ok') {
      const { reason, retryAfterSeconds } = streamFailure(archive);
      return refuse('error', reason, 200, retryAfterSeconds);
    }
    return archiveResponse(archive.body, archive.declaredBytes);
  } catch {
    // No detail leaves the function, and nothing is logged.
    return refuse('error', 'upstream_unavailable', 500);
  }
}
