import type { CloudEnrichment, StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { buildDemoPupilExport } from './demoPupilExport';
import { buildDemoTimeseries } from './demoRawExport';
import type { PupilSourceEntry } from './pupilExport';
import { buildStoredZip } from './zipWriter';

/*
 * "Pupil Cloud" סינתטי למשיכת נתונים בהדגמה (שלב 18D): ארכיונים שנבנים בדפדפן מנתוני
 * ההדגמה, במבנה המתועד של הייצוא. אין פנייה לרשת.
 */

async function zipOf(entries: readonly PupilSourceEntry[]): Promise<Uint8Array> {
  const files: { path: string; data: Uint8Array }[] = [];
  for (const entry of entries) {
    const read = await entry.read();
    if (read.ok) files.push({ path: entry.path, data: read.data });
  }
  return buildStoredZip(files);
}

export function demoRecordingArchive(dataset: StudyDataset, cloudId: string): Promise<Uint8Array | null> {
  const index = excludeArchived(dataset).recordings.findIndex((recording) => recording.pupilCloudId === cloudId);
  return index === -1 ? Promise.resolve(null) : zipOf(buildDemoTimeseries(cloudId, index));
}

/** ההעשרות של ההדגמה: אחת לכל ספר ושפה, בלי AOI של Pupil. המזהים בדויים בעליל. */
function demoEnrichments(dataset: StudyDataset): (CloudEnrichment & { entries: PupilSourceEntry[] })[] {
  const folders = new Map<string, PupilSourceEntry[]>();
  for (const entry of buildDemoPupilExport(dataset, { withAoi: false })) {
    const slash = entry.path.indexOf('/');
    const folder = entry.path.slice(0, slash);
    // ייצוא של העשרה אחת: הקבצים בשורש הארכיון.
    folders.set(folder, [...(folders.get(folder) ?? []), { ...entry, path: entry.path.slice(slash + 1) }]);
  }
  return [...folders.values()].map((entries, index) => ({
    enrichmentId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, 'e')}`,
    name: `העשרת הדגמה ${String(index + 1)}`,
    reportedType: 'reference-image-mapper',
    reportedStatus: 'success',
    entries,
  }));
}

export function listDemoEnrichments(dataset: StudyDataset): Promise<CloudEnrichment[]> {
  return Promise.resolve(
    demoEnrichments(dataset).map(({ enrichmentId, name, reportedType, reportedStatus }) => ({
      enrichmentId,
      name,
      reportedType,
      reportedStatus,
    })),
  );
}

export function demoEnrichmentArchive(dataset: StudyDataset, enrichmentId: string): Promise<Uint8Array | null> {
  const found = demoEnrichments(dataset).find((entry) => entry.enrichmentId === enrichmentId);
  return found === undefined ? Promise.resolve(null) : zipOf(found.entries);
}
