import type { ReferenceImage } from '../models';
import { toCsv } from './csv';
import { buildStoredZip } from './zipWriter';

/*
 * בניית ZIP של ספר מהתמונות השמורות (שלב 19A): אותם בתים בדיוק של כל PNG, ואינדקס לפי
 * הרצף הרשום. שמות הקבצים ניטרליים, כי השמות המקוריים אינם נשמרים. הקובץ נקרא חזרה
 * בייבוא של ספר, ונותן אותה מהדורה.
 */

export function bookImageFileName(image: Pick<ReferenceImage, 'sequence' | 'kind'>): string {
  return `${String(image.sequence).padStart(3, '0')}-${image.kind}.png`;
}

export function buildBookArchive(
  images: readonly { image: Pick<ReferenceImage, 'sequence' | 'kind' | 'pageLabel'>; bytes: Uint8Array }[],
): Uint8Array<ArrayBuffer> {
  const ordered = [...images].sort((a, b) => a.image.sequence - b.image.sequence);
  const index = toCsv(
    ['order', 'kind', 'file', 'page_label'],
    ordered.map(({ image }) => [image.sequence, image.kind, bookImageFileName(image), image.pageLabel]),
  );
  return buildStoredZip([
    { path: 'index.csv', data: new TextEncoder().encode(index) },
    ...ordered.map(({ image, bytes }) => ({ path: `References/${bookImageFileName(image)}`, data: bytes })),
  ]);
}
