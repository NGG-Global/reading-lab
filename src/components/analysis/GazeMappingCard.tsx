import { Wand2 } from 'lucide-react';
import { useGazeImport } from '../../hooks/useGazeImport';
import type { AoiMetricsField, FixationField, GazeFileKind, GazeTimeUnit } from '../../models';
import {
  AOI_METRICS_FIELDS,
  FIXATION_FIELDS,
  GAZE_TIME_UNITS,
  listGazeHeaders,
  REQUIRED_AOI_METRICS_FIELDS,
  REQUIRED_FIXATION_FIELDS,
  suggestGazeColumns,
  type GazeSettingsGap,
} from '../../services/gazeImport';
import {
  AOI_METRICS_FIELD_LABELS,
  FIXATION_FIELD_LABELS,
  GAZE_FILE_KIND_LABELS,
  GAZE_TIME_UNIT_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

const NOT_MAPPED = '';
const NO_UNIT = '' as const;

function gapText(gap: GazeSettingsGap): string {
  switch (gap.kind) {
    case 'fixation_column':
      return `קובץ הקיבועים: ${FIXATION_FIELD_LABELS[gap.field]}`;
    case 'metrics_column':
      return `קובץ הסיכומים: ${AOI_METRICS_FIELD_LABELS[gap.field]}`;
    case 'duration_unit':
      return 'יחידת המשך בקובץ הקיבועים';
    case 'start_unit':
      return 'יחידת זמן ההתחלה בקובץ הקיבועים';
    case 'metrics_unit':
      return 'יחידת הסכום בקובץ הסיכומים';
  }
}

function UnitSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: GazeTimeUnit | null;
  onChange: (unit: GazeTimeUnit | null) => void;
}) {
  const options: { value: GazeTimeUnit | typeof NO_UNIT; label: string }[] = [
    { value: NO_UNIT, label: 'לא נבחרה' },
    ...GAZE_TIME_UNITS.map((unit) => ({ value: unit, label: GAZE_TIME_UNIT_LABELS[unit] })),
  ];
  return (
    <Field label={label}>
      {(control) => (
        <SelectInput
          {...control}
          value={value ?? NO_UNIT}
          options={options}
          onChange={(selected) => {
            onChange(selected === NO_UNIT ? null : selected);
          }}
        />
      )}
    </Field>
  );
}

/**
 * מיפוי מפורש של עמודות הקבצים לשדות היישום ובחירת יחידות הזמן. אין מיפוי לפי ניחוש:
 * ההצעה האוטומטית מתאימה רק כותרת שזהה בדיוק לשם השדה.
 */
export function GazeMappingCard({ gaps }: { gaps: readonly GazeSettingsGap[] }) {
  const { files, settings, updateSettings } = useGazeImport();
  const kinds: GazeFileKind[] = (['fixations', 'aoi_metrics'] as const).filter((kind) =>
    files.some((file) => file.kind === kind),
  );
  if (kinds.length === 0) return null;

  const columnSelect = <F extends FixationField | AoiMetricsField>(
    kind: GazeFileKind,
    field: F,
    label: string,
    required: boolean,
    value: string | undefined,
    onChange: (header: string | undefined) => void,
  ) => {
    const headers = listGazeHeaders(files, kind);
    const options = [
      { value: NOT_MAPPED, label: required ? 'לא נבחרה (חובה)' : 'לא ממופה' },
      ...headers.filter((header) => header !== NOT_MAPPED).map((header) => ({ value: header, label: header })),
    ];
    return (
      <Field key={`${kind}-${field}`} label={label}>
        {(control) => (
          <SelectInput
            {...control}
            dir="auto"
            value={value ?? NOT_MAPPED}
            options={options}
            onChange={(header) => {
              onChange(header === NOT_MAPPED ? undefined : header);
            }}
          />
        )}
      </Field>
    );
  };

  const suggest = () => {
    updateSettings((current) => ({
      ...current,
      fixationColumns: {
        ...suggestGazeColumns(listGazeHeaders(files, 'fixations'), FIXATION_FIELDS),
        ...current.fixationColumns,
      },
      metricsColumns: {
        ...suggestGazeColumns(listGazeHeaders(files, 'aoi_metrics'), AOI_METRICS_FIELDS),
        ...current.metricsColumns,
      },
    }));
  };

  return (
    <Card
      title="מיפוי עמודות ויחידות"
      headingId="gaze-mapping-heading"
      description="מבנה הייצוא של Pupil Cloud טרם אומת מול קובצי הפיילוט, ולכן כל שדה ממופה כאן במפורש לעמודה בקובץ, וכל יחידת זמן נבחרת במפורש."
      actions={
        <Button size="sm" variant="ghost" icon={<Wand2 size={15} aria-hidden="true" />} onClick={suggest}>
          התאמה לפי שמות השדות של היישום
        </Button>
      }
    >
      <div className="space-y-6">
        {kinds.includes('fixations') ? (
          <section aria-labelledby="gaze-mapping-fixations" className="space-y-3">
            <h3 id="gaze-mapping-fixations" className="text-sm font-semibold text-ink">
              {GAZE_FILE_KIND_LABELS.fixations}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {FIXATION_FIELDS.map((field) =>
                columnSelect(
                  'fixations',
                  field,
                  FIXATION_FIELD_LABELS[field],
                  REQUIRED_FIXATION_FIELDS.includes(field),
                  settings.fixationColumns[field],
                  (header) => {
                    updateSettings((current) => {
                      const columns = { ...current.fixationColumns };
                      if (header === undefined) delete columns[field];
                      else columns[field] = header;
                      return { ...current, fixationColumns: columns };
                    });
                  },
                ),
              )}
              <UnitSelect
                label="יחידת המשך"
                value={settings.durationUnit}
                onChange={(unit) => {
                  updateSettings((current) => ({ ...current, durationUnit: unit }));
                }}
              />
              {settings.fixationColumns.start_time !== undefined ? (
                <UnitSelect
                  label="יחידת זמן ההתחלה"
                  value={settings.startUnit}
                  onChange={(unit) => {
                    updateSettings((current) => ({ ...current, startUnit: unit }));
                  }}
                />
              ) : null}
            </div>
          </section>
        ) : null}

        {kinds.includes('aoi_metrics') ? (
          <section aria-labelledby="gaze-mapping-metrics" className="space-y-3">
            <h3 id="gaze-mapping-metrics" className="text-sm font-semibold text-ink">
              {GAZE_FILE_KIND_LABELS.aoi_metrics}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {AOI_METRICS_FIELDS.map((field) =>
                columnSelect(
                  'aoi_metrics',
                  field,
                  AOI_METRICS_FIELD_LABELS[field],
                  REQUIRED_AOI_METRICS_FIELDS.includes(field),
                  settings.metricsColumns[field],
                  (header) => {
                    updateSettings((current) => {
                      const columns = { ...current.metricsColumns };
                      if (header === undefined) delete columns[field];
                      else columns[field] = header;
                      return { ...current, metricsColumns: columns };
                    });
                  },
                ),
              )}
              <UnitSelect
                label="יחידת הסכום"
                value={settings.metricsUnit}
                onChange={(unit) => {
                  updateSettings((current) => ({ ...current, metricsUnit: unit }));
                }}
              />
            </div>
          </section>
        ) : null}

        {gaps.length > 0 ? (
          <div role="status" className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
            <p className="font-medium">הקבצים ייקראו לאחר השלמת המיפוי:</p>
            <ul className="mt-1 list-disc space-y-0.5 ps-5">
              {gaps.map((gap) => (
                <li key={gapText(gap)}>{gapText(gap)}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p role="status" className="text-sm text-success-ink">
            המיפוי הושלם. העמודות שלא מופו אינן נקראות.
          </p>
        )}
      </div>
    </Card>
  );
}
