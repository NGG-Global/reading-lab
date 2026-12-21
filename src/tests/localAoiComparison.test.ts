import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { LocalAoiComparisonCard } from '../components/analysis/LocalAoiComparisonCard';
import type { AoiSet, ReferenceImage, StudyDataset } from '../models';
import { analyzeGazeImport, type GazeAnalysis } from '../services/gazeImport';
import { readImageDimensions } from '../services/imageDimensions';
import { buildLocalAoiComparison, type LocalAoiSectionComparison } from '../services/localAoiComparison';
import type { PupilExportGroup } from '../services/pupilExport';
import { sha256HexSync } from '../utils/sha256';
import { aoiSet, at, rectRegion } from './fixtures';
import { canonicalSettings, gazeDataset } from './gazeFixtures';
import {
  confirmed,
  csvText,
  enrichmentFolder,
  NATIVE_ASSIGNMENTS,
  nativeFixations,
  pupilState,
  readGroups,
  RIM_FIXATION_HEADERS,
  type NativeFixation,
  type Spot,
} from './pupilFixtures';

/*
 * סיווג מקומי מול הגדרת AOI והשוואה ל-Pupil Cloud (שלב 16). תמונות הייחוס כאן הן כותרות
 * PNG ו-JPEG סינתטיות בלבד (מידות, בלי פיקסלים), והקואורדינטות נבחרו ביד כך שהתוצאה
 * הצפויה ברורה: בתוך אזור, מחוץ לו, ועל הגבולות שלו.
 */

/** כותרת PNG סינתטית: חתימה וקטע IHDR עם המידות, ואחריה סימון שמבדיל בין קבצים. */
function pngHeader(width: number, height: number, marker: string): Uint8Array {
  const text = new TextEncoder().encode(marker);
  const bytes = new Uint8Array(33 + text.length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 2, 0, 0, 0], 24);
  bytes.set(text, 33);
  return bytes;
}

/** כותרת JPEG סינתטית: SOI, קטע APP0, בתי מילוי, SOF0 עם המידות, ו-EOI. */
function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46,
    0xff, 0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

describe('reference image dimensions from the header only', () => {
  it('reads PNG and JPEG dimensions, whatever the file extension', () => {
    expect(readImageDimensions(pngHeader(1920, 1080, 'a'))).toEqual({ widthPx: 1920, heightPx: 1080 });
    expect(readImageDimensions(jpegHeader(640, 480))).toEqual({ widthPx: 640, heightPx: 480 });
  });

  it('returns nothing for a damaged or unknown header', () => {
    expect(readImageDimensions(new TextEncoder().encode('\u0089PNG synthetic'))).toBeNull();
    expect(readImageDimensions(jpegHeader(640, 0))).toBeNull();
    expect(readImageDimensions(jpegHeader(640, 480).slice(0, 12))).toBeNull();
    expect(readImageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0]))).toBeNull();
    expect(readImageDimensions(new Uint8Array())).toBeNull();
  });
});

const { dataset: base, children } = gazeDataset(['001']);
const first = at(children, 0);
const settings = canonicalSettings({ pupilLabelAssignments: NATIVE_ASSIGNMENTS });
const EXPORT_PNG = pngHeader(64, 40, 'synthetic export reference');
const EXPORT_SHA = sha256HexSync(EXPORT_PNG);

function libraryImage(dataset: StudyDataset): ReferenceImage {
  const image = dataset.referenceImages.find((entry) => entry.id === first.hebrewImageId);
  if (image === undefined) throw new Error('no image');
  return image;
}

/** התמונה בספרייה זהה בתוכנה לתמונה בייצוא (64 × 40). */
const library: StudyDataset = {
  ...base,
  referenceImages: base.referenceImages.map((image) => (image.id === first.hebrewImageId ? { ...image, sha256: EXPORT_SHA } : image)),
};
const IMAGE = libraryImage(library);

/** טקסט מימין, איור משמאל, "שלט" בתוך האיור שגובר עליו, ופינה שאינה נספרת. */
function approvedSet(image: ReferenceImage, overrides: Partial<AoiSet> = {}): AoiSet {
  return aoiSet('AOI-1', image, {
    status: 'approved',
    reviewedBy: 'RA-02',
    reviewedAt: '2026-12-12T10:00:00.000Z',
    approvedBy: 'RA-03',
    approvedAt: '2026-12-12T11:00:00.000Z',
    regions: [
      rectRegion('R1', 'print', 32, 4, 60, 30, image),
      rectRegion('R2', 'illustration', 2, 4, 30, 30, image),
      rectRegion('R3', 'other_print', 10, 10, 20, 16, image),
      rectRegion('R4', 'ignore', 0, 34, 20, 40, image),
    ],
    resolutions: [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
    ...overrides,
  });
}

/** מקום, משך, ומיקום בתמונה – כל קיבוע עם תוצאה צפויה ידועה. */
const CASES: readonly [Spot, number, string, string][] = [
  ['text', 200, '40', '10'], // בתוך הטקסט
  ['illustration', 300, '15', '12'], // על השלט שבתוך האיור: טקסט בתוך איור
  ['illustration', 100, '30', '20'], // על הקצה הימני של האיור: מחוץ לו (חצי-פתוח)
  ['text', 50, '32', '4'], // הפינה השמאלית העליונה של הטקסט: בתוכו
  ['text', 70, '60', '15'], // הקצה הימני של הטקסט: מחוץ לו
  ['page_number', 40, '5', '36'], // בפינה שאינה נספרת
  ['page', 60, '63.999999', '39.999999'], // בתמונה, מחוץ לכל אזור
  ['off', 80, '-35.0', '980.0'], // מחוץ לספר לפי Pupil
  ['unmapped', 90, '', ''], // ללא מיפוי
  ['text', 20, '64', '10'], // x שווה לרוחב: מחוץ לתמונה
];

function rows(): NativeFixation[] {
  return nativeFixations(first.hebrewRef, 'section-0001', CASES.map(([spot, ms]) => [spot, ms] as const)).map((row, index) => {
    const [, , x, y] = at(CASES, index);
    return { ...row, x, y };
  });
}

async function exportGroup(reference: Uint8Array | null = EXPORT_PNG, fileRows = rows()): Promise<PupilExportGroup> {
  const files = enrichmentFolder('rim_he', fileRows, { referenceMarker: null });
  if (reference !== null) files['rim_he/reference_image.png'] = reference;
  const [group] = await readGroups(files);
  if (group === undefined) throw new Error('no group');
  return group;
}

async function analyze(
  dataset: StudyDataset,
  options: { reference?: Uint8Array | null; confirm?: boolean; basis?: 'hash_match' | 'manual'; fileRows?: NativeFixation[] } = {},
): Promise<GazeAnalysis> {
  const group = await exportGroup(options.reference === undefined ? EXPORT_PNG : options.reference, options.fileRows);
  const confirmations = options.confirm === false ? {} : { [group.id]: confirmed(first.hebrewImageId, options.basis ?? 'hash_match') };
  return analyzeGazeImport(dataset, [], settings, {}, pupilState([group], confirmations));
}

function onlySection(dataset: StudyDataset, analysis: GazeAnalysis): LocalAoiSectionComparison {
  return at(buildLocalAoiComparison(dataset, analysis).sections, 0);
}

function outcomes(section: LocalAoiSectionComparison) {
  return section.fixations.map((entry) => [entry.fixationId, entry.pupil.state, entry.local.outcome, entry.local.regionIds]);
}

describe('local classification of mapped fixations against an approved AOI version', () => {
  const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE)] };

  it('classifies known coordinates inside, outside and on the boundaries of the regions', async () => {
    const section = onlySection(dataset, await analyze(dataset));
    expect(section.blockers).toEqual([]);
    expect(section.basis).toBe('content');
    expect(outcomes(section)).toEqual([
      ['1', 'print', 'print', ['R1']],
      ['2', 'illustration', 'other_print', ['R3']],
      ['3', 'illustration', 'none', []],
      ['4', 'print', 'print', ['R1']],
      ['5', 'print', 'none', []],
      ['6', 'other_print', 'ignored', ['R4']],
      ['7', 'other_page', 'none', []],
      ['8', 'off_book', 'not_mapped', []],
      ['9', 'mapping_missing', 'not_mapped', []],
      ['10', 'print', 'outside_image', []],
    ]);
  });

  it('keeps the two sources separately identifiable', async () => {
    const section = onlySection(dataset, await analyze(dataset));
    const set = at(dataset.aoiSets, 0);
    expect(section.aoiSet).toEqual({ source: 'local_aoi', setId: 'AOI-1', versionNumber: 1, geometrySha256: set.geometrySha256 });
    const [firstFixation] = section.fixations;
    expect(firstFixation?.pupil).toEqual({ source: 'pupil_aoi', state: 'print', labelIds: ['synthetic-label-0001-text'] });
    expect(firstFixation?.local).toEqual({ source: 'local_aoi', outcome: 'print', regionIds: ['R1'] });
  });

  it('reports agreement on text, illustration and other, and the text ratio of each source', async () => {
    const section = onlySection(dataset, await analyze(dataset));
    // הושוו שמונה קיבועים שמופו (בלי מחוץ לספר וללא מיפוי). מסכימים: 1, 4 (טקסט), 6, 7 (אחר).
    expect(section.compared).toEqual({ count: 8, ms: 200 + 300 + 100 + 50 + 70 + 40 + 60 + 20 });
    expect(section.agreeing).toEqual({ count: 4, ms: 200 + 50 + 40 + 60 });
    // Pupil: טקסט 200+50+70+20 = 340, איור 300+100 = 400. מקומי: טקסט 250, איור 0.
    expect(section.attention?.pupil).toEqual({ printMs: 340, illustrationMs: 400, ratio: 340 / 740 });
    expect(section.attention?.local).toEqual({ printMs: 250, illustrationMs: 0, ratio: 1 });
    expect(section.matrix.get('illustration')?.get('other_print')).toEqual({ count: 1, ms: 300 });
    expect(section.matrix.get('off_book')?.get('not_mapped')).toEqual({ count: 1, ms: 80 });
  });

  it('never turns an unlabelled point into an illustration', async () => {
    const section = onlySection(dataset, await analyze(dataset));
    const local = section.fixations.map((entry) => entry.local.outcome);
    expect(local.filter((outcome) => outcome === 'illustration')).toEqual([]);
    expect(local).toContain('none');
  });

  it('changes nothing in the Pupil categories, the section totals or the counted sections', async () => {
    const analysis = await analyze(dataset);
    const before = JSON.stringify(analysis.sections.map((entry) => [entry.key, entry.totals, entry.counted, entry.fingerprint]));
    const categories = analysis.fixations.map((record) => record.category);
    buildLocalAoiComparison(dataset, analysis);
    expect(JSON.stringify(analysis.sections.map((entry) => [entry.key, entry.totals, entry.counted, entry.fingerprint]))).toBe(before);
    expect(analysis.fixations.map((record) => record.category)).toEqual(categories);
    // ללא הגדרה – אותה פרשנות של Pupil בדיוק.
    const without = await analyze(library);
    expect(without.sections.map((entry) => entry.fingerprint)).toEqual(analysis.sections.map((entry) => entry.fingerprint));
  });

  it('excludes quarantined rows from the comparison and counts them apart', async () => {
    const fileRows = rows();
    const both = { ...at(fileRows, 0), labels: [...at(fileRows, 0).labels, ...at(fileRows, 1).labels] };
    const section = onlySection(dataset, await analyze(dataset, { fileRows: [both, ...fileRows.slice(1)] }));
    expect(section.quarantinedCount).toBe(1);
    expect(section.compared.count).toBe(7);
  });
});

describe('an export without Pupil-defined AOIs (Phase 18A)', () => {
  const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE)] };
  const withoutLabels = () => rows().map((row) => ({ ...row, labels: [] }));

  it('classifies every mapped fixation locally, reports no agreement and leaves the counted totals empty', async () => {
    const analysis = await analyze(dataset, { fileRows: withoutLabels() });
    const { sections, totals } = buildLocalAoiComparison(dataset, analysis);
    const section = at(sections, 0);
    expect(section.hasPupilAssignment).toBe(false);
    expect(section.compared.count).toBe(0);
    expect(totals).toMatchObject({ classifiedSectionCount: 1, withoutPupilAssignmentCount: 1, compared: { count: 0 } });
    // מקומי: טקסט 200 + 50, איור 0; זהה לתוצאה שהתקבלה עם תוויות.
    expect(section.independent?.attention).toEqual({ printMs: 250, illustrationMs: 0, ratio: 1 });
    // המדידה הנספרת: הקיבועים "לא ידוע" ואינם טקסט או איור.
    expect(at(analysis.sections, 0).totals.print.ms).toBe(0);
    expect(at(analysis.sections, 0).totals.illustration.ms).toBe(0);
  });

  it('warns on screen that the section is not counted, and shows no agreement instead of 0%', async () => {
    const analysis = await analyze(dataset, { fileRows: withoutLabels() });
    render(createElement(LocalAoiComparisonCard, { dataset, analysis }));
    expect(screen.getByText(/אין בייצוא שיוך AOI של Pupil Cloud/)).toBeInTheDocument();
    const agreement = screen.getByText('התאמה (טקסט / איור / אחר), לפי מספר', { selector: 'dt' }).nextElementSibling;
    expect(agreement).toHaveTextContent('–');
  });

  it('includes a row quarantined only by its Pupil labels in the independent ratio alone', async () => {
    const fileRows = rows();
    const both = { ...at(fileRows, 0), labels: [...at(fileRows, 0).labels, ...at(fileRows, 1).labels] };
    const section = onlySection(dataset, await analyze(dataset, { fileRows: [both, ...fileRows.slice(1)] }));
    expect(section.hasPupilAssignment).toBe(true);
    expect(section.attention?.local.printMs).toBe(50);
    expect(section.independent).toEqual({
      attention: { printMs: 250, illustrationMs: 0, ratio: 1 },
      labelOnlyQuarantineCount: 1,
    });
  });
});

describe('the AOI version is applied only to the image it was drawn on', () => {
  it('refuses a version whose image hash differs from the library image', async () => {
    const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE, { imageSha256: 'f'.repeat(64) })] };
    const section = onlySection(dataset, await analyze(dataset));
    expect(section.blockers).toEqual(['aoi_integrity_failed']);
    expect(section.fixations).toEqual([]);
  });

  it('refuses a version whose geometry no longer matches its hash', async () => {
    const set = approvedSet(IMAGE);
    const dataset: StudyDataset = { ...library, aoiSets: [{ ...set, geometrySha256: '0'.repeat(64) }] };
    expect(onlySection(dataset, await analyze(dataset)).blockers).toEqual(['aoi_integrity_failed']);
  });

  it('refuses an export image with other dimensions, or whose dimensions cannot be read', async () => {
    const larger = pngHeader(128, 80, 'larger');
    const largerLibrary: StudyDataset = {
      ...library,
      referenceImages: library.referenceImages.map((image) => (image.id === IMAGE.id ? { ...image, sha256: sha256HexSync(larger) } : image)),
    };
    const larger64 = libraryImage(largerLibrary);
    const dataset: StudyDataset = { ...largerLibrary, aoiSets: [approvedSet(larger64)] };
    expect(onlySection(dataset, await analyze(dataset, { reference: larger })).blockers).toEqual(['dimensions_mismatch']);

    const unreadable = new TextEncoder().encode('\u0089PNG synthetic without header');
    const unreadableLibrary: StudyDataset = {
      ...library,
      referenceImages: library.referenceImages.map((image) => (image.id === IMAGE.id ? { ...image, sha256: sha256HexSync(unreadable) } : image)),
    };
    const other = { ...unreadableLibrary, aoiSets: [approvedSet(libraryImage(unreadableLibrary))] };
    expect(onlySection(other, await analyze(other, { reference: unreadable })).blockers).toEqual(['export_image_dimensions_unknown']);
  });

  it('requires an export reference image, a confirmed association and an approved version', async () => {
    const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE)] };
    expect(onlySection(dataset, await analyze(dataset, { reference: null })).blockers).toEqual(['export_image_missing']);
    expect(onlySection(dataset, await analyze(dataset, { confirm: false })).blockers).toEqual(['reference_not_confirmed']);
    const draft: StudyDataset = { ...library, aoiSets: [aoiSet('AOI-D', IMAGE)] };
    expect(onlySection(draft, await analyze(draft)).blockers).toEqual(['no_approved_aoi']);
    const reviewed: StudyDataset = { ...library, aoiSets: [aoiSet('AOI-R', IMAGE, { status: 'reviewed', reviewedBy: 'RA-02', reviewedAt: '2026-12-12T10:00:00.000Z' })] };
    expect(onlySection(reviewed, await analyze(reviewed)).blockers).toEqual(['no_approved_aoi']);
  });

  it('marks an export image of other content but equal dimensions, after a manual association', async () => {
    const jpeg = jpegHeader(64, 40);
    const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE)] };
    const section = onlySection(dataset, await analyze(dataset, { reference: jpeg, basis: 'manual' }));
    expect(section.blockers).toEqual([]);
    expect(section.basis).toBe('confirmed_dimensions');
    expect(section.fixations[0]?.local.outcome).toBe('print');
  });

  it('does not classify coordinates of an enrichment without reference image pixels', async () => {
    const surfaceHeaders = [...RIM_FIXATION_HEADERS.slice(0, 6), 'fixation detected on surface', 'fixation x [normalized]', 'fixation y [normalized]'];
    const files = enrichmentFolder('surface', rows(), { referenceMarker: null });
    files['surface/fixations.csv'] = csvText(
      surfaceHeaders,
      rows().map((row) => [row.section, row.recording, row.fixation, row.start, row.end, row.durationMs, row.detected, row.x === '' ? '' : '0.5', row.y === '' ? '' : '0.5']),
    );
    files['surface/reference_image.png'] = EXPORT_PNG;
    const [group] = await readGroups(files);
    if (group === undefined) throw new Error('no group');
    const dataset: StudyDataset = { ...library, aoiSets: [approvedSet(IMAGE)] };
    const analysis = analyzeGazeImport(dataset, [], settings, {}, pupilState([group], { [group.id]: confirmed(first.hebrewImageId) }));
    expect(analysis.fixations.every((record) => record.referencePoint === null)).toBe(true);
    expect(onlySection(dataset, analysis).blockers).toEqual(['mapper_without_image_coordinates']);
  });
});

describe('versions', () => {
  it('uses the approved version only, and names it when a newer version replaces it', async () => {
    const v1 = approvedSet(IMAGE);
    const superseded: AoiSet = { ...v1, status: 'superseded', supersededBySetId: 'AOI-2', supersededAt: '2026-12-14T09:00:00.000Z' };
    // גרסה 2: הטקסט רחב יותר, עד קצה התמונה.
    const v2 = approvedSet(IMAGE, {
      versionNumber: 2,
      basedOnSetId: 'AOI-1',
      regions: [rectRegion('R1', 'print', 32, 4, 64, 30, IMAGE), rectRegion('R2', 'illustration', 2, 4, 30, 30, IMAGE)],
      resolutions: [],
    });
    const v2Set: AoiSet = { ...v2, id: 'AOI-2' };
    const before: StudyDataset = { ...library, aoiSets: [v1] };
    const after: StudyDataset = { ...library, aoiSets: [superseded, v2Set] };
    const analysis = await analyze(before);
    const old = onlySection(before, analysis);
    const current = onlySection(after, analysis);
    expect(old.aoiSet?.versionNumber).toBe(1);
    expect(current.aoiSet).toEqual({ source: 'local_aoi', setId: 'AOI-2', versionNumber: 2, geometrySha256: v2Set.geometrySha256 });
    // קיבוע 5 (x = 60) נמצא עכשיו בתוך הטקסט; השלט אינו קיים עוד, ולכן קיבוע 2 – איור.
    expect(current.fixations[4]?.local.outcome).toBe('print');
    expect(current.fixations[1]?.local.outcome).toBe('illustration');
    expect(old.fixations[4]?.local.outcome).toBe('none');
    // הגרסה הקודמת לא השתנתה.
    expect(superseded.regions).toEqual(v1.regions);
    expect(superseded.geometrySha256).toBe(v1.geometrySha256);
  });
});
