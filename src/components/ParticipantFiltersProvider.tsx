import { useMemo, useState, type ReactNode } from 'react';
import {
  ParticipantFiltersContext,
  type ParticipantFiltersContextValue,
} from '../hooks/participantFiltersContext';
import {
  DEFAULT_SORT,
  EMPTY_FILTERS,
  type ParticipantFilters,
  type ParticipantSort,
} from '../services/participantTable';

/**
 * מחזיק את הסינון והמיון של טבלת הנבדקים מעל לעמודים, כך שעמוד הסקירה הכללית
 * יכול לפתוח את הטבלה עם סינון מתאים בלי להעביר דבר בכתובת העמוד.
 */
export function ParticipantFiltersProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<ParticipantFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<ParticipantSort>(DEFAULT_SORT);

  const value = useMemo<ParticipantFiltersContextValue>(
    () => ({ filters, setFilters, sort, setSort }),
    [filters, sort],
  );
  return <ParticipantFiltersContext value={value}>{children}</ParticipantFiltersContext>;
}
