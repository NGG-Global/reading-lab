// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseRetryAfter } from '../_shared/boundedFetch.ts';
import { parseConnectionTestRequest } from '../_shared/connectionTest.ts';
import { checkProject, type VerifiedProject } from '../_shared/projectScope.ts';
import { PUPIL_CLOUD_API_BASE, pupilEndpointUrl } from '../_shared/pupilCloudClient.ts';
import { PUPIL_SETTING_NAMES, readPupilSettings } from '../_shared/pupilSettings.ts';
import {
  checkRecordingDetail,
  isRecordingInProject,
  selectProjectRecordingIds,
} from '../_shared/recordingScope.ts';
import { readBearerToken, readSupabaseAccessSettings } from '../_shared/studyAccess.ts';
import {
  OTHER_PROJECT_ID,
  OTHER_WORKSPACE_ID,
  PROJECT_ID,
  projectResult,
  PUBLISHABLE_KEY,
  RECORDING_IDS,
  settingsEnv,
  STUDY_ID,
  UNRELATED_RECORDING_ID,
  WORKSPACE_ID,
} from './fakeUpstream.ts';

describe('readPupilSettings', () => {
  it('reads exactly the five documented settings', () => {
    expect(PUPIL_SETTING_NAMES).toEqual([
      'PUPIL_INTEGRATION_ENABLED',
      'PUPIL_CLOUD_TOKEN',
      'PUPIL_WORKSPACE_ID',
      'PUPIL_PROJECT_ID',
      'PUPIL_AUTHORIZED_STUDY_ID',
    ]);
    const read: string[] = [];
    readPupilSettings((name) => {
      read.push(name);
      return settingsEnv()(name);
    });
    expect([...new Set(read)].sort()).toEqual([...PUPIL_SETTING_NAMES].sort());
  });

  it('is disabled unless explicitly enabled, and reads nothing else when disabled', () => {
    const read: string[] = [];
    const result = readPupilSettings((name) => {
      read.push(name);
      return undefined;
    });
    expect(result).toEqual({ ok: false, reason: 'integration_disabled' });
    expect(read).toEqual(['PUPIL_INTEGRATION_ENABLED']);
  });
});

describe('readSupabaseAccessSettings', () => {
  it('uses the default publishable key from SUPABASE_PUBLISHABLE_KEYS', () => {
    expect(readSupabaseAccessSettings(settingsEnv())).toEqual({
      url: 'https://fake-project.supabase.test',
      publishableKey: PUBLISHABLE_KEY,
    });
  });

  it('falls back to the single-key and legacy variables', () => {
    const env = (values: Record<string, string>) => (name: string) => values[name];
    expect(
      readSupabaseAccessSettings(env({ SUPABASE_URL: 'https://x.supabase.test', SUPABASE_ANON_KEY: 'legacy.anon.key' }))
        ?.publishableKey,
    ).toBe('legacy.anon.key');
  });

  it('never uses a secret key, even when stored as the publishable key', () => {
    const env = (name: string) =>
      ({
        SUPABASE_URL: 'https://x.supabase.test',
        SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_secret_TESTONLY' }),
      })[name];
    expect(readSupabaseAccessSettings(env)).toBeNull();
  });

  it.each(['not a url', 'ftp://x.supabase.test', 'https://x.supabase.test/rest/v1', 'https://u:p@x.supabase.test'])(
    'rejects SUPABASE_URL %s',
    (url) => {
      expect(readSupabaseAccessSettings(settingsEnv({ SUPABASE_URL: url }))).toBeNull();
    },
  );
});

describe('readBearerToken', () => {
  it.each([
    ['Bearer aaa.bbb.ccc', 'aaa.bbb.ccc'],
    ['bearer aaa.bbb.ccc', 'aaa.bbb.ccc'],
    [null, null],
    ['', null],
    ['Basic dXNlcjpwYXNz', null],
    ['Bearer sb_publishable_abc', null],
    ['Bearer aaa.bbb.ccc extra', null],
    [`Bearer a.b.${'c'.repeat(9000)}`, null],
  ])('reads %j as %j', (header, expected) => {
    expect(readBearerToken(header)).toBe(expected);
  });
});

describe('pupilEndpointUrl', () => {
  it('builds only the two allowed URLs on the fixed origin', () => {
    expect(PUPIL_CLOUD_API_BASE).toBe('https://api.cloud.pupil-labs.com/v2');
    expect(pupilEndpointUrl({ kind: 'workspace', workspaceId: WORKSPACE_ID.toUpperCase() })).toBe(
      `${PUPIL_CLOUD_API_BASE}/workspaces/${WORKSPACE_ID}`,
    );
    expect(pupilEndpointUrl({ kind: 'project', workspaceId: WORKSPACE_ID, projectId: PROJECT_ID })).toBe(
      `${PUPIL_CLOUD_API_BASE}/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}`,
    );
  });

  it.each(['../recordings', `${WORKSPACE_ID}/recordings`, 'https://attacker.example.test', ''])(
    'refuses %j as an identifier',
    (value) => {
      expect(() => pupilEndpointUrl({ kind: 'workspace', workspaceId: value })).toThrow();
      expect(() => pupilEndpointUrl({ kind: 'project', workspaceId: WORKSPACE_ID, projectId: value })).toThrow();
    },
  );
});

describe('parseConnectionTestRequest and parseRetryAfter', () => {
  it('accepts only {"studyId": uuid}', () => {
    expect(parseConnectionTestRequest({ studyId: STUDY_ID })).toBe(STUDY_ID);
    expect(parseConnectionTestRequest({ studyId: STUDY_ID, projectId: PROJECT_ID })).toBeNull();
    expect(parseConnectionTestRequest(null)).toBeNull();
  });

  it('reads delay seconds only', () => {
    expect(parseRetryAfter('5')).toBe(5);
    expect(parseRetryAfter(' 7 ')).toBe(7);
    expect(parseRetryAfter('-1')).toBeNull();
    expect(parseRetryAfter('1.5')).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });
});

function verifiedProject(): VerifiedProject {
  const check = checkProject(projectResult(), PROJECT_ID);
  if (!check.ok) throw new Error('fixture project should verify');
  return check.project;
}

describe('recording membership in the authorized project (future discovery)', () => {
  const listing = RECORDING_IDS.map((recordingId) => ({
    project_id: PROJECT_ID,
    recording_id: recordingId,
    events: [{ name: 'recording.begin', count: 1 }],
  }));

  it('selects the project’s recordings, identifiers only, once each', () => {
    const duplicated = [...listing, listing[0]];
    expect(selectProjectRecordingIds(duplicated, verifiedProject())).toEqual({
      ok: true,
      recordingIds: RECORDING_IDS,
    });
  });

  it('rejects the whole listing when one item belongs to another project', () => {
    const mixed = [...listing, { project_id: OTHER_PROJECT_ID, recording_id: UNRELATED_RECORDING_ID }];
    expect(selectProjectRecordingIds(mixed, verifiedProject())).toEqual({
      ok: false,
      reason: 'foreign_project_item',
    });
  });

  it('rejects the whole listing when the project does not list a recording', () => {
    const extra = [...listing, { project_id: PROJECT_ID, recording_id: UNRELATED_RECORDING_ID }];
    expect(selectProjectRecordingIds(extra, verifiedProject())).toEqual({
      ok: false,
      reason: 'unlisted_recording',
    });
  });

  it('fails closed when the project’s own recording list is unknown', () => {
    const withoutList: Record<string, unknown> = projectResult();
    delete withoutList.recording_ids;
    const check = checkProject(withoutList, PROJECT_ID);
    if (!check.ok) throw new Error('fixture project should verify');
    expect(selectProjectRecordingIds(listing, check.project)).toEqual({
      ok: false,
      reason: 'membership_unverifiable',
    });
    expect(isRecordingInProject(check.project, RECORDING_IDS[0] ?? '')).toBe(false);
  });

  it('rejects malformed listings', () => {
    expect(selectProjectRecordingIds({ items: listing }, verifiedProject())).toMatchObject({ ok: false });
    expect(selectProjectRecordingIds([{ project_id: PROJECT_ID }], verifiedProject())).toMatchObject({
      ok: false,
      reason: 'malformed_response',
    });
  });

  it('gates a single recording before any request', () => {
    const project = verifiedProject();
    expect(isRecordingInProject(project, (RECORDING_IDS[1] ?? '').toUpperCase())).toBe(true);
    expect(isRecordingInProject(project, UNRELATED_RECORDING_ID)).toBe(false);
    expect(isRecordingInProject(project, 'not-a-uuid')).toBe(false);
  });

  it('checks a recording’s own metadata after the request', () => {
    const project = verifiedProject();
    const id = RECORDING_IDS[0] ?? '';
    const recording = { id, workspace_id: WORKSPACE_ID, name: 'synthetic' };
    expect(checkRecordingDetail(recording, id, project, WORKSPACE_ID)).toEqual({ ok: true });
    expect(checkRecordingDetail({ ...recording, workspace_id: OTHER_WORKSPACE_ID }, id, project, WORKSPACE_ID)).toEqual({
      ok: false,
      reason: 'workspace_mismatch',
    });
    expect(checkRecordingDetail({ ...recording, id: RECORDING_IDS[1] }, id, project, WORKSPACE_ID)).toEqual({
      ok: false,
      reason: 'recording_mismatch',
    });
    expect(
      checkRecordingDetail({ ...recording, id: UNRELATED_RECORDING_ID }, UNRELATED_RECORDING_ID, project, WORKSPACE_ID),
    ).toEqual({ ok: false, reason: 'recording_not_in_project' });
    expect(checkRecordingDetail({ id }, id, project, WORKSPACE_ID)).toEqual({
      ok: false,
      reason: 'malformed_response',
    });
  });
});
