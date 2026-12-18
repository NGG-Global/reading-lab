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
