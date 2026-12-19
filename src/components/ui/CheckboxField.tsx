import { useId, type ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface CheckboxFieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  /** הסבר קצר מתחת לתווית. */
  hint?: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** תיבת סימון בודדת עם תווית. אזור הלחיצה בגובה 40 פיקסלים לפחות. */
export function CheckboxField({
  checked,
  onChange,
  children,
  hint,
  disabled = false,
  className,
}: CheckboxFieldProps) {
  const hintId = useId();
  return (
    <label
      className={cn(
        'flex min-h-10 items-start gap-2.5 py-1.5 text-sm',
        disabled ? 'cursor-not-allowed text-ink-3' : 'cursor-pointer text-ink',
        className,
      )}
    >
      <input
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 accent-[var(--color-teal-700)]"
        checked={checked}
        disabled={disabled}
        {...(hint ? { 'aria-describedby': hintId } : {})}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="min-w-0">
        <span className="block leading-snug">{children}</span>
        {hint ? (
          <span id={hintId} className="mt-0.5 block text-xs leading-relaxed text-ink-2">
            {hint}
          </span>
        ) : null}
      </span>
    </label>
  );
}
