// Which research data Pupil Cloud offers for selected recordings (Phase 18D). Reads
// the processing state, the file list and the events of each recording: codes, counts
// and sizes only. Never a file name, event name, URL or upstream answer. Nothing is
// downloaded, stored or logged. The raw time series are not asked for here: whether
// the export starts is known only when it is requested (recordingImport.ts).

import { JSON_TIMEOUT_MS, type AcquisitionDependencies, type AcquisitionReason } from './acquisitionAccess.ts';
import { getAcquisitionJson } from './acquisitionEndpoints.ts';
import { isEnrichmentAccessEnabled } from './enrichmentSwitch.ts';
import { categorizeFile, type FileCategory } from './fileCategories.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type IntegrationScope, type ScopeFailureState } from './integrationScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import { readRecordingFields, type RecordingAvailability, type RecordingProcessing } from './recordingMetadata.ts';
import { checkRecordingDetail, isRecordingInProject } from './recordingScope.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

/** Three requests per recording; the browser asks for a longer list in parts. */
export const MAX_ASSET_RECORDINGS = 5;
const ASSET_CONCURRENCY = 2;
/** No new recording starts after this. */
const ASSET_BUDGET_MS = 45_000;

export const ASSET_ISSUES = [
  'recording_not_in_project',
  'recording_not_found',
  'access_denied',
  'fetch_timeout',
  'fetch_failed',
  'rate_limited',
  'not_attempted',
] as const;
export type AssetIssue = (typeof ASSET_ISSUES)[number];

export interface AssetFileCategory {
  category: FileCategory;
  count: number;
  /** `null` – at least one size was not reported. */
  bytes: number | null;
}

export interface RecordingAssets {
  recordingId: string;
  /** Why the recording was not read. The data itself may exist. */
  issue: AssetIssue | null;
  processing: RecordingProcessing | null;
  availability: RecordingAvailability | null;
  /** The native files listed. `null` – the list was not read. */
  files: AssetFileCategory[] | null;
  /** `null` – the events were not read. */
  eventCount: number | null;
}

export interface RecordingAssetsResult {
  state: 'ok' | 'partial' | ScopeFailureState;
  reason: AcquisitionReason | null;
  recordings: RecordingAssets[];
  /** The experimental enrichment addresses are switched on (server setting). */
  enrichmentAccess: boolean | null;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export function parseAssetsRequest(body: unknown): { studyId: string; recordingIds: string[] } | null {
  if (!isJsonObject(body) || Object.keys(body).sort().join() !== 'recordingIds,studyId') return null;
  const { studyId, recordingIds } = body;
  if (!isUuid(studyId) || !Array.isArray(recordingIds)) return null;
  if (recordingIds.length < 1 || recordingIds.length > MAX_ASSET_RECORDINGS) return null;
  const ids: string[] = [];
  for (const id of recordingIds as unknown[]) {
    if (!isUuid(id) || ids.includes(id.toLowerCase())) return null;
    ids.push(id.toLowerCase());
  }
  return { studyId, recordingIds: ids };
}

function summarizeFiles(list: readonly unknown[]): AssetFileCategory[] {
  const categories = new Map<FileCategory, AssetFileCategory>();
  for (const file of list) {
    const category = isJsonObject(file) && typeof file.name === 'string' ? categorizeFile(file.name) : 'other';
    const size = isJsonObject(file) ? file.size_bytes : null;
    const bytes = typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : null;
    const entry = categories.get(category) ?? { category, count: 0, bytes: 0 };
    entry.count += 1;
    entry.bytes = entry.bytes === null || bytes === null ? null : entry.bytes + bytes;
    categories.set(category, entry);
  }
  return [...categories.values()];
}

export async function handleRecordingAssets(request: Request, deps: AcquisitionDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();
  const respond = (
    state: RecordingAssetsResult['state'],
    reason: AcquisitionReason | null,
    httpStatus: number,
    extra: Partial<RecordingAssetsResult> = {},
  ): Response => {
    const result: RecordingAssetsResult = {
      state,
      reason,
      recordings: [],
      enrichmentAccess: null,
      retryAfterSeconds: null,
      ...extra,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseAssetsRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs: deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS,
      pupilTimeoutMs,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }

    let rateLimited = false;
    let retryAfterSeconds: number | null = null;
    const noteRateLimit = (seconds: number | null): void => {
      rateLimited = true;
      retryAfterSeconds = seconds;
    };
    const results = parsed.recordingIds.map((recordingId): RecordingAssets => emptyAssets(recordingId, 'not_attempted'));
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (rateLimited || clock() - startedAt >= (deps.budgetMs ?? ASSET_BUDGET_MS)) return;
        const index = next;
        next += 1;
        const recordingId = parsed.recordingIds[index];
        if (recordingId === undefined) return;
        results[index] = await readAssets(opened.scope, recordingId, deps, pupilTimeoutMs, noteRateLimit);
      }
    };
    await Promise.all(Array.from({ length: ASSET_CONCURRENCY }, () => worker()));
    const isPartial = results.some((entry) => entry.issue === 'not_attempted' || entry.issue === 'rate_limited');
    return respond(isPartial ? 'partial' : 'ok', isPartial ? (rateLimited ? 'rate_limited' : 'upstream_timeout') : null, 200, {
      recordings: results,
      enrichmentAccess: isEnrichmentAccessEnabled(deps.env),
      retryAfterSeconds,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}

function emptyAssets(recordingId: string, issue: AssetIssue): RecordingAssets {
  return { recordingId, issue, processing: null, availability: null, files: null, eventCount: null };
}

async function readAssets(
  scope: IntegrationScope,
  recordingId: string,
  deps: AcquisitionDependencies,
  timeoutMs: number,
  noteRateLimit: (retryAfterSeconds: number | null) => void,
): Promise<RecordingAssets> {
  const { settings, project } = scope;
  if (!isRecordingInProject(project, recordingId)) return emptyAssets(recordingId, 'recording_not_in_project');
  const detail = await getPupilResource(
    { kind: 'recording', workspaceId: settings.workspaceId, recordingId },
    settings.token,
    deps.fetchFn,
    timeoutMs,
  );
  if (detail.kind !== 'ok') {
    if (detail.kind === 'timeout') return emptyAssets(recordingId, 'fetch_timeout');
    if (detail.kind !== 'http_error') return emptyAssets(recordingId, 'fetch_failed');
    if (detail.status === 429) {
      noteRateLimit(detail.retryAfterSeconds);
      return emptyAssets(recordingId, 'rate_limited');
    }
    if (detail.status === 401 || detail.status === 403) return emptyAssets(recordingId, 'access_denied');
    return emptyAssets(recordingId, detail.status === 404 || detail.status === 410 ? 'recording_not_found' : 'fetch_failed');
  }
  const checked = checkRecordingDetail(detail.body, recordingId, project, settings.workspaceId);
  if (!checked.ok || !isJsonObject(detail.body)) {
    return emptyAssets(recordingId, !checked.ok && checked.reason === 'malformed_response' ? 'fetch_failed' : 'recording_not_in_project');
  }
  const fields = readRecordingFields(detail.body);
  const assets: RecordingAssets = {
    recordingId,
    issue: null,
    processing: fields.processing,
    availability: fields.availability,
    files: null,
    eventCount: null,
  };
  for (const kind of ['recording_files', 'recording_events'] as const) {
    const answer = await getAcquisitionJson(settings, { kind, recordingId }, settings.token, deps.fetchFn, timeoutMs);
    if (answer.kind === 'http_error' && answer.status === 429) {
      noteRateLimit(answer.retryAfterSeconds);
      return { ...assets, issue: 'rate_limited' };
    }
    if (answer.kind !== 'ok' || !Array.isArray(answer.body)) continue;
    if (kind === 'recording_files') assets.files = summarizeFiles(answer.body as unknown[]);
    else assets.eventCount = answer.body.length;
  }
  return assets;
}
