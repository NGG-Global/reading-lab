import type { PupilSourceEntry } from '../services/pupilExport';

// מאפייני בחירת תיקייה. אינם חלק מהגדרות הטיפוסים של React, ולכן מועברים כאובייקט.
export const DIRECTORY_PICKER_PROPS: Record<string, string> = { webkitdirectory: '', directory: '' };

export const PICKER_CLASS =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:cursor-not-allowed has-disabled:opacity-60';

/** הקבצים שנבחרו במכשיר, כרשומות לקריאה. תוכן הקובץ נקרא רק כשהקורא מבקש אותו. */
export function pickedEntries(list: readonly File[]): PupilSourceEntry[] {
  return list.map((file) => ({
    path: file.webkitRelativePath || file.name,
    size: file.size,
    read: async () => {
      try {
        return { ok: true, data: new Uint8Array(await file.arrayBuffer()) };
      } catch {
        return { ok: false, issue: 'read_failed' };
      }
    },
  }));
}
