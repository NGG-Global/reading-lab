import type { SceneVideoFailure } from '../models';
import { ACQUISITION_SERVICE_REASONS } from './pupilAcquisitionResponse';
import { SERVICE_REASONS } from './pupilServiceResponses';
import type { CopyOptions } from './SceneVideoGateway';
import { SceneVideoError } from './SceneVideoGateway';

const SCENE_VIDEO_COPY_FUNCTION = 'pupil-copy-scene-video';

/** ארוך מעט ממגבלת הזמן של הפונקציה (380 שניות). */
const COPY_TIMEOUT_MS = 410_000;
const MAX_LINE_LENGTH = 2_000;

/** הקודים של פונקציית ההעתקה עצמה, מעבר לקודים המשותפים לכל הפונקציות. */
const COPY_ONLY_REASONS = [
  'video_copy_disabled',
  'already_stored',
  'copy_in_progress',
  'participant_withdrawn',
  'not_permitted',
  'storage_refused',
  'storage_quota',
  'storage_unavailable',
  'video_not_found',
  'several_videos',
  'recording_mismatch',
  'archive_damaged',
  'archive_unsupported',
  'time_limit',
  'not_confirmed',
] as const satisfies readonly SceneVideoFailure[];

export const COPY_REASONS: readonly SceneVideoFailure[] = [
  ...new Set<SceneVideoFailure>([...SERVICE_REASONS, ...ACQUISITION_SERVICE_REASONS, ...COPY_ONLY_REASONS]),
];

function reasonOf(value: unknown): SceneVideoFailure {
  return COPY_REASONS.find((reason) => reason === value) ?? 'failed';
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * קורא את דיווח ההעתקה, שורה אחר שורה. רק שורת תוצאה מפורשת של הצלחה היא הצלחה: תשובה
 * שהסתיימה בלעדיה היא העתקה שנקטעה.
 */
export async function readCopyReport(response: Response, onProgress: (bytes: number) => void): Promise<void> {
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('application/x-ndjson') || response.body === null) {
    if (response.status === 404) throw new SceneVideoError('function_not_deployed');
    const body: unknown = await response.json().catch(() => null);
    const reason = typeof body === 'object' && body !== null && 'reason' in body ? body.reason : null;
    throw new SceneVideoError(reason === null && response.status === 401 ? 'session_expired' : reasonOf(reason));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      if (pending.length > MAX_LINE_LENGTH) break;
      for (const line of lines) {
        const message = parseLine(line);
        if (message?.type === 'progress' && typeof message.bytes === 'number') onProgress(message.bytes);
        if (message?.type === 'result') {
          if (message.ok === true) return;
          throw new SceneVideoError(reasonOf(message.reason));
        }
      }
    }
  } catch (error) {
    if (error instanceof SceneVideoError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  throw new SceneVideoError('copy_interrupted');
}

export type SceneVideoCopier = (body: { studyId: string; recordingId: string }, options: CopyOptions) => Promise<void>;

/** קריאה לפונקציה שמעתיקה בצד השרת. הדפדפן שולח שני מזהים ומקבל מספרים וקודים בלבד. */
export function createSceneVideoCopier(
  config: { url: string; publishableKey: string },
  getAccessToken: () => Promise<string | null>,
): SceneVideoCopier {
  return async (body, { signal, onProgress }) => {
    const token = await getAccessToken();
    if (token === null) throw new SceneVideoError('session_expired');
    const response = await fetch(`${config.url}/functions/v1/${SCENE_VIDEO_COPY_FUNCTION}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, apikey: config.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(COPY_TIMEOUT_MS), signal]),
      cache: 'no-store',
    });
    await readCopyReport(response, onProgress);
  };
}
