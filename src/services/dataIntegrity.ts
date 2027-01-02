import type {
  AnalysisExportFileName,
  BlockedExport,
  CoverageCell,
  CoverageModel,
  CoverageRow,
  CoverageSection,
  FixationQuarantineReason,
  IntegrityFinding,
  IntegrityFindingType,
  IntegrityGroup,
  IssueSeverity,
  Recording,
  ResolvableFindingType,
  SpreadVisit,
  StudyDataset,
} from '../models';
import { codeCollator } from '../utils/collation';
import {
  EXCLUSIONS_EXPORT_FILENAME,
  H1_EXPORT_FILENAME,
  H2_EXPORT_FILENAME,
  MASTER_EXPORT_FILENAME,
  RECORDING_METRICS_FILENAME,
  SPREAD_METRICS_FILENAME,
  type ChildAnalysis,
} from './analysisExports';
import { storedContext, type SavedSection } from './analysisRuns';
import { excludeArchived } from './archive';
import type { CoverageMeasurementInput } from './coverageEvidence';
import { latestEditionStructures } from './editionStructure';
import { physicalFixationKey } from './fixationDataset';
import type { GazeSectionSummary } from './gazeImport';
import { applyDecision, findingEvidence, findingSubject, latestIntegrityDecisions } from './integrityDecisions';
import { isChild } from './participants';
import { PA_LANGUAGES, type CountableSection } from './printAttention';
import { VIDEO_DURATION_TOLERANCE_SECONDS } from './sceneVideoBatch';
import { listActiveEditions, listEditionSlots, type EditionSlot } from './stimulusLibrary';
import { sectionIdentity } from './visitCoverage';

/*
 * תקינות נתוני המחקר (שלב 21B): ממצאים נגזרים על נתונים כפולים, לא תקינים, סותרים, לא
 * משויכים או חסרים. השירות קורא בלבד. הוא אינו מוחק, מתקן, מאשר או מוציא דבר מהספירה,
 * ואינו קובע סף, כלל החרגה או כשירות חדשים: מה נספר נקבע במנגנונים הקיימים בלבד.
 *
 * ממצא "חוסם" הוא סתירה מהותית במדידה שנספרת כעת. הוא עוצר את הקבצים שהמדידה נכללת
 * בהם, עד שחוקר/ת פותר/ת את הסיבה או רושם/ת החלטה מנומקת. קובץ H3 אינו נשען על נתוני מבט
 * ואינו נחסם לעולם. ההגדרות המלאות: `docs/phase-21b-data-integrity.md`.
 */

const GROUPS: Record<IntegrityFindingType, IntegrityGroup> = {
  excluded_but_counted: 'conflicts',
  not_presented_but_counted: 'conflicts',
  excluded_visit_counted: 'conflicts',
  unexpected_but_counted: 'conflicts',
  measurement_outside_spreads: 'conflicts',
  totals_mismatch: 'values',
  outside_recording: 'values',
  segment_inconsistent: 'values',
  invalid_durations: 'values',
  missing_time: 'values',
  invalid_coordinates: 'values',
  missing_identifiers: 'values',
  unresolved_classification: 'values',
  possible_duplicate_measurement: 'duplicates',
  duplicate_import: 'duplicates',
  overlapping_sections: 'duplicates',
  double_counted_fixations: 'duplicates',
  overlap_not_checked: 'duplicates',
  duplicate_rows: 'duplicates',
  recording_not_matched: 'association',
  edition_mismatch: 'association',
  reference_mismatch: 'association',
  aoi_mismatch: 'association',
  aoi_missing: 'association',
  approval_outdated: 'association',
  insufficient_provenance: 'association',
  inconsistent_identifiers: 'association',
  numbering_not_defined: 'association',
  visit_partial: 'visits',
  visit_unresolved: 'visits',
  visit_missing: 'missing',
  measurement_missing: 'missing',
};

export const INTEGRITY_FINDING_TYPES = Object.keys(GROUPS) as IntegrityFindingType[];

/** הממצאים שחוסמים קבצים כשהמדידה נספרת. השאר לבדיקה או למידע בלבד. */
const BLOCKING: ReadonlySet<IntegrityFindingType> = new Set<IntegrityFindingType>([
  'excluded_but_counted',
  'not_presented_but_counted',
  'excluded_visit_counted',
  'unexpected_but_counted',
  'possible_duplicate_measurement',
  'double_counted_fixations',
  'totals_mismatch',
  'outside_recording',
  'insufficient_provenance',
]);
const INFORMATION: ReadonlySet<IntegrityFindingType> = new Set<IntegrityFindingType>(['overlap_not_checked', 'duplicate_rows']);

const QUARANTINE_TYPES: Record<FixationQuarantineReason, IntegrityFindingType> = {
  malformed_row: 'missing_identifiers',
  missing_key: 'missing_identifiers',
  invalid_duration: 'invalid_durations',
  inconsistent_duration: 'invalid_durations',
  duration_inconsistent_with_timestamps: 'invalid_durations',
  invalid_start: 'missing_time',
  invalid_timestamps: 'missing_time',
  duplicate_fixation_row: 'duplicate_rows',
  label_not_assigned: 'unresolved_classification',
  on_reference_not_assigned: 'unresolved_classification',
  label_conflicts_with_mapping: 'unresolved_classification',
  multiple_labels: 'unresolved_classification',
  unrecognized_mapping_value: 'unresolved_classification',
  inconsistent_mapping: 'unresolved_classification',
  aoi_conflicts_with_mapping: 'unresolved_classification',
  ambiguous_assignment: 'unresolved_classification',
};

/** חסימות ודגלים קיימים של מקטע, כפי שהניתוח כבר קבע אותם. */
const SECTION_CODES: Partial<Record<string, IntegrityFindingType>> = {
  repeated_run: 'duplicate_import',
  overlapping_sections: 'overlapping_sections',
  unverified_join: 'inconsistent_identifiers',
  inconsistent_identifiers: 'inconsistent_identifiers',
  recording_not_found: 'recording_not_matched',
  recording_ambiguous: 'recording_not_matched',
  printed_language_deviation: 'edition_mismatch',
  reference_image_not_matching: 'reference_mismatch',
  reference_hash_differs: 'reference_mismatch',
  superseded_reference: 'reference_mismatch',
  dimensions_mismatch: 'reference_mismatch',
  aoi_version_missing: 'aoi_missing',
  no_approved_aoi: 'aoi_missing',
  aoi_integrity_failed: 'aoi_mismatch',
};

export interface IntegrityInput {
  dataset: StudyDataset;
  model: CoverageModel;
  measurement: CoverageMeasurementInput | null;
  analyses: readonly ChildAnalysis[];
  /** המקטעים שנספרים כעת, כפי שהחישוב והייצוא מקבלים אותם. */
  sections: readonly CountableSection[];
}

export interface IntegrityReport {
  findings: readonly IntegrityFinding[];
  /** מקטעים שנספרים בלי ממצא פתוח. `null` – לא נפתחו ריצה או קבצים. */
  validSectionCount: number | null;
  countedSectionCount: number | null;
  /** כפולות שהכיסוי שלהן חלקי לפי הביקורים. */
  partialSpreadCount: number;
  blocked: readonly BlockedExport[];
}

type Place = Pick<
  IntegrityFinding,
  | 'childId'
  | 'participantCode'
  | 'sessionId'
  | 'sessionNumber'
  | 'conditionId'
  | 'recordingId'
  | 'storyId'
  | 'language'
  | 'editionId'
  | 'ordinal'
  | 'cellKey'
>;

const NO_PLACE: Place = {
  childId: null,
  participantCode: null,
  sessionId: null,
  sessionNumber: null,
  conditionId: null,
  recordingId: null,
  storyId: null,
  language: null,
  editionId: null,
  ordinal: null,
  cellKey: null,
};

function rowPlace(row: CoverageRow): Place {
  return {
    ...NO_PLACE,
    childId: row.child.id,
    participantCode: row.child.code,
    sessionId: row.session.id,
    sessionNumber: row.session.sequence,
    conditionId: row.condition.id,
    storyId: row.storyId,
    language: row.language,
    editionId: row.edition?.id ?? null,
  };
}

function cellPlace(row: CoverageRow, cell: CoverageCell): Place {
  const recordings = new Set(cell.units.map((unit) => unit.recording.id));
  const [only] = recordings;
  return { ...rowPlace(row), ordinal: cell.ordinal, cellKey: cell.key, recordingId: recordings.size === 1 ? (only ?? null) : null };
}

interface FindingInput {
  type: IntegrityFindingType;
  key: string;
  place: Place;
  count: number;
  /** המקטעים שנספרים והממצא נוגע אליהם. */
  counted?: readonly string[];
  severity?: IssueSeverity;
  /** הראיות והזהות של החלטה. בלעדיהן הממצא נפתר רק במקור. */
  decide?: { findingType: ResolvableFindingType; subject: readonly string[]; evidence: readonly string[]; runId: string | null };
}

const isFiniteNonNegative = (value: number) => Number.isFinite(value) && value >= 0;

/** סכומים שאינם יכולים להיות נכונים: ערך שלילי, משך בלי פיקסציות או פיקסציות בלי משך. */
function hasInvalidTotals(section: Pick<CountableSection, 'totals'>): boolean {
  return Object.values(section.totals).some(
    ({ ms, count }) => !isFiniteNonNegative(ms) || !isFiniteNonNegative(count) || (count === 0) !== (ms === 0),
  );
}

/** היחס של הילד/ה נבנה מחדש מסכומי המקטעים שלו. `false` – המונה או המכנה אינם תואמים. */
function agreesWithSections(result: ChildAnalysis['pa']['hebrew']): boolean {
  const sum = (category: 'print' | 'illustration') => result.sections.reduce((total, section) => total + section.totals[category].ms, 0);
  // הסכומים מעוגלים ל-0.001 ms; השוליים הם רעש הייצוג בלבד.
  const close = (a: number, b: number | null) => b !== null && Math.abs(a - b) <= 0.001;
  return result.sections.length === 0 || (close(sum('print'), result.printMs) && close(sum('illustration'), result.illustrationMs));
}

function spanSeconds(starts: { first: bigint; last: bigint }): number {
  return Number(starts.last - starts.first) / 1e9;
}

export function buildIntegrityReport({ dataset: source, model, measurement, analyses, sections }: IntegrityInput): IntegrityReport {
  const dataset = excludeArchived(source);
  const latest = latestIntegrityDecisions(dataset.integrityDecisions);
  const runId = measurement?.records?.run.id ?? null;
  const findings: IntegrityFinding[] = [];

  const counted = sections.filter((section) => section.counted);
  const countedById = new Map(counted.map((section) => [sectionIdentity(section), section]));
  const inRatio = new Map<string, ChildAnalysis>();
  for (const analysis of analyses) {
    for (const language of PA_LANGUAGES) {
      for (const section of analysis.pa[language].sections) inRatio.set(sectionIdentity(section), analysis);
    }
  }
  const loadedById = new Map<string, GazeSectionSummary>();
  for (const section of measurement?.analysis.sections ?? []) loadedById.set(sectionIdentity(section), section);

  const report = ({ type, key, place, count, counted: ids = [], severity, decide }: FindingInput): void => {
    const isMaterial = ids.some((id) => countedById.has(id));
    let level: IssueSeverity = severity ?? (INFORMATION.has(type) ? 'info' : BLOCKING.has(type) && isMaterial ? 'blocking' : 'review');
    let state: IntegrityFinding['state'] = 'open';
    let resolvable: IntegrityFinding['resolvable'] = null;
    if (decide !== undefined) {
      const subjectSha256 = findingSubject(decide.findingType, decide.subject);
      const evidenceSha256 = findingEvidence(decide.evidence);
      const applied = applyDecision(latest, subjectSha256, evidenceSha256);
      if (applied.active !== null) {
        state = 'resolved';
        level = level === 'info' ? 'info' : 'review';
      }
      resolvable = {
        findingType: decide.findingType,
        subjectSha256,
        evidenceSha256,
        runId: decide.runId,
        decision: applied.active,
        revision: applied.revision,
      };
    }
    const analysesOf = [...new Set(ids.flatMap((id) => inRatio.get(id) ?? []))];
    findings.push({
      key: `${type}|${key}`,
      type,
      group: GROUPS[type],
      severity: level,
      state,
      ...place,
      count,
      hypotheses: [
        ...(analysesOf.some((analysis) => analysis.h1.eligible) ? (['h1'] as const) : []),
        ...(analysesOf.some((analysis) => analysis.h2.eligible) ? (['h2'] as const) : []),
      ],
      blocksExport: state === 'open' && level === 'blocking',
      resolvable,
      sectionSha256s: [...ids],
    });
  };

  /* ---------- כפולות וביקורים ---------- */

  const cellOfSection = new Map<string, Place>();
  for (const row of model.rows) {
    const isParticipating = row.child.status !== 'withdrawn';
    for (const cell of row.cells) {
      const place = cellPlace(row, cell);
      const all = cell.units.flatMap((unit) => unit.sections);
      for (const section of all) cellOfSection.set(sectionIdentity(section), place);
      const active = all.filter((section) => section.isCounted);
      const ids = active.map(sectionIdentity);
      const evidence = active.map(measurementEvidence);
      if (active.length > 0 && cell.decision?.decision === 'excluded') {
        report({
          type: 'excluded_but_counted',
          key: cell.key,
          place,
          count: active.length,
          counted: ids,
          decide: { findingType: 'excluded_but_counted', subject: [cell.key], evidence: [cell.decision.id, ...evidence], runId },
        });
      } else if (active.length > 0 && cell.presentation === 'not_presented') {
        report({
          type: 'not_presented_but_counted',
          key: cell.key,
          place,
          count: active.length,
          counted: ids,
          decide: {
            findingType: 'not_presented_but_counted',
            subject: [cell.key],
            evidence: [cell.decision?.id ?? 'condition', ...evidence],
            runId,
          },
        });
      }
      for (const unit of cell.units) {
        const own = unit.sections.filter((section) => section.isCounted);
        const unitPlace = { ...place, recordingId: unit.recording.id };
        const visits = cell.visits.filter((visit) => visit.recordingId === unit.recording.id);
        const excluded = visits.filter((visit) => visit.status === 'excluded');
        if (excluded.length > 0 && own.length > 0) {
          report({
            type: 'excluded_visit_counted',
            key: `${cell.key}|${unit.recording.id}`,
            place: unitPlace,
            count: excluded.length,
            counted: own.map(sectionIdentity),
            decide: {
              findingType: 'excluded_visit_counted',
              subject: [cell.key, unit.recording.id],
              evidence: [...excluded.map((visit) => visit.decision?.id ?? visit.segmentId), ...own.map(measurementEvidence)],
              runId,
            },
          });
        }
        const exports = new Set([
          ...unit.storedEnrichments.map((entry) => entry.groupSha256),
          ...unit.sections.filter((section) => section.state !== 'rejected').flatMap((section) => section.groupSha256 ?? []),
        ]);
        if (exports.size > 1 && new Set(own.map((section) => section.groupSha256)).size < 2) {
          report({ type: 'duplicate_import', key: `${cell.key}|${unit.recording.id}`, place: unitPlace, count: exports.size });
        }
        for (const visit of visits) reportVisitTimes(visit, unitPlace, report);
      }
      if (!isParticipating || cell.decision?.decision === 'excluded' || cell.presentation === 'not_presented') continue;
      const visitsWith = (status: SpreadVisit['status']) => cell.visits.filter((visit) => visit.status === status).length;
      for (const [type, status] of [
        ['visit_partial', 'partial'],
        ['visit_unresolved', 'unresolved'],
        ['visit_missing', 'missing'],
      ] as const) {
        const count = visitsWith(status);
        // ביקור שלא ידוע עליו דבר כי לא נפתחה ריצה אינו ממצא על הנתונים.
        if (count > 0 && (model.measurement !== null || type !== 'visit_unresolved')) report({ type, key: cell.key, place, count });
      }
    }
    if (!isParticipating) continue;
    const missing = row.cells.filter((cell) => cell.status === 'missing_enrichment' && cell.visits.length === 0);
    const [firstMissing] = missing;
    if (firstMissing !== undefined) {
      report({ type: 'measurement_missing', key: row.key, place: { ...cellPlace(row, firstMissing), recordingId: null }, count: missing.length });
    }
  }

  /* ---------- מבנה מחקרי ---------- */

  const structures = latestEditionStructures(dataset.editionStructures);
  const usedEditions = new Set(model.rows.flatMap((row) => row.edition?.id ?? []));
  const slotOfImage = new Map<string, { slot: EditionSlot; editionId: string }>();
  for (const edition of listActiveEditions(dataset)) {
    for (const slot of listEditionSlots(dataset, edition.id)) {
      for (const image of slot.revisions) slotOfImage.set(image.id, { slot, editionId: edition.id });
    }
    if (usedEditions.has(edition.id) && !structures.has(edition.id)) {
      report({
        type: 'numbering_not_defined',
        key: edition.id,
        place: {
          ...NO_PLACE,
          editionId: edition.id,
          storyId: edition.storyId,
          language: edition.printedLanguage,
        },
        count: 1,
      });
    }
  }

  /* ---------- מקטעים שנספרים ---------- */

  const placeOfCounted = (section: CountableSection): Place => {
    const known = cellOfSection.get(sectionIdentity(section));
    if (known !== undefined) return { ...known, recordingId: section.recording?.id ?? known.recordingId };
    const at = section.referenceImageId === null ? undefined : slotOfImage.get(section.referenceImageId);
    return {
      ...NO_PLACE,
      childId: section.child?.id ?? null,
      participantCode: section.child?.code ?? null,
      sessionId: section.session?.id ?? null,
      sessionNumber: section.session?.sequence ?? null,
      conditionId: section.recording?.conditionId ?? null,
      recordingId: section.recording?.id ?? null,
      storyId: dataset.stimulusEditions.find((edition) => edition.id === at?.editionId)?.storyId ?? null,
      language: section.printedLanguage,
      editionId: at?.editionId ?? null,
      ordinal: at?.slot.research?.researchNumber ?? (at?.slot.kind === 'spread' ? at.slot.ordinal : null),
    };
  };
  const loadedCounted: CountableSection[] = [];
  let storedCount = 0;
  const byPlace = new Map<string, CountableSection[]>();
  for (const section of counted) {
    const id = sectionIdentity(section);
    const loaded = loadedById.get(id);
    if (loaded === undefined) storedCount += 1;
    else loadedCounted.push(section);
    const base = { key: id, place: placeOfCounted(section), count: 1, counted: [id] };
    if (hasInvalidTotals(section)) report({ ...base, type: 'totals_mismatch' });
    if (section.sourceFileShas.length === 0 || section.referenceImageId === null || section.aoiVersion === '') {
      report({ ...base, type: 'insufficient_provenance' });
    }
    const at = section.referenceImageId === null ? undefined : slotOfImage.get(section.referenceImageId);
    if (at === undefined || section.recording === null) continue;
    const subject = [section.recording.id, at.editionId, String(at.slot.sequence), id];
    const evidence = (extra: string) => [extra, `${id}|${String(section.totals.print.ms)}|${String(section.totals.illustration.ms)}`];
    const structure = structures.get(at.editionId);
    if (structure !== undefined && at.slot.research?.isExpected !== true) {
      report({
        ...base,
        type: 'unexpected_but_counted',
        decide: { findingType: 'unexpected_but_counted', subject, evidence: evidence(structure.id), runId },
      });
    } else if (structure === undefined && at.slot.kind !== 'spread') {
      report({
        ...base,
        type: 'measurement_outside_spreads',
        decide: { findingType: 'measurement_outside_spreads', subject, evidence: evidence(at.slot.kind), runId },
      });
    }
    const placeKey = `${section.recording.id}|${at.editionId}|${String(at.slot.sequence)}`;
    byPlace.set(placeKey, [...(byPlace.get(placeKey) ?? []), section]);
  }
  if (measurement !== null && storedCount > 0) {
    report({ type: 'overlap_not_checked', key: 'stored', place: NO_PLACE, count: storedCount });
  }
  for (const [placeKey, list] of byPlace) {
    const [first] = list;
    if (first === undefined || list.length < 2) continue;
    // אותו ייצוא יכול לכלול כמה מקטעים של הכפולה (ביקורים). ייצואים שונים יכולים לחזור על אותו קטע.
    const exports = new Set(list.map((section) => [...section.sourceFileShas].sort().join('|')));
    const ids = list.map(sectionIdentity);
    if (exports.size < 2 || ids.every((id) => loadedById.has(id))) continue;
    report({
      type: 'possible_duplicate_measurement',
      key: placeKey,
      place: placeOfCounted(first),
      count: list.length,
      counted: ids,
      decide: { findingType: 'possible_duplicate_measurement', subject: [placeKey], evidence: ids, runId },
    });
  }

  for (const analysis of analyses) {
    for (const language of PA_LANGUAGES) {
      const result = analysis.pa[language];
      if (agreesWithSections(result)) continue;
      report({
        type: 'totals_mismatch',
        key: `${analysis.child.id}|${language}`,
        place: { ...NO_PLACE, childId: analysis.child.id, participantCode: analysis.child.code, sessionId: analysis.pa.session?.id ?? null, sessionNumber: analysis.pa.session?.sequence ?? null, language },
        count: 1,
        counted: result.sections.map(sectionIdentity),
      });
    }
  }

  /* ---------- השורות של הקבצים הפתוחים ---------- */

  if (measurement !== null) {
    const byKey = new Map(measurement.analysis.sections.map((section) => [section.key, section]));
    const countedKeys = new Map(loadedCounted.map((section) => [section.key, sectionIdentity(section)]));
    const problems = new Map<string, Map<IntegrityFindingType, number>>();
    const spans = new Map<string, { first: bigint; last: bigint }>();
    const seen = new Map<string, string>();
    const doubled = new Map<string, number>();
    const add = (sectionKey: string, type: IntegrityFindingType, count = 1) => {
      const own = problems.get(sectionKey) ?? new Map<IntegrityFindingType, number>();
      own.set(type, (own.get(type) ?? 0) + count);
      problems.set(sectionKey, own);
    };
    for (const record of measurement.analysis.fixations) {
      const sectionKey = record.sectionKey ?? '';
      const reason = measurement.analysis.measurementSource === 'local_aoi' ? record.fundamentalQuarantine : record.quarantine;
      if (reason !== null) {
        add(sectionKey, QUARANTINE_TYPES[reason]);
        continue;
      }
      if (record.sectionKey === null) continue;
      if (record.startNs !== null) {
        const end = record.endNs ?? record.startNs;
        const span = spans.get(sectionKey);
        if (span === undefined) spans.set(sectionKey, { first: record.startNs, last: end });
        else {
          if (record.startNs < span.first) span.first = record.startNs;
          if (end > span.last) span.last = end;
        }
      }
      // אותו קיבוע פיזי (הקלטה, מזהה ורגע התחלה) בשני מקטעים שנספרים. דמיון במיקום אינו נבדק.
      if (!countedKeys.has(sectionKey)) continue;
      const physical = physicalFixationKey(record);
      if (physical === null) continue;
      const other = seen.get(physical);
      if (other === undefined) seen.set(physical, sectionKey);
      else doubled.set(sectionKey, (doubled.get(sectionKey) ?? 0) + 1);
    }
    for (const [sectionKey, count] of doubled) add(sectionKey, 'double_counted_fixations', count);
    for (const section of measurement.analysis.sections) {
      if (section.review.status === 'rejected') continue;
      const unknown = section.localDetail?.unknownReasons;
      if (unknown !== undefined) {
        const invalid = (unknown.invalid_coordinates ?? 0) + (unknown.outside_image ?? 0);
        if (invalid > 0) add(section.key, 'invalid_coordinates', invalid);
        const unclear = (unknown.unresolved_overlap ?? 0) + (unknown.not_classified ?? 0);
        if (unclear > 0) add(section.key, 'unresolved_classification', unclear);
      } else if (section.totals.unknown.count > 0) add(section.key, 'unresolved_classification', section.totals.unknown.count);
      for (const code of [...section.conflicts, ...section.blockers, ...section.flags]) {
        const type = SECTION_CODES[code];
        if (type !== undefined && !(problems.get(section.key)?.has(type) ?? false)) add(section.key, type);
      }
      if (section.approvalOutdated) add(section.key, 'approval_outdated');
      const span = spans.get(section.key);
      const limit = section.recording?.durationSeconds ?? null;
      if (span !== undefined && limit !== null && spanSeconds(span) > limit + VIDEO_DURATION_TOLERANCE_SECONDS) {
        const id = sectionIdentity(section);
        report({
          type: 'outside_recording',
          key: id,
          place: placeOfLoaded(section, cellOfSection),
          count: 1,
          counted: [id],
          decide: { findingType: 'outside_recording', subject: [id], evidence: [id, String(limit), (span.last - span.first).toString()], runId },
        });
      }
    }
    for (const [sectionKey, own] of problems) {
      const section = byKey.get(sectionKey);
      if (section?.review.status === 'rejected') continue;
      for (const [type, count] of own) {
        report({
          type,
          key: `${type}|${section === undefined ? 'unplaced' : sectionIdentity(section)}`,
          place: section === undefined ? NO_PLACE : placeOfLoaded(section, cellOfSection),
          count,
          counted: section === undefined ? [] : [sectionIdentity(section)],
        });
      }
    }
    reportSaved(measurement, dataset, cellOfSection, report);
  }

  findings.sort(
    (a, b) =>
      Number(a.state === 'resolved') - Number(b.state === 'resolved') ||
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      codeCollator.compare(a.participantCode ?? '', b.participantCode ?? '') ||
      INTEGRITY_FINDING_TYPES.indexOf(a.type) - INTEGRITY_FINDING_TYPES.indexOf(b.type) ||
      (a.key < b.key ? -1 : 1),
  );
  const troubled = new Set(
    findings.filter((finding) => finding.state === 'open' && finding.severity !== 'info').flatMap((finding) => finding.sectionSha256s),
  );
  return {
    findings,
    validSectionCount: measurement === null ? null : [...countedById.keys()].filter((id) => !troubled.has(id)).length,
    countedSectionCount: measurement === null ? null : countedById.size,
    partialSpreadCount: model.rows.reduce(
      (sum, row) => sum + row.cells.filter((cell) => cell.findings.includes('visits_partial')).length,
      0,
    ),
    blocked: blockedExports(findings, inRatio),
  };
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { blocking: 0, review: 1, info: 2 };

/** מקטע והסכומים שלו: שינוי בהם פותח מחדש החלטה על סתירה. */
function measurementEvidence(section: CoverageSection): string {
  return `${sectionIdentity(section)}|${String(section.totals.print.ms)}|${String(section.totals.illustration.ms)}`;
}

/** חפיפה, חריגה מההקלטה או זמנים לא תקינים של ביקור. חפיפה נרשמת על כל אחד מהביקורים. */
function reportVisitTimes(visit: SpreadVisit, place: Place, report: (input: FindingInput) => void): void {
  const codes = visit.findings.filter((code) => code === 'invalid_time' || code === 'beyond_recording' || code === 'overlapping_visits');
  if (codes.length === 0) return;
  report({
    type: 'segment_inconsistent',
    key: visit.segmentId,
    place,
    count: codes.length,
    decide: {
      findingType: 'segment_inconsistent',
      subject: [visit.segmentId],
      evidence: [visit.intervalSha256, ...codes],
      runId: null,
    },
  });
}

function placeOfLoaded(section: GazeSectionSummary, cells: ReadonlyMap<string, Place>): Place {
  return {
    ...(cells.get(sectionIdentity(section)) ?? {
      ...NO_PLACE,
      childId: section.child?.id ?? null,
      participantCode: section.child?.code ?? null,
      sessionId: section.session?.id ?? null,
      sessionNumber: section.session?.sequence ?? null,
      conditionId: section.condition?.id ?? null,
      language: section.printedLanguage,
    }),
    recordingId: section.recording?.id ?? null,
  };
}

/** החלטות שמורות שקובציהן סגורים: הקודים ידועים, ומספר השורות לכל סיבה אינו ידוע. */
function reportSaved(
  measurement: CoverageMeasurementInput,
  dataset: StudyDataset,
  cells: ReadonlyMap<string, Place>,
  report: (input: FindingInput) => void,
): void {
  const { records } = measurement;
  if (records === null) return;
  const closed = (measurement.saved ?? []).filter((entry: SavedSection) => entry.loaded === null && entry.status !== 'rejected' && entry.status !== 'withdrawn');
  for (const { review, status } of closed) {
    const context = storedContext(dataset, records, review);
    const id = review.sectionSha256;
    const participant = context.child;
    const place: Place = cells.get(id) ?? {
      ...NO_PLACE,
      childId: participant?.id ?? null,
      participantCode: participant !== null && isChild(participant) ? participant.code : null,
      sessionId: context.session?.id ?? null,
      sessionNumber: context.session?.sequence ?? null,
      conditionId: context.condition?.id ?? null,
      recordingId: context.recording?.id ?? null,
      language: context.condition?.printedLanguage ?? null,
    };
    const types = new Set<IntegrityFindingType>([
      ...review.quarantineReasons.map((reason) => QUARANTINE_TYPES[reason]),
      ...review.flags.flatMap((flag) => SECTION_CODES[flag] ?? []),
      ...(review.totals.unknown.count > 0 ? (['unresolved_classification'] as const) : []),
      ...(status === 'outdated' ? (['approval_outdated'] as const) : []),
      ...(context.recording === null ? (['recording_not_matched'] as const) : []),
    ]);
    for (const type of types) report({ type, key: `${type}|${id}`, place, count: 1, counted: [id] });
  }
}

/* ---------- ייצוא ---------- */

const METRIC_FILES: readonly AnalysisExportFileName[] = [RECORDING_METRICS_FILENAME, SPREAD_METRICS_FILENAME];
const RATIO_FILES: readonly AnalysisExportFileName[] = [MASTER_EXPORT_FILENAME, EXCLUSIONS_EXPORT_FILENAME];

/**
 * הקבצים שנתון עם סתירה פתוחה נכלל בהם. מקטע שאינו במפגש שנבחר נמצא בקובצי ההקלטות
 * והכפולות בלבד. H3 והמילון אינם נשענים על מדידות מבט.
 */
function blockedExports(findings: readonly IntegrityFinding[], inRatio: ReadonlyMap<string, ChildAnalysis>): BlockedExport[] {
  const keys = new Map<AnalysisExportFileName, string[]>();
  for (const finding of findings) {
    if (!finding.blocksExport) continue;
    const files = [
      ...(finding.hypotheses.includes('h1') ? [H1_EXPORT_FILENAME] : []),
      ...(finding.hypotheses.includes('h2') ? [H2_EXPORT_FILENAME] : []),
      ...(finding.sectionSha256s.some((id) => inRatio.has(id)) ? RATIO_FILES : []),
      ...METRIC_FILES,
    ] as AnalysisExportFileName[];
    for (const file of files) keys.set(file, [...(keys.get(file) ?? []), finding.key]);
  }
  return [...keys].map(([filename, findingKeys]) => ({ filename, findingKeys }));
}

/* ---------- סינון וקיבוץ ---------- */

export type IntegrityGrouping = 'none' | 'participant' | 'session' | 'book' | 'type';

export interface IntegrityFilters {
  search: string;
  group: IntegrityGroup | '';
  severity: IssueSeverity | '';
  type: IntegrityFindingType | '';
  storyId: string;
  language: string;
  state: 'open' | 'resolved' | 'all';
  /** רק ממצאים שחוסמים קובץ ניתוח. */
  onlyBlocking: boolean;
}

export const EMPTY_INTEGRITY_FILTERS: IntegrityFilters = {
  search: '',
  group: '',
  severity: '',
  type: '',
  storyId: '',
  language: '',
  state: 'open',
  onlyBlocking: false,
};

export function filterFindings(findings: readonly IntegrityFinding[], filters: IntegrityFilters): IntegrityFinding[] {
  const search = filters.search.trim().toLowerCase();
  return findings.filter(
    (entry) =>
      (search === '' || (entry.participantCode ?? '').toLowerCase().includes(search)) &&
      (filters.group === '' || entry.group === filters.group) &&
      (filters.severity === '' || entry.severity === filters.severity) &&
      (filters.type === '' || entry.type === filters.type) &&
      (filters.storyId === '' || entry.storyId === filters.storyId) &&
      (filters.language === '' || entry.language === filters.language) &&
      (filters.state === 'all' || entry.state === filters.state) &&
      (!filters.onlyBlocking || entry.blocksExport),
  );
}

export function groupFindings(
  findings: readonly IntegrityFinding[],
  grouping: IntegrityGrouping,
): { key: string; sample: IntegrityFinding; findings: IntegrityFinding[] }[] {
  const keyOf = (entry: IntegrityFinding): string => {
    switch (grouping) {
      case 'none':
        return '';
      case 'participant':
        return entry.childId ?? '';
      case 'session':
        return entry.sessionId ?? '';
      case 'book':
        return entry.storyId === null && entry.language === null ? '' : `${entry.storyId ?? ''}|${entry.language ?? ''}`;
      case 'type':
        return entry.type;
    }
  };
  const groups = new Map<string, IntegrityFinding[]>();
  for (const entry of findings) groups.set(keyOf(entry), [...(groups.get(keyOf(entry)) ?? []), entry]);
  return [...groups].flatMap(([key, list]) => {
    const [sample] = list;
    return sample === undefined ? [] : [{ key, sample, findings: list }];
  });
}

/** הספירות של כרטיסי הסיכום. `null` – אין לדעת בלי ריצה או קבצים פתוחים. */
export interface IntegrityCounts {
  valid: number | null;
  review: number;
  duplicates: number | null;
  partialSpreads: number | null;
  conflicts: number | null;
  association: number;
  missing: number | null;
  blocking: number | null;
}

/** בלי ריצה או קבצים המדידות לא נבדקו: "לא נמצא" אינו ידוע, ולכן הוא `null` ולא 0. */
export function countIntegrity(report: IntegrityReport): IntegrityCounts {
  const open = report.findings.filter((finding) => finding.state === 'open');
  const count = (test: (finding: IntegrityFinding) => boolean) => open.filter(test).length;
  const known = (value: number) => (value === 0 && report.validSectionCount === null ? null : value);
  return {
    valid: report.validSectionCount,
    review: count((finding) => finding.severity === 'review'),
    duplicates: known(count((finding) => finding.group === 'duplicates')),
    partialSpreads: known(report.partialSpreadCount),
    conflicts: known(count((finding) => finding.group === 'conflicts')),
    association: count((finding) => finding.group === 'association'),
    missing: known(open.filter((finding) => finding.group === 'missing').reduce((sum, finding) => sum + finding.count, 0)),
    blocking: report.validSectionCount === null ? null : count((finding) => finding.blocksExport),
  };
}

/** ההקלטה של ממצא, למעבר אליה. */
export function recordingOfFinding(dataset: StudyDataset, finding: IntegrityFinding): Recording | null {
  return dataset.recordings.find((recording) => recording.id === finding.recordingId) ?? null;
}
