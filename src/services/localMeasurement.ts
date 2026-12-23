import type {
  AnalysisLocalProvenance,
  AoiSet,
  FixationQuarantineReason,
  GazeCoordinateVerification,
  LocalAoiBasis,
  LocalAoiReference,
  LocalAoiSectionBlocker,
  LocalAoiSkip,
  LocalGazeCategory,
  LocalUnknownReason,
  PupilMapperVariant,
  ReferenceImage,
  StudyDataset,
} from '../models';
import { sha256Text } from '../utils/sha256';
import { createAoiClassifier, parseExactDecimal, type AoiClassifier, type AoiPointOutcome } from './aoiGeometry';
import { aoiSetGeometry, aoiSetIntegrity, findApprovedAoiSet } from './aoiSets';
import { verificationApplies, type VerificationSubject } from './coordinateVerification';
import type { FixationRecord } from './gazeRecords';

/*
 * המדידה המקומית (שלב 18B): הקטגוריה של כל קיבוע בריצת `local_aoi`, לפי גרסת ה-AOI
 * המאושרת של תמונת הייחוס ומנוע הגיאומטריה הקיים (`aoiGeometry`). פונקציות טהורות.
 *
 * השיוך של Pupil Cloud נשאר ברשומה (`category`, `quarantine`, `labelIds`) ואינו משתנה;
 * הסיווג המקומי מחושב לצדו ואינו קורא אותו. בעיה בתוויות של Pupil אינה פוסלת קיבוע כאן;
 * בעיה בקיבוע עצמו (מפתח, משך, זמנים, מיפוי, כפילות) פוסלת אותו בשני המקורות.
 */

/** משתנה בכל שינוי שעשוי לשנות תוצאה של סיווג. חלק מטביעת ההגדרות של כל אישור מקומי. */
export const LOCAL_CLASSIFICATION_ALGORITHM = 'aoi-half-open-1';

export const LOCAL_GAZE_CATEGORIES = [
  'print',
  'illustration',
  'other_print',
  'other_page',
  'ignore',
  'outside_all_aois',
  'off_book',
  'mapping_missing',
  'unknown',
] as const satisfies readonly LocalGazeCategory[];

export interface LocalFixation {
  /** `null` – הקיבוע עצמו בהסגר, ואינו נספר בשום קטגוריה. */
  category: LocalGazeCategory | null;
  quarantine: FixationQuarantineReason | null;
  /** מדוע הקטגוריה אינה ידועה. */
  unknownReason: LocalUnknownReason | null;
  regionIds: readonly string[];
}

/** מיקום הקיבוע מול ההגדרה, או הסיבה שאין מיקום. */
export function locateFixation(
  record: Pick<FixationRecord, 'onBook' | 'referencePoint'>,
  classifier: AoiClassifier,
): AoiPointOutcome | { kind: LocalAoiSkip } {
  if (!record.onBook || record.referencePoint === null) return { kind: 'not_mapped' };
  const x = parseExactDecimal(record.referencePoint.x);
  const y = parseExactDecimal(record.referencePoint.y);
  return x === null || y === null ? { kind: 'invalid_coordinates' } : classifier.classify(x, y);
}

/**
 * הקטגוריה המקומית של קיבוע. מיפוי חסר אינו מבט מחוץ לספר, ונקודה מחוץ לכל אזור אינה
 * איור. חפיפה שלא הוכרעה, מיקום לא תקין ונקודה שסומנה "על התמונה" אך נמצאת מחוץ לה –
 * לא ידוע.
 */
export function classifyLocally(record: FixationRecord, classifier: AoiClassifier | null): LocalFixation {
  const result = (
    category: LocalGazeCategory,
    regionIds: readonly string[] = [],
    unknownReason: LocalUnknownReason | null = null,
  ): LocalFixation => ({ category, quarantine: null, unknownReason, regionIds });
  if (record.fundamentalQuarantine !== null) {
    return { category: null, quarantine: record.fundamentalQuarantine, unknownReason: null, regionIds: [] };
  }
  if (record.mapping === 'off') return result('off_book');
  if (record.mapping === 'missing') return result('mapping_missing');
  if (record.mapping === null || classifier === null) return result('unknown', [], 'not_classified');
  const located = locateFixation(record, classifier);
  switch (located.kind) {
    case 'category':
      return result(located.category, located.regionIds);
    case 'ignored':
      return result('ignore', located.regionIds);
    case 'none':
      return result('outside_all_aois');
    case 'unresolved':
      return result('unknown', located.regionIds, 'unresolved_overlap');
    case 'outside_image':
      return result('unknown', [], 'outside_image');
    case 'invalid_coordinates':
      return result('unknown', [], 'invalid_coordinates');
    case 'not_mapped':
      return result('unknown', [], 'not_classified');
  }
}

/** תמונת הייחוס שבייצוא, כפי שנקראה מהקובץ. */
export interface ExportedImage {
  sha256: string;
  widthPx: number | null;
  heightPx: number | null;
}

export interface LocalAoiSetup {
  image: ReferenceImage | null;
  /** הגרסה המאושרת והשלמה של התמונה, גם כשיש חסם אחר. */
  approved: AoiSet | null;
  /** הגרסה שבה מסווגים בפועל. `null` כשיש חסם. */
  set: AoiSet | null;
  basis: LocalAoiBasis | null;
  blockers: LocalAoiSectionBlocker[];
}

/**
 * התנאים לסיווג מקומי של תיקיית העשרה: קואורדינטות בפיקסלים של תמונת הייחוס, שיוך מאושר
 * לתמונה בספרייה, גרסת AOI מאושרת ושלמה, ותמונה בייצוא שמידותיה זהות. שום קואורדינטה
 * אינה מותאמת למידות אחרות.
 */
export function resolveLocalSetup(
  dataset: StudyDataset,
  variant: PupilMapperVariant | null,
  imageId: string | null,
  exported: ExportedImage | null,
): LocalAoiSetup {
  const blockers: LocalAoiSectionBlocker[] = [];
  if (variant !== 'reference_image') blockers.push('mapper_without_image_coordinates');
  const image = imageId === null ? null : (dataset.referenceImages.find((entry) => entry.id === imageId) ?? null);
  if (image === null) blockers.push('reference_not_confirmed');
  const candidate = image === null ? null : findApprovedAoiSet(dataset, image.id);
  if (image !== null && candidate === null) blockers.push('no_approved_aoi');
  const intact = candidate !== null && aoiSetIntegrity(candidate, image).length === 0;
  if (candidate !== null && !intact) blockers.push('aoi_integrity_failed');
  if (exported === null) blockers.push('export_image_missing');
  else if (exported.widthPx === null || exported.heightPx === null) blockers.push('export_image_dimensions_unknown');
  else if (
    candidate !== null &&
    (exported.widthPx !== candidate.imageWidthPx || exported.heightPx !== candidate.imageHeightPx)
  ) {
    blockers.push('dimensions_mismatch');
  }
  const approved = intact ? candidate : null;
  if (blockers.length > 0 || approved === null || exported === null) {
    return { image, approved, set: null, basis: null, blockers };
  }
  return {
    image,
    approved,
    set: approved,
    basis: exported.sha256 === approved.imageSha256 ? 'content' : 'confirmed_dimensions',
    blockers,
  };
}

/** גרסת ה-AOI המאושרת והשלמה של תמונה. `null` – אין, או שהיא אינה תואמת את התמונה. */
export function findIntactApprovedSet(dataset: StudyDataset, image: ReferenceImage | null): AoiSet | null {
  if (image === null) return null;
  const set = findApprovedAoiSet(dataset, image.id);
  return set !== null && aoiSetIntegrity(set, image).length === 0 ? set : null;
}

export function classifierOf(set: AoiSet | null): AoiClassifier | null {
  return set === null ? null : createAoiClassifier(aoiSetGeometry(set));
}

export function aoiReferenceOf(set: AoiSet): LocalAoiReference {
  return {
    setId: set.id,
    versionNumber: set.versionNumber,
    geometrySha256: set.geometrySha256,
    imageSha256: set.imageSha256,
  };
}

/** שם קצר וקבוע של גרסת AOI מקומית, לתצוגה ולקובצי הניתוח. ריק כשאין גרסה. */
export function localAoiLabel(aoi: LocalAoiReference | null): string {
  return aoi === null ? '' : `local-v${String(aoi.versionNumber)}-${aoi.geometrySha256.slice(0, 12)}`;
}

/** מה שהאימות צריך לכסות, מהתיקייה, מהתמונה שבספרייה ומגיבוב התמונה שבייצוא. */
export function verificationSubjectOf(
  groupSha256: string | null,
  image: ReferenceImage | null,
  exportImageSha256: string | null,
): VerificationSubject | null {
  if (groupSha256 === null || image === null || exportImageSha256 === null) return null;
  return {
    groupSha256,
    referenceImageId: image.id,
    libraryImageSha256: image.sha256,
    exportImageSha256,
    imageWidthPx: image.widthPx,
    imageHeightPx: image.heightPx,
  };
}

/** האימות, אם הוא תקף למצב הנוכחי של התיקייה והתמונה. */
export function applicableVerification(
  verification: GazeCoordinateVerification | undefined,
  subject: VerificationSubject | null,
): GazeCoordinateVerification | null {
  return verification !== undefined && subject !== null && verificationApplies(verification, subject)
    ? verification
    : null;
}

/* ---------- טביעות ---------- */

export interface LocalContextInput {
  recordingId: string | null;
  sessionId: string | null;
  conditionId: string | null;
  printedLanguage: string | null;
  childId: string | null;
  classificationStatus: string | null;
  observedPrintedLanguage: string | null;
  referenceImageId: string | null;
  referenceImageSha256: string | null;
  /** הפירוש המאומת של הקואורדינטות. `null` – אין אימות תקף. */
  verification: GazeCoordinateVerification | null;
}

/**
 * טביעת ההקשר של מקטע מקומי. כוללת את הפירוש המאומת של הקואורדינטות ולא את זהות המאמת/ת
 * או את מזהה הרשומה: אימות חוזר של אותו פירוש אינו מבטל אישור, וביטול או תמונה אחרת – כן.
 */
export function localContextDigest(input: LocalContextInput): string {
  const { verification } = input;
  return sha256Text(
    JSON.stringify([
      'analysis-context-local-1',
      input.recordingId,
      input.sessionId,
      input.conditionId,
      input.printedLanguage,
      input.childId,
      input.classificationStatus,
      input.observedPrintedLanguage,
      input.referenceImageId,
      input.referenceImageSha256,
      verification === null
        ? null
        : [
            verification.sourceFormat,
            verification.convention,
            verification.groupSha256,
            verification.referenceImageId,
            verification.libraryImageSha256,
            verification.exportImageSha256,
            verification.imageWidthPx,
            verification.imageHeightPx,
          ],
    ]),
  );
}

/** טביעת ההגדרות: מקור המדידה, האלגוריתם, גרסת ה-AOI המאושרת, התיקייה והקבצים. */
export function localConfigurationDigest(input: {
  groupSha256: string | null;
  fileSha256s: readonly string[];
  aoi: LocalAoiReference | null;
}): string {
  const { aoi } = input;
  return sha256Text(
    JSON.stringify([
      'analysis-configuration-local-1',
      LOCAL_CLASSIFICATION_ALGORITHM,
      input.groupSha256,
      [...input.fileSha256s].sort(),
      aoi === null ? null : [aoi.setId, aoi.versionNumber, aoi.geometrySha256, aoi.imageSha256],
    ]),
  );
}

/** טביעת שורות הקיבוע כפי שסווגו מקומית. התוויות של Pupil Cloud אינן חלק ממנה. */
export function localDataDigest(
  sectionKey: string,
  sourceFileShas: readonly string[],
  records: readonly FixationRecord[],
  localOf: (record: FixationRecord) => LocalFixation,
): string {
  const lines = [...records]
    .sort((a, b) => a.line - b.line)
    .map((record) => {
      const local = localOf(record);
      return [
        String(record.line),
        record.fixationId,
        local.category ?? '',
        local.quarantine ?? '',
        local.unknownReason ?? '',
        record.durationMs === null ? '' : String(record.durationMs),
        record.startNs === null ? '' : record.startNs.toString(),
        record.endNs === null ? '' : record.endNs.toString(),
        record.referencePoint?.x ?? '',
        record.referencePoint?.y ?? '',
      ].join('|');
    });
  return sha256Text(JSON.stringify(['analysis-data-local-1', sectionKey, [...sourceFileShas].sort(), lines]));
}

/** האם הסכומים הנוספים של שתי החלטות מקומיות זהים, בעיגול ל-0.001 מילישנייה. */
export function localTotalsEqual(a: AnalysisLocalProvenance, b: AnalysisLocalProvenance): boolean {
  const same = (x: { ms: number; count: number }, y: { ms: number; count: number }) =>
    x.count === y.count && Math.round(x.ms * 1000) === Math.round(y.ms * 1000);
  return same(a.ignore, b.ignore) && same(a.outsideAllAois, b.outsideAllAois);
}
