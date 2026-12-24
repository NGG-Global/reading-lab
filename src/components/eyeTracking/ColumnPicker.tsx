import { DEFAULT_FIXATION_COLUMNS, FIXATION_COLUMNS, type FixationColumnGroup, type FixationColumnId } from '../../services/fixationColumns';
import { Button } from '../ui/Button';
import { CheckboxGroup } from '../ui/CheckboxGroup';

const GROUPS: readonly { id: FixationColumnGroup; label: string }[] = [
  { id: 'identity', label: 'זיהוי' },
  { id: 'stimulus', label: 'ספר וכפולה' },
  { id: 'time', label: 'זמן' },
  { id: 'position', label: 'מיקום ומיפוי' },
  { id: 'classification', label: 'סיווג' },
  { id: 'inclusion', label: 'הכללה ואיכות' },
  { id: 'provenance', label: 'מקור' },
];

/** בחירת העמודות, לטבלה ולקובץ המיוצא. */
export function ColumnPicker({ value, onChange }: { value: readonly FixationColumnId[]; onChange: (value: readonly FixationColumnId[]) => void }) {
  return (
    <div className="space-y-4 rounded-lg border border-line bg-surface-sunken p-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => { onChange(DEFAULT_FIXATION_COLUMNS); }}>
          עמודות ברירת המחדל
        </Button>
        <Button size="sm" onClick={() => { onChange(FIXATION_COLUMNS.map((column) => column.id)); }}>
          כל העמודות
        </Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {GROUPS.map((group) => {
          const columns = FIXATION_COLUMNS.filter((column) => column.group === group.id);
          const ids = columns.map((column) => column.id);
          return (
            <CheckboxGroup
              key={group.id}
              legend={group.label}
              options={columns.map((column) => ({ value: column.id, label: column.labelHe }))}
              values={value.filter((id) => ids.includes(id))}
              onChange={(next) => {
                onChange([...value.filter((id) => !ids.includes(id)), ...next]);
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
