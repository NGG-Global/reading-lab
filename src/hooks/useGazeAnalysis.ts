import { useMemo } from 'react';
import type { GazeCoordinateVerification, StudyDataset } from '../models';
import { assessAnalysis, type AnalysisOptions, type ChildAnalysis } from '../services/analysisExports';
import { countableSavedSections, resolveSavedSections, type SavedSection } from '../services/analysisRuns';
import { analyzeGazeImport, type GazeAnalysis } from '../services/gazeImport';
import type { CountableSection } from '../services/printAttention';
import { markReplacedSources } from '../services/pupilStorage';
import { replacedGroupShas } from '../services/researchFiles';
import { useGazeImport } from './useGazeImport';
import { useResearchFiles } from './useResearchFiles';

export interface GazeAnalysisState {
  analysis: GazeAnalysis;
  /** ההחלטות השמורות של הריצה הפתוחה. `null` – עבודה מקומית. */
  saved: readonly SavedSection[] | null;
  sections: readonly CountableSection[];
  options: AnalysisOptions;
  analyses: readonly ChildAnalysis[];
  verifications: Readonly<Record<string, GazeCoordinateVerification>>;
}

/**
 * הניתוח של הקבצים הפתוחים, כפי שעמוד ההכנה לניתוח ועמוד נתוני המבט מציגים אותו: אותם
 * קבצים, אותן החלטות ואותם כללים. אין לחשב אותו במקום אחר.
 */
export function useGazeAnalysis(dataset: StudyDataset): GazeAnalysisState {
  const {
    files,
    settings,
    reviews,
    sessionSelections,
    cdiScoringVerified,
    pupilGroups,
    referenceConfirmations,
    runRecords,
    persistedReviews,
    measurementSource,
    coordinateVerifications,
  } = useGazeImport();
  const { snapshot } = useResearchFiles();
  const replaced = useMemo(() => replacedGroupShas(snapshot), [snapshot]);
  const measurement = useMemo(
    () => ({ source: measurementSource, verifications: coordinateVerifications }),
    [measurementSource, coordinateVerifications],
  );
  const pupil = useMemo(
    () => ({ groups: pupilGroups, confirmations: referenceConfirmations }),
    [pupilGroups, referenceConfirmations],
  );
  const analysis = useMemo(
    () =>
      markReplacedSources(
        analyzeGazeImport(dataset, files, settings, reviews, pupil, persistedReviews, measurement),
        replaced,
      ),
    [dataset, files, settings, reviews, pupil, persistedReviews, measurement, replaced],
  );
  const saved = useMemo(
    () => (runRecords === null ? null : resolveSavedSections(dataset, runRecords, analysis, reviews, replaced)),
    [dataset, runRecords, analysis, reviews, replaced],
  );
  const sections: readonly CountableSection[] = useMemo(
    () => (saved === null ? analysis.sections : countableSavedSections(saved)),
    [saved, analysis.sections],
  );
  const options = useMemo(
    () => ({ sessionSelections, cdiScoringVerified }),
    [sessionSelections, cdiScoringVerified],
  );
  const analyses = useMemo(() => assessAnalysis(dataset, sections, options), [dataset, sections, options]);
  return useMemo(
    () => ({ analysis, saved, sections, options, analyses, verifications: coordinateVerifications }),
    [analysis, saved, sections, options, analyses, coordinateVerifications],
  );
}
