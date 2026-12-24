// A GET request whose ZIP answer is passed on as a stream (Phase 18D), bounded in time
// and size. The archive is never collected, opened or stored on the server: an Edge
// Function has 256 MB of memory and 2 seconds of CPU time (Supabase documentation,
// "Limits" of Edge Functions, read on 23 December 2026).
//
// - Nothing is passed on before the status is 200 and the first bytes are those of a ZIP
//   archive, so an upstream error text or page never reaches the browser.
// - A redirect is reported and never followed.
// - When the reader goes away, or a limit is reached, the upstream transfer is
//   cancelled. A transfer that was cut off has no ZIP directory at its end, so the
//   browser cannot mistake it for a complete archive.

import { parseRetryAfter, type FetchLike } from './boundedFetch.ts';

export type StreamResult =
  | { kind: 'ok'; body: ReadableStream<Uint8Array>; declaredBytes: number | null }
  | { kind: 'too_large' }
  | { kind: 'not_an_archive' }
  | { kind: 'http_error'; status: number; retryAfterSeconds: number | null }
  | { kind: 'timeout' }
  | { kind: 'cancelled' }
  | { kind: 'network_error' };

interface StreamRequest {
  fetchFn: FetchLike;
  url: string;
  token: string;
  /** Until the first bytes arrive. */
  openTimeoutMs: number;
  /** The whole transfer, the opening included. */
  totalTimeoutMs: number;
  maxBytes: number;
  /** The browser's own request; its abort stops the upstream transfer. */
  signal: AbortSignal | null;
}

function isZipStart(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

export async function openArchiveStream(request: StreamRequest): Promise<StreamResult> {
  const { fetchFn, url, token, openTimeoutMs, totalTimeoutMs, maxBytes, signal } = request;
  const controller = new AbortController();
  let timedOut = false;
  const expire = (): void => {
    timedOut = true;
    controller.abort();
  };
  const leave = (): void => {
    controller.abort();
  };
  const openTimer = setTimeout(expire, openTimeoutMs);
  const totalTimer = setTimeout(expire, totalTimeoutMs);
  signal?.addEventListener('abort', leave);
  const release = (): void => {
    clearTimeout(openTimer);
    clearTimeout(totalTimer);
    signal?.removeEventListener('abort', leave);
  };
  const stop = (result: StreamResult): StreamResult => {
    release();
    controller.abort();
    return result;
  };

  try {
    if (signal?.aborted === true) return stop({ kind: 'cancelled' });
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { 'api-key': token },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return stop({
        kind: 'http_error',
        status: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
      });
    }
    const header = response.headers.get('content-length');
    const declaredBytes = header !== null && /^\d{1,15}$/.test(header) ? Number(header) : null;
    if (declaredBytes !== null && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return stop({ kind: 'too_large' });
    }
    if (!response.body) return stop({ kind: 'not_an_archive' });

    const reader = response.body.getReader();
    // The first four bytes decide whether anything is passed on.
    const waiting: Uint8Array[] = [];
    let received = 0;
    while (received < 4) {
      const { done, value } = await reader.read();
      if (done) return stop({ kind: 'not_an_archive' });
      waiting.push(value);
      received += value.byteLength;
    }
    const start = new Uint8Array(4);
    let offset = 0;
    for (const chunk of waiting) {
      const part = chunk.subarray(0, 4 - offset);
      start.set(part, offset);
      offset += part.byteLength;
      if (offset === 4) break;
    }
    if (!isZipStart(start)) {
      await reader.cancel().catch(() => undefined);
      return stop({ kind: 'not_an_archive' });
    }
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return stop({ kind: 'too_large' });
    }
    clearTimeout(openTimer);

    const body = new ReadableStream<Uint8Array>({
      async pull(output) {
        const first = waiting.shift();
        if (first !== undefined) {
          output.enqueue(first);
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            release();
            output.close();
            return;
          }
          received += value.byteLength;
          if (received > maxBytes) throw new Error('limit');
          output.enqueue(value);
        } catch {
          // No detail is passed on; the browser sees an interrupted transfer.
          release();
          controller.abort();
          output.error(new Error('transfer interrupted'));
        }
      },
      cancel() {
        release();
        controller.abort();
      },
    });
    return { kind: 'ok', body, declaredBytes };
  } catch {
    const wasCancelled = signal?.aborted === true;
    release();
    if (timedOut) return { kind: 'timeout' };
    return { kind: wasCancelled ? 'cancelled' : 'network_error' };
  }
}
