import { describe, expect, it } from 'vitest';
import { buildCoverage } from '../services/coverage';
import {
  buildOperationalTables,
  OPERATIONAL_COLUMNS,
  OPERATIONAL_FILENAMES,
  prepareOperationalExport,
} from '../services/coverageExports';
import {
  cellAt,
  EMPTY_COVERAGE_FILTERS,
  filterCoverageRows,
  groupCoverageRows,
  sortCoverageRows,
} from '../services/coverageQuery';
import { buildEnrichmentInventory } from '../services/enrichmentInventory';
import { enrichmentNameFor, missingEnrichmentTargets, parseEnrichmentName, strongestEvidence } from '../services/enrichmentNames';
import {
  approvedLocally,
  assessCoverage,
  CODE,
  decision,
  loadStudy,
  localMeasurement,
  measurementOf,
  savedStudy,
  snapshotOf,
  storedEnrichment,
  storedFile,
  study8775,
} from './coverageFixtures';
import { at, present, spreadSegment } from './fixtures';
import { gazeDataset } from './gazeFixtures';
import { analyzeLocal } from './localFixtures';

describe('enrichment names', () => {
  it('reads the convention with optional suffixes and refuses anything else', () => {
    expect(parseEnrichmentName('NMW_HE_01')).toEqual({ storyId: 'no_matter_what', language: 'hebrew', ordinal: 1, suffix: '' });
    expect(parseEnrichmentName(' hug-en-12_v2 ')).toMatchObject({ storyId: 'best_hug', language: 'english', ordinal: 12, suffix: '_v2' });
    for (const name of ['NMW_HE', 'NMW_HE_00', 'NMW_FR_01', 'OTHER_HE_01', 'spread 3', '', null]) expect(parseEnrichmentName(name)).toBeNull();
  });

  it('uses the aliases of the visit and ignores an alias of two books', () => {
    const aliases = [{ storyId: 'no_matter_what', code: 'BOOK' }, { storyId: 'best_hug', code: 'BOOK' }];
    expect(parseEnrichmentName('BOOK_HE_01', aliases)).toBeNull();
    expect(enrichmentNameFor({ storyId: 'best_hug', language: 'english', ordinal: 3 })).toBe('HUG_EN_03');
    expect(enrichmentNameFor({ storyId: null, language: 'english', ordinal: 3 })).toBeNull();
  });

  it('never ranks a name or dimensions above content or an explicit confirmation', () => {
    const all = { isExact: true, isConfirmed: true, hasCompatibleDimensions: true, hasName: true };
    expect(strongestEvidence(all)).toBe('exact');
    expect(strongestEvidence({ ...all, isExact: false })).toBe('confirmed');
    expect(strongestEvidence({ ...all, isExact: false, isConfirmed: false })).toBe('dimensions');
    expect(strongestEvidence({ isExact: false, isConfirmed: false, hasCompatibleDimensions: false, hasName: true })).toBe('name');
  });

  it('lists the spreads that were presented and have no enrichment, once for all children', () => {
    const { dataset, children } = gazeDataset(['001', '002']);
    const marked = {
      ...dataset,
      spreadSegments: children.map((child) => spreadSegment(`SS-${child.code}`, `R-${child.code}-HE`, child.hebrewImageId, 0, 1000)),
    };
    const model = buildCoverage({ dataset: marked, measurement: null, snapshot: snapshotOf(), registry: 'ready' });
    expect(missingEnrichmentTargets(model.rows, [{ storyId: at(children, 0).hebrew.storyId ?? '', code: 'NMW' }])).toEqual([
      expect.objectContaining({ ordinal: 1, language: 'hebrew', participantCodes: ['001', '002'], suggestedName: 'NMW_HE_01' }),
    ]);
  });
});

describe('enrichment inventory', () => {
  const inventoryOf = (input: Partial<Parameters<typeof buildEnrichmentInventory>[0]> & Pick<Parameters<typeof buildEnrichmentInventory>[0], 'dataset'>) =>
    buildEnrichmentInventory({ measurement: null, snapshot: snapshotOf(), registry: 'ready', verifiedGroups: new Set(), ...input });

  it('describes open exports by content, with their approval and verification', async () => {
    const study = study8775();
    const { hebrew, input } = await loadStudy(study);
    const rows = inventoryOf({ dataset: study.dataset, measurement: await approvedLocally(study), verifiedGroups: new Set([hebrew.id]) });
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.groupSha256 === hebrew.id)).toMatchObject({
      origin: 'open_only',
      match: 'exact',
      place: { language: 'hebrew', ordinal: 1, revision: 1 },
      recordingIds: ['R-8775-HE', 'R-8775-HE2'],
      participantCodes: [CODE],
      verification: 'verified',
      approval: 'approved',
      sectionCount: 2,
      countedSectionCount: 2,
    });
    const pending = inventoryOf({ dataset: study.dataset, measurement: localMeasurement(analyzeLocal(study.dataset, input)) });
    expect(pending.map((row) => [row.approval, row.verification])).toEqual([['pending', 'awaiting'], ['pending', 'awaiting']]);
  });

  it('keeps an approved export of the run after a refresh, without its files', async () => {
    const { dataset, runId } = await savedStudy();
    const rows = inventoryOf({ dataset, measurement: measurementOf(dataset, runId, []).measurement });
    expect(rows.map((row) => [row.origin, row.approval, row.match])).toEqual([
      ['run_only', 'approved', 'confirmed'],
      ['run_only', 'approved', 'confirmed'],
    ]);
  });

  it('shows a stored export without a run as unknown, and replaced versions last', () => {
    const { dataset } = study8775();
    const files = [storedFile('F-1', { recordingIds: ['R-8775-HE'] })];
    const snapshot = snapshotOf(files, [
      storedEnrichment('E-1', 'a'.repeat(64), files),
      storedEnrichment('E-2', 'b'.repeat(64), files, { versionNumber: 2, replacesEnrichmentId: 'E-1' }),
    ]);
    const rows = inventoryOf({ dataset, snapshot });
    expect(rows.map((row) => [row.versionNumber, row.isReplaced, row.approval, row.verification, row.match])).toEqual([
      [2, false, 'unknown', 'unknown', 'none'],
      [1, true, 'unknown', 'unknown', 'none'],
    ]);
    expect(inventoryOf({ dataset, snapshot, registry: 'denied' })).toEqual([]);
  });
});

describe('matrix query', () => {
  const { dataset } = gazeDataset(['010', '2', '1A']);
  const [first] = dataset.stimulusEditions;
  const longer = {
    ...dataset,
    referenceImages: [...dataset.referenceImages, { ...present(dataset.referenceImages[0]), id: 'EXTRA', editionId: present(first).id, sequence: 3 }],
  };
  const { rows } = buildCoverage({ dataset: longer, measurement: null, snapshot: snapshotOf(), registry: 'ready' });

  it('groups by edition with the columns of that edition, and uses numbers only in a mixed group', () => {
    const editions = groupCoverageRows(rows, 'edition');
    expect(editions.map((group) => [group.isSingleEdition, group.columns.length]).sort()).toEqual([[true, 2], [true, 3]]);
    const children = groupCoverageRows(rows, 'participant');
    expect(children).toHaveLength(3);
    expect(children.every((group) => !group.isSingleEdition && group.columns.length === 3)).toBe(true);
    const short = present(rows.find((row) => row.cells.length === 2));
    expect(cellAt(short, 3)).toBeNull();
  });

  it('searches, filters by status and sorts codes naturally with rows without a denominator last', () => {
    expect(filterCoverageRows(rows, { ...EMPTY_COVERAGE_FILTERS, search: '1a' }).map((row) => row.child.code)).toEqual(['1A', '1A']);
    expect(filterCoverageRows(rows, { ...EMPTY_COVERAGE_FILTERS, statuses: ['approved'] })).toEqual([]);
    expect(filterCoverageRows(rows, { ...EMPTY_COVERAGE_FILTERS, statuses: ['presentation_unknown'] })).toHaveLength(6);
    expect(sortCoverageRows(rows, 'completion')).toHaveLength(6);
    expect(new Set(sortCoverageRows(rows, 'participant').map((row) => row.child.code)).size).toBe(3);
  });
});

describe('operational exports', () => {
  async function prepared() {
    const run = await savedStudy();
    const edition = present(run.dataset.referenceImages.find((image) => image.id === run.study.child.hebrewImageId)).editionId;
    const dataset = {
      ...run.dataset,
      spreadDecisions: [decision(run.study.child.hebrew.id, edition, 2, { decision: 'not_presented', reason: 'reading_ended_early' })],
    };
    const opened = measurementOf(dataset, run.runId, []);
    const result = assessCoverage(dataset, opened.measurement, { analyses: [...opened.analyses] });
    const inventory = buildEnrichmentInventory({ dataset, measurement: opened.measurement, snapshot: snapshotOf(), registry: 'ready', verifiedGroups: new Set() });
    const tables = buildOperationalTables({ dataset, rows: result.model.rows, inventory, runCode: 'LOCAL-1', ...result });
    return { run, dataset, opened, tables };
  }

  it('writes the four files with documented columns and text codes', async () => {
    const { tables } = await prepared();
    expect(tables.map((table) => table.filename)).toEqual([...OPERATIONAL_FILENAMES]);
    for (const [index, name] of OPERATIONAL_FILENAMES.entries()) {
      expect(at(tables, index).headers).toEqual(Object.keys(OPERATIONAL_COLUMNS[name]));
      expect(at(tables, index).rows.every((row) => row.length === at(tables, index).headers.length)).toBe(true);
    }
    const coverage = at(tables, 0);
    const read = (row: number, header: string) => coverage.rows[row]?.[coverage.headers.indexOf(header)];
    expect([0, 1].map((row) => [read(row, 'participant_id'), read(row, 'spread_number'), read(row, 'coverage_status'), read(row, 'decision_reason')])).toEqual([
      [CODE, 1, 'approved', null],
      [CODE, 2, 'not_presented', 'reading_ended_early'],
    ]);
    expect(read(0, 'recording_keys')).toBe('8775-S1-HE-1;8775-S1-HE-2');
  });

  it('records an operational manifest and carries no Pupil Cloud identifier, researcher code or internal id', async () => {
    const { run, dataset, opened, tables } = await prepared();
    const { files, changes } = prepareOperationalExport({
      tables,
      dataset,
      run: opened.records.run,
      state: { analyses: opened.analyses, sections: opened.sections, options: { sessionSelections: {}, cdiScoringVerified: true }, saved: opened.saved },
      workspace: 'database',
      researcherCode: 'RA-01',
      now: new Date('2026-12-28T10:00:00.000Z'),
    });
    const record = at(changes.analysisExports ?? [], 0);
    expect(record.runId).toBe(run.runId);
    expect(record.files.map((file) => file.name)).toEqual([...OPERATIONAL_FILENAMES, 'Analysis_Manifest.json']);
    const text = files.map((file) => file.content).join('\n');
    expect(text).toContain('"is_primary_research_export": false');
    for (const secret of ['pc-8775', 'R-8775', 'C-8775', 'RA-01', 'rim_he', 'http']) expect(text).not.toContain(secret);
  });
});
