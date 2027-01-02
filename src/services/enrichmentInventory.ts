import type {
  CoverageFinding,
  CoverageLanguage,
  CoverageRegistryState,
  CoverageSection,
  ResearchEnrichment,
  ResearchFileSnapshot,
  StoryId,
  StudyDataset,
} from '../models';
import { codeCollator } from '../utils/collation';
import { excludeArchived } from './archive';
import { collectSections, type CoverageMeasurementInput } from './coverageEvidence';
import { strongestEvidence } from './enrichmentNames';
import { followUpOf, linkedRecordings } from './enrichmentImport';
import { recordingIdsOfEnrichment } from './pupilStorage';
import { filesOfEnrichment, replacedEnrichmentIds } from './researchFiles';
import { listActiveEditions, listEditionSlots, type EditionSlot } from './stimulusLibrary';

/*
 * רשימת ההעשרות (שלב 21A): שורה לכל ייצוא – שמור במאגר, פתוח בביקור או רשום בריצה.
 * ייצוא מזוהה לפי גיבוב התוכן שלו בלבד, ולכן אותו ייצוא שנבחר שוב הוא אותה שורה. שם
 * ההעשרה ב-Pupil Cloud אינו נשמר ואינו מופיע כאן.
 */

export type ReferenceMatchBasis = 'exact' | 'confirmed' | 'dimensions' | 'name' | 'none';

/** `run_only` – יש עליו החלטות בריצה, אבל הקבצים אינם שמורים ואינם פתוחים. */
export type EnrichmentOrigin = 'stored' | 'open_only' | 'run_only';

export type EnrichmentVerification = 'verified' | 'awaiting' | 'not_required' | 'unknown';

/** `unknown` – הייצוא אינו פתוח ואין עליו החלטה בריצה שנבחרה. */
export type EnrichmentApproval = 'approved' | 'partial' | 'pending' | 'needs_review' | 'rejected' | 'unknown';

export interface EnrichmentPlace {
  editionId: string;
  editionCode: string;
  storyId: StoryId | null;
  language: CoverageLanguage | null;
  /** המקום בין תמונות הכפולה. */
  ordinal: number | null;
  researchNumber: number | null;
  slot: Pick<EditionSlot, 'kind' | 'ordinal' | 'research'>;
  imageId: string;
  revision: number;
}

export interface EnrichmentInventoryRow {
  groupSha256: string;
  enrichment: ResearchEnrichment | null;
  origin: EnrichmentOrigin;
  isOpen: boolean;
  isReplaced: boolean;
  isArchived: boolean;
  missingFiles: number;
  match: ReferenceMatchBasis;
  place: EnrichmentPlace | null;
  recordingIds: string[];
  participantCodes: string[];
  verification: EnrichmentVerification;
  approval: EnrichmentApproval;
  sectionCount: number;
  countedSectionCount: number;
  storedAt: string | null;
  versionNumber: number | null;
  findings: CoverageFinding[];
}

export interface EnrichmentInventoryInput {
  dataset: StudyDataset;
  measurement: CoverageMeasurementInput | null;
  snapshot: ResearchFileSnapshot | null;
  registry: CoverageRegistryState;
  verifiedGroups: ReadonlySet<string>;
}

function approvalOf(sections: readonly CoverageSection[]): EnrichmentApproval {
  if (sections.length === 0) return 'unknown';
  const open = sections.filter((section) => section.state !== 'rejected');
  if (open.length === 0) return 'rejected';
  if (open.some((section) => ['conflict', 'outdated', 'blocked'].includes(section.state))) return 'needs_review';
  const counted = open.filter((section) => section.isCounted).length;
  return counted === open.length ? 'approved' : counted > 0 ? 'partial' : 'pending';
}

export function buildEnrichmentInventory(input: EnrichmentInventoryInput): EnrichmentInventoryRow[] {
  const dataset = excludeArchived(input.dataset);
  const { measurement, registry, verifiedGroups } = input;
  const snapshot = registry === 'ready' ? input.snapshot : null;
  const sections = new Map<string, CoverageSection[]>();
  for (const section of measurement === null ? [] : collectSections(dataset, measurement)) {
    if (section.groupSha256 === null) continue;
    sections.set(section.groupSha256, [...(sections.get(section.groupSha256) ?? []), section]);
  }
  const places = new Map<string, EnrichmentPlace>();
  for (const edition of listActiveEditions(dataset)) {
    for (const slot of listEditionSlots(dataset, edition.id)) {
      for (const image of slot.revisions) {
        places.set(image.id, {
          editionId: edition.id,
          editionCode: edition.editionCode,
          storyId: edition.storyId,
          language: edition.printedLanguage === 'fictional_script' ? null : edition.printedLanguage,
          ordinal: slot.ordinal,
          researchNumber: slot.research?.researchNumber ?? null,
          slot,
          imageId: image.id,
          revision: image.revision,
        });
      }
    }
  }
  const reports = new Map((measurement?.analysis.pupilGroups ?? []).map((report) => [report.group.id, report]));
  const storedBySha = new Map<string, ResearchEnrichment>();
  for (const enrichment of snapshot?.enrichments ?? []) storedBySha.set(enrichment.groupSha256, enrichment);
  const replaced = replacedEnrichmentIds(snapshot?.enrichments ?? []);
  const requiresVerification = measurement?.analysis.measurementSource === 'local_aoi';

  const rows = [...new Set([...storedBySha.keys(), ...reports.keys(), ...sections.keys()])].map((groupSha256): EnrichmentInventoryRow => {
    const enrichment = storedBySha.get(groupSha256) ?? null;
    const report = reports.get(groupSha256) ?? null;
    const own = sections.get(groupSha256) ?? [];
    const followUp = enrichment === null || snapshot === null ? null : followUpOf(dataset, snapshot, enrichment);
    const storedChoice = followUp !== null && 'choice' in followUp.reference ? followUp.reference : null;
    const [onlyMatch] = report?.referenceMatches ?? [];
    const exactId =
      report?.referenceMatches.length === 1 && onlyMatch !== undefined
        ? onlyMatch.imageId
        : storedChoice?.status === 'exact'
          ? storedChoice.choice.imageId
          : null;
    const confirmedId =
      report?.confirmedChoice?.imageId ??
      (storedChoice?.status === 'confirmed' || storedChoice?.status === 'approved' ? storedChoice.choice.imageId : null) ??
      own.find((section) => section.isReferenceConfirmed)?.imageId ??
      null;
    // השיוך שאושר הוא המקום של הייצוא. תוכן זהה מחזק אותו רק כשמדובר באותה תמונה.
    const imageId = confirmedId ?? exactId;
    const image = report?.group.referenceImage ?? null;
    const recordingIds = [
      ...new Set([
        ...(enrichment === null || snapshot === null ? [] : recordingIdsOfEnrichment(snapshot, enrichment)),
        ...own.map((section) => section.recordingId),
      ]),
    ];
    const codes = linkedRecordings(dataset, recordingIds).flatMap((entry) => (entry.participantCode === null ? [] : [entry.participantCode]));
    return {
      groupSha256,
      enrichment,
      origin: enrichment !== null ? 'stored' : report !== null ? 'open_only' : 'run_only',
      isOpen: report !== null,
      isReplaced: enrichment !== null && replaced.has(enrichment.id),
      isArchived: enrichment !== null && enrichment.archivedAt !== null,
      missingFiles: enrichment === null || snapshot === null ? 0 : filesOfEnrichment(snapshot.files, enrichment).missingSha256s.length,
      match: strongestEvidence({
        isExact: exactId !== null && (confirmedId === null || confirmedId === exactId),
        isConfirmed: confirmedId !== null,
        hasCompatibleDimensions:
          image !== null &&
          dataset.referenceImages.some((entry) => places.has(entry.id) && entry.widthPx === image.widthPx && entry.heightPx === image.heightPx),
        hasName: false,
      }),
      place: imageId === null ? null : (places.get(imageId) ?? null),
      recordingIds,
      participantCodes: [...new Set(codes)].sort((a, b) => codeCollator.compare(a, b)),
      verification:
        measurement === null ? 'unknown' : !requiresVerification ? 'not_required' : verifiedGroups.has(groupSha256) ? 'verified' : 'awaiting',
      approval: approvalOf(own),
      sectionCount: own.length,
      countedSectionCount: own.filter((section) => section.isCounted).length,
      storedAt: enrichment?.storedAt ?? null,
      versionNumber: enrichment?.versionNumber ?? null,
      findings: [...new Set(own.filter((section) => section.state !== 'rejected').flatMap((section) => section.findings))],
    };
  });
  return rows.sort(
    (a, b) =>
      Number(a.isReplaced || a.isArchived) - Number(b.isReplaced || b.isArchived) ||
      (a.place?.editionCode ?? '~').localeCompare(b.place?.editionCode ?? '~') ||
      (a.place?.ordinal ?? 0) - (b.place?.ordinal ?? 0) ||
      (b.storedAt ?? '').localeCompare(a.storedAt ?? '') ||
      (a.groupSha256 < b.groupSha256 ? -1 : 1),
  );
}
