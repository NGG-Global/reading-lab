import type { AoiSet, AoiSetIntegrityIssue, DatasetChanges, IsoDate, ReferenceImage, StudyDataset } from '../models';
import type { AoiDraftGeometry } from './aoiEditor';
import { aoiGeometrySha256, compareRegionIds, validateAoiGeometry, type AoiGeometryInput, type AoiGeometryReport } from './aoiGeometry';
import { createIdAllocator } from './ids';

/*
 * גרסאות של הגדרות AOI (שלב 16). לכל גרסה של תמונת ייחוס יש רצף גרסאות AOI משלה:
 * טיוטה → נבדקה → מאושרת → הוחלפה. גרסה מאושרת אינה משתנה עוד: שינוי הוא גרסה חדשה,
 * ואישור שלה מעביר את הקודמת למצב "הוחלפה" באותה שמירה, באופן גלוי. לכל תמונה לכל
 * היותר גרסה מאושרת אחת וגרסה פתוחה אחת (טיוטה או נבדקה). המסד אוכף את אותם כללים
 * (מיגרציה 0013).
 */

export interface AoiSetContext {
  /** קוד החוקר/ת המחובר/ת. */
  actor: string;
  now: Date;
}

export function listAoiSets(dataset: StudyDataset, referenceImageId: string): AoiSet[] {
  return dataset.aoiSets
    .filter((set) => set.referenceImageId === referenceImageId)
    .sort((a, b) => a.versionNumber - b.versionNumber);
}

/** הגרסה המאושרת של התמונה. */
export function findApprovedAoiSet(dataset: StudyDataset, referenceImageId: string): AoiSet | null {
  return dataset.aoiSets.find((set) => set.referenceImageId === referenceImageId && set.status === 'approved') ?? null;
}

/** הגרסה הפתוחה לעריכה (טיוטה או נבדקה, שלא הועברה לארכיון). */
export function findOpenAoiSet(dataset: StudyDataset, referenceImageId: string): AoiSet | null {
  return (
    dataset.aoiSets.find(
      (set) =>
        set.referenceImageId === referenceImageId &&
        set.archivedOn === null &&
        (set.status === 'draft' || set.status === 'reviewed'),
    ) ?? null
  );
}

export function nextAoiVersionNumber(dataset: StudyDataset, referenceImageId: string): number {
  return listAoiSets(dataset, referenceImageId).reduce((max, set) => Math.max(max, set.versionNumber), 0) + 1;
}

export function aoiSetGeometry(set: Pick<AoiSet, 'imageSha256' | 'imageWidthPx' | 'imageHeightPx' | 'regions' | 'resolutions'>): AoiGeometryInput {
  return {
    imageSha256: set.imageSha256,
    imageWidthPx: set.imageWidthPx,
    imageHeightPx: set.imageHeightPx,
    regions: set.regions,
    resolutions: set.resolutions,
  };
}

export function geometryForImage(
  image: Pick<ReferenceImage, 'sha256' | 'widthPx' | 'heightPx'>,
  geometry: AoiDraftGeometry,
): AoiGeometryInput {
  return {
    imageSha256: image.sha256,
    imageWidthPx: image.widthPx,
    imageHeightPx: image.heightPx,
    regions: geometry.regions,
    resolutions: geometry.resolutions,
  };
}

export type { AoiSetIntegrityIssue } from '../models';

/**
 * בדיקת השלמות של גרסה שמורה מול גרסת התמונה שלה: הגיבוב והמידות שנשמרו זהים לתמונה,
 * והגיבוב הקנוני של הגיאומטריה תואם את מה שנשמר. גרסה עם ממצא אינה משמשת לסיווג.
 */
export function aoiSetIntegrity(set: AoiSet, image: ReferenceImage | null): AoiSetIntegrityIssue[] {
  const issues: AoiSetIntegrityIssue[] = [];
  if (image?.sha256 !== set.imageSha256) issues.push('image_hash_mismatch');
  if (image !== null && (image.widthPx !== set.imageWidthPx || image.heightPx !== set.imageHeightPx)) {
    issues.push('image_dimensions_mismatch');
  }
  if (aoiGeometrySha256(aoiSetGeometry(set)) !== set.geometrySha256) issues.push('geometry_hash_mismatch');
  return issues;
}

/** בדיקה מלאה של גרסה שמורה: שלמות ותקינות הגיאומטריה. */
export function reviewAoiSet(
  set: AoiSet,
  image: ReferenceImage | null,
): { integrity: AoiSetIntegrityIssue[]; report: AoiGeometryReport } {
  return { integrity: aoiSetIntegrity(set, image), report: validateAoiGeometry(aoiSetGeometry(set)) };
}

/** מיון יציב של הגיאומטריה לשמירה: אזורים לפי המזהה, הכרעות לפי הזוג. */
function sortedGeometry(geometry: AoiDraftGeometry): AoiDraftGeometry {
  return {
    regions: [...geometry.regions].sort((a, b) => compareRegionIds(a.id, b.id)),
    resolutions: [...geometry.resolutions].sort(
      (a, b) => compareRegionIds(a.regionA, b.regionA) || compareRegionIds(a.regionB, b.regionB),
    ),
  };
}

/** גרסה חדשה (טיוטה) של הגדרות ה-AOI של תמונה. */
export function buildNewAoiSetChanges(
  dataset: StudyDataset,
  image: ReferenceImage,
  geometry: AoiDraftGeometry,
  basedOn: AoiSet | null,
  context: AoiSetContext,
): { changes: DatasetChanges; setId: string } {
  const sorted = sortedGeometry(geometry);
  const input = geometryForImage(image, sorted);
  if (!validateAoiGeometry(input).savable) throw new RangeError('The AOI geometry is not valid');
  const id = createIdAllocator('AOI', 5, dataset.aoiSets.map((set) => set.id))();
  const now = context.now.toISOString();
  const set: AoiSet = {
    id,
    referenceImageId: image.id,
    versionNumber: nextAoiVersionNumber(dataset, image.id),
    status: 'draft',
    imageSha256: image.sha256,
    imageWidthPx: image.widthPx,
    imageHeightPx: image.heightPx,
    regions: sorted.regions,
    resolutions: sorted.resolutions,
    geometrySha256: aoiGeometrySha256(input),
    basedOnSetId: basedOn?.id ?? null,
    createdBy: context.actor,
    createdAt: now,
    editedBy: context.actor,
    editedAt: now,
    reviewedBy: null,
    reviewedAt: null,
    approvedBy: null,
    approvedAt: null,
    supersededBySetId: null,
    supersededAt: null,
    archivedOn: null,
  };
  return { changes: { aoiSets: [set] }, setId: id };
}

/**
 * שמירת הגיאומטריה של גרסה פתוחה. גרסה נבדקת שהשתנתה חוזרת לטיוטה, והבדיקה שלה
 * מתבטלת. גרסה מאושרת או מוחלפת אינה נשמרת כך לעולם.
 */
export function buildAoiDraftSaveChanges(set: AoiSet, geometry: AoiDraftGeometry, context: AoiSetContext): DatasetChanges {
  if (set.status !== 'draft' && set.status !== 'reviewed') {
    throw new RangeError('Only a draft or reviewed AOI set changes');
  }
  if (set.archivedOn !== null) throw new RangeError('An archived AOI set does not change');
  const sorted = sortedGeometry(geometry);
  const input = { ...aoiSetGeometry(set), regions: sorted.regions, resolutions: sorted.resolutions };
  if (!validateAoiGeometry(input).savable) throw new RangeError('The AOI geometry is not valid');
  return {
    aoiSets: [
      {
        ...set,
        status: 'draft',
        regions: sorted.regions,
        resolutions: sorted.resolutions,
        geometrySha256: aoiGeometrySha256(input),
        editedBy: context.actor,
        editedAt: context.now.toISOString(),
        reviewedBy: null,
        reviewedAt: null,
      },
    ],
  };
}

/** סימון טיוטה כנבדקת. דורש גיאומטריה ללא כל ממצא (כולל חפיפות שלא הוכרעו). */
export function buildAoiReviewChanges(set: AoiSet, context: AoiSetContext): DatasetChanges {
  if (set.status !== 'draft' || set.archivedOn !== null) throw new RangeError('Only an active draft is reviewed');
  if (!validateAoiGeometry(aoiSetGeometry(set)).approvable) throw new RangeError('The AOI set has open issues');
  return {
    aoiSets: [{ ...set, status: 'reviewed', reviewedBy: context.actor, reviewedAt: context.now.toISOString() }],
  };
}

/** החזרת גרסה נבדקת לטיוטה, ללא שינוי בגיאומטריה. */
export function buildAoiReturnToDraftChanges(set: AoiSet): DatasetChanges {
  if (set.status !== 'reviewed' || set.archivedOn !== null) throw new RangeError('Only a reviewed AOI set returns to draft');
  return { aoiSets: [{ ...set, status: 'draft', reviewedBy: null, reviewedAt: null }] };
}

/**
 * אישור גרסה נבדקת. הגרסה המאושרת הקודמת של אותה תמונה עוברת באותה שמירה למצב
 * "הוחלפה", עם הפניה לגרסה החדשה; הגיאומטריה שלה אינה משתנה. הקודמת נכתבת ראשונה,
 * כדי שבכל רגע תהיה לכל היותר גרסה מאושרת אחת.
 */
export function buildAoiApprovalChanges(
  dataset: StudyDataset,
  set: AoiSet,
  image: ReferenceImage,
  context: AoiSetContext,
): DatasetChanges {
  if (set.status !== 'reviewed' || set.archivedOn !== null) throw new RangeError('Only a reviewed AOI set is approved');
  if (aoiSetIntegrity(set, image).length > 0) throw new RangeError('The AOI set does not match its reference image');
  if (!validateAoiGeometry(aoiSetGeometry(set)).approvable) throw new RangeError('The AOI set has open issues');
  const now = context.now.toISOString();
  const previous = findApprovedAoiSet(dataset, set.referenceImageId);
  const superseded: AoiSet[] =
    previous === null || previous.id === set.id
      ? []
      : [{ ...previous, status: 'superseded', supersededBySetId: set.id, supersededAt: now }];
  return {
    aoiSets: [...superseded, { ...set, status: 'approved', approvedBy: context.actor, approvedAt: now }],
  };
}

/** העברת טיוטה או גרסה נבדקת לארכיון (מנהלי מחקר). גרסה מאושרת אינה מועברת לארכיון. */
export function buildAoiArchiveChanges(set: AoiSet, today: IsoDate): DatasetChanges {
  if (set.status !== 'draft' && set.status !== 'reviewed') throw new RangeError('Only an open AOI set is archived');
  return { aoiSets: [{ ...set, archivedOn: today }] };
}

/** האם קיימת גרסת AOI כלשהי לתמונה (לתצוגה ברשימת התמונות). */
export function aoiSummaryOfImage(
  dataset: StudyDataset,
  referenceImageId: string,
): { approved: AoiSet | null; open: AoiSet | null; versionCount: number } {
  return {
    approved: findApprovedAoiSet(dataset, referenceImageId),
    open: findOpenAoiSet(dataset, referenceImageId),
    versionCount: listAoiSets(dataset, referenceImageId).length,
  };
}
