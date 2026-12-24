import { Columns3, Filter, ScanEye, X } from 'lucide-react';
import { useState } from 'react';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import type { Story } from '../../models';
import { orderedColumns } from '../../services/fixationColumns';
import { observationKey, type FixationObservation } from '../../services/fixationDataset';
import { countActiveFilters, NO_FIXATION_FILTERS, type FixationFilterOptions } from '../../services/fixationQuery';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Field, INPUT_CLASS } from '../ui/Field';
import { SortableHeader } from '../ui/SortableHeader';
import { ColumnPicker } from './ColumnPicker';
import { FixationFiltersPanel } from './FixationFiltersPanel';
import { ObservationCell } from './ObservationCell';
import { VirtualTable } from './VirtualTable';

const CELL = 'px-3 align-middle whitespace-nowrap border-b border-line';

interface FixationsTabProps {
  total: number;
  rows: readonly FixationObservation[];
  options: FixationFilterOptions;
  stories: readonly Story[];
  /** הסינון עדיין מחושב, והטבלה מציגה את התוצאה הקודמת. */
  isStale: boolean;
  onOpen: (key: string) => void;
}

/** טבלת כל התצפיות: חיפוש, סינון, מיון ובחירת עמודות. */
export function FixationsTab({ total, rows, options, stories, isStale, onOpen }: FixationsTabProps) {
  const { filters, setFilters, sort, setSort, columns, setColumns, starts } = useEyeTracking();
  const [panel, setPanel] = useState<'filters' | 'columns' | null>(null);
  const active = countActiveFilters(filters);
  const shown = orderedColumns(columns);
  const toggle = (next: 'filters' | 'columns') => {
    setPanel((current) => (current === next ? null : next));
  };
  return (
    <Card title="קיבועים" headingId="fixations-heading" description="שורה לכל קיבוע בכל ייצוא פתוח. אותו קיבוע יכול להופיע ביותר מייצוא אחד; הוא מסומן ולעולם אינו נספר פעמיים.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="חיפוש" className="w-full sm:w-72" hint="קוד נבדק/ת, הקלטה, תמונה או מקטע, או מספר קיבוע מדויק.">
            {(control) => (
              <input
                {...control}
                type="search"
                dir="ltr"
                autoComplete="off"
                className={INPUT_CLASS}
                value={filters.search}
                onChange={(event) => { setFilters({ ...filters, search: event.target.value }); }}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2 sm:pb-6">
            <Button icon={<Filter size={16} aria-hidden="true" />} aria-expanded={panel === 'filters'} onClick={() => { toggle('filters'); }}>
              {active === 0 ? 'סינון' : `סינון (${formatNumber(active)})`}
            </Button>
            <Button icon={<Columns3 size={16} aria-hidden="true" />} aria-expanded={panel === 'columns'} onClick={() => { toggle('columns'); }}>
              עמודות
            </Button>
            {active > 0 ? (
              <Button variant="ghost" icon={<X size={16} aria-hidden="true" />} onClick={() => { setFilters(NO_FIXATION_FILTERS); }}>
                ניקוי הסינון
              </Button>
            ) : null}
            {sort === null ? null : (
              <Button variant="ghost" onClick={() => { setSort(null); }}>
                חזרה לסדר הזמן
              </Button>
            )}
          </div>
        </div>
        {panel === 'filters' ? <FixationFiltersPanel filters={filters} options={options} stories={stories} onChange={setFilters} /> : null}
        {panel === 'columns' ? <ColumnPicker value={columns} onChange={setColumns} /> : null}
        <p role="status" className="text-sm text-ink-2 tabular-nums">
          {isStale ? 'מסנן… ' : ''}
          {rows.length === total
            ? `${formatNumber(total)} תצפיות`
            : `${formatNumber(rows.length)} תצפיות מתוך ${formatNumber(total)}`}
        </p>
        {rows.length === 0 ? (
          <EmptyState compact title="אין תצפיות שמתאימות לסינון" description="אפשר להרחיב את הסינון או לנקות אותו." />
        ) : shown.length === 0 ? (
          <p className="text-sm text-ink-2">לא נבחרו עמודות להצגה.</p>
        ) : (
          <VirtualTable
            label="טבלת הקיבועים"
            rowCount={rows.length}
            columnCount={shown.length + 1}
            resetKey={rows}
            head={
              <>
                <th scope="col" className="px-1">
                  <span className="sr-only">פתיחה</span>
                </th>
                {shown.map((column) => (
                  <SortableHeader key={column.id} label={column.labelHe} sortKey={column.id} sort={sort} onSortChange={setSort} />
                ))}
              </>
            }
            rowKey={(index) => {
              const entry = rows[index];
              return entry === undefined ? String(index) : observationKey(entry);
            }}
            renderRow={(index) => {
              const entry = rows[index];
              if (entry === undefined) return null;
              return (
                <>
                  <td className="border-b border-line px-1 align-middle">
                    <button
                      type="button"
                      aria-label={`פתיחת קיבוע ${entry.record.fixationId}`}
                      className="flex size-10 items-center justify-center rounded-md text-accent-ink hover:bg-accent-soft"
                      onClick={() => { onOpen(observationKey(entry)); }}
                    >
                      <ScanEye size={18} aria-hidden="true" />
                    </button>
                  </td>
                  {shown.map((column) => (
                    <td key={column.id} className={CELL}>
                      <ObservationCell id={column.id} entry={entry} starts={starts} stories={stories} />
                    </td>
                  ))}
                </>
              );
            }}
          />
        )}
      </div>
    </Card>
  );
}
