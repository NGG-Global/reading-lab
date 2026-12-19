import type { ImportMode } from '../../models';
import { IMPORT_MODES } from '../../services/importReconciliation';
import { cn } from '../../utils/cn';
import { IMPORT_MODE_LABELS } from '../../utils/labels';

interface ImportModeChoiceProps {
  value: ImportMode;
  onChange: (mode: ImportMode) => void;
}

/** בחירת אופן הייבוא. ברירת המחדל – יצירת נבדקים חדשים בלבד. */
export function ImportModeChoice({ value, onChange }: ImportModeChoiceProps) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold text-ink">אופן הייבוא</legend>
      <div className="grid gap-2 md:grid-cols-3">
        {IMPORT_MODES.map((mode) => {
          const isSelected = mode === value;
          return (
            <label
              key={mode}
              className={cn(
                'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-3 text-sm transition-colors duration-150',
                isSelected ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-hover',
              )}
            >
              <input
                type="radio"
                name="import-mode"
                value={mode}
                checked={isSelected}
                onChange={() => {
                  onChange(mode);
                }}
                className="mt-0.5 size-4 shrink-0 accent-navy-900"
              />
              <span>
                <span className="block font-medium text-ink">{IMPORT_MODE_LABELS[mode].label}</span>
                <span className="mt-0.5 block text-ink-2">{IMPORT_MODE_LABELS[mode].description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
