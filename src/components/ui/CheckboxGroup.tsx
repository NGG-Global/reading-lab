import { Check } from 'lucide-react';
import { cn } from '../../utils/cn';

interface CheckboxOption<T extends string> {
  value: T;
  label: string;
}

interface CheckboxGroupProps<T extends string> {
  legend: string;
  options: readonly CheckboxOption<T>[];
  values: readonly T[];
  onChange: (values: T[]) => void;
  /** מציג את הכותרת לקוראי מסך בלבד. */
  hideLegend?: boolean;
}

/** בחירה מרובה. הבחירה מסומנת בסימן וי ולא בצבע בלבד. */
export function CheckboxGroup<T extends string>({
  legend,
  options,
  values,
  onChange,
  hideLegend = false,
}: CheckboxGroupProps<T>) {
  return (
    <fieldset className="min-w-0">
      <legend className={cn('text-sm font-medium text-ink', hideLegend && 'sr-only')}>
        {legend}
      </legend>
      <div className={cn('flex flex-wrap gap-2', !hideLegend && 'mt-1.5')}>
        {options.map((option) => {
          const isChecked = values.includes(option.value);
          return (
            <label
              key={option.value}
              className={cn(
                'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                isChecked
                  ? 'border-accent bg-accent-soft font-medium text-accent-ink'
                  : 'border-line-strong bg-surface text-ink-2 hover:bg-surface-hover',
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={isChecked}
                onChange={() => {
                  onChange(
                    isChecked
                      ? values.filter((value) => value !== option.value)
                      : [...values, option.value],
                  );
                }}
              />
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-4 items-center justify-center rounded-sm border',
                  isChecked ? 'border-accent bg-accent text-white' : 'border-line-strong bg-surface',
                )}
              >
                {isChecked ? <Check size={12} strokeWidth={3} /> : null}
              </span>
              {/* קוד כמו 006-S1-EN-1 נשמר בסדר התווים שלו בתוך טקסט עברי. */}
              <bdi>{option.label}</bdi>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
