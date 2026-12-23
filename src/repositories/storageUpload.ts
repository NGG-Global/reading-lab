import { ResearchFileError, type TransferOptions } from './ResearchFileGateway';

/** תשובת ההעלאה: קוד ה-HTTP וקוד השגיאה של Storage בלבד. */
export interface UploadResponse {
  status: number;
  code: string;
}

export type ObjectUploader = (
  target: { bucket: string; path: string; mimeType: string },
  bytes: Uint8Array,
  options: TransferOptions,
) => Promise<UploadResponse>;

function errorCodeOf(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) return '';
    const { statusCode, code } = parsed as { statusCode?: unknown; code?: unknown };
    const value = typeof code === 'string' ? code : statusCode;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  } catch {
    return '';
  }
}

/**
 * העלאה רגילה של קובץ אחד ל-Supabase Storage, לאותו מקור שכבר מותר ב-CSP.
 *
 * זו אותה בקשה ש-`storage.from(bucket).upload(path, bytes)` של supabase-js שולחת
 * (`POST /storage/v1/object/{bucket}/{path}`, `x-upsert: false`). היא נשלחת כאן
 * ב-XMLHttpRequest משום שהספרייה אינה מדווחת על התקדמות ואינה מאפשרת לבטל העלאה.
 * האסימון נלקח מהזיכרון לכל בקשה ואינו נשמר או נרשם.
 */
export function createObjectUploader(
  config: { url: string; publishableKey: string },
  getAccessToken: () => Promise<string | null>,
): ObjectUploader {
  return async (target, bytes, { signal, onProgress }) => {
    const token = await getAccessToken();
    if (token === null) throw new ResearchFileError('session_expired');
    if (signal?.aborted === true) throw new ResearchFileError('cancelled');
    return new Promise<UploadResponse>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const abort = () => {
        request.abort();
      };
      const finish = () => {
        signal?.removeEventListener('abort', abort);
      };
      request.open('POST', `${config.url}/storage/v1/object/${target.bucket}/${target.path}`);
      request.setRequestHeader('authorization', `Bearer ${token}`);
      request.setRequestHeader('apikey', config.publishableKey);
      request.setRequestHeader('x-upsert', 'false');
      request.setRequestHeader('cache-control', 'max-age=0');
      request.setRequestHeader('content-type', target.mimeType);
      request.upload.onprogress = (event) => {
        onProgress?.(event.loaded);
      };
      request.onload = () => {
        finish();
        const failed = request.status < 200 || request.status > 299;
        resolve({ status: request.status, code: failed ? errorCodeOf(request.responseText) : '' });
      };
      request.onerror = () => {
        finish();
        reject(new ResearchFileError('network'));
      };
      request.onabort = () => {
        finish();
        reject(new ResearchFileError('cancelled'));
      };
      signal?.addEventListener('abort', abort);
      request.send(bytes as Uint8Array<ArrayBuffer>);
    });
  };
}
