// The Pupil Cloud addresses of the research data acquisition (Phase 18D), and nothing
// else. GET only. Kept apart from pupilCloudClient.ts and diagnosticEndpoints.ts so
// that discovery, synchronisation and the connection test cannot reach a file, export
// or enrichment address. Paths are built from validated UUIDs only.
//
// Evidence (docs/pupil-cloud-api.md, section 8):
//   specification     – recording_files, recording_events and the address of
//                       timeseries_export. The value `scene_video` of `exclude` is not
//                       in the specification; it comes from a Pupil Labs example.
//   official_example  – enrichment_list and enrichment_export: published example code
//                       only. Used only while PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED is
//                       exactly `true` (enrichmentImport.ts).

import { fetchJson, type FetchLike, type JsonFetchResult } from './boundedFetch.ts';
import { PUPIL_CLOUD_API_BASE } from './pupilCloudClient.ts';
import { isJsonObject, isUuid } from './validation.ts';

export interface AcquisitionTarget {
  workspaceId: string;
  projectId: string;
}

export type AcquisitionEndpoint =
  | { kind: 'recording_files'; recordingId: string }
  | { kind: 'recording_events'; recordingId: string }
  | { kind: 'timeseries_export'; recordingId: string }
  | { kind: 'enrichment_list' }
  | { kind: 'enrichment_export'; enrichmentId: string };

function pathId(value: string): string {
  if (!isUuid(value)) throw new Error('invalid identifier');
  return value.toLowerCase();
}

/** Builds the URL of an allowed address. Throws for anything but UUIDs. */
export function acquisitionUrl(target: AcquisitionTarget, endpoint: AcquisitionEndpoint): string {
  const workspace = `${PUPIL_CLOUD_API_BASE}/workspaces/${pathId(target.workspaceId)}`;
  const project = `${workspace}/projects/${pathId(target.projectId)}`;
  switch (endpoint.kind) {
    case 'recording_files':
      return `${workspace}/recordings/${pathId(endpoint.recordingId)}/files`;
    case 'recording_events':
      return `${workspace}/recordings/${pathId(endpoint.recordingId)}/events`;
    case 'timeseries_export':
      // One recording per request, without the scene video.
      return `${workspace}/recordings:raw-data-export?ids=${pathId(endpoint.recordingId)}&exclude=scene_video`;
    case 'enrichment_list':
      return `${project}/enrichments/`;
    case 'enrichment_export':
      return `${project}/enrichments/${pathId(endpoint.enrichmentId)}/export`;
  }
}

/** GET of a JSON address; only `result` of the documented envelope is returned. */
export async function getAcquisitionJson(
  target: AcquisitionTarget,
  endpoint: AcquisitionEndpoint,
  token: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const response = await fetchJson(
    fetchFn,
    acquisitionUrl(target, endpoint),
    { 'api-key': token, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind !== 'ok') return response;
  if (!isJsonObject(response.body) || !('result' in response.body)) return { kind: 'malformed' };
  return { kind: 'ok', body: response.body.result };
}
