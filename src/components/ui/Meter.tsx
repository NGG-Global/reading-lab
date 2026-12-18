import { cn } from '../../utils/cn';

interface MeterProps {
  /** ערך בין 0 ל-100. */
  percent: number;
  label: string;
  className?: string;
}

/** מד התקדמות אופקי. המילוי מתחיל מצד ימין, בהתאם לכיוון הקריאה. */
export function Meter({ percent, label, className }: MeterProps) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-navy-100', className)}
    >
      <div
        className="animate-grow-x h-full rounded-full bg-teal-600"
        style={{ width: `${value}%` }}
      />
    </div>
  );
}
