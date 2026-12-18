import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface CheckboxOptionProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  /** מספר רשומות להצגה לצד האפשרות. */
  count?: number;
  disabled?: boolean;
}

/** אפשרות בחירה בתוך לוח צף. תיבת סימון אמיתית, עם עיצוב מותאם. */
export function CheckboxOption({
  checked,
  onChange,
  children,
  count,
  disabled = false,
}: CheckboxOptionProps) {
  return (
    <label
      className={cn(
        'flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-[0.8125rem] text-ink',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-surface-hover',
      )}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span
        aria-hidden="true"
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-xs border transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent',
          checked ? 'border-accent bg-accent text-white' : 'border-line-strong bg-surface',
        )}
      >
        {checked ? <Check size={12} strokeWidth={3} /> : null}
      </span>
      <span className="flex-1">{children}</span>
      {count === undefined ? null : (
        <span className="text-xs text-ink-3 tabular-nums">{count}</span>
      )}
    </label>
  );
}
