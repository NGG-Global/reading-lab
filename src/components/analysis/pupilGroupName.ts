import type { PupilExportGroup, PupilExportSource } from '../../services/pupilExport';

export const PUPIL_SOURCE_LABELS: Record<PupilExportSource, string> = {
  files: 'קבצים שנבחרו יחד',
  zip: 'קובץ ZIP',
  folder: 'תיקייה',
};

/** שם התיקייה במסך: התיקייה, אחרת שם הארכיון, אחרת סוג הבחירה. */
export function pupilGroupName(group: PupilExportGroup): string {
  if (group.folder !== '') return group.folder;
  if (group.archiveName !== null && group.archiveName !== '') return group.archiveName;
  return PUPIL_SOURCE_LABELS[group.source];
}
