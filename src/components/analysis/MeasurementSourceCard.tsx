import { useGazeImport } from '../../hooks/useGazeImport';
import { MEASUREMENT_SOURCE_LABELS, MEASUREMENT_SOURCE_OPTIONS } from '../../utils/labels';
import { Card } from '../ui/Card';
import { ChoiceGroup } from '../ui/ChoiceGroup';

/**
 * מקור המדידה של העמוד (שלב 18B). בריצה פתוחה הוא קבוע ומוצג בלבד; בלי ריצה הוא נבחר כאן
 * לעבודה המקומית. המקור לעולם אינו מוחלף מעצמו, גם כשהוא אינו מאפשר מדידה.
 */
export function MeasurementSourceCard() {
  const { measurementSource, setMeasurementSource, activeRun } = useGazeImport();
  return (
    <Card
      title="מקור המדידה"
      headingId="measurement-source-heading"
      description="המקור שלפיו נקבעת הקטגוריה של כל קיבוע, ומכאן כל הסכומים, האישורים וקובצי הניתוח. שני המקורות אינם מעורבבים, והמערכת אינה מחליפה מקור אחד באחר."
    >
      {activeRun === null ? (
        <div className="space-y-2">
          <ChoiceGroup
            legend="מקור המדידה לעבודה ללא ריצה שמורה"
            name="workspace-measurement-source"
            options={MEASUREMENT_SOURCE_OPTIONS}
            value={measurementSource}
            onChange={setMeasurementSource}
          />
          <p className="text-xs leading-relaxed text-ink-2">
            אישור של מקטע תקף רק למקור שבו ניתן. ביצירת ריצת ניתוח המקור נבחר שוב במפורש, ואינו ניתן לשינוי לאחר מכן.
          </p>
        </div>
      ) : (
        <p className="text-sm text-ink">
          <strong className="font-semibold">{MEASUREMENT_SOURCE_LABELS[measurementSource]}</strong> – נקבע ביצירת הריצה{' '}
          <bdi>{activeRun.code}</bdi> ואינו ניתן לשינוי. למדידה ממקור אחר יש ליצור ריצה חדשה.
        </p>
      )}
      {measurementSource === 'local_aoi' ? (
        <p className="mt-3 text-sm leading-relaxed text-ink-2">
          נדרשים קובץ הקיבועים ותמונת הייחוס של ההעשרה. קובצי ה-AOI של Pupil Cloud ושיוך התוויות אינם נדרשים ואינם
          משפיעים על הסכומים. המיפוי הכללי אינו מתאים למקור זה, כי אין בו מיקום מאומת על תמונת הייחוס.
        </p>
      ) : null}
    </Card>
  );
}
