import { Download, FilterX, Search, SlidersHorizontal } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useRecordingFilters } from '../../hooks/useRecordingFilters';
import { useDataAcquisition } from '../../hooks/dataAcquisitionContext';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { RecordingGrouping, RecordingRowScope, StudyDataset } from '../../models';
import { buildRecordingTableExport } from '../../services/exportCsv';
import {
  buildRecordingRows,
  countActiveRecordingFilters,
  EMPTY_RECORDING_FILTERS,
  filterRecordingRows,
  groupRecordingRows,
  RECORDING_SUMMARY_PRESETS,
  sortRecordingRows,
  summarizeRecordingRows,
} from '../../services/recordingTable';
import { toIsoDate } from '../../utils/dates';
import { downloadFile } from '../../utils/download';
import { formatNumber } from '../../utils/format';
import { RECORDING_GROUPING_LABELS, RECORDING_ROW_SCOPE_LABELS } from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { INPUT_CLASS } from '../ui/Field';
import { SegmentedControl } from '../ui/SegmentedControl';
import { BatchAcquisitionBar } from './BatchAcquisitionBar';
import { RecordingDetailDrawer } from './RecordingDetailDrawer';
import { RecordingFiltersPanel } from './RecordingFiltersPanel';
import { RecordingsTable } from './RecordingsTable';
import { RecordingSummaryCards } from './RecordingSummaryCards';

const SCOPES: readonly RecordingRowScope[] = ['recordings', 'missing', 'all'];
const GROUPINGS: readonly RecordingGrouping[] = ['none', 'participant', 'condition'];

interface RecordingsWorkspaceProps {
  dataset: StudyDataset;
}

/**
 * סביבת העבודה לניהול הקלטות: סיכום, חיפוש, סינון, מיון, קיבוץ וייצוא. לחיצה על
 * הקלטה פותחת את פרטיה בחלונית צד. הסטטוסים מוצגים כפי שתועדו; דבר אינו מחושב
 * מנתוני המבט, ואף הקלטה אינה מוצאת מהמחקר באופן אוטומטי.
 */
export function RecordingsWorkspace({ dataset }: RecordingsWorkspaceProps) {
  const { filters, setFilters, sort, setSort, grouping, setGrouping } = useRecordingFilters();
  const { canExport } = useCapabilities();
  const searchId = useId();
  const filtersPanelId = useId();
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  // ההקלטה שנבחרה נשמרת במצב הרכיב בלבד – לא בכתובת העמוד.
  const { isOffered } = useDataAcquisition();
  const { canStore } = useResearchFiles();
  const canAcquire = isOffered && canStore('eye_tracking');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [openRecordingId, setOpenRecordingId] = useState<string | null>(null);

  const rows = useMemo(() => buildRecordingRows(dataset), [dataset]);
  const summary = useMemo(() => summarizeRecordingRows(rows), [rows]);
  const visibleRows = useMemo(
    () => sortRecordingRows(filterRecordingRows(rows, filters), sort),
    [rows, filters, sort],
  );
  const groups = useMemo(
    () => (grouping === 'none' ? null : groupRecordingRows(visibleRows, grouping)),
    [visibleRows, grouping],
  );

  const activeFilterCount = countActiveRecordingFilters(filters);
  const hasCriteria = activeFilterCount > 0 || filters.search.trim() !== '';
  const visibleRecordings = visibleRows.filter((row) => row.kind === 'recording').length;
  const visibleMissing = visibleRows.length - visibleRecordings;
  const scopeCounts: Record<RecordingRowScope, number> = {
    recordings: summary.total,
    missing: summary.missingExpected,
    all: summary.total + summary.missingExpected,
  };

  return (
    <>
      <RecordingSummaryCards
        summary={summary}
        onSelect={(key) => {
          setFilters(RECORDING_SUMMARY_PRESETS[key]);
          setGrouping('none');
        }}
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor={searchId} className="block text-sm font-medium text-ink">
            חיפוש לפי קוד נבדק, מזהה הקלטה או מזהה Pupil Cloud
          </label>
          <div className="relative mt-1">
            <Search
              size={18}
              className="pointer-events-none absolute inset-y-0 start-3 my-auto text-ink-3"
              aria-hidden="true"
            />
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
        <Button
          aria-expanded={isFiltersOpen}
          aria-controls={filtersPanelId}
          icon={<SlidersHorizontal size={16} aria-hidden="true" />}
          onClick={() => {
            setIsFiltersOpen((open) => !open);
          }}
        >
          סינון
          {activeFilterCount > 0 ? (
            <Badge tone="accent">{formatNumber(activeFilterCount)} פעילים</Badge>
          ) : null}
        </Button>
        <Button
          icon={<FilterX size={16} aria-hidden="true" />}
          disabled={!hasCriteria && filters.scope === EMPTY_RECORDING_FILTERS.scope}
          onClick={() => {
            setFilters(EMPTY_RECORDING_FILTERS);
          }}
        >
          ניקוי כל הסינונים
        </Button>
      </div>

      {isFiltersOpen ? (
        <RecordingFiltersPanel
          id={filtersPanelId}
          filters={filters}
          stories={dataset.stories}
          onChange={setFilters}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <SegmentedControl
          label="השורות המוצגות"
          options={SCOPES.map((scope) => ({
            value: scope,
            label: RECORDING_ROW_SCOPE_LABELS[scope],
            count: scopeCounts[scope],
          }))}
          value={filters.scope}
          onChange={(scope) => {
            setFilters({ ...filters, scope });
          }}
        />
        <SegmentedControl
          label="קיבוץ"
          options={GROUPINGS.map((value) => ({ value, label: RECORDING_GROUPING_LABELS[value] }))}
          value={grouping}
          onChange={setGrouping}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-ink-2" role="status">
          מוצגות {formatNumber(visibleRecordings)} מתוך {formatNumber(summary.total)} הקלטות
          {filters.scope === 'recordings'
            ? null
            : `, ו־${formatNumber(visibleMissing)} מתוך ${formatNumber(summary.missingExpected)} הקלטות צפויות חסרות`}
        </p>
        {canExport ? (
          <Button
            size="sm"
            icon={<Download size={15} aria-hidden="true" />}
            disabled={visibleRows.length === 0}
            onClick={() => {
              downloadFile(
                buildRecordingTableExport(visibleRows, dataset.stories, toIsoDate(new Date())),
              );
            }}
          >
            ייצוא השורות המוצגות ל-CSV
          </Button>
        ) : (
          <p className="text-xs text-ink-3">
            ייצוא נתונים ממסד הנתונים המשותף אינו זמין בשלב זה.
          </p>
        )}
      </div>

      {canAcquire ? (
        <BatchAcquisitionBar
          dataset={dataset}
          visibleIds={visibleRows.flatMap((row) => (row.recordingId === null ? [] : [row.recordingId]))}
          selected={selected}
          onChange={setSelected}
        />
      ) : null}

      {visibleRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
          <p className="text-sm font-semibold text-ink">
            {filters.scope === 'missing' && !hasCriteria
              ? 'לא נמצאו הקלטות צפויות חסרות'
              : 'לא נמצאו הקלטות מתאימות'}
          </p>
          <p className="mt-1 text-sm text-ink-2">
            {hasCriteria
              ? 'אפשר לשנות את החיפוש או לנקות את הסינונים.'
              : filters.scope === 'missing'
                ? 'לכל תנאי שהוצג במפגש שהתקיים יש קובץ הקלטה זמין.'
                : 'במחקר זה עדיין לא נרשמו הפניות להקלטות. הפניה נוספת מכרטיס הנבדק, בלשונית "הקלטות".'}
          </p>
        </div>
      ) : (
        <RecordingsTable
          rows={visibleRows}
          groups={groups}
          grouping={grouping}
          stories={dataset.stories}
          sort={sort}
          onSortChange={setSort}
          onOpen={setOpenRecordingId}
          selection={
            canAcquire
              ? {
                  selected,
                  onToggle: (recordingId, on) => {
                    setSelected((current) => {
                      const next = new Set(current);
                      if (on) next.add(recordingId);
                      else next.delete(recordingId);
                      return next;
                    });
                  },
                }
              : undefined
          }
        />
      )}

      {openRecordingId === null ? null : (
        <RecordingDetailDrawer
          key={openRecordingId}
          dataset={dataset}
          recordingId={openRecordingId}
          onClose={() => {
            setOpenRecordingId(null);
          }}
        />
      )}
    </>
  );
}
