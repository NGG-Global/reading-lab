import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface PopoverProps {
  /** תוכן הכפתור הפותח. */
  label: ReactNode;
  /** שם נגיש לכפתור, אם התווית אינה טקסט מלא. */
  ariaLabel?: string;
  icon?: ReactNode;
  /** מספר הבחירות הפעילות – מוצג על הכפתור. */
  activeCount?: number;
  /** יישור הלוח לקצה הכפתור. */
  align?: 'start' | 'end';
  /** סגירת הלוח מיד לאחר בחירה (לבחירה יחידה). */
  closeOnChange?: boolean;
  children: ReactNode;
}

/** כפתור הפותח לוח צף קטן (מסננים, בחירת עמודות). נסגר בלחיצה בחוץ או ב-Escape. */
export function Popover({
  label,
  ariaLabel,
  icon,
  activeCount = 0,
  align = 'start',
  closeOnChange = false,
  children,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className={cn(
          'inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 text-[0.8125rem] font-medium shadow-xs transition-colors duration-150',
          activeCount > 0
            ? 'border-teal-300 bg-accent-soft text-accent-ink'
            : 'border-line-strong bg-surface text-ink-2 hover:border-navy-300 hover:text-ink',
        )}
      >
        {icon}
        {label}
        {activeCount > 0 ? (
          <span className="rounded-xs bg-accent px-1 text-2xs leading-4 text-white tabular-nums">
            {activeCount}
          </span>
        ) : null}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={cn('text-ink-3 transition-transform duration-150', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div
          id={panelId}
          {...(closeOnChange ? { onChange: close } : {})}
          className={cn(
            'animate-enter absolute top-full z-40 mt-1.5 min-w-56 rounded-lg border border-line bg-surface p-1.5 shadow-overlay',
            align === 'start' ? 'start-0' : 'end-0',
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
