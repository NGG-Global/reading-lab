export type ExplorerTab = 'fixations' | 'raw' | 'regions';

export const EXPLORER_TABS: readonly { id: ExplorerTab; label: string }[] = [
  { id: 'fixations', label: 'פיקסציות' },
  { id: 'raw', label: 'נתוני מבט' },
  { id: 'regions', label: 'אזורים' },
];
