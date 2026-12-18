import { HardDrive, Menu } from 'lucide-react';
import type { Ref } from 'react';
import { DemoModeBadge } from '../DemoModeBadge';
import { Brand } from './Brand';

interface HeaderProps {
  pageTitle: string;
  /** שם קבוצת הניווט שאליה שייך העמוד – משמש כנתיב פירורי לחם. */
  sectionLabel: string | null;
  /** מסך צר: הניווט מוצג כתפריט נפתח. */
  isCompact: boolean;
  isDrawerOpen: boolean;
  onMenuClick: () => void;
  menuButtonRef: Ref<HTMLButtonElement>;
  inert: boolean;
}

export function Header({
  pageTitle,
  sectionLabel,
  isCompact,
  isDrawerOpen,
  onMenuClick,
  menuButtonRef,
  inert,
}: HeaderProps) {
  return (
    <header
      className="sticky top-0 z-30 border-b border-line bg-surface/95 supports-[backdrop-filter]:bg-surface/88 supports-[backdrop-filter]:backdrop-blur-sm"
      inert={inert}
    >
      <div className="flex h-16 items-center gap-3 px-3 md:px-6 lg:px-8">
        {isCompact ? (
          <>
            <button
              ref={menuButtonRef}
              type="button"
              onClick={onMenuClick}
              aria-label="פתיחת תפריט הניווט"
              aria-expanded={isDrawerOpen}
              aria-controls="app-navigation-drawer"
              className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-surface-hover"
            >
              <Menu size={22} aria-hidden="true" />
            </button>
            <Brand variant="mark" />
            <span className="h-6 w-px shrink-0 bg-line" aria-hidden="true" />
          </>
        ) : null}

        <div className="min-w-0 flex-1">
          {sectionLabel && !isCompact ? (
            <p className="text-2xs leading-4 text-ink-3" aria-hidden="true">
              Daniel Test <span className="mx-1 text-line-strong">/</span> {sectionLabel}
            </p>
          ) : null}
          <h1 className="truncate text-lg leading-7 font-semibold tracking-tight text-ink md:text-xl">
            {pageTitle}
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <p
            className="hidden h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 lg:inline-flex"
            title="הנתונים נשמרים בזיכרון הדפדפן בלבד; אין חיבור לשרת או ל-Pupil Cloud"
          >
            <HardDrive size={14} className="text-ink-3" aria-hidden="true" />
            ללא חיבור לשרת
          </p>
          <DemoModeBadge />
        </div>
      </div>
    </header>
  );
}
