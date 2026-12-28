import { FilterX, Search } from 'lucide-react';
import { useCallback, useId, useMemo } from 'react';
import { useCoverageView, type CoverageState } from '../../hooks/useCoverage';
import type { CoverageLanguage } from '../../models';
import {
  COVERAGE_GROUPINGS,
  COVERAGE_SORTS,
  countCoverageFilters,
  EMPTY_COVERAGE_FILTERS,
  filterCoverageRows,
  groupCoverageRows,
  sortCoverageRows,
  type CoverageGroup,
} from '../../services/coverageQuery';
import { sumMetrics } from '../../services/coverage';
import { COVERAGE_GROUPING_LABELS, COVERAGE_SORT_LABELS, coverageLanguageLabel, storyLabel } from '../../utils/coverageLabels';
import { formatCount, formatNumber, formatPercent, MISSING_VALUE, toPercentOrNull } from '../../utils/format';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { EmptyState } from '../ui/EmptyState';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SelectInput } from '../ui/SelectInput';
import { CellPanel } from './CellPanel';
import { MatrixGrid } from './MatrixGrid';
import { StatusLegend } from './StatusLegend';

const LANGUAGE_OPTIONS: readonly { value: CoverageLanguage | ''; label: string }[] = [
  { value: '', label: 'כל השפות' },
  { value: 'hebrew', label: coverageLanguageLabel('hebrew') },
  { value: 'english', label: coverageLanguageLabel('english') },
];

/** מטריצת הכיסוי: שורה לכל קריאה של ספר מודפס, ועמודה לכל כפולה של המהדורה שלה. */
export function MatrixTab({ state }: { state: CoverageState }) {
  const { dataset, model } = state;
  const { stories } = dataset;
  const { filters, setFilters, grouping, setGrouping, sort, setSort, isCompact, setIsCompact, openCellKey, setOpenCellKey } = useCoverageView();
  const searchId = useId();
  // המקרא מונה את השורות לפי שאר הסינונים, כדי שבחירת סטטוס לא תאפס את האחרים.
  const base = useMemo(() => filterCoverageRows(model.rows, { ...filters, statuses: [] }), [model.rows, filters]);
  const rows = useMemo(() => sortCoverageRows(filterCoverageRows(base, filters), sort), [base, filters, sort]);
  const groups = useMemo(() => groupCoverageRows(rows, grouping), [rows, grouping]);
  const metrics = useMemo(() => sumMetrics(rows.map((row) => row.metrics)), [rows]);
  const researchers = useMemo(
    () => [...new Set(model.rows.flatMap((row) => (row.session.researcherId === null ? [] : [row.session.researcherId])))].sort(),
    [model.rows],
  );
  const titleOf = useCallback(
    (group: CoverageGroup) => {
      const { sample } = group;
      switch (grouping) {
        case 'edition':
          return `${storyLabel(sample.storyId, stories)} · ${coverageLanguageLabel(sample.language)}${sample.edition === null ? ' · ללא מהדורה' : ` · ${sample.edition.editionCode}`}`;
        case 'participant':
          return `נבדק/ת ${sample.child.code}`;
        case 'language':
          return `ספרים ב${coverageLanguageLabel(sample.language)}`;
        case 'session':
          return `מפגש ${formatNumber(sample.session.sequence)}`;
        case 'researcher':
          return sample.session.researcherId ?? 'לא נרשם חוקר/ת';
      }
    },
    [grouping, stories],
  );
  const openRow = openCellKey === null ? null : (model.rows.find((row) => row.cells.some((cell) => cell.key === openCellKey)) ?? null);
  const openCell = openRow?.cells.find((cell) => cell.key === openCellKey) ?? null;
  const ratios = [
    { label: 'תיעוד הצגה', ratio: metrics.presentation },
    { label: 'כיסוי העשרות', ratio: model.registry === 'ready' || model.measurement !== null ? metrics.enrichment : null },
    { label: 'מיפוי מאומת', ratio: model.measurement === null ? null : metrics.verified },
    { label: 'מדידה מאושרת', ratio: model.measurement === null ? null : metrics.approved },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44">
          <label htmlFor={searchId} className="block text-sm font-medium text-ink">
            קוד נבדק
          </label>
          <div className="relative mt-1">
            <Search size={18} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-ink-3" aria-hidden="true" />
            <input
              id={searchId}
              type="search"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={filters.search}
              onChange={(event) => {
                setFilters({ ...filters, search: event.target.value });
              }}
              className={`${INPUT_CLASS} ps-10 text-start`}
            />
          </div>
        </div>
        <Field label="ספר" className="w-44">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.storyId}
              options={[{ value: '', label: 'כל הספרים' }, ...stories.map((story) => ({ value: story.id, label: story.titleHe }))]}
              onChange={(storyId) => {
                setFilters({ ...filters, storyId });
              }}
            />
          )}
        </Field>
        <Field label="שפת ההדפסה" className="w-36">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.language}
              options={LANGUAGE_OPTIONS}
              onChange={(language) => {
                setFilters({ ...filters, language });
              }}
            />
          )}
        </Field>
        <Field label="חוקר/ת" className="w-36">
          {(control) => (
            <SelectInput
              {...control}
              value={filters.researcherId}
              options={[{ value: '', label: 'כל החוקרים' }, ...researchers.map((code) => ({ value: code, label: code }))]}
              onChange={(researcherId) => {
                setFilters({ ...filters, researcherId });
              }}
            />
          )}
        </Field>
        <Field label="קיבוץ לפי" className="w-40">
          {(control) => (
            <SelectInput {...control} value={grouping} options={COVERAGE_GROUPINGS.map((value) => ({ value, label: COVERAGE_GROUPING_LABELS[value] }))} onChange={setGrouping} />
          )}
        </Field>
        <Field label="מיון לפי" className="w-52">
          {(control) => (
            <SelectInput {...control} value={sort} options={COVERAGE_SORTS.map((value) => ({ value, label: COVERAGE_SORT_LABELS[value] }))} onChange={setSort} />
          )}
        </Field>
        <SegmentedControl
          label="צפיפות התצוגה"
          value={isCompact ? 'compact' : 'expanded'}
          options={[
            { value: 'compact', label: 'מצומצמת' },
            { value: 'expanded', label: 'מורחבת' },
          ]}
          onChange={(value) => {
            setIsCompact(value === 'compact');
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <CheckboxField
          checked={filters.showWithdrawn}
          onChange={(showWithdrawn) => {
            setFilters({ ...filters, showWithdrawn });
          }}
        >
          להציג גם ילדים שפרשו
        </CheckboxField>
        {countCoverageFilters(filters) > 0 ? (
          <Button
            size="sm"
            icon={<FilterX size={15} aria-hidden="true" />}
            onClick={() => {
              setFilters(EMPTY_COVERAGE_FILTERS);
            }}
          >
            ניקוי הסינון
          </Button>
        ) : null}
        <p role="status" className="text-sm text-ink-2">
          {`מוצגות ${formatCount(rows.length, 'קריאה אחת', 'קריאות')}, ${formatCount(metrics.spreads, 'כפולה אחת', 'כפולות')}`}
        </p>
      </div>
      <StatusLegend
        rows={base}
        selected={filters.statuses}
        onChange={(statuses) => {
          setFilters({ ...filters, statuses });
        }}
      />
      {rows.length === 0 ? (
        <EmptyState
          compact
          title={model.rows.length === 0 ? 'אין עדיין קריאות של ספר מודפס' : 'אין קריאות שמתאימות לסינון'}
          description={
            model.rows.length === 0
              ? 'שורה מופיעה כאן לאחר שתועד ניסוי עם תנאי של ספר בעברית או באנגלית.'
              : 'אפשר לנקות את הסינון כדי לראות את כל הקריאות.'
          }
        />
      ) : (
        <>
          {grouping === 'edition' ? null : (
            <p className="text-sm text-ink-2">בקיבוץ זה עמודה היא מספר הכפולה בכל ספר בנפרד. אותו מספר בספרים שונים אינו אותו תוכן.</p>
          )}
          <MatrixGrid
            groups={groups}
            titleOf={titleOf}
            stories={stories}
            isCompact={isCompact}
            onOpen={(cell) => {
              setOpenCellKey(cell.key);
            }}
          />
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm lg:grid-cols-4">
            {ratios.map(({ label, ratio }) => (
              <div key={label}>
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-medium text-ink tabular-nums">
                  {ratio === null || ratio.denominator === 0
                    ? MISSING_VALUE
                    : `${formatNumber(ratio.numerator)} מתוך ${formatNumber(ratio.denominator)} (${formatPercent(toPercentOrNull(ratio.numerator, ratio.denominator))})`}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-ink-2">
            {`מחוץ למכנה: ${formatNumber(metrics.unknown)} כפולות שלא נקבע אם הוצגו, ${formatNumber(metrics.notPresented)} שלא הוצגו ו-${formatNumber(metrics.excluded)} שהוחרגו.`}
          </p>
        </>
      )}
      {openRow === null || openCell === null ? null : (
        <CellPanel
          key={openCell.key}
          state={state}
          row={openRow}
          cell={openCell}
          onClose={() => {
            setOpenCellKey(null);
          }}
        />
      )}
    </div>
  );
}
