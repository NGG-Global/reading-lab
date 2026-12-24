import type { EdgeFunctionResponse } from './pupilConnectionResponse';
import type { ArchiveOptions } from './PupilCloudGateway';

/** תוצאת ההורדה של ארכיון. `response` – השירות סירב והשיב ב-JSON. */
export type ArchiveTransfer =
  | { kind: 'archive'; bytes: Uint8Array }
  | { kind: 'interrupted' }
  | { kind: 'too_large' }
  | EdgeFunctionResponse;

export type ArchiveInvoker = (
  name: string,
  body: Readonly<Record<string, unknown>>,
  options: ArchiveOptions & { maxBytes: number },
) => Promise<ArchiveTransfer>;

/** ארוך מעט ממגבלת הזמן של הפונקציה (140 שניות). */
const ARCHIVE_TIMEOUT_MS = 160_000;

/** הארכיון שהפונקציה מעבירה, לזיכרון. הורדה שנקטעה אינה מוחזרת כקובץ. */
export async function readArchiveResponse(
  response: Response,
  { onProgress, maxBytes }: ArchiveOptions & { maxBytes: number },
): Promise<ArchiveTransfer> {
  const type = response.headers.get('content-type') ?? '';
  if (response.status !== 200 || !type.startsWith('application/zip') || response.body === null) {
    const body: unknown = await response.json().catch(() => null);
    return { kind: 'response', status: response.status, body };
  }
  const declared = Number(response.headers.get('x-archive-bytes') ?? '');
  const total = Number.isSafeInteger(declared) && declared > 0 ? declared : null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  onProgress?.({ received, total });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { kind: 'too_large' };
      }
      chunks.push(value);
      onProgress?.({ received, total });
    }
  } catch {
    return { kind: 'interrupted' };
  }
  if (received === 0 || (total !== null && received !== total)) return { kind: 'interrupted' };
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: 'archive', bytes };
}

/**
 * קריאה לפונקציה שמחזירה ארכיון, באותו מקור שכבר מותר ב-CSP. `functions.invoke` של
 * supabase-js אינה מדווחת על התקדמות ואינה מבחינה בין ארכיון לסירוב, ולכן הבקשה נשלחת
 * כאן עם אותן כותרות. האסימון של Pupil Cloud אינו מגיע לדפדפן בשום שלב.
 */
export function createArchiveInvoker(
  config: { url: string; publishableKey: string },
  getAccessToken: () => Promise<string | null>,
): ArchiveInvoker {
  return async (name, body, options) => {
    const token = await getAccessToken();
    if (token === null) return { kind: 'response', status: 401, body: null };
    const timeout = AbortSignal.timeout(ARCHIVE_TIMEOUT_MS);
    try {
      const response = await fetch(`${config.url}/functions/v1/${name}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          apikey: config.publishableKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
        cache: 'no-store',
      });
      return await readArchiveResponse(response, options);
    } catch {
      return { kind: 'network_error' };
    }
  };
}
