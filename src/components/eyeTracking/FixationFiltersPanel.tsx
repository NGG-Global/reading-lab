import { useState } from 'react';
import type { Story } from '../../models';
import type { FixationFilterOptions, FixationFilters, InclusionFilter } from '../../services/fixationQuery';
import { parseOptionalNumber } from '../../utils/numbers';
import {
  FIXATION_CATEGORY_FILTER_LABELS,
  FIXATION_EXCLUSION_LABELS,
  FIXATION_FLAG_LABELS,
  FIXATION_MAPPING_LABELS,
  MEASUREMENT_SOURCE_LABELS,
  PRINTED_LANGUAGE_LABELS,
} from '../../utils/labels';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SegmentedControl } from '../ui/SegmentedControl';

const INCLUSION_OPTIONS: readonly { value: InclusionFilter; label: string }[] = [
  { value: 'all', label: 'הכול' },
  { value: 'included', label: 'נכללות ב-PA' },
  { value: 'excluded', label: 'אינן נכללות' },
];

function MillisecondsInput({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [last, setLast] = useState(value);
  // ניקוי המסננים מבחוץ מאפס גם את השדה.
  if (value !== last) {
    setLast(value);
    const parsed = parseOptionalNumber(text);
    if (!parsed.valid || parsed.value !== value) setText(value === null ? '' : String(value));
  }
  const parsed = parseOptionalNumber(text);
  const invalid = !parsed.valid || (parsed.value !== null && parsed.value < 0);
  return (
    <Field label={label} className="w-32" error={invalid ? 'מספר שאינו שלילי.' : null}>
      {(control) => (
        <input
          {...control}
          type="text"
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          className={INPUT_CLASS}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            const next = parseOptionalNumber(event.target.value);
            if (next.valid && (next.value === null || next.value >= 0)) onChange(next.value);
          }}
        />
      )}
    </Field>
  );
}

interface FixationFiltersPanelProps {
  filters: FixationFilters;
  options: FixationFilterOptions;
  stories: readonly Story[];
  onChange: (filters: FixationFilters) => void;
}

/** המסננים של התצפיות. מוצגים רק ערכים שקיימים בנתונים הפתוחים. */
export function FixationFiltersPanel({ filters, options, stories, onChange }: FixationFiltersPanelProps) {
  const set = <K extends keyof FixationFilters>(key: K, value: FixationFilters[K]) => {
    onChange({ ...filters, [key]: value });
  };
  const group = <T extends string>(legend: string, values: readonly T[], selected: readonly T[], label: (value: T) => string, apply: (next: T[]) => void) =>
    values.length === 0 ? null : (
      <div className="scroll-thin relative max-h-52 overflow-y-auto">
        <CheckboxGroup legend={legend} options={values.map((value) => ({ value, label: label(value) }))} values={selected} onChange={apply} />
      </div>
    );
  const asIs = (value: string) => value;
  return (
    <div className="space-y-5 rounded-lg border border-line bg-surface-sunken p-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div>
          <p className="mb-1 text-sm font-medium text-ink">הכללה בקשב לטקסט</p>
          <SegmentedControl label="הכללה בקשב לטקסט" options={INCLUSION_OPTIONS} value={filters.inclusion} onChange={(value) => { set('inclusion', value); }} />
        </div>
        <MillisecondsInput label="משך מינימלי (ms)" value={filters.minDurationMs} onChange={(value) => { set('minDurationMs', value); }} />
        <MillisecondsInput label="משך מרבי (ms)" value={filters.maxDurationMs} onChange={(value) => { set('maxDurationMs', value); }} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {group('נבדק/ת', options.participants, filters.participants, asIs, (next) => { set('participants', next); })}
        {group('הקלטה', options.recordings, filters.recordings, asIs, (next) => { set('recordings', next); })}
        {group('מפגש', options.sessions, filters.sessions, asIs, (next) => { set('sessions', next); })}
        {group('ספר', options.books, filters.books, (id) => stories.find((story) => story.id === id)?.titleHe ?? id, (next) => { set('books', next); })}
        {group('שפת הדפוס', options.languages, filters.languages, (value) => PRINTED_LANGUAGE_LABELS[value], (next) => { set('languages', next); })}
        {group('כפולה או עמוד (מהדורה/מקום/גרסה)', options.spreads, filters.spreads, asIs, (next) => { set('spreads', next); })}
        {group('סיווג', options.categories, filters.categories, (value) => FIXATION_CATEGORY_FILTER_LABELS[value], (next) => { set('categories', next); })}
        {group('מצב המיפוי', options.mappings, filters.mappings, (value) => FIXATION_MAPPING_LABELS[value], (next) => { set('mappings', next); })}
        {group('גרסת AOI', options.aoiVersions, filters.aoiVersions, asIs, (next) => { set('aoiVersions', next); })}
        {group('מקור המדידה', options.sources, filters.sources, (value) => MEASUREMENT_SOURCE_LABELS[value], (next) => { set('sources', next); })}
        {group('סיבת אי-הכללה', options.exclusions, filters.exclusions, (value) => FIXATION_EXCLUSION_LABELS[value], (next) => { set('exclusions', next); })}
        {group('דגלי איכות', options.flags, filters.flags, (value) => FIXATION_FLAG_LABELS[value], (next) => { set('flags', next); })}
      </div>
    </div>
  );
}
