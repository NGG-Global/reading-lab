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
      <label htmlFor={id} className="block text-sm font-medium text-navy-900">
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
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-slate-600">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="mt-1 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const INPUT_CLASS =
  'block min-h-11 w-full rounded-md border border-line-strong bg-white px-3 text-sm text-navy-900 placeholder:text-slate-400 aria-invalid:border-red-600 disabled:bg-slate-50 disabled:text-slate-500';
