import { createContext } from 'react';
import type { FileFilters } from '../services/fileCenter';

export interface FileCenterFiltersValue {
  filters: FileFilters;
  setFilters: (filters: FileFilters) => void;
  /** הקובץ שפרטיו פתוחים. בזיכרון בלבד, לא בכתובת העמוד. */
  openFileId: string | null;
  setOpenFileId: (id: string | null) => void;
}

export const FileCenterFiltersContext = createContext<FileCenterFiltersValue | null>(null);
