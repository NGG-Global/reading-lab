import type { DatasetChanges, StudyDataset } from '../models';

function upsert<T extends { id: string }>(current: readonly T[], incoming: readonly T[] = []): T[] {
  if (incoming.length === 0) return [...current];
  const replacements = new Map(incoming.map((record) => [record.id, record]));
  const existingIds = new Set(current.map((record) => record.id));
  return [
    ...current.map((record) => replacements.get(record.id) ?? record),
    ...incoming.filter((record) => !existingIds.has(record.id)),
  ];
}

/** מחזיר מערך נתונים חדש שבו יושמו השינויים. הקלט אינו משתנה. */
export function applyDatasetChanges(dataset: StudyDataset, changes: DatasetChanges): StudyDataset {
  const removedRecordingIds = new Set(changes.removedRecordingIds ?? []);
  return {
    ...dataset,
    origin: changes.origin ?? dataset.origin,
    participants: upsert(dataset.participants, changes.participants),
    sessions: upsert(dataset.sessions, changes.sessions),
    conditions: upsert(dataset.conditions, changes.conditions),
    recordings: upsert(dataset.recordings, changes.recordings).filter(
      (recording) => !removedRecordingIds.has(recording.id),
    ),
    questionnaires: upsert(dataset.questionnaires, changes.questionnaires),
    tasks: upsert(dataset.tasks, changes.tasks),
    pageTurnCodings: upsert(dataset.pageTurnCodings, changes.pageTurnCodings),
    h3Decisions: upsert(dataset.h3Decisions, changes.h3Decisions),
    stimulusEditions: upsert(dataset.stimulusEditions, changes.stimulusEditions),
    referenceImages: upsert(dataset.referenceImages, changes.referenceImages),
    spreadSegments: upsert(dataset.spreadSegments, changes.spreadSegments),
    analysisRuns: upsert(dataset.analysisRuns, changes.analysisRuns),
    analysisSourceFiles: upsert(dataset.analysisSourceFiles, changes.analysisSourceFiles),
    analysisLabelAssignments: upsert(dataset.analysisLabelAssignments, changes.analysisLabelAssignments),
    analysisReferenceConfirmations: upsert(
      dataset.analysisReferenceConfirmations,
      changes.analysisReferenceConfirmations,
    ),
    analysisCoordinateVerifications: upsert(
      dataset.analysisCoordinateVerifications,
      changes.analysisCoordinateVerifications,
    ),
    analysisAoiVersions: upsert(dataset.analysisAoiVersions, changes.analysisAoiVersions),
    aoiSets: upsert(dataset.aoiSets, changes.aoiSets),
    spreadDecisions:
      dataset.spreadDecisions === null ? null : upsert(dataset.spreadDecisions, changes.spreadDecisions),
    editionStructures:
      dataset.editionStructures === null ? null : upsert(dataset.editionStructures, changes.editionStructures),
    integrityDecisions:
      dataset.integrityDecisions === null ? null : upsert(dataset.integrityDecisions, changes.integrityDecisions),
    analysisSectionReviews: upsert(dataset.analysisSectionReviews, changes.analysisSectionReviews),
    analysisSessionChoices: upsert(dataset.analysisSessionChoices, changes.analysisSessionChoices),
    analysisExports: upsert(dataset.analysisExports, changes.analysisExports),
  };
}
