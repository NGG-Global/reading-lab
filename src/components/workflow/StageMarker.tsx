import type { StageState } from '../../models';
import { cn } from '../../utils/cn';

interface StageMarkerProps {
  state: StageState;
  className?: string;
}

/**
 * סימן גרפי למצב שלב. כל מצב נבדל גם בצורה ולא רק בצבע:
 * עיגול מלא (הושלם), טבעת עם נקודה (בתהליך), טבעת ריקה (ממתין לטיפול),
 * טבעת עם קו אלכסוני (דורש החלטה) ונקודה זעירה (טרם רלוונטי).
 */
export function StageMarker({ state, className }: StageMarkerProps) {
  return (
    <svg viewBox="0 0 16 16" className={cn('size-3.5 shrink-0', className)} aria-hidden="true">
      {state === 'done' ? <circle cx="8" cy="8" r="6" fill="var(--color-teal-600)" /> : null}
      {state === 'active' ? (
        <>
          <circle
            cx="8"
            cy="8"
            r="5.25"
            fill="none"
            stroke="var(--color-teal-500)"
            strokeWidth="1.5"
          />
          <circle cx="8" cy="8" r="2.25" fill="var(--color-teal-500)" />
        </>
      ) : null}
      {state === 'todo' ? (
        <circle
          cx="8"
          cy="8"
          r="5.25"
          fill="var(--color-warning-soft)"
          stroke="var(--color-warning)"
          strokeWidth="1.75"
        />
      ) : null}
      {state === 'issue' ? (
        <>
          <circle
            cx="8"
            cy="8"
            r="5.25"
            fill="var(--color-danger-soft)"
            stroke="var(--color-danger)"
            strokeWidth="1.75"
          />
          <path
            d="M4.6 11.4 11.4 4.6"
            stroke="var(--color-danger)"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </>
      ) : null}
      {state === 'none' ? <circle cx="8" cy="8" r="1.75" fill="var(--color-navy-300)" /> : null}
    </svg>
  );
}
