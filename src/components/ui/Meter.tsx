interface MeterProps {
  /** ערך בין 0 ל-100. */
  percent: number;
  label: string;
}

/** מד התקדמות אופקי. המילוי מתחיל מצד ימין, בהתאם לכיוון הקריאה. */
export function Meter({ percent, label }: MeterProps) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-2 w-full overflow-hidden rounded-full bg-teal-100"
    >
      <div className="h-full rounded-full bg-teal-700" style={{ width: `${value}%` }} />
    </div>
  );
}
