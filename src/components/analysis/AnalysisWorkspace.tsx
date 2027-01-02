import { useMemo } from 'react';
import { useGazeAnalysis } from '../../hooks/useGazeAnalysis';
import { useIntegrityReport } from '../../hooks/useIntegrity';
import type { StudyDataset } from '../../models';
import { buildAnalysisExportTables } from '../../services/analysisExports';
import { AnalysisExportsCard } from './AnalysisExportsCard';
import { AnalysisRunCard } from './AnalysisRunCard';
import { GazeFilesCard } from './GazeFilesCard';
import { GazeFindingsCard } from './GazeFindingsCard';
import { GazeMappingCard } from './GazeMappingCard';
import { GazeSectionsCard } from './GazeSectionsCard';
import { GazeValuesCard } from './GazeValuesCard';
import { LocalAoiComparisonCard } from './LocalAoiComparisonCard';
import { MeasurementSourceCard } from './MeasurementSourceCard';
import { PrintAttentionCard } from './PrintAttentionCard';
import { PupilExportCard } from './PupilExportCard';

/**
 * הכנת הנתונים לניתוח: ייבוא קובצי המבט ובדיקתם, הקשב לטקסט, הזכאות לפי השערה וקובצי
 * הניתוח. הכול מחושב מחדש מהקבצים, מהמיפוי, מהסקירות ומהבחירות, בפונקציות טהורות.
 *
 * כשריצת ניתוח פתוחה (שלב 14), החישוב נשען על ההחלטות השמורות בלבד: אישור מקומי שטרם
 * נשמר אינו נספר. כל החלטה שמורה נבדקת מחדש – מול הקבצים כשנבחרו, ואחרת מול ההקשר
 * וההגדרות השמורים עם הסכומים השמורים.
 */
export function AnalysisWorkspace({ dataset }: { dataset: StudyDataset }) {
  const gaze = useGazeAnalysis(dataset);
  const { analysis, saved, sections, options, analyses } = gaze;
  const { report: integrity } = useIntegrityReport(dataset, gaze);
  const { sessionSelections, cdiScoringVerified } = options;
  const savedByKey = useMemo(
    () =>
      new Map(
        (saved ?? []).flatMap((entry) => (entry.loaded === null ? [] : [[entry.loaded.key, entry] as const])),
      ),
    [saved],
  );
  const tables = useMemo(
    () => buildAnalysisExportTables(dataset, analyses, options, sections),
    [dataset, analyses, options, sections],
  );
  const controlled = useMemo(
    () =>
      saved === null
        ? null
        : {
            tables,
            analyses,
            sections,
            sessionSelections,
            cdiScoringVerified,
            verifiedSectionCount: saved.filter((entry) => entry.status === 'verified').length,
            storedSectionCount: saved.filter((entry) => entry.status === 'stored').length,
            outdatedSectionCount: saved.filter((entry) => entry.status === 'outdated').length,
          },
    [saved, tables, analyses, sections, sessionSelections, cdiScoringVerified],
  );
  return (
    <div className="space-y-5 md:space-y-6">
      <AnalysisRunCard dataset={dataset} analysis={analysis} saved={saved} />
      <MeasurementSourceCard />
      <PupilExportCard dataset={dataset} analysis={analysis} />
      <GazeFilesCard dataset={dataset} analysis={analysis} />
      <GazeMappingCard gaps={analysis.gaps} />
      <GazeValuesCard
        labelValues={analysis.labelValues}
        onReferenceValues={analysis.onReferenceValues}
        pupilLabels={analysis.pupilLabels}
      />
      <GazeSectionsCard dataset={dataset} analysis={analysis} saved={savedByKey} />
      <GazeFindingsCard analysis={analysis} />
      <LocalAoiComparisonCard dataset={dataset} analysis={analysis} />
      <PrintAttentionCard analyses={analyses} />
      <AnalysisExportsCard dataset={dataset} tables={tables} controlled={controlled} integrity={integrity} />
    </div>
  );
}
