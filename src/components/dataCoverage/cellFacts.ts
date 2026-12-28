import type { CoverageCell, CoverageSection } from '../../models';
import { formatNumber } from '../../utils/format';

const durations = new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** משך במילישניות, כשניות לתצוגה. */
export function formatSeconds(ms: number): string {
  return `${durations.format(ms / 1000)} שנ׳`;
}

/** זמן בנגן: `2:05.4`. זמן וידאו, ולא חותמת זמן של מעקב העיניים. */
export function formatClipMs(ms: number): string {
  const tenths = Math.round(ms / 100);
  const seconds = Math.floor(tenths / 10);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}.${String(tenths % 10)}`;
}

export interface SectionCounts {
  label: string;
  value: string;
}

/** הספירות של מקטע אחד, כפי שהניתוח הקיים מדווח אותן. `ללא מיפוי` נפרד מ`מחוץ לספר`. */
export function sectionCounts(section: CoverageSection): SectionCounts[] {
  const { totals, localTotals } = section;
  const extra = localTotals === null ? [] : [localTotals.ignore, localTotals.outsideAllAois];
  const mapped = [totals.print, totals.illustration, totals.other_print, totals.other_page, totals.unknown, ...extra];
  const all = [...mapped, totals.off_book, totals.mapping_missing];
  const count = (items: readonly { count: number }[]) => formatNumber(items.reduce((sum, item) => sum + item.count, 0));
  return [
    { label: 'תצפיות פיקסציה', value: formatNumber(section.rowCount) },
    { label: 'ממופות לעמוד', value: count(mapped) },
    { label: 'על טקסט', value: count([totals.print]) },
    { label: 'על איור', value: count([totals.illustration]) },
    { label: 'ללא מיפוי', value: count([totals.mapping_missing]) },
    { label: 'מחוץ לספר', value: count([totals.off_book]) },
    { label: 'לא סווגו', value: count([totals.unknown]) },
    { label: 'בהסגר', value: formatNumber(section.quarantinedRowCount) },
    { label: 'משך כולל', value: formatSeconds(all.reduce((sum, item) => sum + item.ms, 0)) },
    { label: 'משך על טקסט', value: formatSeconds(totals.print.ms) },
    { label: 'משך על איור', value: formatSeconds(totals.illustration.ms) },
  ];
}

/** הסכומים שנספרו בכפולה, מכל ההקלטות והביקורים. `null` – אף מקטע אינו נספר. */
export function countedTotals(cell: CoverageCell): { sections: number; printMs: number; illustrationMs: number } | null {
  const counted = cell.units.flatMap((unit) => unit.sections).filter((section) => section.isCounted);
  if (counted.length === 0) return null;
  return {
    sections: counted.length,
    printMs: counted.reduce((sum, section) => sum + section.totals.print.ms, 0),
    illustrationMs: counted.reduce((sum, section) => sum + section.totals.illustration.ms, 0),
  };
}
