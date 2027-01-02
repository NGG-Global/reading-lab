import { describe, expect, it } from 'vitest';
import type {
  AnalysisCoordinateVerification,
  AnalysisReferenceConfirmation,
  AnalysisRun,
  AnalysisSectionReview,
  StudyDataset,
  WriteOperation,
} from '../models';
import { InMemoryStudyRepository } from '../repositories';
import { createBackup, parseBackup } from '../services/backup';
import { COORDINATE_CHECKS } from '../services/coordinateVerification';
import { validateDataset } from '../services/datasetValidation';
import { planWriteOperations } from '../services/writePlan';
import { aoiSet, at, child, conditionsFor, datasetOf, recording, referenceImage, session, stimulusEdition } from './fixtures';

/*
 * מקור המדידה והמקור של החלטות מקומיות (שלב 18B, מיגרציה 0014): הרשומות, כללי השמירה,
 * ההיסטוריה והגיבוי. כל הנתונים בדויים.
 */

const sha = (character: string) => character.repeat(64);
const GROUP = sha('a');
const EXPORT_IMAGE = sha('b');
const image = referenceImage('IMG-1', 'ED-1', 1);
const set = aoiSet('AOI-1', image, { status: 'approved', reviewedBy: 'RA-02', approvedBy: 'RA-01' });
const decided = { decidedBy: 'RA-01', decidedAt: '2026-12-21T09:00:00.000Z' };

const run: AnalysisRun = {
  id: 'AR-1',
  code: 'LOCAL-1',
  measurementSource: 'local_aoi',
  durationUnit: null,
  startUnit: null,
  metricsUnit: null,
  fixationColumns: {},
  metricsColumns: {},
  cdiScoringVerified: false,
  archivedOn: null,
  ...decided,
};
const confirmation: AnalysisReferenceConfirmation = {
  id: 'AC-1',
  runId: run.id,
  groupSha256: GROUP,
  referenceImageId: image.id,
  basis: 'manual',
  exportImageSha256: EXPORT_IMAGE,
  ...decided,
};
const verification: AnalysisCoordinateVerification = {
  id: 'AP-1',
  runId: run.id,
  groupSha256: GROUP,
  referenceImageId: image.id,
  libraryImageSha256: image.sha256,
  exportImageSha256: EXPORT_IMAGE,
  imageWidthPx: image.widthPx,
  imageHeightPx: image.heightPx,
  dimensionBasis: 'confirmed_dimensions',
  sourceFormat: 'pupil_reference_image_fixations',
  convention: 'top_left_y_down_px',
  checks: [...COORDINATE_CHECKS],
  knownPoints: { top_left: 'match', top_right: 'no_points', bottom_left: 'no_points', bottom_right: 'match' },
  withdrawnBy: null,
  withdrawnAt: null,
  ...decided,
};
const zero = { ms: 0, count: 0 };
const review: AnalysisSectionReview = {
  id: 'AS-1',
  runId: run.id,
  sectionSha256: sha('c'),
  logicalSha256: sha('d'),
  origin: 'pupil_native',
  groupSha256: GROUP,
  recordingId: 'R-1',
  sessionId: 'S-1',
  conditionId: 'S-1-hebrew',
  printedLanguage: 'hebrew',
  decision: 'approved',
  reason: null,
  referenceImageId: image.id,
  aoiVersionId: null,
  sourceFileSha256s: [sha('e')],
  labelSha256s: [],
  contextSha256: sha('1'),
  configurationSha256: sha('2'),
  dataSha256: sha('3'),
  rowCount: 2,
  quarantinedRowCount: 0,
  totals: {
    print: { ms: 1500, count: 1 },
    illustration: { ms: 8500, count: 1 },
    other_print: zero,
    other_page: zero,
    off_book: zero,
    mapping_missing: zero,
    unknown: zero,
  },
  local: {
    aoi: { setId: set.id, versionNumber: 1, geometrySha256: set.geometrySha256, imageSha256: image.sha256 },
    verificationId: verification.id,
    algorithm: 'aoi-half-open-1',
    ignore: { ms: 40, count: 1 },
    outsideAllAois: { ms: 60, count: 2 },
  },
  flags: [],
  quarantineReasons: [],
  ...decided,
};

const conditions = conditionsFor('S-1', 'A');
const hebrew = conditions.find((entry) => entry.type === 'hebrew');
if (hebrew === undefined) throw new Error('fixture');
review.conditionId = hebrew.id;

function study(parts: Partial<StudyDataset> = {}): StudyDataset {
  return datasetOf({
    participants: [child('C-1')],
    sessions: [session('S-1', 'C-1')],
    conditions,
    recordings: [recording('R-1', 'S-1', hebrew?.id ?? null)],
    stimulusEditions: [stimulusEdition('ED-1')],
    referenceImages: [image],
    aoiSets: [set],
    analysisRuns: [run],
    analysisReferenceConfirmations: [confirmation],
    analysisCoordinateVerifications: [verification],
    ...parts,
  });
}

async function currentOf(repository: InMemoryStudyRepository): Promise<StudyDataset> {
  const snapshot = await repository.getSnapshot();
  if (snapshot === null) throw new Error('no dataset');
  return snapshot.dataset;
}

const update = (record: AnalysisSectionReview): WriteOperation => ({
  kind: 'update',
  entity: 'analysisSectionReview',
  record,
  expectedVersion: 1,
});

describe('measurement source rules', () => {
  it('saves a verification before the approval that depends on it, in one batch', async () => {
    const repository = new InMemoryStudyRepository(study({ analysisCoordinateVerifications: [] }));
    const operations = planWriteOperations({
      analysisSectionReviews: [review],
      analysisCoordinateVerifications: [verification],
    });
    expect(operations.map((operation) => operation.kind !== 'archive' && operation.entity)).toEqual([
      'analysisCoordinateVerification',
      'analysisSectionReview',
    ]);
    await repository.save(operations);
    expect((await currentOf(repository)).analysisSectionReviews).toHaveLength(1);
  });

  it('never changes the measurement source of a run', async () => {
    const repository = new InMemoryStudyRepository(study());
    await expect(
      repository.save([
        { kind: 'update', entity: 'analysisRun', record: { ...run, measurementSource: 'pupil_aoi' }, expectedVersion: 1 },
      ]),
    ).rejects.toMatchObject({ reason: 'forbidden' });
  });

  it('refuses an approval of the other source, of an unapproved or changed AOI version, or without an active verification', async () => {
    const create: WriteOperation = { kind: 'create', entity: 'analysisSectionReview', record: review };
    const cases: [string, StudyDataset, WriteOperation][] = [
      ['pupil review', study(), { ...create, record: { ...review, local: null } }],
      ['draft AOI', study({ aoiSets: [{ ...set, status: 'reviewed' }] }), create],
      ['other geometry', study({ aoiSets: [{ ...set, geometrySha256: sha('9') }] }), create],
      ['no verification', study({ analysisCoordinateVerifications: [] }), create],
      [
        'withdrawn verification',
        study({ analysisCoordinateVerifications: [{ ...verification, withdrawnBy: 'RA-01', withdrawnAt: decided.decidedAt }] }),
        create,
      ],
      ['other folder', study({ analysisCoordinateVerifications: [{ ...verification, groupSha256: sha('8') }] }), create],
    ];
    for (const [name, dataset, operation] of cases) {
      await expect(new InMemoryStudyRepository(dataset).save([operation]), name).rejects.toMatchObject({ reason: 'invalid' });
    }
  });

  it('keeps a verification unchanged: it is withdrawn once, and a second active one is refused', async () => {
    const repository = new InMemoryStudyRepository(study());
    const change = (record: AnalysisCoordinateVerification, expectedVersion = 1): WriteOperation => ({
      kind: 'update',
      entity: 'analysisCoordinateVerification',
      record,
      expectedVersion,
    });
    await expect(repository.save([change({ ...verification, imageWidthPx: 65 })])).rejects.toMatchObject({ reason: 'forbidden' });
    const second: WriteOperation = { kind: 'create', entity: 'analysisCoordinateVerification', record: { ...verification, id: 'AP-2' } };
    await expect(repository.save([second])).rejects.toMatchObject({ reason: 'duplicate' });
    const withdrawn = { ...verification, withdrawnBy: 'RA-02', withdrawnAt: '2026-12-22T09:00:00.000Z' };
    await repository.save([change(withdrawn), second]);
    await expect(repository.save([change(withdrawn, 2)])).rejects.toMatchObject({ reason: 'forbidden' });
  });

  it('keeps the previous state of a replaced decision, with its totals and provenance', async () => {
    const repository = new InMemoryStudyRepository(study({ analysisSectionReviews: [review] }));
    const next = { ...review, decision: 'withdrawn' as const, decidedBy: 'RA-02' };
    await repository.save([update(next)]);
    const dataset = await currentOf(repository);
    expect(dataset.analysisSectionReviews).toEqual([next]);
    expect(dataset.analysisReviewHistory).toHaveLength(1);
    expect(at(dataset.analysisReviewHistory, 0)).toMatchObject({
      reviewId: review.id,
      reviewVersion: 1,
      review,
      replacedBy: 'RA-02',
    });
    // שמירה שאינה משנה דבר אינה נרשמת כהחלפה.
    await repository.save([{ ...update(next), expectedVersion: 2 } as WriteOperation]);
    expect((await currentOf(repository)).analysisReviewHistory).toHaveLength(1);
  });
});

describe('backup version 10', () => {
  const exportedAt = new Date('2026-12-22T09:00:00.000Z');
  const full = study({
    analysisSectionReviews: [review],
    analysisReviewHistory: [
      { id: 'H-1', runId: run.id, reviewId: review.id, reviewVersion: 1, review, replacedBy: 'RA-02', replacedAt: decided.decidedAt },
    ],
  });

  it('keeps the measurement source, verifications, local provenance and history', () => {
    const restored = parseBackup(JSON.stringify(createBackup(full, exportedAt)));
    expect(restored).toMatchObject({ ok: true, issues: [] });
    if (!restored.ok) return;
    expect(restored.dataset.analysisRuns).toEqual([run]);
    expect(restored.dataset.analysisCoordinateVerifications).toEqual([verification]);
    expect(restored.dataset.analysisSectionReviews).toEqual([review]);
    expect(restored.dataset.analysisReviewHistory).toEqual(full.analysisReviewHistory);
  });

  it('reads version 9 as pupil_aoi, and refuses version 10 fields in it', () => {
    const v9 = structuredClone(createBackup(full, exportedAt)) as unknown as {
      schemaVersion: number;
      dataset: Record<string, Record<string, unknown>[]>;
    };
    v9.schemaVersion = 9;
    expect(parseBackup(JSON.stringify(v9))).toMatchObject({ ok: false, error: 'invalid_structure' });
    delete v9.dataset.analysisCoordinateVerifications;
    delete v9.dataset.analysisReviewHistory;
    delete v9.dataset.spreadDecisions;
    delete v9.dataset.editionStructures;
    delete v9.dataset.integrityDecisions;
    for (const entry of v9.dataset.analysisRuns ?? []) delete entry.measurementSource;
    v9.dataset.analysisSectionReviews = [];
    const older = parseBackup(JSON.stringify(v9));
    expect(older).toMatchObject({ ok: true });
    expect(older.ok && older.dataset.analysisRuns).toEqual([{ ...run, measurementSource: 'pupil_aoi' }]);
  });

  it('refuses a verification without opposite quadrants, and a local approval without its AOI version', () => {
    const invalid: StudyDataset[] = [
      {
        ...full,
        analysisCoordinateVerifications: [
          { ...verification, knownPoints: { top_left: 'match', top_right: 'match', bottom_left: 'no_points', bottom_right: 'no_points' } },
        ],
      },
      { ...full, analysisCoordinateVerifications: [{ ...verification, checks: ['scale'] }] },
      { ...full, analysisCoordinateVerifications: [{ ...verification, dimensionBasis: 'content' }] },
      { ...full, analysisSectionReviews: [{ ...review, local: review.local && { ...review.local, aoi: null } }] },
      { ...full, analysisSectionReviews: [{ ...review, local: review.local && { ...review.local, verificationId: null } }] },
    ];
    for (const entry of invalid) {
      expect(parseBackup(JSON.stringify(createBackup(entry, exportedAt)))).toMatchObject({ ok: false });
    }
  });

  it('reports a decision whose source differs from its run', () => {
    const issues = validateDataset({ ...full, analysisRuns: [{ ...run, measurementSource: 'pupil_aoi' }] });
    expect(issues).toEqual(expect.arrayContaining([expect.objectContaining({ id: review.id, detail: 'measurementSource' })]));
  });
});
