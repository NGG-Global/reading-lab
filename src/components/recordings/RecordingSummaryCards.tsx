import {
  CircleCheck,
  FileQuestion,
  Film,
  Hourglass,
  Route,
  Tags,
  Video,
  type LucideIcon,
} from 'lucide-react';
import type { RecordingSummary, RecordingSummaryKey } from '../../services/recordingTable';
import { cn } from '../../utils/cn';
import { formatNumber } from '../../utils/format';

interface SummaryItem {
  key: RecordingSummaryKey;
  icon: LucideIcon;
  label: string;
  note: string;
}

const ITEMS: readonly SummaryItem[] = [
  { key: 'total', icon: Film, label: 'סך ההקלטות', note: 'הפניות לקובצי הקלטה במחקר' },
  { key: 'available', icon: Video, label: 'הקלטות זמינות', note: 'הקובץ זמין לעיבוד' },
  {
    key: 'pendingQualityReview',
    icon: Hourglass,
    label: 'ממתינות לבקרת איכות',
    note: 'זמינות, טרם נבדקו או דורשות בדיקה',
  },
  { key: 'approved', icon: CircleCheck, label: 'הקלטות מאושרות', note: 'זמינות ואושרו בבקרה' },
  {
    key: 'missingExpected',
    icon: FileQuestion,
    label: 'הקלטות צפויות חסרות',
    note: 'תנאי שהוצג ואין לו קובץ זמין; אינן נספרות כהקלטות',
  },
  {
    key: 'awaitingMapping',
    icon: Route,
    label: 'ממתינות למיפוי',
    note: 'מאושרות, והמיפוי טרם התחיל',
  },
  {
    key: 'awaitingClassification',
    icon: Tags,
    label: 'ממתינות לסיווג',
    note: 'שויכו לנבדק ולמפגש, וטרם סווגו לספר ולשפה',
  },
];

interface RecordingSummaryCardsProps {
  summary: RecordingSummary;
  /** לחיצה על מדד מציגה בטבלה בדיוק את השורות שהוא סופר. */
  onSelect: (key: RecordingSummaryKey) => void;
}

/** שבעה מדדי הקלטות. הקלטות צפויות חסרות נספרות בנפרד מההקלטות. */
export function RecordingSummaryCards({ summary, onSelect }: RecordingSummaryCardsProps) {
  return (
    <section
      aria-labelledby="recording-summary-heading"
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs"
    >
      <h2 id="recording-summary-heading" className="sr-only">
        סיכום ההקלטות
      </h2>
      <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-4 2xl:grid-cols-7">
        {ITEMS.map(({ key, icon: Icon, label, note }, index) => (
          <div
            key={key}
            // שבעה מדדים: האחרון מתרחב, כדי שלא תיוותר משבצת ריקה ברשת של שתיים או ארבע עמודות.
            className={cn(
              'relative row-span-3 grid grid-rows-subgrid gap-y-0 bg-surface px-4 py-3.5 transition-colors duration-150 focus-within:bg-surface-hover hover:bg-surface-hover md:px-5',
              index === ITEMS.length - 1 && 'col-span-2 2xl:col-span-1',
            )}
          >
            <dt className="flex items-start gap-2 text-[0.8125rem] leading-snug text-ink-2">
              <Icon
                size={15}
                strokeWidth={1.75}
                className="mt-0.5 shrink-0 text-ink-3"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => {
                  onSelect(key);
                }}
                className="text-start underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-accent focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
              >
                {label}
                <span className="sr-only"> – הצגה בטבלה</span>
              </button>
            </dt>
            <dd className="pt-2 text-metric font-semibold text-ink-brand tabular-nums">
              {formatNumber(summary[key])}
            </dd>
            <dd className="pt-1.5 text-xs leading-snug text-ink-3">{note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
