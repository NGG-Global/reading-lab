import { createContext } from 'react';
import type { RecordingGrouping } from '../models';
import type { RecordingFilters, RecordingSort } from '../services/recordingTable';

export interface RecordingFiltersContextValue {
  filters: RecordingFilters;
  setFilters: (filters: RecordingFilters) => void;
  sort: RecordingSort;
  setSort: (sort: RecordingSort) => void;
  grouping: RecordingGrouping;
  setGrouping: (grouping: RecordingGrouping) => void;
}

export const RecordingFiltersContext = createContext<RecordingFiltersContextValue | null>(null);
