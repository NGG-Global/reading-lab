import { Search } from 'lucide-react';
import { useState } from 'react';
import { useFileCenterFilters } from '../../hooks/useFileCenter';
import type { PrintedLanguage, ResearchFileUploadStatus, ResearchFileValidation, StudyDataset } from '../../models';
import {
  countActiveFileFilters,
  EMPTY_FILE_FILTERS,
  fileFilterOptions,
  type FileCondition,
  type FileFilters,
  type FilePlace,
  type FileRow,
  type FileTypeFilter,
} from '../../services/fileCenter';
import { formatDate, formatNumber } from '../../utils/format';
import {
  FILE_CONDITION_LABELS,
  formatSlotLabel,
  PRINTED_LANGUAGE_LABELS,
  RESEARCH_FILE_CATEGORY_LABELS,
  RESEARCH_FILE_KIND_LABELS,
  RESEARCH_FILE_UPLOAD_LABELS,
  RESEARCH_FILE_VALIDATION_LABELS,
} from '../../utils/labels';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

interface Option<T extends string> {
  value: T;
  label: string;
}

function optionsOf<T extends string>(labels: Record<T, string>, all: string): Option<T | ''>[] {
  return [{ value: '', label: all }, ...(Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }))];
}

const TYPE_OPTIONS: Option<FileTypeFilter>[] = [
  { value: 'all', label: 'כל הסוגים' },
  { value: 'stimuli', label: RESEARCH_FILE_CATEGORY_LABELS.stimuli },
  { value: 'enrichments', label: RESEARCH_FILE_CATEGORY_LABELS.enrichments },
  { value: 'mapped_fixations', label: RESEARCH_FILE_KIND_LABELS.mapped_fixations },
  { value: 'eye_tracking', label: RESEARCH_FILE_CATEGORY_LABELS.eye_tracking },
];
const UPLOAD_OPTIONS = optionsOf<ResearchFileUploadStatus>(RESEARCH_FILE_UPLOAD_LABELS, 'כל המצבים');
const VALIDATION_OPTIONS = optionsOf<ResearchFileValidation>(RESEARCH_FILE_VALIDATION_LABELS, 'כל המצבים');
const CONDITION_OPTIONS = optionsOf<FileCondition>(FILE_CONDITION_LABELS, 'ללא סינון');
const LANGUAGE_OPTIONS = optionsOf<PrintedLanguage>(PRINTED_LANGUAGE_LABELS, 'כל השפות');

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <Field label={label}>
      {(control) => <SelectInput {...control} value={value} options={options} onChange={onChange} />}
    </Field>
  );
}

/** חיפוש וסינון הקבצים. אפשרויות הנבדק, הניסוי, ההקלטה, הספר והכפולה הן רק כאלה שיש להן קובץ. */
export function FileFiltersPanel({ dataset, rows }: { dataset: StudyDataset; rows: readonly FileRow[] }) {
  const { filters, setFilters } = useFileCenterFilters();
  const active = countActiveFileFilters(filters);
  // מרכז קבצים שנפתח מכרטיס או מהקלטה מציג מיד את הסינון שנבחר.
  const [expanded, setExpanded] = useState(active > (filters.search === '' ? 0 : 1));
  const options = fileFilterOptions(dataset, rows, filters);
  const patch = (next: Partial<FileFilters>) => {
    setFilters({ ...filters, ...next });
  };
  const storyTitle = (storyId: string | null) =>
    dataset.stories.find((story) => story.id === storyId)?.titleHe ?? storyId ?? 'הספר בכתב המומצא';

  return (
    <section aria-label="חיפוש וסינון הקבצים" className="space-y-4 rounded-xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <label htmlFor="files-search" className="block text-sm font-medium text-ink">
            חיפוש
          </label>
          <div className="relative mt-1">
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input
              id="files-search"
              type="search"
              autoComplete="off"
              placeholder="קוד נבדק, מזהה הקלטה או תחילת גיבוב"
              value={filters.search}
              onChange={(event) => {
                patch({ search: event.target.value });
              }}
              className={`${INPUT_CLASS} ps-9`}
            />
          </div>
        </div>
        <Button
          aria-expanded={expanded}
          aria-controls="files-filters"
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          {active === 0 ? 'סינון' : `סינון (${formatNumber(active)})`}
        </Button>
        {active > 0 ? (
          <Button
            variant="ghost"
            onClick={() => {
              setFilters(EMPTY_FILE_FILTERS);
            }}
          >
            ניקוי הסינון
          </Button>
        ) : null}
      </div>
      <div id="files-filters" hidden={!expanded}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect label="סוג החומר" value={filters.type} options={TYPE_OPTIONS} onChange={(type) => { patch({ type }); }} />
          <FilterSelect
            label="נבדק/ת"
            value={filters.participantId}
            options={[{ value: '', label: 'כל הנבדקים' }, ...options.participants.map((entry) => ({ value: entry.id, label: entry.code }))]}
            onChange={(participantId) => { patch({ participantId, sessionId: '', recordingId: '' }); }}
          />
          <FilterSelect
            label="ניסוי"
            value={filters.sessionId}
            options={[
              { value: '', label: 'כל הניסויים' },
              ...options.sessions.map((entry) => ({
                value: entry.id,
                label: `${entry.code} · ${entry.date === null ? `ניסוי ${String(entry.sequence)}` : formatDate(entry.date)}`,
              })),
            ]}
            onChange={(sessionId) => { patch({ sessionId, recordingId: '' }); }}
          />
          <FilterSelect
            label="הקלטה"
            value={filters.recordingId}
            options={[{ value: '', label: 'כל ההקלטות' }, ...options.recordings.map((id) => ({ value: id, label: id }))]}
            onChange={(recordingId) => { patch({ recordingId }); }}
          />
          <FilterSelect
            label="ספר"
            value={filters.book}
            options={[
              { value: '', label: 'כל הספרים' },
              ...options.books.map((entry) => ({ value: entry.key, label: storyTitle(entry.storyId) })),
            ]}
            onChange={(book) => { patch({ book }); }}
          />
          <FilterSelect label="שפת ההדפסה" value={filters.printedLanguage} options={LANGUAGE_OPTIONS} onChange={(printedLanguage) => { patch({ printedLanguage }); }} />
          <FilterSelect<FilePlace | ''>
            label="כפולה"
            value={filters.place}
            options={[{ value: '', label: 'כל המקומות בספר' }, ...options.places.map((entry) => ({ value: entry.place, label: formatSlotLabel(entry) }))]}
            onChange={(place) => { patch({ place }); }}
          />
          <FilterSelect label="מצב ההעלאה" value={filters.uploadStatus} options={UPLOAD_OPTIONS} onChange={(uploadStatus) => { patch({ uploadStatus }); }} />
          <FilterSelect label="בדיקת התוכן" value={filters.validation} options={VALIDATION_OPTIONS} onChange={(validation) => { patch({ validation }); }} />
          <FilterSelect label="דורש תשומת לב" value={filters.condition} options={CONDITION_OPTIONS} onChange={(condition) => { patch({ condition }); }} />
          <FilterSelect
            label="ריצת ניתוח"
            value={filters.runId}
            options={[{ value: '', label: 'כל הריצות' }, ...dataset.analysisRuns.map((run) => ({ value: run.id, label: run.code }))]}
            onChange={(runId) => { patch({ runId }); }}
          />
        </div>
        <CheckboxField
          className="mt-2"
          checked={filters.includeInactive}
          onChange={(includeInactive) => {
            patch({ includeInactive });
          }}
        >
          הצגת גרסאות קודמות, קבצים בארכיון והעלאות שבוטלו
        </CheckboxField>
      </div>
    </section>
  );
}
