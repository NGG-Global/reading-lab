import { useContext, useMemo } from 'react';
import type { CoverageIssue, CoverageModel, CoverageRegistryState, ResearchFileSnapshot, StudyDataset } from '../models';
import { buildCoverage } from '../services/coverage';
import type { CoverageMeasurementInput } from '../services/coverageEvidence';
import { buildCoverageIssues } from '../services/coverageIssues';
import { buildReadiness, type ChildReadiness } from '../services/coverageReadiness';
import { summarizeCoverage, type CoverageSummary } from '../services/coverageSummary';
import { buildEnrichmentInventory, type EnrichmentInventoryRow } from '../services/enrichmentInventory';
import { CoverageContext, type CoverageValue } from './coverageContext';
import { useCanSeeRawFiles } from './useCanSeeRawFiles';
import { useGazeAnalysis, type GazeAnalysisState } from './useGazeAnalysis';
import { useGazeImport } from './useGazeImport';
import { useResearchFiles } from './useResearchFiles';

/** מצב העמוד (לשונית, סינון, קיבוץ). יש להשתמש בתוך `CoverageProvider`. */
export function useCoverageView(): CoverageValue {
  const value = useContext(CoverageContext);
  if (value === null) throw new Error('useCoverageView must be used within CoverageProvider');
  return value;
}

export interface CoverageState {
  dataset: StudyDataset;
  model: CoverageModel;
  readiness: readonly ChildReadiness[];
  summary: CoverageSummary;
  issues: readonly CoverageIssue[];
  inventory: readonly EnrichmentInventoryRow[];
  registry: CoverageRegistryState;
  snapshot: ResearchFileSnapshot | null;
  gaze: GazeAnalysisState;
}

/**
 * מודל הכיסוי מאותו ניתוח שעמוד ההכנה לניתוח מציג. נטענים כאן מטא-נתונים ורשומות בלבד:
 * אף קובץ אינו יורד. בלי ריצה פתוחה ובלי קבצים פתוחים המדידה היא `null`.
 */
export function useCoverageModel(dataset: StudyDataset, gaze: GazeAnalysisState) {
  const { activeRun, runRecords, files, pupilGroups } = useGazeImport();
  const { status, snapshot: stored } = useResearchFiles();
  const canSeeFiles = useCanSeeRawFiles();
  const registry: CoverageRegistryState = !canSeeFiles ? 'denied' : status === 'ready' ? 'ready' : status === 'loading' ? 'loading' : 'unavailable';
  const snapshot = registry === 'ready' ? stored : null;
  const { analysis, saved, verifications } = gaze;
  const hasMeasurement = activeRun !== null || files.length > 0 || pupilGroups.length > 0;
  const measurement = useMemo<CoverageMeasurementInput | null>(
    () => (hasMeasurement ? { analysis, saved, records: runRecords } : null),
    [hasMeasurement, analysis, saved, runRecords],
  );
  const verifiedGroups = useMemo(() => new Set(Object.keys(verifications)), [verifications]);
  const model = useMemo(() => buildCoverage({ dataset, measurement, snapshot, registry }), [dataset, measurement, snapshot, registry]);
  return { model, measurement, registry, snapshot, verifiedGroups };
}

/** כל הנתונים הנגזרים של עמוד הכיסוי. */
export function useCoverageState(dataset: StudyDataset): CoverageState {
  const gaze = useGazeAnalysis(dataset);
  const { analyses } = gaze;
  const { model, measurement, registry, snapshot, verifiedGroups } = useCoverageModel(dataset, gaze);
  const readiness = useMemo(() => buildReadiness(dataset, model, analyses), [dataset, model, analyses]);
  const summary = useMemo(
    () => summarizeCoverage({ dataset, model, readiness, measurement, snapshot, registry, verifiedGroups }),
    [dataset, model, readiness, measurement, snapshot, registry, verifiedGroups],
  );
  const issues = useMemo(() => buildCoverageIssues(dataset, model.rows, readiness), [dataset, model, readiness]);
  const inventory = useMemo(
    () => buildEnrichmentInventory({ dataset, measurement, snapshot, registry, verifiedGroups }),
    [dataset, measurement, snapshot, registry, verifiedGroups],
  );
  return useMemo(
    () => ({ dataset, model, readiness, summary, issues, inventory, registry, snapshot, gaze }),
    [dataset, model, readiness, summary, issues, inventory, registry, snapshot, gaze],
  );
}
