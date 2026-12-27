import type { ExplorerTab } from '../../hooks/eyeTrackingContext';

export type { ExplorerTab };

export const EXPLORER_TABS: readonly { id: ExplorerTab; label: string }[] = [
  { id: 'fixations', label: 'פיקסציות' },
  { id: 'replay', label: 'וידאו וספר' },
  { id: 'mapping', label: 'מיפוי ניסיוני' },
  { id: 'raw', label: 'נתוני מבט' },
  { id: 'regions', label: 'אזורים' },
  { id: 'quality', label: 'בקרת איכות' },
  { id: 'export', label: 'ייצוא נתונים' },
];
