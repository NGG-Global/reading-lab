import { useMemo, useState, type ReactNode } from 'react';
import {
  CoverageContext,
  EMPTY_READINESS_FILTERS,
  type CoverageTab,
  type CoverageValue,
  type ReadinessFilters,
} from '../hooks/coverageContext';
import { EMPTY_ISSUE_FILTERS, type IssueFilters } from '../services/coverageIssues';
import { EMPTY_COVERAGE_FILTERS, type CoverageFilters, type CoverageGrouping, type CoverageSort } from '../services/coverageQuery';
import { DEFAULT_BOOK_ALIASES, type BookAlias } from '../services/enrichmentNames';

/** מחזיק את מצב עמוד הכיסוי בזיכרון בלבד. */
export function CoverageProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<CoverageTab>('overview');
  const [filters, setFilters] = useState<CoverageFilters>(EMPTY_COVERAGE_FILTERS);
  const [grouping, setGrouping] = useState<CoverageGrouping>('edition');
  const [sort, setSort] = useState<CoverageSort>('participant');
  const [isCompact, setIsCompact] = useState(true);
  const [openCellKey, setOpenCellKey] = useState<string | null>(null);
  const [readinessFilters, setReadinessFilters] = useState<ReadinessFilters>(EMPTY_READINESS_FILTERS);
  const [issueFilters, setIssueFilters] = useState<IssueFilters>(EMPTY_ISSUE_FILTERS);
  const [aliases, setAliases] = useState<readonly BookAlias[]>(DEFAULT_BOOK_ALIASES);
  const value = useMemo<CoverageValue>(
    () => ({
      tab,
      setTab,
      filters,
      setFilters,
      grouping,
      setGrouping,
      sort,
      setSort,
      isCompact,
      setIsCompact,
      openCellKey,
      setOpenCellKey,
      readinessFilters,
      setReadinessFilters,
      issueFilters,
      setIssueFilters,
      aliases,
      setAliases,
    }),
    [tab, filters, grouping, sort, isCompact, openCellKey, readinessFilters, issueFilters, aliases],
  );
  return <CoverageContext value={value}>{children}</CoverageContext>;
}
