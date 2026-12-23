import { createContext } from 'react';
import type { FileFilters } from '../services/fileCenter';

export interface FileCenterFiltersValue {
  filters: FileFilters;
  setFilters: (filters: FileFilters) => void;
}

export const FileCenterFiltersContext = createContext<FileCenterFiltersValue | null>(null);
