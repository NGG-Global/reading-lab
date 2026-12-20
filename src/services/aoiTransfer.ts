import { z } from 'zod';
import type { AoiFileError, AoiSet, ReferenceImage } from '../models';
import type { AoiDraftGeometry } from './aoiEditor';
import {
  AOI_CATEGORIES,
  aoiGeometrySha256,
  compareRegionIds,
  MAX_AOI_REGIONS,
  MAX_POLYGON_VERTICES,
  validateAoiGeometry,
} from './aoiGeometry';
import { aoiSetGeometry, geometryForImage } from './aoiSets';

/*
 * ייצוא וייבוא של גיאומטריית AOI כקובץ JSON (שלב 16). הקובץ מכיל את הגיאומטריה בלבד:
 * גיבוב התמונה ומידותיה, האזורים וההכרעות, גיבוב הגיאומטריה ומספר הגרסה ומצבה. אין בו
 * תמונה, שם קובץ, נתיב, מזהה רשומה, קוד חוקר/ת, מועד או טקסט חופשי. ייבוא יוצר טיוטה
 * חדשה בלבד, ורק לתמונה שגיבובה ומידותיה זהים לאלה שבקובץ.
 */

export const AOI_FILE_FORMAT = 'reading-lab-aoi';
export const AOI_FILE_FORMAT_VERSION = 1;
/** גודל מרבי של קובץ שמיובא. */
export const MAX_AOI_FILE_BYTES = 2 * 1024 * 1024;

/** מוסכמות הקואורדינטות והגבול, כפי שהן מתועדות בקובץ לקורא/ת חיצוני/ת. */
const COORDINATE_SYSTEM = 'image_px_origin_top_left_x_right_y_down';
const BOUNDARY_RULE = 'point_on_boundary_belongs_if_point_infinitesimally_right_then_below_is_inside';

export type { AoiFileError } from '../models';

const point = z.strictObject({ x: z.number(), y: z.number() });
const fileSchema = z.strictObject({
  format: z.literal(AOI_FILE_FORMAT),
  formatVersion: z.literal(AOI_FILE_FORMAT_VERSION),
  coordinateSystem: z.literal(COORDINATE_SYSTEM),
  boundaryRule: z.literal(BOUNDARY_RULE),
  image: z.strictObject({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    widthPx: z.number().int().positive(),
    heightPx: z.number().int().positive(),
  }),
  source: z.strictObject({
    versionNumber: z.number().int().positive(),
    status: z.enum(['draft', 'reviewed', 'approved', 'superseded']),
  }),
  geometrySha256: z.string().regex(/^[0-9a-f]{64}$/),
  regions: z
    .array(
      z.strictObject({
        id: z.string().max(8),
        category: z.enum(AOI_CATEGORIES as [string, ...string[]]),
        shape: z.enum(['rectangle', 'polygon']),
        points: z.array(point).max(MAX_POLYGON_VERTICES),
        normalized: z.array(point).max(MAX_POLYGON_VERTICES),
      }),
    )
    .max(MAX_AOI_REGIONS),
  resolutions: z
    .array(z.strictObject({ regionA: z.string().max(8), regionB: z.string().max(8), winner: z.string().max(8) }))
    .max(MAX_AOI_REGIONS * 4),
});

export type AoiGeometryFile = z.infer<typeof fileSchema>;

/** קובץ JSON של גרסה שמורה. הגיאומטריה נכתבת בסדר קנוני, עם הגיבוב שנשמר. */
export function buildAoiGeometryFile(set: AoiSet): { filename: string; content: string } {
  const file: AoiGeometryFile = {
    format: AOI_FILE_FORMAT,
    formatVersion: AOI_FILE_FORMAT_VERSION,
    coordinateSystem: COORDINATE_SYSTEM,
    boundaryRule: BOUNDARY_RULE,
    image: { sha256: set.imageSha256, widthPx: set.imageWidthPx, heightPx: set.imageHeightPx },
    source: { versionNumber: set.versionNumber, status: set.status },
    geometrySha256: set.geometrySha256,
    regions: [...set.regions]
      .sort((a, b) => compareRegionIds(a.id, b.id))
      .map((region) => ({
        id: region.id,
        category: region.category,
        shape: region.shape,
        points: region.points.map((entry) => ({ x: entry.x, y: entry.y })),
        normalized: region.normalized.map((entry) => ({ x: entry.x, y: entry.y })),
      })),
    resolutions: [...set.resolutions]
      .sort((a, b) => compareRegionIds(a.regionA, b.regionA) || compareRegionIds(a.regionB, b.regionB))
      .map((entry) => ({ regionA: entry.regionA, regionB: entry.regionB, winner: entry.winner })),
  };
  return {
    filename: `AOI_${set.imageSha256.slice(0, 12)}_v${String(set.versionNumber)}.json`,
    content: `${JSON.stringify(file, null, 2)}\n`,
  };
}

/**
 * קורא קובץ גיאומטריה ובודק אותו מול גרסת התמונה שאליה הוא מיובא: מבנה קפדני (מפתח לא
 * מוכר דוחה את הקובץ), גיבוב התמונה ומידותיה זהים, גיבוב הגיאומטריה תואם את האזורים,
 * והגיאומטריה תקינה לשמירה. שום דבר אינו נשמר כאן.
 */
export function parseAoiGeometryFile(
  text: string,
  image: Pick<ReferenceImage, 'sha256' | 'widthPx' | 'heightPx'>,
): { ok: true; geometry: AoiDraftGeometry; file: AoiGeometryFile } | { ok: false; error: AoiFileError } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not_json' };
  }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    (raw as { format?: unknown }).format !== AOI_FILE_FORMAT ||
    (raw as { formatVersion?: unknown }).formatVersion !== AOI_FILE_FORMAT_VERSION
  ) {
    return { ok: false, error: 'unsupported_format' };
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'invalid_structure' };
  const file = parsed.data;
  if (file.image.sha256 !== image.sha256) return { ok: false, error: 'image_hash_mismatch' };
  if (file.image.widthPx !== image.widthPx || file.image.heightPx !== image.heightPx) {
    return { ok: false, error: 'image_dimensions_mismatch' };
  }
  const geometry: AoiDraftGeometry = {
    regions: file.regions.map((region) => ({
      id: region.id,
      category: AOI_CATEGORIES.find((category) => category === region.category) ?? 'ignore',
      shape: region.shape,
      points: region.points,
      normalized: region.normalized,
    })),
    resolutions: file.resolutions,
  };
  const input = geometryForImage(image, geometry);
  if (aoiGeometrySha256(input) !== file.geometrySha256) return { ok: false, error: 'geometry_hash_mismatch' };
  if (!validateAoiGeometry(input).savable) return { ok: false, error: 'geometry_invalid' };
  return { ok: true, geometry, file };
}

/** האם גרסה שמורה ניתנת לייצוא: הגיאומטריה שלה תואמת את הגיבוב שנשמר. */
export function aoiSetExportable(set: AoiSet): boolean {
  return aoiGeometrySha256(aoiSetGeometry(set)) === set.geometrySha256;
}
