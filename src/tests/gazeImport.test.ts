import { describe, expect, it } from 'vitest';
import type { GazeSectionReview, StudyDataset } from '../models';
import {
  addGazeFile,
  analyzeGazeImport,
  categorizeFixation,
  collectGazeValues,
  createGazeSettings,
  findSettingsGaps,
  listQuarantinedFixations,
  parseGazeNumber,
  sectionKeyOf,
  suggestGazeColumns,
  toMilliseconds,
  type GazeSectionSummary,
  type GazeSourceFile,
} from '../services/gazeImport';
import { at, recording } from './fixtures';
import {
  analyzeApproved,
  approvedReview,
  canonicalSettings,
  fixationCsv,
  gazeDataset,
  gazeFile,
  metricsCsv,
  segmentRows,
  type FixationRowSpec,
} from './gazeFixtures';

const { dataset, children } = gazeDataset(['001', '002']);
const first = at(children, 0);

function section(sections: readonly GazeSectionSummary[], recordingRef: string, sectionId: string, fileSha?: string) {
  const found = sections.find(
    (entry) =>
      entry.recordingRef === recordingRef &&
      entry.sectionId === sectionId &&
      (fileSha === undefined || entry.fileSha === fileSha),
  );
  if (found === undefined) throw new Error(`section ${recordingRef}/${sectionId} not found`);
  return found;
}

function approveAll(
  files: readonly GazeSourceFile[],
  rows: readonly FixationRowSpec[],
  imageOf: (recordingRef: string) => string,
): Record<string, GazeSectionReview> {
  const reviews: Record<string, GazeSectionReview> = {};
  for (const file of files) {
    for (const row of rows) {
      reviews[sectionKeyOf(file.sha256, row.recording, row.enrichment ?? 'enr-1', row.section)] = approvedReview(
        imageOf(row.recording),
      );
    }
  }
  return reviews;
}

const imageOfFirst = (ref: string) => (ref === first.englishRef ? first.englishImageId : first.hebrewImageId);

function analyze(
  files: readonly GazeSourceFile[],
  reviews: Record<string, GazeSectionReview>,
  source: StudyDataset = dataset,
) {
  return analyzeApproved(source, files, canonicalSettings(), reviews);
}

describe('values and units', () => {
  it('reads numbers with a decimal point only, exactly as written', () => {
    expect(parseGazeNumber('12.5')).toBe(12.5);
    expect(parseGazeNumber('-1')).toBe(-1);
    expect(parseGazeNumber('1e3')).toBe(1000);
    expect(parseGazeNumber('1,5')).toBeNull();
    expect(parseGazeNumber(' 3')).toBeNull();
    expect(parseGazeNumber('')).toBeNull();
    expect(parseGazeNumber('NaN')).toBeNull();
    expect(parseGazeNumber('Infinity')).toBeNull();
  });

  it('converts the chosen unit to milliseconds', () => {
    expect(toMilliseconds(1_500_000, 'ns')).toBe(1.5);
    expect(toMilliseconds(1500, 'us')).toBe(1.5);
    expect(toMilliseconds(2, 's')).toBe(2000);
    expect(toMilliseconds(250, 'ms')).toBe(250);
  });

  it('suggests a column only when the header is the application field name itself', () => {
    expect(suggestGazeColumns(['recording_id', 'Recording ID', 'duration [ms]'], ['recording_id', 'duration'])).toEqual({
      recording_id: 'recording_id',
    });
    expect(suggestGazeColumns(['duration', 'duration'], ['duration'])).toEqual({});
  });

  it('requires explicit units and the required columns before anything is read', () => {
    const file = gazeFile('fixations', 'f.csv', fixationCsv(segmentRows(first.hebrewRef, 's1', 100, 200, 0)));
    const settings = createGazeSettings();
    expect(findSettingsGaps([file], settings)).toContainEqual({ kind: 'duration_unit' });
    expect(findSettingsGaps([file], settings)).toContainEqual({ kind: 'fixation_column', field: 'recording_id' });
    const withStart = { ...canonicalSettings(), startUnit: null };
    expect(findSettingsGaps([file], withStart)).toEqual([{ kind: 'start_unit' }]);
    const analysis = analyzeGazeImport(dataset, [file], settings, {});
    expect(analysis.sections).toEqual([]);
    expect(analysis.fixations).toEqual([]);
  });

  it('lists the label values of every file for an explicit assignment, including an empty value', () => {
    const file = gazeFile(
      'fixations',
      'f.csv',
      fixationCsv([
        { recording: 'x', section: 's', fixation: '1', duration: 10, label: 'PRINT' },
        { recording: 'x', section: 's', fixation: '2', duration: 10, label: '' },
        { recording: 'x', section: 's', fixation: '3', duration: 10, label: 'PRINT' },
      ]),
    );
    const settings = { ...createGazeSettings(), fixationColumns: { aoi_label: 'aoi_label', on_reference: 'on_reference' } };
    expect(collectGazeValues([file], settings)).toEqual({
      labelValues: [
        { value: 'PRINT', count: 2 },
        { value: '', count: 1 },
      ],
      onReferenceValues: [{ value: 'yes', count: 3 }],
    });
  });
});

describe('duplicate files', () => {
  it('ignores a file whose content was already selected, whatever its name or kind', () => {
    const text = fixationCsv(segmentRows(first.hebrewRef, 's1', 100, 200, 0));
    const original = gazeFile('fixations', 'a.csv', text);
    const added = addGazeFile([], original);
    expect(added.status).toBe('added');
    const files = added.status === 'added' ? added.files : [];
    const again = addGazeFile(files, gazeFile('fixations', 'copy-of-a.csv', text));
    expect(again).toEqual({ status: 'duplicate_file', duplicateOf: original });
    expect(addGazeFile(files, gazeFile('aoi_metrics', 'a.csv', text)).status).toBe('duplicate_file');
    const different = addGazeFile(files, gazeFile('fixations', 'b.csv', fixationCsv(segmentRows(first.hebrewRef, 's2', 1, 2, 0))));
    expect(different.status).toBe('added');
  });

  it('does not add a file that could not be read', () => {
    expect(addGazeFile([], gazeFile('fixations', 'empty.csv', ''))).toEqual({ status: 'unreadable', issue: 'empty' });
  });
});

describe('gaze categories', () => {
  it('lets the mapping column decide off-book and missing mapping, and the label only on the book', () => {
    expect(categorizeFixation('print', 'yes')).toEqual({ category: 'print' });
    expect(categorizeFixation('other_page', 'yes')).toEqual({ category: 'other_page' });
    expect(categorizeFixation('other_page', 'no')).toEqual({ category: 'off_book' });
    expect(categorizeFixation('other_page', 'missing')).toEqual({ category: 'mapping_missing' });
    expect(categorizeFixation('unknown', 'yes')).toEqual({ category: 'unknown' });
    expect(categorizeFixation('other_print', 'yes')).toEqual({ category: 'other_print' });
    expect(categorizeFixation('other_print', 'no')).toEqual({ quarantine: 'label_conflicts_with_mapping' });
    expect(categorizeFixation('mapping_missing', 'yes')).toEqual({ quarantine: 'label_conflicts_with_mapping' });
    expect(categorizeFixation('print', 'no')).toEqual({ quarantine: 'label_conflicts_with_mapping' });
    expect(categorizeFixation('illustration', 'missing')).toEqual({ quarantine: 'label_conflicts_with_mapping' });
    expect(categorizeFixation('off_book', 'yes')).toEqual({ quarantine: 'label_conflicts_with_mapping' });
    expect(categorizeFixation('multiple', 'yes')).toEqual({ quarantine: 'multiple_labels' });
    expect(categorizeFixation('off_book', null)).toEqual({ category: 'off_book' });
  });

  it('keeps missing mapping, off-book and gaze outside the AOIs apart and sums only the rows it can trust', () => {
    const rows: FixationRowSpec[] = [
      { recording: first.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 100, label: 'PRINT' },
      { recording: first.hebrewRef, section: 's1', fixation: '2', start: 100, duration: 200, label: 'ILLUSTRATION' },
      { recording: first.hebrewRef, section: 's1', fixation: '3', start: 300, duration: 40, label: 'OTHER' },
      { recording: first.hebrewRef, section: 's1', fixation: '4', start: 340, duration: 50, label: '', onReference: 'no' },
      { recording: first.hebrewRef, section: 's1', fixation: '5', start: 390, duration: 60, label: '', onReference: '' },
      { recording: first.hebrewRef, section: 's1', fixation: '6', start: 450, duration: 70, label: 'PRINT', onReference: 'no' },
    ];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
    const result = section(analyze([file], approveAll([file], rows, imageOfFirst)).sections, first.hebrewRef, 's1');
    expect(result.totals).toEqual({
      print: { count: 1, ms: 100 },
      illustration: { count: 1, ms: 200 },
      other_print: { count: 0, ms: 0 },
      other_page: { count: 1, ms: 40 },
      off_book: { count: 1, ms: 50 },
      mapping_missing: { count: 1, ms: 60 },
      unknown: { count: 0, ms: 0 },
    });
    expect(result.quarantinedRowCount).toBe(1);
    expect(result.flags).toContain('rows_quarantined');
    expect(result.counted).toBe(true);
  });

  it('quarantines a row whose label was not assigned, and one with an invalid duration or start', () => {
    const file = gazeFile(
      'fixations',
      'f.csv',
      fixationCsv([
        { recording: first.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 100, label: 'MYSTERY' },
        { recording: first.hebrewRef, section: 's1', fixation: '2', start: 100, duration: '1,5', label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '3', start: 200, duration: -4, label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '4', start: 'soon', duration: 5, label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '', start: 300, duration: 5, label: 'PRINT' },
      ]),
    );
    const analysis = analyze([file], {});
    expect(listQuarantinedFixations(analysis).map((row) => [row.line, row.quarantine])).toEqual([
      [2, 'label_not_assigned'],
      [3, 'invalid_duration'],
      [4, 'invalid_duration'],
      [5, 'invalid_start'],
      [6, 'missing_key'],
    ]);
    // השורות המקוריות נשמרות כפי שהן.
    expect(file.table?.rows[1]?.[5]).toBe('1,5');
  });

  it('converts durations in the chosen unit before summing', () => {
    const rows: FixationRowSpec[] = [
      { recording: first.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 1_500_000, label: 'PRINT' },
      { recording: first.hebrewRef, section: 's1', fixation: '2', start: 2_000_000, duration: 2_250_000, label: 'ILLUSTRATION' },
    ];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
    const analysis = analyzeApproved(
      dataset,
      [file],
      canonicalSettings({ durationUnit: 'ns', startUnit: 'ns' }),
      approveAll([file], rows, imageOfFirst),
    );
    const result = section(analysis.sections, first.hebrewRef, 's1');
    expect(result.totals.print.ms).toBe(1.5);
    expect(result.totals.illustration.ms).toBe(2.25);
  });
});

describe('fixation identity', () => {
  it('quarantines a fixation that carries several labels, and an exact repeated row', () => {
    const file = gazeFile(
      'fixations',
      'f.csv',
      fixationCsv([
        { recording: first.hebrewRef, section: 's1', fixation: '7', start: 0, duration: 100, label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '7', start: 0, duration: 100, label: 'ILLUSTRATION' },
        { recording: first.hebrewRef, section: 's1', fixation: '8', start: 100, duration: 50, label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '8', start: 100, duration: 50, label: 'PRINT' },
        { recording: first.hebrewRef, section: 's1', fixation: '9', start: 150, duration: 30, label: 'PRINT;ILLUSTRATION' },
        { recording: first.hebrewRef, section: 's1', fixation: '10', start: 180, duration: 20, label: 'ILLUSTRATION' },
      ]),
    );
    const analysis = analyze([file], {
      [sectionKeyOf(file.sha256, first.hebrewRef, 'enr-1', 's1')]: approvedReview(first.hebrewImageId),
    });
    expect(listQuarantinedFixations(analysis).map((row) => [row.fixationId, row.quarantine])).toEqual([
      ['7', 'multiple_labels'],
      ['7', 'multiple_labels'],
      ['8', 'duplicate_fixation_row'],
      ['8', 'duplicate_fixation_row'],
      ['9', 'multiple_labels'],
    ]);
    const result = section(analysis.sections, first.hebrewRef, 's1');
    expect(result.totals.print).toEqual({ count: 0, ms: 0 });
    expect(result.totals.illustration).toEqual({ count: 1, ms: 20 });
    expect(analysis.fixations).toHaveLength(6);
  });

  it('does not treat the same fixation ID in two recordings as the same fixation', () => {
    const second = at(children, 1);
    const rows: FixationRowSpec[] = [
      { recording: first.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 100, label: 'PRINT' },
      { recording: second.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 100, label: 'PRINT' },
    ];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
    const analysis = analyze([file], {
      [sectionKeyOf(file.sha256, first.hebrewRef, 'enr-1', 's1')]: approvedReview(first.hebrewImageId),
      [sectionKeyOf(file.sha256, second.hebrewRef, 'enr-1', 's1')]: approvedReview(second.hebrewImageId),
    });
    expect(listQuarantinedFixations(analysis)).toEqual([]);
    expect(analysis.sections.map((entry) => [entry.conflicts, entry.counted])).toEqual([
      [[], true],
      [[], true],
    ]);
  });
});

describe('repeated runs and overlapping sections', () => {
  it('quarantines the same section imported from two different files until one is rejected', () => {
    const run1 = segmentRows(first.hebrewRef, 's1', 100, 300, 0);
    const run2 = [...segmentRows(first.hebrewRef, 's1', 100, 300, 0), { ...at(run1, 0), fixation: 'extra', start: 900 }];
    const fileA = gazeFile('fixations', 'run-1.csv', fixationCsv(run1));
    const fileB = gazeFile('fixations', 'run-2.csv', fixationCsv(run2));
    const reviews = approveAll([fileA, fileB], run1, imageOfFirst);
    const both = analyze([fileA, fileB], reviews);
    for (const file of [fileA, fileB]) {
      const result = section(both.sections, first.hebrewRef, 's1', file.sha256);
      expect(result.conflicts).toEqual(['repeated_run']);
      expect(result.counted).toBe(false);
    }

    const keyB = sectionKeyOf(fileB.sha256, first.hebrewRef, 'enr-1', 's1');
    const resolved = analyze([fileA, fileB], { ...reviews, [keyB]: { ...approvedReview(first.hebrewImageId), status: 'rejected' } });
    expect(section(resolved.sections, first.hebrewRef, 's1', fileA.sha256).counted).toBe(true);
    expect(section(resolved.sections, first.hebrewRef, 's1', fileB.sha256).conflicts).toEqual([]);
    expect(section(resolved.sections, first.hebrewRef, 's1', fileB.sha256).counted).toBe(false);
  });

  it('quarantines two sections of one recording that map overlapping fixation times', () => {
    const rows = [...segmentRows(first.hebrewRef, 's1', 100, 300, 0), ...segmentRows(first.hebrewRef, 's2', 100, 300, 350)];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
    const analysis = analyze([file], approveAll([file], rows, imageOfFirst));
    expect(section(analysis.sections, first.hebrewRef, 's1').conflicts).toEqual(['overlapping_sections']);
    expect(section(analysis.sections, first.hebrewRef, 's2').conflicts).toEqual(['overlapping_sections']);
    expect(analysis.sections.every((entry) => !entry.counted)).toBe(true);
  });

  it('quarantines two sections that map the same fixation, even without start times', () => {
    const rows: FixationRowSpec[] = [
      { recording: first.hebrewRef, enrichment: 'enr-a', section: 's1', fixation: '41', duration: 100, label: 'PRINT' },
      { recording: first.hebrewRef, enrichment: 'enr-b', section: 's1', fixation: '41', duration: 100, label: 'PRINT' },
    ];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
    const settings = canonicalSettings({
      fixationColumns: {
        recording_id: 'recording_id',
        enrichment_id: 'enrichment_id',
        section_id: 'section_id',
        fixation_id: 'fixation_id',
        duration: 'duration',
        aoi_label: 'aoi_label',
        on_reference: 'on_reference',
      },
      startUnit: null,
    });
    const analysis = analyzeApproved(dataset, [file], settings, approveAll([file], rows, imageOfFirst));
    expect(analysis.sections.map((entry) => entry.conflicts)).toEqual([['overlapping_sections'], ['overlapping_sections']]);
  });

  it('accepts adjacent sections, ignores off-book gaze, and resolves an overlap when one section is rejected', () => {
    const adjacent = [...segmentRows(first.hebrewRef, 's1', 100, 300, 0), ...segmentRows(first.hebrewRef, 's2', 100, 300, 400)];
    const offBook: FixationRowSpec = {
      recording: first.hebrewRef,
      section: 's2',
      fixation: 'gone',
      start: 50,
      duration: 100,
      label: '',
      onReference: 'no',
    };
    const file = gazeFile('fixations', 'f.csv', fixationCsv([...adjacent, offBook]));
    const reviews = approveAll([file], adjacent, imageOfFirst);
    const analysis = analyze([file], reviews);
    expect(analysis.sections.map((entry) => [entry.sectionId, entry.conflicts, entry.counted])).toEqual([
      ['s1', [], true],
      ['s2', [], true],
    ]);

    const overlapping = [...segmentRows(first.hebrewRef, 's1', 100, 300, 0), ...segmentRows(first.hebrewRef, 's2', 100, 300, 200)];
    const overlapFile = gazeFile('fixations', 'g.csv', fixationCsv(overlapping));
    const overlapReviews = approveAll([overlapFile], overlapping, imageOfFirst);
    overlapReviews[sectionKeyOf(overlapFile.sha256, first.hebrewRef, 'enr-1', 's2')] = {
      ...approvedReview(first.hebrewImageId),
      status: 'rejected',
    };
    const resolved = analyze([overlapFile], overlapReviews);
    expect(section(resolved.sections, first.hebrewRef, 's1').counted).toBe(true);
  });
});

describe('section review', () => {
  const rows = segmentRows(first.hebrewRef, 's1', 100, 300, 0);
  const file = gazeFile('fixations', 'f.csv', fixationCsv(rows));
  const key = sectionKeyOf(file.sha256, first.hebrewRef, 'enr-1', 's1');

  it('counts a section only after an explicit approval with a reference image and an AOI version', () => {
    const pending = section(analyze([file], {}).sections, first.hebrewRef, 's1');
    expect(pending.review.status).toBe('pending');
    expect(pending.blockers).toEqual(['reference_image_missing', 'aoi_version_missing']);
    expect(pending.counted).toBe(false);
    expect(pending.child?.code).toBe('001');
    expect(pending.printedLanguage).toBe('hebrew');

    const noVersion = analyze([file], { [key]: { ...approvedReview(first.hebrewImageId), aoiVersion: 'AOI 1' } });
    expect(section(noVersion.sections, first.hebrewRef, 's1').blockers).toEqual(['aoi_version_missing']);
    expect(section(analyze([file], { [key]: approvedReview(first.hebrewImageId) }).sections, first.hebrewRef, 's1').counted).toBe(true);
  });

  it('refuses a reference image of another book or language', () => {
    const result = section(analyze([file], { [key]: approvedReview(first.englishImageId) }).sections, first.hebrewRef, 's1');
    expect(result.blockers).toEqual(['reference_image_not_matching']);
    expect(result.counted).toBe(false);
  });

  it('blocks a recording that is not in the study, not classified, or classified with a deviating language', () => {
    const orphan = gazeFile('fixations', 'o.csv', fixationCsv(segmentRows('pc-unknown', 's1', 10, 20, 0)));
    expect(section(analyze([orphan], {}).sections, 'pc-unknown', 's1').blockers).toContain('recording_not_found');

    const unclassified: StudyDataset = {
      ...dataset,
      recordings: [
        ...dataset.recordings,
        recording('R-X', first.sessionId, null, { pupilCloudId: 'pc-x' }),
        recording('R-Y', first.sessionId, first.hebrew.id, {
          pupilCloudId: 'pc-y',
          classificationStatus: 'verified',
          observedStoryId: first.hebrew.storyId,
          observedPrintedLanguage: 'english',
        }),
      ],
    };
    const files = [
      gazeFile('fixations', 'x.csv', fixationCsv(segmentRows('pc-x', 's1', 10, 20, 0))),
      gazeFile('fixations', 'y.csv', fixationCsv(segmentRows('pc-y', 's1', 10, 20, 0))),
    ];
    const analysis = analyze(files, {}, unclassified);
    expect(section(analysis.sections, 'pc-x', 's1').blockers).toContain('recording_not_classified');
    expect(section(analysis.sections, 'pc-y', 's1').blockers).toContain('printed_language_deviation');
  });

  it('shows an unverified classification and an unapproved quality review as flags, not blockers', () => {
    const flagged: StudyDataset = {
      ...dataset,
      recordings: dataset.recordings.map((entry) =>
        entry.pupilCloudId === first.hebrewRef
          ? { ...entry, classificationStatus: 'pending', qualityReview: 'not_reviewed' }
          : entry,
      ),
    };
    const result = section(analyze([file], { [key]: approvedReview(first.hebrewImageId) }, flagged).sections, first.hebrewRef, 's1');
    expect(result.flags).toEqual(['classification_not_verified', 'quality_review_not_approved']);
    expect(result.counted).toBe(true);
  });

  it('rejects a file whose mapped column is missing and reads the others', () => {
    const other = gazeFile('fixations', 'other.csv', 'recording_id,section_id\r\npc,1\r\n');
    const analysis = analyze([file, other], { [key]: approvedReview(first.hebrewImageId) });
    expect(analysis.files.map((entry) => [entry.displayName, entry.issue, entry.issueField])).toEqual([
      ['f.csv', null, null],
      ['other.csv', 'missing_column', 'enrichment_id'],
    ]);
    expect(analysis.sections).toHaveLength(1);
  });
});

describe('reconciliation against the AOI metrics file', () => {
  const rows = [...segmentRows(first.hebrewRef, 's1', 100, 300, 0), ...segmentRows(first.hebrewRef, 's2', 50, 150, 1000)];
  const fixations = gazeFile('fixations', 'fixations.csv', fixationCsv(rows));
  const reviews = approveAll([fixations], rows, imageOfFirst);

  it('compares totals and never adds the metrics to the fixation sums', () => {
    const metrics = gazeFile(
      'aoi_metrics',
      'aoi_metrics.csv',
      metricsCsv([
        { recording: first.hebrewRef, section: 's1', label: 'PRINT', total: 100 },
        { recording: first.hebrewRef, section: 's1', label: 'ILLUSTRATION', total: 300 },
        { recording: first.hebrewRef, section: 's2', label: 'PRINT', total: 55 },
        { recording: first.hebrewRef, section: 's2', label: 'ILLUSTRATION', total: 150 },
        { recording: first.hebrewRef, section: 's9', label: 'PRINT', total: 5 },
      ]),
    );
    const analysis = analyze([fixations, metrics], reviews);
    const s1 = section(analysis.sections, first.hebrewRef, 's1');
    expect(s1.reconciliation.print).toEqual({ status: 'match', level: 'section', fixationMs: 100, metricsMs: 100 });
    expect(s1.totals.print.ms).toBe(100);
    const s2 = section(analysis.sections, first.hebrewRef, 's2');
    expect(s2.reconciliation.print).toEqual({ status: 'mismatch', level: 'section', fixationMs: 50, metricsMs: 55 });
    expect(s2.flags).toContain('reconciliation_mismatch');
    expect(s2.totals.print.ms).toBe(50);
    expect(s2.counted).toBe(true);
    expect(analysis.metricsOnlySectionCount).toBe(1);
  });

  it('reports a section missing from the metrics file, and a section in two metrics files as ambiguous', () => {
    const partial = metricsCsv([{ recording: first.hebrewRef, section: 's1', label: 'PRINT', total: 100 }]);
    const metricsA = gazeFile('aoi_metrics', 'a.csv', partial);
    const metricsB = gazeFile(
      'aoi_metrics',
      'b.csv',
      metricsCsv([{ recording: first.hebrewRef, section: 's1', label: 'PRINT', total: 99 }]),
    );
    const analysis = analyze([fixations, metricsA, metricsB], reviews);
    expect(section(analysis.sections, first.hebrewRef, 's1').reconciliation.print.status).toBe('ambiguous');
    expect(section(analysis.sections, first.hebrewRef, 's2').reconciliation.print.status).toBe('missing_in_metrics');
    expect(section(analysis.sections, first.hebrewRef, 's2').flags).toContain('reconciliation_incomplete');
  });

  it('says that no comparison was possible when no metrics file was selected', () => {
    const analysis = analyze([fixations], reviews);
    expect(section(analysis.sections, first.hebrewRef, 's1').reconciliation.print.status).toBe('not_provided');
  });
});

describe('synthetic demo gaze files', () => {
  it('build readable files with the scripted cases: two labels on one fixation, a mismatch and an English genuine zero', async () => {
    const { generateDemoDataset } = await import('../services/demoData');
    const { buildDemoGazeFiles, listDemoGazeRecordings } = await import('../services/demoGaze');
    const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
    const recordings = listDemoGazeRecordings(demo);
    expect(recordings).toHaveLength(8);
    const files = buildDemoGazeFiles(demo);
    const fixations = gazeFile('fixations', 'demo_fixations.csv', files.fixations);
    const metrics = gazeFile('aoi_metrics', 'demo_aoi_metrics.csv', files.aoiMetrics);
    const settings = canonicalSettings({
      labelAssignments: { PRINT: 'print', ILLUSTRATION: 'illustration', BACKGROUND: 'other_page', '': 'other_page' },
      onReferenceAssignments: { true: 'yes', false: 'no', '': 'missing' },
    });
    const analysis = analyzeGazeImport(demo, [fixations, metrics], settings, {});
    expect(analysis.sections).toHaveLength(16);
    expect(analysis.sections.every((entry) => entry.recording !== null && entry.conflicts.length === 0)).toBe(true);
    expect(listQuarantinedFixations(analysis).map((row) => row.quarantine)).toEqual(['multiple_labels', 'multiple_labels']);
    expect(analysis.sections.filter((entry) => entry.flags.includes('reconciliation_mismatch'))).toHaveLength(1);
    const totals = analysis.sections.map((entry) => entry.totals);
    expect(totals.every((entry) => entry.off_book.count === 1 && entry.mapping_missing.count === 1)).toBe(true);
    const zero = at(recordings, recordings.length - 1);
    expect(zero.language).toBe('english');
    const zeroSections = analysis.sections.filter((entry) => entry.recordingRef === zero.recording.pupilCloudId);
    expect(zeroSections.map((entry) => entry.totals.print.ms)).toEqual([0, 0]);
    expect(zeroSections.every((entry) => entry.totals.illustration.ms > 0)).toBe(true);
  });
});
