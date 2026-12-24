import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export interface TableSort<K extends string> {
  key: K;
  direction: 'asc' | 'desc';
}

interface SortableHeaderProps<K extends string> {
  label: ReactNode;
  sortKey: K;
  /** `null` – הטבלה אינה ממוינת לפי עמודה. */
  sort: TableSort<K> | null;
  onSortChange: (sort: TableSort<K>) => void;
  /** העמודה נשארת במקומה בגלילה אופקית של הטבלה. */
  isPinned?: boolean;
}

/** כותרת עמודה הניתנת למיון. לחיצה חוזרת הופכת את כיוון המיון. */
export function SortableHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSortChange,
  isPinned = false,
}: SortableHeaderProps<K>) {
  const isActive = sort?.key === sortKey;
  const Icon = !isActive ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={isActive ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn(
        'px-1 py-1 text-start font-medium whitespace-nowrap',
        isPinned && 'sticky start-0 z-10 bg-surface-sunken',
      )}
    >
      <button
        type="button"
        onClick={() => {
          onSortChange({
            key: sortKey,
            direction: isActive && sort.direction === 'asc' ? 'desc' : 'asc',
          });
        }}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-sm px-2 hover:bg-navy-100 hover:text-ink"
      >
        {label}
        <Icon size={14} className={isActive ? 'text-accent' : 'text-ink-3'} aria-hidden="true" />
      </button>
    </th>
  );
}
