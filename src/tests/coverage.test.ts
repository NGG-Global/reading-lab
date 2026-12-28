import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { buildCoverage, participatingRows, sumMetrics } from '../services/coverage';
import { analyzeGazeImport } from '../services/gazeImport';
import { replacedGroupShas } from '../services/researchFiles';
import { markReplacedSources } from '../services/pupilStorage';
import {
  approvedLocally,
  assessCoverage,
  decision,
  loadStudy,
  localMeasurement,
  measurementOf,
  rowOf,
  savedStudy,
  snapshotOf,
  storedEnrichment,
  storedFile,
  study8775,
} from './coverageFixtures';
import { at, present, recording, spreadSegment } from './fixtures';
import { analyzeLocal, analyzeLocalApproved, approveAll, localInput, localExportFiles, localGroups, placedFixations } from './localFixtures';
import { canonicalSettings, gazeDataset } from './gazeFixtures';
import { BASE_NS } from './pupilFixtures';

const plain = (dataset: StudyDataset, snapshot = snapshotOf()) => buildCoverage({ dataset, measurement: null, snapshot, registry: 'ready' });
const editionOf = (dataset: StudyDataset, imageId: string) => present(dataset.referenceImages.find((image) => image.id === imageId)).editionId;

describe('expected and presented spreads', () => {
  it('builds one row per child, session and printed language, with the spreads of that edition only', () => {
    const { dataset, child } = study8775();
    const longer = {
      ...dataset,
      referenceImages: dataset.referenceImages.filter((image) => image.id !== `${editionOf(dataset, child.englishImageId)}-IMG-2`),
    };
    const model = plain(longer);
    expect(model.rows.map((row) => [row.child.code, row.language, row.cells.length])).toEqual([
      ['8775', 'hebrew', 2],
      ['8775', 'english', 1],
    ]);
    expect(rowOf(model, 'hebrew').recordings.map((entry) => entry.id)).toEqual(['R-8775-HE', 'R-8775-HE2']);
  });

  it('never reads a missing enrichment as a spread that was not shown', () => {
    const { dataset } = study8775();
    const row = rowOf(plain(dataset), 'hebrew');
    expect(row.cells.map((cell) => cell.status)).toEqual(['presentation_unknown', 'presentation_unknown']);
    expect(row.metrics).toMatchObject({ presented: 0, notPresented: 0, unknown: 2, approved: { numerator: 0, denominator: 0 } });
  });

  it('takes presentation from the timeline or an explicit decision, and keeps two visits as two visits', () => {
    const { dataset, child } = study8775();
    const edition = editionOf(dataset, child.hebrewImageId);
    const documented = {
      ...dataset,
      spreadSegments: [
        spreadSegment('SS-1', 'R-8775-HE', child.hebrewImageId, 0, 1000),
        spreadSegment('SS-2', 'R-8775-HE', child.hebrewImageId, 5000, 6000),
      ],
      spreadDecisions: [decision(child.hebrew.id, edition, 2, { decision: 'not_presented', reason: 'reading_ended_early' })],
    };
    const row = rowOf(plain(documented), 'hebrew');
    const [first, second] = row.cells;
    expect(first).toMatchObject({ status: 'missing_enrichment', presentation: 'presented', presentationBasis: 'timeline' });
    expect(first?.units).toHaveLength(1);
    expect(first?.units[0]?.visits).toHaveLength(2);
    expect(second).toMatchObject({ status: 'not_presented', presentationBasis: 'decision' });
    expect(row.metrics).toMatchObject({
      presentation: { numerator: 2, denominator: 2 },
      enrichment: { numerator: 0, denominator: 1 },
      notPresented: 1,
      unknown: 0,
    });
  });

  it('returns a withdrawn decision to unknown and keeps its revision for the next save', () => {
    const { dataset, child } = study8775();
    const edition = editionOf(dataset, child.hebrewImageId);
    const withdrawn = {
      ...dataset,
      spreadDecisions: [
        decision(child.hebrew.id, edition, 1),
        decision(child.hebrew.id, edition, 1, { revision: 2, decision: 'withdrawn' }),
      ],
    };
    expect(rowOf(plain(withdrawn), 'hebrew').cells[0]).toMatchObject({ status: 'presentation_unknown', decision: null, decisionRevision: 2 });
  });

  it('reports a condition that was documented as not shown, and a contradiction with a marked spread', () => {
    const { dataset, child } = study8775();
    const notShown = {
      ...dataset,
      conditions: dataset.conditions.map((entry) => (entry.id === child.hebrew.id ? { ...entry, spreadsPresented: 0 } : entry)),
    };
    expect(rowOf(plain(notShown), 'hebrew').cells.map((cell) => cell.status)).toEqual(['not_presented', 'not_presented']);
    const marked = { ...notShown, spreadSegments: [spreadSegment('SS-1', 'R-8775-HE', child.hebrewImageId, 0, 1000)] };
    const [first] = rowOf(plain(marked), 'hebrew').cells;
    expect(first?.status).toBe('conflict');
    expect(first?.findings).toContain('data_despite_not_presented');
  });

  it('shows a missing recording, a missing edition and an unknown book instead of inventing spreads', () => {
    const { dataset, child } = study8775();
    const noRecordings = { ...dataset, recordings: dataset.recordings.filter((entry) => entry.conditionId !== child.english.id) };
    expect(rowOf(plain(noRecordings), 'english').cells.every((cell) => cell.status === 'missing_recording')).toBe(true);

    const noEdition = { ...dataset, stimulusEditions: dataset.stimulusEditions.filter((entry) => entry.printedLanguage !== 'english') };
    expect(rowOf(plain(noEdition), 'english')).toMatchObject({ edition: null, cells: [], issues: ['edition_missing'] });

    const unknownBook = {
      ...dataset,
      sessions: dataset.sessions.map((entry) => ({ ...entry, assignedOrder: null })),
      conditions: dataset.conditions.map((entry) => ({ ...entry, storyId: null })),
      recordings: dataset.recordings.map((entry) => ({ ...entry, classificationStatus: 'pending' as const, observedStoryId: null, observedPrintedLanguage: null })),
    };
    expect(rowOf(plain(unknownBook), 'hebrew')).toMatchObject({ bookBasis: 'unknown', issues: ['book_unknown'], cells: [] });
  });

  it('does not choose between two editions of the same book without evidence', () => {
    const { dataset, child } = study8775();
    const edition = present(dataset.stimulusEditions.find((entry) => entry.id === editionOf(dataset, child.hebrewImageId)));
    const twin = { ...edition, id: 'ED-TWIN', editionCode: 'TWIN' };
    const image = present(dataset.referenceImages.find((entry) => entry.id === child.hebrewImageId));
    const twoEditions = {
      ...dataset,
      stimulusEditions: [...dataset.stimulusEditions, twin],
      referenceImages: [...dataset.referenceImages, { ...image, id: 'TWIN-1', editionId: 'ED-TWIN', sha256: 'f'.repeat(64) }],
    };
    expect(rowOf(plain(twoEditions), 'hebrew')).toMatchObject({ edition: null, issues: ['edition_ambiguous'] });
    const marked = { ...twoEditions, spreadSegments: [spreadSegment('SS-1', 'R-8775-HE', 'TWIN-1', 0, 1000)] };
    expect(rowOf(plain(marked), 'hebrew').edition?.id).toBe('ED-TWIN');
  });

  it('keeps a withdrawn child out of the totals', () => {
    const { dataset } = study8775();
    const withdrawn = { ...dataset, participants: dataset.participants.map((entry) => ({ ...entry, status: 'withdrawn' as const })) };
    const model = plain(withdrawn);
    expect(model.rows).toHaveLength(2);
    expect(participatingRows(model.rows)).toEqual([]);
  });

  it('says that enrichments are unknown when the registry can not be read', () => {
    const { dataset, child } = study8775();
    const marked = { ...dataset, spreadSegments: [spreadSegment('SS-1', 'R-8775-HE', child.hebrewImageId, 0, 1000)] };
    const model = buildCoverage({ dataset: marked, measurement: null, snapshot: null, registry: 'denied' });
    expect(rowOf(model, 'hebrew').cells[0]).toMatchObject({ status: 'enrichment_unknown' });
    expect(rowOf(model, 'hebrew').cells[0]?.findings).not.toContain('missing_enrichment');
  });
});

describe('mapped and approved spreads', () => {
  it('approves the spread of 8775 from the sections of both Hebrew recordings', async () => {
    const study = study8775();
    const { model } = assessCoverage(study.dataset, await approvedLocally(study));
    const [first, second] = rowOf(model, 'hebrew').cells;
    expect(first).toMatchObject({ status: 'approved', presentation: 'presented', presentationBasis: 'measurement', isVerified: true });
    expect(first?.units.map((unit) => [unit.recording.id, unit.state])).toEqual([
      ['R-8775-HE', 'approved'],
      ['R-8775-HE2', 'approved'],
    ]);
    // לכפולה השנייה אין נתונים, ואין מכפלה של ההקלטות בכפולות.
    expect(second).toMatchObject({ status: 'presentation_unknown', units: [] });
    expect(rowOf(model, 'hebrew').metrics.approved).toEqual({ numerator: 1, denominator: 1 });
  });

  it('is partial while one of the recordings is not approved', async () => {
    const study = study8775();
    const { input } = await loadStudy(study);
    const reviews = approveAll(analyzeLocal(study.dataset, input));
    const kept = Object.fromEntries(Object.entries(reviews).slice(0, 1));
    const { model } = assessCoverage(study.dataset, localMeasurement(analyzeLocal(study.dataset, input, kept)));
    const row = rowOf(model, 'hebrew');
    expect(row.cells[0]?.status).toBe('partially_complete');
    expect(row.metrics.approved).toEqual({ numerator: 0, denominator: 1 });
  });

  it('is partial when the timeline shows the spread in a recording that has no mapping', async () => {
    const study = study8775();
    const third = recording('R-8775-HE3', study.child.sessionId, study.child.hebrew.id, { recordedAt: '2026-12-01T09:18:00+02:00' });
    const dataset = {
      ...study.dataset,
      recordings: [...study.dataset.recordings, third],
      spreadSegments: [spreadSegment('SS-1', third.id, study.child.hebrewImageId, 0, 1000)],
    };
    const { model } = assessCoverage(dataset, await approvedLocally({ ...study, dataset }));
    const [first] = rowOf(model, 'hebrew').cells;
    expect(first?.status).toBe('partially_complete');
    expect(first?.findings).toContain('recording_without_mapping');
  });

  it('separates coordinates, AOI and reference association as the next missing step', async () => {
    const study = study8775();
    const { input } = await loadStudy(study);
    const stateOf = (dataset: StudyDataset, changed: typeof input) =>
      rowOf(assessCoverage(dataset, localMeasurement(analyzeLocal(dataset, changed))).model, 'hebrew').cells[0];

    expect(stateOf(study.dataset, input)?.status).toBe('mapped_pending_review');
    expect(stateOf(study.dataset, { ...input, measurement: { source: 'local_aoi', verifications: {} } })?.status).toBe('awaiting_coordinate_verification');
    expect(stateOf({ ...study.dataset, aoiSets: [] }, input)?.status).toBe('missing_aoi');
    const unconfirmed = stateOf(study.dataset, { ...input, pupil: { ...input.pupil, confirmations: {} } });
    expect(unconfirmed).toMatchObject({ status: 'mapped_pending_review' });
    expect(unconfirmed?.findings).toContain('reference_unconfirmed');
  });

  it('marks a duplicated source as a conflict and never counts it twice', async () => {
    const study = study8775();
    const files = localExportFiles(study);
    const copy = Object.fromEntries(
      Object.entries(files)
        .filter(([path]) => path.startsWith('rim_he/'))
        .map(([path, content]) => [
          path.replace('rim_he', 'rim_he_again'),
          typeof content === 'string' ? content.replace(/\r\n/g, '\n') : content,
        ]),
    );
    const loaded = await localGroups({ ...files, ...copy });
    const again = present(loaded.groups.find((group) => group.folder === 'rim_he_again'));
    const base = localInput(study.dataset, study.child, loaded);
    const input = {
      pupil: { ...base.pupil, confirmations: { ...base.pupil.confirmations, [again.id]: present(base.pupil.confirmations[loaded.hebrew.id]) } },
      measurement: { ...base.measurement, verifications: { ...base.measurement.verifications, [again.id]: { ...present(base.measurement.verifications[loaded.hebrew.id]), groupSha256: again.id } } },
    };
    const { model, readiness, issues } = assessCoverage(study.dataset, localMeasurement(analyzeLocalApproved(study.dataset, input)));
    const [first] = rowOf(model, 'hebrew').cells;
    expect(first?.status).toBe('conflict');
    expect(first?.findings).toContain('duplicate_source');
    expect(readiness[0]?.hebrew.status).toBe('needs_review');
    expect(issues.map((entry) => entry.type)).toContain('duplicate_source');
    expect(readiness[0]?.analysis.pa.hebrew.ratio).toBeNull();
  });

  it('keeps no valid fixations apart from a genuine zero', async () => {
    const study = study8775();
    const offBook = { ...study, englishRows: placedFixations(study.child.englishRef, 'section-en-c', [['off_book', 300], ['mapping_missing', 200]]) };
    const zero = { ...study, englishRows: placedFixations(study.child.englishRef, 'section-en-c', [['illustration', 500]]) };
    const empty = assessCoverage(offBook.dataset, await approvedLocally(offBook));
    expect(rowOf(empty.model, 'english').cells[0]).toMatchObject({ status: 'no_valid_fixations', presentation: 'unknown' });
    expect(empty.readiness[0]?.analysis.pa.english.ratio).toBeNull();
    const genuine = assessCoverage(zero.dataset, await approvedLocally(zero));
    expect(rowOf(genuine.model, 'english').cells[0]?.status).toBe('approved');
    expect(genuine.readiness[0]?.analysis.pa.english.ratio).toBe(0);
    expect(genuine.readiness[0]?.h1.status).toBe('ready');
  });

  it('keeps the approval, and reports it, when a counted spread was excluded', async () => {
    const study = study8775();
    const edition = editionOf(study.dataset, study.child.hebrewImageId);
    const dataset = {
      ...study.dataset,
      spreadDecisions: [decision(study.child.hebrew.id, edition, 1, { decision: 'excluded', reason: 'recording_fault' })],
    };
    const { model, readiness } = assessCoverage(dataset, await approvedLocally({ ...study, dataset }));
    expect(rowOf(model, 'hebrew').cells[0]).toMatchObject({ status: 'conflict' });
    expect(rowOf(model, 'hebrew').cells[0]?.findings).toContain('counted_despite_exclusion');
    // החלטה על כפולה אינה משנה את החישוב.
    expect(readiness[0]?.analysis.pa.hebrew.ratio).toBe(0.2);
  });
});

describe('saved runs and stored exports', () => {
  it('gives the same coverage with the files open and after a refresh without them', async () => {
    const { dataset, runId, groups } = await savedStudy();
    const withFiles = measurementOf(dataset, runId, groups);
    const without = measurementOf(dataset, runId, []);
    const states = (input: typeof withFiles) =>
      buildCoverage({ dataset, measurement: input.measurement, snapshot: snapshotOf(), registry: 'ready' }).rows.map((row) =>
        row.cells.map((cell) => [cell.status, cell.units.map((unit) => unit.sections.map((section) => section.totals.print.ms))]),
      );
    expect(states(without)).toEqual(states(withFiles));
    expect(states(without)[0]?.[0]?.[0]).toBe('approved');
    expect(without.analyses).toHaveLength(1);
    expect(without.analyses[0]?.pa.hebrew.ratio).toBe(0.2);
  });

  it('counts only saved decisions while a run is open', async () => {
    const study = study8775();
    const { dataset, runId, groups, input } = await savedStudy(study);
    const { records } = measurementOf(dataset, runId, groups);
    const unsaved = { ...records, sectionReviews: [] };
    const analysis = analyzeLocalApproved(dataset, input);
    const model = buildCoverage({ dataset, measurement: { analysis, saved: [], records: unsaved }, snapshot: snapshotOf(), registry: 'ready' });
    expect(rowOf(model, 'hebrew').cells[0]?.status).toBe('mapped_pending_review');
  });

  it('turns an approval that no longer matches into a mapping problem', async () => {
    const { dataset, runId } = await savedStudy();
    const changed = { ...dataset, aoiSets: dataset.aoiSets.map((set) => ({ ...set, status: 'superseded' as const })) };
    const opened = measurementOf(changed, runId, []);
    const { model, issues } = assessCoverage(changed, opened.measurement, { analyses: [...opened.analyses] });
    expect(rowOf(model, 'hebrew').cells[0]).toMatchObject({ status: 'mapping_problem' });
    expect(issues.map((entry) => entry.type)).toContain('stale_run');
  });

  it('shows a stored export as waiting, and an updated one after approval as something to resolve', async () => {
    const study = study8775();
    const { dataset, runId, hebrew } = await savedStudy(study);
    const image = present(dataset.referenceImages.find((entry) => entry.id === study.child.hebrewImageId));
    const files = [
      storedFile('F-1', { recordingIds: ['R-8775-HE', 'R-8775-HE2'] }),
      storedFile('F-2', { kind: 'export_reference_image', sha256: image.sha256, mimeType: 'image/png' }),
    ];
    const fresh = snapshotOf(files, [storedEnrichment('E-1', 'a'.repeat(64), files)]);
    expect(rowOf(plain(study.dataset, fresh), 'hebrew').cells[0]).toMatchObject({ status: 'mapped_pending_review', hasData: true });

    // אותו ייצוא שכבר אושר בריצה אינו נספר פעם נוספת.
    const same = snapshotOf(files, [storedEnrichment('E-1', hebrew.id, files)]);
    const opened = measurementOf(dataset, runId, []);
    const covered = buildCoverage({ dataset, measurement: opened.measurement, snapshot: same, registry: 'ready' });
    expect(rowOf(covered, 'hebrew').cells[0]).toMatchObject({ status: 'approved' });

    const both = snapshotOf(files, [storedEnrichment('E-1', hebrew.id, files), storedEnrichment('E-2', 'b'.repeat(64), files)]);
    const updated = rowOf(buildCoverage({ dataset, measurement: opened.measurement, snapshot: both, registry: 'ready' }), 'hebrew').cells[0];
    expect(updated?.status).toBe('partially_complete');
    expect(updated?.findings).toEqual(expect.arrayContaining(['stored_not_opened', 'additional_enrichment']));
  });

  it('outdates the approvals of a replaced export', async () => {
    const study = study8775();
    const { input, hebrew } = await loadStudy(study);
    const files = [storedFile('F-1', { recordingIds: ['R-8775-HE'] })];
    const snapshot = snapshotOf(files, [
      storedEnrichment('E-1', hebrew.id, files),
      storedEnrichment('E-2', 'b'.repeat(64), files, { versionNumber: 2, replacesEnrichmentId: 'E-1' }),
    ]);
    const analysis = markReplacedSources(analyzeLocalApproved(study.dataset, input), replacedGroupShas(snapshot));
    const { model, readiness } = assessCoverage(study.dataset, localMeasurement(analysis), { snapshot });
    expect(rowOf(model, 'hebrew').cells[0]?.status).toBe('mapping_problem');
    expect(readiness[0]?.analysis.pa.hebrew.ratio).toBeNull();
  });
});

describe('scale and totals', () => {
  it('sums metrics as numerators and denominators, never as averages of percentages', () => {
    const metric = (numerator: number, denominator: number) => ({
      presentation: { numerator: 0, denominator: 0 },
      enrichment: { numerator: 0, denominator: 0 },
      verified: { numerator: 0, denominator: 0 },
      approved: { numerator, denominator },
      spreads: 0,
      presented: denominator,
      notPresented: 0,
      excluded: 0,
      unknown: 0,
    });
    expect(sumMetrics([metric(1, 1), metric(0, 9)]).approved).toEqual({ numerator: 1, denominator: 10 });
  });

  it('builds 200 children, 1,000 recordings and more than 10,000 cells in one pass', () => {
    const { dataset } = gazeDataset(Array.from({ length: 200 }, (_, index) => String(1000 + index)));
    const spreads = 26;
    const [image] = dataset.referenceImages;
    const large = {
      ...dataset,
      referenceImages: dataset.stimulusEditions.flatMap((edition) =>
        Array.from({ length: spreads }, (_, index) => ({
          ...present(image),
          id: `${edition.id}-IMG-${String(index + 1)}`,
          editionId: edition.id,
          sequence: index + 1,
        })),
      ),
      recordings: [
        ...dataset.recordings,
        ...dataset.recordings.flatMap((entry, index) => (index % 2 === 0 ? [1, 2, 3].map((copy) => ({ ...entry, id: `${entry.id}-${String(copy)}`, pupilCloudId: null })) : [])),
      ],
      spreadSegments: dataset.recordings.flatMap((entry) => {
        const isHebrew = entry.id.endsWith('HE');
        const edition = present(dataset.stimulusEditions.find((item) => item.printedLanguage === (isHebrew ? 'hebrew' : 'english')));
        return Array.from({ length: 12 }, (_, index) => spreadSegment(`SS-${entry.id}-${String(index)}`, entry.id, `${edition.id}-IMG-${String(index + 1)}`, index * 1000, index * 1000 + 900));
      }),
    };
    const start = performance.now();
    const model = plain(large);
    const elapsed = performance.now() - start;
    expect(large.recordings).toHaveLength(1000);
    expect(model.rows.reduce((sum, row) => sum + row.cells.length, 0)).toBe(200 * 2 * spreads);
    expect(sumMetrics(model.rows.map((row) => row.metrics))).toMatchObject({ presented: 200 * 2 * 12 });
    // גבול רחב למכונה עמוסה; בפועל החישוב נמשך עשרות אלפיות שנייה.
    expect(elapsed).toBeLessThan(3000);
  });
});

describe('several exports of one recording', () => {
  it('keeps a second batch of the same spread as another section of the same cell', async () => {
    const study = study8775();
    const later = BASE_NS + 60_000_000_000n;
    const rows = [...study.englishRows, ...placedFixations(study.child.englishRef, 'section-en-d', [['print', 100], ['illustration', 900]], later, 50)];
    const twice = { ...study, englishRows: rows };
    const { model, readiness } = assessCoverage(twice.dataset, await approvedLocally(twice));
    const [first] = rowOf(model, 'english').cells;
    expect(first?.units).toHaveLength(1);
    expect(first?.units[0]?.sections).toHaveLength(2);
    // 400 / 4,000: סכום לפני יחס, ולא ממוצע של 0.10 ו-0.10.
    expect(readiness[0]?.analysis.pa.english).toMatchObject({ printMs: 400, illustrationMs: 3600, ratio: 0.1 });
  });

  it('leaves the model empty of measurements when nothing is open', () => {
    const { dataset } = study8775();
    const analysis = analyzeGazeImport(dataset, [], canonicalSettings(), {}, { groups: [], confirmations: {} });
    const model = buildCoverage({ dataset, measurement: localMeasurement(analysis), snapshot: snapshotOf(), registry: 'ready' });
    expect(at(model.rows, 0).cells.every((cell) => !cell.hasData)).toBe(true);
  });
});
