// @vitest-environment node
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessAnalysis, toExportFile } from '../services/analysisExports';
import { fileSha256 } from '../services/analysisManifest';
import { buildAoiMetrics } from '../services/aoiMetrics';
import { DEFAULT_FIXATION_COLUMNS, FIXATION_COLUMNS, NO_RECORDING_STARTS } from '../services/fixationColumns';
import { buildFixationDataset, isIncluded } from '../services/fixationDataset';
import { filterObservations, NO_FIXATION_FILTERS, sortObservations } from '../services/fixationQuery';
import { reconcileFixations } from '../services/fixationReconciliation';
import { buildHeatmap } from '../services/heatmap';
import { fixationTable } from '../services/observationExports';
import { drawnObservations, heatPoints, viewableImages } from '../services/observationView';
import { qualityOf } from '../services/recordingQuality';
import { loadFixture } from './eyeTrackingLoad';
import { at } from './fixtures';
import { analyzeLocal, approveAll } from './localFixtures';

/*
 * עומס (שלב 18E). בריצה רגילה נבדקת הנכונות על 10,000 תצפיות. המדידות נערכות ידנית:
 *   EYE_TRACKING_BENCH=/path/results.json npx vitest run src/tests/eyeTrackingPerformance.test.ts
 * אין כאן בדיקה של זמן: היא הייתה תלויה במחשב. התוצאות הן של Node ולא של טאבלט.
 */
const target = process.env.EYE_TRACKING_BENCH;
const sizes = target === undefined ? [10_000] : [10_000, 100_000, 500_000];

describe('a large set of observations', () => {
  it('stays complete, reconciled and filterable', { timeout: 170_000 }, async () => {
    const results: Record<string, number>[] = [];
    for (const size of sizes) {
      const timings: Record<string, number> = { rows: size };
      const timed = <T,>(name: string, work: () => T): T => {
        const start = performance.now();
        const result = work();
        timings[name] = Math.round(performance.now() - start);
        return result;
      };
      const { dataset, input } = await loadFixture(size);
      const first = timed('analyse', () => analyzeLocal(dataset, input));
      const analysis = timed('analyse_again', () => analyzeLocal(dataset, input, approveAll(first)));
      const analyses = assessAnalysis(dataset, analysis.sections, { sessionSelections: {}, cdiScoringVerified: true });
      const observations = timed('dataset', () =>
        buildFixationDataset({ dataset, analysis, analyses, saved: null, runCode: null, verifications: input.measurement.verifications }),
      );
      const reconciliation = timed('reconcile', () => reconcileFixations(dataset, observations, analyses, null));
      expect(observations).toHaveLength(size);
      expect(reconciliation.status).toBe('reconciled');

      const filtered = timed('filter', () => filterObservations(observations, { ...NO_FIXATION_FILTERS, languages: ['hebrew'], categories: ['print'], minDurationMs: 220 }));
      expect(filtered.length).toBeGreaterThan(0);
      expect(filtered.every((entry) => entry.category === 'print' && (entry.record.durationMs ?? 0) >= 220)).toBe(true);
      const searched = timed('search', () => filterObservations(observations, { ...NO_FIXATION_FILTERS, search: '003-s1-he' }));
      expect(searched.length).toBeGreaterThan(0);
      const sorted = timed('sort_duration', () => sortObservations(observations, { key: 'duration_ms', direction: 'desc' }, NO_RECORDING_STARTS));
      expect(sorted).toHaveLength(size);
      timed('sort_time', () => sortObservations(observations, { key: 'start_timestamp_ns', direction: 'desc' }, NO_RECORDING_STARTS));

      const metrics = timed('aoi_metrics', () => buildAoiMetrics(observations));
      expect(metrics.reduce((sum, row) => sum + row.fixationCount, 0)).toBe(size);
      expect(timed('quality', () => qualityOf(observations)).included).toBe(observations.filter(isIncluded).length);
      const heat = timed('heatmap', () => {
        const { image } = at(viewableImages(dataset, analysis.pupilGroups, observations), 0);
        const { points } = drawnObservations(observations, image, { recordingKey: null, hidden: new Set() });
        return buildHeatmap(heatPoints(observations, points), image.widthPx, image.heightPx, 'equal_participants');
      });
      expect(heat?.total).toBeCloseTo(1, 6);
      timings.heatmap_points = heat?.pointCount ?? 0;

      const file = timed('csv_default_columns', () => toExportFile(fixationTable('approved', observations, DEFAULT_FIXATION_COLUMNS, NO_RECORDING_STARTS)));
      timed('sha256', () => fileSha256(file.content));
      timings.csv_mb = Math.round(file.content.length / 1e6);
      expect(file.content.split('\r\n').length).toBeGreaterThan(size);
      timings.heap_mb = Math.round(process.memoryUsage().heapUsed / 1e6);
      if (target !== undefined) {
        const full = timed('csv_all_columns', () => toExportFile(fixationTable('approved', observations, FIXATION_COLUMNS.map((column) => column.id), NO_RECORDING_STARTS)));
        timings.csv_all_mb = Math.round(full.content.length / 1e6);
        results.push(timings);
        writeFileSync(target, `${JSON.stringify(results, null, 1)}\n`);
      }
    }
  });
});
