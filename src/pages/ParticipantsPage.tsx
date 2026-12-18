import { CircleAlert, Columns3, ListFilter, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import type { ParticipantsNavigationState } from '../components/dashboard/AttentionPanel';
import { DataStatusGate } from '../components/DataStatusGate';
import { DyadDrawer } from '../components/participants/DyadDrawer';
import {
  PARTICIPANT_COLUMNS,
  ParticipantsTable,
  type ParticipantColumnKey,
} from '../components/participants/ParticipantsTable';
import { PageIntro } from '../components/PageIntro';
import { SyntheticDataNotice } from '../components/SyntheticDataNotice';
import { Button } from '../components/ui/Button';
import { CheckboxOption } from '../components/ui/CheckboxOption';
import { EmptyState } from '../components/ui/EmptyState';
import { Popover } from '../components/ui/Popover';
import { SearchField } from '../components/ui/SearchField';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { useMediaQuery } from '../hooks/useMediaQuery';
import type { AttentionKey, ParticipantStatus, StudyDataset } from '../models';
import { buildDyadOverviews } from '../services/dyadOverview';
import {
  buildParticipantRows,
  queryParticipantRows,
  sortParticipantRows,
  type ParticipantRoleFilter,
  type ParticipantSortKey,
  type SortDirection,
} from '../services/participantOverview';
import { formatNumber } from '../utils/format';
import { ATTENTION_LABELS, PARTICIPANT_STATUS_LABELS } from '../utils/labels';

const STATUS_OPTIONS: readonly ParticipantStatus[] = [
  'registered',
  'active',
  'completed',
  'withdrawn',
];
const ATTENTION_OPTIONS: readonly AttentionKey[] = [
  'quality_pending',
  'missing_recording',
  'quality_rejected',
  'mapping_waiting',
  'cdi_incomplete',
  'unscheduled',
];

/** במסכים צרים מוסתרות כברירת מחדל עמודות משניות; ניתן להציגן מתפריט העמודות. */
const SECONDARY_COLUMNS: readonly ParticipantColumnKey[] = ['dyad', 'recordings', 'registered'];

function ParticipantsContent({ dataset }: { dataset: StudyDataset }) {
  const location = useLocation();
  const navigationState = (location.state ?? null) as ParticipantsNavigationState | null;
  const isWide = useMediaQuery('(min-width: 1280px)');

  const [role, setRole] = useState<ParticipantRoleFilter>('all');
  const [search, setSearch] = useState('');
  const [statuses, setStatuses] = useState<ParticipantStatus[]>([]);
  const [attention, setAttention] = useState<AttentionKey | null>(
    navigationState?.attention ?? null,
  );
  const [sortKey, setSortKey] = useState<ParticipantSortKey>('id');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [hiddenColumns, setHiddenColumns] = useState<ReadonlySet<ParticipantColumnKey>>(
    () => new Set(isWide ? [] : SECONDARY_COLUMNS),
  );
  const [selectedDyadId, setSelectedDyadId] = useState<string | null>(null);

  const rows = useMemo(() => buildParticipantRows(dataset), [dataset]);
  const dyads = useMemo(() => buildDyadOverviews(dataset), [dataset]);
  const visibleRows = useMemo(
    () =>
      sortParticipantRows(
        queryParticipantRows(rows, { role, search, statuses, attention }),
        sortKey,
        sortDirection,
      ),
    [rows, role, search, statuses, attention, sortKey, sortDirection],
  );
  const roleCounts = useMemo(
    () => ({
      all: rows.length,
      child: rows.filter((row) => row.role === 'child').length,
      caregiver: rows.filter((row) => row.role === 'caregiver').length,
    }),
    [rows],
  );

  const visibleColumns = useMemo(
    () =>
      new Set(
        PARTICIPANT_COLUMNS.map((column) => column.key).filter((key) => !hiddenColumns.has(key)),
      ),
    [hiddenColumns],
  );

  const handleSort = (key: ParticipantSortKey) => {
    if (key === sortKey) {
      setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  };

  const hasFilters = search.trim() !== '' || statuses.length > 0 || attention !== null;
  const clearFilters = () => {
    setSearch('');
    setStatuses([]);
    setAttention(null);
  };

  const selectedDyad = dyads.find((dyad) => dyad.dyadId === selectedDyadId) ?? null;

  return (
    <>
      {dataset.origin === 'synthetic' ? <SyntheticDataNotice /> : null}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            value={search}
            onChange={setSearch}
            label="חיפוש נבדקים"
            placeholder="חיפוש לפי קוד נבדק או צמד"
            className="w-full sm:w-64"
          />
          <SegmentedControl
            label="סינון לפי תפקיד"
            options={[
              { value: 'all', label: 'הכול', count: roleCounts.all },
              { value: 'child', label: 'ילדים', count: roleCounts.child },
              { value: 'caregiver', label: 'הורים מלווים', count: roleCounts.caregiver },
            ]}
            value={role}
            onChange={setRole}
          />
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <Popover
              label="סטטוס"
              icon={<ListFilter size={15} aria-hidden="true" />}
              activeCount={statuses.length}
            >
              {
                <fieldset>
                  <legend className="px-2.5 pt-1 pb-1.5 text-xs text-ink-3">
                    סינון לפי סטטוס השתתפות
                  </legend>
                  {STATUS_OPTIONS.map((status) => (
                    <CheckboxOption
                      key={status}
                      checked={statuses.includes(status)}
                      count={rows.filter((row) => row.status === status).length}
                      onChange={(checked) => {
                        setStatuses((current) =>
                          checked
                            ? [...current, status]
                            : current.filter((item) => item !== status),
                        );
                      }}
                    >
                      {PARTICIPANT_STATUS_LABELS[status]}
                    </CheckboxOption>
                  ))}
                </fieldset>
              }
            </Popover>
            <Popover
              label="נושא פתוח"
              icon={<CircleAlert size={15} aria-hidden="true" />}
              activeCount={attention ? 1 : 0}
              closeOnChange
            >
              {
                <fieldset className="w-72">
                  <legend className="px-2.5 pt-1 pb-1.5 text-xs text-ink-3">
                    הצגת צמדים עם נושא הדורש טיפול
                  </legend>
                  {ATTENTION_OPTIONS.map((key) => {
                    const count = rows.filter(
                      (row) => row.role === 'child' && row.attention.includes(key),
                    ).length;
                    return (
                      <CheckboxOption
                        key={key}
                        checked={attention === key}
                        disabled={count === 0 && attention !== key}
                        count={count}
                        onChange={(checked) => {
                          setAttention(checked ? key : null);
                        }}
                      >
                        {ATTENTION_LABELS[key].title}
                      </CheckboxOption>
                    );
                  })}
                </fieldset>
              }
            </Popover>

            <div className="ms-auto">
              <Popover label="עמודות" icon={<Columns3 size={15} aria-hidden="true" />} align="end">
                {
                  <fieldset>
                    <legend className="px-2.5 pt-1 pb-1.5 text-xs text-ink-3">עמודות מוצגות</legend>
                    {PARTICIPANT_COLUMNS.map((column) => (
                      <CheckboxOption
                        key={column.key}
                        checked={!hiddenColumns.has(column.key)}
                        onChange={(checked) => {
                          setHiddenColumns((current) => {
                            const next = new Set(current);
                            if (checked) next.delete(column.key);
                            else next.add(column.key);
                            return next;
                          });
                        }}
                      >
                        {column.label}
                      </CheckboxOption>
                    ))}
                  </fieldset>
                }
              </Popover>
            </div>
          </div>
        </div>

        <div className="flex min-h-8 flex-wrap items-center gap-2">
          {statuses.map((status) => (
            <FilterChip
              key={status}
              label={`סטטוס: ${PARTICIPANT_STATUS_LABELS[status]}`}
              onRemove={() => {
                setStatuses((current) => current.filter((item) => item !== status));
              }}
            />
          ))}
          {attention ? (
            <FilterChip
              label={ATTENTION_LABELS[attention].title}
              onRemove={() => {
                setAttention(null);
              }}
            />
          ) : null}
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="h-8 rounded-md px-2 text-xs font-medium text-accent-ink hover:bg-accent-soft"
            >
              ניקוי כל המסננים
            </button>
          ) : null}
          <p className="ms-auto text-xs text-ink-3" aria-live="polite">
            מוצגים {formatNumber(visibleRows.length)} מתוך {formatNumber(rows.length)} נבדקים
          </p>
        </div>
      </div>

      <ParticipantsTable
        rows={visibleRows}
        visibleColumns={visibleColumns}
        sortKey={sortKey}
        sortDirection={sortDirection}
        onSort={handleSort}
        selectedDyadId={selectedDyadId}
        onOpen={setSelectedDyadId}
        emptyState={
          <EmptyState
            compact
            title="לא נמצאו נבדקים"
            description="אין נבדקים התואמים את החיפוש או את המסננים שנבחרו."
            action={
              <Button size="sm" onClick={clearFilters}>
                ניקוי המסננים
              </Button>
            }
          />
        }
      />

      {selectedDyad ? (
        <DyadDrawer
          dyad={selectedDyad}
          onClose={() => {
            setSelectedDyadId(null);
          }}
        />
      ) : null}
    </>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="animate-fade inline-flex h-8 items-center gap-1 rounded-md border border-teal-200 bg-accent-soft ps-2.5 pe-1 text-xs font-medium text-accent-ink">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`הסרת המסנן: ${label}`}
        className="flex size-6 items-center justify-center rounded-sm hover:bg-teal-100"
      >
        <X size={13} aria-hidden="true" />
      </button>
    </span>
  );
}

export function ParticipantsPage() {
  return (
    <div className="space-y-4 md:space-y-5">
      <PageIntro>
        הנבדקים במחקר, לפי צמדים: כל ילד/ה וההורה המלווה. הזיהוי נעשה באמצעות קוד מחקר בלבד, ללא
        פרטים מזהים. בחירה בשורה פותחת את פרטי הצמד.
      </PageIntro>
      <DataStatusGate emptyLead="רשימת הנבדקים תוצג כאן לאחר טעינת נתונים.">
        {(dataset) => <ParticipantsContent dataset={dataset} />}
      </DataStatusGate>
    </div>
  );
}
