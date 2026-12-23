import { useMemo, useState, type ReactNode } from 'react';
import { FileCenterFiltersContext } from '../hooks/fileCenterFiltersContext';
import { EMPTY_FILE_FILTERS, type FileFilters } from '../services/fileCenter';

/** מחזיק את סינון מרכז הקבצים מעל לעמודים, בזיכרון בלבד. */
export function FileCenterFiltersProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<FileFilters>(EMPTY_FILE_FILTERS);
  const [openFileId, setOpenFileId] = useState<string | null>(null);
  const value = useMemo(() => ({ filters, setFilters, openFileId, setOpenFileId }), [filters, openFileId]);
  return <FileCenterFiltersContext value={value}>{children}</FileCenterFiltersContext>;
}
