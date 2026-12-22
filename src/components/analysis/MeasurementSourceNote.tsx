import { useGazeImport } from '../../hooks/useGazeImport';
import { MEASUREMENT_SOURCE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';

/** מקור המדידה של הערכים שמוצגים בכרטיס (שלב 18B). */
export function MeasurementSourceNote() {
  const { measurementSource } = useGazeImport();
  return (
    <p className="text-sm text-ink-2">
      מקור המדידה: <Badge tone="info">{MEASUREMENT_SOURCE_LABELS[measurementSource]}</Badge>
    </p>
  );
}
