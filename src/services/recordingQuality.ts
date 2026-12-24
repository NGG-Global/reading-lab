import type { StudyDataset } from '../models';
import { analysisIdOf, recordingKeyFor } from './analysisExports';
import type { SavedSection } from './analysisRuns';
import type { CsvCell } from './csv';
import { sessionCodeOf } from './fixationColumns';
import { isIncluded, mappingStatusOf, type FixationObservation, type ObservationContext } from './fixationDataset';
import { isChild } from './participants';

/*
 * בקרת איכות של התצפיות (שלב 18E): ספירות וסכומים בלבד, לכל הקלטה ולכל הנתונים הפתוחים.
 * אין כאן סף, ציון או החלטה: דבר אינו מוחרג לפי המספרים האלה, ומיפוי חסר אינו הסטת מבט.
 */

export interface QualityCounts {
  /** שורות הקיבועים בקבצים. */
  source: number;
  /** בלי הסגר: מזהים, זמנים ומשך תקינים. */
  valid: number;
  quarantined: number;
  mapped: number;
  /** המיפוי הצליח, והמבט היה מחוץ לתמונת הייחוס. */
  outside: number;
  /** המיפוי עצמו נכשל. לא ידוע לאן כוון המבט. */
  unmapped: number;
  unknownMapping: number;
  unknownCategory: number;
  /** תצפיות של קיבוע פיזי שמופיע ביותר מתצפית אחת. */
  repeated: number;
  included: number;
  includedMs: number;
  excludedMs: number;
  /** תצפיות שהמשך שלהן אינו ידוע, ולכן אינן בסכומים. */
  missingDuration: number;
}

const emptyCounts = (): QualityCounts => ({
  source: 0,
  valid: 0,
  quarantined: 0,
  mapped: 0,
  outside: 0,
  unmapped: 0,
  unknownMapping: 0,
  unknownCategory: 0,
  repeated: 0,
  included: 0,
  includedMs: 0,
  excludedMs: 0,
  missingDuration: 0,
});

/** הסכומים נצברים בננושניות שלמות ומומרים בסוף (`finish`). */
function add(counts: QualityCounts, entry: FixationObservation): void {
  counts.source += 1;
  if (entry.quarantine === null) counts.valid += 1;
  else counts.quarantined += 1;
  // הסטטוסים של המיפוי נספרים רק בתצפיות תקינות, כדי שיהיה להם מכנה אחד.
  if (entry.quarantine === null) {
    const mapping = mappingStatusOf(entry);
    if (mapping === 'mapped') counts.mapped += 1;
    else if (mapping === 'outside_reference') counts.outside += 1;
    else if (mapping === 'not_mapped') counts.unmapped += 1;
    else counts.unknownMapping += 1;
  }
  if (entry.category === 'unknown') counts.unknownCategory += 1;
  if (entry.repeated) counts.repeated += 1;
  const { durationMs } = entry.record;
  if (durationMs === null) counts.missingDuration += 1;
  const ns = Math.round((durationMs ?? 0) * 1e6);
  if (isIncluded(entry)) {
    counts.included += 1;
    counts.includedMs += ns;
  } else {
    counts.excludedMs += ns;
  }
}

function finish(counts: QualityCounts): QualityCounts {
  return { ...counts, includedMs: counts.includedMs / 1e6, excludedMs: counts.excludedMs / 1e6 };
}

/**
 * החלק מהקיבועים התקינים שהמיפוי שלהם הצליח (על התמונה או מחוצה לה). `null` כשאין מכנה
 * תקף: אין קיבועים תקינים, מצב המיפוי של חלקם לא ידוע, או שאותו קיבוע מופיע בכמה ייצואים,
 * שכל אחד מהם ממפה תמונה אחרת.
 */
export function mappingCoverage(counts: QualityCounts): number | null {
  if (counts.valid === 0 || counts.unknownMapping > 0 || counts.repeated > 0) return null;
  return (counts.mapped + counts.outside) / counts.valid;
}

export function qualityOf(observations: readonly FixationObservation[]): QualityCounts {
  const counts = emptyCounts();
  for (const entry of observations) add(counts, entry);
  return finish(counts);
}

export type CoordinateState = 'verified' | 'partly_verified' | 'not_verified';

export interface RecordingQuality {
  key: string;
  participantCode: string | null;
  recordingKey: string | null;
  sessionCode: string | null;
  printedLanguage: ObservationContext['printedLanguage'];
  /** `null` – הקבצים של ההקלטה אינם פתוחים, והערכים אינם ידועים. */
  counts: QualityCounts | null;
  sectionCount: number;
  countedSectionCount: number;
  /** מקטעים ששמורים בריצה, והקבצים שלהם אינם פתוחים. */
  missingSourceSections: number;
  outdatedSections: number;
  coordinates: CoordinateState | null;
}

/** שורה לכל הקלטה של הקבצים הפתוחים, ולכל הקלטה של הריצה שהקבצים שלה חסרים. */
export function buildRecordingQuality(
  dataset: StudyDataset,
  observations: readonly FixationObservation[],
  saved: readonly SavedSection[] | null,
): RecordingQuality[] {
  interface Draft extends RecordingQuality {
    contexts: Set<ObservationContext>;
  }
  const rows = new Map<string, Draft>();
  const rowOf = (key: string, identity: Pick<RecordingQuality, 'participantCode' | 'recordingKey' | 'sessionCode' | 'printedLanguage'>) => {
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        key, ...identity, counts: null, sectionCount: 0, countedSectionCount: 0, missingSourceSections: 0, outdatedSections: 0,
        coordinates: null, contexts: new Set(),
      };
      rows.set(key, row);
    }
    return row;
  };
  for (const entry of observations) {
    const { context } = entry;
    const row = rowOf(context.recordingId ?? `unregistered:${entry.record.recordingRef}`, {
      participantCode: context.participantCode,
      recordingKey: context.recordingKey,
      sessionCode: sessionCodeOf(context),
      printedLanguage: context.printedLanguage,
    });
    row.counts ??= emptyCounts();
    add(row.counts, entry);
    row.contexts.add(context);
  }
  for (const section of saved ?? []) {
    if (section.loaded !== null || section.status === 'withdrawn' || section.status === 'rejected') continue;
    const recording = dataset.recordings.find((entry) => entry.id === section.review.recordingId);
    if (recording === undefined) continue;
    const session = dataset.sessions.find((entry) => entry.id === recording.sessionId);
    const child = dataset.participants.find((entry) => entry.id === session?.childId);
    const code = child !== undefined && isChild(child) ? child.code : null;
    const row = rowOf(recording.id, {
      participantCode: code,
      recordingKey: recordingKeyFor(dataset, recording),
      sessionCode: code === null || session === undefined ? null : `${code}-S${String(session.sequence)}`,
      printedLanguage: section.countable?.printedLanguage ?? null,
    });
    row.missingSourceSections += 1;
    if (section.status === 'outdated') row.outdatedSections += 1;
  }
  return [...rows.values()]
    .map(({ contexts, ...row }): RecordingQuality => {
      const list = [...contexts];
      const verified = list.filter((context) => context.coordinatesVerified).length;
      return {
        ...row,
        counts: row.counts === null ? null : finish(row.counts),
        sectionCount: list.length,
        countedSectionCount: list.filter((context) => context.countedInAnalysis).length,
        outdatedSections: row.outdatedSections + list.filter((context) => context.sectionReason === 'approval_outdated').length,
        coordinates: list.length === 0 ? null : verified === list.length ? 'verified' : verified === 0 ? 'not_verified' : 'partly_verified',
      };
    })
    .sort((a, b) => (a.recordingKey ?? '~').localeCompare(b.recordingKey ?? '~', 'en', { numeric: true }));
}

export const RECORDING_QUALITY_HEADERS = [
  'analysis_participant_id',
  'session_id',
  'recording_id',
  'printed_language',
  'source_fixation_rows',
  'valid_rows',
  'quarantined_row_count',
  'mapped_rows',
  'outside_reference_rows',
  'unmapped_rows',
  'unknown_mapping_rows',
  'unknown_category_rows',
  'repeated_observation_rows',
  'mapping_coverage',
  'included_rows',
  'included_duration_ms',
  'excluded_duration_ms',
  'unknown_duration_rows',
  'open_section_count',
  'counted_section_count',
  'missing_source_section_count',
  'outdated_section_count',
  'coordinate_verification',
] as const;

export function recordingQualityCells(row: RecordingQuality): CsvCell[] {
  const { counts } = row;
  return [
    row.participantCode === null ? null : analysisIdOf(row.participantCode),
    row.sessionCode,
    row.recordingKey,
    row.printedLanguage,
    ...(counts === null
      ? Array.from({ length: 14 }, () => null)
      : [
          counts.source,
          counts.valid,
          counts.quarantined,
          counts.mapped,
          counts.outside,
          counts.unmapped,
          counts.unknownMapping,
          counts.unknownCategory,
          counts.repeated,
          roundShare(mappingCoverage(counts)),
          counts.included,
          counts.includedMs,
          counts.excludedMs,
          counts.missingDuration,
        ]),
    row.sectionCount,
    row.countedSectionCount,
    row.missingSourceSections,
    row.outdatedSections,
    row.coordinates,
  ];
}

function roundShare(value: number | null): number | null {
  return value === null ? null : Number(value.toFixed(12));
}
