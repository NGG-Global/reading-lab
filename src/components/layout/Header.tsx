import { Menu, PanelRightClose, PanelRightOpen } from 'lucide-react';
import type { Ref } from 'react';
import { Link } from 'react-router';
import { DemoModeBadge } from '../DemoModeBadge';
import { Brand } from './Brand';

interface HeaderProps {
  pageTitle: string;
  /** מסך צר: הניווט מוצג כתפריט נפתח, וכותרת העמוד עוברת לשורה נפרדת. */
  isCompact: boolean;
  isSidebarCollapsed: boolean;
  isDrawerOpen: boolean;
  onMenuClick: () => void;
  menuButtonRef: Ref<HTMLButtonElement>;
  inert: boolean;
}

export function Header({
  pageTitle,
  isCompact,
  isSidebarCollapsed,
  isDrawerOpen,
  onMenuClick,
  menuButtonRef,
  inert,
}: HeaderProps) {
  const menuLabel = isCompact
    ? 'פתיחת תפריט הניווט'
    : isSidebarCollapsed
      ? 'הרחבת סרגל הניווט'
      : 'צמצום סרגל הניווט';
  const MenuIcon = isCompact ? Menu : isSidebarCollapsed ? PanelRightOpen : PanelRightClose;

  return (
    <header className="sticky top-0 z-30" inert={inert}>
      <div className="flex h-14 items-center gap-2 bg-navy-900 px-2 text-white md:gap-3 md:px-3">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onMenuClick}
          aria-label={menuLabel}
          aria-expanded={isCompact ? isDrawerOpen : !isSidebarCollapsed}
          aria-controls={isCompact ? 'app-navigation-drawer' : 'app-sidebar'}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-navy-100 hover:bg-white/10 focus-visible:outline-teal-300"
        >
          <MenuIcon size={22} aria-hidden="true" />
        </button>

        <Link
          to="/"
          aria-label="Reading Lab – מעבדת קריאה משותפת, מעבר לסקירה הכללית"
          className="flex min-w-0 items-center rounded-md py-1 pe-2 focus-visible:outline-teal-300"
        >
          <Brand tone="dark" />
        </Link>

        {isCompact ? null : (
          <>
            <span className="h-6 w-px shrink-0 bg-white/20" aria-hidden="true" />
            <h1 className="min-w-0 truncate text-base font-medium">{pageTitle}</h1>
          </>
        )}

        <div className="ms-auto flex shrink-0 items-center ps-1">
          <DemoModeBadge />
        </div>
      </div>

      {isCompact ? (
        <div className="border-b border-line bg-white px-4 py-2.5">
          <h1 className="truncate text-base font-semibold text-navy-900">{pageTitle}</h1>
        </div>
      ) : null}
    </header>
  );
}
