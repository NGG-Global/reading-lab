// קריאת הארכיון תוך כדי הגעתו, באותם מודולים טהורים שהשרת משתמש בהם. אין בהם ייבוא, סוד או כתובת.
import { crc32Of } from '../../supabase/functions/_shared/crc32.ts';
import { ZipStreamError, ZipStreamReader, type ZipStreamEntry } from '../../supabase/functions/_shared/zipStream.ts';
import type { SceneVideoFailure } from '../models';
import { isDocumentedSceneVideoName, MAX_RECORDING_INFO_BYTES, parseRecordingInfo } from '../services/sceneVideoBatch';
import { SceneVideoError, type RecordingView, type ViewDataKind, type ViewOptions } from './SceneVideoGateway';
import { COPY_REASONS } from './sceneVideoCopy';

const RECORDING_VIEW_FUNCTION = 'pupil-view-recording';
/** ארוך מעט ממגבלת הזמן של הפונקציה (140 שניות). */
const VIEW_TIMEOUT_MS = 160_000;
/** הווידאו נאסף לחלקים בגודל זה, כדי שהדפדפן ינהל אותו ולא זיכרון הסקריפט. */
const PART_BYTES = 8 * 1024 * 1024;
/** קובץ נתונים גדול מזה אינו נקרא. */
const MAX_DATA_FILE_BYTES = 150 * 1024 * 1024;

export const VIEW_REASONS: readonly SceneVideoFailure[] = [...COPY_REASONS, 'video_view_disabled'];

const DATA_FILES: Readonly<Record<string, ViewDataKind>> = {
  'gaze.csv': 'raw_gaze',
  'fixations.csv': 'raw_fixations',
  'world_timestamps.csv': 'scene_timestamps',
  'scene_camera.json': 'scene_camera',
};

async function readEntry(entry: ZipStreamEntry, onPart: (part: Uint8Array) => void): Promise<void> {
  const reader = entry.content().getReader();
  let crc = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length === 0) continue;
    crc = crc32Of(value, crc);
    onPart(value);
  }
  if (entry.statedCrc32() !== crc) throw new SceneVideoError('archive_damaged');
}

async function readWhole(entry: ZipStreamEntry, maxBytes: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  await readEntry(entry, (part) => {
    size += part.length;
    if (size > maxBytes) throw new SceneVideoError('archive_unsupported');
    parts.push(part);
  });
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** קובץ MP4 מתחיל בתיבת `ftyp`. */
function requireMp4(head: readonly number[]): void {
  if (String.fromCharCode(...head.slice(4)) !== 'ftyp') throw new SceneVideoError('unexpected_answer');
}

async function readVideo(entry: ZipStreamEntry): Promise<Blob> {
  const blobs: Blob[] = [];
  let parts: Uint8Array<ArrayBuffer>[] = [];
  let waiting = 0;
  // תחילת הקובץ, שעשויה להגיע בכמה מנות.
  let head: number[] = [];
  const flush = () => {
    if (parts.length > 0) blobs.push(new Blob(parts));
    parts = [];
    waiting = 0;
  };
  await readEntry(entry, (part) => {
    if (head.length < 8) {
      head = [...head, ...part.subarray(0, 8 - head.length)];
      if (head.length === 8) requireMp4(head);
    }
    parts.push(part as Uint8Array<ArrayBuffer>);
    waiting += part.length;
    if (waiting >= PART_BYTES) flush();
  });
  flush();
  if (head.length < 8) requireMp4(head);
  return new Blob(blobs, { type: 'video/mp4' });
}

/**
 * מוציא מהייצוא של הקלטה אחת את וידאו הסצנה ואת קובצי המבט, בזיכרון בלבד. הווידאו מזוהה
 * לפי התוכן: `info.json` אחד עם מזהה ההקלטה המבוקשת, וקובץ וידאו סצנה אחד באותה תיקייה.
 * דבר אינו מוחזר לפני שהארכיון נקרא עד סופו ונמצא שלם.
 */
export async function readRecordingView(
  archive: ReadableStream<Uint8Array>,
  pupilCloudId: string,
): Promise<RecordingView> {
  const zip = new ZipStreamReader(archive);
  let info: { folder: string; durationNs: number | null } | null = null;
  let video: { folder: string; blob: Blob } | null = null;
  const data: { folder: string; kind: ViewDataKind; bytes: Uint8Array }[] = [];
  try {
    for (let entry = await zip.next(); entry !== null; entry = await zip.next()) {
      const cut = entry.path.lastIndexOf('/') + 1;
      const folder = entry.path.slice(0, cut);
      const name = entry.path.slice(cut);
      const kind = Object.hasOwn(DATA_FILES, name) ? DATA_FILES[name] : undefined;
      if (name === 'info.json') {
        const text = new TextDecoder().decode(await readWhole(entry, MAX_RECORDING_INFO_BYTES));
        const parsed = parseRecordingInfo(text);
        if (info !== null || parsed?.recordingId !== pupilCloudId.toLowerCase()) throw new SceneVideoError('recording_mismatch');
        info = { folder, durationNs: parsed.durationNs };
      } else if (isDocumentedSceneVideoName(name)) {
        if (video !== null) throw new SceneVideoError('several_videos');
        video = { folder, blob: await readVideo(entry) };
      } else if (kind !== undefined) {
        data.push({ folder, kind, bytes: await readWhole(entry, MAX_DATA_FILE_BYTES) });
      }
    }
  } catch (error) {
    await zip.cancel();
    if (error instanceof ZipStreamError) {
      throw new SceneVideoError(error.code === 'damaged' ? 'archive_damaged' : 'archive_unsupported');
    }
    throw error;
  }
  if (video === null) throw new SceneVideoError('video_not_found');
  if (info?.folder !== video.folder) throw new SceneVideoError('recording_mismatch');
  const files: RecordingView['data'] = {};
  for (const { folder, kind, bytes } of data) if (folder === info.folder) files[kind] = bytes;
  return {
    video: video.blob,
    infoDurationSeconds: info.durationNs === null ? null : info.durationNs / 1_000_000_000,
    data: files,
  };
}

/** התשובה של הפונקציה: ארכיון, או סירוב עם קוד סיבה. */
export async function readViewResponse(
  response: Response,
  pupilCloudId: string,
  onProgress: ViewOptions['onProgress'],
): Promise<RecordingView> {
  const type = response.headers.get('content-type') ?? '';
  if (response.status !== 200 || !type.startsWith('application/zip') || response.body === null) {
    if (response.status === 404) throw new SceneVideoError('function_not_deployed');
    const body: unknown = await response.json().catch(() => null);
    const stated = typeof body === 'object' && body !== null && 'reason' in body ? body.reason : null;
    if (stated === null && response.status === 401) throw new SceneVideoError('session_expired');
    throw new SceneVideoError(VIEW_REASONS.find((reason) => reason === stated) ?? 'failed');
  }
  const declared = Number(response.headers.get('x-archive-bytes') ?? '');
  const total = Number.isSafeInteger(declared) && declared > 0 ? declared : null;
  let received = 0;
  let wasCut = false;
  onProgress(received, total);
  const reader = response.body.getReader();
  const counted = new ReadableStream<Uint8Array>({
    async pull(output) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          output.close();
          return;
        }
        received += value.length;
        onProgress(received, total);
        output.enqueue(value);
      } catch (error) {
        wasCut = true;
        output.error(error);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  try {
    return await readRecordingView(counted, pupilCloudId);
  } catch (error) {
    // חיבור שנותק אינו ארכיון פגום: אפשר לנסות שוב.
    if (wasCut) throw new SceneVideoError('transfer_interrupted');
    throw error;
  }
}

export type RecordingViewer = (body: { studyId: string; recordingId: string }, options: ViewOptions) => Promise<RecordingView>;

/** קריאה לפונקציה שמעבירה את הייצוא. דבר אינו נשמר בשרת, באחסון או בדפדפן. */
export function createRecordingViewer(
  config: { url: string; publishableKey: string },
  getAccessToken: () => Promise<string | null>,
): RecordingViewer {
  return async (body, { signal, onProgress }) => {
    const token = await getAccessToken();
    if (token === null) throw new SceneVideoError('session_expired');
    const response = await fetch(`${config.url}/functions/v1/${RECORDING_VIEW_FUNCTION}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, apikey: config.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(VIEW_TIMEOUT_MS), signal]),
      cache: 'no-store',
    });
    return readViewResponse(response, body.recordingId, onProgress);
  };
}
