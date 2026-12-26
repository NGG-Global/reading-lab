// The export of ONE recording that holds its scene video: the request, the address and
// the checks before it is asked for. Shared by the private copy (Phase 18F) and by
// watching without a copy (Phase 19B).

import type { AcquisitionReason } from './acquisitionAccess.ts';
import type { FetchLike } from './boundedFetch.ts';
import type { ScopeFailureState } from './integrationScope.ts';
import type { VerifiedProject } from './projectScope.ts';
import { getPupilResource, PUPIL_CLOUD_API_BASE } from './pupilCloudClient.ts';
import { readRecordingFields } from './recordingMetadata.ts';
import { checkRecordingDetail } from './recordingScope.ts';
import { isJsonObject, isUuid } from './validation.ts';

/** The export holds the video and its data files. */
export const MAX_VIDEO_ARCHIVE_BYTES = 2_500_000_000;

export function parseSceneVideoRequest(body: unknown): { studyId: string; recordingId: string } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingId,studyId') return null;
  const { studyId, recordingId } = body;
  return isUuid(studyId) && isUuid(recordingId)
    ? { studyId: studyId.toLowerCase(), recordingId: recordingId.toLowerCase() }
    : null;
}

/** The one address with a scene video. It is left in the export on purpose. */
export function sceneVideoExportUrl(workspaceId: string, recordingId: string): string {
  if (!isUuid(workspaceId) || !isUuid(recordingId)) throw new Error('invalid identifier');
  return `${PUPIL_CLOUD_API_BASE}/workspaces/${workspaceId.toLowerCase()}/recordings:raw-data-export?ids=${recordingId.toLowerCase()}`;
}

export interface SourceRefusal {
  state: ScopeFailureState;
  reason: AcquisitionReason;
  httpStatus: number;
  retryAfterSeconds: number | null;
}

/** `null` – the recording belongs to the verified project and its processing has ended. */
export async function checkSceneVideoSource(
  recordingId: string,
  scope: { settings: { workspaceId: string; token: string }; project: VerifiedProject },
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<SourceRefusal | null> {
  const refuse = (
    state: ScopeFailureState,
    reason: AcquisitionReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): SourceRefusal => ({ state, reason, httpStatus, retryAfterSeconds });
  const { workspaceId, token } = scope.settings;
  const detail = await getPupilResource({ kind: 'recording', workspaceId, recordingId }, token, fetchFn, timeoutMs);
  if (detail.kind !== 'ok') {
    if (detail.kind === 'timeout') return refuse('error', 'upstream_timeout');
    if (detail.kind === 'http_error' && detail.status === 429) {
      return refuse('error', 'rate_limited', 200, detail.retryAfterSeconds);
    }
    return refuse('error', 'recording_unavailable');
  }
  const checked = checkRecordingDetail(detail.body, recordingId, scope.project, workspaceId);
  if (!checked.ok || !isJsonObject(detail.body)) return refuse('refused', 'recording_not_in_project', 403);
  const { availability, processing } = readRecordingFields(detail.body);
  if (availability === 'trashed') return refuse('refused', 'recording_trashed');
  if (availability === 'upload_incomplete') return refuse('refused', 'recording_not_uploaded');
  if (processing === 'processing') return refuse('refused', 'recording_processing');
  if (processing === 'error') return refuse('refused', 'recording_processing_failed');
  return null;
}
