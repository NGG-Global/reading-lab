/**
 * בונה כתובת `data:` של תמונה מתוכן שבזיכרון, כדי להציג אותה בלי לשמור אותה ובלי
 * לשלוח אותה. מדיניות אבטחת התוכן כבר מתירה `img-src data:`; כתובת `blob:` אינה
 * מותרת לתמונות.
 */
export function imageDataUrl(bytes: Uint8Array, mimeType: 'image/png' | 'image/jpeg'): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export function pngDataUrl(bytes: Uint8Array): string {
  return imageDataUrl(bytes, 'image/png');
}
