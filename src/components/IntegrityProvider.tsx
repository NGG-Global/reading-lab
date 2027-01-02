import { useMemo, useState, type ReactNode } from 'react';
import { IntegrityContext, type IntegrityViewValue } from '../hooks/integrityContext';
import { EMPTY_INTEGRITY_FILTERS, type IntegrityFilters, type IntegrityGrouping } from '../services/dataIntegrity';

/** מחזיק את הסינון והקיבוץ של עמוד התקינות בזיכרון בלבד. */
export function IntegrityProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<IntegrityFilters>(EMPTY_INTEGRITY_FILTERS);
  const [grouping, setGrouping] = useState<IntegrityGrouping>('none');
  const value = useMemo<IntegrityViewValue>(() => ({ filters, setFilters, grouping, setGrouping }), [filters, grouping]);
  return <IntegrityContext value={value}>{children}</IntegrityContext>;
}
