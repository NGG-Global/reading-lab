import type {
  CoverageFinding,
  CoverageRegistryState,
  CoverageSection,
  CoverageUnitState,
  GazeCategory,
  ResearchEnrichment,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { storedContext, type RunRecords, type SavedSection } from './analysisRuns';
import { followUpOf } from './enrichmentImport';
import type { GazeAnalysis, GazeSectionSummary } from './gazeImport';
import { recordingIdsOfEnrichment } from './pupilStorage';
import { replacedEnrichmentIds } from './researchFiles';

/*
 * הראיות שמהן נגזר הכיסוי (שלב 21A). השכבה הזו רק מתרגמת: אילו מקטעים נספרים, מה חוסם
 * אותם ומה ידוע על כל ייצוא נקבע במנגנונים הקיימים (`gazeImport`, `analysisRuns`,
 * `enrichmentImport`), ודבר אינו מסווג, מאושר או מחושב כאן מחדש.
 */

/** מצב הניתוח של `useGazeAnalysis`, עם הריצה הפתוחה. */
export interface CoverageMeasurementInput {
  analysis: GazeAnalysis;
  saved: readonly SavedSection[] | null;
  records: RunRecords | null;
}

const ON_PAGE: readonly GazeCategory[] = ['print', 'illustration', 'other_print', 'other_page'];

const MISSING_AOI = new Set(['aoi_version_missing', 'no_approved_aoi']);
const REFERENCE_PENDING = new Set(['reference_association_missing', 'reference_image_missing']);

function onPageCount(section: Pick<CoverageSection, 'totals' | 'localTotals'>): number {
  const local = section.localTotals;
  return (
    ON_PAGE.reduce((sum, category) => sum + section.totals[category].count, 0) +
    section.totals.unknown.count +
    (local === null ? 0 : local.ignore.count + local.outsideAllAois.count)
  );
}

function localTotalsOf(local: GazeSectionSummary['local']): CoverageSection['localTotals'] {
  return local === null ? null : { ignore: local.ignore, outsideAllAois: local.outsideAllAois };
}

function conflictFindings(section: GazeSectionSummary): CoverageFinding[] {
  return section.conflicts.map((conflict) =>
    conflict === 'repeated_run' ? 'duplicate_source' : conflict === 'overlapping_sections' ? 'overlapping_sections' : 'inconsistent_source',
  );
}

function loadedState(section: GazeSectionSummary, onPage: number): CoverageUnitState {
  if (section.review.status === 'rejected') return 'rejected';
  if (section.conflicts.length > 0) return 'conflict';
  if (section.approvalOutdated) return 'outdated';
  if (section.counted) return onPage === 0 ? 'no_fixations' : 'approved';
  const others = section.blockers.filter((code) => !MISSING_AOI.has(code) && !REFERENCE_PENDING.has(code) && code !== 'coordinates_not_verified');
  if (others.length > 0) return 'blocked';
  if (section.blockers.some((code) => REFERENCE_PENDING.has(code))) return 'pending';
  if (section.blockers.some((code) => MISSING_AOI.has(code))) return 'missing_aoi';
  if (section.blockers.includes('coordinates_not_verified')) return 'awaiting_coordinates';
  return onPage === 0 ? 'no_fixations' : 'pending';
}

function sectionFindings(state: CoverageUnitState, facts: { confirmed: boolean; quarantined: number; flags: readonly string[]; blockers: readonly string[] }): CoverageFinding[] {
  return [
    ...(state === 'outdated' ? (['approval_outdated'] as const) : []),
    ...(state === 'blocked' ? (['section_blocked'] as const) : []),
    ...(state === 'no_fixations' ? (['no_valid_fixations'] as const) : []),
    ...(facts.blockers.some((code) => MISSING_AOI.has(code)) ? (['missing_aoi'] as const) : []),
    ...(facts.blockers.includes('coordinates_not_verified') ? (['coordinates_not_verified'] as const) : []),
    ...(facts.confirmed ? [] : (['reference_unconfirmed'] as const)),
    ...(facts.flags.includes('reference_hash_differs') ? (['reference_differs'] as const) : []),
    ...(facts.quarantined > 0 ? (['rows_quarantined'] as const) : []),
  ];
}

function fromLoaded(section: GazeSectionSummary, suggested: ReadonlyMap<string, string>): CoverageSection[] {
  if (section.recording === null) return [];
  const isReferenceConfirmed = section.referenceImageId !== null;
  const localTotals = localTotalsOf(section.local);
  const state = loadedState(section, onPageCount({ totals: section.totals, localTotals }));
  return [
    {
      key: section.key,
      recordingId: section.recording.id,
      imageId: section.referenceImageId ?? (section.groupId === null ? null : (suggested.get(section.groupId) ?? null)),
      isReferenceConfirmed,
      groupSha256: section.groupId,
      state,
      isLoaded: true,
      isCounted: section.counted,
      totals: section.totals,
      localTotals,
      rowCount: section.rowCount,
      quarantinedRowCount: section.quarantinedRowCount,
      findings: [
        ...conflictFindings(section),
        ...sectionFindings(state, {
          confirmed: isReferenceConfirmed,
          quarantined: section.quarantinedRowCount,
          flags: section.flags,
          blockers: section.blockers,
        }),
      ],
      blockers: [...section.conflicts, ...section.blockers, ...section.flags],
      aoiVersion: section.aoiVersion,
    },
  ];
}

function fromSaved(dataset: StudyDataset, records: RunRecords, entry: SavedSection): CoverageSection[] {
  const { review } = entry;
  if (entry.status === 'withdrawn') return [];
  const context = storedContext(dataset, records, review);
  if (context.recording === null) return [];
  const localTotals = localTotalsOf(review.local);
  const state: CoverageUnitState =
    entry.status === 'rejected'
      ? 'rejected'
      : entry.status === 'outdated'
        ? 'outdated'
        : entry.countable === null
          ? 'blocked'
          : onPageCount({ totals: review.totals, localTotals }) === 0
            ? 'no_fixations'
            : 'approved';
  const isReferenceConfirmed = context.referenceImageId !== null;
  return [
    {
      key: review.sectionSha256,
      recordingId: context.recording.id,
      imageId: context.referenceImageId ?? review.referenceImageId,
      isReferenceConfirmed,
      groupSha256: review.groupSha256,
      state,
      isLoaded: false,
      isCounted: entry.countable !== null,
      totals: review.totals,
      localTotals,
      rowCount: review.rowCount,
      quarantinedRowCount: review.quarantinedRowCount,
      findings: sectionFindings(state, {
        confirmed: isReferenceConfirmed,
        quarantined: review.quarantinedRowCount,
        flags: review.flags,
        blockers: [],
      }),
      blockers: [...entry.outdatedParts, ...review.flags],
      aoiVersion: entry.countable?.aoiVersion ?? '',
    },
  ];
}

/** כל המקטעים הידועים: הפתוחים בביקור, וההחלטות השמורות שקובציהן אינם פתוחים. */
export function collectSections(dataset: StudyDataset, input: CoverageMeasurementInput): CoverageSection[] {
  const suggested = new Map(
    input.analysis.pupilGroups.flatMap((report) => {
      const [only] = report.referenceMatches;
      return report.referenceMatches.length === 1 && only !== undefined ? [[report.group.id, only.imageId] as const] : [];
    }),
  );
  const savedByLoaded = new Map((input.saved ?? []).flatMap((entry) => (entry.loaded === null ? [] : [[entry.loaded.key, entry] as const])));
  const loaded = input.analysis.sections.flatMap((section) =>
    fromLoaded(section, suggested).map((entry): CoverageSection => {
      if (input.saved === null) return entry;
      // בריצה פתוחה נספרת החלטה שמורה בלבד; אישור מקומי שלא נשמר עדיין ממתין.
      const isCounted = (savedByLoaded.get(section.key)?.countable ?? null) !== null;
      return entry.isCounted && !isCounted ? { ...entry, isCounted: false, state: 'pending' } : entry;
    }),
  );
  const { records } = input;
  if (input.saved === null || records === null) return loaded;
  return [...loaded, ...input.saved.filter((entry) => entry.loaded === null).flatMap((entry) => fromSaved(dataset, records, entry))];
}

/** ייצוא שמור ופעיל, עם ההקלטות שלו והכפולה, אם היא ידועה. */
export interface StoredEvidence {
  enrichment: ResearchEnrichment;
  recordingIds: string[];
  imageId: string | null;
  isReferenceConfirmed: boolean;
}

/** ייצואים פעילים שלא הוחלפו. ייצוא שהוחלף אינו ראיה: האישורים שלו כבר `outdated`. */
export function collectStoredEnrichments(dataset: StudyDataset, snapshot: ResearchFileSnapshot | null, registry: CoverageRegistryState): StoredEvidence[] {
  if (snapshot === null || registry !== 'ready') return [];
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  return snapshot.enrichments
    .filter((entry) => entry.archivedAt === null && !replaced.has(entry.id))
    .map((enrichment) => {
      const { reference } = followUpOf(dataset, snapshot, enrichment);
      return {
        enrichment,
        recordingIds: recordingIdsOfEnrichment(snapshot, enrichment),
        imageId: 'choice' in reference ? reference.choice.imageId : null,
        isReferenceConfirmed: reference.status === 'confirmed' || reference.status === 'approved',
      };
    });
}
