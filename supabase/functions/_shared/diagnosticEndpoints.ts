// The Pupil Cloud addresses of the data diagnostic (Phase 18A), and nothing else.
// Kept apart from pupilCloudClient.ts so that no other function can reach a file,
// export or enrichment address. Paths are built from validated UUIDs only.
//
// Two classes of evidence, never mixed (docs/pupil-cloud-api.md, section 7):
//   specification     – the official OpenAPI document, method GET;
//   official_example  – example code published by Pupil Labs, NOT in the
//                       specification; requested only on an explicit choice.

import { fetchJson, type FetchLike, type JsonFetchResult } from './boundedFetch.ts';
import { PUPIL_CLOUD_API_BASE } from './pupilCloudClient.ts';
import { isJsonObject, isUuid } from './validation.ts';

export interface DiagnosticTarget {
  workspaceId: string;
  projectId: string;
  recordingId: string;
}

export type DiagnosticEndpoint =
  | { kind: 'recording_files' }
  | { kind: 'recording_events' }
  | { kind: 'aoi_labels' }
  | { kind: 'timeseries_export' }
  | { kind: 'aoi_statistics'; enrichmentId: string }
  | { kind: 'enrichment_list' }
  | { kind: 'enrichment_export'; enrichmentId: string };

function pathId(value: string): string {
  if (!isUuid(value)) throw new Error('invalid identifier');
  return value.toLowerCase();
}

/** Builds the URL of an allowed diagnostic address. Throws for anything but UUIDs. */
export function diagnosticUrl(target: DiagnosticTarget, endpoint: DiagnosticEndpoint): string {
  const workspace = `${PUPIL_CLOUD_API_BASE}/workspaces/${pathId(target.workspaceId)}`;
  const project = `${workspace}/projects/${pathId(target.projectId)}`;
  const recordingId = pathId(target.recordingId);
  switch (endpoint.kind) {
    case 'recording_files':
      return `${workspace}/recordings/${recordingId}/files`;
    case 'recording_events':
      return `${workspace}/recordings/${recordingId}/events`;
    case 'aoi_labels':
      return `${project}/aoi_labels/`;
    case 'timeseries_export':
      return `${workspace}/recordings:raw-data-export?ids=${recordingId}`;
    case 'aoi_statistics':
      return `${project}/enrichments/${pathId(endpoint.enrichmentId)}/aois:stats?rids=${recordingId}`;
    case 'enrichment_list':
      return `${project}/enrichments/`;
    case 'enrichment_export':
      return `${project}/enrichments/${pathId(endpoint.enrichmentId)}/export`;
  }
}

/** GET of a JSON address; only `result` of the documented envelope is returned. */
export async function getDiagnosticJson(
  target: DiagnosticTarget,
  endpoint: DiagnosticEndpoint,
  token: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const response = await fetchJson(
    fetchFn,
    diagnosticUrl(target, endpoint),
    { 'api-key': token, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind !== 'ok') return response;
  if (!isJsonObject(response.body) || !('result' in response.body)) return { kind: 'malformed' };
  return { kind: 'ok', body: response.body.result };
}
