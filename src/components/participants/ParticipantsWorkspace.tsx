import { FilterX, Search, SlidersHorizontal, Undo2, UserPlus } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useParticipantFilters } from '../../hooks/useParticipantFilters';
import { useStudyData } from '../../hooks/useStudyData';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import {
  buildParticipantTableRows,
  countActiveFilters,
  EMPTY_FILTERS,
  filterParticipantRows,
  listResearcherIds,
  sortParticipantRows,
} from '../../services/participantTable';
import { formatNumber } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { INPUT_CLASS } from '../ui/Field';
import { AddParticipantDialog } from './AddParticipantDialog';
import { ParticipantDetailPanel } from './ParticipantDetailPanel';
import { ParticipantFiltersPanel } from './ParticipantFiltersPanel';
import { ParticipantsTable } from './ParticipantsTable';

interface ParticipantsWorkspaceProps {
  dataset: StudyDataset;
}

/** סביבת העבודה לניהול נבדקים: חיפוש, סינון, מיון, הוספה ועריכה. */
export function ParticipantsWorkspace({ dataset }: ParticipantsWorkspaceProps) {
  const { filters, setFilters, sort, setSort } = useParticipantFilters();
  const { lastChange, undoLastChange, isBusy, actionError } = useStudyData();
  const canEdit = useCanEdit();
  const searchId = useId();
  const filtersPanelId = useId();

  const activeFilterCount = countActiveFilters(filters);
  // לוח הסינון סגור כברירת מחדל, כדי שהתוצאות יוצגו מיד; מספר הסינונים הפעילים מוצג בכפתור.
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  // הנבדק/ת שנבחר/ה נשמר/ת במצב הרכיב בלבד – לא בכתובת העמוד.
  const [openChildId, setOpenChildId] = useState<string | null>(null);
  const [selectedSessions, setSelectedSessions] = useState<ReadonlyMap<string, string>>(new Map());

  const rows = useMemo(() => buildParticipantTableRows(dataset), [dataset]);
  const researcherIds = useMemo(() => listResearcherIds(dataset), [dataset]);
  const visibleRows = useMemo(
    () => sortParticipantRows(filterParticipantRows(rows, filters, selectedSessions), sort),
    [rows, filters, selectedSessions, sort],
  );

  const totalCount = rows.filter(
    (row) => filters.includeArchived || row.child.archivedOn === null,
  ).length;
  const hasCriteria = activeFilterCount > 0 || filters.search.trim() !== '';
  const openRow = rows.find((row) => row.child.id === openChildId) ?? null;

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor={searchId} className="block text-sm font-medium text-ink">
            חיפוש לפי קוד נבדק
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
          disabled={!hasCriteria}
          onClick={() => {
            setFilters(EMPTY_FILTERS);
          }}
        >
          ניקוי כל הסינונים
        </Button>
        {canEdit ? (
          <Button
            variant="primary"
            icon={<UserPlus size={18} aria-hidden="true" />}
            onClick={() => {
              setIsAdding(true);
            }}
          >
            הוספת נבדק
          </Button>
        ) : null}
      </div>

      {isFiltersOpen ? (
        <ParticipantFiltersPanel
          id={filtersPanelId}
          filters={filters}
          researcherIds={researcherIds}
          onChange={setFilters}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-ink-2" role="status">
          מוצגים {formatNumber(visibleRows.length)} מתוך {formatNumber(totalCount)} נבדקים
        </p>
        {lastChange ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm text-ink-2" role="status">
              השינוי האחרון: {lastChange}
            </p>
            <Button
              icon={<Undo2 size={16} aria-hidden="true" />}
              disabled={isBusy}
              onClick={() => {
                void undoLastChange();
              }}
            >
              ביטול השינוי האחרון
            </Button>
          </div>
        ) : null}
      </div>

      {actionError ? (
        <p role="alert" className="text-sm text-danger-ink">
          {actionError}
        </p>
      ) : null}

      {visibleRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
          <p className="text-sm font-semibold text-ink">לא נמצאו נבדקים מתאימים</p>
          <p className="mt-1 text-sm text-ink-2">
            {hasCriteria
              ? 'אפשר לשנות את החיפוש או לנקות את הסינונים.'
              : canEdit
                ? 'אפשר להוסיף נבדק באמצעות הכפתור "הוספת נבדק".'
                : 'במחקר זה עדיין אין נבדקים רשומים.'}
          </p>
        </div>
      ) : (
        <ParticipantsTable
          rows={visibleRows}
          stories={dataset.stories}
          sort={sort}
          onSortChange={setSort}
          onOpen={setOpenChildId}
          onSelectSession={(childId, sessionId) => {
            setSelectedSessions((current) => new Map(current).set(childId, sessionId));
          }}
        />
      )}

      {isAdding && canEdit ? (
        <AddParticipantDialog
          dataset={dataset}
          researcherIds={researcherIds}
          onClose={() => {
            setIsAdding(false);
          }}
          onCreated={() => {
            setIsAdding(false);
          }}
        />
      ) : null}

      {openRow ? (
        <ParticipantDetailPanel
          key={openRow.child.id}
          dataset={dataset}
          row={openRow}
          initialSessionId={
            visibleRows.find((entry) => entry.row.child.id === openRow.child.id)?.session?.session
              .id ?? openRow.relevantSessionId
          }
          researcherIds={researcherIds}
          onClose={() => {
            setOpenChildId(null);
          }}
        />
      ) : null}
    </>
  );
}
