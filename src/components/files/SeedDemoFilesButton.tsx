import { FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import type { UploadItem } from '../../hooks/researchFilesContext';
import { buildDemoPupilExport } from '../../services/demoPupilExport';
import { buildDemoRawExport } from '../../services/demoRawExport';
import { buildDemoReferenceImageFiles } from '../../services/demoStimuli';
import { readPupilEntries } from '../../services/pupilExport';
import {
  matchStorage,
  newEnrichmentRecord,
  readRawRecordingExport,
  storableFilesOf,
  storageRequest,
  storedEnrichmentOf,
  type StorableFile,
} from '../../services/pupilStorage';
import { findActiveCopy, stimulusImageRequest } from '../../services/researchFiles';
import { RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';

/** מילוי מאגר ההדגמה בקבצים סינתטיים, באותו מסלול שמירה של קבצים אמיתיים. בהדגמה בלבד. */
export function SeedDemoFilesButton({ dataset }: { dataset: StudyDataset }) {
  const { snapshot, upload, createEnrichment, storage, isUploading } = useResearchFiles();
  const [busy, setBusy] = useState(false);
  if (storage !== 'memory' || snapshot === null) return null;

  const itemOf = (file: StorableFile): UploadItem | null => {
    const { recordingIds, blocker } = matchStorage(dataset, file);
    return blocker !== null
      ? null
      : {
          label: RESEARCH_FILE_KIND_LABELS[file.kind],
          byteSize: file.byteSize,
          request: storageRequest(file, recordingIds, { snapshot, replaces: null }),
        };
  };
  const isNew = (item: UploadItem) => findActiveCopy(snapshot.files, item.request.kind, item.request.sha256) === null;

  const seed = async () => {
    const images = new Map(dataset.referenceImages.map((image) => [image.sha256, image]));
    const stimuli = buildDemoReferenceImageFiles(dataset.stimulusEditions, dataset.referenceImages).flatMap((png): UploadItem[] => {
      const image = images.get(png.sha256);
      if (image === undefined) return [];
      return [{ label: RESEARCH_FILE_KIND_LABELS.stimulus_image, byteSize: png.bytes.byteLength, request: stimulusImageRequest(image, png.bytes, 'stimulus_set') }];
    });
    const raw = await readRawRecordingExport(buildDemoRawExport(dataset));
    const single = [...stimuli, ...raw.files.flatMap((file) => itemOf(file) ?? [])].filter(isNew);
    if (single.length > 0) await upload(single);
    const { groups } = await readPupilEntries(buildDemoPupilExport(dataset, { withAoi: false }), 'folder');
    for (const group of groups) {
      if (storedEnrichmentOf(snapshot, group.id) !== null) continue;
      const files = storableFilesOf(group);
      const items = files.map(itemOf);
      if (items.includes(null)) continue;
      await upload(items.filter((item) => item !== null), () =>
        createEnrichment(newEnrichmentRecord(group, files.map((file) => file.sha256), null)),
      );
    }
  };

  return (
    <Button
      size="sm"
      icon={<FlaskConical size={15} aria-hidden="true" />}
      disabled={busy || isUploading}
      onClick={() => {
        setBusy(true);
        void seed().then(() => {
          setBusy(false);
        });
      }}
    >
      טעינת קבצים סינתטיים להדגמה
    </Button>
  );
}
