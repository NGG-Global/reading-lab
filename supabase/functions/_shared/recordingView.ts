// Watching ONE recording without keeping a copy (Phase 19B): the export "Timeseries Data
// + Scene Video" of Pupil Cloud is passed on to the browser of a researcher as a stream.
// It is not opened, collected, stored or logged here; the browser reads it in memory,
// checks that it belongs to the recording, and forgets it. Pupil Cloud is only read.
//
// Off unless the secret PUPIL_VIDEO_VIEW_ENABLED is exactly `true`.

import {
  archiveResponse,
  ARCHIVE_TOTAL_TIMEOUT_MS,
  JSON_TIMEOUT_MS,
  streamFailure,
  type AcquisitionDependencies,
  type AcquisitionReason,
} from './acquisitionAccess.ts';
import { fetchJson } from './boundedFetch.ts';
import { openArchiveStream } from './boundedStream.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type ScopeFailureReason, type ScopeFailureState } from './integrationScope.ts';
import { isRecordingInProject } from './recordingScope.ts';
import { checkSceneVideoSource, parseSceneVideoRequest, sceneVideoExportUrl } from './sceneVideoSource.ts';
import { readBearerToken, type SupabaseAccessSettings } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const VIDEO_VIEW_SWITCH_NAME = 'PUPIL_VIDEO_VIEW_ENABLED';

export const RECORDING_VIEW_REASONS = ['video_view_disabled', 'participant_withdrawn'] as const;
export type RecordingViewReason = ScopeFailureReason | AcquisitionReason | (typeof RECORDING_VIEW_REASONS)[number];

/** The browser holds the video in memory; a longer recording is copied or watched in Pupil Cloud. */
export const MAX_VIEW_ARCHIVE_BYTES = 1_000_000_000;

interface StudyRequest {
  supabase: SupabaseAccessSettings;
  accessToken: string;
  studyId: string;
  fetchFn: AcquisitionDependencies['fetchFn'];
  timeoutMs: number;
}

/** Rows of the study under the caller's own rights. `null` – they could not be read. */
async function readRows(request: StudyRequest, query: string): Promise<Record<string, unknown>[] | null> {
  const answer = await fetchJson(
    request.fetchFn,
    `${request.supabase.url}/rest/v1/${query}`,
    {
      apikey: request.supabase.publishableKey,
      authorization: `Bearer ${request.accessToken}`,
      accept: 'application/json',
    },
    request.timeoutMs,
  );
  return answer.kind === 'ok' && Array.isArray(answer.body) ? (answer.body as unknown[]).filter(isJsonObject) : null;
}

/** `null` – one active recording of the study, of a child who takes part in it. */
async function checkViewedRecording(request: StudyRequest, recordingId: string): Promise<RecordingViewReason | null> {
  const study = `study_id=eq.${request.studyId}`;
  const recordings = await readRows(
    request,
    `recordings?select=id,archived_at,session_id&${study}&pupil_cloud_recording_id=in.(${recordingId})`,
  );
  if (recordings === null) return 'study_data_unavailable';
  const active = recordings.filter((row) => row.archived_at === null);
  const sessionId = active[0]?.session_id;
  if (active.length !== 1 || !isUuid(sessionId)) return 'recording_not_in_study';
  const sessions = await readRows(request, `sessions?select=participant_id&${study}&id=in.(${sessionId})`);
  const participantId = sessions?.[0]?.participant_id;
  if (!isUuid(participantId)) return 'study_data_unavailable';
  const participants = await readRows(request, `participants?select=status&${study}&id=in.(${participantId})`);
  const status = participants?.[0]?.status;
  if (typeof status !== 'string') return 'study_data_unavailable';
  return status === 'withdrawn' ? 'participant_withdrawn' : null;
}

export async function handleRecordingView(request: Request, deps: AcquisitionDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const refuse = (
    state: ScopeFailureState,
    reason: RecordingViewReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): Response => jsonResponse({ state, reason, retryAfterSeconds, checkedAt: deps.now().toISOString() }, httpStatus);
  try {
    if (request.method !== 'POST') return refuse('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return refuse('unauthorized', 'not_authenticated', 401);
    const parsed = parseSceneVideoRequest(await readSmallJsonBody(request));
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
    if (deps.env(VIDEO_VIEW_SWITCH_NAME) !== 'true') return refuse('not_configured', 'video_view_disabled');
    const { settings, project, supabase } = opened.scope;
    if (!isRecordingInProject(project, recordingId)) return refuse('refused', 'recording_not_in_project', 403);
    const refused = await checkViewedRecording(
      { supabase, accessToken, studyId, fetchFn: deps.fetchFn, timeoutMs: supabaseTimeoutMs },
      recordingId,
    );
    if (refused !== null) {
      return refused === 'study_data_unavailable' ? refuse('error', refused, 503) : refuse('refused', refused, 403);
    }
    const source = await checkSceneVideoSource(recordingId, { settings, project }, deps.fetchFn, pupilTimeoutMs);
    if (source !== null) return refuse(source.state, source.reason, source.httpStatus, source.retryAfterSeconds);

    const totalTimeoutMs = deps.totalTimeoutMs ?? ARCHIVE_TOTAL_TIMEOUT_MS;
    const archive = await openArchiveStream({
      fetchFn: deps.fetchFn,
      url: sceneVideoExportUrl(settings.workspaceId, recordingId),
      token: settings.token,
      // Pupil Cloud may prepare a large export before the first byte.
      openTimeoutMs: deps.openTimeoutMs ?? totalTimeoutMs,
      totalTimeoutMs,
      maxBytes: deps.maxArchiveBytes ?? MAX_VIEW_ARCHIVE_BYTES,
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
