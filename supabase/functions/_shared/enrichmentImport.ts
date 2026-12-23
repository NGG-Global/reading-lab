// Enrichments of the authorized project (Phase 18D): a list, and the export of one
// enrichment as a stream. EXPERIMENTAL: both addresses come from example code that
// Pupil Labs publishes, not from the specification. They are used only while an
// administrator keeps PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED at `true`; the manual export
// stays the supported way. Nothing is created, changed or deleted in Pupil Cloud.
//
// An export covers every recording of the enrichment. It is requested through the path
// of the configured workspace and project only, and the browser stores a file only when
// every recording in it belongs to the study.

import {
  ARCHIVE_OPEN_TIMEOUT_MS,
  ARCHIVE_TOTAL_TIMEOUT_MS,
  archiveResponse,
  checkStorageSwitch,
  JSON_TIMEOUT_MS,
  MAX_ARCHIVE_BYTES,
  streamFailure,
  type AcquisitionDependencies,
  type AcquisitionReason,
} from './acquisitionAccess.ts';
import { acquisitionUrl, getAcquisitionJson } from './acquisitionEndpoints.ts';
import { openArchiveStream } from './boundedStream.ts';
import { isEnrichmentAccessEnabled } from './enrichmentSwitch.ts';
import { jsonResponse, preflightResponse, readSmallJsonBody } from './http.ts';
import { openIntegrationScope, type ScopeFailureState } from './integrationScope.ts';
import { readBearerToken } from './studyAccess.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const MAX_LISTED_ENRICHMENTS = 200;
const MAX_NAME_LENGTH = 120;

export interface ListedEnrichment {
  enrichmentId: string;
  /** As entered in Pupil Cloud, for the screen only. `null` – not reported. */
  name: string | null;
  /**
   * Values the answer happened to carry under `kind`/`type` and `status`. The fields are
   * not documented; `null` means not reported, never "none".
   */
  reportedType: string | null;
  reportedStatus: string | null;
}

export interface EnrichmentListResult {
  state: 'ok' | ScopeFailureState;
  reason: AcquisitionReason | null;
  /** `null` – the list was not read. */
  enrichments: ListedEnrichment[] | null;
  /** All enrichments of the project, including those beyond the limit. */
  total: number | null;
  retryAfterSeconds: number | null;
  checkedAt: string;
}

export type EnrichmentRequest =
  | { studyId: string; action: 'list' }
  | { studyId: string; action: 'export'; enrichmentId: string };

export function parseEnrichmentRequest(body: unknown): EnrichmentRequest | null {
  if (!isJsonObject(body) || !isUuid(body.studyId)) return null;
  const keys = Object.keys(body).sort().join();
  if (body.action === 'list' && keys === 'action,studyId') return { studyId: body.studyId, action: 'list' };
  if (body.action === 'export' && keys === 'action,enrichmentId,studyId' && isUuid(body.enrichmentId)) {
    return { studyId: body.studyId, action: 'export', enrichmentId: body.enrichmentId.toLowerCase() };
  }
  return null;
}

function token(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_ -]{0,39}$/.test(value) ? value : null;
}

function displayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = [...value.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, MAX_NAME_LENGTH).join('');
  return clean === '' ? null : clean;
}

function readEnrichment(value: unknown): ListedEnrichment | null {
  if (!isJsonObject(value) || !isUuid(value.id)) return null;
  return {
    enrichmentId: value.id.toLowerCase(),
    name: displayName(value.name),
    reportedType: token(value.kind) ?? token(value.type),
    reportedStatus: token(value.status),
  };
}

export async function handleEnrichmentImport(request: Request, deps: AcquisitionDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return preflightResponse();
  const respond = (
    state: EnrichmentListResult['state'],
    reason: AcquisitionReason | null,
    httpStatus = 200,
    extra: Partial<EnrichmentListResult> = {},
  ): Response => {
    const result: EnrichmentListResult = {
      state,
      reason,
      enrichments: null,
      total: null,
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
    const parsed = parseEnrichmentRequest(await readSmallJsonBody(request));
    if (parsed === null) return respond('error', 'invalid_request', 400);
    const supabaseTimeoutMs = deps.supabaseTimeoutMs ?? JSON_TIMEOUT_MS;
    const pupilTimeoutMs = deps.pupilTimeoutMs ?? JSON_TIMEOUT_MS;
    const opened = await openIntegrationScope(accessToken, parsed.studyId, {
      env: deps.env,
      fetchFn: deps.fetchFn,
      supabaseTimeoutMs,
      pupilTimeoutMs,
      requireResearchData: true,
    });
    if (!opened.ok) {
      const { state, reason, httpStatus, retryAfterSeconds } = opened.failure;
      return respond(state, reason, httpStatus, { retryAfterSeconds });
    }
    // After the membership checks, so that only members learn the setting.
    if (!isEnrichmentAccessEnabled(deps.env)) return respond('not_configured', 'experimental_disabled');
    const { settings, supabase } = opened.scope;

    if (parsed.action === 'list') {
      const list = await getAcquisitionJson(settings, { kind: 'enrichment_list' }, settings.token, deps.fetchFn, pupilTimeoutMs);
      if (list.kind === 'malformed' || (list.kind === 'ok' && !Array.isArray(list.body))) {
        return respond('error', 'unexpected_answer');
      }
      if (list.kind !== 'ok') {
        const { reason, retryAfterSeconds } = streamFailure(list);
        return respond('error', reason, 200, { retryAfterSeconds });
      }
      const entries = list.body as unknown[];
      const read = entries.map(readEnrichment).filter((entry) => entry !== null);
      if (read.length !== entries.length) return respond('error', 'unexpected_answer');
      return respond('ok', null, 200, { enrichments: read.slice(0, MAX_LISTED_ENRICHMENTS), total: read.length });
    }

    const refusal = await checkStorageSwitch(
      { supabase, accessToken, studyId: parsed.studyId, fetchFn: deps.fetchFn, timeoutMs: supabaseTimeoutMs },
      'enrichments',
    );
    if (refusal !== null) {
      return refusal === 'study_data_unavailable' ? respond('error', refusal, 503) : respond('refused', refusal, 403);
    }
    const archive = await openArchiveStream({
      fetchFn: deps.fetchFn,
      url: acquisitionUrl(settings, { kind: 'enrichment_export', enrichmentId: parsed.enrichmentId }),
      token: settings.token,
      openTimeoutMs: deps.openTimeoutMs ?? ARCHIVE_OPEN_TIMEOUT_MS,
      totalTimeoutMs: deps.totalTimeoutMs ?? ARCHIVE_TOTAL_TIMEOUT_MS,
      maxBytes: deps.maxArchiveBytes ?? MAX_ARCHIVE_BYTES,
      signal: request.signal,
    });
    if (archive.kind !== 'ok') {
      const { reason, retryAfterSeconds } = streamFailure(archive);
      return respond('error', reason, 200, { retryAfterSeconds });
    }
    return archiveResponse(archive.body, archive.declaredBytes);
  } catch {
    // No detail leaves the function, and nothing is logged.
    return respond('error', 'upstream_unavailable', 500);
  }
}
