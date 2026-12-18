import { Check } from 'lucide-react';
import { cn } from '../../utils/cn';

export const WIZARD_STEP_TITLES = [
  'בחירת קובץ',
  'התאמת עמודות',
  'בדיקת תקינות',
  'אישור וייבוא',
] as const;

interface WizardStepsProps {
  /** מקום השלב הנוכחי ברשימה, החל מ-0. */
  current: number;
}

/** מחוון ההתקדמות של אשף הייבוא. */
export function WizardSteps({ current }: WizardStepsProps) {
  return (
    <ol aria-label="שלבי הייבוא" className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {WIZARD_STEP_TITLES.map((title, index) => {
        const isDone = index < current;
        const isCurrent = index === current;
        return (
          <li
            key={title}
            aria-current={isCurrent ? 'step' : undefined}
            className={cn(
              'flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 text-sm',
              isCurrent
                ? 'border-accent bg-accent-soft font-semibold text-accent-ink'
                : 'border-line bg-surface text-ink-2',
            )}
          >
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                isCurrent || isDone ? 'bg-accent text-white' : 'bg-navy-100 text-ink-2',
              )}
              aria-hidden="true"
            >
              {isDone ? <Check size={14} /> : index + 1}
            </span>
            <span>
              <span className="sr-only">{`שלב ${String(index + 1)}: `}</span>
              {title}
              {isDone ? <span className="sr-only"> – הושלם</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
