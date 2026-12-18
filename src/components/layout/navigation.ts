import {
  ArrowLeftRight,
  LayoutDashboard,
  ListChecks,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavigationItem {
  /** נתיב בתוך ה-hash, למשל `/participants`. אין לכלול בנתיבים מידע על נבדקים. */
  path: string;
  label: string;
  icon: LucideIcon;
}

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { path: '/', label: 'סקירה כללית', icon: LayoutDashboard },
  { path: '/participants', label: 'נבדקים', icon: Users },
  { path: '/tasks', label: 'משימות', icon: ListChecks },
  { path: '/import-export', label: 'ייבוא וייצוא', icon: ArrowLeftRight },
  { path: '/settings', label: 'הגדרות', icon: Settings },
];

export const NOT_FOUND_TITLE = 'העמוד לא נמצא';

export function getPageTitle(pathname: string): string {
  return NAVIGATION_ITEMS.find((item) => item.path === pathname)?.label ?? NOT_FOUND_TITLE;
}
