import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Brand } from './Brand';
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
      <div className="absolute inset-0 bg-navy-950/50" aria-hidden="true" onClick={onClose} />
      <div
        id="app-navigation-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="תפריט ניווט"
        className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line bg-white"
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-3">
          <Brand tone="light" />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="סגירת תפריט הניווט"
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-navy-800 hover:bg-navy-50"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <SidebarNav onNavigate={onClose} />
      </div>
    </div>
  );
}
