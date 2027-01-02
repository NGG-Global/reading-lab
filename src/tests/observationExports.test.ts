import { beforeAll, describe, expect, it } from 'vitest';
import type { ObservationExportScope } from '../models';
import { assessAnalysis, toExportFile, type AnalysisExportTable } from '../services/analysisExports';
import { fileSha256, MANIFEST_FILENAME } from '../services/analysisManifest';
import { resolveSavedSections, countableSavedSections, type SavedSection } from '../services/analysisRuns';
import { FIXATION_COLUMNS, NO_RECORDING_STARTS } from '../services/fixationColumns';
import { buildFixationDataset, isIncluded, type FixationObservation } from '../services/fixationDataset';
import { NO_FIXATION_FILTERS } from '../services/fixationQuery';
import { reconcileFixations, type FixationReconciliation } from '../services/fixationReconciliation';
import { prepareObservationExport } from '../services/observationExportPackage';
import {
  buildObservationTables,
  exportBlockerOf,
  filteredFields,
  selectExportRows,
  type ObservationExportInput,
} from '../services/observationExports';
import { readRawSamples } from '../services/rawEyeTracking';
import { buildRecordingQuality, mappingCoverage, qualityOf } from '../services/recordingQuality';
import { at } from './fixtures';
import { analyzeLocalApproved, localExportFiles, localFixture, localGroups, localInput } from './localFixtures';
import { createSavedRun, recordsOf } from './localRuns';
import { rawEntries } from './eyeTrackingSteps';

const fixture = localFixture();
const ALL = FIXATION_COLUMNS.map((column) => column.id);
let observations: readonly FixationObservation[] = [];
let reconciliation: FixationReconciliation;
let input: ObservationExportInput;
let missing: readonly SavedSection[] = [];
let analyses: ReturnType<typeof assessAnalysis>;
let run: ReturnType<typeof createSavedRun>;

beforeAll(async () => {
  const loaded = await localGroups(localExportFiles(fixture));
  const local = localInput(fixture.dataset, fixture.child, loaded);
  run = createSavedRun(fixture.dataset, loaded.groups, local);
  const { dataset } = run;
  const analysis = analyzeLocalApproved(dataset, local);
  analyses = assessAnalysis(dataset, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true });
  observations = buildFixationDataset({ dataset, analysis, analyses, saved: null, runCode: 'LOCAL-1', verifications: local.measurement.verifications });
  reconciliation = reconcileFixations(dataset, observations, analyses, null);
  const empty = analyzeLocalApproved(dataset, { ...local, pupil: { ...local.pupil, groups: [] } });
  missing = resolveSavedSections(dataset, recordsOf(dataset, run.runId), empty, {});
  input = {
    dataset,
    scope: 'approved',
    observations,
    saved: null,
    reconciliation,
    filters: NO_FIXATION_FILTERS,
    selection: { kind: 'all' },
    columns: ALL,
    starts: NO_RECORDING_STARTS,
    raw: null,
  };
});

const build = (change: Partial<ObservationExportInput> = {}) => {
  const request = { ...input, ...change };
  return buildObservationTables(request, selectExportRows(request));
};
const table = (tables: readonly AnalysisExportTable[], filename: string) => at(tables.filter((entry) => entry.filename === filename), 0);
const cell = (source: AnalysisExportTable, row: number, header: string) => source.rows[row]?.[source.headers.indexOf(header)];

describe('the files of an observation export', () => {
  it('writes the approved observations, whose included durations are the approved totals', () => {
    const tables = build();
    expect(tables.map((entry) => entry.filename)).toEqual([
      'Fixations.csv', 'AOI_Metrics.csv', 'Recording_Quality.csv', 'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv',
    ]);
    const fixations = table(tables, 'Fixations.csv');
    expect(fixations.rows).toHaveLength(observations.length);
    const column = (name: string) => fixations.headers.indexOf(name);
    const sum = (category: string, language: string) =>
      fixations.rows
        .filter((row) => row[column('included_in_pa')] === 1 && row[column('selected_aoi_category')] === category && row[column('printed_language')] === language)
        .reduce((total, row) => total + Number(row[column('duration_ms')]), 0);
    expect([sum('print', 'hebrew'), sum('illustration', 'hebrew'), sum('print', 'english'), sum('illustration', 'english')]).toEqual([1500, 8500, 800, 9200]);
    expect(cell(fixations, 0, 'export_scope')).toBe('approved');
    const provenance = table(tables, 'Measurement_Provenance.csv');
    expect(provenance.rows).toHaveLength(2);
    expect(cell(provenance, 0, 'coordinate_verification')).toBe('verified');
    expect(cell(provenance, 0, 'counted_from')).toBe('files');
  });

  it('uses names and a scope column that no one can take for a primary file', () => {
    const names = (scope: ObservationExportScope) => build({ scope }).map((entry) => entry.filename);
    expect(names('exploratory')).toEqual(['Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv', 'Fixation_Data_Dictionary.csv']);
    expect(names('quality_control')).toEqual(['Quality_Control_Fixations.csv', 'Recording_Quality.csv', 'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv']);
    const exploratory = table(build({ scope: 'exploratory' }), 'Exploratory_AOI_Metrics.csv');
    expect(exploratory.rows.every((row) => row[0] === 'exploratory')).toBe(true);
  });

  it('applies the filters to the exploratory export only, and the selection to all', () => {
    const filters = { ...NO_FIXATION_FILTERS, languages: ['hebrew' as const], search: '007' };
    expect(selectExportRows({ ...input, filters })).toHaveLength(observations.length);
    expect(selectExportRows({ ...input, scope: 'exploratory', filters })).toHaveLength(fixture.hebrewRows.length);
    expect(selectExportRows({ ...input, selection: { kind: 'recordings', values: ['007-S1-EN-1'] } })).toHaveLength(fixture.englishRows.length);
    expect(selectExportRows({ ...input, selection: { kind: 'participants', values: ['other'] } })).toEqual([]);
    expect(filteredFields(filters)).toEqual(['languages', 'search']);
    const quality = selectExportRows({ ...input, scope: 'quality_control' });
    expect(quality.length).toBeGreaterThan(0);
    expect(quality.length).toBeLessThan(observations.length);
  });

  it('describes every column of every file, and only those', () => {
    for (const scope of ['approved', 'exploratory', 'quality_control'] as const) {
      const tables = build({ scope });
      const dictionary = table(tables, 'Fixation_Data_Dictionary.csv');
      const described = new Set(dictionary.rows.map((row) => row[0]));
      const written = new Set(tables.slice(0, -1).flatMap((entry) => entry.headers));
      expect([...written].filter((header) => !described.has(header))).toEqual([]);
      expect([...described].filter((header) => !written.has(String(header)))).toEqual([]);
      for (const entry of tables) for (const row of entry.rows) expect(row).toHaveLength(entry.headers.length);
    }
  });

  it('keeps the identifying columns when they were not chosen', () => {
    const fixations = table(build({ columns: ['duration_ms'] }), 'Fixations.csv');
    expect(fixations.headers).toEqual(['export_scope', 'observation_id', 'analysis_participant_id', 'recording_id', 'fixation_id', 'duration_ms', 'included_in_pa'].sort((a, b) => fixations.headers.indexOf(a) - fixations.headers.indexOf(b)));
    expect(fixations.headers).toHaveLength(7);
  });

  it('writes no Pupil Cloud identifier, file or folder name, or address', () => {
    for (const scope of ['approved', 'exploratory', 'quality_control'] as const) {
      const text = build({ scope }).map((entry) => toExportFile(entry).content).join('\n');
      expect(text).not.toMatch(new RegExp(`${fixture.child.hebrewRef}|${fixture.child.englishRef}|section-he|rim_|https?:`));
      expect(text.startsWith('\uFEFF')).toBe(true);
    }
  });

  it('keeps raw fixations in a file of their own, in scene pixels', async () => {
    const file = at(rawEntries(fixture.child.hebrewRef), 0);
    const bytes = await file.read();
    if (!bytes.ok) throw new Error('bytes expected');
    const raw = await readRawSamples(fixture.dataset, bytes.data, 'raw_fixations');
    if (!raw.ok) throw new Error(raw.reason);
    const tables = build({ scope: 'exploratory', raw: raw.samples });
    const rows = table(tables, 'Exploratory_Raw_Fixations.csv');
    expect(cell(rows, 0, 'scene_x_px')).toBe(812.25);
    expect(cell(rows, 0, 'recording_relative_start_ms')).toBeNull();
    expect(table(tables, 'Exploratory_Fixations.csv').headers).not.toContain('scene_x_px');
    expect(build({ raw: raw.samples }).map((entry) => entry.filename)).not.toContain('Exploratory_Raw_Fixations.csv');
  });
});

describe('blocking an approved export', () => {
  it('is blocked by a discrepancy, missing files and nothing counted; exploratory is not', () => {
    const status = (value: FixationReconciliation['status']) => ({ ...reconciliation, status: value });
    expect(reconciliation.status).toBe('reconciled');
    expect(exportBlockerOf('approved', 5, reconciliation)).toBeNull();
    expect(exportBlockerOf('approved', 5, status('discrepancy'))).toBe('not_reconciled');
    expect(exportBlockerOf('approved', 5, status('incomplete'))).toBe('files_missing');
    expect(exportBlockerOf('approved', 0, status('nothing_counted'))).toBe('nothing_counted');
    expect(exportBlockerOf('exploratory', 5, status('discrepancy'))).toBeNull();
    // סתירה מהותית פתוחה (שלב 21B) עוצרת את הייצוא המאושר בלבד.
    expect([exportBlockerOf('approved', 5, reconciliation, true), exportBlockerOf('exploratory', 5, reconciliation, true)]).toEqual(['integrity_conflict', null]);
    expect(exportBlockerOf('quality_control', 0, reconciliation)).toBe('nothing_selected');
  });
});

describe('the record and the manifest', () => {
  it('describes the scope, hashes every file and changes nothing else', () => {
    const { dataset, runId } = run;
    const analysisRun = at(dataset.analysisRuns.filter((entry) => entry.id === runId), 0);
    const request = { ...input, scope: 'exploratory' as const, filters: { ...NO_FIXATION_FILTERS, search: 'secret text' } };
    const { files, changes } = prepareObservationExport({
      request,
      rows: selectExportRows({ ...request, filters: NO_FIXATION_FILTERS }),
      run: analysisRun,
      state: { analyses, sections: countableSavedSections(missing), options: { sessionSelections: {}, cdiScoringVerified: true } },
      workspace: 'database',
      researcherCode: 'RA-01',
      now: new Date('2026-12-24T10:00:00Z'),
    });
    expect(Object.keys(changes)).toEqual(['analysisExports']);
    const record = at(changes.analysisExports ?? [], 0);
    expect(record.files.map((file) => file.name)).toEqual(files.map((file) => file.filename));
    record.files.forEach((file, index) => { expect(file.sha256).toBe(fileSha256(at(files, index).content)); });
    expect(record.files[0]?.rowCount).toBe(observations.length);
    const text = files.find((file) => file.filename === MANIFEST_FILENAME)?.content ?? '';
    expect(JSON.parse(text)).toMatchObject({
      manifest_version: 3,
      observations: { export_scope: 'exploratory', is_primary_research_export: false, filtered_by: ['search'], reconciliation: 'reconciled', observation_rows: observations.length },
    });
    expect(text).not.toContain('secret text');
  });
});

describe('recording quality', () => {
  it('counts every row once and gives coverage only with a valid denominator', () => {
    const counts = qualityOf(observations);
    expect(counts.source).toBe(observations.length);
    expect(counts.valid + counts.quarantined).toBe(counts.source);
    expect(counts.mapped + counts.outside + counts.unmapped + counts.unknownMapping).toBe(counts.valid);
    expect(counts.included).toBe(observations.filter(isIncluded).length);
    expect(counts.includedMs).toBe(20_000);
    expect(mappingCoverage(counts)).toBeCloseTo((counts.valid - counts.unmapped) / counts.valid, 12);
    expect(mappingCoverage({ ...counts, repeated: 2 })).toBeNull();
    expect(mappingCoverage({ ...counts, unknownMapping: 1 })).toBeNull();
    expect(mappingCoverage(qualityOf([]))).toBeNull();
  });

  it('lists a recording of the run whose files are missing, with unknown values rather than zeros', () => {
    const rows = buildRecordingQuality(run.dataset, [], missing);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ participantCode: '007', counts: null, missingSourceSections: 1, coordinates: null });
    const quality = table(build({ scope: 'quality_control', observations: [], saved: missing }), 'Recording_Quality.csv');
    expect(cell(quality, 0, 'source_fixation_rows')).toBeNull();
    expect(cell(quality, 0, 'missing_source_section_count')).toBe(1);
    const provenance = table(build({ scope: 'quality_control', observations: [], saved: missing }), 'Measurement_Provenance.csv');
    expect(cell(provenance, 0, 'section_status')).toBe('source_files_not_open');
    expect(cell(provenance, 0, 'counted_from')).toBe('stored_totals');
  });
});
