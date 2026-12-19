// Verification of the research scope: the configured workspace and the configured
// Pupil Cloud project. The project is identified by its UUID; its display name is
// compared as well, only as a guard against a UUID of another study's project
// being configured by mistake. A mismatch of either fails closed.

import { isJsonObject, isUuid, sameUuid } from './validation.ts';

/** The display name of the authorized Pupil Cloud project. Not an identifier. */
export const AUTHORIZED_PROJECT_NAME = 'daniel test';

export type WorkspaceCheck =
  | { ok: true }
  | { ok: false; reason: 'workspace_mismatch' | 'workspace_not_found' | 'malformed_response' };

/** `result` of `GET /workspaces/{workspace_id}` (schema `WorkspaceResponse`). */
export function checkWorkspace(result: unknown, expectedWorkspaceId: string): WorkspaceCheck {
  if (!isJsonObject(result) || !isUuid(result.id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedWorkspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  // A deleted workspace is not a valid scope, whatever else it returns.
  if (result.deleted_at !== undefined && result.deleted_at !== null) {
    return { ok: false, reason: 'workspace_not_found' };
  }
  return { ok: true };
}

export interface VerifiedProject {
  /** Lower-case project UUID. */
  id: string;
  /** Lower-case UUIDs from `recording_ids`; `null` when the field was absent. */
  recordingIds: ReadonlySet<string> | null;
}

export type ProjectCheck =
  | { ok: true; project: VerifiedProject }
  | {
      ok: false;
      reason: 'project_mismatch' | 'project_name_mismatch' | 'project_not_found' | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/projects/{project_id}` (schema
 * `Project`). The schema has no workspace field: membership of the project in the
 * workspace rests on the workspace-scoped path, after the workspace itself was
 * verified. The name must equal `daniel test` exactly – no trimming, no case folding.
 */
export function checkProject(result: unknown, expectedProjectId: string): ProjectCheck {
  if (!isJsonObject(result) || !isUuid(result.id) || typeof result.name !== 'string') {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedProjectId)) return { ok: false, reason: 'project_mismatch' };
  if (result.deleted_by_user_id !== undefined && result.deleted_by_user_id !== null) {
    return { ok: false, reason: 'project_not_found' };
  }
  if (result.name !== AUTHORIZED_PROJECT_NAME) {
    return { ok: false, reason: 'project_name_mismatch' };
  }
  let recordingIds: Set<string> | null = null;
  if (result.recording_ids !== undefined) {
    if (!Array.isArray(result.recording_ids)) return { ok: false, reason: 'malformed_response' };
    recordingIds = new Set();
    for (const id of result.recording_ids as unknown[]) {
      if (!isUuid(id)) return { ok: false, reason: 'malformed_response' };
      recordingIds.add(id.toLowerCase());
    }
  }
  return { ok: true, project: { id: result.id.toLowerCase(), recordingIds } };
}
