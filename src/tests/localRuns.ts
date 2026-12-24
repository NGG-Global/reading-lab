import type { StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories/applyChanges';
import { assessAnalysis, buildAnalysisExportTables } from '../services/analysisExports';
import {
  buildRunCreation,
  countableSavedSections,
  createRunOverrides,
  persistedReviewLookup,
  planRunSave,
  resolveRunState,
  resolveSavedSections,
  runRecordsOf,
  type RunOverrides,
} from '../services/analysisRuns';
import { analyzeGazeImport } from '../services/gazeImport';
import type { PupilExportGroup } from '../services/pupilExport';
import { at } from './fixtures';
import { canonicalSettings } from './gazeFixtures';
import { approveAll, versionsOf, type LocalInput } from './localFixtures';

/** יצירה, שמירה ופתיחה של ריצת `local_aoi` בזיכרון, באותן פונקציות של העמוד. */

const CTX = { researcherCode: 'RA-01', now: new Date('2026-12-22T10:00:00.000Z') };

export function recordsOf(dataset: StudyDataset, runId: string) {
  const records = runRecordsOf(dataset, runId);
  if (records === null) throw new Error('no run');
  return records;
}

export function openRun(
  dataset: StudyDataset,
  runId: string,
  groups: readonly PupilExportGroup[],
  overrides: RunOverrides = createRunOverrides(),
  localReviews: ReturnType<typeof approveAll> = {},
) {
  const records = recordsOf(dataset, runId);
  const effective = resolveRunState(records, overrides, [], groups);
  const analysis = analyzeGazeImport(
    dataset,
    [],
    effective.settings,
    localReviews,
    { groups, confirmations: effective.confirmations },
    persistedReviewLookup(dataset, records),
    { source: records.run.measurementSource, verifications: effective.verifications },
  );
  const saved = resolveSavedSections(dataset, records, analysis, localReviews);
  const sections = countableSavedSections(saved);
  const options = { sessionSelections: effective.sessionSelections, cdiScoringVerified: effective.cdiScoringVerified };
  const analyses = assessAnalysis(dataset, sections, options);
  return { records, effective, analysis, saved, sections, analyses, tables: buildAnalysisExportTables(dataset, analyses, options, sections) };
}

export function saveRun(
  dataset: StudyDataset,
  runId: string,
  groups: readonly PupilExportGroup[],
  localReviews: ReturnType<typeof approveAll>,
  overrides: RunOverrides = createRunOverrides(),
) {
  const { records, effective, analysis } = openRun(dataset, runId, groups, overrides, localReviews);
  return planRunSave({
    dataset,
    records,
    versions: versionsOf(dataset),
    overrides,
    localReviews,
    effective,
    analysis,
    files: [],
    groups,
    ...CTX,
  });
}

/** ריצה שמורה שכל המקטעים שלה אושרו. */
export function createSavedRun(source: StudyDataset, groups: readonly PupilExportGroup[], input: LocalInput) {
  const creation = buildRunCreation(
    source,
    'LOCAL-1',
    {
      measurementSource: 'local_aoi',
      settings: canonicalSettings(),
      confirmations: input.pupil.confirmations,
      verifications: input.measurement.verifications,
      sessionSelections: {},
      cdiScoringVerified: true,
      groups,
    },
    CTX,
  );
  const runId = at(creation.analysisRuns ?? [], 0).id;
  const created = applyDatasetChanges(source, creation);
  const plan = saveRun(created, runId, groups, approveAll(openRun(created, runId, groups).analysis));
  return { creation, runId, created, plan, dataset: applyDatasetChanges(created, plan.changes) };
}
