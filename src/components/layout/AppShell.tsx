import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { AcquisitionQueuePanel } from '../files/AcquisitionQueuePanel';
import { UploadQueuePanel } from '../files/UploadQueuePanel';
import { BookUploadPanel } from '../stimuli/BookUploadPanel';
import { Header } from './Header';
import { MobileDrawer } from './MobileDrawer';
import { getNavigationItem, getPageTitle, NAVIGATION_GROUP_LABELS } from './navigation';
import { Sidebar } from './Sidebar';
import { TemporaryChangesNotice } from './TemporaryChangesNotice';

/** מרוחב זה ומעלה סרגל הניווט מוצג באופן קבוע (טאבלט ומעלה). */
const PERSISTENT_SIDEBAR_QUERY = '(min-width: 768px)';
/** מרוחב זה ומעלה סרגל הניווט מוצג פתוח כברירת מחדל. */
const EXPANDED_SIDEBAR_QUERY = '(min-width: 1024px)';

/** מעטפת האפליקציה: סרגל ניווט מימין, כותרת עליונה ואזור התוכן. */
export function AppShell() {
  const hasPersistentSidebar = useMediaQuery(PERSISTENT_SIDEBAR_QUERY);
  const isExpandedByDefault = useMediaQuery(EXPANDED_SIDEBAR_QUERY);

  // העדפת המשתמש נשמרת בזיכרון בלבד; `null` – לפי רוחב המסך.
  const [collapsedPreference, setCollapsedPreference] = useState<boolean | null>(null);
  const [isDrawerRequested, setIsDrawerRequested] = useState(false);

  const isSidebarCollapsed = collapsedPreference ?? !isExpandedByDefault;
  const isDrawerOpen = !hasPersistentSidebar && isDrawerRequested;

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const wasDrawerOpen = useRef(false);

  const { pathname } = useLocation();
  const pageTitle = getPageTitle(pathname);
  const navigationItem = getNavigationItem(pathname);
  useDocumentTitle(pageTitle);

  // במעבר בין עמודים חוזרים לראש העמוד.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  // עם סגירת התפריט הנפתח, המיקוד חוזר לכפתור שפתח אותו.
  useEffect(() => {
    if (wasDrawerOpen.current && !isDrawerOpen) {
      menuButtonRef.current?.focus();
    }
    wasDrawerOpen.current = isDrawerOpen;
  }, [isDrawerOpen]);

  const toggleSidebar = useCallback(() => {
    setCollapsedPreference(!isSidebarCollapsed);
  }, [isSidebarCollapsed]);

  const openDrawer = useCallback(() => {
    setIsDrawerRequested(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setIsDrawerRequested(false);
  }, []);

  return (
    <div className="flex min-h-dvh">
      <button
        type="button"
        onClick={() => mainRef.current?.focus()}
        inert={isDrawerOpen}
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:start-3 focus-visible:top-3 focus-visible:z-40 focus-visible:rounded-md focus-visible:bg-surface focus-visible:px-4 focus-visible:py-2 focus-visible:text-sm focus-visible:font-medium focus-visible:text-ink focus-visible:shadow-overlay"
      >
        דילוג לתוכן העמוד
      </button>

      {hasPersistentSidebar ? (
        <Sidebar collapsed={isSidebarCollapsed} onToggle={toggleSidebar} toggleRef={toggleRef} />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col" inert={isDrawerOpen}>
        <Header
          pageTitle={pageTitle}
          sectionLabel={navigationItem ? NAVIGATION_GROUP_LABELS[navigationItem.group] : null}
          isCompact={!hasPersistentSidebar}
          isDrawerOpen={isDrawerOpen}
          onMenuClick={openDrawer}
          menuButtonRef={menuButtonRef}
          inert={isDrawerOpen}
        />
        <TemporaryChangesNotice />
        <main
          ref={mainRef}
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 py-5 focus:outline-none md:px-6 md:py-6 lg:px-8 lg:py-7"
        >
          <div className="mx-auto w-full max-w-[90rem]">
            <AcquisitionQueuePanel />
            <BookUploadPanel />
            <UploadQueuePanel />
          </div>
          <div key={pathname} className="animate-enter mx-auto w-full max-w-[90rem]">
            <Outlet />
          </div>
        </main>
      </div>

      {isDrawerOpen ? <MobileDrawer onClose={closeDrawer} /> : null}
    </div>
  );
}
