import { describe, expect, it } from 'vitest';
import { COORDINATE_CHECKS } from '../services/coordinateVerification';
import {
  buildFixationInspection,
  buildVerification,
  MAX_POINT_RADIUS,
  MIN_POINT_RADIUS,
  pointRadius,
  quadrantCandidates,
  verificationProblems,
  type KnownPointAnswer,
} from '../services/fixationInspection';
import { applicableVerification, verificationSubjectOf } from '../services/localMeasurement';
import type { ImageQuadrant } from '../models';
import { at } from './fixtures';
import { analyzeLocal, localExportFiles, localFixture, localGroups, localInput, type LocalFixture } from './localFixtures';

/* תצוגת הקיבועים ואימות הקואורדינטות (שלב 18B), על ייצוא סינתטי בלי קובצי AOI. */

async function inspected(fixture: LocalFixture = localFixture()) {
  const loaded = await localGroups(localExportFiles(fixture));
  const analysis = analyzeLocal(fixture.dataset, localInput(fixture.dataset, fixture.child, loaded));
  const report = at(analysis.pupilGroups.filter((entry) => entry.group.id === loaded.hebrew.id), 0);
  return { fixture, analysis, report, inspection: buildFixationInspection(fixture.dataset, analysis, report, null) };
}

const DIAGONAL: Record<ImageQuadrant, KnownPointAnswer> = {
  top_left: 'match',
  top_right: 'no_points',
  bottom_left: 'no_points',
  bottom_right: 'match',
};

describe('the fixation inspection data', () => {
  it('places every fixation with coordinates exactly where the file says, in chronological order', async () => {
    const { inspection, fixture } = await inspected();
    expect(inspection.widthPx).toBe(64);
    expect(inspection.heightPx).toBe(40);
    const positioned = fixture.hebrewRows.filter((row) => row.x !== '' && row.x !== '-35.0');
    expect(inspection.points.map((point) => [point.x, point.y])).toEqual(positioned.map((row) => [Number(row.x), Number(row.y)]));
    const starts = inspection.points.map((point) => point.record.startNs ?? 0n);
    expect(starts).toEqual([...starts].sort((a, b) => (a < b ? -1 : 1)));
    // הסדר הוא המקום ברצף המלא: לקיבוע מחוץ לספר או בלי מיפוי יש מספר, ואין לו נקודה.
    expect(inspection.points.map((point) => point.order)).toEqual([1, 2, 4, 5, 7, 8, 9, 10, 11]);
  });

  it('counts each fixation once per local category without any Pupil AOI label', async () => {
    const { inspection, fixture } = await inspected();
    expect(inspection.totals.print).toEqual({ count: 2, ms: 1500 });
    expect(inspection.totals.illustration).toEqual({ count: 2, ms: 8500 });
    expect(inspection.totals.off_book).toEqual({ count: 1, ms: 250 });
    expect(inspection.totals.mapping_missing).toEqual({ count: 1, ms: 120 });
    const counted = Object.values(inspection.totals).reduce((sum, total) => sum + total.count, 0);
    expect(counted + inspection.quarantinedCount).toBe(fixture.hebrewRows.length);
    expect(inspection.points.find((point) => point.category === 'other_print')?.regionIds).toContain('R3');
  });

  it('marks a point on the right edge as outside the image and never offers it for verification', async () => {
    const { inspection } = await inspected();
    const edge = inspection.points.find((point) => point.x === 64);
    expect(edge?.insideImage).toBe(false);
    expect(edge?.unknownReason).toBe('outside_image');
    const candidates = quadrantCandidates(inspection);
    expect(Object.values(candidates).flat()).not.toContain(edge);
    expect(candidates.top_left[0]?.record.durationMs).toBe(5000);
    expect(candidates.bottom_right[0]?.record.durationMs).toBe(900);
  });

  it('shows one section when asked, and nothing of another folder', async () => {
    const { fixture, analysis, report, inspection } = await inspected();
    const key = at(inspection.sections, 0).key;
    expect(buildFixationInspection(fixture.dataset, analysis, report, key).points).toHaveLength(inspection.points.length);
    expect(buildFixationInspection(fixture.dataset, analysis, report, 'other').points).toHaveLength(0);
    expect(inspection.sections.map((section) => section.sectionId)).toEqual(['section-he-0001']);
  });

  it('still shows the points, unclassified, when the image has no approved AOI version', async () => {
    const { fixture, analysis, report } = await inspected();
    const inspection = buildFixationInspection({ ...fixture.dataset, aoiSets: [] }, analysis, report, null);
    expect(inspection.aoiSet).toBeNull();
    expect(inspection.points).toHaveLength(9);
    expect(inspection.totals.print.count).toBe(0);
    expect(inspection.totals.illustration.count).toBe(0);
  });

  it('draws circles whose area follows the duration, within limits', () => {
    expect(pointRadius(1600) / pointRadius(400)).toBeCloseTo(2);
    expect(pointRadius(0)).toBe(MIN_POINT_RADIUS);
    expect(pointRadius(null)).toBe(MIN_POINT_RADIUS);
    expect(pointRadius(1_000_000)).toBe(MAX_POINT_RADIUS);
  });
});

describe('the coordinate verification', () => {
  it('needs an answer for each quadrant, two opposite matches and every statement', () => {
    expect(verificationProblems(COORDINATE_CHECKS, { ...DIAGONAL, top_right: null })).toEqual(['unanswered_points']);
    expect(verificationProblems(COORDINATE_CHECKS, { ...DIAGONAL, bottom_right: 'no_points', bottom_left: 'match' })).toEqual([
      'opposite_points_missing',
    ]);
    expect(verificationProblems(COORDINATE_CHECKS.slice(1), DIAGONAL)).toEqual(['checks_missing']);
    expect(verificationProblems(COORDINATE_CHECKS, DIAGONAL)).toEqual([]);
  });

  it('is blocked by a single mismatch, whatever else was confirmed', async () => {
    const { report, inspection } = await inspected();
    const answers = { ...DIAGONAL, top_right: 'mismatch' as const };
    expect(verificationProblems(COORDINATE_CHECKS, answers)).toEqual(['mismatch']);
    expect(buildVerification(report, inspection.setup, COORDINATE_CHECKS, answers, 'RA-01')).toBeNull();
  });

  it('records who verified, the source format and both images, and applies to that export only', async () => {
    const { report, inspection } = await inspected();
    const verification = buildVerification(report, inspection.setup, COORDINATE_CHECKS, DIAGONAL, 'RA-01');
    if (verification === null) throw new Error('expected a verification');
    expect(verification).toMatchObject({
      sourceFormat: 'pupil_reference_image_fixations',
      convention: 'top_left_y_down_px',
      verifiedBy: 'RA-01',
      dimensionBasis: 'content',
      imageWidthPx: 64,
      imageHeightPx: 40,
    });
    const image = inspection.setup.image;
    expect(applicableVerification(verification, verificationSubjectOf(report.group.id, image, verification.exportImageSha256))).not.toBeNull();
    expect(applicableVerification(verification, verificationSubjectOf('f'.repeat(64), image, verification.exportImageSha256))).toBeNull();
    expect(applicableVerification(verification, verificationSubjectOf(report.group.id, image, 'f'.repeat(64)))).toBeNull();
  });

  it('is refused when the export image has other dimensions: nothing is resized', async () => {
    const { report, inspection } = await inspected();
    const exported = report.group.referenceImage;
    if (exported === null) throw new Error('expected an image');
    const resized = { ...report, group: { ...report.group, referenceImage: { ...exported, widthPx: 128, heightPx: 80 } } };
    expect(buildVerification(resized, inspection.setup, COORDINATE_CHECKS, DIAGONAL, 'RA-01')).toBeNull();
  });
});
