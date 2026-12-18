import type { ColumnMapping, ImportField } from '../../models';
import {
  getColumnLetter,
  IMPORT_FIELDS,
  listIgnoredColumns,
  recognizeHeader,
  validateMapping,
} from '../../services/importFields';
import { formatNumber } from '../../utils/format';
import { IMPORT_FIELD_LABELS, MAPPING_ERROR_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { WizardActions } from './WizardActions';

const NOT_MAPPED = '';

interface MappingStepProps {
  headers: readonly string[];
  rowCount: number;
  mapping: ColumnMapping;
  onChange: (mapping: ColumnMapping) => void;
  onCancel: () => void;
  onBack: () => void;
  onNext: () => void;
}

/**
 * שלב 2: התאמת עמודות הקובץ לשדות המותרים לייבוא.
 * עמודה שכותרתה אינה מזוהה מוצגת באות העמודה בלבד: הכותרת עצמה אינה מוצגת, משום
 * שבקובץ ללא שורת כותרות היא עלולה להכיל פרטים של נבדק.
 */
export function MappingStep({
  headers,
  rowCount,
  mapping,
  onChange,
  onCancel,
  onBack,
  onNext,
}: MappingStepProps) {
  const errors = validateMapping(mapping);
  const hasErrors = Object.keys(errors).length > 0;
  const ignoredColumns = listIgnoredColumns(mapping, headers.length);

  const columnOptions = [
    { value: NOT_MAPPED, label: 'לא נבחרה עמודה' },
    ...headers.map((header, index) => {
      const recognized = recognizeHeader(header);
      const letter = getColumnLetter(index);
      return {
        value: String(index),
        label: recognized
          ? `עמודה ${letter} – ${IMPORT_FIELD_LABELS[recognized]}`
          : `עמודה ${letter} (כותרת לא מזוהה)`,
      };
    }),
  ];

  const setColumn = (field: ImportField, value: string) => {
    onChange({ ...mapping, [field]: value === NOT_MAPPED ? null : Number(value) });
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">
        שורות נתונים בקובץ: {formatNumber(rowCount)}. עמודות: {formatNumber(headers.length)}. עמודות
        שכותרתן זוהתה הותאמו אוטומטית; אפשר לשנות את ההתאמה. העמודות מסומנות באות העמודה, כמו
        בגיליון.
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        {IMPORT_FIELDS.map(({ field, required }) => {
          const error = errors[field];
          const column = mapping[field];
          return (
            <Field
              key={field}
              label={
                <>
                  {IMPORT_FIELD_LABELS[field]}
                  {required ? <span className="text-slate-600"> (חובה)</span> : null}
                </>
              }
              error={error ? MAPPING_ERROR_LABELS[error] : null}
            >
              {(control) => (
                <SelectInput
                  {...control}
                  value={column === null ? NOT_MAPPED : String(column)}
                  options={columnOptions}
                  onChange={(value) => {
                    setColumn(field, value);
                  }}
                />
              )}
            </Field>
          );
        })}
      </div>

      <p className="rounded-md border border-line bg-canvas px-3 py-2 text-sm text-slate-700">
        {ignoredColumns.length === 0 ? (
          'כל עמודות הקובץ הותאמו לשדות מותרים.'
        ) : (
          <>
            <strong className="font-semibold text-navy-900">
              עמודות שלא ייקראו ({formatNumber(ignoredColumns.length)}):
            </strong>{' '}
            <LtrText>{ignoredColumns.map(getColumnLetter).join(', ')}</LtrText>. התוכן שלהן אינו
            מוצג, אינו נבדק ואינו נשמר.
          </>
        )}
      </p>

      <WizardActions onCancel={onCancel} onBack={onBack}>
        <Button variant="primary" disabled={hasErrors} onClick={onNext}>
          המשך לבדיקת תקינות
        </Button>
      </WizardActions>
    </div>
  );
}
