import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface DrawerProps {
  title: ReactNode;
  /** שם נגיש לחלונית, כאשר הכותרת כוללת רכיבים שאינם טקסט פשוט. */
  label: string;
  onClose: () => void;
  headerExtra?: ReactNode;
  children: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * חלונית פרטים הנפתחת מצד שמאל של אזור העבודה (סוף השורה ב-RTL),
 * כך שהטבלה שמימין נשארת במקומה. המיקוד נלכד בחלונית, Escape סוגר אותה,
 * ועם הסגירה המיקוד חוזר לרכיב שפתח אותה.
 */
export function Drawer({ title, label, onClose, headerExtra, children }: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div
        className="animate-fade absolute inset-0 bg-[var(--dt-scrim)]"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        dir="rtl"
        className="animate-sheet-end absolute inset-y-0 end-0 flex w-full flex-col bg-surface shadow-overlay sm:w-[28rem] sm:border-s sm:border-line xl:w-[32rem]"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="text-base font-semibold text-ink">{title}</div>
            {headerExtra ? <div className="mt-1.5">{headerExtra}</div> : null}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="סגירת חלונית הפרטים"
            className="-me-2 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-surface-hover hover:text-ink"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
