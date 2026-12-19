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
