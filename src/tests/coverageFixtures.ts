import type {
  EditionStructure,
  EditionStructureEntry,
  IntegrityDecision,
  IntegrityReason,
  IntegrityResolution,
  ResearchEnrichment,
  ResearchFile,
  ResearchFileSnapshot,
  SpreadDecision,
  StudyDataset,
} from '../models';
import { assessAnalysis, type AnalysisOptions } from '../services/analysisExports';
import { buildCoverage } from '../services/coverage';
import type { CoverageMeasurementInput } from '../services/coverageEvidence';
import { buildCoverageIssues } from '../services/coverageIssues';
import { buildReadiness } from '../services/coverageReadiness';
import { buildIntegrityReport } from '../services/dataIntegrity';
import { buildIntegrityDecisionChanges, type IntegrityDecisionTarget } from '../services/integrityDecisions';
import type { GazeAnalysis } from '../services/gazeImport';
import type { PupilExportGroup } from '../services/pupilExport';
import { sha256HexSync } from '../utils/sha256';
import { aoiSet, at, questionnaire, recording, verifiedAs } from './fixtures';
import { gazeDataset, type GazeChildFixture } from './gazeFixtures';
import {
  acceptanceRegions,
  analyzeLocalApproved,
  APPROVED,
  ENGLISH_PNG,
  HEBREW_PNG,
  localExportFiles,
  localGroups,
  localInput,
  placedFixations,
} from './localFixtures';
import { createSavedRun, openRun } from './localRuns';
import { BASE_NS, type NativeFixation } from './pupilFixtures';

/*
 * נבדק/ת 8775 (סינתטי/ת): הספר העברי בשתי הקלטות (קריאה שהופסקה וחודשה), האנגלי באחת.
 * עברית א' 400 / 1,600 ועברית ב' 600 / 2,400 → 1,000 / 5,000 = 0.20.
 * אנגלית 300 / 2,700 → 0.10. ממוצע 0.15, הפרש 0.10.
 */

export const CODE = '8775';
const LATER = BASE_NS + 3_600_000_000_000n;

/** מחליף את התמונה הראשונה של כל מהדורה בתמונה אמיתית קטנה, ומוסיף לה AOI מאושר. */
export function withLocalImages(source: StudyDataset, children: readonly GazeChildFixture[]): StudyDataset {
  const contents = new Map(children.flatMap((child) => [[child.hebrewImageId, HEBREW_PNG] as const, [child.englishImageId, ENGLISH_PNG] as const]));
  const referenceImages = source.referenceImages.map((image) => {
    const bytes = contents.get(image.id);
    return bytes === undefined ? image : { ...image, sha256: sha256HexSync(bytes), byteSize: bytes.byteLength };
  });
  return {
    ...source,
    referenceImages,
    aoiSets: referenceImages
      .filter((image) => contents.has(image.id))
      .map((image) => aoiSet(`AOI-${image.id}`, image, { ...APPROVED, ...acceptanceRegions(image) })),
    questionnaires: children.map((child) =>
      questionnaire(`Q-${child.code}`, child.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 120 }),
    ),
  };
}

export interface CoverageStudy {
  dataset: StudyDataset;
  child: GazeChildFixture;
  secondRef: string;
  hebrewRows: NativeFixation[];
  englishRows: NativeFixation[];
}

export function study8775(): CoverageStudy {
  const { dataset: base, children } = gazeDataset([CODE]);
  const child = at(children, 0);
  const secondRef = 'pc-8775-he-2';
  const local = withLocalImages(base, children);
  return {
    dataset: {
      ...local,
      recordings: [
        ...local.recordings,
        recording('R-8775-HE2', child.sessionId, null, {
          ...verifiedAs(child.hebrew),
          pupilCloudId: secondRef,
          qualityReview: 'approved',
          recordedAt: '2026-12-01T09:15:00+02:00',
        }),
      ],
    },
    child,
    secondRef,
    hebrewRows: [
      ...placedFixations(child.hebrewRef, 'section-he-a', [['print', 400], ['illustration', 1600]]),
      ...placedFixations(secondRef, 'section-he-b', [['print', 600], ['illustration', 2400]], LATER),
    ],
    englishRows: placedFixations(child.englishRef, 'section-en-c', [['print', 300], ['illustration', 2700]]),
  };
}

export async function loadStudy(study: CoverageStudy) {
  const loaded = await localGroups(localExportFiles(study));
  return { ...loaded, input: localInput(study.dataset, study.child, loaded) };
}

/** ריצה שמורה שכל המקטעים שלה אושרו, כפי שהיא נפתחת עם הקבצים או בלעדיהם. */
export async function savedStudy(study: CoverageStudy = study8775()) {
  const loaded = await loadStudy(study);
  const run = createSavedRun(study.dataset, loaded.groups, loaded.input);
  return { ...loaded, study, dataset: run.dataset, runId: run.runId };
}

export function measurementOf(dataset: StudyDataset, runId: string, groups: readonly PupilExportGroup[]) {
  const opened = openRun(dataset, runId, groups);
  const measurement: CoverageMeasurementInput = { analysis: opened.analysis, saved: opened.saved, records: opened.records };
  return { ...opened, measurement };
}

export function localMeasurement(analysis: GazeAnalysis): CoverageMeasurementInput {
  return { analysis, saved: null, records: null };
}

const NO_CHOICES: AnalysisOptions = { sessionSelections: {}, cdiScoringVerified: false };

/** הכיסוי, המוכנות והממצאים, באותו סדר שבו העמוד מחשב אותם. */
export function assessCoverage(
  dataset: StudyDataset,
  measurement: CoverageMeasurementInput | null,
  options: { snapshot?: ResearchFileSnapshot; analyses?: ReturnType<typeof assessAnalysis> } = {},
) {
  const snapshot = options.snapshot ?? snapshotOf();
  const model = buildCoverage({ dataset, measurement, snapshot, registry: 'ready' });
  const analyses = options.analyses ?? assessAnalysis(dataset, measurement?.analysis.sections ?? [], NO_CHOICES);
  const readiness = buildReadiness(dataset, model, analyses);
  return { model, readiness, issues: buildCoverageIssues(dataset, model.rows, readiness) };
}

export async function approvedLocally(study: CoverageStudy) {
  const { input } = await loadStudy(study);
  return localMeasurement(analyzeLocalApproved(study.dataset, input));
}

export function rowOf(model: ReturnType<typeof buildCoverage>, language: 'hebrew' | 'english', code = CODE) {
  return at(model.rows.filter((row) => row.language === language && row.child.code === code), 0);
}

/* ---------- מרשם הקבצים ---------- */

export function storedFile(id: string, overrides: Partial<ResearchFile> = {}): ResearchFile {
  return {
    id,
    kind: 'mapped_fixations',
    sha256: sha256HexSync(new TextEncoder().encode(id)),
    byteSize: 100,
    mimeType: 'text/csv',
    source: 'pupil_enrichment_export',
    versionNumber: 1,
    replacesFileId: null,
    referenceImageId: null,
    mapperVariant: null,
    rowCount: null,
    widthPx: null,
    heightPx: null,
    recordingIds: [],
    uploadStatus: 'stored',
    validation: 'valid',
    processing: 'processed',
    uploadedBy: 'RA-01',
    reservedAt: '2026-12-10T08:00:00.000Z',
    storedAt: '2026-12-10T08:00:01.000Z',
    archivedAt: null,
    version: 1,
    ...overrides,
  };
}

export function storedEnrichment(id: string, groupSha256: string, files: readonly ResearchFile[], overrides: Partial<ResearchEnrichment> = {}): ResearchEnrichment {
  const shas = files.map((file) => file.sha256);
  return {
    id,
    groupSha256,
    memberSha256s: shas,
    fileSha256s: shas,
    mapperVariant: null,
    versionNumber: 1,
    replacesEnrichmentId: null,
    storedBy: 'RA-01',
    storedAt: '2026-12-10T08:00:02.000Z',
    archivedAt: null,
    version: 1,
    ...overrides,
  };
}

export function snapshotOf(files: readonly ResearchFile[] = [], enrichments: readonly ResearchEnrichment[] = []): ResearchFileSnapshot {
  return {
    enabled: { stimuli: true, enrichments: true, eye_tracking: true },
    files: [...files],
    enrichments: [...enrichments],
    acquisitions: [],
    packages: [],
    collection: null,
  };
}

export function decision(conditionId: string, editionId: string, sequence: number, overrides: Partial<SpreadDecision> = {}): SpreadDecision {
  return {
    id: `SD-${conditionId}-${String(sequence)}-${String(overrides.revision ?? 1)}`,
    conditionId,
    editionId,
    sequence,
    revision: 1,
    decision: 'presented',
    reason: null,
    decidedBy: 'RA-01',
    decidedAt: '2026-12-13T09:00:00.000Z',
    ...overrides,
  };
}

/* ---------- מבנה מחקרי והחלטות תקינות (שלב 21B) ---------- */

/** מהדורה עם כריכה, דפי בטנה ששמורים ככפולה, ואז כפולות הסיפור. */
export const STRUCTURE_ENTRIES: readonly EditionStructureEntry[] = [
  { sequence: 1, role: 'front_cover', researchNumber: null, isExpected: false },
  { sequence: 2, role: 'opening_endpapers', researchNumber: null, isExpected: false },
  { sequence: 3, role: 'story_spread', researchNumber: 1, isExpected: true },
  { sequence: 4, role: 'story_spread', researchNumber: 2, isExpected: true },
];

export function structure(editionId: string, entries: readonly EditionStructureEntry[], revision = 1): EditionStructure {
  return {
    id: `ES-${editionId}-${String(revision)}`,
    editionId,
    revision,
    entries: [...entries],
    decidedBy: 'RA-01',
    decidedAt: '2026-12-29T09:00:00.000Z',
  };
}

export function integrityDecision(target: IntegrityDecisionTarget, resolution: IntegrityResolution, reason: IntegrityReason | null): IntegrityDecision {
  const [record] = buildIntegrityDecisionChanges([target], resolution, reason, 'RA-01', new Date('2026-12-30T09:00:00Z'), () => `ID-${target.subjectSha256.slice(0, 8)}-${String(target.baseRevision + 1)}`).integrityDecisions ?? [];
  if (record === undefined) throw new Error('no decision');
  return record;
}

/** דוח התקינות של ריצה שמורה, כפי שהעמוד והייצוא מחשבים אותו. */
export function integrityOf(dataset: StudyDataset, runId: string, groups: readonly PupilExportGroup[]) {
  const opened = measurementOf(dataset, runId, groups);
  const { model } = assessCoverage(dataset, opened.measurement);
  const analyses = assessAnalysis(dataset, opened.sections, NO_CHOICES);
  return { model, analyses, report: buildIntegrityReport({ dataset, model, measurement: opened.measurement, analyses, sections: opened.sections }) };
}
