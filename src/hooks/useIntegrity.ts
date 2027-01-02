import { useContext, useMemo } from 'react';
import type { CoverageModel, StudyDataset } from '../models';
import { buildIntegrityReport, type IntegrityReport } from '../services/dataIntegrity';
import { IntegrityContext, type IntegrityViewValue } from './integrityContext';
import { useCoverageModel } from './useCoverage';
import type { GazeAnalysisState } from './useGazeAnalysis';

/** הסינון והקיבוץ של העמוד. יש להשתמש בתוך `IntegrityProvider`. */
export function useIntegrityView(): IntegrityViewValue {
  const value = useContext(IntegrityContext);
  if (value === null) throw new Error('useIntegrityView must be used within IntegrityProvider');
  return value;
}

/** דוח התקינות של אותו ניתוח שמוצג ומיוצא. אין לחשב אותו ממקור אחר. */
export function useIntegrityReport(dataset: StudyDataset, gaze: GazeAnalysisState): { report: IntegrityReport; model: CoverageModel } {
  const { model, measurement } = useCoverageModel(dataset, gaze);
  const { analyses, sections } = gaze;
  const report = useMemo(
    () => buildIntegrityReport({ dataset, model, measurement, analyses, sections }),
    [dataset, model, measurement, analyses, sections],
  );
  return useMemo(() => ({ report, model }), [report, model]);
}
