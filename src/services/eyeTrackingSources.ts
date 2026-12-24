import type { ResearchEnrichment, ResearchFile, ResearchFileSnapshot, StudyDataset } from '../models';
import { recordingKeyFor } from './analysisExports';
import { excludeArchived } from './archive';
import { isChild } from './participants';
import type { RecordingStarts } from './fixationColumns';
import type { PupilExportGroup } from './pupilExport';
import type { RawSampleKind } from './rawEyeTracking';
import { filesOfEnrichment, isAvailableFile, replacedEnrichmentIds } from './researchFiles';

/**
 * מספר הקיבועים המרבי שהעמוד פותח בביקור. נקבע לפי המדידות שב-`docs/data-model.md`:
 * מעבר אליו החישוב והזיכרון חורגים ממה שסביר בטאבלט.
 */
export const MAX_OPEN_FIXATIONS = 500_000;

export interface StoredExportRow {
  enrichment: ResearchEnrichment;
  participantCodes: string[];
  recordingKeys: string[];
  /** מספר הקיבועים לפי המרשם. `null` – לא נרשם. */
  rowCount: number | null;
  isOpen: boolean;
}

/** קוד הנבדק/ת ומפתח ההקלטה של כל הקלטה פעילה, לפי מזהה ההקלטה. */
function recordingNames(source: StudyDataset): Map<string, { code: string; key: string }> {
  const dataset = excludeArchived(source);
  const codes = new Map(dataset.participants.flatMap((entry) => (isChild(entry) ? [[entry.id, entry.code] as const] : [])));
  const children = new Map(dataset.sessions.map((session) => [session.id, session.childId]));
  return new Map(
    dataset.recordings.flatMap((recording) => {
      const code = codes.get(children.get(recording.sessionId) ?? '');
      const key = recordingKeyFor(dataset, recording);
      return code === undefined || key === null ? [] : [[recording.id, { code, key }] as const];
    }),
  );
}

/** הייצואים השמורים שניתן לפתוח: פעילים, ושלא הוחלפו בייצוא חדש יותר. */
export function storedExportRows(
  dataset: StudyDataset,
  snapshot: ResearchFileSnapshot,
  openIds: ReadonlySet<string>,
): StoredExportRow[] {
  const names = recordingNames(dataset);
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  return snapshot.enrichments
    .filter((entry) => entry.archivedAt === null && !replaced.has(entry.id))
    .map((enrichment) => {
      const { files } = filesOfEnrichment(snapshot.files, enrichment);
      const recordings = [...new Set(files.flatMap((file) => file.recordingIds))].flatMap((id) => names.get(id) ?? []);
      return {
        enrichment,
        participantCodes: [...new Set(recordings.map((entry) => entry.code))].sort(),
        recordingKeys: [...new Set(recordings.map((entry) => entry.key))].sort(),
        rowCount: files.find((file) => file.kind === 'mapped_fixations')?.rowCount ?? null,
        isOpen: openIds.has(enrichment.groupSha256),
      };
    })
    .sort((a, b) => (a.recordingKeys[0] ?? '').localeCompare(b.recordingKeys[0] ?? '', 'en', { numeric: true }));
}

export interface RawFileRow {
  file: ResearchFile;
  kind: RawSampleKind;
  participantCode: string;
  recordingKey: string;
}

/** הקבצים הגולמיים הזמינים, שורה לכל הקלטה וסוג. */
export function rawFileRows(dataset: StudyDataset, snapshot: ResearchFileSnapshot): RawFileRow[] {
  const names = recordingNames(dataset);
  return snapshot.files
    .flatMap((file): RawFileRow[] => {
      if ((file.kind !== 'raw_fixations' && file.kind !== 'raw_gaze') || !isAvailableFile(file)) return [];
      const name = names.get(file.recordingIds[0] ?? '');
      return name === undefined ? [] : [{ file, kind: file.kind, participantCode: name.code, recordingKey: name.key }];
    })
    .sort((a, b) => a.recordingKey.localeCompare(b.recordingKey, 'en', { numeric: true }) || a.kind.localeCompare(b.kind));
}

/** קובצי האירועים של ההקלטות שבייצואים הפתוחים, שזמן ההתחלה שלהן טרם נקרא. */
export function startFilesToRead(
  dataset: StudyDataset,
  snapshot: ResearchFileSnapshot,
  groups: readonly PupilExportGroup[],
  starts: RecordingStarts,
): ResearchFile[] {
  const open = new Set(
    snapshot.enrichments
      .filter((entry) => groups.some((group) => group.id === entry.groupSha256))
      .flatMap((entry) => filesOfEnrichment(snapshot.files, entry).files.flatMap((file) => file.recordingIds)),
  );
  const refs = new Map(dataset.recordings.map((recording) => [recording.id, recording.pupilCloudId]));
  const seen = new Set<string>();
  return snapshot.files.filter((file) => {
    const id = file.recordingIds[0];
    if (file.kind !== 'raw_events' || !isAvailableFile(file) || id === undefined || !open.has(id) || seen.has(id)) return false;
    const ref = refs.get(id);
    if (ref !== null && ref !== undefined && starts.has(ref)) return false;
    seen.add(id);
    return true;
  });
}

/** קובץ האירועים של הקלטה, שממנו נקרא זמן ההתחלה שלה. */
export function eventsFileOf(snapshot: ResearchFileSnapshot, recordingId: string | undefined): ResearchFile | null {
  if (recordingId === undefined) return null;
  return (
    snapshot.files.find((file) => file.kind === 'raw_events' && file.recordingIds.includes(recordingId) && isAvailableFile(file)) ?? null
  );
}
