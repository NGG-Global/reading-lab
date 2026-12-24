// =============================================================================
// Reading Lab – Supabase Edge Function "pupil-data-diagnostics" as a single file
// =============================================================================
// GENERATED FILE – do not edit. Sources:
//   supabase/functions/_shared/boundedFetch.ts
//   supabase/functions/_shared/boundedBinary.ts
//   supabase/functions/_shared/validation.ts
//   supabase/functions/_shared/pupilCloudClient.ts
//   supabase/functions/_shared/diagnosticEndpoints.ts
//   supabase/functions/_shared/fileCategories.ts
//   supabase/functions/_shared/exportInspection.ts
//   supabase/functions/_shared/http.ts
//   supabase/functions/_shared/projectScope.ts
//   supabase/functions/_shared/pupilSettings.ts
//   supabase/functions/_shared/studyAccess.ts
//   supabase/functions/_shared/integrationScope.ts
//   supabase/functions/_shared/recordingScope.ts
//   supabase/functions/_shared/dataDiagnostics.ts
//   supabase/functions/pupil-data-diagnostics/index.ts
// Regenerate with: npm run build:edge-functions
//
// For deployment from the Supabase Dashboard: Edge Functions → Deploy a new
// function → Via Editor, name "pupil-data-diagnostics", replace the editor content with this
// whole file, and keep JWT verification enabled.
// It contains no keys, tokens, project URLs or identifiers: every setting is an
// Edge Function secret. Instructions (Hebrew): docs/pupil-edge-functions-setup.md
// =============================================================================

// ---- supabase/functions/_shared/boundedFetch.ts ------------------------------

// GET requests with a time limit, no redirects and a size limit on the response.
// The result is a classification only: callers never see a raw upstream error.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type JsonFetchResult =
  | { kind: 'ok'; body: unknown }
  | {
      kind: 'http_error';
      status: number;
      retryAfterSeconds: number | null;
      /** Only from `postJson`: the PostgreSQL error code (SQLSTATE) of a Data API error. */
      errorCode?: string | null;
    }
  | { kind: 'timeout' }
  | { kind: 'network_error' }
  | { kind: 'malformed' };

/** Responses larger than this are not read (1 MiB). */
export const MAX_RESPONSE_BYTES = 1_048_576;

/** Upper bound for a reported `Retry-After` value, in seconds. */
const MAX_RETRY_AFTER_SECONDS = 3600;

class ResponseTooLarge extends Error {}


/** Accepts only the delay-seconds form of `Retry-After`. */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\d{1,9}$/.test(value.trim())) return null;
  return Math.min(Number(value.trim()), MAX_RETRY_AFTER_SECONDS);
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is not needed; a failure to cancel changes nothing.
  }
}

export async function readTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ResponseTooLarge();
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Sends one GET request and parses a JSON response of status 200.
 *
 * - `redirect: 'manual'`: a redirect is reported as an HTTP status and never followed,
 *   so the request cannot be moved to another host.
 * - The time limit covers the whole exchange, including reading the body.
 * - Nothing is retried: the caller decides, and the connection test never retries.
 */
export async function fetchJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'network_error' };
    }
    if (response.status !== 200) {
      await discardBody(response);
      return {
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
      };
    }
    let text: string;
    try {
      text = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'malformed' };
    }
    try {
      return { kind: 'ok', body: JSON.parse(text) as unknown };
    } catch {
      return { kind: 'malformed' };
    }
  } finally {
    clearTimeout(timer);
  }
}

// ---- supabase/functions/_shared/boundedBinary.ts -----------------------------

// GET requests for a binary response, bounded in time and size (Phase 18A). The
// bytes stay in the memory of one request; nothing is stored or logged, and a
// redirect is reported and never followed.


export type BinaryFetchResult =
  | { kind: 'ok'; bytes: Uint8Array }
  | { kind: 'too_large' }
  | { kind: 'http_error'; status: number; retryAfterSeconds: number | null }
  | { kind: 'timeout' }
  | { kind: 'network_error' };

interface BinaryRequest {
  fetchFn: FetchLike;
  url: string;
  token: string;
  timeoutMs: number;
  maxBytes: number;
  /**
   * `whole` – the complete response, or `too_large`; `start` – at most the first
   * `maxBytes` bytes, after which the transfer is cancelled.
   */
  read: 'whole' | 'start';
}

export async function fetchBinary(request: BinaryRequest): Promise<BinaryFetchResult> {
  const { fetchFn, url, token, timeoutMs, maxBytes, read } = request;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { 'api-key': token },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return {
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
      };
    }
    const declared = Number(response.headers.get('content-length'));
    if (read === 'whole' && Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return { kind: 'too_large' };
    }
    if (!response.body) return { kind: 'ok', bytes: new Uint8Array(0) };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (received >= maxBytes && (read === 'start' || received > maxBytes)) {
        await reader.cancel().catch(() => undefined);
        if (read === 'whole') return { kind: 'too_large' };
        break;
      }
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { kind: 'ok', bytes: read === 'start' ? bytes.slice(0, maxBytes) : bytes };
  } catch {
    return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

// ---- supabase/functions/_shared/validation.ts --------------------------------

// Small validation helpers shared by the Edge Functions. No I/O.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID string (any letter case). */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** UUIDs are compared case-insensitively; both values must already be valid UUIDs. */
export function sameUuid(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** A plain JSON object (not null, not an array). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---- supabase/functions/_shared/pupilCloudClient.ts --------------------------

// Read-only access to the Pupil Cloud API. The base URL is fixed in code and the
// paths are built from validated UUIDs only; nothing here accepts a URL, a path or
// an identifier from a request.
//
// Source: the official OpenAPI (Swagger 2.0) document of the Pupil Cloud API,
// https://api.cloud.pupil-labs.com/v2/swagger.json (host api.cloud.pupil-labs.com,
// basePath /v2, API key in the `api-key` header). See docs/pupil-cloud-api.md.


export const PUPIL_CLOUD_API_BASE = 'https://api.cloud.pupil-labs.com/v2';

/**
 * The documented GET endpoints the functions use, and nothing else:
 * the workspace and the project (connection test, discovery, synchronisation), and a
 * single recording or wearer of the workspace (discovery, synchronisation – only for
 * recordings the verified project lists). The workspace recordings listing is not
 * among them and cannot be requested.
 */
export type PupilEndpoint =
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'project'; workspaceId: string; projectId: string }
  | { kind: 'recording'; workspaceId: string; recordingId: string }
  | { kind: 'wearer'; workspaceId: string; wearerId: string };

function checkedUuid(value: string, what: string): string {
  if (!isUuid(value)) throw new Error(`invalid ${what} identifier`);
  return value.toLowerCase();
}

/** Builds the URL of an allowed endpoint. Throws for anything but valid UUIDs. */
export function pupilEndpointUrl(endpoint: PupilEndpoint): string {
  const workspace = `${PUPIL_CLOUD_API_BASE}/workspaces/${checkedUuid(endpoint.workspaceId, 'workspace')}`;
  switch (endpoint.kind) {
    case 'workspace':
      return workspace;
    case 'project':
      return `${workspace}/projects/${checkedUuid(endpoint.projectId, 'project')}`;
    case 'recording':
      return `${workspace}/recordings/${checkedUuid(endpoint.recordingId, 'recording')}`;
    case 'wearer':
      return `${workspace}/wearers/${checkedUuid(endpoint.wearerId, 'wearer')}`;
  }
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

// ---- supabase/functions/_shared/diagnosticEndpoints.ts -----------------------

// The Pupil Cloud addresses of the data diagnostic (Phase 18A), and nothing else.
// Kept apart from pupilCloudClient.ts so that no other function can reach a file,
// export or enrichment address. Paths are built from validated UUIDs only.
//
// Two classes of evidence, never mixed (docs/pupil-cloud-api.md, section 7):
//   specification     – the official OpenAPI document, method GET;
//   official_example  – example code published by Pupil Labs, NOT in the
//                       specification; requested only on an explicit choice.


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

// ---- supabase/functions/_shared/fileCategories.ts ----------------------------

// Categories of the native files of a recording, by documented names. Shared by the
// data diagnostic (18A) and the asset check (18D). A file name never leaves the server.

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

// ---- supabase/functions/_shared/exportInspection.ts --------------------------

// Inspection of an enrichment export (a ZIP archive) in memory (Phase 18A).
//
// Only the four documented CSV files are opened. What leaves this module is the
// documented column names that were found, how many other columns there are, and row
// counts for one recording. Cell values, labels, names and file names never do.

export type ExportFileKind = 'fixations' | 'aoi_fixations' | 'aoi_metrics' | 'sections';

/** `reference_image_px` and `surface_normalized` are mapped; `scene_camera_px` is not. */
export type CoordinateSpace = 'reference_image_px' | 'surface_normalized' | 'scene_camera_px';

export interface InspectedFile {
  kind: ExportFileKind;
  status: 'read' | 'too_large' | 'unreadable';
  /** Documented column names in the header row (sections.csv: structural names), in file order. */
  columns: string[];
  /** Other columns; their names are not returned. */
  otherColumnCount: number;
  timeUnits: ('ns' | 'ms')[];
  coordinates: CoordinateSpace | null;
  /** Rows of the selected recording; `null` when they could not be counted. */
  recordingRows: number | null;
  /** Of these, fixations marked as mapped that carry both coordinates. */
  mappedRows: number | null;
}

export interface ExportInspection {
  files: InspectedFile[];
  hasReferenceImage: boolean;
}

/** Upper bound of one CSV file after decompression. */
export const MAX_CSV_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 1000;
const MAX_REPORTED_COLUMNS = 40;

const FILE_KINDS: Record<string, ExportFileKind> = {
  'fixations.csv': 'fixations',
  'aoi_fixations.csv': 'aoi_fixations',
  'aoi_metrics.csv': 'aoi_metrics',
  'sections.csv': 'sections',
};

/** Column names in the Pupil Labs documentation (docs/pupil-cloud-export-formats.md). */
export const DOCUMENTED_COLUMNS: readonly string[] = [
  'section id',
  'recording id',
  'recording name',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation detected in reference image',
  'fixation detected on surface',
  'fixation status',
  'fixation x [px]',
  'fixation y [px]',
  'fixation x [normalized]',
  'fixation y [normalized]',
  'azimuth [deg]',
  'elevation [deg]',
  'label id',
  'aoi label',
  'fixation duration [ms]',
  'average fixation duration [ms]',
  'total fixations',
  'time to first fixation [ms]',
  'total fixation duration [ms]',
];

/**
 * The columns of sections.csv are not documented, so its structural column names are
 * reported too: only when the row is a header (it names the section and the recording)
 * and only names made of letters with an optional unit – never a digit or a value.
 */
const STRUCTURAL_NAME = /^[a-z][a-z ]{0,48}( \[[a-z]{1,12}\])?$/;

interface ArchiveEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** True when the bytes start like a ZIP archive (a local file header). */
export function hasZipSignature(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Entries of the central directory; `null` for anything unusual (encrypted, ZIP64, damaged). */
function listArchiveEntries(bytes: Uint8Array): ArchiveEntry[] | null {
  if (bytes.byteLength < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 65_557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (count > MAX_ARCHIVE_ENTRIES || offset === 0xffffffff) return null;
  const entries: ArchiveEntry[] = [];
  const names = new TextDecoder('utf-8');
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return null;
    if ((view.getUint16(offset + 8, true) & 1) !== 0) return null;
    const nameLength = view.getUint16(offset + 28, true);
    const next = offset + 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end) return null;
    entries.push({
      name: names.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)),
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      localOffset: view.getUint32(offset + 42, true),
    });
    offset = next;
  }
  return entries;
}

/** The content of one entry, or why it was not read. Stops as soon as the limit is passed. */
async function readArchiveEntry(
  bytes: Uint8Array,
  entry: ArchiveEntry,
  maxBytes: number,
): Promise<Uint8Array | 'too_large' | 'unreadable'> {
  if (entry.uncompressedSize > maxBytes) return 'too_large';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.localOffset + 30 > bytes.byteLength || view.getUint32(entry.localOffset, true) !== 0x04034b50) {
    return 'unreadable';
  }
  const start =
    entry.localOffset + 30 + view.getUint16(entry.localOffset + 26, true) + view.getUint16(entry.localOffset + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) return 'unreadable';
  const data = bytes.slice(start, end);
  if (entry.method === 0) return data;
  if (entry.method !== 8) return 'unreadable';
  try {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const output = new Uint8Array(entry.uncompressedSize);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > output.byteLength) {
        await reader.cancel().catch(() => undefined);
        return 'unreadable';
      }
      output.set(value, size);
      size += value.byteLength;
    }
    return size === output.byteLength ? output : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/** Calls `onRow` for each CSV record. Handles quoted cells, CRLF and a byte order mark. */
export function forEachCsvRow(text: string, onRow: (cells: string[]) => void): void {
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0] !== '') onRow(cells);
    cells = [];
    cell = '';
  };
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    const char = text.charAt(at);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text.charAt(at + 1) === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
    at += 1;
  }
  if (cell !== '' || cells.length > 0) endRow();
}

function normalizeColumn(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function inspectCsv(kind: ExportFileKind, text: string, recordingId: string): InspectedFile {
  let header: string[] | null = null;
  let recordingRows = 0;
  let mappedRows = 0;
  let recordingAt = -1;
  let detectedAt = -1;
  let xAt = -1;
  let yAt = -1;
  forEachCsvRow(text, (cells) => {
    if (header === null) {
      header = cells.map(normalizeColumn);
      recordingAt = header.indexOf('recording id');
      detectedAt = header.findIndex((name) => name.startsWith('fixation detected '));
      xAt = header.findIndex((name) => name.startsWith('fixation x ['));
      yAt = header.findIndex((name) => name.startsWith('fixation y ['));
      return;
    }
    if (recordingAt < 0 || (cells[recordingAt] ?? '').trim().toLowerCase() !== recordingId) return;
    recordingRows += 1;
    if (
      (cells[detectedAt] ?? '').trim().toLowerCase() === 'true' &&
      (cells[xAt] ?? '').trim() !== '' &&
      (cells[yAt] ?? '').trim() !== ''
    ) {
      mappedRows += 1;
    }
  });
  const names: string[] = header ?? [];
  const isSectionsHeader = kind === 'sections' && names.includes('section id') && names.includes('recording id');
  const columns = [
    ...new Set(
      names.filter((name) => DOCUMENTED_COLUMNS.includes(name) || (isSectionsHeader && STRUCTURAL_NAME.test(name))),
    ),
  ].slice(0, MAX_REPORTED_COLUMNS);
  const isFixations = kind === 'fixations';
  const coordinates: CoordinateSpace | null = !isFixations
    ? null
    : columns.includes('fixation detected in reference image') && columns.includes('fixation x [px]')
      ? 'reference_image_px'
      : columns.includes('fixation detected on surface') && columns.includes('fixation x [normalized]')
        ? 'surface_normalized'
        : columns.includes('fixation x [px]')
          ? 'scene_camera_px'
          : null;
  return {
    kind,
    status: 'read',
    columns,
    otherColumnCount: names.length - columns.length,
    timeUnits: (['ns', 'ms'] as const).filter((unit) => columns.some((name) => name.endsWith(`[${unit}]`))),
    coordinates,
    // An empty file has no recording column and no rows: zero rows is what was measured.
    recordingRows: recordingAt >= 0 || names.length === 0 ? recordingRows : null,
    mappedRows: isFixations && detectedAt >= 0 && xAt >= 0 && yAt >= 0 && recordingAt >= 0 ? mappedRows : null,
  };
}

/** Inspects an enrichment export; `null` when it is not a readable ZIP archive. */
export async function inspectEnrichmentExport(
  bytes: Uint8Array,
  recordingId: string,
  maxCsvBytes: number = MAX_CSV_BYTES,
): Promise<ExportInspection | null> {
  const entries = listArchiveEntries(bytes);
  if (entries === null) return null;
  const files: InspectedFile[] = [];
  let hasReferenceImage = false;
  for (const entry of entries) {
    const base = (entry.name.split('/').pop() ?? '').toLowerCase();
    if (/^reference_image\.(png|jpe?g)$/.test(base)) hasReferenceImage = true;
    const kind = FILE_KINDS[base];
    // One file of each kind; a second one is not expected and not read.
    if (kind === undefined || files.some((file) => file.kind === kind)) continue;
    const unread: InspectedFile = {
      kind,
      status: 'unreadable',
      columns: [],
      otherColumnCount: 0,
      timeUnits: [],
      coordinates: null,
      recordingRows: null,
      mappedRows: null,
    };
    const content = await readArchiveEntry(bytes, entry, maxCsvBytes);
    if (typeof content === 'string') {
      files.push({ ...unread, status: content });
      continue;
    }
    try {
      files.push(inspectCsv(kind, new TextDecoder('utf-8', { fatal: true }).decode(content), recordingId));
    } catch {
      files.push(unread);
    }
  }
  return { files, hasReferenceImage };
}

// ---- supabase/functions/_shared/http.ts --------------------------------------

// Response helpers for browser-invoked Edge Functions.

/**
 * CORS for `supabase.functions.invoke` from the published site. Authorization is by
 * the bearer token, never by cookies, so the origin is not an authorization factor.
 */
export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '600',
};

export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

export function preflightResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Requests larger than this are rejected without parsing. */
export const MAX_REQUEST_BYTES = 1024;

/**
 * Reads a small JSON request body; `undefined` when it is missing, too large or
 * invalid. The limit is 1 KiB unless a function states a larger one.
 */
export async function readSmallJsonBody(
  request: Request,
  maxBytes: number = MAX_REQUEST_BYTES,
): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return undefined;
  let text: string;
  try {
    text = await request.text();
  } catch {
    return undefined;
  }
  if (text.length === 0 || new TextEncoder().encode(text).byteLength > maxBytes) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// ---- supabase/functions/_shared/projectScope.ts ------------------------------

// Verification of the research scope: the configured workspace and the configured
// Pupil Cloud project. The project is identified by its UUID; its display name is
// compared as well, only as a guard against a UUID of another study's project
// being configured by mistake. A mismatch of either fails closed.


/** The display name of the authorized Pupil Cloud project. Not an identifier. */
export const AUTHORIZED_PROJECT_NAME = 'daniel test';

export type WorkspaceCheck =
  | { ok: true }
  | { ok: false; reason: 'workspace_mismatch' | 'workspace_not_found' | 'malformed_response' };

/** `result` of `GET /workspaces/{workspace_id}` (schema `WorkspaceResponse`). */
export function checkWorkspace(result: unknown, expectedWorkspaceId: string): WorkspaceCheck {
  if (!isJsonObject(result) || !isUuid(result.id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedWorkspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  // A deleted workspace is not a valid scope, whatever else it returns.
  if (result.deleted_at !== undefined && result.deleted_at !== null) {
    return { ok: false, reason: 'workspace_not_found' };
  }
  return { ok: true };
}

export interface VerifiedProject {
  /** Lower-case project UUID. */
  id: string;
  /** Lower-case UUIDs from `recording_ids`; `null` when the field was absent. */
  recordingIds: ReadonlySet<string> | null;
}

export type ProjectCheck =
  | { ok: true; project: VerifiedProject }
  | {
      ok: false;
      reason: 'project_mismatch' | 'project_name_mismatch' | 'project_not_found' | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/projects/{project_id}` (schema
 * `Project`). The schema has no workspace field: membership of the project in the
 * workspace rests on the workspace-scoped path, after the workspace itself was
 * verified. The name must equal `daniel test` exactly – no trimming, no case folding.
 */
export function checkProject(result: unknown, expectedProjectId: string): ProjectCheck {
  if (!isJsonObject(result) || !isUuid(result.id) || typeof result.name !== 'string') {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, expectedProjectId)) return { ok: false, reason: 'project_mismatch' };
  if (result.deleted_by_user_id !== undefined && result.deleted_by_user_id !== null) {
    return { ok: false, reason: 'project_not_found' };
  }
  if (result.name !== AUTHORIZED_PROJECT_NAME) {
    return { ok: false, reason: 'project_name_mismatch' };
  }
  let recordingIds: Set<string> | null = null;
  if (result.recording_ids !== undefined) {
    if (!Array.isArray(result.recording_ids)) return { ok: false, reason: 'malformed_response' };
    recordingIds = new Set();
    for (const id of result.recording_ids as unknown[]) {
      if (!isUuid(id)) return { ok: false, reason: 'malformed_response' };
      recordingIds.add(id.toLowerCase());
    }
  }
  return { ok: true, project: { id: result.id.toLowerCase(), recordingIds } };
}

// ---- supabase/functions/_shared/pupilSettings.ts -----------------------------

// Server-side settings of the Pupil Cloud integration (Supabase Edge Function secrets).
// They are read on the server only; the browser never sends or receives them.


export type EnvReader = (name: string) => string | undefined;

/** The only settings the integration reads. Nothing else selects a workspace or project. */
export const PUPIL_SETTING_NAMES = [
  'PUPIL_INTEGRATION_ENABLED',
  'PUPIL_CLOUD_TOKEN',
  'PUPIL_WORKSPACE_ID',
  'PUPIL_PROJECT_ID',
  'PUPIL_AUTHORIZED_STUDY_ID',
] as const;

export interface PupilSettings {
  token: string;
  workspaceId: string;
  projectId: string;
  authorizedStudyId: string;
}

export type PupilSettingsResult =
  | { ok: true; settings: PupilSettings }
  | { ok: false; reason: 'integration_disabled' | 'missing_configuration' | 'invalid_configuration' };

// Visible ASCII without spaces: safe as an HTTP header value. The token format itself
// is not documented, so only its length and characters are checked.
const TOKEN_PATTERN = /^[\x21-\x7e]{8,4096}$/;

/**
 * Reads and validates the settings. Fails closed: the integration is enabled only by
 * the exact value `true`, and any missing or malformed value stops the check.
 */
export function readPupilSettings(env: EnvReader): PupilSettingsResult {
  if (env('PUPIL_INTEGRATION_ENABLED') !== 'true') {
    return { ok: false, reason: 'integration_disabled' };
  }
  const token = env('PUPIL_CLOUD_TOKEN');
  const workspaceId = env('PUPIL_WORKSPACE_ID');
  const projectId = env('PUPIL_PROJECT_ID');
  const authorizedStudyId = env('PUPIL_AUTHORIZED_STUDY_ID');
  if (!token || !workspaceId || !projectId || !authorizedStudyId) {
    return { ok: false, reason: 'missing_configuration' };
  }
  if (
    !TOKEN_PATTERN.test(token) ||
    !isUuid(workspaceId) ||
    !isUuid(projectId) ||
    !isUuid(authorizedStudyId)
  ) {
    return { ok: false, reason: 'invalid_configuration' };
  }
  return { ok: true, settings: { token, workspaceId, projectId, authorizedStudyId } };
}

// ---- supabase/functions/_shared/studyAccess.ts -------------------------------

// Checks, with the caller's own session, that the caller is an active administrator
// of the requested study. Every request carries the caller's JWT and the project's
// publishable key, so Row Level Security applies exactly as in the browser. No
// service-role or secret key is used: the database decides, not the client.


export interface SupabaseAccessSettings {
  /** Project origin, e.g. https://<project-ref>.supabase.co (provided by the platform). */
  url: string;
  publishableKey: string;
}

/** Roles of an active study membership (study_members.role). */
export type StudyRole = 'admin' | 'researcher' | 'viewer';

/** Classification of a study (studies.data_origin); only `study` may hold real data. */
export type StudyDataOrigin = 'synthetic' | 'imported' | 'study';

export type MembershipFailure =
  | 'not_authenticated'
  | 'not_member'
  | 'not_admin'
  | 'not_writer'
  | 'study_archived'
  | 'membership_check_unavailable';

export type MembershipOutcome =
  | { ok: true; role: StudyRole; dataOrigin: StudyDataOrigin }
  | { ok: false; reason: MembershipFailure };

const HEADER_SAFE = /^[\x21-\x7e]{1,4096}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_JWT_LENGTH = 8192;

function usablePublishableKey(value: unknown): value is string {
  // A secret key must never be used here, even if it was stored by mistake.
  return typeof value === 'string' && HEADER_SAFE.test(value) && !value.startsWith('sb_secret_');
}

/**
 * The project URL and publishable key that the platform provides to every Edge
 * Function: `SUPABASE_PUBLISHABLE_KEYS` (JSON, key `default`), or the single-key
 * fallbacks `SUPABASE_PUBLISHABLE_KEY` and the legacy `SUPABASE_ANON_KEY`.
 */
export function readSupabaseAccessSettings(env: EnvReader): SupabaseAccessSettings | null {
  const rawUrl = env('SUPABASE_URL');
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== '/'
  ) {
    return null;
  }

  let publishableKey: string | null = null;
  const keys = env('SUPABASE_PUBLISHABLE_KEYS');
  if (keys) {
    try {
      const parsed: unknown = JSON.parse(keys);
      if (isJsonObject(parsed) && usablePublishableKey(parsed.default)) {
        publishableKey = parsed.default;
      }
    } catch {
      publishableKey = null;
    }
  }
  if (publishableKey === null) {
    for (const name of ['SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY']) {
      const value = env(name);
      if (usablePublishableKey(value)) {
        publishableKey = value;
        break;
      }
    }
  }
  return publishableKey === null ? null : { url: url.origin, publishableKey };
}

/** The caller's access token from `Authorization: Bearer <jwt>`, or `null`. */
export function readBearerToken(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_JWT_LENGTH || !JWT_PATTERN.test(token)) return null;
  return token;
}

interface StudyAccessRequest {
  settings: SupabaseAccessSettings;
  accessToken: string;
  /** A validated UUID. */
  studyId: string;
  fetchFn: FetchLike;
  timeoutMs: number;
}

const STUDY_ROLES: readonly StudyRole[] = ['admin', 'researcher', 'viewer'];
const DATA_ORIGINS: readonly StudyDataOrigin[] = ['synthetic', 'imported', 'study'];

/**
 * 1. `GET /auth/v1/user` – the session is valid and belongs to a signed-in,
 *    non-anonymous user. Only the user id is read.
 * 2. `study_members` – the caller's own membership in the requested study is active
 *    and its role is one of `allowedRoles`.
 * 3. `studies` – the study is readable and not archived; its data classification is
 *    returned for the caller to decide on.
 */
export async function verifyStudyMembership(
  { settings, accessToken, studyId, fetchFn, timeoutMs }: StudyAccessRequest,
  allowedRoles: readonly StudyRole[],
  refusal: 'not_admin' | 'not_writer',
): Promise<MembershipOutcome> {
  const headers = {
    apikey: settings.publishableKey,
    authorization: `Bearer ${accessToken}`,
    accept: 'application/json',
  };
  const unavailable: MembershipOutcome = { ok: false, reason: 'membership_check_unavailable' };
  const notAuthenticated: MembershipOutcome = { ok: false, reason: 'not_authenticated' };
  const notMember: MembershipOutcome = { ok: false, reason: 'not_member' };

  const user = await fetchJson(fetchFn, `${settings.url}/auth/v1/user`, headers, timeoutMs);
  if (user.kind === 'http_error' && (user.status === 401 || user.status === 403)) {
    return notAuthenticated;
  }
  if (user.kind !== 'ok' || !isJsonObject(user.body) || !isUuid(user.body.id)) return unavailable;
  if (user.body.is_anonymous === true) return notAuthenticated;
  const userId = user.body.id;

  const members = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/study_members?select=role,status&study_id=eq.${studyId}&user_id=eq.${userId}`,
    headers,
    timeoutMs,
  );
  if (members.kind === 'http_error' && members.status === 401) return notAuthenticated;
  if (members.kind !== 'ok' || !Array.isArray(members.body)) return unavailable;
  if (members.body.length === 0) return notMember;
  const [membership] = members.body as unknown[];
  if (members.body.length > 1 || !isJsonObject(membership)) return unavailable;
  if (membership.status !== 'active') return notMember;
  const role = STUDY_ROLES.find((candidate) => candidate === membership.role);
  if (role === undefined) return unavailable;
  if (!allowedRoles.includes(role)) return { ok: false, reason: refusal };

  const studies = await fetchJson(
    fetchFn,
    `${settings.url}/rest/v1/studies?select=id,archived_at,data_origin&id=eq.${studyId}`,
    headers,
    timeoutMs,
  );
  if (studies.kind === 'http_error' && studies.status === 401) return notAuthenticated;
  if (studies.kind !== 'ok' || !Array.isArray(studies.body)) return unavailable;
  if (studies.body.length === 0) return notMember;
  const [study] = studies.body as unknown[];
  if (studies.body.length > 1 || !isJsonObject(study) || !isUuid(study.id)) return unavailable;
  if (!sameUuid(study.id, studyId)) return unavailable;
  if (study.archived_at !== null) return { ok: false, reason: 'study_archived' };
  const dataOrigin = DATA_ORIGINS.find((candidate) => candidate === study.data_origin);
  if (dataOrigin === undefined) return unavailable;
  return { ok: true, role, dataOrigin };
}

/** The connection test: active administrators only. */
export function verifyStudyAdmin(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin'], 'not_admin');
}

/** Discovery and synchronisation: members who may change the study's data. */
export function verifyStudyWriter(request: StudyAccessRequest): Promise<MembershipOutcome> {
  return verifyStudyMembership(request, ['admin', 'researcher'], 'not_writer');
}

// ---- supabase/functions/_shared/integrationScope.ts --------------------------

// The checks every Phase 10A request passes before Pupil Cloud is asked for any
// recording: the caller's session, an active admin or researcher membership of a
// non-archived study (read under Row Level Security with the caller's JWT), the
// server-side settings, the configured study, and the configured project read
// through the workspace-scoped path. Shared by discovery and synchronisation.


/**
 * Overall outcome of a refused scope check: the states of the connection test, and
 * `refused` for a study whose data classification does not allow the action.
 */
export type ScopeFailureState =
  | 'unauthorized'
  | 'not_configured'
  | 'project_not_verified'
  | 'refused'
  | 'error';

export const SCOPE_FAILURE_REASONS = [
  'integration_disabled',
  'missing_configuration',
  'invalid_configuration',
  'not_authenticated',
  'not_member',
  'not_writer',
  'not_admin',
  'study_archived',
  'wrong_study',
  'token_rejected',
  'project_forbidden',
  'project_not_found',
  'project_mismatch',
  'project_name_mismatch',
  'membership_unverifiable',
  'project_too_large',
  'upstream_timeout',
  'rate_limited',
  'upstream_unavailable',
  'malformed_response',
  'membership_check_unavailable',
  'synthetic_study',
  'study_not_authorized',
] as const;
export type ScopeFailureReason = (typeof SCOPE_FAILURE_REASONS)[number];

export interface ScopeFailure {
  state: ScopeFailureState;
  reason: ScopeFailureReason;
  httpStatus: number;
  retryAfterSeconds: number | null;
}

export interface IntegrationScope {
  settings: PupilSettings;
  supabase: SupabaseAccessSettings;
  dataOrigin: StudyDataOrigin;
  project: VerifiedProject;
  /** The project's recording identifiers, lower case, sorted, once each. */
  recordingIds: string[];
}

export interface ScopeDependencies {
  env: EnvReader;
  fetchFn: FetchLike;
  supabaseTimeoutMs: number;
  pupilTimeoutMs: number;
  /**
   * Synchronisation only: the study must be classified as real research data
   * (`study`). Checked before any request to Pupil Cloud.
   */
  requireResearchData?: boolean;
  /** Diagnostics only (Phase 18A): administrators, not every member who may write. */
  requireAdmin?: boolean;
}

/** More recordings than this in one project are refused instead of being read in part. */
export const MAX_PROJECT_RECORDINGS = 2000;

function scopeFailure(
  state: ScopeFailureState,
  reason: ScopeFailureReason,
  httpStatus = 200,
  retryAfterSeconds: number | null = null,
): { ok: false; failure: ScopeFailure } {
  return { ok: false, failure: { state, reason, httpStatus, retryAfterSeconds } };
}

/**
 * Runs the checks in order; each runs only after the previous one passed.
 * Configuration problems are reported only to verified members who may write
 * (administrators only, when `requireAdmin` is set).
 */
export async function openIntegrationScope(
  accessToken: string,
  studyId: string,
  deps: ScopeDependencies,
): Promise<{ ok: true; scope: IntegrationScope } | { ok: false; failure: ScopeFailure }> {
  const supabase = readSupabaseAccessSettings(deps.env);
  if (supabase === null) return scopeFailure('error', 'membership_check_unavailable', 503);

  const verifyMember = deps.requireAdmin === true ? verifyStudyAdmin : verifyStudyWriter;
  const membership = await verifyMember({
    settings: supabase,
    accessToken,
    studyId,
    fetchFn: deps.fetchFn,
    timeoutMs: deps.supabaseTimeoutMs,
  });
  if (!membership.ok) {
    switch (membership.reason) {
      case 'not_authenticated':
        return scopeFailure('unauthorized', 'not_authenticated', 401);
      case 'membership_check_unavailable':
        return scopeFailure('error', 'membership_check_unavailable', 503);
      case 'not_admin':
        return scopeFailure('unauthorized', deps.requireAdmin === true ? 'not_admin' : 'not_writer', 403);
      default:
        return scopeFailure('unauthorized', membership.reason, 403);
    }
  }

  const configured = readPupilSettings(deps.env);
  if (!configured.ok) return scopeFailure('not_configured', configured.reason);
  const { settings } = configured;
  if (!sameUuid(studyId, settings.authorizedStudyId)) return scopeFailure('unauthorized', 'wrong_study', 403);
  if (deps.requireResearchData === true && membership.dataOrigin !== 'study') {
    return scopeFailure(
      'refused',
      membership.dataOrigin === 'synthetic' ? 'synthetic_study' : 'study_not_authorized',
      403,
    );
  }

  // The research scope: the configured project, read through the workspace path.
  const project = await getPupilResource(
    { kind: 'project', workspaceId: settings.workspaceId, projectId: settings.projectId },
    settings.token,
    deps.fetchFn,
    deps.pupilTimeoutMs,
  );
  if (project.kind !== 'ok') {
    if (project.kind === 'http_error') {
      if (project.status === 401) return scopeFailure('unauthorized', 'token_rejected');
      if (project.status === 403) return scopeFailure('unauthorized', 'project_forbidden');
      if (project.status === 404 || project.status === 410) {
        return scopeFailure('project_not_verified', 'project_not_found');
      }
      if (project.status === 429) {
        return scopeFailure('error', 'rate_limited', 200, project.retryAfterSeconds);
      }
      return scopeFailure('error', 'upstream_unavailable');
    }
    if (project.kind === 'timeout') return scopeFailure('error', 'upstream_timeout');
    return scopeFailure('error', project.kind === 'malformed' ? 'malformed_response' : 'upstream_unavailable');
  }
  const checked = checkProject(project.body, settings.projectId);
  if (!checked.ok) {
    return checked.reason === 'malformed_response'
      ? scopeFailure('error', 'malformed_response')
      : scopeFailure('project_not_verified', checked.reason);
  }
  if (checked.project.recordingIds === null) {
    // Without the project's list nothing can be shown to belong to the project.
    return scopeFailure('project_not_verified', 'membership_unverifiable');
  }
  if (checked.project.recordingIds.size > MAX_PROJECT_RECORDINGS) {
    return scopeFailure('error', 'project_too_large');
  }
  return {
    ok: true,
    scope: {
      settings,
      supabase,
      dataOrigin: membership.dataOrigin,
      project: checked.project,
      recordingIds: [...checked.project.recordingIds].sort(),
    },
  };
}

// ---- supabase/functions/_shared/recordingScope.ts ----------------------------

// Recording membership in the authorized project (Phase 10A discovery and
// synchronisation). A recording is processed only if (1) the verified project lists
// it, and (2) its own metadata names the same recording and the configured
// workspace. Anything else fails closed.


/** Gate before any request for a single recording. */
export function isRecordingInProject(project: VerifiedProject, recordingId: string): boolean {
  return (
    project.recordingIds !== null &&
    isUuid(recordingId) &&
    project.recordingIds.has(recordingId.toLowerCase())
  );
}

export type RecordingDetailCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'recording_not_in_project'
        | 'recording_mismatch'
        | 'workspace_mismatch'
        | 'malformed_response';
    };

/**
 * `result` of `GET /workspaces/{workspace_id}/recordings/{recording_id}` (schema
 * `RecordingWithFilesResponse`), checked again after the request: the same id, the
 * configured workspace, and still a member of the verified project.
 */
export function checkRecordingDetail(
  result: unknown,
  requestedId: string,
  project: VerifiedProject,
  workspaceId: string,
): RecordingDetailCheck {
  if (!isRecordingInProject(project, requestedId)) {
    return { ok: false, reason: 'recording_not_in_project' };
  }
  if (!isJsonObject(result) || !isUuid(result.id) || !isUuid(result.workspace_id)) {
    return { ok: false, reason: 'malformed_response' };
  }
  if (!sameUuid(result.id, requestedId)) return { ok: false, reason: 'recording_mismatch' };
  if (!sameUuid(result.workspace_id, workspaceId)) return { ok: false, reason: 'workspace_mismatch' };
  return { ok: true };
}

// ---- supabase/functions/_shared/dataDiagnostics.ts ---------------------------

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

// ---- supabase/functions/pupil-data-diagnostics/index.ts ----------------------

// Supabase Edge Function: pupil-data-diagnostics
//
// Reports, for one recording an administrator selected, which eye tracking data the
// Pupil Cloud API actually offers: file categories, exports, enrichment results,
// recognised column headers and row counts. Reads the authorized project only
// ("daniel test"), with GET requests only; returns fixed codes, counts and
// documented column names – never gaze rows, media, names, URLs or upstream
// responses – and saves nothing. JWT verification stays enabled
// (supabase/config.toml). Setup (Hebrew): docs/phase-18a-deployment.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-data-diagnostics.ts (npm run build:edge-functions).


Deno.serve((request: Request) =>
  handleDataDiagnostics(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
