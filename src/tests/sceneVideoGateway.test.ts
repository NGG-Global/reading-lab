import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSceneVideoCopier, readCopyReport } from '../repositories/sceneVideoCopy';
import type { RecordingViewer } from '../repositories/recordingView';
import { SceneVideoError } from '../repositories/SceneVideoGateway';
import { PLAYBACK_URL_SECONDS, SupabaseSceneVideoGateway } from '../repositories/SupabaseSceneVideoGateway';
import { createFakeSupabase, failure, tableResponder, type Responder } from './fakeSupabase';
import { storedVideo } from './fakeSceneVideos';
import { recording } from './fixtures';

/** הבקשות שהאפליקציה שולחת עבור עותקי הווידאו. מדומה; אינו מוכיח את ההרשאות בשרת. */

const SCOPE = { studyId: 'study-a', membershipId: 'member-1', role: 'researcher' } as const;
const REF = '00000000-0000-4000-8000-0000000000a1';
const ROW = {
  id: 'video-1',
  study_id: 'study-a',
  recording_id: 'R-1',
  upload_status: 'stored',
  byte_size: 900,
  crc32: '0a1b2c3d',
  copied_by_member_id: 'member-1',
  reserved_at: '2026-12-25T08:00:00Z',
  stored_at: '2026-12-25T08:05:00Z',
  archived_at: null,
  version: 2,
};
const TABLES = {
  studies: [{ id: 'study-a', video_storage_enabled: true }],
  study_members: [{ id: 'member-1', study_id: 'study-a', researcher_code: 'RA-01', status: 'active' }],
  scene_videos: [ROW, { ...ROW, id: 'video-2', study_id: 'study-b' }],
};

const gatewayOf = (respond: Responder = tableResponder(TABLES), copier = vi.fn(() => Promise.resolve())) => {
  const fake = createFakeSupabase(respond);
  const viewer = vi.fn<RecordingViewer>(() => Promise.reject(new SceneVideoError('failed')));
  return { fake, copier, gateway: new SupabaseSceneVideoGateway(fake.client, SCOPE, copier, viewer), viewer };
};
const report = (text: string, type = 'application/x-ndjson; charset=utf-8', status = 200) =>
  new Response(text, { status, headers: { 'content-type': type } });
const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (error: unknown) => (error instanceof SceneVideoError ? error.reason : 'other'),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the registry of video copies', () => {
  it('reads the switch and the copies of this study only', async () => {
    const { gateway, fake } = gatewayOf();
    await expect(gateway.load()).resolves.toEqual({
      enabled: true,
      videos: [
        {
          id: 'video-1',
          recordingId: 'R-1',
          status: 'stored',
          byteSize: 900,
          crc32: '0a1b2c3d',
          copiedBy: 'RA-01',
          reservedAt: '2026-12-25T08:00:00Z',
          storedAt: '2026-12-25T08:05:00Z',
          archivedAt: null,
          version: 2,
        },
      ],
    });
    expect(fake.calls.find((call) => call.table === 'scene_videos')?.columns).not.toContain('object_path');
  });

  it('distinguishes a database without migration 0018 from a failure', async () => {
    expect(await reasonOf(gatewayOf(() => failure(400, '42703')).gateway.load())).toBe('not_ready');
    expect(await reasonOf(gatewayOf(() => failure(500)).gateway.load())).toBe('network');
    expect(await reasonOf(gatewayOf(() => failure(401, 'PGRST301')).gateway.load())).toBe('session_expired');
  });

  it('asks for a temporary address of the private bucket, and reports a refusal by code only', async () => {
    const { gateway, fake } = gatewayOf();
    const video = storedVideo('R-1', { id: 'video-1' });
    expect(await reasonOf(gateway.playbackUrl(video))).toBe('not_permitted');
    fake.setSignedUrl('https://fake-project.supabase.test/storage/v1/object/sign/study-recordings/x');
    await expect(gateway.playbackUrl(video)).resolves.toContain('/sign/study-recordings/');
    expect(fake.signed.at(-1)).toEqual({ bucket: 'study-recordings', path: 'study-a/video-1', seconds: PLAYBACK_URL_SECONDS });
    expect(PLAYBACK_URL_SECONDS).toBeLessThanOrEqual(1800);
  });

  it('archives with the version it read and changes nothing else', async () => {
    const { gateway, fake } = gatewayOf();
    await gateway.archive(storedVideo('R-1', { id: 'video-1', byteSize: 900 }));
    expect(fake.rpcCalls).toEqual([
      {
        name: 'save_study_changes',
        args: {
          p_study_id: 'study-a',
          p_operations: [
            {
              entity: 'scene_video',
              kind: 'update',
              id: 'video-1',
              version: 2,
              values: { upload_status: 'stored', byte_size: 900, crc32: '0a1b2c3d', archived: true },
            },
          ],
        },
      },
    ]);
    fake.setRpcResponder(() => failure(400, 'RLC01'));
    expect(await reasonOf(gateway.archive(storedVideo('R-1')))).toBe('conflict');
  });
});

describe('copying in the server', () => {
  const signal = new AbortController().signal;

  it('sends two identifiers and nothing else', async () => {
    const { gateway, copier } = gatewayOf();
    const onProgress = vi.fn();
    await gateway.copy(recording('R-1', 'S-1', null, { pupilCloudId: REF }), { signal, onProgress });
    expect(copier).toHaveBeenCalledWith({ studyId: 'study-a', recordingId: REF }, { signal, onProgress });
    expect(await reasonOf(gateway.copy(recording('R-2', 'S-1', null, { pupilCloudId: null }), { signal, onProgress }))).toBe('recording_not_in_study');

    const fetchSpy = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(report('{"type":"result","ok":true,"bytes":3}\n')));
    vi.stubGlobal('fetch', fetchSpy);
    const config = { url: 'https://fake-project.supabase.test', publishableKey: 'synthetic-key' };
    await createSceneVideoCopier(config, () => Promise.resolve('jwt'))({ studyId: 'a', recordingId: 'b' }, { signal, onProgress });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://fake-project.supabase.test/functions/v1/pupil-copy-scene-video');
    expect(fetchSpy.mock.calls[0]?.[1].body).toBe('{"studyId":"a","recordingId":"b"}');
    expect(await reasonOf(createSceneVideoCopier(config, () => Promise.resolve(null))({ studyId: 'a', recordingId: 'b' }, { signal, onProgress }))).toBe('session_expired');
  });

  it('reports success only for an explicit result', async () => {
    const seen: number[] = [];
    await readCopyReport(report('{"type":"progress","bytes":0}\n{"type":"progress","bytes":7}\n{"type":"result","ok":true,"bytes":9}\n'), (bytes) => seen.push(bytes));
    expect(seen).toEqual([0, 7]);
    const reason = (response: Response) => reasonOf(readCopyReport(response, () => undefined));
    expect(await reason(report('{"type":"progress","bytes":7}\n'))).toBe('copy_interrupted');
    expect(await reason(report(''))).toBe('copy_interrupted');
    expect(await reason(report('{"type":"result","ok":true'))).toBe('copy_interrupted');
    expect(await reason(report('{"type":"result","ok":false,"reason":"several_videos"}\n'))).toBe('several_videos');
    expect(await reason(report('{"type":"result","ok":false,"reason":"<b>text</b>"}\n'))).toBe('failed');
  });

  it('reads a refusal before the copy by its code', async () => {
    const reason = (body: string, status: number) => reasonOf(readCopyReport(report(body, 'application/json', status), () => undefined));
    expect(await reason('{"reason":"video_copy_disabled"}', 200)).toBe('video_copy_disabled');
    expect(await reason('{}', 401)).toBe('session_expired');
    expect(await reason('{}', 404)).toBe('function_not_deployed');
    expect(await reason('oops', 500)).toBe('failed');
  });
});
