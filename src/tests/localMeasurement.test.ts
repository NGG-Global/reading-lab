import { describe, expect, it } from 'vitest';
import type { AoiSet, StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories/applyChanges';
import { InMemoryStudyRepository } from '../repositories/InMemoryStudyRepository';
import { assessAnalysis, buildAnalysisExportTables, toExportFile } from '../services/analysisExports';
import {
  buildRunCreation,
  countableSavedSections,
  createRunOverrides,
  findStaleOverrides,
  persistedReviewLookup,
  planRunSave,
  recordReviewBase,
  recordVerificationChange,
  resolveRunState,
  resolveSavedSections,
  runRecordsOf,
  type RunOverrides,
} from '../services/analysisRuns';
import { createBackup, parseBackup } from '../services/backup';
import { analyzeGazeImport, listQuarantinedFixations, PUPIL_MEASUREMENT } from '../services/gazeImport';
import { classifierOf, classifyLocally } from '../services/localMeasurement';
import type { PupilExportGroup } from '../services/pupilExport';
import { encodeRgbPng } from '../services/syntheticImages';
import { planWriteOperations } from '../services/writePlan';
import { aoiSet, at, rectRegion } from './fixtures';
import { canonicalSettings } from './gazeFixtures';
import {
  acceptanceRegions,
  analyzeLocal,
  analyzeLocalApproved,
  APPROVED,
  approveAll,
  HEBREW_PNG,
  localExportFiles,
  localFixture,
  localGroups,
  localInput,
  placedFixations,
  verificationFor,
  versionsOf,
  type LocalInput,
} from './localFixtures';
import { BASE_NS, confirmed, csvText, enrichmentFolder, NATIVE_ASSIGNMENTS, NS_PER_MS } from './pupilFixtures';

/*
 * מדידה מקומית כמקור ראשי (שלב 18B): סיווג, הסגר, חסמים, סכומים, תוקף אישורים וריצה
 * שמורה. הכול סינתטי, והערכים הצפויים חושבו ביד מהקואורדינטות ומהמשכים שב-`localFixtures`.
 */

const NOW = new Date('2026-12-22T10:00:00.000Z');
const CTX = { researcherCode: 'RA-01', now: NOW };
const FIXTURE = localFixture();
const { dataset: DATASET, child } = FIXTURE;
const imageOf = (dataset: StudyDataset, id: string) => at(dataset.referenceImages.filter((image) => image.id === id), 0);
const HEBREW_IMAGE = imageOf(DATASET, child.hebrewImageId);

async function load(files = localExportFiles(FIXTURE), dataset = DATASET) {
  const loaded = await localGroups(files);
  return { ...loaded, input: localInput(dataset, child, loaded) };
}

function sectionOf(analysis: ReturnType<typeof analyzeLocal>, language: 'hebrew' | 'english') {
  return at(analysis.sections.filter((section) => section.printedLanguage === language), 0);
}

function withVerifications(input: LocalInput, verifications: LocalInput['measurement']['verifications']): LocalInput {
  return { ...input, measurement: { ...input.measurement, verifications } };
}

/** מחליף את גרסת ה-AOI המאושרת של התמונה העברית בגרסה 2, כפי שאישור חדש עושה. */
function supersede(dataset: StudyDataset, regions: AoiSet['regions']): StudyDataset {
  return {
    ...dataset,
    aoiSets: [
      ...dataset.aoiSets.map((set) =>
        set.id === 'AOI-HE-1' ? { ...set, status: 'superseded' as const, supersededBySetId: 'AOI-HE-2' } : set,
      ),
      aoiSet('AOI-HE-2', HEBREW_IMAGE, { ...APPROVED, versionNumber: 2, basedOnSetId: 'AOI-HE-1', regions, resolutions: [] }),
    ],
  };
}

describe('local classification without Pupil AOI files', () => {
  it('classifies every fixation from its coordinates and counts the acceptance values', async () => {
    const { input } = await load();
    const analysis = analyzeLocalApproved(DATASET, input);
    const hebrew = sectionOf(analysis, 'hebrew');
    expect(hebrew).toMatchObject({ counted: true, conflicts: [], blockers: [], quarantinedRowCount: 0, measurementSource: 'local_aoi' });
    expect(hebrew.totals).toEqual({
      print: { count: 2, ms: 1500 },
      illustration: { count: 2, ms: 8500 },
      other_print: { count: 1, ms: 30 },
      other_page: { count: 1, ms: 20 },
      off_book: { count: 1, ms: 250 },
      mapping_missing: { count: 1, ms: 120 },
      unknown: { count: 1, ms: 10 },
    });
    expect(hebrew.local).toMatchObject({
      aoi: { setId: 'AOI-HE-1', versionNumber: 1 },
      ignore: { count: 1, ms: 40 },
      outsideAllAois: { count: 1, ms: 70 },
    });
    expect(hebrew.localDetail?.unknownReasons).toEqual({ outside_image: 1 });
    // כל קיבוע נספר פעם אחת בדיוק.
    const counted = Object.values(hebrew.totals).reduce((sum, total) => sum + total.count, 0);
    expect(counted + 2).toBe(hebrew.rowCount);

    const [result] = assessAnalysis(DATASET, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true });
    expect(result?.pa).toMatchObject({ hebrew: { ratio: 0.15 }, english: { ratio: 0.08 }, paMean: 0.115, paDifference: 0.07 });
    expect(result?.h1.eligible).toBe(true);
    expect(result?.h2.eligible).toBe(true);
  });

  it('gives the same totals with sections.csv and with Pupil AOI files, and never reads their labels', async () => {
    const plain = analyzeLocalApproved(DATASET, (await load()).input);
    for (const files of [
      localExportFiles(FIXTURE, { withSections: true }),
      localExportFiles(FIXTURE, { withAoi: true, withSections: true }),
    ]) {
      const other = analyzeLocalApproved(DATASET, (await load(files)).input);
      expect(other.sections.map((section) => [section.counted, section.totals, section.quarantinedRowCount])).toEqual(
        plain.sections.map((section) => [section.counted, section.totals, section.quarantinedRowCount]),
      );
    }
  });

  it('keeps the Pupil assignment of every fixation beside the local one', async () => {
    const { input } = await load(localExportFiles(FIXTURE, { withAoi: true }));
    const settings = canonicalSettings({ pupilLabelAssignments: NATIVE_ASSIGNMENTS });
    const local = analyzeGazeImport(DATASET, [], settings, {}, input.pupil, undefined, input.measurement);
    const pupil = analyzeGazeImport(DATASET, [], settings, {}, input.pupil);
    expect(local.fixations).toEqual(pupil.fixations);
    expect(local.fixations.filter((record) => record.category === 'print')).toHaveLength(3);
  });

  it('is not invalidated by problems in the Pupil labels, which still quarantine under the Pupil source', async () => {
    const files = localExportFiles(FIXTURE, { withAoi: true });
    // שורת AOI יתומה, ותוויות שלא שויכו.
    files['rim_he/aoi_fixations.csv'] = csvText(
      ['label id', 'aoi label', 'section id', 'recording id', 'fixation id', 'fixation duration [ms]'],
      [
        ['synthetic-label-x', 'Text', 'section-he-0001', child.hebrewRef, '1', '999'],
        ['synthetic-label-x', 'Text', 'section-he-0001', child.hebrewRef, '777', '10'],
      ],
    );
    const { input } = await load(files);
    const local = sectionOf(analyzeLocalApproved(DATASET, input), 'hebrew');
    expect(local).toMatchObject({ counted: true, quarantineReasons: [], conflicts: [] });
    expect(local.totals.print.ms).toBe(1500);
    const pupil = sectionOf(analyzeGazeImport(DATASET, [], canonicalSettings(), {}, input.pupil), 'hebrew');
    expect(pupil.conflicts).toContain('unverified_join');
    expect(pupil.quarantinedRowCount).toBeGreaterThan(0);
  });

  it('treats an unresolved overlap and an unusable coordinate as unknown, never as a category', async () => {
    const { input } = await load();
    const record = at(analyzeLocal(DATASET, input).fixations.filter((entry) => entry.referencePoint?.x === '45'), 0);
    const unresolved = classifierOf(
      aoiSet('AOI-X', HEBREW_IMAGE, {
        regions: [
          rectRegion('R1', 'print', 32, 4, 60, 30, HEBREW_IMAGE),
          rectRegion('R2', 'illustration', 40, 4, 60, 30, HEBREW_IMAGE),
        ],
      }),
    );
    expect(classifyLocally(record, unresolved)).toMatchObject({ category: 'unknown', unknownReason: 'unresolved_overlap' });
    const classifier = classifierOf(at(DATASET.aoiSets, 0));
    expect(classifyLocally({ ...record, referencePoint: { x: '4x', y: '20' } }, classifier)).toMatchObject({
      category: 'unknown',
      unknownReason: 'invalid_coordinates',
    });
    expect(classifyLocally(record, null)).toMatchObject({ category: 'unknown', unknownReason: 'not_classified' });
  });
});

describe('conditions for a local measurement', () => {
  it('counts nothing before the coordinates of the folder were verified', async () => {
    const { input } = await load();
    const analysis = analyzeLocalApproved(DATASET, withVerifications(input, {}));
    for (const section of analysis.sections) {
      expect(section.blockers).toEqual(['coordinates_not_verified']);
      expect(section.counted).toBe(false);
    }
  });

  it('does not accept a verification of another image, another export or incomplete points', async () => {
    const { input, hebrew, english } = await load();
    const good = verificationFor(hebrew, HEBREW_IMAGE);
    for (const bad of [
      { ...good, referenceImageId: child.englishImageId },
      { ...good, exportImageSha256: english.referenceImage?.sha256 ?? '' },
      { ...good, imageWidthPx: 128 },
      { ...good, knownPoints: { ...good.knownPoints, bottom_right: 'no_points' as const } },
    ]) {
      const analysis = analyzeLocal(DATASET, withVerifications(input, { [hebrew.id]: bad }));
      expect(sectionOf(analysis, 'hebrew').blockers).toEqual(['coordinates_not_verified']);
    }
  });

  it('refuses scene-camera and gaze-less coordinates, a missing export image and another image size', async () => {
    const scene = localExportFiles(FIXTURE);
    // מבנה Marker Mapper: קואורדינטות מנורמלות של משטח ולא פיקסלים של תמונת הייחוס.
    scene['rim_he/fixations.csv'] = String(scene['rim_he/fixations.csv'])
      .replace('fixation detected in reference image', 'fixation detected on surface')
      .replace('fixation x [px]', 'fixation x [normalized]')
      .replace('fixation y [px]', 'fixation y [normalized]');
    const missing = localExportFiles(FIXTURE);
    delete missing['rim_he/reference_image.png'];
    const resized = localExportFiles(FIXTURE);
    resized['rim_he/reference_image.png'] = encodeRgbPng(128, 80, new Uint8Array(128 * 80 * 3));
    for (const [files, blocker] of [
      [scene, 'mapper_without_image_coordinates'],
      [missing, 'export_image_missing'],
      [resized, 'dimensions_mismatch'],
    ] as const) {
      const section = sectionOf(analyzeLocalApproved(DATASET, (await load(files)).input), 'hebrew');
      expect(section.blockers).toContain(blocker);
      expect(section.counted).toBe(false);
      expect(section.totals.print.count).toBe(0);
    }
  });

  it('needs an approved, intact AOI version of the confirmed image', async () => {
    const { input } = await load();
    const without = { ...DATASET, aoiSets: DATASET.aoiSets.filter((set) => set.id !== 'AOI-HE-1') };
    expect(sectionOf(analyzeLocal(without, input), 'hebrew').blockers).toEqual(['no_approved_aoi']);
    const draft = { ...DATASET, aoiSets: DATASET.aoiSets.map((set) => ({ ...set, status: 'reviewed' as const })) };
    expect(sectionOf(analyzeLocal(draft, input), 'hebrew').blockers).toEqual(['no_approved_aoi']);
    const damaged = { ...DATASET, aoiSets: DATASET.aoiSets.map((set) => ({ ...set, geometrySha256: 'a'.repeat(64) })) };
    expect(sectionOf(analyzeLocal(damaged, input), 'hebrew').blockers).toEqual(['aoi_integrity_failed']);
  });

  it('does not count a folder confirmed for the wrong reference image', async () => {
    const { input, hebrew } = await load();
    const wrong: LocalInput = {
      ...input,
      pupil: { ...input.pupil, confirmations: { ...input.pupil.confirmations, [hebrew.id]: confirmed(child.englishImageId, 'manual') } },
    };
    const section = sectionOf(analyzeLocalApproved(DATASET, wrong), 'hebrew');
    expect(section.blockers).toContain('coordinates_not_verified');
    expect(section.blockers).toContain('reference_image_not_matching');
    expect(section.counted).toBe(false);
  });
});

describe('fixations are never counted twice', () => {
  it('quarantines a repeated fixation identifier in full', async () => {
    const files = localExportFiles({
      ...FIXTURE,
      hebrewRows: FIXTURE.hebrewRows.map((row, index) => (index === 3 ? { ...row, fixation: '1' } : row)),
    });
    const analysis = analyzeLocalApproved(DATASET, (await load(files)).input);
    const section = sectionOf(analysis, 'hebrew');
    expect(section.totals.print).toEqual({ count: 0, ms: 0 });
    expect(section.quarantinedRowCount).toBe(2);
    expect(section.quarantineReasons).toEqual(['duplicate_fixation_row']);
    expect(listQuarantinedFixations(analysis)).toHaveLength(2);
  });

  it('quarantines two enrichments that map the same gaze, even without any Pupil label', async () => {
    const files = localExportFiles(FIXTURE);
    Object.assign(
      files,
      enrichmentFolder('rim_he_again', placedFixations(child.hebrewRef, 'section-he-0002', [['print', 700]], BASE_NS, 1), {
        referenceMarker: null,
        omit: ['aoi_fixations', 'aoi_metrics', 'sections'],
      }),
      { 'rim_he_again/reference_image.png': HEBREW_PNG },
    );
    const loaded = await load(files);
    const again = at(loaded.groups.filter((group: PupilExportGroup) => group.folder === 'rim_he_again'), 0);
    const input: LocalInput = {
      pupil: { ...loaded.input.pupil, confirmations: { ...loaded.input.pupil.confirmations, [again.id]: confirmed(child.hebrewImageId) } },
      measurement: {
        source: 'local_aoi',
        verifications: { ...loaded.input.measurement.verifications, [again.id]: verificationFor(again, HEBREW_IMAGE) },
      },
    };
    const analysis = analyzeLocalApproved(DATASET, input);
    const hebrew = analysis.sections.filter((section) => section.printedLanguage === 'hebrew');
    expect(hebrew).toHaveLength(2);
    for (const section of hebrew) expect(section).toMatchObject({ counted: false, conflicts: ['overlapping_sections'] });
    // דחיית אחת מהן פותרת את ההתנגשות.
    const reviews = approveAll(analyzeLocal(DATASET, input));
    const second = at(hebrew.filter((section) => section.groupId === again.id), 0);
    const review = reviews[second.key];
    if (review === undefined) throw new Error('no review');
    const resolved = analyzeLocal(DATASET, input, { ...reviews, [second.key]: { ...review, status: 'rejected' } });
    expect(resolved.sections.filter((section) => section.counted && section.printedLanguage === 'hebrew')).toHaveLength(1);
  });

  it('adds two sections of one recording before the ratio, and keeps an empty denominator missing', async () => {
    const start = BASE_NS + 60_000n * NS_PER_MS;
    const files = localExportFiles({
      hebrewRows: [
        ...placedFixations(child.hebrewRef, 'section-he-0001', [['print', 1000], ['illustration', 1000]]),
        ...placedFixations(child.hebrewRef, 'section-he-0002', [['print', 500], ['illustration', 7500]], start, 50),
      ],
      englishRows: placedFixations(child.englishRef, 'section-en-0001', [['outside_all_aois', 400], ['off_book', 300]]),
    });
    const analysis = analyzeLocalApproved(DATASET, (await load(files)).input);
    const [result] = assessAnalysis(DATASET, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true });
    expect(result?.pa.hebrew.ratio).toBe(0.15);
    expect(result?.pa.english).toMatchObject({ ratio: null, status: 'zero_denominator' });
    expect(result?.pa.paMean).toBeNull();
  });

  it('keeps zero print with illustration as a measured zero', async () => {
    const files = localExportFiles({ ...FIXTURE, englishRows: placedFixations(child.englishRef, 'section-en-0001', [['illustration', 900]]) });
    const analysis = analyzeLocalApproved(DATASET, (await load(files)).input);
    const [result] = assessAnalysis(DATASET, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true });
    expect(result?.pa.english.ratio).toBe(0);
  });
});

describe('approvals and their invalidation', () => {
  it('never carries an approval from one measurement source to the other', async () => {
    const { input } = await load();
    const reviews = approveAll(analyzeLocal(DATASET, input));
    const pupil = analyzeGazeImport(DATASET, [], canonicalSettings(), reviews, input.pupil, undefined, PUPIL_MEASUREMENT);
    for (const section of pupil.sections) expect(section).toMatchObject({ approvalOutdated: true, counted: false });
  });

  it('outdates only the sections of an image whose approved AOI version changed', async () => {
    const { input } = await load();
    const reviews = approveAll(analyzeLocal(DATASET, input));
    const next = supersede(DATASET, [rectRegion('R1', 'print', 32, 4, 60, 31, HEBREW_IMAGE)]);
    const analysis = analyzeLocal(next, input, reviews);
    expect(sectionOf(analysis, 'hebrew')).toMatchObject({ approvalOutdated: true, counted: false });
    expect(sectionOf(analysis, 'english')).toMatchObject({ approvalOutdated: false, counted: true });
  });
});

/* ---------- ריצה שמורה ---------- */

async function savedLocalRun() {
  const loaded = await load();
  const creation = buildRunCreation(
    DATASET,
    'LOCAL-1',
    {
      measurementSource: 'local_aoi',
      settings: canonicalSettings(),
      confirmations: loaded.input.pupil.confirmations,
      verifications: loaded.input.measurement.verifications,
      sessionSelections: {},
      cdiScoringVerified: true,
      groups: loaded.groups,
    },
    CTX,
  );
  const runId = at(creation.analysisRuns ?? [], 0).id;
  const created = applyDatasetChanges(DATASET, creation);
  const first = openRun(created, runId, loaded.groups);
  const localReviews = approveAll(first.analysis);
  const plan = saveRun(created, runId, loaded.groups, localReviews);
  return { ...loaded, creation, runId, created, plan, dataset: applyDatasetChanges(created, plan.changes) };
}

function recordsOf(dataset: StudyDataset, runId: string) {
  const records = runRecordsOf(dataset, runId);
  if (records === null) throw new Error('no run');
  return records;
}

function openRun(
  dataset: StudyDataset,
  runId: string,
  groups: readonly PupilExportGroup[],
  overrides: RunOverrides = createRunOverrides(),
  localReviews: ReturnType<typeof approveAll> = {},
) {
  const records = recordsOf(dataset, runId);
  const effective = resolveRunState(records, overrides, [], groups);
  const analysis = analyzeGazeImport(
    dataset,
    [],
    effective.settings,
    localReviews,
    { groups, confirmations: effective.confirmations },
    persistedReviewLookup(dataset, records),
    { source: records.run.measurementSource, verifications: effective.verifications },
  );
  const saved = resolveSavedSections(dataset, records, analysis, localReviews);
  const sections = countableSavedSections(saved);
  const options = { sessionSelections: effective.sessionSelections, cdiScoringVerified: effective.cdiScoringVerified };
  const analyses = assessAnalysis(dataset, sections, options);
  return { records, effective, analysis, saved, sections, analyses, tables: buildAnalysisExportTables(dataset, analyses, options, sections) };
}

function saveRun(
  dataset: StudyDataset,
  runId: string,
  groups: readonly PupilExportGroup[],
  localReviews: ReturnType<typeof approveAll>,
  overrides: RunOverrides = createRunOverrides(),
) {
  const { records, effective, analysis } = openRun(dataset, runId, groups, overrides, localReviews);
  return planRunSave({
    dataset,
    records,
    versions: versionsOf(dataset),
    overrides,
    localReviews,
    effective,
    analysis,
    files: [],
    groups,
    ...CTX,
  });
}

describe('a saved local run', () => {
  it('stores the source, the AOI version, the verification and the totals, and no rows or labels', async () => {
    const { creation, plan, hebrew } = await savedLocalRun();
    expect(at(creation.analysisRuns ?? [], 0).measurementSource).toBe('local_aoi');
    expect(creation.analysisCoordinateVerifications).toHaveLength(2);
    expect(at(creation.analysisCoordinateVerifications ?? [], 0)).toMatchObject({ decidedBy: 'RA-01', withdrawnBy: null });
    expect(plan.blocked).toEqual([]);
    expect(plan.changes.analysisAoiVersions).toBeUndefined();
    const review = at((plan.changes.analysisSectionReviews ?? []).filter((entry) => entry.groupSha256 === hebrew.id), 0);
    expect(review).toMatchObject({
      decision: 'approved',
      aoiVersionId: null,
      labelSha256s: [],
      local: {
        aoi: { setId: 'AOI-HE-1', versionNumber: 1, imageSha256: HEBREW_IMAGE.sha256 },
        algorithm: 'aoi-half-open-1',
        ignore: { ms: 40, count: 1 },
        outsideAllAois: { ms: 70, count: 1 },
      },
    });
    expect(review.local?.verificationId).toMatch(/-AP-\d+$/);
    const text = JSON.stringify([creation, plan.changes]);
    expect(text).not.toContain('980.0');
    expect(text).not.toContain(child.hebrewRef);
    expect(text).not.toContain('section-he-0001');
  });

  it('is accepted by the repository with the rules of the database', async () => {
    const { creation, plan } = await savedLocalRun();
    const repository = new InMemoryStudyRepository(DATASET);
    // שמירה שמפרה כלל נדחית בשגיאה.
    await expect(repository.save(planWriteOperations(creation))).resolves.toBeDefined();
    await expect(repository.save(planWriteOperations(plan.changes))).resolves.toBeDefined();
  });

  it('survives a backup and reload, and reproduces the same files with and without the export', async () => {
    const { dataset, runId, groups } = await savedLocalRun();
    const parsed = parseBackup(JSON.stringify(createBackup(dataset, NOW)));
    if (!parsed.ok) throw new Error('backup rejected');
    const reloaded = parsed.dataset;
    const verified = openRun(reloaded, runId, groups);
    const stored = openRun(reloaded, runId, []);
    expect(verified.saved.map((entry) => entry.status)).toEqual(['verified', 'verified']);
    expect(stored.saved.map((entry) => entry.status)).toEqual(['stored', 'stored']);
    expect(stored.tables.map((table) => toExportFile(table).content)).toEqual(verified.tables.map((table) => toExportFile(table).content));
    expect(at(stored.analyses, 0).pa).toMatchObject({ hebrew: { ratio: 0.15 }, english: { ratio: 0.08 }, paMean: 0.115, paDifference: 0.07 });
  });

  it('outdates the saved approval of an image with a new AOI version, with and without the files', async () => {
    const { dataset, runId, groups } = await savedLocalRun();
    const next = supersede(dataset, acceptanceRegions(HEBREW_IMAGE).regions.slice(0, 2));
    for (const selected of [groups, []]) {
      const opened = openRun(next, runId, selected);
      const savedOf = (imageId: string) =>
        at(opened.saved.filter((entry) => entry.review.referenceImageId === imageId), 0);
      expect(savedOf(child.hebrewImageId).status).toBe('outdated');
      expect(savedOf(child.hebrewImageId).countable).toBeNull();
      expect(savedOf(child.hebrewImageId).outdatedParts).toContain('configuration');
      expect(savedOf(child.englishImageId).countable).not.toBeNull();
      expect(at(opened.analyses, 0).pa.hebrew.ratio).toBeNull();
    }
    // אישור חוזר על הגרסה החדשה מעדכן את אותה רשומה; ההחלטה הקודמת נשמרת בהיסטוריה.
    const reopened = openRun(next, runId, groups);
    const hebrewKey = sectionOf(reopened.analysis, 'hebrew').key;
    const again = approveAll(reopened.analysis);
    const chosen = again[hebrewKey];
    if (chosen === undefined) throw new Error('no review');
    const savedId = at(reopened.saved.filter((entry) => entry.loaded?.key === hebrewKey), 0).review.id;
    const overrides = recordReviewBase(createRunOverrides(), hebrewKey, savedId, versionsOf(next));
    const plan = saveRun(next, runId, groups, { [hebrewKey]: chosen }, overrides);
    const repository = new InMemoryStudyRepository(next);
    await repository.save(planWriteOperations(plan.changes));
    const snapshot = await repository.getSnapshot();
    const history = snapshot?.dataset.analysisReviewHistory ?? [];
    expect(history).toHaveLength(1);
    expect(at(history, 0).review.local?.aoi?.setId).toBe('AOI-HE-1');
    expect(at(history, 0).review.totals.print).toEqual({ ms: 1500, count: 2 });
  });

  it('outdates the saved approvals of a folder whose verification was withdrawn', async () => {
    const { dataset, runId, groups, hebrew } = await savedLocalRun();
    const records = recordsOf(dataset, runId);
    const overrides = recordVerificationChange(createRunOverrides(), hebrew.id, null, records, versionsOf(dataset));
    const plan = saveRun(dataset, runId, groups, {}, overrides);
    expect(plan.counts.verifications).toBe(1);
    expect(at(plan.changes.analysisCoordinateVerifications ?? [], 0)).toMatchObject({ withdrawnBy: 'RA-01' });
    const repository = new InMemoryStudyRepository(dataset);
    await expect(repository.save(planWriteOperations(plan.changes))).resolves.toBeDefined();
    const next = applyDatasetChanges(dataset, plan.changes);
    for (const selected of [groups, []]) {
      const opened = openRun(next, runId, selected);
      const hebrewSection = at(opened.saved.filter((entry) => entry.review.groupSha256 === hebrew.id), 0);
      expect(hebrewSection.countable).toBeNull();
      expect(opened.sections).toHaveLength(1);
    }
    // אימות חדש של אותו פירוש מחזיר את התוקף, בלי לשנות את ההחלטה.
    const renewed = recordVerificationChange(createRunOverrides(), hebrew.id, verificationFor(hebrew, HEBREW_IMAGE), recordsOf(next, runId), versionsOf(next));
    const again = applyDatasetChanges(next, saveRun(next, runId, groups, {}, renewed).changes);
    expect(again.analysisCoordinateVerifications.filter((entry) => entry.groupSha256 === hebrew.id)).toHaveLength(2);
    expect(openRun(again, runId, []).sections).toHaveLength(2);
  });

  it('marks a verification as stale after another researcher replaced it first', async () => {
    const { dataset, runId, groups, hebrew } = await savedLocalRun();
    const records = recordsOf(dataset, runId);
    const mine = recordVerificationChange(createRunOverrides(), hebrew.id, null, records, versionsOf(dataset));
    const theirs = recordVerificationChange(createRunOverrides(), hebrew.id, verificationFor(hebrew, HEBREW_IMAGE), records, versionsOf(dataset));
    const next = applyDatasetChanges(dataset, saveRun(dataset, runId, groups, {}, theirs).changes);
    expect(findStaleOverrides(recordsOf(next, runId), mine, versionsOf(next))).toBe(true);
    expect(findStaleOverrides(records, mine, versionsOf(dataset))).toBe(false);
  });
});
