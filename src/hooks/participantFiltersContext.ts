import { createContext } from 'react';
import type { ParticipantFilters, ParticipantSort } from '../services/participantTable';

export interface ParticipantFiltersContextValue {
  filters: ParticipantFilters;
  setFilters: (filters: ParticipantFilters) => void;
  sort: ParticipantSort;
  setSort: (sort: ParticipantSort) => void;
}

export const ParticipantFiltersContext = createContext<ParticipantFiltersContextValue | null>(null);
