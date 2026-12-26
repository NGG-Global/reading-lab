export type ReadTextFileResult =
  | { ok: true; text: string }
  | { ok: false; error: 'too_large' | 'not_utf8' | 'read_failed' };

/** בודק לפי שם הקובץ וסוגו אם מדובר בקובץ מהסוג המבוקש. הבדיקה אינה קוראת את התוכן. */
export function hasFileType(file: File, extension: string, mimeTypes: readonly string[]): boolean {
  return file.name.toLowerCase().endsWith(extension) || mimeTypes.includes(file.type);
}

/**
 * קורא קובץ טקסט שהמשתמש בחר, בזיכרון הדפדפן בלבד. הקובץ אינו נשלח לשום מקום
 * ואינו נשמר. קידוד שאינו UTF-8 תקין נדחה, כדי שטקסט בעברית לא ישתבש בשקט.
 */
export async function readTextFile(file: File, maxBytes: number): Promise<ReadTextFileResult> {
  if (file.size > maxBytes) return { ok: false, error: 'too_large' };

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, error: 'read_failed' };
  }

  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(buffer) };
  } catch {
    return { ok: false, error: 'not_utf8' };
  }
}

export type ReadBytesResult = { ok: true; bytes: Uint8Array } | { ok: false; error: 'too_large' | 'read_failed' };

/** קורא קובץ שנבחר לזיכרון הדפדפן בלבד, עד לגודל מרבי. הקובץ אינו נשלח ואינו נשמר. */
export async function readFileBytes(file: File, maxBytes: number): Promise<ReadBytesResult> {
  if (file.size > maxBytes) return { ok: false, error: 'too_large' };
  try {
    return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch {
    return { ok: false, error: 'read_failed' };
  }
}

/**
 * בודק שהדפדפן מצליח לפענח תמונת PNG, בלי להציג אותה ובלי כתובת `blob:`. בסביבה
 * שאין בה `createImageBitmap` נשארת הבדיקה המבנית של הקובץ בלבד.
 */
export function browserDecodesPng(bytes: Uint8Array): Promise<boolean> {
  return browserDecodes(bytes, 'image/png');
}

export function browserDecodesJpeg(bytes: Uint8Array): Promise<boolean> {
  return browserDecodes(bytes, 'image/jpeg');
}

async function browserDecodes(bytes: Uint8Array, type: string): Promise<boolean> {
  if (typeof createImageBitmap !== 'function') return true;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type }));
    bitmap.close();
    return true;
  } catch {
    return false;
  }
}
