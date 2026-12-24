import { beforeAll, describe, expect, it } from 'vitest';
import { assessAnalysis } from '../services/analysisExports';
import { DEFAULT_FIXATION_COLUMNS, FIXATION_COLUMNS, fixationColumn, NO_RECORDING_STARTS, orderedColumns } from '../services/fixationColumns';
import { buildFixationDataset, type FixationObservation } from '../services/fixationDataset';
import { countActiveFilters, filterObservations, filterOptionsOf, NO_FIXATION_FILTERS, sortObservations } from '../services/fixationQuery';
import { ROW_HEIGHT_PX, rowWindow } from '../services/virtualRows';
import { at } from './fixtures';
import { analyzeLocalApproved, localExportFiles, localFixture, localGroups, localInput } from './localFixtures';

const fixture = localFixture();
let observations: readonly FixationObservation[] = [];

beforeAll(async () => {
  const input = localInput(fixture.dataset, fixture.child, await localGroups(localExportFiles(fixture)));
  const analysis = analyzeLocalApproved(fixture.dataset, input);
  observations = buildFixationDataset({
    dataset: fixture.dataset,
    analysis,
    analyses: assessAnalysis(fixture.dataset, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true }),
    saved: null,
    runCode: null,
    verifications: input.measurement.verifications,
  });
});

const run = (filters: Partial<typeof NO_FIXATION_FILTERS>) => filterObservations(observations, { ...NO_FIXATION_FILTERS, ...filters });

describe('filtering observations', () => {
  it('returns the same rows without a filter, and combines the filters otherwise', () => {
    expect(run({})).toBe(observations);
    expect(run({ languages: ['hebrew'], inclusion: 'included' })).toHaveLength(4);
    expect(run({ inclusion: 'excluded', mappings: ['not_mapped'] }).map((entry) => entry.exclusion)).toEqual(['mapping_missing']);
    expect(run({ categories: ['off_book'] }).every((entry) => entry.exclusion === 'outside_reference')).toBe(true);
    expect(run({ flags: ['outside_image'] })).toHaveLength(1);
    expect(run({ participants: ['no-such-code'] })).toEqual([]);
    expect(countActiveFilters({ ...NO_FIXATION_FILTERS, search: ' ', minDurationMs: 0 })).toBe(1);
  });

  it('matches an exact fixation number, or part of a readable code', () => {
    expect(run({ search: '1' }).every((entry) => entry.record.fixationId === '1' || entry.context.recordingKey?.includes('1'))).toBe(true);
    expect(run({ search: 's1-en' }).every((entry) => entry.context.printedLanguage === 'english')).toBe(true);
  });

  it('never counts a missing duration as zero', () => {
    const first = at(observations, 0);
    const missing = { ...first, record: { ...first.record, durationMs: null } };
    const filtered = filterObservations([missing, first], { ...NO_FIXATION_FILTERS, minDurationMs: 0 });
    expect(filtered).toEqual([first]);
    expect(sortObservations([missing, first], { key: 'duration_ms', direction: 'asc' }, NO_RECORDING_STARTS)).toEqual([first, missing]);
    expect(sortObservations([missing, first], { key: 'duration_ms', direction: 'desc' }, NO_RECORDING_STARTS)).toEqual([first, missing]);
  });

  it('sorts exact timestamps above 2^53 and fixation numbers by value', () => {
    const times = sortObservations(observations, { key: 'start_timestamp_ns', direction: 'desc' }, NO_RECORDING_STARTS).map((entry) => entry.record.startNs ?? 0n);
    expect(times.every((time, index) => index === 0 || time <= (times[index - 1] ?? time))).toBe(true);
    const ids = sortObservations(run({ languages: ['hebrew'] }), { key: 'fixation_id', direction: 'asc' }, NO_RECORDING_STARTS).map((entry) => Number(entry.record.fixationId));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it('offers only values that exist in the open data', () => {
    const options = filterOptionsOf(observations);
    expect(options).toMatchObject({ participants: ['007'], languages: ['english', 'hebrew'], sources: ['local_aoi'] });
    expect(options.categories).not.toContain('quarantined');
  });
});

describe('columns', () => {
  it('describes every column and keeps one order', () => {
    expect(new Set(FIXATION_COLUMNS.map((column) => column.id)).size).toBe(FIXATION_COLUMNS.length);
    expect(orderedColumns(['quality_flags', 'fixation_id']).map((column) => column.id)).toEqual(['fixation_id', 'quality_flags']);
    expect(DEFAULT_FIXATION_COLUMNS.length).toBeGreaterThan(5);
  });

  it('writes pseudonymous identifiers, exact text timestamps and empty cells', () => {
    const first = at(observations, 0);
    const value = (id: Parameters<typeof fixationColumn>[0], entry = first) => fixationColumn(id).value(entry, NO_RECORDING_STARTS);
    expect(value('start_timestamp_ns')).toBe(first.record.startNs?.toString());
    expect(value('recording_id')).toBe('007-S1-HE-1');
    expect(value('observation_id')).toMatch(/^[0-9a-f]{12}-\d+$/);
    expect(value('recording_relative_start_ms')).toBeNull();
    expect(fixationColumn('recording_relative_start_ms').value(first, new Map([[first.record.recordingRef, (first.record.startNs ?? 0n) - 1_500_000n]]))).toBe(1.5);
    const all = FIXATION_COLUMNS.map((column) => String(column.value(first, NO_RECORDING_STARTS))).join('|');
    expect(all).not.toContain(first.record.recordingRef);
    expect(all).not.toContain('section-he');
  });
});

describe('the row window', () => {
  it('draws only the visible rows and keeps the full height', () => {
    const middle = rowWindow(10_000, 5000 * ROW_HEIGHT_PX, 480);
    expect(middle.start).toBeLessThanOrEqual(5000);
    expect(middle.end).toBeGreaterThan(5010);
    expect(middle.end - middle.start).toBeLessThan(40);
    expect(middle.paddingTop + middle.paddingBottom + (middle.end - middle.start) * ROW_HEIGHT_PX).toBe(10_000 * ROW_HEIGHT_PX);
    expect(rowWindow(3, 0, 480)).toEqual({ start: 0, end: 3, paddingTop: 0, paddingBottom: 0 });
    expect(rowWindow(100, 1e9, 480).end).toBe(100);
  });
});
