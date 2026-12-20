import { useMemo } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { StudyDataset } from '../../models';
import { assessAnalysis, buildAnalysisExportTables } from '../../services/analysisExports';
import { analyzeGazeImport } from '../../services/gazeImport';
import { AnalysisExportsCard } from './AnalysisExportsCard';
import { GazeFilesCard } from './GazeFilesCard';
import { GazeFindingsCard } from './GazeFindingsCard';
import { GazeMappingCard } from './GazeMappingCard';
import { GazeSectionsCard } from './GazeSectionsCard';
import { GazeValuesCard } from './GazeValuesCard';
import { PrintAttentionCard } from './PrintAttentionCard';
import { PupilExportCard } from './PupilExportCard';

/**
 * הכנת הנתונים לניתוח: ייבוא קובצי המבט ובדיקתם, הקשב לטקסט, הזכאות לפי השערה וקובצי
 * הניתוח. הכול מחושב מחדש מהקבצים, מהמיפוי, מהסקירות ומהבחירות שבזיכרון, בפונקציות טהורות.
 */
export function AnalysisWorkspace({ dataset }: { dataset: StudyDataset }) {
  const { files, settings, reviews, sessionSelections, cdiScoringVerified, pupilGroups, referenceConfirmations } =
    useGazeImport();
  const pupil = useMemo(
    () => ({ groups: pupilGroups, confirmations: referenceConfirmations }),
    [pupilGroups, referenceConfirmations],
  );
  const analysis = useMemo(
    () => analyzeGazeImport(dataset, files, settings, reviews, pupil),
    [dataset, files, settings, reviews, pupil],
  );
  const options = useMemo(
    () => ({ sessionSelections, cdiScoringVerified }),
    [sessionSelections, cdiScoringVerified],
  );
  const analyses = useMemo(
    () => assessAnalysis(dataset, analysis.sections, options),
    [dataset, analysis.sections, options],
  );
  const tables = useMemo(
    () => buildAnalysisExportTables(dataset, analyses, options),
    [dataset, analyses, options],
  );
  return (
    <div className="space-y-5 md:space-y-6">
      <PupilExportCard dataset={dataset} analysis={analysis} />
      <GazeFilesCard dataset={dataset} analysis={analysis} />
      <GazeMappingCard gaps={analysis.gaps} />
      <GazeValuesCard
        labelValues={analysis.labelValues}
        onReferenceValues={analysis.onReferenceValues}
        pupilLabels={analysis.pupilLabels}
      />
      <GazeSectionsCard dataset={dataset} analysis={analysis} />
      <GazeFindingsCard analysis={analysis} />
      <PrintAttentionCard analyses={analyses} />
      <AnalysisExportsCard tables={tables} />
    </div>
  );
}
