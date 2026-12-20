import { describe, expect, it } from 'vitest';
import type { AoiSet } from '../models';
import { aoiGeometrySha256, buildRegion } from '../services/aoiGeometry';
import { aoiSetExportable, buildAoiGeometryFile, parseAoiGeometryFile } from '../services/aoiTransfer';
import { aoiSet, rectRegion, referenceImage } from './fixtures';

/*
 * ייצוא וייבוא של גיאומטריית AOI כקובץ JSON (שלב 16). הקובץ נבנה בבדיקה כטקסט; אין בו
 * תמונה, שם קובץ, זהות או זמן, והוא נקלט רק מול אותה גרסת תמונה בדיוק.
 */

const IMAGE = referenceImage('IMG-1', 'ED-1', 3, { sha256: 'a'.repeat(64), widthPx: 64, heightPx: 40 });

function approved(): AoiSet {
  return aoiSet('AOI-1', IMAGE, {
    status: 'approved',
    versionNumber: 2,
    reviewedBy: 'RA-02',
    reviewedAt: '2026-12-12T10:00:00.000Z',
    approvedBy: 'RA-03',
    approvedAt: '2026-12-12T11:00:00.000Z',
    regions: [
      rectRegion('R2', 'illustration', 2, 4, 30, 30, IMAGE),
      rectRegion('R1', 'print', 32, 4, 60, 30, IMAGE),
      rectRegion('R3', 'other_print', 10, 10, 20, 16, IMAGE),
      buildRegion('R4', 'other_page', 'polygon', [{ x: 0, y: 34 }, { x: 20, y: 34 }, { x: 10, y: 40 }], 64, 40),
    ],
    resolutions: [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
  });
}

type Json = Record<string, unknown>;

function edit(content: string, change: (file: Json) => void): string {
  const file = JSON.parse(content) as Json;
  change(file);
  return JSON.stringify(file);
}

describe('AOI geometry files', () => {
  it('round-trips a saved version exactly, in canonical order', () => {
    const set = approved();
    const { filename, content } = buildAoiGeometryFile(set);
    expect(filename).toBe(`AOI_${'a'.repeat(12)}_v2.json`);
    const parsed = parseAoiGeometryFile(content, IMAGE);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.file.regions.map((region) => region.id)).toEqual(['R1', 'R2', 'R3', 'R4']);
    expect(parsed.file.image).toEqual({ sha256: IMAGE.sha256, widthPx: 64, heightPx: 40 });
    expect(parsed.file.source).toEqual({ versionNumber: 2, status: 'approved' });
    expect(aoiGeometrySha256({ imageSha256: IMAGE.sha256, imageWidthPx: 64, imageHeightPx: 40, ...parsed.geometry })).toBe(set.geometrySha256);
    expect(parsed.geometry.resolutions).toEqual(set.resolutions);
  });

  it('carries geometry and hashes only: no image, names, reviewers or times', () => {
    const { content } = buildAoiGeometryFile(approved());
    for (const forbidden of ['RA-', 'data:', 'png', '2026-', 'createdBy', 'approvedBy', 'IMG-1', 'AOI-1', 'ED-1']) {
      expect(content).not.toContain(forbidden);
    }
    expect(content).toContain('"boundaryRule"');
    expect(content).toContain('"coordinateSystem"');
  });

  it('refuses a file of another image, or of the same image at other dimensions', () => {
    const { content } = buildAoiGeometryFile(approved());
    expect(parseAoiGeometryFile(content, { ...IMAGE, sha256: 'b'.repeat(64) })).toEqual({ ok: false, error: 'image_hash_mismatch' });
    expect(parseAoiGeometryFile(content, { ...IMAGE, widthPx: 65 })).toEqual({ ok: false, error: 'image_dimensions_mismatch' });
  });

  it('refuses edited geometry whose hash no longer matches', () => {
    const { content } = buildAoiGeometryFile(approved());
    const moved = edit(content, (file) => {
      const regions = file.regions as { points: { x: number; y: number }[] }[];
      const firstPoint = regions[0]?.points[0];
      if (firstPoint !== undefined) firstPoint.x += 1;
    });
    expect(parseAoiGeometryFile(moved, IMAGE)).toEqual({ ok: false, error: 'geometry_hash_mismatch' });
  });

  it('refuses geometry that could not be saved, even with a matching hash', () => {
    const outside = buildRegion('R1', 'print', 'rectangle', [{ x: 32, y: 4 }, { x: 90, y: 30 }], 64, 40);
    const set = aoiSet('AOI-X', IMAGE, { regions: [outside] });
    const { content } = buildAoiGeometryFile({ ...set, geometrySha256: aoiGeometrySha256({ imageSha256: IMAGE.sha256, imageWidthPx: 64, imageHeightPx: 40, regions: [outside], resolutions: [] }) });
    expect(parseAoiGeometryFile(content, IMAGE)).toEqual({ ok: false, error: 'geometry_invalid' });
  });

  it('refuses unknown keys, missing keys, other formats and other versions', () => {
    const { content } = buildAoiGeometryFile(approved());
    expect(parseAoiGeometryFile('not json', IMAGE)).toEqual({ ok: false, error: 'not_json' });
    expect(parseAoiGeometryFile('[]', IMAGE)).toEqual({ ok: false, error: 'unsupported_format' });
    expect(parseAoiGeometryFile(edit(content, (file) => (file.format = 'other')), IMAGE)).toEqual({ ok: false, error: 'unsupported_format' });
    expect(parseAoiGeometryFile(edit(content, (file) => (file.formatVersion = 2)), IMAGE)).toEqual({ ok: false, error: 'unsupported_format' });
    expect(parseAoiGeometryFile(edit(content, (file) => (file.reviewer = 'RA-02')), IMAGE)).toEqual({ ok: false, error: 'invalid_structure' });
    expect(parseAoiGeometryFile(edit(content, (file) => delete file.geometrySha256), IMAGE)).toEqual({ ok: false, error: 'invalid_structure' });
    expect(
      parseAoiGeometryFile(
        edit(content, (file) => {
          const regions = file.regions as Json[];
          if (regions[0] !== undefined) regions[0].category = 'off_book';
        }),
        IMAGE,
      ),
    ).toEqual({ ok: false, error: 'invalid_structure' });
    expect(parseAoiGeometryFile(edit(content, (file) => (file.boundaryRule = 'closed')), IMAGE)).toEqual({ ok: false, error: 'invalid_structure' });
  });

  it('does not export a version whose stored geometry no longer matches its hash', () => {
    const set = approved();
    expect(aoiSetExportable(set)).toBe(true);
    expect(aoiSetExportable({ ...set, geometrySha256: '0'.repeat(64) })).toBe(false);
  });
});
