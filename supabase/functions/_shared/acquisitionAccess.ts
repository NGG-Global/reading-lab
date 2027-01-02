// The checks shared by the acquisition functions (Phase 18D), after the integration
// scope was opened: the storage switch of the material category, and that the recording
// is registered in the study. Both are read under Row Level Security with the caller's
// JWT. Also the fixed reason codes and the answer that carries an archive.

import { fetchJson, type FetchLike } from './boundedFetch.ts';
import type { StreamResult } from './boundedStream.ts';
import { CORS_HEADERS } from './http.ts';
import type { ScopeFailureReason } from './integrationScope.ts';
import type { SupabaseAccessSettings } from './studyAccess.ts';
import { isJsonObject } from './validation.ts';

export const ACQUISITION_REASONS = [
  'invalid_request',
  'recording_not_in_project',
  'recording_not_in_study',
  'recording_unavailable',
  'recording_trashed',
  'recording_not_uploaded',
  'recording_processing',
  'recording_processing_failed',
  'storage_disabled',
  'storage_not_ready',
  'study_data_unavailable',
  'experimental_disabled',
  'enrichment_not_in_project',
  'export_not_ready',
  'address_not_found',
  'access_denied',
  'redirected',
  'file_too_large',
  'unexpected_answer',
] as const;
export type AcquisitionReason = ScopeFailureReason | (typeof ACQUISITION_REASONS)[number];

export type StorageCategory = 'enrichments' | 'eye_tracking';

interface AccessRequest {
  supabase: SupabaseAccessSettings;
  accessToken: string;
  /** A validated UUID. */
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

function headersOf({ supabase, accessToken }: AccessRequest): Record<string, string> {
  return { apikey: supabase.publishableKey, authorization: `Bearer ${accessToken}`, accept: 'application/json' };
}

const SWITCH_COLUMNS: Record<StorageCategory, string> = {
  enrichments: 'enrichment_storage_enabled',
  eye_tracking: 'eye_tracking_storage_enabled',
};

/** `null` – storing this category is allowed in the study. */
export async function checkStorageSwitch(
  request: AccessRequest,
  category: StorageCategory,
): Promise<AcquisitionReason | null> {
  const column = SWITCH_COLUMNS[category];
  const answer = await fetchJson(
    request.fetchFn,
    `${request.supabase.url}/rest/v1/studies?select=id,${column}&id=eq.${request.studyId}`,
    headersOf(request),
    request.timeoutMs,
  );
  // 400 is the answer to a column that does not exist: migration 0015 was not run.
  if (answer.kind === 'http_error' && answer.status === 400) return 'storage_not_ready';
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return 'study_data_unavailable';
  const [study] = answer.body as unknown[];
  if (answer.body.length !== 1 || !isJsonObject(study)) return 'study_data_unavailable';
  return study[column] === true ? null : 'storage_disabled';
}

/** `null` – exactly one recording of the study, not archived, carries this identifier. */
export async function checkStudyRecording(
  request: AccessRequest,
  pupilRecordingId: string,
): Promise<AcquisitionReason | null> {
  const answer = await fetchJson(
    request.fetchFn,
    `${request.supabase.url}/rest/v1/recordings?select=id,archived_at&study_id=eq.${request.studyId}` +
      `&pupil_cloud_recording_id=in.(${pupilRecordingId})`,
    headersOf(request),
    request.timeoutMs,
  );
  if (answer.kind !== 'ok' || !Array.isArray(answer.body)) return 'study_data_unavailable';
  const active = (answer.body as unknown[]).filter((row) => isJsonObject(row) && row.archived_at === null);
  return active.length === 1 ? null : 'recording_not_in_study';
}

/** The code of an answer without an archive. Never "there is no data". */
export function streamFailure(answer: Exclude<StreamResult, { kind: 'ok' }>): {
  reason: AcquisitionReason;
  retryAfterSeconds: number | null;
} {
  const code = (reason: AcquisitionReason, retryAfterSeconds: number | null = null) => ({ reason, retryAfterSeconds });
  switch (answer.kind) {
    case 'too_large':
      return code('file_too_large');
    case 'not_an_archive':
      return code('unexpected_answer');
    case 'timeout':
      return code('upstream_timeout');
    case 'cancelled':
    case 'network_error':
      return code('upstream_unavailable');
    case 'http_error':
      if (answer.status === 401) return code('token_rejected');
      if (answer.status === 403) return code('access_denied');
      if (answer.status === 404 || answer.status === 405 || answer.status === 410) return code('address_not_found');
      if (answer.status === 429) return code('rate_limited', answer.retryAfterSeconds);
      // The specification gives 503 of the raw-data export as "Recording still uploading".
      if (answer.status === 503) return code('export_not_ready', answer.retryAfterSeconds);
      if (answer.status >= 300 && answer.status < 400) return code('redirected');
      return code('upstream_unavailable');
  }
}

/** The archive as a stream. No upstream header is passed on except the size. */
export function archiveResponse(body: ReadableStream<Uint8Array>, declaredBytes: number | null): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'access-control-expose-headers': 'x-archive-bytes',
      'content-type': 'application/zip',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(declaredBytes === null ? {} : { 'x-archive-bytes': String(declaredBytes) }),
    },
  });
}

/** Upper bound of one archive passed on; the browser reads it in memory. */
export const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;
/** Pupil Cloud may prepare the archive before the first byte. */
export const ARCHIVE_OPEN_TIMEOUT_MS = 60_000;
/** Below the 150 seconds a worker may live on the Supabase Free plan. */
export const ARCHIVE_TOTAL_TIMEOUT_MS = 140_000;
export const JSON_TIMEOUT_MS = 10_000;

export interface AcquisitionDependencies {
  env: (name: string) => string | undefined;
  fetchFn: FetchLike;
  now: () => Date;
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  openTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxArchiveBytes?: number;
  budgetMs?: number;
}
