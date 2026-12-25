import type { FileCenterSummary, FileFilters } from '../../services/fileCenter';
import { FREE_PLAN_STORAGE_BYTES } from '../../services/researchFiles';
import { formatFileSize, formatNumber, MISSING_VALUE } from '../../utils/format';
import { Meter } from '../ui/Meter';

interface Tile {
  label: string;
  value: number | null;
  note: string;
  /** הסינון שמציג ברשימה את מה שהמדד סופר. `null` – המדד אינו מסנן. */
  patch: Partial<FileFilters> | null;
}

function tilesOf(summary: FileCenterSummary): Tile[] {
  const hidden = 'אינו מוצג לתפקיד צפייה';
  const raw = (value: number | null, note: string) => (value === null ? hidden : note);
  return [
    { label: 'קבצים שמורים', value: summary.storedFiles, note: 'זמינים לפתיחה, כולל גרסאות קודמות', patch: { uploadStatus: 'stored', includeInactive: true } },
    {
      label: 'תמונות ייחוס',
      value: summary.referenceImages,
      note:
        summary.imagesWithoutFile === 0
          ? 'לכל התמונות העדכניות יש קובץ'
          : `תמונות עדכניות בספרייה ללא קובץ: ${formatNumber(summary.imagesWithoutFile)}`,
      patch: { type: 'stimuli' },
    },
    { label: 'קובצי הקלטה (וידאו)', value: null, note: 'עותקים פרטיים מוצגים בפרטי ההקלטה', patch: null },
    { label: 'נתוני מעקב גולמיים', value: summary.rawFiles, note: raw(summary.rawFiles, 'קיבועים ומבט מייצוא הקלטה'), patch: { type: 'eye_tracking' } },
    { label: 'קיבועים ממופים', value: summary.mappedFixations, note: raw(summary.mappedFixations, 'קובצי fixations.csv של העשרות'), patch: { type: 'mapped_fixations' } },
    {
      label: 'ייצואי העשרה',
      value: summary.enrichments,
      note: raw(
        summary.enrichments,
        summary.incompleteEnrichments === null || summary.incompleteEnrichments === 0
          ? 'כל הקבצים הרשומים זמינים'
          : `ייצואים שחסר בהם קובץ: ${formatNumber(summary.incompleteEnrichments)}`,
      ),
      patch: { type: 'enrichments' },
    },
    { label: 'חסרים במאגר', value: summary.conditions.missing, note: 'נרשמו, והקובץ אינו נמצא', patch: { condition: 'missing' } },
    { label: 'ללא שיוך', value: summary.conditions.unmatched, note: 'שמורים, ואינם מקושרים להקלטה, לתמונה או לייצוא', patch: { condition: 'unmatched' } },
    { label: 'שגיאות עיבוד', value: summary.conditions.error, note: 'התוכן אינו תואם את הרישום או שהעיבוד נכשל', patch: { condition: 'error' } },
    { label: 'תוכן כפול', value: summary.conditions.duplicate, note: 'אותו תוכן ביותר מרשומה אחת', patch: { condition: 'duplicate' } },
    { label: 'העלאות שלא הושלמו', value: summary.conditions.incomplete, note: 'אפשר ליישב מפרטי הקובץ', patch: { condition: 'incomplete' } },
  ];
}

/** מוני מרכז הקבצים ונפח האחסון. ערך שאינו ידוע או אינו מוצג הוא "–", לא אפס. */
export function FileCenterSummaryCards({
  summary,
  onSelect,
}: {
  summary: FileCenterSummary;
  onSelect: (patch: Partial<FileFilters>) => void;
}) {
  const tiles = tilesOf(summary);
  return (
    <section aria-labelledby="files-summary-heading" className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
      <h2 id="files-summary-heading" className="sr-only">
        סיכום הקבצים
      </h2>
      <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 xl:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="relative bg-surface px-4 py-3.5 transition-colors duration-150 focus-within:bg-surface-hover hover:bg-surface-hover"
          >
            <dt className="text-[0.8125rem] leading-snug text-ink-2">
              {tile.patch === null ? (
                tile.label
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (tile.patch !== null) onSelect(tile.patch);
                  }}
                  className="text-start underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-accent focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
                >
                  {tile.label}
                  <span className="sr-only"> – הצגה ברשימה</span>
                </button>
              )}
            </dt>
            <dd className="pt-1 text-metric font-semibold text-ink-brand tabular-nums">
              {tile.value === null ? (
                <>
                  <span aria-hidden="true">{MISSING_VALUE}</span>
                  <span className="sr-only">אין ערך</span>
                </>
              ) : (
                formatNumber(tile.value)
              )}
            </dd>
            <dd className="pt-1 text-xs leading-snug text-ink-3">{tile.note}</dd>
          </div>
        ))}
        <div className="bg-surface px-4 py-3.5 max-md:col-span-1">
          <dt className="text-[0.8125rem] leading-snug text-ink-2">נפח בשימוש</dt>
          <dd className="pt-1 text-lg font-semibold text-ink-brand">{formatFileSize(summary.usedBytes)}</dd>
          <dd className="space-y-1.5 pt-1 text-xs leading-snug text-ink-3">
            <Meter percent={(summary.usedBytes / FREE_PLAN_STORAGE_BYTES) * 100} label="נפח בשימוש מתוך מכסת התכנית החינמית" />
            <span className="block">
              {`מתוך כ-${formatFileSize(FREE_PLAN_STORAGE_BYTES)} בתכנית Free, לכל הפרויקטים יחד. הנפח בפועל מוצג ב-Supabase.`}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}
