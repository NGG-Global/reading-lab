// Read-only access to the Pupil Cloud API. The base URL is fixed in code and the
// paths are built from validated UUIDs only; nothing here accepts a URL, a path or
// an identifier from a request.
//
// Source: the official OpenAPI (Swagger 2.0) document of the Pupil Cloud API,
// https://api.cloud.pupil-labs.com/v2/swagger.json (host api.cloud.pupil-labs.com,
// basePath /v2, API key in the `api-key` header). See docs/pupil-cloud-api.md.

import { fetchJson, type FetchLike, type JsonFetchResult } from './boundedFetch.ts';
import { isJsonObject, isUuid } from './validation.ts';

export const PUPIL_CLOUD_API_BASE = 'https://api.cloud.pupil-labs.com/v2';

/** The two documented GET endpoints the connection test uses, and nothing else. */
export type PupilEndpoint =
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'project'; workspaceId: string; projectId: string };

/** Builds the URL of an allowed endpoint. Throws for anything but valid UUIDs. */
export function pupilEndpointUrl(endpoint: PupilEndpoint): string {
  if (!isUuid(endpoint.workspaceId)) throw new Error('invalid workspace identifier');
  const workspace = `/workspaces/${endpoint.workspaceId.toLowerCase()}`;
  if (endpoint.kind === 'workspace') return PUPIL_CLOUD_API_BASE + workspace;
  if (!isUuid(endpoint.projectId)) throw new Error('invalid project identifier');
  return `${PUPIL_CLOUD_API_BASE}${workspace}/projects/${endpoint.projectId.toLowerCase()}`;
}

/**
 * GET of an allowed endpoint. A successful response is the documented envelope
 * `{ code, result, status }`; only `result` is returned, and only to the caller in
 * this module graph – never to the browser.
 */
export async function getPupilResource(
  endpoint: PupilEndpoint,
  token: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const response = await fetchJson(
    fetchFn,
    pupilEndpointUrl(endpoint),
    { 'api-key': token, accept: 'application/json' },
    timeoutMs,
  );
  if (response.kind !== 'ok') return response;
  if (!isJsonObject(response.body) || !('result' in response.body)) return { kind: 'malformed' };
  return { kind: 'ok', body: response.body.result };
}
