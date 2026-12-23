import { useCallback, useContext } from 'react';
import { useNavigate } from 'react-router';
import { EMPTY_FILE_FILTERS, type FileFilters } from '../services/fileCenter';
import { FileCenterFiltersContext, type FileCenterFiltersValue } from './fileCenterFiltersContext';

/** סינון מרכז הקבצים. נשמר בזיכרון בלבד ואינו מופיע בכתובת העמוד. */
export function useFileCenterFilters(): FileCenterFiltersValue {
  const value = useContext(FileCenterFiltersContext);
  if (!value) throw new Error('useFileCenterFilters must be used inside FileCenterFiltersProvider.');
  return value;
}

/** מעבר למרכז הקבצים עם סינון מוכן. הסינון נקבע בזיכרון לפני הניווט. */
export function useOpenFileCenter(): (filters: Partial<FileFilters>) => void {
  const { setFilters } = useFileCenterFilters();
  const navigate = useNavigate();
  return useCallback(
    (filters) => {
      setFilters({ ...EMPTY_FILE_FILTERS, ...filters });
      void navigate('/files');
    },
    [setFilters, navigate],
  );
}
