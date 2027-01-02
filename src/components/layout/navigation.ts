import {
  ArrowLeftRight,
  BookImage,
  Cable,
  Eye,
  FlaskConical,
  FolderArchive,
  Grid3x3,
  Layers,
  LayoutDashboard,
  ListChecks,
  Settings,
  ShieldCheck,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react';

export type NavigationGroup = 'research' | 'team' | 'data' | 'system';

export interface NavigationItem {
  /** נתיב בתוך ה-hash, למשל `/participants`. אין לכלול בנתיבים מידע על נבדקים. */
  path: string;
  label: string;
  icon: LucideIcon;
  group: NavigationGroup;
}

export const NAVIGATION_GROUP_LABELS: Record<NavigationGroup, string> = {
  research: 'מחקר',
  team: 'צוות',
  data: 'נתונים',
  system: 'מערכת',
};

/** סדר הקבוצות בסרגל. קבוצת "מערכת" מוצמדת לתחתית הסרגל. */
export const NAVIGATION_GROUP_ORDER: readonly NavigationGroup[] = ['research', 'team', 'data'];

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { path: '/', label: 'סקירה כללית', icon: LayoutDashboard, group: 'research' },
  { path: '/participants', label: 'נבדקים', icon: Users, group: 'research' },
  { path: '/recordings', label: 'הקלטות', icon: Video, group: 'research' },
  { path: '/stimuli', label: 'ספרי הניסוי', icon: BookImage, group: 'research' },
  { path: '/tasks', label: 'משימות', icon: ListChecks, group: 'team' },
  { path: '/files', label: 'מרכז הקבצים', icon: FolderArchive, group: 'data' },
  { path: '/enrichments', label: 'ניהול העשרות', icon: Layers, group: 'data' },
  { path: '/import-export', label: 'ייבוא וייצוא', icon: ArrowLeftRight, group: 'data' },
  { path: '/analysis', label: 'הכנה לניתוח', icon: FlaskConical, group: 'data' },
  { path: '/eye-tracking', label: 'נתוני מבט', icon: Eye, group: 'data' },
  { path: '/coverage', label: 'כיסוי נתוני המחקר', icon: Grid3x3, group: 'data' },
  { path: '/integrity', label: 'תקינות נתוני המחקר', icon: ShieldCheck, group: 'data' },
  { path: '/integrations', label: 'חיבורי מערכת', icon: Cable, group: 'system' },
  { path: '/settings', label: 'הגדרות', icon: Settings, group: 'system' },
];

export const NOT_FOUND_TITLE = 'העמוד לא נמצא';

export function getNavigationItem(pathname: string): NavigationItem | undefined {
  return NAVIGATION_ITEMS.find((item) => item.path === pathname);
}

export function getPageTitle(pathname: string): string {
  return getNavigationItem(pathname)?.label ?? NOT_FOUND_TITLE;
}
