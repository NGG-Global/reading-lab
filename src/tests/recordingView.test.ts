import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecordingViewer, readRecordingView, readViewResponse } from '../repositories/recordingView';
import { SceneVideoError } from '../repositories/SceneVideoGateway';
import { FAKE_MP4, infoJson, VIDEO_NAME, VIEW_REF, viewArchive } from './recordingViewFixtures';

/** קריאת הייצוא בדפדפן (שלב 19B), על ארכיונים סינתטיים. */

function streamOf(bytes: Uint8Array, size = 11): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(output) {
      if (at >= bytes.length) output.close();
      else output.enqueue(bytes.slice(at, (at += size)));
    },
  });
}
const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (error: unknown) => (error instanceof SceneVideoError ? error.reason : String(error)),
  );
const other = VIEW_REF.replace('a1', 'b2');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reading the export of one recording', () => {
  it('takes the video and the gaze files, in whatever pieces they arrive', async () => {
    const view = await readRecordingView(streamOf(await viewArchive()), VIEW_REF.toUpperCase());
    expect(view.video.type).toBe('video/mp4');
    expect(view.video.size).toBe(FAKE_MP4.length);
    expect(view.infoDurationSeconds).toBe(0.3);
    expect(Object.keys(view.data).sort()).toEqual(['raw_fixations', 'raw_gaze', 'scene_timestamps']);
  });

  it('takes the camera calibration when the export carries it', async () => {
    const bytes = await viewArchive((entries) => [...entries, { name: 'rec/scene_camera.json', data: new TextEncoder().encode('{}') }]);
    expect(new TextDecoder().decode((await readRecordingView(streamOf(bytes), VIEW_REF)).data.scene_camera)).toBe('{}');
  });

  it('refuses a video that is not proven to belong to the recording', async () => {
    const read = async (change: Parameters<typeof viewArchive>[0]) => reasonOf(readRecordingView(streamOf(await viewArchive(change)), VIEW_REF));
    expect(await read((all) => all.map((entry) => (entry.name.endsWith('info.json') ? { ...entry, data: infoJson(other) } : entry)))).toBe('recording_mismatch');
    expect(await read((all) => all.filter((entry) => !entry.name.endsWith('info.json')))).toBe('recording_mismatch');
    expect(await read((all) => all.map((entry) => (entry.name.endsWith('.mp4') ? { ...entry, name: `other/${VIDEO_NAME}` } : entry)))).toBe('recording_mismatch');
    expect(await read((all) => [...all, { name: 'rec/ffff0000_300-600.mp4', data: FAKE_MP4 }])).toBe('several_videos');
    expect(await read((all) => all.filter((entry) => !entry.name.endsWith('.mp4')))).toBe('video_not_found');
  });

  it('refuses a damaged or cut archive, and a file that is not a video', async () => {
    const read = (bytes: Uint8Array) => reasonOf(readRecordingView(streamOf(bytes), VIEW_REF));
    const whole = await viewArchive();
    expect(await read(whole.slice(0, whole.length - 200))).toBe('archive_damaged');
    const wrongCrc = await viewArchive((all) => all.map((entry) => (entry.name.endsWith('.mp4') ? { ...entry, crc: 1 } : entry)));
    expect(await read(wrongCrc)).toBe('archive_damaged');
    const html = await viewArchive((all) => all.map((entry) => (entry.name.endsWith('.mp4') ? { ...entry, data: new Uint8Array(20) } : entry)));
    expect(await read(html)).toBe('unexpected_answer');
  });
});

describe('the answer of the server', () => {
  const zipResponse = (body: ReadableStream<Uint8Array>, size: number) =>
    new Response(body, { headers: { 'content-type': 'application/zip', 'x-archive-bytes': String(size) } });

  it('reports the progress', async () => {
    const bytes = await viewArchive();
    const seen: [number, number | null][] = [];
    await readViewResponse(zipResponse(streamOf(bytes), bytes.length), VIEW_REF, (received, total) => seen.push([received, total]));
    expect(seen[0]).toEqual([0, bytes.length]);
    expect(seen.at(-1)).toEqual([bytes.length, bytes.length]);
  });

  it('tells a lost connection from a refusal', async () => {
    const bytes = await viewArchive();
    let sent = false;
    const cut = new ReadableStream<Uint8Array>({
      pull(output) {
        if (sent) output.error(new TypeError('network'));
        else output.enqueue(bytes.slice(0, 60));
        sent = true;
      },
    });
    const ignore = () => undefined;
    const reason = (response: Response) => reasonOf(readViewResponse(response, VIEW_REF, ignore));
    expect(await reason(zipResponse(cut, bytes.length))).toBe('transfer_interrupted');
    expect(await reason(Response.json({ reason: 'video_view_disabled' }, { status: 409 }))).toBe('video_view_disabled');
    expect(await reason(Response.json({ reason: 'something new' }, { status: 409 }))).toBe('failed');
    expect(await reason(new Response('no', { status: 404 }))).toBe('function_not_deployed');
    expect(await reason(new Response('no', { status: 401 }))).toBe('session_expired');
  });

  it('asks one function of the study’s own project, with the token of the session only', async () => {
    const bytes = await viewArchive();
    const fetchSpy = vi.fn<typeof fetch>(() => Promise.resolve(zipResponse(streamOf(bytes), bytes.length)));
    vi.stubGlobal('fetch', fetchSpy);
    const config = { url: 'https://fake-project.supabase.test', publishableKey: 'sb_publishable_synthetic' };
    const options = { signal: new AbortController().signal, onProgress: () => undefined };
    const body = { studyId: 'study-a', recordingId: VIEW_REF };
    await createRecordingViewer(config, () => Promise.resolve('synthetic-token'))(body, options);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('https://fake-project.supabase.test/functions/v1/pupil-view-recording');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', body: JSON.stringify(body) });
    expect(await reasonOf(createRecordingViewer(config, () => Promise.resolve(null))(body, options))).toBe('session_expired');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
