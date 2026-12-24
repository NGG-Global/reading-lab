import { describe, expect, it } from 'vitest';
import type { GazeSectionReview, StudyDataset } from '../models';
import { assessAnalysis, type ChildAnalysis } from '../services/analysisExports';
import type { SavedSection } from '../services/analysisRuns';
import {
  buildFixationDataset,
  isIncluded,
  mappingStatusOf,
  observationFlags,
  observationKey,
  type FixationObservation,
} from '../services/fixationDataset';
import { reconcileFixations } from '../services/fixationReconciliation';
import { analyzeGazeImport, PUPIL_MEASUREMENT, type GazeAnalysis } from '../services/gazeImport';
import type { CountableSection } from '../services/printAttention';
import { addPupilGroups } from '../services/pupilExport';
import { readRawSamples, recordingStartOf } from '../services/rawEyeTracking';
import { loadFixture } from './eyeTrackingLoad';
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
  type LocalInput,
} from './localFixtures';
import { createSavedRun, openRun } from './localRuns';
import { BASE_NS, confirmed, csvText, enrichmentFolder, NATIVE_ASSIGNMENTS, NS_PER_MS } from './pupilFixtures';

/*
 * מערך התצפיות וההתאמה לסכומים המאושרים (שלב 18E.1). הכול סינתטי; הערכים הצפויים חושבו
 * ביד מהמשכים שב-`localFixtures`.
 */

const FIXTURE = localFixture();
const { dataset: DATASET, child } = FIXTURE;
const HEBREW_IMAGE = at(DATASET.referenceImages.filter((image) => image.id === child.hebrewImageId), 0);
const NO_AOI = ['aoi_fixations', 'aoi_metrics', 'sections'] as const;

async function load(files = localExportFiles(FIXTURE)) {
  const loaded = await localGroups(files);
  return { ...loaded, input: localInput(DATASET, child, loaded) };
}

function build(
  analysis: GazeAnalysis,
  input: LocalInput,
  options: { dataset?: StudyDataset; sections?: readonly CountableSection[]; saved?: readonly SavedSection[] } = {},
) {
  const dataset = options.dataset ?? DATASET;
  const saved = options.saved ?? null;
  const analyses = assessAnalysis(dataset, options.sections ?? analysis.sections, {
    sessionSelections: {},
    cdiScoringVerified: true,
  });
  const observations = buildFixationDataset({
    dataset,
    analysis,
    analyses,
    saved,
    runCode: saved === null ? null : 'LOCAL-1',
    verifications: input.measurement.verifications,
  });
  return { analyses, observations, reconciliation: reconcileFixations(dataset, observations, analyses, saved) };
}

function sum(observations: readonly FixationObservation[], language: string, category: string): number {
  return observations
    .filter((entry) => isIncluded(entry) && entry.context.printedLanguage === language && entry.category === category)
    .reduce((total, entry) => total + (entry.record.durationMs ?? 0), 0);
}

const hebrewOnly = (observations: readonly FixationObservation[]) =>
  observations.filter((entry) => entry.context.printedLanguage === 'hebrew');

describe('fixation observations', () => {
  it('keeps every source row once, in chronological order, with its context and exact times', async () => {
    const { input } = await load();
    const { observations } = build(analyzeLocalApproved(DATASET, input), input);
    expect(observations).toHaveLength(FIXTURE.hebrewRows.length + FIXTURE.englishRows.length);
    expect(new Set(observations.map(observationKey)).size).toBe(observations.length);
    const hebrew = hebrewOnly(observations);
    expect(hebrew.map((entry) => entry.order)).toEqual(hebrew.map((_, index) => index + 1));
    // חותמות גדולות מ-2^53 נשמרות בדיוק.
    expect(hebrew.map((entry) => entry.record.startNs?.toString())).toEqual(FIXTURE.hebrewRows.map((row) => row.start));
    expect(at(hebrew, 0).context).toMatchObject({
      participantCode: '007',
      analysisParticipantId: 'P_007',
      sessionNumber: 1,
      recordingKey: '007-S1-HE-1',
      printedLanguage: 'hebrew',
      conditionType: 'hebrew',
      spreadNumber: 1,
      measurementSource: 'local_aoi',
      algorithm: 'aoi-half-open-1',
      coordinatesVerified: true,
      countedInAnalysis: true,
    });
    expect(at(hebrew, 0).context.sectionCode).toMatch(/^S_[0-9a-f]{12}$/);
  });

  it('explains why each observation is not in the ratio, and never reads missing mapping as looking away', async () => {
    const { input } = await load();
    const { observations } = build(analyzeLocalApproved(DATASET, input), input);
    expect(hebrewOnly(observations).map((entry) => [entry.category, mappingStatusOf(entry), entry.exclusion])).toEqual([
      ['print', 'mapped', null],
      ['illustration', 'mapped', null],
      ['off_book', 'outside_reference', 'outside_reference'],
      ['print', 'mapped', null],
      ['illustration', 'mapped', null],
      ['mapping_missing', 'not_mapped', 'mapping_missing'],
      ['outside_all_aois', 'mapped', 'category_not_counted'],
      ['ignore', 'mapped', 'category_not_counted'],
      ['other_print', 'mapped', 'category_not_counted'],
      ['other_page', 'mapped', 'category_not_counted'],
      ['unknown', 'mapped', 'category_unknown'],
    ]);
  });

  it('marks quarantined rows and unverified coordinates without dropping them', async () => {
    const { input } = await load(
      localExportFiles({
        ...FIXTURE,
        hebrewRows: FIXTURE.hebrewRows.map((row, index) => (index === 3 ? { ...row, fixation: '1' } : row)),
      }),
    );
    const unverified = { ...input, measurement: { ...input.measurement, verifications: {} } };
    const { observations } = build(analyzeLocalApproved(DATASET, unverified), unverified);
    expect(observations).toHaveLength(FIXTURE.hebrewRows.length + FIXTURE.englishRows.length);
    const duplicated = observations.filter((entry) => entry.exclusion === 'quarantined');
    expect(duplicated).toHaveLength(2);
    expect(duplicated.map((entry) => entry.quarantine)).toEqual(['duplicate_fixation_row', 'duplicate_fixation_row']);
    for (const entry of observations) {
      expect(entry.context.coordinatesVerified).toBe(false);
      expect(observationFlags(entry)).toContain('coordinates_not_verified');
      expect(isIncluded(entry)).toBe(false);
    }
  });

  it('keeps the Pupil category as the selected one in a Pupil measurement, with the local one beside it', async () => {
    const { input } = await load(localExportFiles(FIXTURE, { withAoi: true }));
    const settings = canonicalSettings({ pupilLabelAssignments: NATIVE_ASSIGNMENTS });
    const analysis = analyzeGazeImport(DATASET, [], settings, {}, input.pupil, undefined, PUPIL_MEASUREMENT);
    const { observations } = build(analysis, input);
    const outside = at(hebrewOnly(observations), 6);
    expect(outside).toMatchObject({ category: 'other_page', localCategory: 'outside_all_aois' });
    expect(at(hebrewOnly(observations), 0)).toMatchObject({
      category: 'print',
      localCategory: 'print',
      exclusion: 'section_blocked',
    });
    expect(outside.context.algorithm).toBeNull();
  });

  it('gives each section-level reason: pending, rejected and outdated', async () => {
    const { input } = await load();
    const pending = build(analyzeLocal(DATASET, input), input).observations;
    expect(at(pending, 0).exclusion).toBe('section_not_approved');
    const reviews = approveAll(analyzeLocal(DATASET, input));
    const rejected = Object.fromEntries(
      Object.entries(reviews).map(([key, review]): [string, GazeSectionReview] => [key, { ...review, status: 'rejected' }]),
    );
    expect(at(build(analyzeLocal(DATASET, input, rejected), input).observations, 0).exclusion).toBe('section_rejected');
    const next: StudyDataset = {
      ...DATASET,
      aoiSets: [
        ...DATASET.aoiSets.map((set) =>
          set.id === 'AOI-HE-1' ? { ...set, status: 'superseded' as const, supersededBySetId: 'AOI-HE-2' } : set,
        ),
        aoiSet('AOI-HE-2', HEBREW_IMAGE, {
          ...APPROVED,
          versionNumber: 2,
          basedOnSetId: 'AOI-HE-1',
          regions: [rectRegion('R1', 'print', 32, 4, 60, 31, HEBREW_IMAGE)],
          resolutions: [],
        }),
      ],
    };
    const changed = build(analyzeLocal(next, input, reviews), input, { dataset: next });
    const first = at(hebrewOnly(changed.observations), 0);
    expect(first.exclusion).toBe('approval_outdated');
    expect(observationFlags(first)).toContain('approval_outdated');
    expect(changed.reconciliation.status).toBe('reconciled');
  });

  it('identifies the same physical fixation in two enrichments and counts it once at most', async () => {
    const files = localExportFiles(FIXTURE);
    Object.assign(
      files,
      enrichmentFolder('rim_he_again', placedFixations(child.hebrewRef, 'section-he-0002', [['print', 600]]), {
        referenceMarker: null,
        omit: [...NO_AOI],
      }),
      { 'rim_he_again/reference_image.png': HEBREW_PNG },
    );
    const loaded = await load(files);
    const again = at(loaded.groups.filter((group) => group.folder === 'rim_he_again'), 0);
    const input: LocalInput = {
      pupil: { ...loaded.input.pupil, confirmations: { ...loaded.input.pupil.confirmations, [again.id]: confirmed(child.hebrewImageId) } },
      measurement: {
        source: 'local_aoi',
        verifications: { ...loaded.input.measurement.verifications, [again.id]: verificationFor(again, HEBREW_IMAGE) },
      },
    };
    const conflict = build(analyzeLocalApproved(DATASET, input), input);
    const repeated = conflict.observations.filter((entry) => entry.repeated);
    expect(repeated).toHaveLength(2);
    expect(new Set(repeated.map((entry) => entry.exclusion))).toEqual(new Set(['section_conflict']));
    expect(repeated.flatMap(observationFlags)).toContain('section_in_conflict');

    const reviews = approveAll(analyzeLocal(DATASET, input));
    const second = at(repeated.filter((entry) => entry.context.groupId === again.id), 0).context.sectionKey ?? '';
    const resolved = build(
      analyzeLocal(DATASET, input, { ...reviews, [second]: { ...at([reviews[second]], 0), status: 'rejected' } as GazeSectionReview }),
      input,
    );
    expect(resolved.observations.filter((entry) => entry.repeated && isIncluded(entry))).toHaveLength(1);
    expect(resolved.reconciliation.status).toBe('reconciled');
  });

  it('does not add a second copy of the same file', async () => {
    const files = localExportFiles(FIXTURE);
    const copy = Object.fromEntries(Object.entries(files).map(([path, content]) => [`copy_${path}`, content]));
    const { groups } = await localGroups(files);
    const copies = await localGroups({ ...copy, ...files });
    const result = addPupilGroups(groups, new Set(), copies.groups);
    expect(result.groups).toHaveLength(2);
    expect(result.outcomes.every((outcome) => outcome.status === 'duplicate')).toBe(true);
  });
});

describe('reconciliation with the approved totals', () => {
  it('rebuilds the approved durations and ratios from the observations', async () => {
    const { input } = await load();
    const { observations, reconciliation } = build(analyzeLocalApproved(DATASET, input), input);
    expect(sum(observations, 'hebrew', 'print')).toBe(1500);
    expect(sum(observations, 'hebrew', 'illustration')).toBe(8500);
    expect(sum(observations, 'english', 'print')).toBe(800);
    expect(sum(observations, 'english', 'illustration')).toBe(9200);
    expect(reconciliation).toMatchObject({ status: 'reconciled', findings: [], missingSectionCount: 0 });
    const participant = reconciliation.rows.filter((row) => row.level === 'participant');
    expect(participant.map((row) => [row.printedLanguage, row.ratio])).toEqual([
      ['hebrew', { expected: 0.15, actual: 0.15 }],
      ['english', { expected: 0.08, actual: 0.08 }],
    ]);
  });

  it('adds repeated visits to one spread and keeps a zero denominator missing and a zero print measured', async () => {
    const later = BASE_NS + 60_000n * NS_PER_MS;
    const { input } = await load(
      localExportFiles({
        hebrewRows: [
          ...placedFixations(child.hebrewRef, 'section-he-0001', [['print', 1000], ['illustration', 1000]]),
          ...placedFixations(child.hebrewRef, 'section-he-0002', [['print', 500], ['illustration', 7500]], later, 50),
        ],
        englishRows: placedFixations(child.englishRef, 'section-en-0001', [['outside_all_aois', 400], ['off_book', 300]]),
      }),
    );
    const { reconciliation } = build(analyzeLocalApproved(DATASET, input), input);
    expect(reconciliation.status).toBe('reconciled');
    const spreads = reconciliation.rows.filter((row) => row.level === 'spread' && row.printedLanguage === 'hebrew');
    expect(spreads).toHaveLength(1);
    expect(at(spreads, 0).actual).toMatchObject({ printMs: 1500, illustrationMs: 8500, printCount: 2 });
    expect(reconciliation.rows.filter((row) => row.level === 'participant').map((row) => row.ratio?.actual)).toEqual([0.15, null]);

    const zero = await load(
      localExportFiles({ ...FIXTURE, englishRows: placedFixations(child.englishRef, 'section-en-0001', [['illustration', 900]]) }),
    );
    const zeroResult = build(analyzeLocalApproved(DATASET, zero.input), zero.input).reconciliation;
    expect(zeroResult.rows.filter((row) => row.level === 'participant').map((row) => row.ratio)).toContainEqual({ expected: 0, actual: 0 });
  });

  it('reports a blocking finding with its cause, and changes nothing', async () => {
    const { input } = await load();
    const analysis = analyzeLocalApproved(DATASET, input);
    const { observations, analyses } = build(analysis, input);
    const before = JSON.stringify(analyses.map((entry) => entry.pa.hebrew.ratio));
    const printIndex = observations.findIndex((entry) => entry.category === 'print');
    const causes = (rows: readonly FixationObservation[], source: readonly ChildAnalysis[] = analyses) => {
      const result = reconcileFixations(DATASET, rows, source, null);
      expect(result.status).toBe('discrepancy');
      return result.findings.find((row) => row.level === 'section')?.causes;
    };
    expect(causes(observations.filter((_, index) => index !== printIndex))).toEqual(['missing_rows']);
    const first = at(observations, printIndex);
    expect(causes([...observations, { ...first, record: { ...first.record, line: 999 } }])).toEqual(['extra_rows']);
    const longer = { ...first, record: { ...first.record, durationMs: 600.01 } };
    expect(causes(observations.map((entry, index) => (index === printIndex ? longer : entry)))).toEqual(['duration_differs']);
    const twice = { ...first, repeated: true };
    expect(
      causes([...observations.filter((_, index) => index !== printIndex), twice, { ...twice, record: { ...twice.record, line: 999 } }]),
    ).toEqual(['double_counted', 'extra_rows']);
    expect(JSON.stringify(analyses.map((entry) => entry.pa.hebrew.ratio))).toBe(before);
  });

  it('is incomplete, not wrong, when the files of a saved run are not open', async () => {
    const { groups, input } = await load();
    const run = createSavedRun(DATASET, groups, input);
    const opened = openRun(run.dataset, run.runId, groups);
    const full = build(opened.analysis, input, { dataset: run.dataset, sections: opened.sections, saved: opened.saved });
    expect(full.reconciliation.status).toBe('reconciled');
    expect(at(full.observations, 0).context.analysisRunCode).toBe('LOCAL-1');

    const none = openRun(run.dataset, run.runId, []);
    const empty = build(none.analysis, input, { dataset: run.dataset, sections: none.sections, saved: none.saved });
    expect(empty.observations).toEqual([]);
    expect(empty.reconciliation).toMatchObject({ status: 'incomplete', missingSectionCount: 2, findings: [] });
    expect(empty.reconciliation.rows.every((row) => row.actual === null)).toBe(true);
  });

  it('finds the saved verification of the same files for a later visit', async () => {
    const { groups, input } = await load();
    const run = createSavedRun(DATASET, groups, input);
    const opened = openRun(run.dataset, run.runId, groups);
    const without = { ...input, measurement: { ...input.measurement, verifications: {} } };
    const { observations } = build(opened.analysis, without, { dataset: run.dataset, sections: opened.sections, saved: opened.saved });
    expect(observations.every((entry) => entry.context.coordinatesVerified)).toBe(true);
  });
});

describe('a large export', () => {
  it('analyses more rows than a single function call can take as arguments, and still reconciles', async () => {
    const { dataset, input, rows } = await loadFixture(130_000, 5);
    const first = analyzeLocal(dataset, input);
    expect(first.fixations).toHaveLength(rows);
    const result = build(analyzeLocal(dataset, input, approveAll(first)), input, { dataset });
    expect(result.observations).toHaveLength(rows);
    expect(result.reconciliation.status).toBe('reconciled');
  }, 60_000);
});

describe('overlapping regions', () => {
  it('resolves by the approved decision and never counts a fixation twice', async () => {
    const { input } = await load(
      localExportFiles({ ...FIXTURE, hebrewRows: placedFixations(child.hebrewRef, 'section-he-0001', [['other_print', 300], ['print', 100]]) }),
    );
    const { observations } = build(analyzeLocalApproved(DATASET, input), input);
    // R3 בתוך R2: ההכרעה המאושרת היא R3.
    expect(acceptanceRegions(HEBREW_IMAGE).resolutions).toHaveLength(1);
    expect(at(hebrewOnly(observations), 0)).toMatchObject({ category: 'other_print', exclusion: 'category_not_counted' });
    expect(hebrewOnly(observations)).toHaveLength(2);
  });
});

describe('raw recordings', () => {
  const RAW_FIXATIONS = ['section id', 'recording id', 'fixation id', 'start timestamp [ns]', 'end timestamp [ns]', 'duration [ms]', 'fixation x [px]', 'fixation y [px]', 'azimuth [deg]', 'elevation [deg]'];
  const RAW_GAZE = ['section id', 'recording id', 'timestamp [ns]', 'gaze x [px]', 'gaze y [px]', 'worn', 'fixation id', 'blink id', 'azimuth [deg]', 'elevation [deg]'];
  const bytes = (text: string) => new TextEncoder().encode(text);
  const at0 = String(BASE_NS);

  it('reads scene-camera values without converting them, and keeps missing values missing', async () => {
    const gaze = await readRawSamples(
      DATASET,
      bytes(csvText(RAW_GAZE, [
        ['s', child.hebrewRef, at0, '812.25', '603.5', '1.0', '1', '', '0', '0'],
        ['s', child.hebrewRef, String(BASE_NS + 5n), '', '', '', '', '', '', ''],
        ['s', child.hebrewRef, 'not-a-time', '1', '1', '1', '', '', '', ''],
      ])),
      'raw_gaze',
    );
    if (!gaze.ok) throw new Error(gaze.reason);
    expect(gaze.samples).toMatchObject({ count: 2, invalidRowCount: 1, participantCode: '007', recordingKey: '007-S1-HE-1', endNs: null });
    expect([...gaze.samples.startNs]).toEqual([BASE_NS, BASE_NS + 5n]);
    expect([...gaze.samples.sceneX]).toEqual([812.25, Number.NaN]);
    expect(gaze.samples.worn).toEqual([1, null]);
    const fixations = await readRawSamples(
      DATASET,
      bytes(csvText(RAW_FIXATIONS, [['s', child.hebrewRef, '7', at0, String(BASE_NS + 100n * NS_PER_MS), '100', '800', '600', '0', '0']])),
      'raw_fixations',
    );
    if (!fixations.ok) throw new Error(fixations.reason);
    expect(fixations.samples).toMatchObject({ count: 1, fixationIds: ['7'], worn: null });
  });

  it('refuses a mapped file, two recordings in one file and a cancelled reading', async () => {
    const mapped = localExportFiles(FIXTURE)['rim_he/fixations.csv'] as string;
    await expect(readRawSamples(DATASET, bytes(mapped), 'raw_fixations')).resolves.toEqual({ ok: false, reason: 'unrecognized' });
    const row = (ref: string) => ['s', ref, at0, '1', '1', '1', '', '', '', ''];
    const text = csvText(RAW_GAZE, [row(child.hebrewRef), row(child.englishRef)]);
    await expect(readRawSamples(DATASET, bytes(text), 'raw_gaze')).resolves.toEqual({ ok: false, reason: 'several_recordings' });
    const controller = new AbortController();
    controller.abort();
    await expect(readRawSamples(DATASET, bytes(text), 'raw_gaze', { signal: controller.signal })).resolves.toEqual({ ok: false, reason: 'cancelled' });
  });

  it('takes the start of the recording only from a single documented event', () => {
    const headers = ['recording id', 'timestamp [ns]', 'name', 'type'];
    const begin = [child.hebrewRef, at0, 'recording.begin', 'recording'];
    expect(recordingStartOf(bytes(csvText(headers, [begin])))).toEqual({ recordingRef: child.hebrewRef, startNs: BASE_NS });
    expect(recordingStartOf(bytes(csvText(headers, [begin, begin])))).toBeNull();
    expect(recordingStartOf(bytes(csvText(headers, [[child.hebrewRef, at0, 'other', 'recording']])))).toBeNull();
  });
});
