// Data diagnostic of one recording (Phase 18A): which eye tracking data the Pupil
// Cloud API offers for it, according to the answers the API actually gives.
//
// - Administrators of the authorized study only; the recording must belong to the
//   verified project and carry the configured workspace.
// - GET requests only, one at a time, without retries, within a time budget. A
//   redirect is reported and never followed. Nothing is stored or logged.
// - The report contains fixed codes, counts, documented column names and enrichment
//   identifiers. Never names, URLs, cell values, media or upstream responses.
// - A missing address says nothing about the data: an answer of 404 is `not_verified`,
//   never "the recording has no fixations".

import { fetchBinary, type BinaryFetchResult } from './boundedBinary.ts';
import type { FetchLike } from './boundedFetch.ts';
import {
  diagnosticUrl,
  getDiagnosticJson,
  type DiagnosticEndpoint,
  type DiagnosticTarget,
} from './diagnosticEndpoints.ts';
import { hasZipSignature, inspectEnrichmentExport, type ExportInspection, type InspectedFile } from './exportInspection.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type ScopeFailureReason, type ScopeFailureState } from './integrationScope.ts';
import { getPupilResource } from './pupilCloudClient.ts';
import type { EnvReader } from './pupilSettings.ts';
import { checkRecordingDetail, isRecordingInProject } from './recordingScope.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const DIAGNOSTIC_CAPABILITIES = [
  'recording_processing',
  'file_manifest',
  'raw_fixations',
  'raw_gaze',
  'scene_video',
  'timeseries_export',
  'recording_events',
  'aoi_labels',
  'aoi_statistics',
  'aoi_geometry',
  'enrichment_list',
  'enrichment_export',
  'mapped_fixations',
  'aoi_fixations',
  'section_timestamps',
] as const;
export type DiagnosticCapability = (typeof DIAGNOSTIC_CAPABILITIES)[number];

/**
 * `available` – an answer showed it; `unavailable` – an answer showed that there is
 * none; `unsupported` – no documented read-only method; `not_verified` – not asked, or
 * the answer was inconclusive; `manual_export` – to be exported by hand.
 */
export const DIAGNOSTIC_STATUSES = [
  'available',
  'unavailable',
  'unsupported',
  'not_verified',
  'manual_export',
] as const;
export type DiagnosticStatus = (typeof DIAGNOSTIC_STATUSES)[number];

export const DIAGNOSTIC_EVIDENCE = ['specification', 'official_example', 'documentation'] as const;
export type DiagnosticEvidence = (typeof DIAGNOSTIC_EVIDENCE)[number];

export const DIAGNOSTIC_NOTES = [
  'listed_in_manifest',
  'not_in_manifest',
  'manifest_unavailable',
  'archive_not_opened',
  'read_from_export',
  'export_not_mapped',
  'normalized_coordinates',
  'columns_not_recognized',
  'no_rows_for_recording',
  'none_defined',
  'not_processed',
  'processing_unknown',
  'enrichment_id_needed',
  'examples_not_requested',
  'no_documented_method',
  'address_not_found',
  'access_denied',
  'redirected',
  'too_large',
  'unexpected_answer',
  'timeout',
  'rate_limited',
  'service_error',
  'not_attempted',
] as const;
export type DiagnosticNote = (typeof DIAGNOSTIC_NOTES)[number];

export interface DiagnosticItem {
  capability: DiagnosticCapability;
  status: DiagnosticStatus;
  evidence: DiagnosticEvidence;
  note: DiagnosticNote | null;
  /** Files, events, labels, rows or enrichments, by capability. `null` – not known. */
  count: number | null;
}

export const FILE_CATEGORIES = [
  'fixations',
  'gaze',
  'scene_video',
  'eye_video',
  'eye_state',
  'blinks',
  'worn',
  'motion',
  'events',
  'calibration',
  'metadata',
  'other',
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export const DIAGNOSTIC_REASONS = ['recording_not_in_project', 'recording_unavailable', 'invalid_request'] as const;
export type DiagnosticReason = ScopeFailureReason | (typeof DIAGNOSTIC_REASONS)[number];

export interface DiagnosticsResult {
  /** `partial` – a rate limit or the time budget left some questions unasked. */
  state: 'ok' | 'partial' | ScopeFailureState;
  reason: DiagnosticReason | null;
  items: DiagnosticItem[];
  fileCategories: { category: FileCategory; count: number }[];
  exportFiles: InspectedFile[];
  hasReferenceImage: boolean | null;
  /** `null` – the list was not read. */
  enrichmentIds: string[] | null;
  /** Requests sent to Pupil Cloud, the scope check included. */
  requestCount: number;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export interface DiagnosticsDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  now: () => Date;
  clock?: () => number;
  supabaseTimeoutMs?: number;
  pupilTimeoutMs?: number;
  exportTimeoutMs?: number;
  budgetMs?: number;
  maxExportBytes?: number;
}

const DIAGNOSTIC_TIMEOUT_MS = 10_000;
const EXPORT_TIMEOUT_MS = 30_000;
/** No new request starts after this; the browser waits 90 seconds. */
const DIAGNOSTIC_BUDGET_MS = 45_000;
/** Upper bound of an enrichment export (it covers every recording of the enrichment). */
export const MAX_EXPORT_BYTES = 20 * 1024 * 1024;
const MAX_LISTED_ENRICHMENTS = 100;

export interface DiagnosticsRequest {
  studyId: string;
  recordingId: string;
  enrichmentId: string | null;
  includeExampleEndpoints: boolean;
}

/** The four fields and nothing else. No URL, workspace, project or file name. */
export function parseDiagnosticsRequest(body: unknown): DiagnosticsRequest | null {
  if (!isJsonObject(body)) return null;
  if (Object.keys(body).sort().join() !== 'enrichmentId,includeExampleEndpoints,recordingId,studyId') return null;
  const { studyId, recordingId, enrichmentId, includeExampleEndpoints } = body;
  if (!isUuid(studyId) || !isUuid(recordingId) || typeof includeExampleEndpoints !== 'boolean') return null;
  if (enrichmentId !== null && !isUuid(enrichmentId)) return null;
  return {
    studyId,
    recordingId: recordingId.toLowerCase(),
    enrichmentId: enrichmentId === null ? null : enrichmentId.toLowerCase(),
    includeExampleEndpoints,
  };
}

/**
 * Category of a native recording file, by the names the official library
 * pupil-labs-neon-recording reads. The names themselves are never returned; an
 * unknown name is `other`.
 */
export function categorizeFile(name: string): FileCategory {
  const lower = name.toLowerCase();
  if (/^fixations\b/.test(lower)) return 'fixations';
  if (/^gaze(_|\b)/.test(lower)) return 'gaze';
  if (/^neon scene camera\b.*\.mp4$/.test(lower)) return 'scene_video';
  if (/^neon sensor module\b.*\.mp4$/.test(lower)) return 'eye_video';
  if (/^eye_state\b/.test(lower)) return 'eye_state';
  if (/^blinks\b/.test(lower)) return 'blinks';
  if (/^worn(_|\b)/.test(lower)) return 'worn';
  if (/^(ext)?imu\b/.test(lower)) return 'motion';
  if (/^event\b/.test(lower)) return 'events';
  if (/^calibration\b/.test(lower)) return 'calibration';
  if (/^(info|template|wearer)\.json$/.test(lower)) return 'metadata';
  return 'other';
}

/** The note of an answer that settles nothing. Never "unavailable". */
function inconclusiveNote(
  answer: { kind: 'http_error'; status: number } | { kind: 'timeout' | 'network_error' | 'malformed' | 'not_sent' },
): DiagnosticNote {
  switch (answer.kind) {
    case 'timeout':
      return 'timeout';
    case 'malformed':
      return 'unexpected_answer';
    case 'network_error':
      return 'service_error';
    case 'not_sent':
      return 'not_attempted';
    case 'http_error':
      if (answer.status === 401 || answer.status === 403) return 'access_denied';
      if (answer.status === 404 || answer.status === 405 || answer.status === 410) return 'address_not_found';
      if (answer.status === 429) return 'rate_limited';
      if (answer.status >= 300 && answer.status < 400) return 'redirected';
      return 'service_error';
  }
}

export async function handleDataDiagnostics(request: Request, deps: DiagnosticsDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const clock = deps.clock ?? (() => Date.now());
  const startedAt = clock();
  let requestCount = 0;

  const respond = (
    state: DiagnosticsResult['state'],
    reason: DiagnosticReason | null,
    httpStatus: number,
    extra: Partial<DiagnosticsResult> = {},
  ): Response => {
    const result: DiagnosticsResult = {
      state,
      reason,
      items: [],
      fileCategories: [],
      exportFiles: [],
      hasReferenceImage: null,
      enrichmentIds: null,
      retryAfterSeconds: null,
      ...extra,
      requestCount,
      checkedAt: deps.now().toISOString(),
    };
    return jsonResponse(result, httpStatus);
  };

  try {
    if (request.method !== 'POST') return respond('error', 'invalid_request', 405);
    const accessToken = readBearerToken(request.headers.get('authorization'));
    if (accessToken === null) return respond('unauthorized', 'not_authenticated', 401);
    const parsed = parseDiagnosticsRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);

    // Every request to Pupil Cloud passes here and is counted.
    const pupilFetch: FetchLike = (url, init) => {
      requestCount += 1;
      return deps.fetchFn(url, init);
    };
    const supabaseOrigin = deps.env('SUPABASE_URL') ?? '';
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? DIAGNOSTIC_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: (url, init) =>
        supabaseOrigin !== '' && url.startsWith(supabaseOrigin) ? deps.fetchFn(url, init) : pupilFetch(url, init),
      supabaseTimeoutMs: deps.supabaseTimeoutMs ?? DIAGNOSTIC_TIMEOUT_MS,
      pupilTimeoutMs,
      requireAdmin: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }
    const { settings, project } = opened.scope;
    const { recordingId, enrichmentId, includeExampleEndpoints } = parsed;
    if (!isRecordingInProject(project, recordingId)) return respond('refused', 'recording_not_in_project', 403);

    const detail = await getPupilResource(
      { kind: 'recording', workspaceId: settings.workspaceId, recordingId },
      settings.token,
      pupilFetch,
      pupilTimeoutMs,
    );
    if (detail.kind !== 'ok') {
      if (detail.kind === 'timeout') return respond('error', 'upstream_timeout', 200);
      if (detail.kind === 'http_error' && detail.status === 429) {
        return respond('error', 'rate_limited', 200, { retryAfterSeconds: detail.retryAfterSeconds });
      }
      return respond('error', 'recording_unavailable', 200);
    }
    const checked = checkRecordingDetail(detail.body, recordingId, project, settings.workspaceId);
    if (!checked.ok || !isJsonObject(detail.body)) return respond('refused', 'recording_not_in_project', 403);

    const target: DiagnosticTarget = {
      workspaceId: settings.workspaceId,
      projectId: settings.projectId,
      recordingId,
    };
    let rateLimited = false;
    let outOfTime = false;
    let retryAfterSeconds: number | null = null;
    const budgetMs = deps.budgetMs ?? DIAGNOSTIC_BUDGET_MS;
    const maySend = (): boolean => {
      if (clock() - startedAt >= budgetMs) outOfTime = true;
      return !rateLimited && !outOfTime;
    };
    const noteRateLimit = <T extends { kind: string }>(answer: T): T => {
      const limited = answer as unknown as { kind: string; status?: number; retryAfterSeconds?: number | null };
      if (limited.kind === 'http_error' && limited.status === 429) {
        rateLimited = true;
        retryAfterSeconds = limited.retryAfterSeconds ?? null;
      }
      return answer;
    };
    const askJson = async (endpoint: DiagnosticEndpoint) =>
      maySend()
        ? noteRateLimit(await getDiagnosticJson(target, endpoint, settings.token, pupilFetch, pupilTimeoutMs))
        : ({ kind: 'not_sent' } as const);
    const askBinary = async (
      endpoint: DiagnosticEndpoint,
      read: 'whole' | 'start',
      maxBytes: number,
    ): Promise<BinaryFetchResult | { kind: 'not_sent' }> =>
      maySend()
        ? noteRateLimit(
            await fetchBinary({
              fetchFn: pupilFetch,
              url: diagnosticUrl(target, endpoint),
              token: settings.token,
              timeoutMs: deps.exportTimeoutMs ?? EXPORT_TIMEOUT_MS,
              maxBytes,
              read,
            }),
          )
        : { kind: 'not_sent' };

    const items: DiagnosticItem[] = [];
    const add = (
      capability: DiagnosticCapability,
      evidence: DiagnosticEvidence,
      status: DiagnosticStatus,
      note: DiagnosticNote | null = null,
      count: number | null = null,
    ): void => {
      items.push({ capability, evidence, status, note, count });
    };

    // 1. Gaze estimation of the recording.
    if (detail.body.is_processed === true) add('recording_processing', 'specification', 'available');
    else if (detail.body.is_processed === false) {
      add('recording_processing', 'specification', 'unavailable', 'not_processed');
    } else add('recording_processing', 'specification', 'not_verified', 'processing_unknown');

    // 2. The file manifest: categories and counts only.
    const manifest = await askJson({ kind: 'recording_files' });
    const categories = new Map<FileCategory, number>();
    if (manifest.kind === 'ok' && Array.isArray(manifest.body)) {
      for (const file of manifest.body as unknown[]) {
        const category = isJsonObject(file) && typeof file.name === 'string' ? categorizeFile(file.name) : 'other';
        categories.set(category, (categories.get(category) ?? 0) + 1);
      }
      const total = manifest.body.length;
      add('file_manifest', 'specification', total > 0 ? 'available' : 'unavailable', total > 0 ? null : 'none_defined', total);
    } else {
      add(
        'file_manifest',
        'specification',
        'not_verified',
        manifest.kind === 'ok' ? 'unexpected_answer' : inconclusiveNote(manifest),
      );
    }
    for (const [capability, category] of [
      ['raw_fixations', 'fixations'],
      ['raw_gaze', 'gaze'],
      ['scene_video', 'scene_video'],
    ] as const) {
      const count = categories.get(category) ?? 0;
      if (count > 0) add(capability, 'specification', 'available', 'listed_in_manifest', count);
      // The native list differs from the exported CSV files: absence proves nothing.
      else add(capability, 'specification', 'not_verified', categories.size > 0 ? 'not_in_manifest' : 'manifest_unavailable');
    }

    // 3. Recording events and AOI labels: counts only.
    for (const [capability, kind] of [
      ['recording_events', 'recording_events'],
      ['aoi_labels', 'aoi_labels'],
    ] as const) {
      const answer = await askJson({ kind });
      if (answer.kind === 'ok' && Array.isArray(answer.body)) {
        const total = answer.body.length;
        add(capability, 'specification', total > 0 ? 'available' : 'unavailable', total > 0 ? null : 'none_defined', total);
      } else {
        add(
          capability,
          'specification',
          'not_verified',
          answer.kind === 'ok' ? 'unexpected_answer' : inconclusiveNote(answer),
        );
      }
    }

    // 4. AOI statistics of one enrichment. Their response format is not specified.
    if (enrichmentId === null) add('aoi_statistics', 'specification', 'not_verified', 'enrichment_id_needed');
    else {
      const stats = await askJson({ kind: 'aoi_statistics', enrichmentId });
      if (stats.kind !== 'ok') add('aoi_statistics', 'specification', 'not_verified', inconclusiveNote(stats));
      else {
        const aois = isJsonObject(stats.body) ? stats.body.aois : null;
        const count = Array.isArray(aois) ? aois.length : isJsonObject(aois) ? Object.keys(aois).length : null;
        if (count === null) add('aoi_statistics', 'specification', 'not_verified', 'unexpected_answer');
        else if (count === 0) add('aoi_statistics', 'specification', 'unavailable', 'none_defined', 0);
        else add('aoi_statistics', 'specification', 'available', null, count);
      }
    }
    // The specification has no read-only method that returns AOI shapes.
    add('aoi_geometry', 'specification', 'unsupported', 'no_documented_method');

    // 5. Enrichments: only on an explicit choice, because the addresses come from
    //    official examples and not from the specification.
    let enrichmentIds: string[] | null = null;
    let inspection: ExportInspection | null = null;
    let exportNote: DiagnosticNote | null = null;
    if (!includeExampleEndpoints) {
      add('enrichment_list', 'official_example', 'not_verified', 'examples_not_requested');
      exportNote = 'examples_not_requested';
    } else {
      const list = await askJson({ kind: 'enrichment_list' });
      if (list.kind === 'ok' && Array.isArray(list.body)) {
        const ids = (list.body as unknown[]).flatMap((entry) =>
          isJsonObject(entry) && isUuid(entry.id) ? [entry.id.toLowerCase()] : [],
        );
        enrichmentIds = [...new Set(ids)].slice(0, MAX_LISTED_ENRICHMENTS);
        const total = list.body.length;
        if (total > 0 && ids.length === 0) {
          enrichmentIds = null;
          add('enrichment_list', 'official_example', 'not_verified', 'unexpected_answer');
        } else if (total === 0) add('enrichment_list', 'official_example', 'unavailable', 'none_defined', 0);
        else add('enrichment_list', 'official_example', 'available', null, total);
      } else {
        add(
          'enrichment_list',
          'official_example',
          'not_verified',
          list.kind === 'ok' ? 'unexpected_answer' : inconclusiveNote(list),
        );
      }
      if (enrichmentId === null) exportNote = 'enrichment_id_needed';
      else {
        const archive = await askBinary(
          { kind: 'enrichment_export', enrichmentId },
          'whole',
          deps.maxExportBytes ?? MAX_EXPORT_BYTES,
        );
        if (archive.kind === 'too_large') exportNote = 'too_large';
        else if (archive.kind !== 'ok') exportNote = inconclusiveNote(archive);
        else {
          inspection = await inspectEnrichmentExport(archive.bytes, recordingId);
          if (inspection === null) exportNote = 'unexpected_answer';
        }
      }
    }
    addExportItems(add, inspection, exportNote);

    // 6. The raw time series export: only whether it starts, and last, because the
    //    archive may contain the scene video. The first bytes are discarded.
    const start = await askBinary({ kind: 'timeseries_export' }, 'start', 4);
    if (start.kind === 'ok' && hasZipSignature(start.bytes)) {
      add('timeseries_export', 'specification', 'available', 'archive_not_opened');
    } else {
      add(
        'timeseries_export',
        'specification',
        'not_verified',
        start.kind === 'ok' ? 'unexpected_answer' : start.kind === 'too_large' ? 'too_large' : inconclusiveNote(start),
      );
    }

    const isPartial = rateLimited || outOfTime;
    return respond(isPartial ? 'partial' : 'ok', isPartial ? (rateLimited ? 'rate_limited' : 'upstream_timeout') : null, 200, {
      items: DIAGNOSTIC_CAPABILITIES.flatMap((capability) => items.filter((item) => item.capability === capability)),
      fileCategories: FILE_CATEGORIES.flatMap((category) => {
        const count = categories.get(category);
        return count === undefined ? [] : [{ category, count }];
      }),
      exportFiles: inspection?.files ?? [],
      hasReferenceImage: inspection?.hasReferenceImage ?? null,
      enrichmentIds,
      retryAfterSeconds,
    });
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}

type AddItem = (
  capability: DiagnosticCapability,
  evidence: DiagnosticEvidence,
  status: DiagnosticStatus,
  note?: DiagnosticNote | null,
  count?: number | null,
) => void;

/** The enrichment export and what it contains for the selected recording. */
function addExportItems(add: AddItem, inspection: ExportInspection | null, note: DiagnosticNote | null): void {
  if (inspection === null) {
    // Not requested, or no conclusive answer: the documented way is an export by hand.
    const isUnasked = note === 'examples_not_requested' || note === 'enrichment_id_needed';
    add('enrichment_export', 'official_example', note === 'too_large' ? 'available' : 'not_verified', note);
    for (const capability of ['mapped_fixations', 'aoi_fixations', 'section_timestamps'] as const) {
      add(capability, isUnasked ? 'documentation' : 'official_example', 'manual_export', note);
    }
    return;
  }
  add('enrichment_export', 'official_example', 'available', 'read_from_export', inspection.files.length);
  const fileOf = (kind: InspectedFile['kind']) => inspection.files.find((file) => file.kind === kind);

  const fixations = fileOf('fixations');
  if (fixations?.status !== 'read') {
    add(
      'mapped_fixations',
      'official_example',
      'not_verified',
      fixations?.status === 'too_large' ? 'too_large' : 'unexpected_answer',
    );
  } else if (fixations.coordinates === 'scene_camera_px') {
    add('mapped_fixations', 'official_example', 'unavailable', 'export_not_mapped');
  } else if (fixations.coordinates === null || fixations.mappedRows === null) {
    add('mapped_fixations', 'official_example', 'not_verified', 'columns_not_recognized');
  } else if (fixations.recordingRows === 0) {
    add('mapped_fixations', 'official_example', 'unavailable', 'no_rows_for_recording', 0);
  } else {
    add(
      'mapped_fixations',
      'official_example',
      fixations.mappedRows > 0 ? 'available' : 'unavailable',
      fixations.coordinates === 'surface_normalized' ? 'normalized_coordinates' : 'read_from_export',
      fixations.mappedRows,
    );
  }

  const aoi = fileOf('aoi_fixations');
  if (aoi?.status !== 'read' || aoi.recordingRows === null) {
    add('aoi_fixations', 'official_example', 'not_verified', aoi?.status === 'too_large' ? 'too_large' : 'unexpected_answer');
  } else {
    add(
      'aoi_fixations',
      'official_example',
      aoi.recordingRows > 0 ? 'available' : 'unavailable',
      aoi.recordingRows > 0 ? 'read_from_export' : 'no_rows_for_recording',
      aoi.recordingRows,
    );
  }

  const sections = fileOf('sections');
  const hasTimes = sections?.columns.some((name) => /^section (start|end) .*\[ns\]$/.test(name)) === true;
  if (sections?.status !== 'read') add('section_timestamps', 'official_example', 'not_verified', 'unexpected_answer');
  else if (!hasTimes || sections.recordingRows === null) {
    add('section_timestamps', 'official_example', 'not_verified', 'columns_not_recognized');
  } else {
    add(
      'section_timestamps',
      'official_example',
      sections.recordingRows > 0 ? 'available' : 'unavailable',
      sections.recordingRows > 0 ? 'read_from_export' : 'no_rows_for_recording',
      sections.recordingRows,
    );
  }
}
