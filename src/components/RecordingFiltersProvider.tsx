import { useMemo, useState, type ReactNode } from 'react';
import {
  RecordingFiltersContext,
  type RecordingFiltersContextValue,
} from '../hooks/recordingFiltersContext';
import type { RecordingGrouping } from '../models';
import {
  DEFAULT_RECORDING_SORT,
  EMPTY_RECORDING_FILTERS,
  type RecordingFilters,
  type RecordingSort,
} from '../services/recordingTable';

/**
 * מחזיק את הסינון, המיון והקיבוץ של טבלת ההקלטות מעל לעמודים, כך שהם נשמרים
 * במעבר בין עמודים. המצב בזיכרון בלבד ונמחק ביציאה מהמערכת.
 */
export function RecordingFiltersProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<RecordingFilters>(EMPTY_RECORDING_FILTERS);
  const [sort, setSort] = useState<RecordingSort>(DEFAULT_RECORDING_SORT);
  const [grouping, setGrouping] = useState<RecordingGrouping>('none');

  const value = useMemo<RecordingFiltersContextValue>(
    () => ({ filters, setFilters, sort, setSort, grouping, setGrouping }),
    [filters, sort, grouping],
  );
  return <RecordingFiltersContext value={value}>{children}</RecordingFiltersContext>;
}
