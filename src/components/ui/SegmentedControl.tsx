import { cn } from '../../utils/cn';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** מספר רשומות להצגה לצד התווית (אופציונלי). */
  count?: number;
}

interface SegmentedControlProps<T extends string> {
  /** תיאור נגיש של הקבוצה. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** בורר בין מספר קטן של תצוגות או סינונים. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex rounded-md border border-line bg-surface-sunken p-0.5', className)}
    >
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isSelected}
            onClick={() => {
              onChange(option.value);
            }}
            className={cn(
              'inline-flex min-h-9 items-center gap-1.5 rounded-sm px-3 text-[0.8125rem] transition-[background-color,color,box-shadow] duration-150',
              isSelected
                ? 'bg-surface font-medium text-ink shadow-sm ring-1 ring-line'
                : 'text-ink-2 hover:text-ink',
            )}
          >
            {option.label}
            {option.count === undefined ? null : (
              <span
                aria-hidden="true"
                className={cn('text-xs tabular-nums', isSelected ? 'text-ink-3' : 'text-ink-3/80')}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
