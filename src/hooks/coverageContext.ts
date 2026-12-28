import { createContext } from 'react';
import type { ReadinessStatus } from '../models';
import type { IssueFilters } from '../services/coverageIssues';
import type { CoverageFilters, CoverageGrouping, CoverageSort } from '../services/coverageQuery';
import type { BookAlias } from '../services/enrichmentNames';

export type CoverageTab = 'overview' | 'matrix' | 'enrichments' | 'readiness' | 'issues';
export type Hypothesis = 'h1' | 'h2' | 'h3';

export interface ReadinessFilters {
  search: string;
  hypothesis: Hypothesis | '';
  status: ReadinessStatus | '';
}

export const EMPTY_READINESS_FILTERS: ReadinessFilters = { search: '', hypothesis: '', status: '' };

/**
 * מצב עמוד הכיסוי, בזיכרון בלבד ומעל לעמודים, כדי שחזרה מעמוד אחר תשמור על הסינון ועל
 * הכפולה הפתוחה. נמחק ביציאה, בהחלפת מחקר ובטעינה מחדש; דבר ממנו אינו מופיע בכתובת.
 */
export interface CoverageValue {
  tab: CoverageTab;
  setTab: (tab: CoverageTab) => void;
  filters: CoverageFilters;
  setFilters: (filters: CoverageFilters) => void;
  grouping: CoverageGrouping;
  setGrouping: (grouping: CoverageGrouping) => void;
  sort: CoverageSort;
  setSort: (sort: CoverageSort) => void;
  isCompact: boolean;
  setIsCompact: (isCompact: boolean) => void;
  /** המפתח של הכפולה הפתוחה במגירה. */
  openCellKey: string | null;
  setOpenCellKey: (key: string | null) => void;
  readinessFilters: ReadinessFilters;
  setReadinessFilters: (filters: ReadinessFilters) => void;
  issueFilters: IssueFilters;
  setIssueFilters: (filters: IssueFilters) => void;
  /** הקיצורים של הספרים בשמות ההעשרות, לביקור זה. */
  aliases: readonly BookAlias[];
  setAliases: (aliases: readonly BookAlias[]) => void;
}

export const CoverageContext = createContext<CoverageValue | null>(null);
