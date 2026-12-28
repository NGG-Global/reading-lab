// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip, concatBytes, deflateRaw, writeU16, writeU32, type ZipFixtureEntry } from '../../../src/tests/zipFixture.ts';
import { crc32 } from '../../../src/utils/crc32.ts';
import type { FetchLike } from '../_shared/boundedFetch.ts';
import { crc32Hex, crc32Of } from '../_shared/crc32.ts';
import { handleSceneVideoCopy, type SceneVideoMessage } from '../_shared/sceneVideoCopy.ts';
import { parseSceneVideoRequest, sceneVideoExportUrl } from '../_shared/sceneVideoSource.ts';
import { ZipStreamReader } from '../_shared/zipStream.ts';
import {
  ALL_JWTS,
  FakeUpstream,
  functionRequest,
  hang,
  OTHER_STUDY_ID,
  PUPIL_API,
  PUPIL_TOKEN,
  pupilError,
  RECORDING_IDS,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  SUPABASE_URL,
  UNRELATED_RECORDING_ID,
  USERS,
  WEARER_IDS,
  WORKSPACE_ID,
} from './fakeUpstream.ts';

const [REC_1 = '', REC_2 = ''] = RECORDING_IDS;
const NOW = new Date('2026-12-25T10:00:00Z');
const VIDEO_ID = '99999999-9999-4999-8999-999999999901';
const OLD_VIDEO_ID = '99999999-9999-4999-8999-999999999902';
const STUDY_RECORDING_ID = '99999999-9999-4999-8999-9999999999a1';
const FOLDER = '2026-01-01_synthetic-folder-marker';
const VIDEO_NAME = `${FOLDER}/0a1b2c3d_0.0-10.25.mp4`;
const exportUrl = sceneVideoExportUrl(WORKSPACE_ID, REC_1);
const OBJECT_URL = `${SUPABASE_URL}/storage/v1/object/study-recordings/${STUDY_ID}/${VIDEO_ID}`;

/** Synthetic bytes with an MP4 start; not a playable video. "PK" patterns are planted on purpose. */
function videoBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let seed = 7;
  for (let index = 0; index < length; index += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    bytes[index] = seed >>> 16;
  }
  bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], 0);
  for (let at = 100; at + 30 < length; at += 997) {
    writeU32(bytes, at, 0x08074b50);
    writeU32(bytes, at + 8, at);
  }
  return bytes;
}

const video = videoBytes(200_000);
const info = (recordingId = REC_1) => new TextEncoder().encode(JSON.stringify({ recording_id: recordingId, duration: 1, wearer_name: 'NAME-MARKER' }));
const infoEntry = { name: `${FOLDER}/info.json`, data: info() };
const gazeEntry = { name: `${FOLDER}/gaze.csv`, data: new TextEncoder().encode('section id\n') };
const videoEntry: ZipFixtureEntry = { name: VIDEO_NAME, data: video };
const zipOf = (...entries: ZipFixtureEntry[]) => buildZip(entries).bytes;

/** An archive written as a stream: sizes and CRC only after the data (bit 3). */
function streamedZip(entries: { name: string; data: Uint8Array; payload?: Uint8Array; crc?: number }[], wide = false): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const { name, data, payload, crc } of entries) {
    const title = new TextEncoder().encode(name);
    const local = new Uint8Array(30 + title.length);
    writeU32(local, 0, 0x04034b50);
    writeU16(local, 4, 20);
    writeU16(local, 6, 0x0808);
    writeU16(local, 8, payload ? 8 : 0);
    writeU16(local, 26, title.length);
    local.set(title, 30);
    const content = payload ?? data;
    const descriptor = new Uint8Array(wide ? 24 : 16);
    writeU32(descriptor, 0, 0x08074b50);
    writeU32(descriptor, 4, crc ?? crc32(data));
    writeU32(descriptor, 8, content.length);
    writeU32(descriptor, wide ? 16 : 12, data.length);
    parts.push(local, content, descriptor);
  }
  const central = new Uint8Array(46);
  writeU32(central, 0, 0x02014b50);
  const end = new Uint8Array(22);
  writeU32(end, 0, 0x06054b50);
  return concatBytes([...parts, central, end]);
}

function chunked(bytes: Uint8Array, size = 1009): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(output) {
      if (offset >= bytes.length) {
        output.close();
        return;
      }
      output.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
}

interface VideoRow {
  id: string;
  recording_id: string;
  upload_status: string;
  reserved_at: string;
  archived_at: string | null;
  version: number;
  byte_size?: unknown;
  crc32?: unknown;
}

let upstream: FakeUpstream;
let archive: () => Response | Promise<Response>;
let storage: ((body: ReadableStream<Uint8Array>, init: RequestInit) => Promise<Response>) | null;
let videos: VideoRow[];
let objects: Map<string, Uint8Array>;
let uploads: { url: string; headers: Record<string, string> }[];
let withdrawn: boolean;
let confirmFails: boolean;
let logged: string[];

beforeEach(() => {
  upstream = new FakeUpstream();
  upstream.recordings.set(REC_1, recordingResult(REC_1, WEARER_IDS.w0123));
  const study = upstream.studies.get(STUDY_ID);
  if (study) Object.assign(study, { video_storage_enabled: true });
  upstream.db.recordings.push({ id: STUDY_RECORDING_ID, study_id: STUDY_ID, pupil_cloud_recording_id: REC_1, archived_at: null });
  archive = () => new Response(chunked(zipOf(infoEntry, gazeEntry, videoEntry)));
  storage = null;
  videos = [];
  objects = new Map();
  uploads = [];
  withdrawn = false;
  confirmFails = false;
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      logged.push(parts.join(' '));
    });
  }
});

afterEach(() => {
  expect(logged).toEqual([]);
  vi.restoreAllMocks();
  // Whatever happened, Pupil Cloud was only read.
  expect(upstream.pupilRequests.every((request) => request.method === 'GET')).toBe(true);
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchFn: FetchLike = async (url, init) => {
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  if (url === exportUrl) {
    upstream.requests.push({ url, method: init.method ?? 'GET', headers, redirect: init.redirect });
    return headers['api-key'] === PUPIL_TOKEN ? archive() : pupilError(401);
  }
  if (url.startsWith(`${SUPABASE_URL}/rest/v1/scene_videos?`)) return json(videos);
  if (url.startsWith(`${SUPABASE_URL}/storage/`)) {
    uploads.push({ url, headers });
    const body = init.body as ReadableStream<Uint8Array>;
    if (storage) return storage(body, init);
    const parts: Uint8Array[] = [];
    const reader = body.getReader();
    init.signal?.addEventListener('abort', () => void reader.cancel().catch(() => undefined));
    for (;;) {
      const { done, value } = await reader.read();
      if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (done) break;
      parts.push(value);
    }
    objects.set(url, concatBytes(parts));
    return json({ Key: 'synthetic' });
  }
  if (url.endsWith('/rpc/save_study_changes')) {
    const { p_operations } = JSON.parse(init.body as string) as { p_operations: { kind: string; id: string; version?: number; values: Record<string, unknown> }[] };
    const [operation] = p_operations;
    if (!operation) return json({}, 400);
    if (operation.kind === 'create') {
      if (withdrawn) return json({ code: 'RLV01' }, 400);
      if (videos.some((row) => ['reserved', 'stored'].includes(row.upload_status))) return json({ code: '23505' }, 409);
      videos.push({ id: operation.id, recording_id: String(operation.values.recording_id), upload_status: 'reserved', reserved_at: NOW.toISOString(), archived_at: null, version: 1 });
      return new Response(null, { status: 204 });
    }
    const row = videos.find((entry) => entry.id === operation.id);
    if (!row || row.version !== operation.version) return json({ code: 'RLC01' }, 400);
    if (operation.values.upload_status === 'stored' && confirmFails) return json({ code: 'RLF02' }, 400);
    Object.assign(row, operation.values, { version: row.version + 1 });
    return new Response(null, { status: 204 });
  }
  return upstream.fetch(url, init);
};

async function copy(
  options: { jwt?: string | null; body?: unknown; env?: Record<string, string | undefined>; totalTimeoutMs?: number; signal?: AbortSignal } = {},
) {
  const base = functionRequest('pupil-copy-scene-video', { jwt: options.jwt ?? USERS.researcher.jwt, body: options.body ?? { studyId: STUDY_ID, recordingId: REC_1 } });
  const request = options.signal ? new Request(base, { signal: options.signal }) : base;
  const response = await handleSceneVideoCopy(request, {
    env: settingsEnv({ PUPIL_VIDEO_COPY_ENABLED: 'true', ...options.env }),
    fetchFn,
    now: () => NOW,
    newId: () => VIDEO_ID,
    ...(options.totalTimeoutMs === undefined ? {} : { totalTimeoutMs: options.totalTimeoutMs }),
  });
  const text = await response.text();
  const lines = text.trim().split('\n').map((line) => JSON.parse(line) as SceneVideoMessage & { reason?: string });
  return { response, text, last: lines.at(-1), lines };
}

describe('copying one scene video', () => {
  it('stores exactly the bytes of the video and confirms them', async () => {
    const { response, text, last } = await copy();
    expect(response.headers.get('content-type')).toContain('x-ndjson');
    expect(last).toEqual({ type: 'result', ok: true, bytes: video.length });
    expect(objects.get(OBJECT_URL)).toEqual(video);
    expect(videos).toEqual([
      expect.objectContaining({ id: VIDEO_ID, recording_id: STUDY_RECORDING_ID, upload_status: 'stored', byte_size: video.length, crc32: crc32Hex(crc32(video)) }),
    ]);
    // Nothing that names a person, a file, an address or a credential comes back.
    for (const marker of [FOLDER, 'NAME-MARKER', '.mp4', 'https://', PUPIL_TOKEN, ...ALL_JWTS]) expect(text).not.toContain(marker);
  });

  it('asks Pupil Cloud for one export, and uploads once with the rights of the caller', async () => {
    await copy();
    expect(upstream.pupilRequests.filter((request) => request.url.includes('raw-data-export')).map((request) => request.url)).toEqual([
      `${PUPIL_API}/workspaces/${WORKSPACE_ID}/recordings:raw-data-export?ids=${REC_1}`,
    ]);
    expect(upstream.pupilRequests.every((request) => request.redirect === 'manual')).toBe(true);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toBe(OBJECT_URL);
    expect(uploads[0]?.headers).toMatchObject({ authorization: `Bearer ${USERS.researcher.jwt}`, 'content-type': 'video/mp4', 'x-upsert': 'false' });
    expect(uploads[0]?.headers).not.toHaveProperty('api-key');
  });

  it('works when info.json comes after the video', async () => {
    archive = () => new Response(chunked(zipOf(videoEntry, gazeEntry, infoEntry)));
    expect((await copy()).last).toMatchObject({ ok: true });
  });

  it('reads compressed and streamed archives', async () => {
    const payload = await deflateRaw(video);
    const jsonData = info();
    for (const bytes of [
      zipOf(infoEntry, { ...videoEntry, method: 8, compressed: payload }),
      streamedZip([{ name: infoEntry.name, data: jsonData, payload: await deflateRaw(jsonData) }, { name: VIDEO_NAME, data: video, payload }]),
      streamedZip([{ name: VIDEO_NAME, data: video }, { name: infoEntry.name, data: jsonData }], true),
    ]) {
      videos = [];
      objects.clear();
      archive = () => new Response(chunked(bytes, 777));
      expect((await copy()).last).toMatchObject({ ok: true });
      expect(objects.get(OBJECT_URL)).toEqual(video);
    }
  });

  it('reports progress of a longer video', async () => {
    const long = videoBytes(9 * 1024 * 1024);
    archive = () => new Response(chunked(zipOf(infoEntry, { name: VIDEO_NAME, data: long }), 262_144));
    const { lines } = await copy();
    expect(lines.filter((line) => line.type === 'progress').length).toBeGreaterThanOrEqual(3);
    expect(lines.at(-1)).toMatchObject({ ok: true, bytes: long.length });
  });
});

describe('what is never stored', () => {
  const otherFolder = 'other/0a1b2c3d_0-10.mp4';
  it.each<[string, string, () => Uint8Array]>([
    ['another recording in info.json', 'recording_mismatch', () => zipOf({ ...infoEntry, data: info(REC_2) }, videoEntry)],
    ['another recording, found after the video', 'recording_mismatch', () => zipOf(videoEntry, { ...infoEntry, data: info(REC_2) })],
    ['no info.json', 'recording_mismatch', () => zipOf(videoEntry)],
    ['two info.json files', 'recording_mismatch', () => zipOf(infoEntry, videoEntry, { ...infoEntry, name: 'x/info.json' })],
    ['a video outside the folder of the recording', 'recording_mismatch', () => zipOf(infoEntry, { ...videoEntry, name: otherFolder })],
    ['two videos', 'several_videos', () => zipOf(infoEntry, videoEntry, { ...videoEntry, name: `${FOLDER}/0a1b2c3e_10-20.mp4` })],
    ['no video', 'video_not_found', () => zipOf(infoEntry, gazeEntry)],
    ['only a video with another name', 'video_not_found', () => zipOf(infoEntry, { ...videoEntry, name: `${FOLDER}/eyes.mp4` })],
    ['a wrong checksum', 'archive_damaged', () => zipOf(infoEntry, { ...videoEntry, crc: 1 })],
    ['an archive that was cut off in the video', 'archive_damaged', () => zipOf(infoEntry, videoEntry).slice(0, 150_000)],
    ['an archive that was cut off after the video', 'archive_damaged', () => zipOf(infoEntry, videoEntry).slice(0, -30)],
    ['an encrypted entry', 'archive_unsupported', () => zipOf(infoEntry, { ...videoEntry, flags: 1 })],
    ['content that is not an MP4 file', 'unexpected_answer', () => zipOf(infoEntry, { ...videoEntry, data: new Uint8Array(5000) })],
  ])('%s', async (_name, reason, build) => {
    archive = () => new Response(chunked(build()));
    expect((await copy()).last).toMatchObject({ type: 'result', ok: false, reason });
    expect(objects.size).toBe(0);
    expect(videos.filter((row) => row.upload_status !== 'failed')).toEqual([]);
  });

  it('an upload that storage refuses ends the copy with its reason', async () => {
    for (const [status, body, reason] of [
      [413, {}, 'file_too_large'],
      [400, { statusCode: '413', error: 'Payload too large' }, 'file_too_large'],
      [402, {}, 'storage_quota'],
      [403, { statusCode: '403' }, 'storage_refused'],
      [503, {}, 'storage_unavailable'],
    ] as const) {
      videos = [];
      storage = () => Promise.resolve(json(body, status));
      expect((await copy()).last).toMatchObject({ ok: false, reason });
      expect(videos.map((row) => row.upload_status)).toEqual(['failed']);
    }
  });

  it('a copy the database does not confirm is not stored', async () => {
    confirmFails = true;
    expect((await copy()).last).toMatchObject({ ok: false, reason: 'not_confirmed' });
    expect(videos.map((row) => row.upload_status)).toEqual(['failed']);
  });

  it('the time limit also ends an upload that hangs', async () => {
    storage = (_body, init) => hang(init) as Promise<Response>;
    expect((await copy({ totalTimeoutMs: 60 })).last).toMatchObject({ ok: false, reason: 'time_limit' });
    expect(videos.map((row) => row.upload_status)).toEqual(['failed']);
  });

  it('a browser that goes away stops the copy', async () => {
    const leaving = new AbortController();
    storage = (_body, init) => {
      setTimeout(() => {
        leaving.abort();
      }, 5);
      return hang(init) as Promise<Response>;
    };
    await copy({ signal: leaving.signal }).catch(() => undefined);
    expect(objects.size).toBe(0);
    expect(videos.map((row) => row.upload_status)).toEqual(['failed']);
  });
});

describe('who may copy, and when', () => {
  const nothingCopied = () => {
    expect(upstream.pupilRequests.filter((request) => request.url.includes('export'))).toEqual([]);
    expect(uploads).toEqual([]);
    expect(videos).toEqual([]);
  };

  it.each<[string, string, Parameters<typeof copy>[0]]>([
    ['a viewer', 'not_writer', { jwt: USERS.viewer.jwt }],
    ['a suspended member', 'not_member', { jwt: USERS.suspended.jwt }],
    ['an anonymous sign-in', 'not_authenticated', { jwt: USERS.anonymous.jwt }],
    ['a member of another study', 'not_member', { jwt: USERS.otherStudyAdmin.jwt }],
    ['another study than the configured one', 'wrong_study', { jwt: USERS.otherStudyAdmin.jwt, body: { studyId: OTHER_STUDY_ID, recordingId: REC_1 } }],
    ['no secret', 'video_copy_disabled', { env: { PUPIL_VIDEO_COPY_ENABLED: undefined } }],
    ['a secret with another value', 'video_copy_disabled', { env: { PUPIL_VIDEO_COPY_ENABLED: 'TRUE' } }],
    ['the integration switched off', 'integration_disabled', { env: { PUPIL_INTEGRATION_ENABLED: 'false' } }],
    ['a recording outside the project', 'recording_not_in_project', { body: { studyId: STUDY_ID, recordingId: UNRELATED_RECORDING_ID } }],
    ['a recording the study does not hold', 'recording_not_in_study', { body: { studyId: STUDY_ID, recordingId: REC_2 } }],
    ['an additional key', 'invalid_request', { body: { studyId: STUDY_ID, recordingId: REC_1, url: 'x' } }],
  ])('%s: %s', async (_name, reason, options) => {
    if (reason === 'recording_not_in_study') upstream.db.recordings.length = 0;
    expect((await copy(options)).last).toMatchObject({ reason });
    nothingCopied();
  });

  it.each([
    ['the switch of the study is off', { video_storage_enabled: false }, 'storage_disabled'],
    ['a synthetic study', { data_origin: 'synthetic' }, 'synthetic_study'],
    ['an archived study', { archived_at: NOW.toISOString() }, 'study_archived'],
  ])('%s', async (_name, change, reason) => {
    Object.assign(upstream.studies.get(STUDY_ID) ?? {}, change);
    expect((await copy()).last).toMatchObject({ reason });
    nothingCopied();
  });

  it.each([
    [{ trashed_at: '2026-01-01T00:00:00Z' }, 'recording_trashed'],
    [{ is_uploaded: false }, 'recording_not_uploaded'],
  ])('a recording that is not ready: %o', async (change, reason) => {
    upstream.recordings.set(REC_1, { ...recordingResult(REC_1, WEARER_IDS.w0123), ...change });
    expect((await copy()).last).toMatchObject({ reason });
    nothingCopied();
  });

  it('reports a rate limit and a redirect without following it', async () => {
    archive = () => new Response(null, { status: 429, headers: { 'retry-after': '30' } });
    expect((await copy()).last).toMatchObject({ ok: false, reason: 'rate_limited', retryAfterSeconds: 30 });
    archive = () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/x' } });
    const { last, text } = await copy();
    expect(last).toMatchObject({ ok: false });
    expect(text).not.toContain('elsewhere');
    expect(videos).toEqual([]);
  });

  it('a child who withdrew is refused by the database', async () => {
    withdrawn = true;
    expect((await copy()).last).toMatchObject({ ok: false, reason: 'participant_withdrawn' });
    expect(uploads).toEqual([]);
  });

  it('never copies twice, and frees a reservation that was left behind', async () => {
    const row = { id: OLD_VIDEO_ID, recording_id: STUDY_RECORDING_ID, archived_at: null, version: 1 };
    videos = [{ ...row, upload_status: 'stored', reserved_at: NOW.toISOString() }];
    expect((await copy()).last).toMatchObject({ reason: 'already_stored' });
    videos = [{ ...row, upload_status: 'reserved', reserved_at: '2026-12-25T09:55:00Z' }];
    expect((await copy()).last).toMatchObject({ reason: 'copy_in_progress' });
    expect(uploads).toEqual([]);
    videos = [{ ...row, upload_status: 'reserved', reserved_at: '2026-12-25T09:00:00Z' }];
    expect((await copy()).last).toMatchObject({ ok: true });
    expect(videos.map((entry) => entry.upload_status)).toEqual(['failed', 'stored']);
  });

  it('accepts two identifiers and nothing else', () => {
    expect(parseSceneVideoRequest({ studyId: STUDY_ID, recordingId: REC_1 })).not.toBeNull();
    expect(parseSceneVideoRequest({ studyId: STUDY_ID, recordingId: 'x' })).toBeNull();
    expect(() => sceneVideoExportUrl(WORKSPACE_ID, '../x')).toThrow();
  });
});

describe('helpers', () => {
  it('the CRC-32 agrees with the one of the application, in any parts', () => {
    expect(crc32Hex(crc32Of(new TextEncoder().encode('123456789')))).toBe('cbf43926');
    for (const length of [0, 1, 7, 8, 9, 4099]) expect(crc32Of(video.subarray(3, 3 + length))).toBe(crc32(video.slice(3, 3 + length)));
    expect(crc32Of(video.subarray(1001), crc32Of(video.subarray(0, 1001)))).toBe(crc32(video));
  });

  it('skips entries that are not read, byte by byte', async () => {
    const zip = new ZipStreamReader(chunked(streamedZip([gazeEntry, { name: 'b', data: video.slice(0, 5000) }, infoEntry]), 1));
    const names: string[] = [];
    for (let entry = await zip.next(); entry !== null; entry = await zip.next()) names.push(entry.path);
    expect(names).toEqual([gazeEntry.name, 'b', infoEntry.name]);
  });
});
