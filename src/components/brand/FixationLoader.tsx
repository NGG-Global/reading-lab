import { cn } from '../../utils/cn';

interface FixationLoaderProps {
  label?: string;
  className?: string;
}

const POINTS = [
  { cx: 6, cy: 15, r: 3 },
  { cx: 18, cy: 13, r: 3.5 },
  { cx: 34, cy: 10, r: 6 },
] as const;

/**
 * מחוון טעינה בהשראת נתיב המבט שבלוגו: נקודות קיבוע מתמלאות בזו אחר זו.
 * צורה מופשטת – אינה מייצגת נתוני מבט. ב-prefers-reduced-motion האנימציה נעצרת.
 */
export function FixationLoader({ label = 'טוען נתונים…', className }: FixationLoaderProps) {
  return (
    <div role="status" className={cn('flex flex-col items-center gap-3', className)}>
      <svg viewBox="0 0 42 22" className="h-6 w-auto" aria-hidden="true">
        <path
          d="M6 15 L18 13 L34 10"
          fill="none"
          stroke="var(--color-teal-200)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        {POINTS.map((point, index) => (
          <circle
            key={point.cx}
            {...point}
            fill="var(--color-teal-500)"
            style={{
              transformBox: 'fill-box',
              transformOrigin: 'center',
              animation: `dt-fixation 1.2s ${index * 0.2}s var(--ease-in-out-soft) infinite`,
            }}
          />
        ))}
      </svg>
      <span className="text-sm text-ink-3">{label}</span>
    </div>
  );
}
