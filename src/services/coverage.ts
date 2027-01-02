import type {
  BookBasis,
  CoverageCell,
  CoverageFinding,
  CoverageLanguage,
  CoverageMetrics,
  CoverageModel,
  CoverageRegistryState,
  CoverageRow,
  CoverageRowIssue,
  CoverageSection,
  CoverageStatus,
  CoverageTone,
  CoverageUnit,
  CoverageUnitState,
  ExperimentalCondition,
  PresentationBasis,
  PresentationState,
  Recording,
  ResearchFileSnapshot,
  Session,
  SpreadDecision,
  SpreadSegment,
  StimulusEdition,
  StoryId,
  StudyDataset,
} from '../models';
import { codeCollator } from '../utils/collation';
import { excludeArchived } from './archive';
import { collectSections, collectStoredEnrichments, type CoverageMeasurementInput, type StoredEvidence } from './coverageEvidence';
import { findIntactApprovedSet } from './localMeasurement';
import { isChild } from './participants';
import { sortRecordingsChronologically } from './recordingClassification';
import { isAvailableFile } from './researchFiles';
import { latestIntegrityDecisions } from './integrityDecisions';
import { latestSpreadDecisions, spreadKey } from './spreadDecisions';
import { hasValidTimes } from './spreadTimeline';
import { listActiveEditions, listEditionSlots, type EditionSlot } from './stimulusLibrary';
import { getPlannedSequence } from './studyProtocol';
import { buildSpreadVisits, spreadVisitStatus } from './visitCoverage';

/*
 * מודל הכיסוי (שלב 21A): אילו כפולות תועד שהוצגו, לאילו יש נתוני מבט ואילו אושרו.
 *
 * שלושה דברים נשמרים נפרדים ולעולם אינם נגזרים זה מזה: מה תוכנן (הספר לפי סדר האיזון),
 * מה תועד שהוצג (החלטה, ציר הכפולות או מקטע שאושר), ומה נמדד. היעדר העשרה אינו ראיה
 * שכפולה לא הוצגה, והיעדר פיקסציות אינו תשומת לב אפס. צירוף של הקלטה וכפולה קיים רק
 * כשיש ראיה שהכפולה מופיעה בהקלטה; לעולם לא נבנית מכפלה של כל ההקלטות בכל הכפולות.
 */

export const COVERAGE_STATUSES = [
  'approved',
  'partially_complete',
  'mapped_pending_review',
  'awaiting_coordinate_verification',
  'missing_enrichment',
  'missing_aoi',
  'missing_recording',
  'no_valid_fixations',
  'mapping_problem',
  'conflict',
  'presentation_unknown',
  'enrichment_unknown',
  'not_presented',
  'excluded',
] as const satisfies readonly CoverageStatus[];

export const COVERAGE_TONES: Record<CoverageStatus, CoverageTone> = {
  approved: 'approved',
  partially_complete: 'data',
  mapped_pending_review: 'data',
  awaiting_coordinate_verification: 'review',
  missing_enrichment: 'missing',
  missing_aoi: 'review',
  missing_recording: 'missing',
  no_valid_fixations: 'review',
  mapping_problem: 'blocking',
  conflict: 'blocking',
  presentation_unknown: 'missing',
  enrichment_unknown: 'missing',
  not_presented: 'none',
  excluded: 'none',
};

export interface CoverageInput {
  dataset: StudyDataset;
  /** `null` – לא נפתחה ריצה ולא נפתחו קבצים. */
  measurement: CoverageMeasurementInput | null;
  snapshot: ResearchFileSnapshot | null;
  registry: CoverageRegistryState;
}

/** לפי חומרה: הראשון שמתקיים בין המקטעים של הקלטה אחת קובע את מצבה. */
const SECTION_ORDER: readonly CoverageUnitState[] = [
  'conflict',
  'outdated',
  'blocked',
  'missing_aoi',
  'awaiting_coordinates',
  'pending',
  'no_fixations',
];

function unitState(sections: readonly CoverageSection[], hasStored: boolean): CoverageUnitState {
  const states = new Set(sections.map((section) => section.state));
  const pending = SECTION_ORDER.find((state) => states.has(state));
  if (pending !== undefined && !(pending === 'no_fixations' && states.has('approved'))) return pending;
  if (states.has('approved')) return 'approved';
  if (hasStored) return 'stored';
  return states.has('rejected') ? 'rejected' : 'none';
}

interface StatusFacts {
  presentation: PresentationState;
  decision: SpreadDecision | null;
  units: readonly CoverageUnit[];
  hasAvailableRecording: boolean;
  registry: CoverageRegistryState;
  isConflict: boolean;
}

/**
 * הסטטוס הראשי. הסדר מתועד ב-`docs/phase-21a-coverage.md`: סתירה; החרגה; לא הוצגה; חסרה
 * הקלטה; ואחר כך מצב הנתונים, מהחוסם ביותר ועד המאושר. כשאין נתונים – ידיעה חסרה על
 * ההצגה קודמת להעשרה חסרה.
 */
export function coverageStatusOf({ presentation, decision, units, hasAvailableRecording, registry, isConflict }: StatusFacts): CoverageStatus {
  const states = units.map((unit) => unit.state);
  const has = (...wanted: CoverageUnitState[]) => states.some((state) => wanted.includes(state));
  if (isConflict || has('conflict')) return 'conflict';
  if (decision?.decision === 'excluded') return 'excluded';
  if (presentation === 'not_presented') return 'not_presented';
  const hasData = states.some((state) => state !== 'none');
  if (!hasData && !hasAvailableRecording) return 'missing_recording';
  if (has('outdated', 'blocked')) return 'mapping_problem';
  if (units.some((unit) => unit.sections.some((section) => section.state === 'approved'))) {
    // הקלטה, מקטע או ייצוא נוסף שטרם נסקרו: הכפולה אינה מאושרת במלואה.
    return units.every((unit) => unit.state === 'approved' && unit.storedEnrichments.length === 0) ? 'approved' : 'partially_complete';
  }
  if (has('missing_aoi')) return 'missing_aoi';
  if (has('awaiting_coordinates')) return 'awaiting_coordinate_verification';
  if (has('pending', 'stored')) return 'mapped_pending_review';
  if (has('rejected')) return 'mapping_problem';
  if (has('no_fixations')) return 'no_valid_fixations';
  if (presentation === 'unknown') return 'presentation_unknown';
  return registry === 'ready' ? 'missing_enrichment' : 'enrichment_unknown';
}

const unique = <T,>(values: readonly T[]): T[] => [...new Set(values)];

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [item]);
    else list.push(item);
  }
  return groups;
}

interface BookFacts {
  storyId: StoryId | null;
  language: CoverageLanguage;
  basis: BookBasis;
  isDeviation: boolean;
}

/** הספר של התנאי: כפי שתועד, אחר כך כפי שנצפה בהקלטות מאומתות, ורק לבסוף לפי התוכנית. */
function bookOf(session: Session, condition: ExperimentalCondition, recordings: readonly Recording[]): BookFacts | null {
  const documented = condition.printedLanguage ?? condition.type;
  if (documented === 'fictional_script') return null;
  const observed = recordings.filter((recording) => recording.classificationStatus === 'verified' && recording.observedPrintedLanguage !== null);
  const observedStories = unique(observed.map((recording) => recording.observedStoryId));
  const [observedStory] = observedStories;
  const planned =
    session.assignedOrder === null ? undefined : getPlannedSequence(session.assignedOrder).find((entry) => entry.type === condition.type);
  const isDeviation =
    observed.some((recording) => recording.observedPrintedLanguage !== documented) ||
    (condition.storyId !== null && observedStories.some((story) => story !== condition.storyId));
  if (condition.storyId !== null) return { storyId: condition.storyId, language: documented, basis: 'documented', isDeviation };
  if (observedStories.length === 1 && observedStory != null) {
    return { storyId: observedStory, language: documented, basis: 'observed', isDeviation };
  }
  if (planned?.storyId != null) return { storyId: planned.storyId, language: documented, basis: 'planned', isDeviation };
  return { storyId: null, language: documented, basis: 'unknown', isDeviation };
}

export const EMPTY_METRICS: CoverageMetrics = {
  presentation: { numerator: 0, denominator: 0 },
  enrichment: { numerator: 0, denominator: 0 },
  verified: { numerator: 0, denominator: 0 },
  approved: { numerator: 0, denominator: 0 },
  spreads: 0,
  presented: 0,
  notPresented: 0,
  excluded: 0,
  unknown: 0,
};

/**
 * ארבעת המדדים. המכנה של שלושת האחרונים הוא הכפולות שתועד שהוצגו ולא הוחרגו: כפולה עם
 * בעיה נשארת במכנה, וכפולה שלא נקבע אם הוצגה נספרת בנפרד.
 */
export function measureCells(cells: readonly CoverageCell[]): CoverageMetrics {
  const excluded = cells.filter((cell) => cell.decision?.decision === 'excluded').length;
  const open = cells.filter((cell) => cell.decision?.decision !== 'excluded');
  const presented = open.filter((cell) => cell.presentation === 'presented');
  const notPresented = open.filter((cell) => cell.presentation === 'not_presented').length;
  const count = (test: (cell: CoverageCell) => boolean) => presented.filter(test).length;
  return {
    presentation: { numerator: presented.length + notPresented + excluded, denominator: cells.length },
    enrichment: { numerator: count((cell) => cell.hasData), denominator: presented.length },
    verified: { numerator: count((cell) => cell.isVerified), denominator: presented.length },
    approved: { numerator: count((cell) => cell.status === 'approved'), denominator: presented.length },
    spreads: cells.length,
    presented: presented.length,
    notPresented,
    excluded,
    unknown: open.length - presented.length - notPresented,
  };
}

export function sumMetrics(list: readonly CoverageMetrics[]): CoverageMetrics {
  const ratio = (key: 'presentation' | 'enrichment' | 'verified' | 'approved') => ({
    numerator: list.reduce((sum, entry) => sum + entry[key].numerator, 0),
    denominator: list.reduce((sum, entry) => sum + entry[key].denominator, 0),
  });
  const count = (key: 'spreads' | 'presented' | 'notPresented' | 'excluded' | 'unknown') => list.reduce((sum, entry) => sum + entry[key], 0);
  return {
    presentation: ratio('presentation'),
    enrichment: ratio('enrichment'),
    verified: ratio('verified'),
    approved: ratio('approved'),
    spreads: count('spreads'),
    presented: count('presented'),
    notPresented: count('notPresented'),
    excluded: count('excluded'),
    unknown: count('unknown'),
  };
}

export function hasResearchStructure(slots: readonly EditionSlot[]): boolean {
  return slots.some((slot) => slot.research !== null);
}

/**
 * הכפולות שנכללות בכיסוי: לפי המבנה המחקרי, בסדר המספרים; בלי מבנה – כל התמונות מסוג
 * כפולה, לפי הרצף הפיזי (כפי שהיה לפני שלב 21B).
 */
export function expectedSlots(slots: readonly EditionSlot[]): EditionSlot[] {
  if (!hasResearchStructure(slots)) return slots.filter((slot) => slot.kind === 'spread');
  return slots
    .filter((slot) => slot.research?.isExpected === true)
    .sort((a, b) => (a.research?.researchNumber ?? 0) - (b.research?.researchNumber ?? 0));
}

const VERIFIED_STATES: ReadonlySet<CoverageUnitState> = new Set(['approved', 'pending']);

/** בונה את כל השורות והתאים. כל החיפושים דרך מפות, כדי ש-10,000 תאים ייבנו במעבר אחד. */
export function buildCoverage({ dataset: source, measurement, snapshot, registry }: CoverageInput): CoverageModel {
  const dataset = excludeArchived(source);
  const sections = measurement === null ? [] : collectSections(dataset, measurement);
  const stored = collectStoredEnrichments(dataset, snapshot, registry);
  const isLocal = measurement?.analysis.measurementSource === 'local_aoi';

  const editions = listActiveEditions(dataset);
  const slotsByEdition = new Map(editions.map((edition) => [edition.id, listEditionSlots(dataset, edition.id)]));
  const imageSlots = new Map<string, { editionId: string; slot: EditionSlot }>();
  const approvedAoi = new Map<string, boolean>();
  for (const [editionId, slots] of slotsByEdition) {
    for (const slot of slots) {
      for (const image of slot.revisions) imageSlots.set(image.id, { editionId, slot });
      approvedAoi.set(slot.current.id, findIntactApprovedSet(dataset, slot.current) !== null);
    }
  }
  const storedImages = new Set(
    (snapshot?.files ?? []).filter((file) => file.kind === 'stimulus_image' && isAvailableFile(file)).map((file) => file.sha256),
  );
  const slotKeyOf = (recordingId: string, imageId: string | null) => {
    const place = imageId === null ? undefined : imageSlots.get(imageId);
    return place === undefined ? null : `${recordingId}|${place.editionId}|${String(place.slot.sequence)}`;
  };

  const childById = new Map(dataset.participants.filter(isChild).map((child) => [child.id, child]));
  const sessionById = new Map(dataset.sessions.map((session) => [session.id, session]));
  const recordingsByCondition = groupBy(dataset.recordings, (recording) => recording.conditionId);
  const activeSegments = dataset.spreadSegments.filter((segment) => segment.archivedOn === null);
  const segmentsByRecording = groupBy(activeSegments, (segment) => segment.recordingId);
  const segmentsByPlace = groupBy(activeSegments, (segment) => slotKeyOf(segment.recordingId, segment.referenceImageId));
  const sectionsByRecording = groupBy(sections, (section) => section.recordingId);
  const sectionsByPlace = groupBy(sections, (section) => slotKeyOf(section.recordingId, section.imageId));
  const storedByRecording = new Map<string, StoredEvidence[]>();
  for (const entry of stored) {
    for (const recordingId of entry.recordingIds) storedByRecording.set(recordingId, [...(storedByRecording.get(recordingId) ?? []), entry]);
  }
  const decisions = latestSpreadDecisions(dataset.spreadDecisions ?? []);
  const integrityDecisions = latestIntegrityDecisions(dataset.integrityDecisions);
  const knowledge = { hasMeasurement: measurement !== null, isRegistryReady: registry === 'ready' };

  const cellOf = (
    condition: ExperimentalCondition,
    edition: StimulusEdition,
    slot: EditionSlot,
    recordings: readonly Recording[],
    hasAvailableRecording: boolean,
  ): CoverageCell => {
    const units: CoverageUnit[] = [];
    for (const recording of recordings) {
      const place = `${recording.id}|${edition.id}|${String(slot.sequence)}`;
      const visits: SpreadSegment[] = segmentsByPlace.get(place) ?? [];
      const own = sectionsByPlace.get(place) ?? [];
      const known = new Set((sectionsByRecording.get(recording.id) ?? []).map((section) => section.groupSha256));
      const enrichments = (storedByRecording.get(recording.id) ?? []).filter(
        (entry) => entry.imageId !== null && slotKeyOf(recording.id, entry.imageId) === place && !known.has(entry.enrichment.groupSha256),
      );
      if (visits.length === 0 && own.length === 0 && enrichments.length === 0) continue;
      units.push({
        recording,
        visits,
        sections: own,
        storedEnrichments: enrichments.map((entry) => entry.enrichment),
        state: unitState(own, enrichments.length > 0),
      });
    }

    const last = decisions.get(spreadKey(condition.id, edition.id, slot.sequence)) ?? null;
    const decision = last?.decision === 'withdrawn' ? null : last;
    const isMeasured = units.some((unit) =>
      unit.sections.some((section) => section.isCounted && section.totals.print.count + section.totals.illustration.count > 0),
    );
    const isMarked = units.some((unit) => unit.visits.length > 0);
    const wasNotShown = condition.spreadsPresented === 0 || condition.participation === 'none';
    let presentation: PresentationState = 'unknown';
    let presentationBasis: PresentationBasis = null;
    if (decision?.decision === 'presented' || decision?.decision === 'not_presented') {
      presentation = decision.decision;
      presentationBasis = 'decision';
    } else if (isMarked) {
      presentation = 'presented';
      presentationBasis = 'timeline';
    } else if (isMeasured) {
      presentation = 'presented';
      presentationBasis = 'measurement';
    } else if (wasNotShown) {
      presentation = 'not_presented';
      presentationBasis = 'condition';
    }

    const mapped = units.some((unit) =>
      unit.sections.some((section) => section.state !== 'rejected' && section.totals.print.count + section.totals.illustration.count > 0),
    );
    const isContradicted = (presentation === 'not_presented' && (mapped || isMarked)) || (wasNotShown && presentation === 'presented');
    const isCountedExcluded = decision?.decision === 'excluded' && units.some((unit) => unit.sections.some((section) => section.isCounted));
    const hasData = units.some((unit) => unit.state !== 'none');
    const key = spreadKey(condition.id, edition.id, slot.sequence);
    const visits = buildSpreadVisits({ units }, knowledge, integrityDecisions, (recordingId) => segmentsByRecording.get(recordingId) ?? []);
    const visitStatus = spreadVisitStatus(visits);
    const measured = coverageStatusOf({
      presentation,
      decision,
      units,
      hasAvailableRecording,
      registry,
      isConflict: isContradicted || isCountedExcluded,
    });
    // מדידה אחת שאושרה אינה כיסוי מלא: די בביקור אחד שחסר, חלקי או שאין לו מקטע משלו.
    const hasUncoveredVisit =
      visitStatus === 'partial' ||
      // כפולה שאף ביקור בה לא נמדד היא חסרה, ולא חלקית.
      (visitStatus !== 'missing' && visits.some((visit) => visit.status === 'missing' || visit.findings.includes('fewer_measurements_than_visits')));
    const status = measured === 'approved' && hasUncoveredVisit ? 'partially_complete' : measured;
    const isOpen = decision?.decision !== 'excluded' && presentation !== 'not_presented';
    const findings: CoverageFinding[] = [
      ...(isContradicted ? (['data_despite_not_presented'] as const) : []),
      ...(isCountedExcluded ? (['counted_despite_exclusion'] as const) : []),
      ...units.flatMap((unit) => unit.sections.filter((section) => section.state !== 'rejected').flatMap((section) => section.findings)),
      ...(units.some((unit) => unit.sections.some((section) => section.state === 'rejected')) ? (['sections_rejected'] as const) : []),
      ...(units.some((unit) => unit.storedEnrichments.length > 0) ? (['stored_not_opened'] as const) : []),
      ...(units.some((unit) => unit.storedEnrichments.length > 0 && unit.sections.some((section) => section.isCounted))
        ? (['additional_enrichment'] as const)
        : []),
      ...(units.some((unit) => unit.visits.length > 0 && unit.state === 'none') && hasData ? (['recording_without_mapping'] as const) : []),
      ...(units.some((unit) => unit.visits.some((visit) => !hasValidTimes(visit))) ? (['segment_problem'] as const) : []),
      ...(units.some((unit) =>
        [...unit.visits.map((visit) => visit.referenceImageId), ...unit.sections.map((section) => section.imageId)].some(
          (imageId) => imageId !== null && imageId !== slot.current.id,
        ),
      )
        ? (['superseded_reference'] as const)
        : []),
      ...(isOpen && hasUncoveredVisit ? (['visits_partial'] as const) : []),
      ...(isOpen && hasData && visitStatus === 'unresolved' ? (['visits_unresolved'] as const) : []),
      ...(isOpen && presentation === 'unknown' ? (['presentation_unknown'] as const) : []),
      ...(isOpen && !hasData && registry === 'ready' ? (['missing_enrichment'] as const) : []),
      ...(isOpen && isLocal && approvedAoi.get(slot.current.id) !== true ? (['missing_aoi'] as const) : []),
      ...(isOpen && registry === 'ready' && !storedImages.has(slot.current.sha256) ? (['reference_not_stored'] as const) : []),
    ];
    return {
      key,
      conditionId: condition.id,
      editionId: edition.id,
      sequence: slot.sequence,
      ordinal: slot.research?.researchNumber ?? slot.ordinal ?? slot.sequence,
      position: slot.ordinal ?? slot.sequence,
      researchNumber: slot.research?.researchNumber ?? null,
      image: slot.current,
      status,
      findings: unique(findings),
      presentation,
      presentationBasis,
      decision,
      decisionRevision: last?.revision ?? 0,
      units,
      visits,
      visitStatus,
      hasData,
      isVerified:
        hasData &&
        units.every(
          (unit) =>
            VERIFIED_STATES.has(unit.state) &&
            unit.storedEnrichments.length === 0 &&
            unit.sections.every((section) => section.state === 'rejected' || section.isReferenceConfirmed),
        ),
    };
  };

  const rows = dataset.conditions.flatMap((condition): CoverageRow[] => {
    const session = sessionById.get(condition.sessionId);
    const child = session === undefined ? undefined : childById.get(session.childId);
    if (session === undefined || child === undefined) return [];
    const recordings = sortRecordingsChronologically(recordingsByCondition.get(condition.id) ?? []);
    const book = bookOf(session, condition, recordings);
    if (book === null) return [];
    const matching = editions.filter((edition) => edition.storyId === book.storyId && edition.printedLanguage === book.language);
    const evidenceEditions = new Set(
      recordings.flatMap((recording) =>
        [
          ...(segmentsByRecording.get(recording.id) ?? []).map((segment) => segment.referenceImageId),
          ...(sectionsByRecording.get(recording.id) ?? []).map((section) => section.imageId),
          ...(storedByRecording.get(recording.id) ?? []).map((entry) => entry.imageId),
        ].flatMap((imageId) => (imageId === null ? [] : [imageSlots.get(imageId)?.editionId ?? ''])),
      ),
    );
    const supported = matching.filter((edition) => evidenceEditions.has(edition.id));
    const candidates = supported.length > 0 ? supported : matching;
    const [only] = candidates;
    const edition = book.storyId !== null && candidates.length === 1 && only !== undefined ? only : null;
    const issues: CoverageRowIssue[] = [
      ...(book.storyId === null ? (['book_unknown'] as const) : []),
      ...(book.storyId !== null && matching.length === 0 ? (['edition_missing'] as const) : []),
      ...(candidates.length > 1 ? (['edition_ambiguous'] as const) : []),
      ...(book.isDeviation ? (['book_deviation'] as const) : []),
    ];
    const available = recordings.filter((recording) => recording.availability === 'available').length;
    const cells =
      edition === null
        ? []
        : expectedSlots(slotsByEdition.get(edition.id) ?? []).map((slot) => cellOf(condition, edition, slot, recordings, available > 0));
    const isPlaced = (imageId: string | null) => {
      const place = imageId === null ? undefined : imageSlots.get(imageId);
      return place !== undefined && place.editionId === edition?.id;
    };
    const unplacedCount = recordings.reduce(
      (sum, recording) =>
        sum +
        (sectionsByRecording.get(recording.id) ?? []).filter((section) => section.state !== 'rejected' && !isPlaced(section.imageId)).length +
        (storedByRecording.get(recording.id) ?? []).filter((entry) => !isPlaced(entry.imageId)).length,
      0,
    );
    return [
      {
        key: condition.id,
        child,
        session,
        condition,
        language: book.language,
        storyId: book.storyId,
        bookBasis: book.basis,
        edition,
        issues,
        numbering: edition === null ? null : hasResearchStructure(slotsByEdition.get(edition.id) ?? []) ? 'research' : 'position',
        recordings,
        availableRecordingCount: available,
        cells,
        metrics: measureCells(cells),
        unplacedCount,
      },
    ];
  });

  const languageOrder: Record<CoverageLanguage, number> = { hebrew: 0, english: 1 };
  rows.sort(
    (a, b) =>
      codeCollator.compare(a.child.code, b.child.code) ||
      a.session.sequence - b.session.sequence ||
      languageOrder[a.language] - languageOrder[b.language],
  );
  return {
    rows,
    measurement:
      measurement === null ? null : { source: measurement.analysis.measurementSource, runId: measurement.records?.run.id ?? null },
    registry,
    hasDecisions: dataset.spreadDecisions !== null,
    hasIntegrityRecords: dataset.integrityDecisions !== null,
  };
}

/** השורות של ילדים שמשתתפים. ילד/ה שפרש/ה אינו/ה נכלל/ת בסיכומים. */
export function participatingRows(rows: readonly CoverageRow[]): CoverageRow[] {
  return rows.filter((row) => row.child.status !== 'withdrawn');
}
