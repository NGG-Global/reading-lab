import { useMemo } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { StudyDataset } from '../../models';
import { analyzeGazeImport } from '../../services/gazeImport';
import { GazeFilesCard } from './GazeFilesCard';
import { GazeFindingsCard } from './GazeFindingsCard';
import { GazeMappingCard } from './GazeMappingCard';
import { GazeSectionsCard } from './GazeSectionsCard';
import { GazeValuesCard } from './GazeValuesCard';

/**
 * הכנת הנתונים לניתוח: ייבוא קובצי המבט ובדיקתם. הניתוח מחושב מחדש מהקבצים, מהמיפוי
 * ומהסקירות שבזיכרון, בפונקציה טהורה אחת.
 */
export function AnalysisWorkspace({ dataset }: { dataset: StudyDataset }) {
  const { files, settings, reviews } = useGazeImport();
  const analysis = useMemo(
    () => analyzeGazeImport(dataset, files, settings, reviews),
    [dataset, files, settings, reviews],
  );
  return (
    <div className="space-y-5 md:space-y-6">
      <GazeFilesCard dataset={dataset} analysis={analysis} />
      <GazeMappingCard gaps={analysis.gaps} />
      <GazeValuesCard labelValues={analysis.labelValues} onReferenceValues={analysis.onReferenceValues} />
      <GazeSectionsCard dataset={dataset} analysis={analysis} />
      <GazeFindingsCard analysis={analysis} />
    </div>
  );
}
