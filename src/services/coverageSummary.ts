import type { CoverageModel, CoverageRatio, CoverageRegistryState, ResearchFileSnapshot, StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { measureCells, participatingRows } from './coverage';
import type { CoverageMeasurementInput } from './coverageEvidence';
import type { ChildReadiness } from './coverageReadiness';
import { findIntactApprovedSet } from './localMeasurement';
import { listChildren } from './participants';
import { isAvailableFile, replacedEnrichmentIds } from './researchFiles';
import { listActiveEditions, listEditionSlots } from './stimulusLibrary';

/*
 * מוני הסקירה (שלב 21A). `null` – הערך אינו ידוע, ומוצג כ"–". כל המונים הם של ילדים
 * שמשתתפים, ללא ארכיון וללא מי שפרש/ה.
 */

export interface CoverageSummary {
  participants: number;
  participantsWithRecordings: number;
  withdrawn: number;
  recordings: number;
  awaitingClassification: number;
  /** ייצואים פעילים במאגר. */
  enrichments: number | null;
  /** צירופים של הקלטה וכפולה שתועד שהוצגה; כפולה שהוצגה ואין לה הקלטה ידועה נספרת פעם אחת. */
  expectedCombinations: number;
  /** כפולות שטרם נקבע אם הוצגו: אינן נכללות בצירופים הצפויים. */
  unknownPresentation: number;
  combinationsWithData: number;
  awaitingVerification: number | null;
  approvedCombinations: number | null;
  ready: { h1: number | null; h2: number | null; h3: number };
  progress: Record<CoverageProgressKey, CoverageRatio | null>;
}

export const COVERAGE_PROGRESS_KEYS = [
  'classification',
  'references',
  'aoi',
  'enrichment',
  'coordinates',
  'approval',
  'questionnaire',
  'page_turn',
] as const;
export type CoverageProgressKey = (typeof COVERAGE_PROGRESS_KEYS)[number];

export interface CoverageSummaryInput {
  dataset: StudyDataset;
  model: CoverageModel;
  readiness: readonly ChildReadiness[];
  measurement: CoverageMeasurementInput | null;
  snapshot: ResearchFileSnapshot | null;
  registry: CoverageRegistryState;
  verifiedGroups: ReadonlySet<string>;
}

export function summarizeCoverage(input: CoverageSummaryInput): CoverageSummary {
  const { model, readiness, measurement, snapshot, registry, verifiedGroups } = input;
  const dataset = excludeArchived(input.dataset);
  const allChildren = listChildren(dataset.participants);
  const children = allChildren.filter((child) => child.status !== 'withdrawn');
  const childIds = new Set(children.map((child) => child.id));
  const sessionChild = new Map(dataset.sessions.map((session) => [session.id, session.childId]));
  const recordings = dataset.recordings.filter((recording) => childIds.has(sessionChild.get(recording.sessionId) ?? ''));
  const classifiable = recordings.filter((recording) => recording.classificationStatus !== 'test_clip');
  const rows = participatingRows(model.rows);
  const cells = rows.flatMap((row) => row.cells);
  const open = cells.filter((cell) => cell.presentation === 'presented' && cell.decision?.decision !== 'excluded');
  const metrics = measureCells(cells);
  const hasMeasurement = measurement !== null;

  const slots = listActiveEditions(dataset).flatMap((edition) => listEditionSlots(dataset, edition.id));
  const storyEditions = new Set(listActiveEditions(dataset).filter((edition) => edition.printedLanguage !== 'fictional_script').map((edition) => edition.id));
  const spreads = slots.filter((slot) => slot.kind === 'spread' && storyEditions.has(slot.current.editionId));
  const storedImages = new Set(
    (snapshot?.files ?? []).filter((file) => file.kind === 'stimulus_image' && isAvailableFile(file)).map((file) => file.sha256),
  );
  const canCount = registry === 'ready' && snapshot !== null;
  const replaced = canCount ? replacedEnrichmentIds(snapshot.enrichments) : new Set<string>();

  // אימות קואורדינטות נדרש רק במדידה לפי AOI מקומי, לכל ייצוא שהריצה או הביקור נשענים עליו.
  const groups = new Set([
    ...(measurement?.analysis.pupilGroups ?? []).map((report) => report.group.id),
    ...(measurement?.saved ?? []).flatMap((entry) => (entry.review.groupSha256 === null ? [] : [entry.review.groupSha256])),
  ]);
  const isLocal = measurement?.analysis.measurementSource === 'local_aoi';
  const participating = readiness.filter((entry) => childIds.has(entry.child.id));
  const fictional = new Set(
    dataset.conditions
      .filter((condition) => condition.type === 'fictional_script' && condition.participation !== 'none')
      .map((condition) => sessionChild.get(condition.sessionId))
      .filter((id): id is string => id !== undefined && childIds.has(id)),
  );
  return {
    participants: children.length,
    withdrawn: allChildren.length - children.length,
    participantsWithRecordings: new Set(recordings.map((recording) => sessionChild.get(recording.sessionId))).size,
    recordings: recordings.length,
    awaitingClassification: classifiable.filter((recording) => recording.classificationStatus === 'pending').length,
    enrichments: canCount ? snapshot.enrichments.filter((entry) => entry.archivedAt === null && !replaced.has(entry.id)).length : null,
    expectedCombinations: open.reduce((sum, cell) => sum + Math.max(1, cell.units.length), 0),
    unknownPresentation: metrics.unknown,
    combinationsWithData: cells.reduce((sum, cell) => sum + cell.units.filter((unit) => unit.state !== 'none').length, 0),
    awaitingVerification: hasMeasurement ? cells.filter((cell) => cell.status === 'awaiting_coordinate_verification').length : null,
    approvedCombinations: hasMeasurement ? cells.reduce((sum, cell) => sum + cell.units.filter((unit) => unit.state === 'approved').length, 0) : null,
    ready: {
      h1: hasMeasurement ? participating.filter((entry) => entry.analysis.h1.eligible).length : null,
      h2: hasMeasurement ? participating.filter((entry) => entry.analysis.h2.eligible).length : null,
      h3: participating.filter((entry) => entry.h3.status === 'ready').length,
    },
    progress: {
      classification: {
        numerator: classifiable.filter((recording) => recording.classificationStatus !== 'pending').length,
        denominator: classifiable.length,
      },
      references: canCount ? { numerator: slots.filter((slot) => storedImages.has(slot.current.sha256)).length, denominator: slots.length } : null,
      aoi: { numerator: spreads.filter((slot) => findIntactApprovedSet(dataset, slot.current) !== null).length, denominator: spreads.length },
      enrichment: canCount || hasMeasurement ? metrics.enrichment : null,
      coordinates: isLocal ? { numerator: [...groups].filter((id) => verifiedGroups.has(id)).length, denominator: groups.size } : null,
      approval: hasMeasurement ? metrics.approved : null,
      questionnaire: { numerator: participating.filter((entry) => entry.questionnaire.status === 'ready').length, denominator: participating.length },
      page_turn: {
        numerator: participating.filter((entry) => fictional.has(entry.child.id) && (entry.h3.status === 'ready' || entry.h3.status === 'not_included')).length,
        denominator: fictional.size,
      },
    },
  };
}
