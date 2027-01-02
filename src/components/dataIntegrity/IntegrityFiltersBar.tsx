import { useIntegrityView } from '../../hooks/useIntegrity';
import type { IntegrityFinding, IntegrityGroup, IssueSeverity, StudyDataset } from '../../models';
import { EMPTY_INTEGRITY_FILTERS, INTEGRITY_FINDING_TYPES, type IntegrityFilters, type IntegrityGrouping } from '../../services/dataIntegrity';
import { ISSUE_SEVERITY_LABELS } from '../../utils/coverageLabels';
import { INTEGRITY_GROUP_LABELS, INTEGRITY_GROUPING_LABELS, INTEGRITY_TEXT } from '../../utils/integrityLabels';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SelectInput } from '../ui/SelectInput';

const SEVERITIES: readonly IssueSeverity[] = ['blocking', 'review', 'info'];
const GROUPS = Object.keys(INTEGRITY_GROUP_LABELS) as IntegrityGroup[];
const GROUPINGS = Object.keys(INTEGRITY_GROUPING_LABELS) as IntegrityGrouping[];
const STATES: readonly { value: IntegrityFilters['state']; label: string }[] = [
  { value: 'open', label: 'פתוחים' },
  { value: 'resolved', label: 'הוכרעו' },
  { value: 'all', label: 'הכול' },
];

/** חיפוש, סינון וקיבוץ של הממצאים. המצב נשמר בזיכרון בלבד ואינו מופיע בכתובת. */
export function IntegrityFiltersBar({ dataset, findings }: { dataset: StudyDataset; findings: readonly IntegrityFinding[] }) {
  const { filters, setFilters, grouping, setGrouping } = useIntegrityView();
  const present = new Set(findings.map((finding) => finding.type));
  const books: { value: string; label: string }[] = [{ value: '', label: 'כל הספרים' }, ...dataset.stories.map((story) => ({ value: story.id, label: story.titleHe }))];
  const set = (next: Partial<IntegrityFilters>) => {
    setFilters({ ...filters, ...next });
  };
  const isFiltered = JSON.stringify(filters) !== JSON.stringify(EMPTY_INTEGRITY_FILTERS);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="קוד נבדק" className="w-36">
          {(control) => (
            <input
              {...control}
              type="search"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              className={INPUT_CLASS}
              value={filters.search}
              onChange={(event) => {
                set({ search: event.target.value });
              }}
            />
          )}
        </Field>
        <Field label="מצב" className="w-32">
          {(control) => <SelectInput {...control} value={filters.state} options={STATES} onChange={(state) => { set({ state }); }} />}
        </Field>
        <Field label="חומרה" className="w-36">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.severity}
              options={[{ value: '' as const, label: 'הכול' }, ...SEVERITIES.map((value) => ({ value, label: ISSUE_SEVERITY_LABELS[value] }))]}
              onChange={(severity) => { set({ severity }); }}
            />
          )}
        </Field>
        <Field label="תחום" className="w-44">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.group}
              options={[{ value: '' as const, label: 'כל התחומים' }, ...GROUPS.map((value) => ({ value, label: INTEGRITY_GROUP_LABELS[value] }))]}
              onChange={(group) => { set({ group }); }}
            />
          )}
        </Field>
        <Field label="סוג הממצא" className="w-64">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.type}
              options={[
                { value: '' as const, label: 'כל הסוגים' },
                ...INTEGRITY_FINDING_TYPES.filter((type) => present.has(type) || filters.type === type).map((value) => ({
                  value,
                  label: INTEGRITY_TEXT[value].title,
                })),
              ]}
              onChange={(type) => { set({ type }); }}
            />
          )}
        </Field>
        <Field label="ספר" className="w-44">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.storyId}
              options={books}
              onChange={(storyId) => { set({ storyId }); }}
            />
          )}
        </Field>
        <Field label="שפת ההדפסה" className="w-36">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.language}
              options={[
                { value: '', label: 'כל השפות' },
                { value: 'hebrew', label: 'עברית' },
                { value: 'english', label: 'אנגלית' },
              ]}
              onChange={(language) => { set({ language }); }}
            />
          )}
        </Field>
        <Field label="קיבוץ" className="w-40">
          {(control) => (
            <SelectInput
              {...control}
              value={grouping}
              options={GROUPINGS.map((value) => ({ value, label: INTEGRITY_GROUPING_LABELS[value] }))}
              onChange={setGrouping}
            />
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <CheckboxField checked={filters.onlyBlocking} onChange={(onlyBlocking) => { set({ onlyBlocking }); }}>
          רק ממצאים שחוסמים ייצוא
        </CheckboxField>
        {isFiltered ? (
          <Button
            size="sm"
            onClick={() => {
              setFilters(EMPTY_INTEGRITY_FILTERS);
            }}
          >
            ניקוי הסינון
          </Button>
        ) : null}
      </div>
    </div>
  );
}
