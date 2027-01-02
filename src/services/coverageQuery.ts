import type { CoverageCell, CoverageLanguage, CoverageRow, CoverageStatus } from '../models';
import { codeCollator } from '../utils/collation';

/*
 * חיפוש, סינון, מיון וקיבוץ של מטריצת הכיסוי (שלב 21A). סינון לפי סטטוס משאיר את השורה
 * כולה, כדי שהכפולות האחרות ישארו לעיון; הקיבוץ לפי מהדורה הוא היחיד שבו עמודה היא אותה
 * כפולה בכל השורות.
 */

export const COVERAGE_GROUPINGS = ['edition', 'participant', 'language', 'session', 'researcher'] as const;
export type CoverageGrouping = (typeof COVERAGE_GROUPINGS)[number];

export const COVERAGE_SORTS = ['participant', 'completion', 'open'] as const;
export type CoverageSort = (typeof COVERAGE_SORTS)[number];

export interface CoverageFilters {
  search: string;
  storyId: string;
  language: CoverageLanguage | '';
  researcherId: string;
  statuses: readonly CoverageStatus[];
  showWithdrawn: boolean;
}

export const EMPTY_COVERAGE_FILTERS: CoverageFilters = {
  search: '',
  storyId: '',
  language: '',
  researcherId: '',
  statuses: [],
  showWithdrawn: false,
};

export function countCoverageFilters(filters: CoverageFilters): number {
  return (
    [filters.search.trim(), filters.storyId, filters.language, filters.researcherId].filter((value) => value !== '').length +
    (filters.statuses.length > 0 ? 1 : 0) +
    (filters.showWithdrawn ? 1 : 0)
  );
}

export function filterCoverageRows(rows: readonly CoverageRow[], filters: CoverageFilters): CoverageRow[] {
  const search = filters.search.trim().toLowerCase();
  const statuses = new Set(filters.statuses);
  return rows.filter(
    (row) =>
      (filters.showWithdrawn || row.child.status !== 'withdrawn') &&
      (search === '' || row.child.code.toLowerCase().includes(search)) &&
      (filters.storyId === '' || row.storyId === filters.storyId) &&
      (filters.language === '' || row.language === filters.language) &&
      (filters.researcherId === '' || row.session.researcherId === filters.researcherId) &&
      (statuses.size === 0 || row.cells.some((cell) => statuses.has(cell.status))),
  );
}

/** שיעור הכפולות המאושרות מתוך אלה שתועד שהוצגו. `null` – אין מכנה. */
export function completionOf(row: CoverageRow): number | null {
  const { numerator, denominator } = row.metrics.approved;
  return denominator === 0 ? null : numerator / denominator;
}

function openCount(row: CoverageRow): number {
  return row.cells.filter((cell) => !['approved', 'not_presented', 'excluded'].includes(cell.status)).length;
}

export function sortCoverageRows(rows: readonly CoverageRow[], sort: CoverageSort): CoverageRow[] {
  const byParticipant = (a: CoverageRow, b: CoverageRow) =>
    codeCollator.compare(a.child.code, b.child.code) || a.session.sequence - b.session.sequence || (a.language === b.language ? 0 : a.language === 'hebrew' ? -1 : 1);
  return [...rows].sort((a, b) => {
    // שורה בלי מכנה אינה 0%: היא בסוף הרשימה.
    if (sort === 'completion') return (completionOf(a) ?? 2) - (completionOf(b) ?? 2) || byParticipant(a, b);
    if (sort === 'open') return openCount(b) - openCount(a) || byParticipant(a, b);
    return byParticipant(a, b);
  });
}

export interface CoverageColumn {
  ordinal: number;
  /** תווית העמוד המודפסת, רק בקבוצה של מהדורה אחת. */
  pageLabel: string | null;
}

export interface CoverageGroup {
  key: string;
  /** השורה הראשונה, שממנה נגזרת כותרת הקבוצה. */
  sample: CoverageRow;
  rows: CoverageRow[];
  columns: CoverageColumn[];
  /** כל השורות מאותה מהדורה, ולכן אותו מספר עמודה הוא אותה כפולה. */
  isSingleEdition: boolean;
}

function groupKeyOf(row: CoverageRow, grouping: CoverageGrouping): string {
  switch (grouping) {
    case 'edition':
      return row.edition?.id ?? `none|${row.storyId ?? ''}|${row.language}`;
    case 'participant':
      return row.child.id;
    case 'language':
      return row.language;
    case 'session':
      return String(row.session.sequence);
    case 'researcher':
      return row.session.researcherId ?? '';
  }
}

/** הקבוצות והעמודות שלהן. העמודות הן כל מספרי הכפולות שבשורות הקבוצה. */
export function groupCoverageRows(rows: readonly CoverageRow[], grouping: CoverageGrouping): CoverageGroup[] {
  const groups = new Map<string, CoverageRow[]>();
  for (const row of rows) {
    const key = groupKeyOf(row, grouping);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  const result = [...groups].flatMap(([key, members]): CoverageGroup[] => {
    const [sample] = members;
    if (sample === undefined) return [];
    const isSingleEdition = sample.edition !== null && members.every((row) => row.edition?.id === sample.edition?.id);
    // איחוד המספרים: מספור מחקרי אינו חייב להיות רציף, ואינו זהה בין מהדורות.
    const columns = new Map<number, string | null>();
    for (const row of members) {
      for (const cell of row.cells) if (!columns.has(cell.ordinal)) columns.set(cell.ordinal, cell.image.pageLabel);
    }
    return [
      {
        key,
        sample,
        rows: members,
        isSingleEdition,
        columns: [...columns].sort(([a], [b]) => a - b).map(([ordinal, pageLabel]) => ({ ordinal, pageLabel: isSingleEdition ? pageLabel : null })),
      },
    ];
  });
  if (grouping === 'edition') {
    result.sort(
      (a, b) =>
        Number(a.sample.edition === null) - Number(b.sample.edition === null) ||
        (a.sample.edition?.editionCode ?? '').localeCompare(b.sample.edition?.editionCode ?? ''),
    );
  }
  return result;
}

/** התא של עמודה בשורה. `null` – במהדורה של השורה אין כפולה כזאת. */
export function cellAt(row: CoverageRow, ordinal: number): CoverageCell | null {
  const direct = row.cells[ordinal - 1];
  return direct?.ordinal === ordinal ? direct : (row.cells.find((cell) => cell.ordinal === ordinal) ?? null);
}
