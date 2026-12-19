// Recording membership in the authorized project (Phase 10A discovery and
// synchronisation). A recording is processed only if (1) the verified project lists
// it, and (2) its own metadata names the same recording and the configured
// workspace. Anything else fails closed.

import type { VerifiedProject } from './projectScope.ts';
import { isJsonObject, isUuid, sameUuid } from './validation.ts';

/** Gate before any request for a single recording. */
export function isRecordingInProject(project: VerifiedProject, recordingId: string): boolean {
  return (
    project.recordingIds !== null &&
    isUuid(recordingId) &&
    project.recordingIds.has(recordingId.toLowerCase())
  );
}

export type RecordingDetailCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'recording_not_in_project'
        | 'recording_mismatch'
        | 'workspace_mismatch'
        | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/recordings/{recording_id}` (schema
 * `RecordingWithFilesResponse`), checked again after the request: the same id, the
 * configured workspace, and still a member of the verified project.
 */
export function checkRecordingDetail(
  result: unknown,
  requestedId: string,
  project: VerifiedProject,
  workspaceId: string,
): RecordingDetailCheck {
  if (!isRecordingInProject(project, requestedId)) {
    return { ok: false, reason: 'recording_not_in_project' };
  }
  if (!isJsonObject(result) || !isUuid(result.id) || !isUuid(result.workspace_id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, requestedId)) return { ok: false, reason: 'recording_mismatch' };
  if (!sameUuid(result.workspace_id, workspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  return { ok: true };
}
