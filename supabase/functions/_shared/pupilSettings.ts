// Server-side settings of the Pupil Cloud integration (Supabase Edge Function secrets).
// They are read on the server only; the browser never sends or receives them.

import { isUuid } from './validation.ts';

export type EnvReader = (name: string) => string | undefined;

/** The only settings the integration reads. Nothing else selects a workspace or project. */
export const PUPIL_SETTING_NAMES = [
  'PUPIL_INTEGRATION_ENABLED',
  'PUPIL_CLOUD_TOKEN',
  'PUPIL_WORKSPACE_ID',
  'PUPIL_PROJECT_ID',
  'PUPIL_AUTHORIZED_STUDY_ID',
] as const;

export interface PupilSettings {
  token: string;
  workspaceId: string;
  projectId: string;
  authorizedStudyId: string;
}

export type PupilSettingsResult =
  | { ok: true; settings: PupilSettings }
  | { ok: false; reason: 'integration_disabled' | 'missing_configuration' | 'invalid_configuration' };

// Visible ASCII without spaces: safe as an HTTP header value. The token format itself
// is not documented, so only its length and characters are checked.
const TOKEN_PATTERN = /^[\x21-\x7e]{8,4096}$/;

/**
 * Reads and validates the settings. Fails closed: the integration is enabled only by
 * the exact value `true`, and any missing or malformed value stops the check.
 */
export function readPupilSettings(env: EnvReader): PupilSettingsResult {
  if (env('PUPIL_INTEGRATION_ENABLED') !== 'true') {
    return { ok: false, reason: 'integration_disabled' };
  }
  const token = env('PUPIL_CLOUD_TOKEN');
  const workspaceId = env('PUPIL_WORKSPACE_ID');
  const projectId = env('PUPIL_PROJECT_ID');
  const authorizedStudyId = env('PUPIL_AUTHORIZED_STUDY_ID');
  if (!token || !workspaceId || !projectId || !authorizedStudyId) {
    return { ok: false, reason: 'missing_configuration' };
  }
  if (
    !TOKEN_PATTERN.test(token) ||
    !isUuid(workspaceId) ||
    !isUuid(projectId) ||
    !isUuid(authorizedStudyId)
  ) {
    return { ok: false, reason: 'invalid_configuration' };
  }
  return { ok: true, settings: { token, workspaceId, projectId, authorizedStudyId } };
}
