import { CircleCheck, CopyX, CircleDashed, Contrast, Hourglass, Link2Off, Lock, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useIntegrityView } from '../../hooks/useIntegrity';
import { EMPTY_INTEGRITY_FILTERS, type IntegrityCounts, type IntegrityFilters } from '../../services/dataIntegrity';
import { cn } from '../../utils/cn';
import { formatNumber, MISSING_VALUE } from '../../utils/format';

interface SummaryCard {
  label: string;
  unit: string;
  value: number | null;
  icon: LucideIcon;
  tone: string;
  filters: Partial<IntegrityFilters> | null;
}

/** שמונה כרטיסי הסיכום. לחיצה מסננת את הרשימה; ערך שאינו ידוע הוא "–" ולא 0. */
export function IntegritySummary({ counts }: { counts: IntegrityCounts }) {
  const { setFilters } = useIntegrityView();
  const cards: readonly SummaryCard[] = [
    { label: 'נתונים תקינים', unit: 'מקטעים שנספרים', value: counts.valid, icon: CircleCheck, tone: 'text-success-ink', filters: null },
    { label: 'ממתינים לבדיקה', unit: 'ממצאים', value: counts.review, icon: Hourglass, tone: 'text-warning-ink', filters: { severity: 'review' } },
    { label: 'כפילויות', unit: 'ממצאים', value: counts.duplicates, icon: CopyX, tone: 'text-ink-2', filters: { group: 'duplicates' } },
    { label: 'כפולות עם כיסוי חלקי', unit: 'כפולות', value: counts.partialSpreads, icon: Contrast, tone: 'text-warning-ink', filters: { group: 'visits' } },
    { label: 'סתירות בנתונים', unit: 'ממצאים', value: counts.conflicts, icon: TriangleAlert, tone: 'text-danger-ink', filters: { group: 'conflicts' } },
    { label: 'בעיות שיוך', unit: 'ממצאים', value: counts.association, icon: Link2Off, tone: 'text-ink-2', filters: { group: 'association' } },
    { label: 'מדידות חסרות', unit: 'כפולות וביקורים', value: counts.missing, icon: CircleDashed, tone: 'text-ink-2', filters: { group: 'missing' } },
    { label: 'חסמים לייצוא', unit: 'ממצאים', value: counts.blocking, icon: Lock, tone: 'text-danger-ink', filters: { onlyBlocking: true } },
  ];
  return (
    <ul aria-label="סיכום תקינות הנתונים" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ label, unit, value, icon: Icon, tone, filters }) => {
        const content = (
          <>
            <span className="flex items-center gap-1.5 text-[0.8125rem] leading-5 text-ink-2">
              <Icon size={15} aria-hidden="true" className={cn('shrink-0', value === null || value === 0 ? 'text-ink-3' : tone)} />
              {label}
            </span>
            <span className={cn('mt-1 text-2xl leading-8 font-semibold tabular-nums', value === null ? 'text-ink-3' : 'text-ink')}>
              {value === null ? MISSING_VALUE : formatNumber(value)}
              {value === null ? <span className="sr-only"> לא ידוע</span> : null}
            </span>
            <span className="text-xs leading-5 text-ink-3">{unit}</span>
          </>
        );
        const shape = 'flex min-h-24 w-full flex-col items-start rounded-lg border border-line bg-surface p-3 text-start shadow-xs';
        return (
          <li key={label}>
            {filters === null ? (
              <div className={shape}>{content}</div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilters({ ...EMPTY_INTEGRITY_FILTERS, ...filters });
                }}
                className={cn(shape, 'transition-colors hover:border-line-strong hover:bg-surface-hover')}
              >
                {content}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
