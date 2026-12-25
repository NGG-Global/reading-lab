// Copies the scene video of ONE recording from Pupil Cloud into the private storage of
// the study (Phase 18F). The only function that asks Pupil Cloud for a video.
//
// Pupil Cloud is read with one GET request: the raw-data export of the recording, the
// download "Timeseries Data + Scene Video". Nothing there is changed or deleted. The
// export is read while it arrives; only the video is passed on, and nothing is kept.
//
// The video is identified by content, never by a guess: the export must hold exactly
// one info.json, whose recording_id is the requested recording, and exactly one file
// with the documented name of a scene video, in the same folder. The end of the video is
// held back until the whole archive confirmed this, so a wrong or damaged video never
// becomes a complete object. The bytes must have the CRC-32 the archive states.
//
// Two locks, both off: the secret PUPIL_VIDEO_COPY_ENABLED (exactly `true`) and the
// study's switch video_storage_enabled.

import { openArchiveStream } from './boundedStream.ts';
import {
  JSON_TIMEOUT_MS,
  streamFailure,
  type AcquisitionDependencies,
  type AcquisitionReason,
} from './acquisitionAccess.ts';
import { crc32Hex, crc32Of } from './crc32.ts';
import { CORS_HEADERS, jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type ScopeFailureReason, type ScopeFailureState } from './integrationScope.ts';
import { getPupilResource, PUPIL_CLOUD_API_BASE } from './pupilCloudClient.ts';
import { readRecordingFields } from './recordingMetadata.ts';
import { checkRecordingDetail, isRecordingInProject } from './recordingScope.ts';
import {
  confirmSceneVideo,
  failSceneVideo,
  prepareSceneVideoCopy,
  reserveSceneVideo,
  uploadSceneVideo,
  type SceneVideoStoreAccess,
  type SceneVideoStoreReason,
} from './sceneVideoStore.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';
import { ZipStreamError, ZipStreamReader } from './zipStream.ts';

export const VIDEO_COPY_SWITCH_NAME = 'PUPIL_VIDEO_COPY_ENABLED';

export const SCENE_VIDEO_REASONS = [
  'video_copy_disabled',
  'video_not_found',
  'several_videos',
  'recording_mismatch',
  'archive_damaged',
  'archive_unsupported',
  'time_limit',
  'not_confirmed',
] as const;
export type SceneVideoReason =
  | ScopeFailureReason
  | AcquisitionReason
  | SceneVideoStoreReason
  | (typeof SCENE_VIDEO_REASONS)[number];

/** One line of the answer. The last line is always a result; without it the copy was interrupted. */
export type SceneVideoMessage =
  | { type: 'progress'; bytes: number }
  | { type: 'result'; ok: true; bytes: number }
  | { type: 'result'; ok: false; reason: SceneVideoReason; retryAfterSeconds: number | null };

/** The export holds the video and its data files. */
export const MAX_VIDEO_ARCHIVE_BYTES = 2_500_000_000;
export const MAX_SCENE_VIDEO_BYTES = 2_000_000_000;
/** Below the 400 seconds of a worker on the Supabase Pro plan; the Free plan stops it at 150. */
export const VIDEO_TOTAL_TIMEOUT_MS = 380_000;
const MAX_INFO_BYTES = 1_048_576;
const PROGRESS_STEP_BYTES = 4 * 1024 * 1024;
/** `<beginning of section ID>_<section start>-<section end>.mp4` (Pupil Labs, "Recording Format"). */
const SCENE_VIDEO_FILE = /^[0-9a-f]+(?:-[0-9a-f]+)*_[0-9]+-[0-9]+\.mp4$/i;

export interface SceneVideoDependencies extends AcquisitionDependencies {
  newId: () => string;
}

export function parseSceneVideoRequest(body: unknown): { studyId: string; recordingId: string } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingId,studyId') return null;
  const { studyId, recordingId } = body;
  return isUuid(studyId) && isUuid(recordingId)
    ? { studyId: studyId.toLowerCase(), recordingId: recordingId.toLowerCase() }
    : null;
}

/** The one address of this function. The scene video is left in the export on purpose. */
export function sceneVideoExportUrl(workspaceId: string, recordingId: string): string {
  if (!isUuid(workspaceId) || !isUuid(recordingId)) throw new Error('invalid identifier');
  return `${PUPIL_CLOUD_API_BASE}/workspaces/${workspaceId.toLowerCase()}/recordings:raw-data-export?ids=${recordingId.toLowerCase()}`;
}

class CopyStop extends Error {
  readonly reason: SceneVideoReason;

  constructor(reason: SceneVideoReason) {
    super(reason);
    this.reason = reason;
  }
}

function splitPath(path: string): { folder: string; file: string } {
  const at = path.lastIndexOf('/');
  return { folder: path.slice(0, at + 1), file: path.slice(at + 1) };
}

async function readRecordingIdOfInfo(content: ReadableStream<Uint8Array>): Promise<string | null> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const reader = content.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_INFO_BYTES) throw new CopyStop('recording_mismatch');
    text += decoder.decode(value, { stream: true });
  }
  try {
    const parsed: unknown = JSON.parse(text + decoder.decode());
    // One field is read; names in the file are never looked at.
    return isJsonObject(parsed) && isUuid(parsed.recording_id) ? parsed.recording_id.toLowerCase() : null;
  } catch {
    return null;
  }
}

interface CopyRequest {
  access: SceneVideoStoreAccess;
  archive: ReadableStream<Uint8Array>;
  /** Identifier in Pupil Cloud, and in the study. */
  pupilRecordingId: string;
  recordingId: string;
  videoId: string;
  signal: AbortSignal;
  onProgress: (bytes: number) => void;
}

/** Reads the archive, uploads its video and confirms the copy. Returns the number of bytes. */
async function copyVideoOfArchive(request: CopyRequest): Promise<number> {
  const { access, pupilRecordingId, videoId } = request;
  const zip = new ZipStreamReader(request.archive);
  const uploadControl = new AbortController();
  const signal = AbortSignal.any([request.signal, uploadControl.signal]);
  let infoFolder: string | null = null;
  let videoFolder: string | null = null;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let upload: Promise<SceneVideoStoreReason | null> | null = null;
  let held: Uint8Array | null = null;
  let bytes = 0;
  let crc = 0;
  let reserved = false;

  const send = async (part: Uint8Array): Promise<void> => {
    if (writer === null || upload === null) throw new CopyStop('storage_unavailable');
    // An upload that ended early (refused, too large) ends the copy with its reason.
    const early = await Promise.race([
      writer.write(part).then(() => undefined, () => undefined),
      upload.then((reason) => ({ reason })),
    ]);
    if (early !== undefined) throw new CopyStop(early.reason ?? 'storage_unavailable');
  };

  try {
    for (let entry = await zip.next(); entry !== null; entry = await zip.next()) {
      const { folder, file } = splitPath(entry.path);
      if (file === 'info.json') {
        if (infoFolder !== null || (await readRecordingIdOfInfo(entry.content())) !== pupilRecordingId) {
          throw new CopyStop('recording_mismatch');
        }
        infoFolder = folder;
        continue;
      }
      if (!SCENE_VIDEO_FILE.test(file)) continue;
      if (videoFolder !== null) throw new CopyStop('several_videos');
      videoFolder = folder;

      const refused = await reserveSceneVideo(access, videoId, request.recordingId);
      if (refused !== null) throw new CopyStop(refused);
      reserved = true;
      const pipe = new TransformStream<Uint8Array, Uint8Array>();
      writer = pipe.writable.getWriter();
      writer.closed.catch(() => undefined);
      upload = uploadSceneVideo(access, videoId, pipe.readable, signal);

      const reader = entry.content().getReader();
      let reported = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.length === 0) continue;
        if (bytes === 0 && !isMp4Start(value)) throw new CopyStop('unexpected_answer');
        bytes += value.length;
        if (bytes > MAX_SCENE_VIDEO_BYTES) throw new CopyStop('file_too_large');
        crc = crc32Of(value, crc);
        if (held !== null) await send(held);
        held = value;
        if (bytes - reported >= PROGRESS_STEP_BYTES) {
          reported = bytes;
          request.onProgress(bytes);
        }
      }
      if (held === null || entry.statedCrc32() !== crc) throw new CopyStop('archive_damaged');
    }
    // The whole archive was read: only now is the last part of the video sent.
    if (held === null || writer === null || upload === null) throw new CopyStop('video_not_found');
    if (infoFolder === null || infoFolder !== videoFolder) throw new CopyStop('recording_mismatch');
    await send(held);
    void writer.close().catch(() => undefined);
    const reason = await upload;
    if (reason !== null) throw new CopyStop(reason);
    if (!(await confirmSceneVideo(access, videoId, { byteSize: bytes, crc32: crc32Hex(crc) }))) {
      throw new CopyStop('not_confirmed');
    }
    return bytes;
  } catch (error) {
    // The upload ends without its last part, so no complete object is left.
    uploadControl.abort();
    void writer?.abort().catch(() => undefined);
    await upload;
    await zip.cancel();
    if (reserved) await failSceneVideo(access, videoId);
    throw error;
  }
}

/** An MP4 file starts with a `ftyp` box. */
function isMp4Start(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && new TextDecoder('latin1').decode(bytes.subarray(4, 8)) === 'ftyp';
}

export async function handleSceneVideoCopy(request: Request, deps: SceneVideoDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const refuse = (
    state: ScopeFailureState,
    reason: SceneVideoReason,
    httpStatus = 200,
    retryAfterSeconds: number | null = null,
  ): Response => jsonResponse({ state, reason, retryAfterSeconds, checkedAt: deps.now().toISOString() }, httpStatus);
  try {
    if (request.method !== 'POST') return refuse('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return refuse('unauthorized', 'not_authenticated', 401);
    const parsed = parseSceneVideoRequest(await readSmallJsonBody(request));
    if (parsed === null) return refuse('error', 'invalid_request', 400);
    const { studyId, recordingId: pupilRecordingId } = parsed;
    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return refuse(state, reason, httpStatus, retryAfterSeconds);
    }
    if (deps.env(VIDEO_COPY_SWITCH_NAME) !== 'true') return refuse('not_configured', 'video_copy_disabled');
    const { settings, project, supabase } = opened.scope;
    if (!isRecordingInProject(project, pupilRecordingId)) return refuse('refused', 'recording_not_in_project', 403);
    const access: SceneVideoStoreAccess = { supabase, accessToken, studyId, fetchFn: deps.fetchFn, timeoutMs: supabaseTimeoutMs };
    const prepared = await prepareSceneVideoCopy(access, pupilRecordingId, deps.now());
    if (!prepared.ok) {
      return prepared.reason === 'study_data_unavailable'
        ? refuse('error', prepared.reason, 503)
        : refuse('refused', prepared.reason);
    }

    const detail = await getPupilResource(
      { kind: 'recording', workspaceId: settings.workspaceId, recordingId: pupilRecordingId },
      settings.token,
      deps.fetchFn,
      pupilTimeoutMs,
    );
    if (detail.kind !== 'ok') {
      if (detail.kind === 'timeout') return refuse('error', 'upstream_timeout');
      if (detail.kind === 'http_error' && detail.status === 429) return refuse('error', 'rate_limited', 200, detail.retryAfterSeconds);
      return refuse('error', 'recording_unavailable');
    }
    const checked = checkRecordingDetail(detail.body, pupilRecordingId, project, settings.workspaceId);
    if (!checked.ok || !isJsonObject(detail.body)) return refuse('refused', 'recording_not_in_project', 403);
    const { availability, processing } = readRecordingFields(detail.body);
    if (availability === 'trashed') return refuse('refused', 'recording_trashed');
    if (availability === 'upload_incomplete') return refuse('refused', 'recording_not_uploaded');
    if (processing === 'processing') return refuse('refused', 'recording_processing');
    if (processing === 'error') return refuse('refused', 'recording_processing_failed');

    return streamCopy(request, deps, access, {
      url: sceneVideoExportUrl(settings.workspaceId, pupilRecordingId),
      token: settings.token,
      pupilRecordingId,
      recordingId: prepared.recordingId,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return refuse('error', 'upstream_unavailable', 500);
  }
}

/** Answers at once and reports the copy line by line, so that a long copy is not cut off as idle. */
function streamCopy(
  request: Request,
  deps: SceneVideoDependencies,
  access: SceneVideoStoreAccess,
  source: { url: string; token: string; pupilRecordingId: string; recordingId: string },
): Response {
  const encoder = new TextEncoder();
  const leaving = new AbortController();
  request.signal.addEventListener('abort', () => {
    leaving.abort();
  });
  const totalTimeoutMs = deps.totalTimeoutMs ?? VIDEO_TOTAL_TIMEOUT_MS;
  let timedOut = false;
  // Also ends an upload that no longer accepts anything.
  const timer = setTimeout(() => {
    timedOut = true;
    leaving.abort();
  }, totalTimeoutMs);
  const body = new ReadableStream<Uint8Array>({
    async start(output) {
      const report = (message: SceneVideoMessage): void => {
        try {
          output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
        } catch {
          // The browser went away; the copy is being stopped.
        }
      };
      const fail = (reason: SceneVideoReason, retryAfterSeconds: number | null = null): void => {
        report({ type: 'result', ok: false, reason, retryAfterSeconds });
      };
      report({ type: 'progress', bytes: 0 });
      try {
        const archive = await openArchiveStream({
          fetchFn: deps.fetchFn,
          url: source.url,
          token: source.token,
          // Pupil Cloud may prepare a large export before the first byte.
          openTimeoutMs: deps.openTimeoutMs ?? totalTimeoutMs,
          totalTimeoutMs,
          maxBytes: deps.maxArchiveBytes ?? MAX_VIDEO_ARCHIVE_BYTES,
          signal: leaving.signal,
        });
        if (archive.kind !== 'ok') {
          const { reason, retryAfterSeconds } = streamFailure(archive);
          fail(reason, retryAfterSeconds);
        } else {
          const bytes = await copyVideoOfArchive({
            access,
            archive: archive.body,
            pupilRecordingId: source.pupilRecordingId,
            recordingId: source.recordingId,
            videoId: deps.newId(),
            signal: leaving.signal,
            onProgress: (sent) => {
              report({ type: 'progress', bytes: sent });
            },
          });
          report({ type: 'result', ok: true, bytes });
        }
      } catch (error) {
        if (timedOut) fail('time_limit');
        else if (error instanceof CopyStop) fail(error.reason);
        else if (error instanceof ZipStreamError) fail(error.code === 'damaged' ? 'archive_damaged' : 'archive_unsupported');
        else fail('upstream_unavailable');
      }
      clearTimeout(timer);
      try {
        output.close();
      } catch {
        // Already closed by the browser.
      }
    },
    cancel() {
      leaving.abort();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
