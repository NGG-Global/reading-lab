// Checks of the project-scoped recordings listing
// (GET /workspaces/{ws}/projects/{pid}/recordings/). Tested, but used by no
// deployed function: discovery relies on the project's own `recording_ids`, which
// needs one request less. Kept for a later decision (docs/pupil-cloud-api.md, 5).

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
