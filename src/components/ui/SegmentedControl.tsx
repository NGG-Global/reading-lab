import { cn } from '../../utils/cn';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  /** תיאור נגיש של הקבוצה. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

/** בורר בין מספר קטן של תצוגות או סינונים. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-md border border-line-strong bg-white p-0.5"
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
              'min-h-10 rounded px-3 text-sm transition-colors',
              isSelected
                ? 'bg-navy-900 font-medium text-white'
                : 'text-slate-700 hover:bg-navy-50 hover:text-navy-900',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
