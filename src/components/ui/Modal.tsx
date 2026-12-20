import { X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../utils/cn';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  title: string;
  /** שורת הסבר קצרה מתחת לכותרת. */
  description?: ReactNode;
  /**
   * `dialog` – חלון ממורכז; `panel` – חלונית רחבה הנפתחת מצד ימין; `full` – כל המסך,
   * למשטחי עבודה גדולים (עורך ה-AOI).
   */
  variant?: 'dialog' | 'panel' | 'full';
  onClose: () => void;
  closeLabel?: string;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * חלון מודאלי נגיש: לוכד את המיקוד, נסגר ב-Escape ומחזיר את המיקוד לרכיב שפתח אותו.
 * ההחלטה אם לסגור נתונה לרכיב האב, כדי שיוכל להזהיר על שינויים שלא נשמרו.
 */
export function Modal({
  title,
  description,
  variant = 'dialog',
  onClose,
  closeLabel = 'סגירה',
  footer,
  children,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    surfaceRef.current?.focus();
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  // מניעת גלילה של העמוד שמאחורי החלון.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      // חלון שנפתח מעל חלון אחר נסגר לבדו.
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    event.stopPropagation();

    const surface = surfaceRef.current;
    if (!surface) return;
    const focusable = [...surface.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === surface)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex',
        variant === 'dialog' ? 'items-end justify-center sm:items-center sm:p-4' : 'justify-start',
      )}
    >
      <div className="animate-fade absolute inset-0 bg-[var(--dt-scrim)]" aria-hidden="true" onClick={onClose} />
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        {...(description ? { 'aria-describedby': descriptionId } : {})}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative flex max-h-dvh flex-col bg-surface shadow-overlay focus:outline-none',
          variant === 'dialog'
            ? 'animate-enter w-full rounded-t-xl border border-line sm:max-w-xl sm:rounded-xl'
            : variant === 'full'
              ? 'animate-fade h-dvh w-full'
              : 'animate-sheet-start h-dvh w-full border-e border-line md:max-w-3xl lg:max-w-4xl',
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base leading-snug font-semibold text-ink md:text-lg">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-sm text-ink-2">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="-me-1.5 flex size-11 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-surface-hover hover:text-ink"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <div className="scroll-thin relative min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
          {children}
        </div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-line bg-surface-sunken px-4 py-3 md:px-5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
