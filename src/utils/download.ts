interface DownloadableFile {
  filename: string;
  mimeType: string;
  content: string | Uint8Array<ArrayBuffer>;
}

/**
 * מוריד קובץ שנוצר בזיכרון הדפדפן. הקובץ נבנה כ-Blob מקומי ומועבר לדפדפן
 * באמצעות קישור זמני; אין כאן פנייה לרשת.
 */
export function downloadFile({ filename, mimeType, content }: DownloadableFile): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // השחרור נדחה כדי שהדפדפן יספיק להתחיל את ההורדה.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
