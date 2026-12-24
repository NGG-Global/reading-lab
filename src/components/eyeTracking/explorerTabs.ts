export type ExplorerTab = 'fixations' | 'raw' | 'regions' | 'quality' | 'export';

export const EXPLORER_TABS: readonly { id: ExplorerTab; label: string }[] = [
  { id: 'fixations', label: 'פיקסציות' },
  { id: 'raw', label: 'נתוני מבט' },
  { id: 'regions', label: 'אזורים' },
  { id: 'quality', label: 'בקרת איכות' },
  { id: 'export', label: 'ייצוא נתונים' },
];
