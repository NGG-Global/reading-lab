import type { AoiSet, ReferenceImage } from '../models';

/*
 * כללי השמירה של גרסאות AOI (שלב 16), כפי שמסד הנתונים אוכף אותם (מיגרציה 0013,
 * `private.guard_aoi_set`). המאגר בזיכרון (ההדגמה) ומאגרי הבדיקות משתמשים בהם, כדי
 * שההתנהגות תהיה זהה בכל סביבה. שום גרסה מאושרת אינה משתנה בשקט.
 */

export type AoiSetRuleViolation = 'invalid' | 'forbidden';

const GEOMETRY_FIELDS = ['regions', 'resolutions', 'geometrySha256'] as const;
const FIXED_FIELDS = [
  'referenceImageId',
  'versionNumber',
  'imageSha256',
  'imageWidthPx',
  'imageHeightPx',
  'basedOnSetId',
  'createdBy',
] as const;

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * בדיקת שמירה של גרסת AOI אחת. `before` – הגרסה השמורה (`undefined` ביצירה). `image`
 * – גרסת תמונת הייחוס שהסט מפנה אליה. `siblings` – הגרסאות השמורות של אותה תמונה.
 */
export function checkAoiSetWrite(
  before: AoiSet | undefined,
  after: AoiSet,
  image: ReferenceImage | undefined,
  siblings: readonly AoiSet[],
): AoiSetRuleViolation | null {
  if (image === undefined) return 'invalid';
  if (before === undefined) {
    // גרסה חדשה: טיוטה, צמודה לתמונה, במספר הגרסה הבא.
    if (after.status !== 'draft' || after.archivedOn !== null) return 'invalid';
    if (after.imageSha256 !== image.sha256 || after.imageWidthPx !== image.widthPx || after.imageHeightPx !== image.heightPx) {
      return 'invalid';
    }
    if (after.versionNumber !== Math.max(0, ...siblings.map((set) => set.versionNumber)) + 1) return 'invalid';
    return null;
  }
  if (FIXED_FIELDS.some((field) => !same(before[field], after[field]))) return 'forbidden';
  if (before.archivedOn !== null) return 'forbidden';
  if (before.status === 'superseded') return 'forbidden';
  const geometryChanged = GEOMETRY_FIELDS.some((field) => !same(before[field], after[field]));
  if (before.status === 'approved') {
    // המעבר היחיד: "הוחלפה", בלי שום שינוי אחר.
    if (after.status !== 'superseded' || geometryChanged || after.supersededBySetId === null) return 'forbidden';
    if (!same(before.approvedBy, after.approvedBy) || !same(before.reviewedBy, after.reviewedBy)) return 'forbidden';
    const successor = siblings.find((set) => set.id === after.supersededBySetId);
    if (successor === undefined || successor.versionNumber <= before.versionNumber) return 'invalid';
    if (successor.status !== 'reviewed' && successor.status !== 'approved') return 'invalid';
    return null;
  }
  // טיוטה או גרסה נבדקת.
  if (after.archivedOn !== null) return after.status === before.status && !geometryChanged ? null : 'invalid';
  const transition = `${before.status}>${after.status}`;
  if (!['draft>draft', 'draft>reviewed', 'reviewed>draft', 'reviewed>approved'].includes(transition)) return 'invalid';
  if (geometryChanged && after.status !== 'draft') return 'invalid';
  if (after.status === 'reviewed' && after.reviewedBy === null) return 'invalid';
  if (after.status === 'approved' && (after.approvedBy === null || after.reviewedBy === null)) return 'invalid';
  if (after.status === 'draft' && after.reviewedBy !== null) return 'invalid';
  return null;
}

/** לכל תמונה לכל היותר גרסה מאושרת אחת וגרסה פתוחה אחת. מחזיר את התמונה המפרה. */
export function aoiSetUniquenessViolation(sets: readonly AoiSet[]): string | null {
  const approved = new Set<string>();
  const open = new Set<string>();
  for (const set of sets) {
    if (set.status === 'approved') {
      if (approved.has(set.referenceImageId)) return set.referenceImageId;
      approved.add(set.referenceImageId);
    }
    if ((set.status === 'draft' || set.status === 'reviewed') && set.archivedOn === null) {
      if (open.has(set.referenceImageId)) return set.referenceImageId;
      open.add(set.referenceImageId);
    }
  }
  return null;
}

/**
 * כמו `private.guard_aoi_set`: כל צעד נרשם בשם המשתמש/ת המחובר/ת – יצירה ושינוי
 * גיאומטריה (`createdBy`, `editedBy`), סימון כנבדקת (`reviewedBy`) ואישור
 * (`approvedBy`). החלפה והעברה לארכיון אינן רושמות מחבר/ת. `actor` – קוד החוקר/ת.
 */
export function aoiSetAuthorshipViolation(before: AoiSet | undefined, after: AoiSet, actor: string | null): boolean {
  if (before === undefined) return after.createdBy !== actor || after.editedBy !== actor;
  const geometryChanged = GEOMETRY_FIELDS.some((field) => !same(before[field], after[field]));
  if (geometryChanged && after.editedBy !== actor) return true;
  if (before.status === 'draft' && after.status === 'reviewed' && after.reviewedBy !== actor) return true;
  if (before.status === 'reviewed' && after.status === 'approved' && after.approvedBy !== actor) return true;
  return false;
}
