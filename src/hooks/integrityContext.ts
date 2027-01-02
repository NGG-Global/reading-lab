import { createContext } from 'react';
import type { IntegrityFilters, IntegrityGrouping } from '../services/dataIntegrity';

/** מצב עמוד התקינות, בזיכרון בלבד: נשמר במעבר לעמוד אחר וחזרה, ונמחק ביציאה ובטעינה מחדש. */
export interface IntegrityViewValue {
  filters: IntegrityFilters;
  setFilters: (filters: IntegrityFilters) => void;
  grouping: IntegrityGrouping;
  setGrouping: (grouping: IntegrityGrouping) => void;
}

export const IntegrityContext = createContext<IntegrityViewValue | null>(null);
