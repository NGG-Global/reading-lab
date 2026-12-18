import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { BrandLogo } from '../brand/BrandLogo';
import { SidebarNav } from './SidebarNav';

interface MobileDrawerProps {
  onClose: () => void;
}

/** תפריט ניווט נפתח למסכים צרים. נפתח מצד ימין ומכסה את התוכן. */
export function MobileDrawer({ onClose }: MobileDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  // מניעת גלילה של העמוד שמאחורי התפריט.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50">
      <div
        className="animate-fade absolute inset-0 bg-[var(--dt-scrim)]"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        id="app-navigation-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="תפריט ניווט"
        className="animate-sheet-start absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line bg-surface shadow-overlay"
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-3 ps-5 pe-3">
          <BrandLogo variant="full" className="h-[1.375rem]" />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="סגירת תפריט הניווט"
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-surface-hover"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <SidebarNav onNavigate={onClose} />
        <p className="flex items-start gap-2 border-t border-line px-6 py-4 text-xs leading-relaxed text-ink-3">
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          המערכת אינה מכילה נתוני נבדקים אמיתיים
        </p>
      </div>
    </div>
  );
}
