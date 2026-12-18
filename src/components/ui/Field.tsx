import { useId, type ReactNode } from 'react';
import { cn } from '../../utils/cn';

/** מאפייני הנגישות שהשדה מעביר לרכיב הקלט שבתוכו. */
export interface FieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

interface FieldProps {
  label: ReactNode;
  /** הודעת שגיאה בעברית. מוצגת מתחת לשדה ומקושרת אליו. */
  error?: string | null | undefined;
  hint?: ReactNode;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

/** שדה טופס: תווית, רכיב קלט, הסבר והודעת שגיאה. */
export function Field({ label, error, hint, className, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');

  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-1">
        {children({
          id,
          ...(error ? { 'aria-invalid': true as const } : {}),
          ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        })}
      </div>
      {hint ? (
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-ink-2">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="mt-1 text-sm text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const INPUT_CLASS =
  'block min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink shadow-xs transition-colors duration-150 placeholder:text-ink-3 hover:border-navy-300 aria-invalid:border-danger disabled:bg-surface-sunken disabled:text-ink-3 disabled:shadow-none';
