// The one write request of the integration: the Data API call of
// public.save_study_changes, made by the synchronisation with the caller's JWT.
// Part of the synchronisation function only; discovery and the connection test
// contain no write request.

import {
  MAX_RESPONSE_BYTES,
  parseRetryAfter,
  readTextWithLimit,
  type FetchLike,
  type JsonFetchResult,
} from './boundedFetch.ts';

/** A SQLSTATE: five digits or capital letters (e.g. 23505, RLC01). Nothing else is kept. */
const SQLSTATE = /^[0-9A-Z]{5}$/;

/** Reads only the `code` field of a Data API error body; the message is never kept. */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readTextWithLimit(response, 16_384));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const code = (parsed as Record<string, unknown>).code;
      return typeof code === 'string' && SQLSTATE.test(code) ? code : null;
    }
  } catch {
    // An unreadable error body is reported without a code.
  }
  return null;
}

/**
 * Sends one POST request with a JSON body (the Data API `rpc` call of the
 * synchronisation). Same limits as `fetchJson`: a time limit for the whole exchange,
 * no redirects, a response size limit, and no retry. A 2xx status is success; the body
 * of 204 is empty. For an error status, only the SQLSTATE in `code` is returned.
 */
export async function postJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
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
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'network_error' };
    }
    if (response.status < 200 || response.status > 299) {
      const errorCode = await readErrorCode(response);
      return {
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
        errorCode,
      };
    }
    let text: string;
    try {
      text = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
    } catch {
      return controller.signal.aborted ? { kind: 'timeout' } : { kind: 'malformed' };
    }
    if (text.trim() === '') return { kind: 'ok', body: null };
    try {
      return { kind: 'ok', body: JSON.parse(text) as unknown };
    } catch {
      return { kind: 'malformed' };
    }
  } finally {
    clearTimeout(timer);
  }
}
