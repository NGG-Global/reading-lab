import type {
  AnalysisMeasurementSource,
  FixationCategory,
  FixationExclusionReason,
  FixationMappingStatus,
  FixationQualityFlag,
  PrintedLanguage,
} from '../models';
import {
  isIncluded,
  mappingStatusOf,
  observationFlags,
  type FixationObservation,
  type ObservationContext,
} from './fixationDataset';
import { fixationColumn, sessionCodeOf, type FixationColumnId, type RecordingStarts } from './fixationColumns';

/*
 * סינון, חיפוש ומיון של תצפיות. התנאים שתלויים במקטע נבדקים פעם אחת לכל מקטע ולא לכל
 * שורה, כדי שסינון של מאות אלפי תצפיות יישאר מהיר. הסינון משפיע על התצוגה ועל הייצוא
 * החקרני בלבד, ולעולם לא על מה שנספר בניתוח.
 */

/** תצפית בהסגר אינה שייכת לקטגוריה, אך אפשר לסנן אותה. */
export type CategoryFilter = FixationCategory | 'quarantined';
export type InclusionFilter = 'all' | 'included' | 'excluded';

export interface FixationFilters {
  search: string;
  participants: readonly string[];
  recordings: readonly string[];
  sessions: readonly string[];
  books: readonly string[];
  languages: readonly PrintedLanguage[];
  /** קודי תמונות הייחוס, כולל כריכה ועמוד שער. */
  spreads: readonly string[];
  categories: readonly CategoryFilter[];
  aoiVersions: readonly string[];
  sources: readonly AnalysisMeasurementSource[];
  mappings: readonly FixationMappingStatus[];
  minDurationMs: number | null;
  maxDurationMs: number | null;
  inclusion: InclusionFilter;
  exclusions: readonly FixationExclusionReason[];
  flags: readonly FixationQualityFlag[];
}

export const NO_FIXATION_FILTERS: FixationFilters = {
  search: '',
  participants: [],
  recordings: [],
  sessions: [],
  books: [],
  languages: [],
  spreads: [],
  categories: [],
  aoiVersions: [],
  sources: [],
  mappings: [],
  minDurationMs: null,
  maxDurationMs: null,
  inclusion: 'all',
  exclusions: [],
  flags: [],
};

export interface FixationSort {
  key: FixationColumnId;
  direction: 'asc' | 'desc';
}

/** מספר המסננים הפעילים, לתצוגה ולכפתור הניקוי. */
export function countActiveFilters(filters: FixationFilters): number {
  const lists = [
    filters.participants, filters.recordings, filters.sessions, filters.books, filters.languages, filters.spreads,
    filters.categories, filters.aoiVersions, filters.sources, filters.mappings, filters.exclusions, filters.flags,
  ];
  return (
    lists.filter((list) => list.length > 0).length +
    Number(filters.search.trim() !== '') +
    Number(filters.minDurationMs !== null || filters.maxDurationMs !== null) +
    Number(filters.inclusion !== 'all')
  );
}

function allows<T>(list: readonly T[], value: T | null): boolean {
  return list.length === 0 || (value !== null && list.includes(value));
}

function matchesContext(context: ObservationContext, filters: FixationFilters): boolean {
  return (
    allows(filters.participants, context.participantCode) &&
    allows(filters.recordings, context.recordingKey) &&
    allows(filters.sessions, sessionCodeOf(context)) &&
    allows<string>(filters.books, context.storyId) &&
    allows(filters.languages, context.printedLanguage) &&
    allows(filters.spreads, context.referenceCode) &&
    allows(filters.aoiVersions, context.aoiVersion) &&
    allows(filters.sources, context.measurementSource)
  );
}

function contextHasText(context: ObservationContext, needle: string): boolean {
  return [context.participantCode, context.analysisParticipantId, context.recordingKey, context.referenceCode, context.sectionCode, context.enrichmentCode].some(
    (value) => value?.toLowerCase().includes(needle) === true,
  );
}

/** החיפוש: חלק מקוד הנבדק/ת, ההקלטה, התמונה, המקטע או ההעשרה, או מספר קיבוע מדויק. */
export function filterObservations(
  observations: readonly FixationObservation[],
  filters: FixationFilters,
): readonly FixationObservation[] {
  if (countActiveFilters(filters) === 0) return observations;
  const needle = filters.search.trim().toLowerCase();
  const categories = new Set<CategoryFilter>(filters.categories);
  const mappings = new Set(filters.mappings);
  const exclusions = new Set(filters.exclusions);
  const flags = new Set(filters.flags);
  const contexts = new Map<ObservationContext, { matches: boolean; hasText: boolean }>();
  return observations.filter((entry) => {
    let context = contexts.get(entry.context);
    if (context === undefined) {
      context = {
        matches: matchesContext(entry.context, filters),
        hasText: needle === '' || contextHasText(entry.context, needle),
      };
      contexts.set(entry.context, context);
    }
    if (!context.matches) return false;
    if (!context.hasText && entry.record.fixationId.toLowerCase() !== needle) return false;
    if (filters.inclusion !== 'all' && isIncluded(entry) !== (filters.inclusion === 'included')) return false;
    if (categories.size > 0 && !categories.has(entry.category ?? 'quarantined')) return false;
    if (exclusions.size > 0 && (entry.exclusion === null || !exclusions.has(entry.exclusion))) return false;
    if (mappings.size > 0 && !mappings.has(mappingStatusOf(entry))) return false;
    const { durationMs } = entry.record;
    // משך חסר אינו אפס: הוא אינו נכלל באף טווח.
    if (filters.minDurationMs !== null && (durationMs === null || durationMs < filters.minDurationMs)) return false;
    if (filters.maxDurationMs !== null && (durationMs === null || durationMs > filters.maxDurationMs)) return false;
    return flags.size === 0 || observationFlags(entry).some((flag) => flags.has(flag));
  });
}

type SortValue = number | string | bigint | null;

/** ערך חסר בא תמיד בסוף, בשני כיווני המיון. סדר שווה נשאר סדר המקטעים והזמן. */
export function sortObservations(
  observations: readonly FixationObservation[],
  sort: FixationSort | null,
  starts: RecordingStarts,
): readonly FixationObservation[] {
  if (sort === null) return observations;
  const column = fixationColumn(sort.key);
  const keyOf = (entry: FixationObservation): SortValue => {
    if (sort.key === 'start_timestamp_ns') return entry.record.startNs;
    if (sort.key === 'end_timestamp_ns') return entry.record.endNs;
    if (sort.key === 'fixation_id' && /^\d{1,15}$/.test(entry.record.fixationId)) return Number(entry.record.fixationId);
    return column.value(entry, starts);
  };
  const keys = observations.map(keyOf);
  const order = Uint32Array.from(keys, (_, index) => index);
  const sign = sort.direction === 'asc' ? 1 : -1;
  order.sort((a, b) => {
    const left = keys[a] ?? null;
    const right = keys[b] ?? null;
    if (left === right) return a - b;
    if (left === null) return 1;
    if (right === null) return -1;
    if (typeof left !== typeof right) return typeof left === 'string' ? 1 : -1;
    return left < right ? -sign : left > right ? sign : a - b;
  });
  const sorted: FixationObservation[] = [];
  for (const index of order) {
    const entry = observations[index];
    if (entry !== undefined) sorted.push(entry);
  }
  return sorted;
}

export interface FixationFilterOptions {
  participants: string[];
  recordings: string[];
  sessions: string[];
  books: string[];
  languages: PrintedLanguage[];
  spreads: string[];
  aoiVersions: string[];
  sources: AnalysisMeasurementSource[];
  categories: CategoryFilter[];
  mappings: FixationMappingStatus[];
  exclusions: FixationExclusionReason[];
  flags: FixationQualityFlag[];
}

/** הערכים שקיימים בתצפיות שנפתחו. מסנן שאין לו ערך אינו מוצג. */
export function filterOptionsOf(observations: readonly FixationObservation[]): FixationFilterOptions {
  const contexts = new Set<ObservationContext>();
  const categories = new Set<CategoryFilter>();
  const mappings = new Set<FixationMappingStatus>();
  const exclusions = new Set<FixationExclusionReason>();
  const flags = new Set<FixationQualityFlag>();
  for (const entry of observations) {
    if (!contexts.has(entry.context)) {
      contexts.add(entry.context);
      entry.context.sectionFlags.forEach((flag) => flags.add(flag));
    }
    categories.add(entry.category ?? 'quarantined');
    mappings.add(mappingStatusOf(entry));
    if (entry.exclusion !== null) exclusions.add(entry.exclusion);
    if (entry.repeated || entry.quarantine !== null || entry.localUnknownReason !== null) {
      observationFlags(entry).forEach((flag) => flags.add(flag));
    }
  }
  const collect = <T extends string>(pick: (context: ObservationContext) => T | null): T[] =>
    [...new Set([...contexts].flatMap((context) => pick(context) ?? []))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return {
    participants: collect((context) => context.participantCode),
    recordings: collect((context) => context.recordingKey),
    sessions: collect(sessionCodeOf),
    books: collect((context) => context.storyId),
    languages: collect((context) => context.printedLanguage),
    spreads: collect((context) => context.referenceCode),
    aoiVersions: collect((context) => context.aoiVersion),
    sources: collect((context) => context.measurementSource),
    categories: [...categories],
    mappings: [...mappings],
    exclusions: [...exclusions],
    flags: [...flags],
  };
}
