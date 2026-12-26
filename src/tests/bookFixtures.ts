import type { ReferenceImageKind } from '../models';
import type { PickedFile } from '../services/bookPackageReader';
import { buildSyntheticReferencePng } from '../services/syntheticImages';
import { buildStoredZip } from '../services/zipWriter';
import { buildZip, type ZipFixtureEntry } from './zipFixture';

/* חבילות ספר סינתטיות (שלב 19A): צורות שנוצרות בקוד, בלי קבצים ובלי סריקות. */

export interface BookSlot {
  sequence: number;
  kind: ReferenceImageKind;
  file: string;
  pageLabel: string | null;
  hue: number;
  variant?: number;
}

export function bookSlots(hue: number, spreads = 3): BookSlot[] {
  return [
    { sequence: 1, kind: 'cover', file: 'cover.png', pageLabel: null, hue },
    { sequence: 2, kind: 'title', file: 'title.png', pageLabel: null, hue },
    ...Array.from({ length: spreads }, (_, index) => ({
      sequence: index + 3,
      kind: 'spread' as const,
      file: `spread-${String(index + 1).padStart(2, '0')}.png`,
      pageLabel: `${String(index * 2 + 2)}-${String(index * 2 + 3)}`,
      hue,
    })),
  ];
}

export function slotPng(slot: BookSlot): Uint8Array {
  return buildSyntheticReferencePng({ kind: slot.kind, sequence: slot.sequence, hue: slot.hue, linesOnRight: true, variant: slot.variant ?? 0 });
}

export function indexCsv(slots: readonly BookSlot[]): Uint8Array {
  const lines = ['order,kind,file,page_label', ...slots.map((slot) => `${String(slot.sequence)},${slot.kind},${slot.file},${slot.pageLabel ?? ''}`)];
  return new TextEncoder().encode(lines.join('\r\n'));
}

export function bookEntries(slots: readonly BookSlot[], listed: readonly BookSlot[] | null = slots): ZipFixtureEntry[] {
  return [
    ...(listed === null ? [] : [{ name: 'Book/index.csv', data: indexCsv(listed) }]),
    ...slots.map((slot) => ({ name: `Book/References/${slot.file}`, data: slotPng(slot) })),
  ];
}

export function bookZip(slots: readonly BookSlot[], extra: readonly ZipFixtureEntry[] = [], listed?: readonly BookSlot[] | null): Uint8Array {
  return buildZip([...bookEntries(slots, listed), ...extra]).bytes.slice();
}

export function picked(bytes: Uint8Array, name = 'book.zip'): PickedFile {
  return { name, size: bytes.length, read: () => Promise.resolve(bytes) };
}

export function zipFileOf(bytes: Uint8Array, name = 'synthetic-book.zip'): File {
  return new File([bytes.slice()], name, { type: 'application/zip' });
}

/**
 * ספר גדול מ-100MB: כל PNG תקין ואחריו קטע `tEXt`-דמוי של נתונים. הקטע הוא חלק מהקובץ
 * ולכן נכלל בגיבוב, כמו בתמונה אמיתית גדולה.
 */
export function largeBookZip(slots: readonly BookSlot[], bytesPerImage: number, padPng: (png: Uint8Array, size: number, seed: number) => Uint8Array) {
  return buildStoredZip([
    { path: 'index.csv', data: indexCsv(slots) },
    ...slots.map((slot) => ({ path: `References/${slot.file}`, data: padPng(slotPng(slot), bytesPerImage, slot.sequence) })),
  ]);
}
