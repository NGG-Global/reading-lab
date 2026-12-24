import { useMemo } from 'react';
import type { StudyDataset } from '../../models';
import { buildAoiMetrics } from '../../services/aoiMetrics';
import type { FixationObservation } from '../../services/fixationDataset';
import type { PupilGroupReport } from '../../services/gazeImport';
import { viewableImages } from '../../services/observationView';
import { formatNumber } from '../../utils/format';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { AoiMetricsTable } from './AoiMetricsTable';
import { VisualExplorer } from './VisualExplorer';

interface RegionsTabProps {
  dataset: StudyDataset;
  reports: readonly PupilGroupReport[];
  observations: readonly FixationObservation[];
  /** התצפיות אחרי הסינון של לשונית הקיבועים. */
  rows: readonly FixationObservation[];
  onOpen: (key: string) => void;
}

/** התצוגות על הספר והסיכום לפי אזור, על התצפיות המסוננות. */
export function RegionsTab({ dataset, reports, observations, rows, onOpen }: RegionsTabProps) {
  const images = useMemo(() => viewableImages(dataset, reports, observations), [dataset, reports, observations]);
  const metrics = useMemo(() => buildAoiMetrics(rows), [rows]);
  return (
    <div className="space-y-5">
      {rows.length === observations.length ? null : (
        <p role="status" className="text-sm text-ink-2">
          מוצגות {formatNumber(rows.length)} תצפיות מתוך {formatNumber(observations.length)}, לפי הסינון שנבחר בלשונית הפיקסציות.
        </p>
      )}
      <Card title="קיבועים על הספר" headingId="visual-heading" description="המיקום הוא בפיקסלים של תמונת הייחוס, ואינו תלוי בהגדלה או בגודל המסך. בחירה בקיבוע פותחת את פרטיו.">
        <VisualExplorer images={images} rows={rows} onOpen={onOpen} />
      </Card>
      <Card
        title="סיכום לפי אזור"
        headingId="regions-heading"
        description="שורה לכל הקלטה, תמונה, קטגוריה וצירוף אזורים. קיבוע בשני אזורים חופפים נספר פעם אחת. הסכומים שנכללו הם אלה שנכנסים לקשב לטקסט."
      >
        {metrics.length === 0 ? (
          <EmptyState compact title="אין תצפיות שמתאימות לסינון" description="אפשר להרחיב את הסינון או לנקות אותו." />
        ) : (
          <AoiMetricsTable rows={metrics} />
        )}
      </Card>
    </div>
  );
}
