// Recording membership in the authorized project – the building blocks for the
// future discovery function (Phase 9). No deployed function uses this module yet,
// and the connection-test bundle does not contain it.
//
// Rule: a recording is processed only if (1) the verified project lists it, (2) the
// project-scoped listing returned it for this project, and (3) its own metadata
// names the configured workspace. Anything else fails closed.

import type { VerifiedProject } from './projectScope.ts';
import { isJsonObject, isUuid, sameUuid } from './validation.ts';

export type ProjectRecordingsSelection =
  | { ok: true; recordingIds: string[] }
  | {
      ok: false;
      reason:
        | 'membership_unverifiable'
        | 'foreign_project_item'
        | 'unlisted_recording'
        | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/projects/{project_id}/recordings/`
 * (an array of `ProjectRecording`: `project_id`, `recording_id`, `events`). One item
 * of another project, or one recording the verified project does not list, rejects
 * the whole listing. Returns the recording ids only, in listing order, once each.
 */
export function selectProjectRecordingIds(
  result: unknown,
  project: VerifiedProject,
): ProjectRecordingsSelection {
  if (project.recordingIds === null) return { ok: false, reason: 'membership_unverifiable' };
  if (!Array.isArray(result)) return { ok: false, reason: 'malformed_response' };
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const item of result as unknown[]) {
    if (!isJsonObject(item) || !isUuid(item.project_id) || !isUuid(item.recording_id)) {
      return { ok: false, reason: 'malformed_response' };
    }
    if (!sameUuid(item.project_id, project.id)) return { ok: false, reason: 'foreign_project_item' };
    const recordingId = item.recording_id.toLowerCase();
    if (!project.recordingIds.has(recordingId)) return { ok: false, reason: 'unlisted_recording' };
    if (!seen.has(recordingId)) {
      seen.add(recordingId);
      selected.push(recordingId);
    }
  }
  return { ok: true, recordingIds: selected };
}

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
