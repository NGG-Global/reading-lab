// GET requests for a binary response, bounded in time and size (Phase 18A). The
// bytes stay in the memory of one request; nothing is stored or logged, and a
// redirect is reported and never followed.

import { parseRetryAfter, type FetchLike } from './boundedFetch.ts';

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
