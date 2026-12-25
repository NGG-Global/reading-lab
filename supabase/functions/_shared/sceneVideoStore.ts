// The private copy of a scene video in the study's own Supabase project (Phase 18F):
// the registry (public.scene_videos, migration 0018) and the object in the bucket
// study-recordings. Everything runs with the caller's JWT under Row Level Security;
// the function holds no key that could do more than the caller.

import { fetchJson, type FetchLike } from './boundedFetch.ts';
import { postJson } from './databaseWrite.ts';
import type { SupabaseAccessSettings } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const SCENE_VIDEO_STORE_REASONS = [
  'storage_disabled',
  'storage_not_ready',
  'study_data_unavailable',
  'recording_not_in_study',
  'already_stored',
  'copy_in_progress',
  'participant_withdrawn',
  'not_permitted',
  'storage_refused',
  'storage_quota',
  'file_too_large',
  'storage_unavailable',
] as const;
export type SceneVideoStoreReason = (typeof SCENE_VIDEO_STORE_REASONS)[number];

export interface SceneVideoStoreAccess {
  supabase: SupabaseAccessSettings;
  accessToken: string;
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

/** A reservation older than this belongs to a copy that ended without a word. */
export const STALE_RESERVATION_MS = 15 * 60 * 1000;
const SCENE_VIDEO_BUCKET = 'study-recordings';

function storeHeaders({ supabase, accessToken }: SceneVideoStoreAccess): Record<string, string> {
  return { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' };
}

async function readStoreRows(access: SceneVideoStoreAccess, query: string): Promise<Record<string, unknown>[] | 'missing' | null> {
  const answer = await fetchJson(access.fetchFn, `${access.supabase.url}/rest/v1/${query}`, storeHeaders(access), access.timeoutMs);
  // 400 or 404: the column or the table does not exist, so migration 0018 was not run.
  if (answer.kind === 'http_error' && (answer.status === 400 || answer.status === 404)) return 'missing';
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return null;
  const rows = (answer.body as unknown[]).filter(isJsonObject);
  return rows.length === answer.body.length ? rows : null;
}

async function saveStoreRow(access: SceneVideoStoreAccess, operation: Record<string, unknown>): Promise<string | null> {
  const saved = await postJson(
    access.fetchFn,
    `${access.supabase.url}/rest/v1/rpc/save_study_changes`,
    storeHeaders(access),
    { p_study_id: access.studyId, p_operations: [{ entity: 'scene_video', ...operation }] },
    access.timeoutMs,
  );
  if (saved.kind === 'ok') return null;
  return saved.kind === 'http_error' ? (saved.errorCode ?? 'unknown') : 'unknown';
}

/**
 * The switch, the recording in the study and earlier copies. Returns the internal
 * identifier of the recording. A reservation left behind by an interrupted copy is
 * closed as failed, so that it does not block a new attempt for good.
 */
export async function prepareSceneVideoCopy(
  access: SceneVideoStoreAccess,
  pupilRecordingId: string,
  now: Date,
): Promise<{ ok: true; recordingId: string } | { ok: false; reason: SceneVideoStoreReason }> {
  const stop = (reason: SceneVideoStoreReason) => ({ ok: false, reason }) as const;
  const studies = await readStoreRows(access, `studies?select=id,video_storage_enabled&id=eq.${access.studyId}`);
  if (studies === 'missing') return stop('storage_not_ready');
  if (studies?.length !== 1) return stop('study_data_unavailable');
  if (studies[0]?.video_storage_enabled !== true) return stop('storage_disabled');

  const recordings = await readStoreRows(
    access,
    `recordings?select=id,archived_at&study_id=eq.${access.studyId}&pupil_cloud_recording_id=in.(${pupilRecordingId})`,
  );
  if (recordings === null || recordings === 'missing') return stop('study_data_unavailable');
  const active = recordings.filter((row) => row.archived_at === null);
  const recordingId = active[0]?.id;
  if (active.length !== 1 || !isUuid(recordingId)) return stop('recording_not_in_study');

  const copies = await readStoreRows(
    access,
    `scene_videos?select=id,upload_status,reserved_at,archived_at,version&study_id=eq.${access.studyId}&recording_id=in.(${recordingId})`,
  );
  if (copies === 'missing') return stop('storage_not_ready');
  if (copies === null) return stop('study_data_unavailable');
  for (const copy of copies) {
    if (copy.archived_at !== null) continue;
    if (copy.upload_status === 'stored') return stop('already_stored');
    if (copy.upload_status !== 'reserved') continue;
    const age = now.getTime() - Date.parse(String(copy.reserved_at));
    if (!(age > STALE_RESERVATION_MS)) return stop('copy_in_progress');
    if (!(await failSceneVideo(access, String(copy.id), Number(copy.version)))) return stop('study_data_unavailable');
  }
  return { ok: true, recordingId };
}

export async function reserveSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  recordingId: string,
): Promise<SceneVideoStoreReason | null> {
  const code = await saveStoreRow(access, { kind: 'create', id: videoId, values: { recording_id: recordingId } });
  switch (code) {
    case null:
      return null;
    case '23505':
      return 'copy_in_progress';
    case 'RLV01':
      return 'participant_withdrawn';
    case '42501':
      return 'not_permitted';
    default:
      return 'study_data_unavailable';
  }
}

/** The database checks that the object exists and has this size. */
export async function confirmSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  content: { byteSize: number; crc32: string },
): Promise<boolean> {
  const code = await saveStoreRow(access, {
    kind: 'update',
    id: videoId,
    version: 1,
    values: { upload_status: 'stored', byte_size: content.byteSize, crc32: content.crc32, archived: false },
  });
  return code === null;
}

export async function failSceneVideo(access: SceneVideoStoreAccess, videoId: string, version = 1): Promise<boolean> {
  return (
    (await saveStoreRow(access, {
      kind: 'update',
      id: videoId,
      version,
      values: { upload_status: 'failed', archived: false },
    })) === null
  );
}

/**
 * Sends the video as one streamed upload, never replacing an object. Supabase accepts
 * standard uploads up to 5 GB or the limit of the project; it recommends resumable
 * uploads above 6 MB, which need the size in advance (docs/scene-video-storage.md).
 */
export async function uploadSceneVideo(
  access: SceneVideoStoreAccess,
  videoId: string,
  content: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<SceneVideoStoreReason | null> {
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      ...storeHeaders(access),
      'content-type': 'video/mp4',
      'cache-control': 'no-store',
      'x-upsert': 'false',
    },
    body: content,
    duplex: 'half',
    redirect: 'manual',
    signal,
  };
  let response: Response;
  try {
    response = await access.fetchFn(
      `${access.supabase.url}/storage/v1/object/${SCENE_VIDEO_BUCKET}/${access.studyId}/${videoId}`,
      init,
    );
  } catch {
    return 'storage_unavailable';
  }
  let stated = '';
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    if (isJsonObject(body)) stated = `${String(body.statusCode)} ${String(body.code)} ${String(body.error)}`;
  } else {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const is = (status: number, word: RegExp) => response.status === status || word.test(stated);
  if (is(413, /\b413\b|EntityTooLarge|Payload too large/i)) return 'file_too_large';
  if (is(402, /\b402\b/)) return 'storage_quota';
  if (response.status >= 500 || response.status === 429) return 'storage_unavailable';
  return 'storage_refused';
}
