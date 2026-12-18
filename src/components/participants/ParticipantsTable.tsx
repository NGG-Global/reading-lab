import { ArrowDown, ArrowUp, ArrowUpDown, PanelLeftOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import type {
  ParticipantRow,
  ParticipantSortKey,
  SortDirection,
} from '../../services/participantOverview';
import { cn } from '../../utils/cn';
import { formatDate, formatDayMonth, formatNumber } from '../../utils/format';
import { PARTICIPANT_ROLE_LABELS, PARTICIPANT_STATUS_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { StageStateLabel } from '../workflow/StageStateLabel';
import { ParticipantStatusBadge } from './ParticipantStatusBadge';

export type ParticipantColumnKey =
  | 'dyad'
  | 'role'
  | 'age'
  | 'status'
  | 'sessions'
  | 'recordings'
  | 'quality'
  | 'mapping'
  | 'cdi'
  | 'registered';

export interface ParticipantColumn {
  key: ParticipantColumnKey;
  label: string;
  sortKey?: ParticipantSortKey;
  /** עמודה ברמת הצמד – מוצגת בשורת הילד/ה בלבד. */
  dyadLevel?: boolean;
  align?: 'start' | 'end';
}

export const PARTICIPANT_COLUMNS: readonly ParticipantColumn[] = [
  { key: 'dyad', label: 'קוד צמד' },
  { key: 'role', label: 'תפקיד' },
  { key: 'age', label: 'גיל (חודשים)', sortKey: 'ageMonths', align: 'end' },
  { key: 'status', label: 'סטטוס', sortKey: 'status' },
  { key: 'sessions', label: 'מפגשים', sortKey: 'sessions', dyadLevel: true },
  { key: 'recordings', label: 'הקלטות', dyadLevel: true, align: 'end' },
  { key: 'quality', label: 'בקרת איכות', dyadLevel: true },
  { key: 'mapping', label: 'מיפוי', dyadLevel: true },
  { key: 'cdi', label: 'CDI-III', dyadLevel: true },
  { key: 'registered', label: 'תאריך רישום', sortKey: 'registeredOn' },
];

interface ParticipantsTableProps {
  rows: readonly ParticipantRow[];
  visibleColumns: ReadonlySet<ParticipantColumnKey>;
  sortKey: ParticipantSortKey;
  sortDirection: SortDirection;
  onSort: (key: ParticipantSortKey) => void;
  selectedDyadId: string | null;
  onOpen: (dyadId: string) => void;
  /** מוצג מתחת לכותרות כאשר אין שורות. */
  emptyState?: ReactNode;
}

const HEAD =
  'sticky top-0 z-20 h-10 border-b border-line bg-surface-sunken px-3 text-xs font-medium whitespace-nowrap text-ink-2';
const CELL = 'h-12 border-b border-line px-3 whitespace-nowrap';

function SortHeader({
  column,
  sortKey,
  sortDirection,
  onSort,
}: {
  column: ParticipantColumn;
  sortKey: ParticipantSortKey;
  sortDirection: SortDirection;
  onSort: (key: ParticipantSortKey) => void;
}) {
  const isSorted = column.sortKey === sortKey;
  const ariaSort = isSorted ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined;
  const Icon = isSorted ? (sortDirection === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th
      scope="col"
      {...(ariaSort ? { 'aria-sort': ariaSort } : {})}
      className={cn(HEAD, column.align === 'end' ? 'text-end' : 'text-start')}
    >
      {column.sortKey ? (
        <button
          type="button"
          onClick={() => {
            if (column.sortKey) onSort(column.sortKey);
          }}
          className={cn(
            'group -mx-1.5 inline-flex h-8 items-center gap-1 rounded-sm px-1.5 hover:bg-surface-hover hover:text-ink',
            isSorted && 'text-ink',
          )}
        >
          {column.label}
          <Icon
            size={13}
            aria-hidden="true"
            className={cn(
              isSorted ? 'text-accent' : 'text-ink-3 opacity-0 group-hover:opacity-100',
            )}
          />
        </button>
      ) : (
        column.label
      )}
    </th>
  );
}

function DyadLevelPlaceholder() {
  return (
    <>
      <span aria-hidden="true" className="text-line-strong">
        —
      </span>
      <span className="sr-only">מוצג בשורת הילד/ה</span>
    </>
  );
}

function renderCell(column: ParticipantColumnKey, row: ParticipantRow): ReactNode {
  switch (column) {
    case 'dyad':
      return (
        <LtrText mono className="text-ink-2">
          {row.dyadId}
        </LtrText>
      );
    case 'role':
      return <span className="text-ink-2">{PARTICIPANT_ROLE_LABELS[row.role]}</span>;
    case 'age':
      return row.ageMonths === null ? (
        <span className="text-line-strong" aria-label="לא רלוונטי">
          –
        </span>
      ) : (
        formatNumber(row.ageMonths)
      );
    case 'status':
      return <ParticipantStatusBadge status={row.status} />;
    case 'sessions':
      return (
        <span className="flex items-baseline gap-2">
          <span className="tabular-nums">
            <span className="font-medium text-ink">{formatNumber(row.completedSessions)}</span>
            <span className="text-ink-3"> / {formatNumber(row.plannedSessions)}</span>
          </span>
          {row.nextSessionOn ? (
            <span className="text-xs text-ink-3">
              הבא <LtrText>{formatDayMonth(row.nextSessionOn)}</LtrText>
            </span>
          ) : null}
        </span>
      );
    case 'recordings':
      return formatNumber(row.recordingCount);
    case 'quality':
      return <StageStateLabel stage="quality" state={row.quality} className="text-[0.8125rem]" />;
    case 'mapping':
      return <StageStateLabel stage="mapping" state={row.mapping} className="text-[0.8125rem]" />;
    case 'cdi':
      return <StageStateLabel stage="cdi" state={row.cdi} className="text-[0.8125rem]" />;
    case 'registered':
      return <LtrText className="text-ink-2">{formatDate(row.registeredOn)}</LtrText>;
  }
}

/**
 * טבלת הנבדקים: שורת ילד/ה ומתחתיה שורת ההורה המלווה, מחוברות בקו דק.
 * הכותרות ועמודת הקוד נשארות במקומן בזמן גלילה.
 */
export function ParticipantsTable({
  rows,
  visibleColumns,
  sortKey,
  sortDirection,
  onSort,
  selectedDyadId,
  onOpen,
  emptyState,
}: ParticipantsTableProps) {
  const columns = PARTICIPANT_COLUMNS.filter((column) => visibleColumns.has(column.key));

  return (
    <div
      role="region"
      aria-label="טבלת הנבדקים"
      tabIndex={0}
      className="scroll-thin relative overflow-auto rounded-xl border border-line bg-surface shadow-xs md:max-h-[calc(100dvh-17rem)] md:min-h-80"
    >
      <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, 'start-0 z-30 text-start')}>
              <button
                type="button"
                onClick={() => {
                  onSort('id');
                }}
                className={cn(
                  'group -mx-1.5 inline-flex h-8 items-center gap-1 rounded-sm px-1.5 hover:bg-surface-hover hover:text-ink',
                  sortKey === 'id' && 'text-ink',
                )}
              >
                קוד נבדק
                {sortKey === 'id' ? (
                  sortDirection === 'asc' ? (
                    <ArrowUp size={13} className="text-accent" aria-hidden="true" />
                  ) : (
                    <ArrowDown size={13} className="text-accent" aria-hidden="true" />
                  )
                ) : (
                  <ArrowUpDown
                    size={13}
                    className="text-ink-3 opacity-0 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                )}
              </button>
            </th>
            {columns.map((column) => (
              <SortHeader
                key={column.key}
                column={column}
                sortKey={sortKey}
                sortDirection={sortDirection}
                onSort={onSort}
              />
            ))}
            <th scope="col" className={cn(HEAD, 'w-px text-end')}>
              <span className="sr-only">פעולות</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isChild = row.role === 'child';
            const isSelected = row.dyadId === selectedDyadId;
            return (
              <tr
                key={row.id}
                onClick={() => {
                  onOpen(row.dyadId);
                }}
                className={cn(
                  'group/row cursor-pointer transition-colors duration-150',
                  isSelected ? 'bg-accent-soft' : 'hover:bg-surface-hover',
                  !isChild && 'text-ink-2',
                )}
              >
                <th
                  scope="row"
                  className={cn(
                    CELL,
                    'sticky start-0 z-10 text-start font-medium transition-colors duration-150',
                    isSelected ? 'bg-accent-soft' : 'bg-surface group-hover/row:bg-surface-hover',
                    isChild ? 'text-ink' : 'h-10 text-ink-2',
                  )}
                >
                  <span className="flex items-center gap-2">
                    {isChild ? (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-teal-500"
                        aria-hidden="true"
                      />
                    ) : (
                      // קו מחבר להורה המלווה – בהשראת נתיב המבט שבלוגו.
                      <svg
                        viewBox="0 0 10 16"
                        aria-hidden="true"
                        className="-mt-2.5 h-4 w-2.5 shrink-0 text-teal-300"
                      >
                        <path
                          d="M8.5 0 V9 Q8.5 13 4.5 13 H0"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                    <LtrText mono>{row.id}</LtrText>
                  </span>
                </th>
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      CELL,
                      !isChild && 'h-10',
                      column.align === 'end' ? 'text-end tabular-nums' : 'text-start',
                    )}
                  >
                    {column.dyadLevel && !isChild ? (
                      <DyadLevelPlaceholder />
                    ) : column.key === 'status' && !isChild ? (
                      // מצב ההורה זהה בדרך כלל למצב הילד/ה – מוצג כטקסט שקט כדי לא להכפיל תוויות.
                      <span className="ps-2 text-xs text-ink-3">
                        {PARTICIPANT_STATUS_LABELS[row.status]}
                      </span>
                    ) : (
                      renderCell(column.key, row)
                    )}
                  </td>
                ))}
                <td className={cn(CELL, !isChild && 'h-10', 'py-0 text-end')}>
                  {isChild ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(row.dyadId);
                      }}
                      aria-label={`פרטי הצמד של ${row.id}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-ink-2 hover:bg-surface hover:text-accent-ink hover:shadow-xs hover:ring-1 hover:ring-line"
                    >
                      <PanelLeftOpen size={15} aria-hidden="true" />
                      <span className="hidden lg:inline">פרטים</span>
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 ? emptyState : null}
    </div>
  );
}
