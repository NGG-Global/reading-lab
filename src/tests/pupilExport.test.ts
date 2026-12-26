import { describe, expect, it } from 'vitest';
import type { GazeSectionReview, StudyDataset } from '../models';
import {
  assessAnalysis,
  buildH1Rows,
  buildMasterRows,
  MASTER_EXPORT_HEADERS,
  type AnalysisOptions,
} from '../services/analysisExports';
import {
  analyzeGazeImport,
  findReferenceMatches,
  listQuarantinedFixations,
  type GazeAnalysis,
  type GazeSectionSummary,
} from '../services/gazeImport';
import {
  addPupilGroups,
  analyzePupilGroup,
  normalizePupilHeader,
  readPupilZip,
  recognizePupilHeaders,
  recordingLabelKey,
  trimPupilCell,
  type PupilExportGroup,
} from '../services/pupilExport';
import { absNs, decimalToNs, msToNs, nsToMs, parseIntegerNs } from '../utils/exactTime';
import { at } from './fixtures';
import {
  analyzeApproved,
  approvedReview,
  canonicalSettings,
  fixationCsv,
  gazeDataset,
  gazeFile,
  stampApprovals,
} from './gazeFixtures';
import {
  AOI_FIXATION_HEADERS,
  AOI_METRICS_HEADERS,
  aoiFixationsCsv,
  aoiMetricsCsv,
  BASE_NS,
  confirmed,
  csvText,
  deepText,
  enrichmentFolder,
  groupByFolder,
  LABELS,
  NATIVE_ASSIGNMENTS,
  nativeFixations,
  NS_PER_MS,
  pupilState,
  readGroups,
  readNative,
  RECORDING_NAME_SENTINEL,
  referenceSha,
  RIM_FIXATION_HEADERS,
  rimFixationsCsv,
  sectionsCsv,
  sourceEntries,
  withImageSha,
  type NativeFixation,
} from './pupilFixtures';
import { buildZip } from './zipFixture';

/*
 * ייבוא מקורי של ייצוא Pupil Cloud (שלב 13B): זיהוי הקבצים, קריאה מדויקת של הזמנים,
 * הצירוף בהיקף הנכון, שבע הקטגוריות, ההסגר, ההשוואה לקובץ הסיכומים, שיוך תמונת הייחוס
 * והחישוב שנבדק ביד. כל הקבצים סינתטיים ונבנים בקוד הבדיקה.
 */

const { dataset: base, children } = gazeDataset(['001', '002']);
const first = at(children, 0);
const second = at(children, 1);
const settings = canonicalSettings({ pupilLabelAssignments: NATIVE_ASSIGNMENTS });
const VERIFIED: AnalysisOptions = { sessionSelections: {}, cdiScoringVerified: true };

/** מערך הנתונים, כשתמונת הייחוס של כל שפה זהה בתוכנה לתמונה שבתיקייה בעלת אותו שם. */
function datasetWithReferences(source: StudyDataset = base): StudyDataset {
  let dataset = source;
  for (const entry of children) {
    dataset = withImageSha(dataset, entry.hebrewImageId, referenceSha('rim_he'));
    dataset = withImageSha(dataset, entry.englishImageId, referenceSha('rim_en'));
  }
  return dataset;
}

/** סקירה מאושרת של מקטע מקורי: תמונת הייחוס נקבעת בשיוך התיקייה, לא כאן. */
function nativeApproval(aoiVersion = 'AOI-1'): GazeSectionReview {
  return { status: 'approved', referenceImageId: null, aoiVersion, reviewerCode: 'RA-01', approvedFingerprint: null, rejectionReason: null, persisted: null };
}

function approveSections(analysis: GazeAnalysis): Record<string, GazeSectionReview> {
  return Object.fromEntries(analysis.sections.map((section) => [section.key, nativeApproval()]));
}

function confirmAll(groups: readonly PupilExportGroup[], dataset: StudyDataset) {
  const confirmations = Object.fromEntries(
    groups.flatMap((group) => {
      const [match] = group.referenceImage === null ? [] : findReferenceMatches(dataset, group.referenceImage.sha256);
      return match === undefined ? [] : [[group.id, confirmed(match.imageId)]];
    }),
  );
  return pupilState(groups, confirmations);
}

/** ניתוח שבו כל המקטעים מאושרים על הפרשנות הנוכחית וכל התיקיות משויכות לפי גיבוב. */
function analyzeNative(groups: readonly PupilExportGroup[], dataset: StudyDataset = datasetWithReferences()) {
  const pupil = confirmAll(groups, dataset);
  const pending = analyzeGazeImport(dataset, [], settings, {}, pupil);
  return analyzeApproved(dataset, [], settings, approveSections(pending), pupil);
}

function sectionOf(sections: readonly GazeSectionSummary[], recordingRef: string, sectionId: string, groupId?: string) {
  const found = sections.find(
    (entry) =>
      entry.recordingRef === recordingRef &&
      entry.sectionId === sectionId &&
      (groupId === undefined || entry.groupId === groupId),
  );
  if (found === undefined) throw new Error(`section ${recordingRef}/${sectionId} not found`);
  return found;
}

function categories(analysis: ReturnType<typeof analyzePupilGroup>) {
  return analysis.records.map((record) => [record.fixationId, record.category ?? record.quarantine]);
}

async function singleGroup(rows: readonly NativeFixation[], options: Parameters<typeof enrichmentFolder>[2] = {}) {
  const [group] = await readGroups(enrichmentFolder('rim_he', rows, options));
  if (group === undefined) throw new Error('no group');
  return group;
}

/* ---------- זמנים מדויקים ---------- */

describe('exact nanosecond time', () => {
  it('reads integer nanoseconds without precision loss above 2^53', () => {
    const value = parseIntegerNs('1766210000000000001');
    expect(value).toBe(1_766_210_000_000_000_001n);
    expect(Number('1766210000000000001')).toBe(Number('1766210000000000000'));
    expect((value ?? 0n) - 1_766_210_000_000_000_000n).toBe(1n);
    expect(parseIntegerNs('1.5')).toBeNull();
    expect(parseIntegerNs('1e18')).toBeNull();
    expect(parseIntegerNs('')).toBeNull();
    expect(parseIntegerNs(' 12')).toBeNull();
  });

  it('converts decimal durations to nanoseconds exactly, with exponents and half-away-from-zero rounding', () => {
    expect(decimalToNs('240', 'ms')).toBe(240_000_000n);
    expect(decimalToNs('0.000001', 'ms')).toBe(1n);
    expect(decimalToNs('0.0000005', 'ms')).toBe(1n);
    expect(decimalToNs('0.0000004', 'ms')).toBe(0n);
    expect(decimalToNs('-0.0000005', 'ms')).toBe(-1n);
    expect(decimalToNs('1.5e3', 'ms')).toBe(1_500_000_000n);
    expect(decimalToNs('2.5', 's')).toBe(2_500_000_000n);
    expect(decimalToNs('.25', 'us')).toBe(250n);
    expect(decimalToNs('1766210000000000001', 'ns')).toBe(1_766_210_000_000_000_001n);
    for (const invalid of ['', '.', '1,5', 'NaN', 'Infinity', '1e400', '1 0', '--1']) {
      expect(decimalToNs(invalid, 'ms')).toBeNull();
    }
  });

  it('converts only small differences back to milliseconds', () => {
    expect(nsToMs(1_500_000n)).toBe(1.5);
    expect(msToNs(0.25)).toBe(250_000n);
    expect(absNs(-5n)).toBe(5n);
  });
});

/* ---------- זיהוי הקבצים ---------- */

describe('recognising documented files', () => {
  it('recognises the documented fixation, AOI and metrics headers and nothing else', () => {
    expect(recognizePupilHeaders([...RIM_FIXATION_HEADERS])).toMatchObject({
      kind: 'fixations',
      variant: 'reference_image',
      issue: null,
    });
    expect(recognizePupilHeaders([...AOI_FIXATION_HEADERS]).kind).toBe('aoi_fixations');
    expect(recognizePupilHeaders([...AOI_METRICS_HEADERS]).kind).toBe('aoi_metrics');
    const surface = [...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation detected on surface', 'fixation x [normalized]', 'fixation y [normalized]'];
    expect(recognizePupilHeaders(surface)).toMatchObject({ kind: 'fixations', variant: 'surface' });
    expect(recognizePupilHeaders([...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation status'])).toMatchObject({
      kind: 'fixations',
      variant: 'manual',
    });
    const raw = [...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation x [px]', 'fixation y [px]', 'azimuth [deg]', 'elevation [deg]'];
    expect(recognizePupilHeaders(raw).kind).toBe('raw_fixations');
    expect(recognizePupilHeaders(['participant', 'score']).kind).toBe('unrecognized');
  });

  it('folds Unicode whitespace, zero-width characters and letter case in headers', () => {
    expect(normalizePupilHeader('\u00A0Section\u2009ID ')).toBe('section id');
    expect(normalizePupilHeader('fixation\u200Bid')).toBe('fixation id');
    expect(normalizePupilHeader('Start  Timestamp [NS]')).toBe('start timestamp [ns]');
    expect(trimPupilCell('\u00A0pc-001-he\u202F')).toBe('pc-001-he');
    const headers = ['Section\u00A0Id', ' Recording ID', 'FIXATION id', 'start timestamp\u2009[ns]', 'end timestamp [ns]', 'duration [ms]', 'Fixation detected in reference image', 'fixation x [px]', 'fixation y [px]'];
    expect(recognizePupilHeaders(headers)).toMatchObject({ kind: 'fixations', variant: 'reference_image' });
  });

  it('reports a partial match with its missing columns, and refuses duplicated or ambiguous headers', () => {
    const partial = recognizePupilHeaders(['label id', 'aoi label', 'section id', 'recording id', 'fixation id']);
    expect(partial).toMatchObject({
      kind: 'unrecognized',
      partialKind: 'aoi_fixations',
      missingColumns: ['fixation duration [ms]'],
      issue: 'missing_columns',
    });
    const duplicated = recognizePupilHeaders([...AOI_FIXATION_HEADERS, 'label id']);
    expect(duplicated).toMatchObject({ kind: 'unrecognized', issue: 'duplicate_columns', partialKind: 'aoi_fixations' });
  });

  it('accepts aoi_metrics.csv without a section id, and never reads the recording name', async () => {
    expect(AOI_METRICS_HEADERS).not.toContain('section id');
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['illustration', 380],
    ]);
    const group = await singleGroup(rows);
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(analysis.hasMetricsFile).toBe(true);
    expect(analysis.metrics.get(recordingLabelKey(first.hebrewRef, LABELS.text.id))).toEqual({
      ms: 240,
      count: 1,
      rows: 1,
      invalid: false,
    });
    const gaze = analyzeNative([group]);
    const visible = { records: analysis.records, labels: gaze.pupilLabels, sections: gaze.sections, metrics: analysis.metrics };
    expect(deepText(visible)).not.toContain(RECORDING_NAME_SENTINEL);
  });

  it('reads files with a byte order mark, CRLF line ends and quoted fields', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['illustration', 380],
    ]);
    const quoted = { bom: true, quoteAll: true };
    const group = at(
      await readGroups({
        'rim_he/fixations.csv': rimFixationsCsv(rows, quoted),
        'rim_he/aoi_fixations.csv': aoiFixationsCsv(rows, quoted),
        'rim_he/aoi_metrics.csv': aoiMetricsCsv(rows, {}, quoted),
      }),
      0,
    );
    expect(group.files.filter((file) => file.issue === null).map((file) => file.kind).sort()).toEqual([
      'aoi_fixations',
      'aoi_metrics',
      'fixations',
    ]);
    expect(categories(analyzePupilGroup(group, NATIVE_ASSIGNMENTS))).toEqual([
      ['1', 'print'],
      ['2', 'illustration'],
    ]);
  });

  it('joins identifiers padded with Unicode whitespace to the same fixation', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [['text', 240]]);
    const padded = rows.map((row) => ({ ...row, recording: `\u00A0${row.recording}\u2009`, fixation: ` ${row.fixation}` }));
    const group = at(
      await readGroups({
        'rim_he/fixations.csv': rimFixationsCsv(padded),
        'rim_he/aoi_fixations.csv': aoiFixationsCsv(rows),
      }),
      0,
    );
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(categories(analysis)).toEqual([['1', 'print']]);
    expect(at(analysis.records, 0).recordingRef).toBe(first.hebrewRef);
  });
});

/* ---------- מקורות הבחירה ---------- */

describe('selecting files, folders and archives', () => {
  const he = nativeFixations(first.hebrewRef, 'sec-he', [['text', 240]]);
  const en = nativeFixations(first.englishRef, 'sec-en', [['illustration', 300]]);

  it('treats files selected together as one enrichment folder', async () => {
    const files = enrichmentFolder('', he, { referenceMarker: 'rim_he' });
    const result = await readNative(files, 'files');
    expect(result.groups).toHaveLength(1);
    expect(at(result.groups, 0)).toMatchObject({ folder: '', source: 'files', issues: [] });
  });

  it('groups a folder selection by enrichment folder and ignores raw recording folders, hidden and unused files', async () => {
    const raw = csvText(
      [...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation x [px]', 'fixation y [px]', 'azimuth [deg]', 'elevation [deg]'],
      [],
    );
    const spy = sourceEntries({
      ...enrichmentFolder('export/rim_he', he, { referenceMarker: 'rim_he' }),
      ...enrichmentFolder('export/rim_en', en, { referenceMarker: 'rim_en' }),
      'export/rim_he/gaze.csv': 'section id,recording id,timestamp [ns]\r\n',
      'export/rim_he/blinks.csv': 'anything',
      'export/rim_he/info.json': '{}',
      'export/raw_recording/fixations.csv': raw,
      'export/raw_recording/gaze.csv': 'x',
      'export/.DS_Store': 'x',
      '__MACOSX/export/rim_he/._fixations.csv': 'x',
    });
    const { readPupilEntries } = await import('../services/pupilExport');
    const result = await readPupilEntries(spy.entries, 'folder');
    expect(result.groups.map((group) => group.folder)).toEqual(['export/rim_en', 'export/rim_he']);
    expect(result.ignoredFolders).toEqual([{ folder: 'export/raw_recording', fileCount: 2 }]);
    expect(result.hiddenEntryCount).toBe(2);
    expect(spy.readPaths).not.toContain('export/rim_he/gaze.csv');
    expect(spy.readPaths).not.toContain('export/rim_he/blinks.csv');
    expect(spy.readPaths).not.toContain('export/rim_he/info.json');
    expect(spy.readPaths.some((path) => path.includes('__MACOSX') || path.endsWith('.DS_Store'))).toBe(false);
    const heGroup = groupByFolder(result.groups, 'export/rim_he');
    expect(heGroup.files.find((file) => file.name === 'gaze.csv')?.kind).toBe('gaze');
  });

  it('reads several enrichment folders from one ZIP archive', async () => {
    const encoder = new TextEncoder();
    const files = {
      ...enrichmentFolder('rim_he', he, { referenceMarker: 'rim_he' }),
      ...enrichmentFolder('rim_en', en, { referenceMarker: 'rim_en' }),
    };
    const zip = buildZip(
      Object.entries(files).map(([name, content]) => ({
        name,
        data: typeof content === 'string' ? encoder.encode(content) : content,
      })),
    );
    const result = await readPupilZip(zip.bytes, 'synthetic_export.zip');
    expect(result.issue).toBeNull();
    expect(result.groups.map((group) => [group.folder, group.source, group.archiveName])).toEqual([
      ['rim_en', 'zip', 'synthetic_export.zip'],
      ['rim_he', 'zip', 'synthetic_export.zip'],
    ]);
    expect(groupByFolder(result.groups, 'rim_he').issues).toEqual([]);
  });

  it('keeps the hash of the reference image, and no bytes of a file that is not an image', async () => {
    const group = groupByFolder(await readGroups(enrichmentFolder('rim_he', he)), 'rim_he');
    expect(group.referenceImage).toEqual({
      path: 'rim_he/reference_image.png',
      sha256: referenceSha('rim_he'),
      byteSize: expect.any(Number) as number,
      format: 'png',
      // הבתים הסינתטיים אינם כותרת PNG תקינה: המידות אינן ידועות (שלב 16).
      widthPx: null,
      heightPx: null,
      bytes: null,
    });
  });

  it('reports what an incomplete folder lacks', async () => {
    const group = groupByFolder(
      await readGroups(enrichmentFolder('rim_he', he, { referenceMarker: null, omit: ['aoi_metrics', 'sections'] })),
      'rim_he',
    );
    expect(group.issues).toEqual(['aoi_metrics_missing', 'sections_missing', 'reference_image_missing']);
  });

  it('refuses a duplicate folder, a repeated fixations file and a file already used by the generic mapping', async () => {
    const groups = await readGroups({
      ...enrichmentFolder('rim_he', he),
      ...enrichmentFolder('rim_he_copy', he),
    });
    const added = addPupilGroups([], new Set(), groups);
    expect(added.outcomes.map((outcome) => [outcome.group.folder, outcome.status])).toEqual([
      ['rim_he', 'added'],
      ['rim_he_copy', 'duplicate'],
    ]);
    expect(added.groups).toHaveLength(1);
    const again = addPupilGroups(added.groups, new Set(), groups.slice(0, 1));
    expect(again.outcomes.map((outcome) => outcome.status)).toEqual(['duplicate']);

    const generic = gazeFile('fixations', 'f.csv', rimFixationsCsv(he));
    const fromGeneric = addPupilGroups([], new Set([generic.sha256]), groups.slice(0, 1));
    expect(fromGeneric.outcomes.map((outcome) => outcome.status)).toEqual(['duplicate']);
  });

  it('does not treat identical empty AOI files of two enrichments as duplicates', async () => {
    const emptyAoi = csvText(AOI_FIXATION_HEADERS, []);
    const groups = await readGroups({
      'a/fixations.csv': rimFixationsCsv(he),
      'a/aoi_fixations.csv': emptyAoi,
      'b/fixations.csv': rimFixationsCsv(en),
      'b/aoi_fixations.csv': emptyAoi,
    });
    const added = addPupilGroups([], new Set(), groups);
    expect(added.outcomes.map((outcome) => [outcome.status, outcome.duplicateFileCount])).toEqual([
      ['added', 0],
      ['added', 0],
    ]);
    expect(at(added.groups, 0).issues).toContain('aoi_fixations_empty');
  });
});

/* ---------- הצירוף והקטגוריות ---------- */

describe('joining fixations to AOI assignments', () => {
  const pattern = nativeFixations(first.hebrewRef, 'sec-1', [
    ['text', 240],
    ['illustration', 380],
    ['page_number', 120],
    ['text_in_page', 150],
    ['page', 160],
    ['off', 220],
    ['unmapped', 200],
    ['both', 150],
  ]);

  it('derives the seven categories from the mapping column and explicitly assigned labels', async () => {
    const analysis = analyzePupilGroup(await singleGroup(pattern), NATIVE_ASSIGNMENTS);
    expect(categories(analysis)).toEqual([
      ['1', 'print'],
      ['2', 'illustration'],
      ['3', 'other_print'],
      ['4', 'print'],
      ['5', 'other_page'],
      ['6', 'off_book'],
      ['7', 'mapping_missing'],
      ['8', 'ambiguous_assignment'],
    ]);
  });

  it('calls gaze on the image "unknown" without AOI results, never illustration or off-book', async () => {
    const withoutAoi = analyzePupilGroup(await singleGroup(pattern, { omit: ['aoi_fixations', 'aoi_metrics'] }), NATIVE_ASSIGNMENTS);
    expect(categories(withoutAoi)).toEqual([
      ['1', 'unknown'],
      ['2', 'unknown'],
      ['3', 'unknown'],
      ['4', 'unknown'],
      ['5', 'unknown'],
      ['6', 'off_book'],
      ['7', 'mapping_missing'],
      ['8', 'unknown'],
    ]);
    const group = await readGroups({
      'rim_he/fixations.csv': rimFixationsCsv(pattern),
      'rim_he/aoi_fixations.csv': csvText(AOI_FIXATION_HEADERS, []),
    });
    expect(categories(analyzePupilGroup(at(group, 0), NATIVE_ASSIGNMENTS)).slice(0, 2)).toEqual([
      ['1', 'unknown'],
      ['2', 'unknown'],
    ]);
  });

  it('calls on-image gaze of a section without any AOI row "unknown", while AOI rows exist elsewhere', async () => {
    const other = nativeFixations(first.hebrewRef, 'sec-2', [['page', 100]], BASE_NS + 60_000n * NS_PER_MS, 9);
    const group = at(
      await readGroups({
        'rim_he/fixations.csv': rimFixationsCsv([...pattern, ...other]),
        'rim_he/aoi_fixations.csv': aoiFixationsCsv(pattern),
      }),
      0,
    );
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(analysis.records.find((record) => record.sectionId === 'sec-2')?.category).toBe('unknown');
    expect(analysis.records.find((record) => record.fixationId === '5')?.category).toBe('other_page');
  });

  it('quarantines a fixation with a label that was not assigned, and ignores a label marked as not classifying', async () => {
    const { [LABELS.pageNumber.id]: _omitted, ...withoutPageNumber } = NATIVE_ASSIGNMENTS;
    const analysis = analyzePupilGroup(await singleGroup(pattern), withoutPageNumber);
    expect(analysis.records.find((record) => record.fixationId === '3')?.quarantine).toBe('label_not_assigned');
    expect(analysis.records.find((record) => record.fixationId === '4')?.category).toBe('print');
    const onlyWholePage = nativeFixations(first.hebrewRef, 'sec-1', [['text_in_page', 100]]).map((row) => ({
      ...row,
      labels: [{ label: LABELS.wholePage }],
    }));
    expect(categories(analyzePupilGroup(await singleGroup(onlyWholePage), NATIVE_ASSIGNMENTS))).toEqual([['1', 'other_page']]);
  });

  it('joins within recording and section only: the same fixation id elsewhere is another fixation', async () => {
    const he = nativeFixations(first.hebrewRef, 'sec-1', [['text', 240]]);
    const en = nativeFixations(first.englishRef, 'sec-9', [['page', 300]]);
    const group = at(
      await readGroups({
        'rim/fixations.csv': rimFixationsCsv([...he, ...en]),
        'rim/aoi_fixations.csv': aoiFixationsCsv(he),
      }),
      0,
    );
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(analysis.records.map((record) => [record.recordingRef, record.fixationId, record.category])).toEqual([
      [first.hebrewRef, '1', 'print'],
      [first.englishRef, '1', 'unknown'],
    ]);
  });

  it('quarantines inconsistent durations between files and against the timestamps, within documented tolerances', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['text', 240],
      ['illustration', 300],
      ['illustration', 300],
      ['text', 200],
    ]);
    const edited: NativeFixation[] = rows.map((row) => {
      switch (row.fixation) {
        case '1':
          return { ...row, labels: [{ label: LABELS.text, durationMs: '240.5' }] };
        case '2':
          return { ...row, labels: [{ label: LABELS.text, durationMs: '240.0005' }] };
        case '3':
          return { ...row, durationMs: '305' };
        case '4':
          return { ...row, durationMs: '300.9' };
        default:
          return row;
      }
    });
    const analysis = analyzePupilGroup(await singleGroup(edited), NATIVE_ASSIGNMENTS);
    expect(categories(analysis)).toEqual([
      ['1', 'inconsistent_duration'],
      ['2', 'print'],
      ['3', 'duration_inconsistent_with_timestamps'],
      ['4', 'illustration'],
      ['5', 'print'],
    ]);
  });

  it('quarantines one label with two different AOI durations, and counts an identical repeated AOI row once', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['illustration', 300],
    ]);
    const aoi = csvText(AOI_FIXATION_HEADERS, [
      [LABELS.text.id, 'Text', 'sec-1', first.hebrewRef, '1', '240'],
      [LABELS.text.id, 'Text', 'sec-1', first.hebrewRef, '1', '250'],
      [LABELS.illustration.id, 'Illustration', 'sec-1', first.hebrewRef, '2', '300'],
      [LABELS.illustration.id, 'Illustration', 'sec-1', first.hebrewRef, '2', '300'],
    ]);
    const group = at(await readGroups({ 'rim/fixations.csv': rimFixationsCsv(rows), 'rim/aoi_fixations.csv': aoi }), 0);
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(categories(analysis)).toEqual([
      ['1', 'inconsistent_duration'],
      ['2', 'illustration'],
    ]);
    expect(analysis.duplicateAoiRowCount).toBe(1);
    expect(analysis.aoiTotals.get(recordingLabelKey(first.hebrewRef, LABELS.illustration.id))).toEqual({ ms: 300, count: 1 });
  });

  it('quarantines every row of a repeated fixation, so a physical fixation is never counted twice', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['illustration', 300],
    ]);
    const repeated = [...rows, { ...at(rows, 0) }];
    const analysis = analyzePupilGroup(await singleGroup(repeated), NATIVE_ASSIGNMENTS);
    expect(categories(analysis)).toEqual([
      ['1', 'duplicate_fixation_row'],
      ['2', 'illustration'],
      ['1', 'duplicate_fixation_row'],
    ]);
  });

  it('quarantines mapping values it cannot interpret and AOI rows that contradict the mapping', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 100],
      ['text', 100],
      ['text', 100],
      ['off', 100],
    ]);
    const edited: NativeFixation[] = rows.map((row) => {
      switch (row.fixation) {
        case '1':
          return { ...row, detected: 'yes' };
        case '2':
          return { ...row, x: '', y: '' };
        case '3':
          return { ...row, y: '' };
        default:
          return { ...row, labels: [{ label: LABELS.text }] };
      }
    });
    expect(categories(analyzePupilGroup(await singleGroup(edited), NATIVE_ASSIGNMENTS))).toEqual([
      ['1', 'unrecognized_mapping_value'],
      ['2', 'inconsistent_mapping'],
      ['3', 'inconsistent_mapping'],
      ['4', 'aoi_conflicts_with_mapping'],
    ]);
  });

  it('reads the documented status of the Manual Mapper', async () => {
    const headers = [...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation status'];
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 100],
      ['off', 100],
      ['unmapped', 100],
      ['text', 100],
    ]);
    const statuses = ['True', 'False', 'Not mapped', 'maybe'];
    const text = csvText(
      headers,
      rows.map((row, index) => [row.section, row.recording, row.fixation, row.start, row.end, row.durationMs, statuses[index] ?? '']),
    );
    const group = at(await readGroups({ 'manual/fixations.csv': text, 'manual/aoi_fixations.csv': aoiFixationsCsv(rows.slice(0, 1)) }), 0);
    const analysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(analysis.variant).toBe('manual');
    expect(categories(analysis)).toEqual([
      ['1', 'print'],
      ['2', 'off_book'],
      ['3', 'mapping_missing'],
      ['4', 'unrecognized_mapping_value'],
    ]);
  });
});

/* ---------- ממצאים ברמת המקטע ---------- */

describe('section findings of a native export', () => {
  it('quarantines a section with an AOI row whose fixation is not in that section (unverified join)', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [['text', 240]]);
    const aoi = csvText(AOI_FIXATION_HEADERS, [
      [LABELS.text.id, 'Text', 'sec-1', first.hebrewRef, '1', '240'],
      [LABELS.text.id, 'Text', 'sec-1', first.hebrewRef, '99', '100'],
      [LABELS.text.id, 'Text', 'sec-missing', first.hebrewRef, '1', '100'],
    ]);
    const group = at(await readGroups({ 'rim_he/fixations.csv': rimFixationsCsv(rows), 'rim_he/aoi_fixations.csv': aoi }), 0);
    const pupilAnalysis = analyzePupilGroup(group, NATIVE_ASSIGNMENTS);
    expect(pupilAnalysis.unmatchedAoiRowCount).toBe(1);
    const section = sectionOf(analyzeNative([group]).sections, first.hebrewRef, 'sec-1');
    expect(section.conflicts).toEqual(['unverified_join']);
    expect(section.orphanAoiRowCount).toBe(1);
    expect(section.counted).toBe(false);
  });

  it('quarantines sections whose identifiers disagree, and those missing from a readable sections.csv', async () => {
    const a = nativeFixations(first.hebrewRef, 'sec-x', [['text', 240]]);
    const b = nativeFixations(second.hebrewRef, 'sec-x', [['text', 240]]);
    const c = nativeFixations(first.hebrewRef, 'sec-y', [['text', 240]], BASE_NS + 60_000n * NS_PER_MS, 2);
    const group = at(
      await readGroups({
        'rim/fixations.csv': rimFixationsCsv([...a, ...b, ...c]),
        'rim/aoi_fixations.csv': aoiFixationsCsv([...a, ...b, ...c]),
        'rim/sections.csv': sectionsCsv([...a, ...b]),
      }),
      0,
    );
    const analysis = analyzeNative([group], base);
    expect(sectionOf(analysis.sections, first.hebrewRef, 'sec-x').conflicts).toContain('inconsistent_identifiers');
    expect(sectionOf(analysis.sections, second.hebrewRef, 'sec-x').conflicts).toContain('inconsistent_identifiers');
    expect(sectionOf(analysis.sections, first.hebrewRef, 'sec-y').conflicts).toContain('inconsistent_identifiers');
    expect(at(analysis.pupilGroups, 0).analysis.sectionsNotListed).toBe(1);
  });

  it('does not use a sections.csv whose identifier columns are not found, and says so', async () => {
    const rows = nativeFixations(first.hebrewRef, 'sec-1', [['text', 240]]);
    const group = at(
      await readGroups({
        ...enrichmentFolder('rim_he', rows, { omit: ['sections'] }),
        'rim_he/sections.csv': csvText(['id', 'start'], [['sec-other', '0']]),
      }),
      0,
    );
    expect(group.issues).toContain('sections_unverified');
    const analysis = analyzeNative([group]);
    expect(at(analysis.pupilGroups, 0).analysis.sectionsFile).toBe('unverified');
    expect(sectionOf(analysis.sections, first.hebrewRef, 'sec-1').conflicts).toEqual([]);
  });

  it('quarantines the same section in two enrichment runs until one is rejected, and counts it once', async () => {
    const run1 = nativeFixations(first.hebrewRef, 'sec-1', [
      ['text', 240],
      ['illustration', 760],
    ]);
    const run2 = run1.map((row) => (row.fixation === '2' ? { ...row, x: '413.0' } : row));
    const groups = await readGroups({
      ...enrichmentFolder('rim_he', run1),
      ...enrichmentFolder('rim_he_run2', run2, { referenceMarker: 'rim_he' }),
    });
    const both = analyzeNative(groups);
    const sections = both.sections.filter((section) => section.recordingRef === first.hebrewRef);
    expect(sections.map((section) => section.conflicts)).toEqual([['repeated_run'], ['repeated_run']]);
    expect(sections.some((section) => section.counted)).toBe(false);

    const dataset = datasetWithReferences();
    const pupil = confirmAll(groups, dataset);
    const [keep, drop] = sections;
    if (keep === undefined || drop === undefined) throw new Error('two sections expected');
    const resolved = analyzeApproved(
      dataset,
      [],
      settings,
      { [keep.key]: nativeApproval(), [drop.key]: { ...nativeApproval(), status: 'rejected' } },
      pupil,
    );
    const counted = resolved.sections.filter((section) => section.counted);
    expect(counted.map((section) => section.key)).toEqual([keep.key]);
    expect(at(counted, 0).totals.print.ms).toBe(240);
  });

  it('detects overlapping sections one nanosecond apart, beyond the precision of a JavaScript number', async () => {
    const end = BASE_NS + 100n * NS_PER_MS;
    expect(Number(end)).toBe(Number(end - 1n));
    const sectionA = nativeFixations(first.hebrewRef, 'sec-a', [['text', 100]], BASE_NS, 1);
    const touching = nativeFixations(first.hebrewRef, 'sec-b', [['illustration', 100]], end, 2);
    const overlapping = nativeFixations(first.hebrewRef, 'sec-b', [['illustration', 100]], end - 1n, 2);

    const apart = analyzeNative([at(await readGroups(enrichmentFolder('rim_he', [...sectionA, ...touching])), 0)]);
    expect(apart.sections.map((section) => section.conflicts)).toEqual([[], []]);

    const close = analyzeNative([at(await readGroups(enrichmentFolder('rim_he', [...sectionA, ...overlapping])), 0)]);
    expect(close.sections.map((section) => section.conflicts)).toEqual([['overlapping_sections'], ['overlapping_sections']]);
  });

  it('treats the same fixation id in two sections of one recording as one physical fixation', async () => {
    const sectionA = nativeFixations(first.hebrewRef, 'sec-a', [['text', 100]], BASE_NS, 1);
    const sectionB = nativeFixations(first.hebrewRef, 'sec-b', [['text', 100]], BASE_NS + 60_000n * NS_PER_MS, 1);
    const analysis = analyzeNative([at(await readGroups(enrichmentFolder('rim_he', [...sectionA, ...sectionB])), 0)]);
    expect(analysis.sections.map((section) => section.conflicts)).toEqual([['overlapping_sections'], ['overlapping_sections']]);
  });
});

/* ---------- קובץ הסיכומים ---------- */

describe('reconciliation with aoi_metrics.csv', () => {
  const rows = nativeFixations(first.hebrewRef, 'sec-1', [
    ['text', 240],
    ['illustration', 380],
    ['both', 150],
    ['page_number', 120],
  ]);

  it('compares per recording and label, at the only level the file allows, and never adds the totals', async () => {
    const analysis = analyzeNative([await singleGroup(rows)]);
    const section = sectionOf(analysis.sections, first.hebrewRef, 'sec-1');
    expect(section.reconciliation.print).toEqual({ status: 'match', level: 'recording', fixationMs: 390, metricsMs: 390 });
    expect(section.reconciliation.illustration).toEqual({ status: 'match', level: 'recording', fixationMs: 530, metricsMs: 530 });
    expect(section.totals.print.ms).toBe(240);
    expect(section.totals.illustration.ms).toBe(380);
  });

  it('flags a mismatch without changing the fixation sums', async () => {
    const analysis = analyzeNative([await singleGroup(rows, { metricsAdjustMs: { [LABELS.text.id]: 40 } })]);
    const section = sectionOf(analysis.sections, first.hebrewRef, 'sec-1');
    expect(section.reconciliation.print).toMatchObject({ status: 'mismatch', metricsMs: 430 });
    expect(section.flags).toContain('reconciliation_mismatch');
    expect(section.totals.print.ms).toBe(240);
    expect(section.counted).toBe(true);
  });

  it('reports a missing metrics file and an unassigned label in it', async () => {
    const missing = analyzeNative([await singleGroup(rows, { omit: ['aoi_metrics'] })]);
    expect(sectionOf(missing.sections, first.hebrewRef, 'sec-1').reconciliation.print.status).toBe('not_provided');
    const dataset = datasetWithReferences();
    const group = await singleGroup(rows);
    const { [LABELS.pageNumber.id]: _omitted, ...partial } = NATIVE_ASSIGNMENTS;
    const unassigned = analyzeGazeImport(
      dataset,
      [],
      canonicalSettings({ pupilLabelAssignments: partial }),
      {},
      confirmAll([group], dataset),
    );
    const section = sectionOf(unassigned.sections, first.hebrewRef, 'sec-1');
    expect(section.reconciliation.print.status).toBe('label_not_assigned');
    expect(section.flags).toContain('reconciliation_incomplete');
  });
});

/* ---------- שיוך תמונת הייחוס ---------- */

describe('reference image association', () => {
  const rows = nativeFixations(first.hebrewRef, 'sec-1', [
    ['text', 240],
    ['illustration', 760],
  ]);

  it('suggests a reference image by content hash, and counts nothing before an explicit confirmation', async () => {
    const dataset = datasetWithReferences();
    const group = await singleGroup(rows);
    const unconfirmed = analyzeGazeImport(dataset, [], settings, {}, pupilState([group]));
    const report = at(unconfirmed.pupilGroups, 0);
    // שני הילדים קראו באותה מהדורה: תמונה אחת בספרייה תואמת.
    expect(first.hebrewImageId).toBe(second.hebrewImageId);
    expect(report.referenceMatches.map((match) => match.imageId)).toEqual([first.hebrewImageId]);
    expect(report.confirmation).toBeNull();
    const section = sectionOf(unconfirmed.sections, first.hebrewRef, 'sec-1');
    expect(section.blockers).toContain('reference_association_missing');
    expect(section.referenceImageId).toBeNull();

    const confirmedState = pupilState([group], { [group.id]: confirmed(first.hebrewImageId) });
    const ready = analyzeApproved(dataset, [], settings, { [section.key]: nativeApproval() }, confirmedState);
    const counted = sectionOf(ready.sections, first.hebrewRef, 'sec-1');
    expect(counted.referenceImageId).toBe(first.hebrewImageId);
    expect(counted.blockers).toEqual([]);
    expect(counted.counted).toBe(true);
    expect(at(ready.pupilGroups, 0).confirmedChoice?.imageId).toBe(first.hebrewImageId);
  });

  it('blocks a confirmed image of another book or language, and flags a manual choice whose content differs', async () => {
    const dataset = datasetWithReferences();
    const group = await singleGroup(rows);
    const wrong = analyzeGazeImport(dataset, [], settings, {}, pupilState([group], { [group.id]: confirmed(first.englishImageId, 'manual') }));
    expect(sectionOf(wrong.sections, first.hebrewRef, 'sec-1').blockers).toContain('reference_image_not_matching');

    const other = base.referenceImages.find((image) => image.editionId === 'ED-1' && image.id !== first.hebrewImageId);
    if (other === undefined) throw new Error('second image expected');
    const manual = analyzeGazeImport(dataset, [], settings, {}, pupilState([group], { [group.id]: confirmed(other.id, 'manual') }));
    const section = sectionOf(manual.sections, first.hebrewRef, 'sec-1');
    expect(section.flags).toContain('reference_hash_differs');
    expect(section.blockers).not.toContain('reference_association_missing');
  });
});

/* ---------- המקרה שחושב ביד ---------- */

describe('the hand-calculated case', () => {
  /*
   * עברית: שני מקטעים. טקסט 400 + 600 + 300 + 200 (טקסט בתוך AOI של עמוד שלם) = 1,500 ms;
   * איור 2,000 + 2,000 + 4,500 = 8,500 ms. PA_HE = 1,500 / 10,000 = 0.15.
   * אנגלית: טקסט 500 + 300 = 800 ms; איור 4,600 + 4,600 = 9,200 ms. PA_EN = 800 / 10,000 = 0.08.
   * PA_mean = 0.115; HE פחות EN = 0.07. מספר עמוד, עמוד מחוץ ל-AOI, מחוץ לספר, ללא מיפוי
   * וקיבוע בשני AOI אינם נכנסים לחישוב.
   */
  const heSection1 = nativeFixations(first.hebrewRef, 'sec-he-1', [
    ['text', 400],
    ['illustration', 2000],
    ['text', 600],
    ['illustration', 2000],
    ['page_number', 120],
    ['page', 160],
    ['off', 220],
    ['unmapped', 200],
    ['both', 150],
  ]);
  const heSection2 = nativeFixations(
    first.hebrewRef,
    'sec-he-2',
    [
      ['text', 300],
      ['illustration', 4500],
      ['text_in_page', 200],
      ['off', 300],
    ],
    BASE_NS + 120_000n * NS_PER_MS,
    heSection1.length + 1,
  );
  const enSection = nativeFixations(first.englishRef, 'sec-en-1', [
    ['text', 500],
    ['illustration', 4600],
    ['text', 300],
    ['illustration', 4600],
    ['page_number', 90],
    ['unmapped', 400],
    ['both', 100],
  ]);

  it('yields PA_HE 0.15, PA_EN 0.08, a mean of 0.115 and a difference of 0.07', async () => {
    const groups = await readGroups({
      ...enrichmentFolder('rim_he', [...heSection1, ...heSection2]),
      ...enrichmentFolder('rim_en', enSection),
    });
    const dataset = datasetWithReferences();
    const gaze = analyzeNative(groups, dataset);
    expect(gaze.sections.filter((section) => section.counted)).toHaveLength(3);
    const he1 = sectionOf(gaze.sections, first.hebrewRef, 'sec-he-1');
    expect(he1.totals).toEqual({
      print: { count: 2, ms: 1000 },
      illustration: { count: 2, ms: 4000 },
      other_print: { count: 1, ms: 120 },
      other_page: { count: 1, ms: 160 },
      off_book: { count: 1, ms: 220 },
      mapping_missing: { count: 1, ms: 200 },
      unknown: { count: 0, ms: 0 },
    });
    expect(he1.quarantinedRowCount).toBe(1);

    const [analysis] = assessAnalysis(dataset, gaze.sections, VERIFIED);
    if (analysis === undefined) throw new Error('analysis expected');
    expect(analysis.pa.hebrew).toMatchObject({ printMs: 1500, illustrationMs: 8500, ratio: 0.15 });
    expect(analysis.pa.english).toMatchObject({ printMs: 800, illustrationMs: 9200, ratio: 0.08 });
    expect(analysis.pa.paMean).toBe(0.115);
    expect(analysis.pa.paDifference).toBe(0.07);
    expect(analysis.h1.eligible).toBe(true);
    expect(buildH1Rows([analysis])).toEqual([['001', 0.15, 0.08, 0.07, 1500, 8500, 800, 9200]]);

    // עקיבות: קובצי הקיבועים וה-AOI של שתי התיקיות, ותמונת הייחוס שאושרה לכל תיקייה.
    const [master] = buildMasterRows(dataset, [analysis], VERIFIED);
    const column = (name: (typeof MASTER_EXPORT_HEADERS)[number]) => master?.[MASTER_EXPORT_HEADERS.indexOf(name)];
    const sourceShas = groups
      .flatMap((group) => group.files.filter((file) => file.kind === 'fixations' || file.kind === 'aoi_fixations'))
      .map((file) => file.sha256 ?? '')
      .sort();
    expect(column('gaze_source_sha256')).toBe(sourceShas.join(';'));
    expect(column('reference_images')).toBe('TEST-1/1/r1;TEST-2/1/r1');
    expect(column('aoi_versions')).toBe('AOI-1');
    expect(deepText(master)).not.toContain('rim_he');
  });

  it('gives a missing ratio for a zero denominator, and 0 for illustration gaze without print', async () => {
    const noBook = nativeFixations(first.englishRef, 'sec-en-1', [
      ['page_number', 90],
      ['off', 400],
      ['unmapped', 400],
      ['page', 300],
    ]);
    const noPrint = nativeFixations(first.hebrewRef, 'sec-he-1', [['illustration', 4000]]);
    const groups = await readGroups({
      ...enrichmentFolder('rim_he', noPrint),
      ...enrichmentFolder('rim_en', noBook),
    });
    const dataset = datasetWithReferences();
    const [analysis] = assessAnalysis(dataset, analyzeNative(groups, dataset).sections, VERIFIED);
    if (analysis === undefined) throw new Error('analysis expected');
    expect(analysis.pa.hebrew).toMatchObject({ status: 'computed', ratio: 0 });
    expect(analysis.pa.english).toMatchObject({ status: 'zero_denominator', ratio: null, printMs: 0, illustrationMs: 0 });
    expect(analysis.pa.paMean).toBeNull();
    expect(analysis.h1).toMatchObject({ eligible: false, reason: 'pa_missing', details: ['en_zero_denominator'] });
  });

  it('counts nothing for a section whose gaze was not mapped at all', async () => {
    const unmapped = nativeFixations(first.hebrewRef, 'sec-he-1', [
      ['unmapped', 400],
      ['unmapped', 500],
    ]);
    const dataset = datasetWithReferences();
    const gaze = analyzeNative([at(await readGroups(enrichmentFolder('rim_he', unmapped)), 0)], dataset);
    const section = sectionOf(gaze.sections, first.hebrewRef, 'sec-he-1');
    expect(section.totals.mapping_missing).toEqual({ count: 2, ms: 900 });
    const [analysis] = assessAnalysis(dataset, gaze.sections, VERIFIED);
    expect(analysis?.pa.hebrew).toMatchObject({ status: 'zero_denominator', ratio: null });
  });
});

/* ---------- ביטול אישורים כשהפרשנות משתנה ---------- */

describe('approvals follow the interpretation they were given on', () => {
  const rows = nativeFixations(first.hebrewRef, 'sec-1', [
    ['text', 240],
    ['illustration', 760],
    ['page_number', 120],
  ]);

  async function approvedNative() {
    const dataset = datasetWithReferences();
    const group = await singleGroup(rows);
    const pupil = pupilState([group], { [group.id]: confirmed(first.hebrewImageId) });
    const pending = analyzeGazeImport(dataset, [], settings, {}, pupil);
    const { key } = sectionOf(pending.sections, first.hebrewRef, 'sec-1');
    // האישור מוטבע על הפרשנות שהוצגה לסוקר – אחרי שגרסת ה-AOI הוזנה, כמו במסך.
    const reviews = stampApprovals(dataset, [], settings, { [key]: nativeApproval() }, pupil);
    return { dataset, group, pupil, key, reviews };
  }

  function stateOf(analysis: GazeAnalysis, key: string) {
    const section = analysis.sections.find((entry) => entry.key === key);
    if (section === undefined) throw new Error('section expected');
    return { outdated: section.approvalOutdated, counted: section.counted };
  }

  it('counts a native section approved on its current interpretation', async () => {
    const { dataset, pupil, key, reviews } = await approvedNative();
    expect(stateOf(analyzeGazeImport(dataset, [], settings, reviews, pupil), key)).toEqual({ outdated: false, counted: true });
  });

  it('invalidates the approval when a label assignment of the section changes, and restores it when undone', async () => {
    const { dataset, pupil, key, reviews } = await approvedNative();
    const changed = canonicalSettings({ pupilLabelAssignments: { ...NATIVE_ASSIGNMENTS, [LABELS.pageNumber.id]: 'other_page' } });
    expect(stateOf(analyzeGazeImport(dataset, [], changed, reviews, pupil), key)).toEqual({ outdated: true, counted: false });
    expect(stateOf(analyzeGazeImport(dataset, [], settings, reviews, pupil), key)).toEqual({ outdated: false, counted: true });
    const unrelated = canonicalSettings({ pupilLabelAssignments: { ...NATIVE_ASSIGNMENTS, 'synthetic-label-unused': 'print' } });
    expect(stateOf(analyzeGazeImport(dataset, [], unrelated, reviews, pupil), key).outdated).toBe(false);
  });

  it('invalidates the approval when the reference association, the AOI version or the AOI file changes', async () => {
    const { dataset, group, pupil, key, reviews } = await approvedNative();
    const other = base.referenceImages.find((image) => image.editionId === 'ED-1' && image.id !== first.hebrewImageId);
    if (other === undefined) throw new Error('second image expected');
    const moved = pupilState([group], { [group.id]: confirmed(other.id, 'manual') });
    expect(stateOf(analyzeGazeImport(dataset, [], settings, reviews, moved), key).outdated).toBe(true);

    const review = reviews[key];
    if (review === undefined) throw new Error('review expected');
    const version = { [key]: { ...review, aoiVersion: 'AOI-2' } };
    expect(stateOf(analyzeGazeImport(dataset, [], settings, version, pupil), key).outdated).toBe(true);

    const newAoi = rows.map((row) => (row.fixation === '3' ? { ...row, labels: [{ label: LABELS.text }] } : row));
    const replaced = at(
      await readGroups({
        ...enrichmentFolder('rim_he', rows),
        'rim_he/aoi_fixations.csv': aoiFixationsCsv(newAoi),
      }),
      0,
    );
    const replacedState = pupilState([replaced], { [replaced.id]: confirmed(first.hebrewImageId) });
    const after = analyzeGazeImport(dataset, [], settings, reviews, replacedState);
    expect(after.sections.map((section) => section.key)).toEqual([key]);
    expect(stateOf(after, key).outdated).toBe(true);
  });

  it('invalidates the approval when the recording is reclassified to another language', async () => {
    const { dataset, pupil, key, reviews } = await approvedNative();
    const reclassified: StudyDataset = {
      ...dataset,
      recordings: dataset.recordings.map((recording) =>
        recording.pupilCloudId === first.hebrewRef ? { ...recording, conditionId: first.english.id } : recording,
      ),
    };
    expect(stateOf(analyzeGazeImport(reclassified, [], settings, reviews, pupil), key)).toEqual({
      outdated: true,
      counted: false,
    });
  });

  it('invalidates a generic-mapping approval when a column, a unit or a value assignment changes', () => {
    const genericRows = [
      { recording: first.hebrewRef, section: 's1', fixation: '1', start: 0, duration: 100, label: 'PRINT' },
      { recording: first.hebrewRef, section: 's1', fixation: '2', start: 100, duration: 900, label: 'ILLUSTRATION' },
    ];
    const file = gazeFile('fixations', 'f.csv', fixationCsv(genericRows));
    const generic = canonicalSettings();
    const section = at(analyzeGazeImport(base, [file], generic, {}).sections, 0);
    const reviews = stampApprovals(base, [file], generic, { [section.key]: approvedReview(first.hebrewImageId) });
    const outdated = (changed: ReturnType<typeof canonicalSettings>) =>
      at(analyzeGazeImport(base, [file], changed, reviews).sections, 0).approvalOutdated;
    expect(outdated(generic)).toBe(false);
    expect(outdated(canonicalSettings({ durationUnit: 's' }))).toBe(true);
    expect(outdated(canonicalSettings({ startUnit: 's' }))).toBe(true);
    expect(
      outdated(canonicalSettings({ labelAssignments: { ...generic.labelAssignments, ILLUSTRATION: 'other_page' } })),
    ).toBe(true);
    expect(outdated(canonicalSettings({ onReferenceAssignments: { yes: 'yes', no: 'no', '': 'missing', maybe: 'no' } }))).toBe(
      false,
    );
    const { on_reference: _dropped, ...withoutReferenceColumn } = generic.fixationColumns;
    expect(outdated(canonicalSettings({ fixationColumns: withoutReferenceColumn }))).toBe(true);
    const changedReference = { [section.key]: { ...at(Object.values(reviews), 0), referenceImageId: `${first.hebrewImageId.slice(0, -1)}2` } };
    expect(at(analyzeGazeImport(base, [file], generic, changedReference).sections, 0).approvalOutdated).toBe(true);
  });

  it('lists outdated approvals with the quarantined rows unchanged', async () => {
    const { dataset, pupil, reviews } = await approvedNative();
    const changed = canonicalSettings({ pupilLabelAssignments: { [LABELS.text.id]: 'print' } });
    const analysis = analyzeGazeImport(dataset, [], changed, reviews, pupil);
    expect(listQuarantinedFixations(analysis).map((record) => record.quarantine)).toEqual(['label_not_assigned', 'label_not_assigned']);
    expect(analysis.sections.every((section) => section.approvalOutdated && !section.counted)).toBe(true);
  });
});

/* ---------- ייצוא ההדגמה ---------- */

describe('the synthetic demo export', () => {
  it('builds documented enrichment folders whose reference images match the demo library by hash', async () => {
    const { generateDemoDataset } = await import('../services/demoData');
    const { buildDemoPupilExport } = await import('../services/demoPupilExport');
    const { readPupilEntries } = await import('../services/pupilExport');
    const demo = generateDemoDataset({ referenceDate: '2026-12-18' });
    const result = await readPupilEntries(buildDemoPupilExport(demo), 'folder');
    expect(result.groups.length).toBeGreaterThan(0);
    for (const group of result.groups) {
      expect(group.issues).toEqual([]);
      expect(group.files.map((file) => [file.kind, file.issue])).toEqual([
        ['aoi_fixations', null],
        ['aoi_metrics', null],
        ['fixations', null],
        ['gaze', null],
        ['sections', null],
      ]);
      expect(group.referenceImage === null ? [] : findReferenceMatches(demo, group.referenceImage.sha256)).toHaveLength(1);
    }

    const assignments = {
      'demo-label-0001-text': 'print',
      'demo-label-0002-illustration': 'illustration',
      'demo-label-0003-page-number': 'other_print',
    } as const;
    const confirmations = Object.fromEntries(
      result.groups.map((group) => {
        const [match] = group.referenceImage === null ? [] : findReferenceMatches(demo, group.referenceImage.sha256);
        if (match === undefined) throw new Error('match expected');
        return [group.id, confirmed(match.imageId)];
      }),
    );
    const analysis = analyzeGazeImport(
      demo,
      [],
      canonicalSettings({ pupilLabelAssignments: assignments }),
      {},
      pupilState(result.groups, confirmations),
    );
    expect(analysis.sections.length).toBeGreaterThan(0);
    expect(analysis.sections.every((section) => section.recording !== null && section.conflicts.length === 0)).toBe(true);
    expect(new Set(listQuarantinedFixations(analysis).map((record) => record.quarantine))).toEqual(
      new Set(['ambiguous_assignment']),
    );
    expect(analysis.sections.filter((section) => section.flags.includes('reconciliation_mismatch'))).toHaveLength(1);
    const totals = at(analysis.sections, 0).totals;
    for (const category of ['print', 'illustration', 'other_print', 'other_page', 'off_book', 'mapping_missing'] as const) {
      expect(totals[category].count).toBeGreaterThan(0);
    }
    expect(totals.unknown.count).toBe(0);
    expect(deepText(analysis.sections)).not.toContain('DEMO-RECORDING');
  });
});
