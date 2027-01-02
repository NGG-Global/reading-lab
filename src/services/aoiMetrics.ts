import type { FixationCategory } from '../models';
import type { CsvCell } from './csv';
import { sessionCodeOf, spreadCodeOf } from './fixationColumns';
import { isIncluded, type FixationObservation, type ObservationContext } from './fixationDataset';
import { LOCAL_GAZE_CATEGORIES } from './localMeasurement';

/*
 * סיכום לפי אזור (שלב 18E): שורה לכל הקלטה, תמונת ייחוס, קטגוריה וצירוף אזורים. קיבוע
 * שנמצא בשני אזורים חופפים נספר פעם אחת, בשורה של הצירוף שלהם, ולא פעם בכל אזור.
 */

export interface AoiMetricRow {
  key: string;
  context: ObservationContext;
  category: FixationCategory | null;
  regionIds: readonly string[];
  fixationCount: number;
  durationMs: number;
  /** תצפיות בלי משך תקין: נספרות, ואינן מוסיפות אפס לסכום בלי סימון. */
  missingDurationCount: number;
  includedCount: number;
  includedMs: number;
}

/** הסכומים בננושניות שלמות, כדי שצבירה של אלפי ערכים לא תוסיף שגיאת עיגול. */
const toNs = (ms: number) => Math.round(ms * 1e6);

export function buildAoiMetrics(observations: readonly FixationObservation[]): AoiMetricRow[] {
  const rows = new Map<string, AoiMetricRow>();
  for (const entry of observations) {
    const { context, category } = entry;
    // האזורים הם של ה-AOI המקומי. בריצה לפי Pupil Cloud הקטגוריה אינה נקבעת לפיהם.
    const regionIds = context.measurementSource === 'local_aoi' ? entry.regionIds : [];
    const owner = context.recordingKey ?? context.sectionCode ?? '';
    const key = [owner, context.referenceCode ?? '', context.aoiVersion ?? '', category ?? 'quarantined', regionIds.join('+')].join('|');
    let row = rows.get(key);
    if (row === undefined) {
      row = { key, context, category, regionIds, fixationCount: 0, durationMs: 0, missingDurationCount: 0, includedCount: 0, includedMs: 0 };
      rows.set(key, row);
    }
    const { durationMs } = entry.record;
    row.fixationCount += 1;
    if (durationMs === null) row.missingDurationCount += 1;
    else row.durationMs += toNs(durationMs);
    if (isIncluded(entry)) {
      row.includedCount += 1;
      row.includedMs += toNs(durationMs ?? 0);
    }
  }
  const rank = (category: FixationCategory | null) => (category === null ? 99 : LOCAL_GAZE_CATEGORIES.indexOf(category));
  return [...rows.values()]
    .map((row) => ({ ...row, durationMs: row.durationMs / 1e6, includedMs: row.includedMs / 1e6 }))
    .sort(
      (a, b) =>
        (a.context.recordingKey ?? '').localeCompare(b.context.recordingKey ?? '', 'en', { numeric: true }) ||
        (a.context.referenceCode ?? '').localeCompare(b.context.referenceCode ?? '', 'en', { numeric: true }) ||
        rank(a.category) - rank(b.category) ||
        a.key.localeCompare(b.key),
    );
}

export const AOI_METRICS_HEADERS = [
  'analysis_participant_id',
  'session_id',
  'recording_id',
  'printed_language',
  'spread_id',
  'research_spread_number',
  'reference_image_id',
  'selected_measurement_source',
  'aoi_version',
  'selected_aoi_category',
  'aoi_region_id',
  'fixation_count',
  'fixation_ms',
  'missing_duration_count',
  'included_fixation_count',
  'included_fixation_ms',
] as const;

export function aoiMetricCells(row: AoiMetricRow): CsvCell[] {
  const { context } = row;
  return [
    context.analysisParticipantId,
    sessionCodeOf(context),
    context.recordingKey,
    context.printedLanguage,
    spreadCodeOf(context),
    context.researchSpreadNumber,
    context.referenceCode,
    context.measurementSource,
    context.aoiVersion,
    row.category,
    row.regionIds.length === 0 ? null : row.regionIds.join(';'),
    row.fixationCount,
    row.missingDurationCount === row.fixationCount ? null : row.durationMs,
    row.missingDurationCount,
    row.includedCount,
    row.includedMs,
  ];
}
