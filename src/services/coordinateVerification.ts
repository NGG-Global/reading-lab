import type {
  AnalysisCoordinateVerification,
  CoordinateCheck,
  ImageQuadrant,
  KnownPointResult,
} from '../models';

/*
 * אימות מערכת הצירים של קיבועים ממופים (שלב 18B). ההנחה של המערכת: הקואורדינטות נמדדות
 * בפיקסלים של תמונת הייחוס, מהפינה השמאלית העליונה, ו-y גדל כלפי מטה. התיעוד של Pupil Labs
 * אינו מפרט זאת, ולכן בריצת `local_aoi` אף מקטע אינו נספר לפני שאדם אישר את ההנחה במפורש
 * על תיקיית ההעשרה עצמה. המערכת אינה הופכת, מסובבת או מותחת קואורדינטות: אם ההנחה אינה
 * מתקיימת, אין אימות ואין מדידה.
 */

export const COORDINATE_SOURCE_FORMAT = 'pupil_reference_image_fixations';
export const COORDINATE_CONVENTION = 'top_left_y_down_px';

export const COORDINATE_CHECKS = [
  'source_format',
  'image_identity',
  'horizontal_orientation',
  'vertical_orientation',
  'scale',
] as const satisfies readonly CoordinateCheck[];

export const IMAGE_QUADRANTS = [
  'top_left',
  'top_right',
  'bottom_left',
  'bottom_right',
] as const satisfies readonly ImageQuadrant[];

/** הרבע של התמונה שבו נמצאת נקודה. לבחירת נקודות לבדיקה בלבד, לא לסיווג. */
export function quadrantOf(x: number, y: number, widthPx: number, heightPx: number): ImageQuadrant {
  const right = x >= widthPx / 2;
  return y >= heightPx / 2 ? (right ? 'bottom_right' : 'bottom_left') : right ? 'top_right' : 'top_left';
}

/**
 * התאמה בשני רבעים מנוגדים נדרשת: נקודות ברבע אחד, או בשני רבעים סמוכים, אינן שוללות
 * ציר הפוך.
 */
export function hasOppositeMatches(points: Readonly<Record<ImageQuadrant, KnownPointResult | null>>): boolean {
  return (
    (points.top_left === 'match' && points.bottom_right === 'match') ||
    (points.top_right === 'match' && points.bottom_left === 'match')
  );
}

/** כל הבדיקות אושרו, ויש התאמה בשני רבעים מנוגדים. */
export function isCompleteVerification(
  checks: readonly CoordinateCheck[],
  points: Readonly<Record<ImageQuadrant, KnownPointResult>>,
): boolean {
  return (
    checks.length === COORDINATE_CHECKS.length &&
    COORDINATE_CHECKS.every((check) => checks.includes(check)) &&
    hasOppositeMatches(points)
  );
}

/** מה שהאימות מתייחס אליו: תיקייה, תמונה בספרייה ותמונה בייצוא. */
export interface VerificationSubject {
  groupSha256: string;
  referenceImageId: string;
  libraryImageSha256: string;
  exportImageSha256: string;
  imageWidthPx: number;
  imageHeightPx: number;
}

type VerificationFacts = Pick<
  AnalysisCoordinateVerification,
  keyof VerificationSubject | 'sourceFormat' | 'convention' | 'withdrawnBy' | 'checks' | 'knownPoints'
>;

/** האם אימות תקף לתיקייה ולתמונה כפי שהן כעת. תמונה אחרת או ייצוא אחר דורשים אימות חדש. */
export function verificationApplies(entry: VerificationFacts, subject: VerificationSubject): boolean {
  return (
    entry.withdrawnBy === null &&
    entry.sourceFormat === COORDINATE_SOURCE_FORMAT &&
    entry.convention === COORDINATE_CONVENTION &&
    entry.groupSha256 === subject.groupSha256 &&
    entry.referenceImageId === subject.referenceImageId &&
    entry.libraryImageSha256 === subject.libraryImageSha256 &&
    entry.exportImageSha256 === subject.exportImageSha256 &&
    entry.imageWidthPx === subject.imageWidthPx &&
    entry.imageHeightPx === subject.imageHeightPx &&
    isCompleteVerification(entry.checks, entry.knownPoints)
  );
}
