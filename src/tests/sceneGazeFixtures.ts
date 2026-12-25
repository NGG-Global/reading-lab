import type { ResearchFile } from '../models';
import type { ResearchFileMemory } from '../repositories';
import { buildDemoTimeseries } from '../services/demoRawExport';
import type { SceneGazeKind } from '../services/sceneGaze';
import { sha256Hex } from '../utils/sha256';

/** רשומה של קובץ גולמי שמור, עם ערכים סינתטיים. */
export function storedRawFile(
  id: string,
  kind: SceneGazeKind,
  recordingId: string,
  overrides: Partial<ResearchFile> = {},
): ResearchFile {
  return {
    id,
    kind,
    sha256: 'a'.repeat(64),
    byteSize: 100,
    mimeType: 'text/csv',
    source: 'pupil_recording_export',
    versionNumber: 1,
    replacesFileId: null,
    referenceImageId: null,
    mapperVariant: null,
    rowCount: 10,
    widthPx: null,
    heightPx: null,
    recordingIds: [recordingId],
    uploadStatus: 'stored',
    validation: 'unverified',
    processing: 'not_processed',
    uploadedBy: 'RA-01',
    reservedAt: '2026-12-25T08:00:00Z',
    storedAt: '2026-12-25T08:01:00Z',
    archivedAt: null,
    version: 2,
    ...overrides,
  };
}

const NAMES: Record<SceneGazeKind, string> = {
  raw_gaze: 'gaze.csv',
  raw_fixations: 'fixations.csv',
  scene_timestamps: 'world_timestamps.csv',
};

/** שומר במאגר שבזיכרון את הקבצים הסינתטיים של הקלטה. */
export async function storeRawFiles(
  memory: ResearchFileMemory,
  recordingId: string,
  pupilCloudId: string,
  kinds: readonly SceneGazeKind[] = ['raw_gaze', 'raw_fixations', 'scene_timestamps'],
): Promise<void> {
  const entries = buildDemoTimeseries(pupilCloudId, 0);
  for (const kind of kinds) {
    const result = await entries.find((entry) => entry.path.endsWith(`/${NAMES[kind]}`))?.read();
    if (!result?.ok) throw new Error(`no synthetic ${kind}`);
    const id = `file-${recordingId}-${kind}`;
    memory.files.push(
      storedRawFile(id, kind, recordingId, { sha256: await sha256Hex(result.data), byteSize: result.data.byteLength }),
    );
    memory.objects.set(id, result.data);
  }
}
