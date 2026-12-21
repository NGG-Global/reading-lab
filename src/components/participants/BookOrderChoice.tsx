import { useId, type ReactNode } from 'react';
import type { CounterbalancingOrder, Story } from '../../models';
import { COUNTERBALANCING_ORDERS } from '../../services/studyProtocol';
import { cn } from '../../utils/cn';
import { COUNTERBALANCING_ORDER_LABELS } from '../../utils/labels';
import { bookOrderSteps, FICTIONAL_SCRIPT_STEP } from './bookOrderText';

interface BookOrderChoiceProps {
  value: CounterbalancingOrder | '';
  stories: readonly Story[];
  onChange: (order: CounterbalancingOrder | '') => void;
  /** הסבר נוסף מתחת לכותרת, למשל מה קורה לשלושת התנאים בבחירה. */
  hint?: string;
}

function OptionCard({
  name,
  checked,
  onSelect,
  children,
  tag,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
  tag?: string;
}) {
  return (
    <label
      className={cn(
        'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
        checked
          ? 'border-accent bg-accent-soft text-accent-ink'
          : 'border-line-strong bg-surface text-ink hover:bg-surface-hover',
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-teal-700)]"
      />
      <span className="min-w-0 flex-1">{children}</span>
      {tag ? <span className="shrink-0 pt-0.5 text-2xs text-ink-3">{tag}</span> : null}
    </label>
  );
}

/**
 * בחירת סדר הספרים במפגש. ספר הכתב המומצא תמיד ראשון ופתוח באמצע; אחריו ספר סיפור
 * בעברית או באנגלית, ולבסוף הספר האחר בשפה האחרת. לכן כל אפשרות מציגה את הספר השני
 * ואת הספר השלישי שנגזר ממנו, והאות (A–D) מוצגת כקוד משני בלבד.
 */
export function BookOrderChoice({ value, stories, onChange, hint }: BookOrderChoiceProps) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-ink">סדר הספרים</legend>
      <p className="mt-1 text-xs leading-relaxed text-ink-2">
        <span className="font-medium text-ink">1. {FICTIONAL_SCRIPT_STEP}</span> – תמיד ראשון.
        אחריו ספר סיפור אחד בעברית או באנגלית, ולבסוף הספר האחר בשפה האחרת. לכן מספיק לבחור את
        הספר השני ואת שפתו.
        {hint ? ` ${hint}` : null}
      </p>
      <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
        {COUNTERBALANCING_ORDERS.map((order) => {
          const [, second, third] = bookOrderSteps(order, stories);
          return (
            <OptionCard
              key={order}
              name={name}
              checked={value === order}
              onSelect={() => {
                onChange(order);
              }}
              tag={COUNTERBALANCING_ORDER_LABELS[order]}
            >
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className={cn(value === order && 'font-medium')}>2. {second}</span>
                <span aria-hidden="true" className="text-ink-3">
                  ←
                </span>
                <span className="sr-only">, ואחריו </span>
                <span>3. {third}</span>
              </span>
            </OptionCard>
          );
        })}
        <OptionCard
          name={name}
          checked={value === ''}
          onSelect={() => {
            onChange('');
          }}
        >
          טרם נקבע
        </OptionCard>
      </div>
    </fieldset>
  );
}
