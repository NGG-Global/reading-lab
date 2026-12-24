import { beforeAll, describe, expect, it } from 'vitest';
import type { FixationCategory } from '../models';
import { assessAnalysis } from '../services/analysisExports';
import { aoiMetricCells, AOI_METRICS_HEADERS, buildAoiMetrics } from '../services/aoiMetrics';
import { buildFixationDataset, isIncluded, type FixationObservation } from '../services/fixationDataset';
import { SCANPATH_MAX_GAP_MS, scanpathSegments, type InspectionPoint } from '../services/fixationInspection';
import type { PupilGroupReport } from '../services/gazeImport';
import { buildHeatmap, heatColor, heatmapPixels, HEATMAP_GRID, type HeatPoint } from '../services/heatmap';
import { drawnObservations, heatPoints, limitPoints, MAX_DRAWN_POINTS, viewableImages } from '../services/observationView';
import { encodeRgbaPng } from '../services/pngEncoder';
import { inspectPng } from '../services/pngImage';
import { buildScenePlot } from '../services/scenePlot';
import { at } from './fixtures';
import { analyzeLocalApproved, localExportFiles, localFixture, localGroups, localInput } from './localFixtures';

const fixture = localFixture();
let observations: readonly FixationObservation[] = [];
let reports: readonly PupilGroupReport[] = [];
let unverified: readonly FixationObservation[] = [];

beforeAll(async () => {
  const input = localInput(fixture.dataset, fixture.child, await localGroups(localExportFiles(fixture)));
  const analysis = analyzeLocalApproved(fixture.dataset, input);
  reports = analysis.pupilGroups;
  const build = (verifications: typeof input.measurement.verifications) =>
    buildFixationDataset({
      dataset: fixture.dataset,
      analysis,
      analyses: assessAnalysis(fixture.dataset, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true }),
      saved: null,
      runCode: null,
      verifications,
    });
  observations = build(input.measurement.verifications);
  unverified = build({});
});

const none: ReadonlySet<FixationCategory> = new Set();
const hebrew = () => {
  const view = at(viewableImages(fixture.dataset, reports, observations).filter((entry) => entry.image.id === fixture.child.hebrewImageId), 0);
  return { view, drawn: drawnObservations(observations, view.image, { recordingKey: null, hidden: none }) };
};

describe('what may be drawn on a book', () => {
  it('draws only mapped fixations at their exact position, and counts the rest', () => {
    const { drawn } = hebrew();
    const rows = observations.filter((entry) => entry.context.referenceImageId === fixture.child.hebrewImageId);
    expect(drawn.points.length + drawn.withoutPosition).toBe(rows.length);
    expect(drawn.withoutPosition).toBe(rows.filter((entry) => entry.record.mapping !== 'on').length);
    for (const point of drawn.points) {
      expect(String(point.x)).toBe(String(Number(point.record.referencePoint?.x)));
      expect(point.record.mapping).toBe('on');
    }
  });

  it('never draws a fixation whose coordinates were not verified', () => {
    const { view } = hebrew();
    expect(viewableImages(fixture.dataset, reports, unverified)).toEqual([]);
    expect(drawnObservations(unverified, view.image, { recordingKey: null, hidden: none }).points).toEqual([]);
  });

  it('hides categories and other recordings', () => {
    const { view } = hebrew();
    const shown = drawnObservations(observations, view.image, { recordingKey: '007-S1-HE-1', hidden: new Set<FixationCategory>(['print']) });
    expect(shown.points.some((point) => point.category === 'print')).toBe(false);
    expect(drawnObservations(observations, view.image, { recordingKey: 'other', hidden: none })).toEqual({ points: [], withoutPosition: 0 });
  });

  it('limits the drawing to the longest fixations and says nothing about the rest', () => {
    const point = at(hebrew().drawn.points, 0);
    const many = Array.from({ length: MAX_DRAWN_POINTS + 5 }, (_, index) => ({
      ...point,
      key: String(index),
      record: { ...point.record, durationMs: index },
    }));
    const limited = limitPoints(many, '0');
    expect(limited).toHaveLength(MAX_DRAWN_POINTS + 1);
    expect(limited[0]?.key).toBe('0');
    expect(limited[1]?.key).toBe('5');
  });
});

describe('the scanpath', () => {
  const MS = 1_000_000n;
  const point = (order: number, startMs: number, sectionKey = 's1'): InspectionPoint => {
    const base = at(hebrew().drawn.points, 0);
    return { ...base, key: `${sectionKey}-${String(order)}`, order, record: { ...base.record, sectionKey, startNs: BigInt(startMs) * MS, endNs: BigInt(startMs + 100) * MS } };
  };
  const keys = (points: InspectionPoint[]) => scanpathSegments(points).map((segment) => segment.map((entry) => entry.key));

  it('connects consecutive fixations of one section, in order of time', () => {
    expect(keys([point(2, 150), point(1, 0), point(3, 300)])).toEqual([['s1-1', 's1-2', 's1-3']]);
  });

  it('never crosses sections, hidden fixations or a gap', () => {
    expect(keys([point(1, 0, 's1'), point(2, 150, 's2')])).toEqual([]);
    expect(keys([point(1, 0), point(3, 300)])).toEqual([]);
    expect(keys([point(1, 0), point(2, 100 + SCANPATH_MAX_GAP_MS)])).toHaveLength(1);
    expect(keys([point(1, 0), point(2, 101 + SCANPATH_MAX_GAP_MS)])).toEqual([]);
    const unknown = point(2, 150);
    expect(keys([point(1, 0), { ...unknown, record: { ...unknown.record, startNs: null } }])).toEqual([]);
  });
});

describe('the heatmap', () => {
  const heat = (x: number, y: number, durationMs: number, participant = 'a'): HeatPoint => ({ x, y, durationMs, participant });
  const at2 = (map: NonNullable<ReturnType<typeof buildHeatmap>>, x: number, y: number) =>
    map.values[Math.floor((y / 500) * map.rows) * map.columns + Math.floor((x / 1000) * map.columns)] ?? 0;

  it('keeps the total duration of points far from the edge, and peaks at the fixation', () => {
    const map = buildHeatmap([heat(300, 250, 400), heat(700, 250, 100)], 1000, 500, 'total_duration');
    if (map === null) throw new Error('map expected');
    expect([map.columns, map.rows]).toEqual([HEATMAP_GRID, HEATMAP_GRID / 2]);
    expect(map.values.reduce((sum, value) => sum + value, 0)).toBeCloseTo(500, 6);
    expect(at2(map, 300, 250)).toBe(map.max);
    expect(at2(map, 300, 250) / at2(map, 700, 250)).toBeCloseTo(4, 6);
    expect(map.sigmaPx).toBe(20);
  });

  it('gives every participant the same weight only when asked', () => {
    const points = [heat(300, 250, 9000, 'a'), heat(700, 250, 100, 'b')];
    const equal = buildHeatmap(points, 1000, 500, 'equal_participants');
    if (equal === null) throw new Error('map expected');
    expect(equal.total).toBeCloseTo(1, 9);
    expect(at2(equal, 300, 250)).toBeCloseTo(at2(equal, 700, 250), 9);
  });

  it('ignores points outside the image and empty durations, and is null without any', () => {
    expect(buildHeatmap([heat(1000, 10, 5), heat(-1, 10, 5), heat(10, 10, 0)], 1000, 500, 'total_duration')).toBeNull();
  });

  it('colours by the share of the peak, and leaves low cells transparent', () => {
    expect(heatColor(0)[3]).toBe(0);
    expect(heatColor(1)[3]).toBeGreaterThan(heatColor(0.2)[3]);
    const map = buildHeatmap([heat(300, 250, 400)], 1000, 500, 'total_duration');
    if (map === null) throw new Error('map expected');
    const png = encodeRgbaPng(map.columns, map.rows, heatmapPixels(map));
    expect(inspectPng(png)).toMatchObject({ widthPx: map.columns, heightPx: map.rows });
  });

  it('leaves out quarantined fixations and counts a repeated physical fixation once', () => {
    const { drawn } = hebrew();
    const first = at(drawn.points, 0);
    const entry = observations.find((row) => `${row.record.fileSha}:${String(row.record.line)}` === first.key);
    if (entry === undefined) throw new Error('observation expected');
    const again = { ...entry, repeated: true };
    const copy = { ...again, record: { ...entry.record, line: 9999 } };
    const points = [first, { ...first, key: `${copy.record.fileSha}:9999`, record: copy.record }];
    expect(heatPoints([again, copy], points)).toHaveLength(1);
    expect(heatPoints([again], [{ ...first, quarantine: 'invalid_duration' }])).toEqual([]);
  });
});

describe('metrics by region', () => {
  it('counts every observation once and agrees with the included durations', () => {
    const rows = buildAoiMetrics(observations);
    expect(rows.reduce((sum, row) => sum + row.fixationCount, 0)).toBe(observations.length);
    const included = observations.filter(isIncluded);
    expect(rows.reduce((sum, row) => sum + row.includedCount, 0)).toBe(included.length);
    expect(rows.reduce((sum, row) => sum + row.includedMs, 0)).toBeCloseTo(included.reduce((sum, entry) => sum + (entry.record.durationMs ?? 0), 0), 6);
    const print = rows.filter((row) => row.category === 'print' && row.context.printedLanguage === 'hebrew');
    expect(print.reduce((sum, row) => sum + row.includedMs, 0)).toBe(1500);
    expect(aoiMetricCells(at(rows, 0))).toHaveLength(AOI_METRICS_HEADERS.length);
  });

  it('keeps an unknown duration missing, not zero', () => {
    const first = at(observations, 0);
    const [row] = buildAoiMetrics([{ ...first, record: { ...first.record, durationMs: null } }]);
    if (row === undefined) throw new Error('row expected');
    expect(aoiMetricCells(row)[AOI_METRICS_HEADERS.indexOf('fixation_ms')]).toBeNull();
  });
});

describe('the scene plot', () => {
  it('plots samples in camera pixels and counts those without a position', () => {
    const plot = buildScenePlot({ count: 4, sceneX: new Float64Array([0, 100, 100, NaN]), sceneY: new Float64Array([0, 50, 50, 1]) });
    expect(plot).toMatchObject({ minX: 0, maxX: 100, minY: 0, maxY: 50, plotted: 3, withoutPosition: 1, maxPerCell: 2, columns: 320, rows: 160 });
    expect(buildScenePlot({ count: 1, sceneX: new Float64Array([NaN]), sceneY: new Float64Array([1]) })).toBeNull();
  });
});
