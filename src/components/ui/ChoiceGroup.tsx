import { useId } from 'react';
import { cn } from '../../utils/cn';

interface ChoiceGroupProps<T extends string> {
  legend: string;
  name: string;
  options: readonly { value: T; label: string; hint?: string }[];
  value: T | '';
  onChange: (value: T) => void;
  error?: string | null;
  columns?: string;
}

/** בחירה יחידה בכפתורי רדיו גדולים, נוחים למגע. הבחירה מסומנת בעיגול מלא ולא בצבע בלבד. */
export function ChoiceGroup<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
  columns = 'sm:grid-cols-2',
}: ChoiceGroupProps<T>) {
  const errorId = useId();
  return (
    <fieldset
      className="min-w-0"
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <div className={cn('mt-1.5 grid grid-cols-1 gap-2', columns)}>
        {options.map((option) => {
          const isChecked = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                isChecked
                  ? 'border-accent bg-accent-soft text-accent-ink'
                  : 'border-line-strong bg-surface text-ink hover:bg-surface-hover',
                error && !isChecked && 'border-danger',
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={isChecked}
                aria-invalid={error ? true : undefined}
                onChange={() => {
                  onChange(option.value);
                }}
                className="mt-0.5 size-4 shrink-0 accent-[var(--color-teal-700)]"
              />
              <span className="min-w-0">
                <span className={cn('block', isChecked && 'font-medium')}>{option.label}</span>
                {option.hint ? (
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-2">
                    {option.hint}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      {error ? (
        <p id={errorId} className="mt-1 text-sm text-danger-ink">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
