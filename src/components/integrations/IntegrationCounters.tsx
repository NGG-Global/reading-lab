import { formatNumber, MISSING_VALUE } from '../../utils/format';

export interface CounterItem {
  label: string;
  /** `null` – לא ידוע (הפעולה טרם בוצעה או נכשלה). לעולם אינו מוצג כאפס. */
  value: number | null;
}

interface IntegrationCountersProps {
  label: string;
  items: readonly CounterItem[];
}

/** מונים קטנים. ערך לא ידוע מוצג כ"–", כדי שלא ייקרא כאפס. */
export function IntegrationCounters({ label, items }: IntegrationCountersProps) {
  return (
    <dl aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-md border border-line bg-surface px-3 py-2">
          <dt className="text-xs leading-snug text-ink-2">{item.label}</dt>
          <dd className="mt-0.5 text-lg font-semibold text-ink tabular-nums">
            {item.value === null ? MISSING_VALUE : formatNumber(item.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
