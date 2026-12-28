import type { PupilExportGroup, PupilExportSource } from '../../services/pupilExport';

export const PUPIL_SOURCE_LABELS: Record<PupilExportSource, string> = {
  files: 'קבצים שנבחרו יחד',
  zip: 'קובץ ZIP',
  folder: 'תיקייה',
  stored: 'ייצוא שמור במאגר',
};

/** שם של ייצוא שמור: תחילת הגיבוב שלו, משום ששם התיקייה המקורי אינו נשמר. */
export function storedExportName(groupSha256: string): string {
  return `ייצוא שמור ${groupSha256.slice(0, 8)}`;
}

/** שם התיקייה במסך: התיקייה, אחרת שם הארכיון, אחרת סוג הבחירה. */
export function pupilGroupName(group: PupilExportGroup): string {
  if (group.folder !== '') return group.folder;
  if (group.archiveName !== null && group.archiveName !== '') return group.archiveName;
  if (group.source === 'stored') return storedExportName(group.id);
  return PUPIL_SOURCE_LABELS[group.source];
}

/** שם של ייצוא לפי תוכנו, גם כשאינו שמור במאגר. */
export function exportName(groupSha256: string): string {
  return `ייצוא ${groupSha256.slice(0, 8)}`;
}
