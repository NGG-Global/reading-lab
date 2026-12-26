import type { StudyDataset } from '../../models';
import { EMPTY_BOOK_FILTERS, type BookFilters } from '../../services/bookLibrary';
import { EDITION_FICTIONAL_BOOK } from '../../services/stimulusLibrary';
import { PRINTED_LANGUAGE_LABELS } from '../../utils/labels';
import { withEmptyOption } from '../participants/formHelpers';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';
import { AOI_PROGRESS_LABELS, BOOK_CLOUD_STATUS_LABELS } from './bookText';

const optionsOf = <T extends string>(labels: Record<T, string>, values: readonly T[]) =>
  withEmptyOption(values.map((value) => ({ value, label: labels[value] })), 'הכול');

const LANGUAGES = optionsOf(PRINTED_LANGUAGE_LABELS, ['hebrew', 'english', 'fictional_script']);
const STATUSES = optionsOf(BOOK_CLOUD_STATUS_LABELS, [
  'stored',
  'partial',
  'not_stored',
  'pending_verification',
  'uploading',
  'error',
  'needs_files',
]);
const AOI = optionsOf(AOI_PROGRESS_LABELS, ['none', 'partial', 'complete']);

/** סינון הספרים: ספר, שפה, מצב הענן והתקדמות ה-AOI. */
export function BookFiltersBar({
  dataset,
  filters,
  onChange,
}: {
  dataset: StudyDataset;
  filters: BookFilters;
  onChange: (filters: BookFilters) => void;
}) {
  const books = withEmptyOption(
    [
      ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe })),
      { value: EDITION_FICTIONAL_BOOK, label: 'הספר בכתב המומצא' },
    ],
    'הכול',
  );
  const isActive = Object.values(filters).some((value) => value !== '');
  return (
    <section aria-label="סינון הספרים" className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface p-3">
      <Field label="ספר" className="min-w-40 flex-1">
        {(control) => <SelectInput {...control} value={filters.book} options={books} onChange={(book) => { onChange({ ...filters, book }); }} />}
      </Field>
      <Field label="שפה" className="min-w-40 flex-1">
        {(control) => <SelectInput {...control} value={filters.language} options={LANGUAGES} onChange={(language) => { onChange({ ...filters, language }); }} />}
      </Field>
      <Field label="מצב בענן" className="min-w-40 flex-1">
        {(control) => <SelectInput {...control} value={filters.status} options={STATUSES} onChange={(status) => { onChange({ ...filters, status }); }} />}
      </Field>
      <Field label="אזורי עניין" className="min-w-40 flex-1">
        {(control) => <SelectInput {...control} value={filters.aoi} options={AOI} onChange={(aoi) => { onChange({ ...filters, aoi }); }} />}
      </Field>
      {isActive ? (
        <Button
          onClick={() => {
            onChange(EMPTY_BOOK_FILTERS);
          }}
        >
          ניקוי הסינון
        </Button>
      ) : null}
    </section>
  );
}
