import { useMemo } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { StudyDataset } from '../../models';
import { assessAnalysis, buildAnalysisExportTables } from '../../services/analysisExports';
import { countableSavedSections, resolveSavedSections } from '../../services/analysisRuns';
import { analyzeGazeImport } from '../../services/gazeImport';
import type { CountableSection } from '../../services/printAttention';
import { markReplacedSources } from '../../services/pupilStorage';
import { replacedGroupShas } from '../../services/researchFiles';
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
  const savedByKey = useMemo(
    () =>
      new Map(
        (saved ?? []).flatMap((entry) => (entry.loaded === null ? [] : [[entry.loaded.key, entry] as const])),
      ),
    [saved],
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
      <AnalysisExportsCard dataset={dataset} tables={tables} controlled={controlled} />
    </div>
  );
}
