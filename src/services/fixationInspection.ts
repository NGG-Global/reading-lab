import type {
  AoiSet,
  CoordinateCheck,
  FixationQuarantineReason,
  GazeCategory,
  GazeCoordinateVerification,
  ImageQuadrant,
  KnownPointResult,
  LocalGazeCategory,
  LocalUnknownReason,
  StudyDataset,
  VerificationProblem,
} from '../models';
import {
  COORDINATE_CONVENTION,
  COORDINATE_SOURCE_FORMAT,
  IMAGE_QUADRANTS,
  isCompleteVerification,
  quadrantOf,
} from './coordinateVerification';
import type { GazeAnalysis, PupilGroupReport } from './gazeImport';
import type { FixationRecord } from './gazeRecords';
import {
  classifierOf,
  classifyLocally,
  LOCAL_GAZE_CATEGORIES,
  resolveLocalSetup,
  type LocalAoiSetup,
} from './localMeasurement';

/*
 * הנתונים של תצוגת הקיבועים ושל אימות הקואורדינטות (שלב 18B): קיבועים שיובאו, במקום שבו הם
 * רשומים בקובץ, מעל תמונת הייחוס שבאותו ייצוא. פונקציות טהורות; אין כאן התאמה, היפוך,
 * סיבוב או שינוי מידה של קואורדינטה.
 */

export interface InspectionPoint {
  record: FixationRecord;
  key: string;
  /** מקום הקיבוע במקטע שלו לפי זמן ההתחלה, החל מ-1. */
  order: number;
  /** המיקום לציור. הסיווג עצמו נעשה על הטקסט המדויק. */
  x: number;
  y: number;
  category: LocalGazeCategory | null;
  quarantine: FixationQuarantineReason | null;
  unknownReason: LocalUnknownReason | null;
  regionIds: readonly string[];
  /** השיוך של Pupil Cloud, לתצוגה לצד הסיווג המקומי. `null` – הקיבוע בהסגר לפי מקור זה. */
  pupilCategory: GazeCategory | null;
  insideImage: boolean;
}

export interface InspectionSection {
  key: string;
  sectionId: string;
  recordingRef: string;
}

export interface FixationInspection {
  setup: LocalAoiSetup;
  /** האזורים שמצוירים: גרסת ה-AOI שבה סווגו הקיבועים. `null` – אין גרסה שניתן להחיל. */
  aoiSet: AoiSet | null;
  widthPx: number | null;
  heightPx: number | null;
  sections: InspectionSection[];
  points: InspectionPoint[];
  /** כל הקיבועים של התיקייה לפי הקטגוריה המקומית, כולל אלה שאין להם מיקום. */
  totals: Record<LocalGazeCategory, { count: number; ms: number }>;
  quarantinedCount: number;
}

function numberOf(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function byStart(a: FixationRecord, b: FixationRecord): number {
  if (a.startNs !== null && b.startNs !== null && a.startNs !== b.startNs) return a.startNs < b.startNs ? -1 : 1;
  return a.line - b.line;
}

/** תצוגת הקיבועים של תיקיית העשרה, או של מקטע אחד שלה. */
export function buildFixationInspection(
  dataset: StudyDataset,
  analysis: GazeAnalysis,
  report: PupilGroupReport,
  sectionKey: string | null,
): FixationInspection {
  const image = report.group.referenceImage;
  const setup = resolveLocalSetup(
    dataset,
    report.analysis.variant,
    report.confirmation?.imageId ?? null,
    image,
  );
  const classifier = classifierOf(setup.set);
  const totals = Object.fromEntries(
    LOCAL_GAZE_CATEGORIES.map((category) => [category, { count: 0, ms: 0 }]),
  ) as FixationInspection['totals'];
  const sections = new Map<string, InspectionSection>();
  const orders = new Map<string, number>();
  const points: InspectionPoint[] = [];
  let quarantinedCount = 0;
  const records = analysis.fixations.filter((record) => record.groupId === report.group.id).sort(byStart);
  for (const record of records) {
    const section = record.sectionKey ?? '';
    if (record.sectionKey !== null && !sections.has(section)) {
      sections.set(section, { key: section, sectionId: record.sectionId, recordingRef: record.recordingRef });
    }
    if (sectionKey !== null && section !== sectionKey) continue;
    const order = (orders.get(section) ?? 0) + 1;
    orders.set(section, order);
    const local = classifyLocally(record, classifier);
    if (local.category === null) quarantinedCount += 1;
    else {
      totals[local.category].count += 1;
      totals[local.category].ms += record.durationMs ?? 0;
    }
    if (record.referencePoint === null) continue;
    const x = numberOf(record.referencePoint.x);
    const y = numberOf(record.referencePoint.y);
    if (x === null || y === null) continue;
    points.push({
      record,
      key: `${record.fileSha}:${String(record.line)}`,
      order,
      x,
      y,
      category: local.category,
      quarantine: local.quarantine,
      unknownReason: local.unknownReason,
      regionIds: local.regionIds,
      pupilCategory: record.category,
      insideImage:
        image?.widthPx != null && image.heightPx !== null && x >= 0 && y >= 0 && x < image.widthPx && y < image.heightPx,
    });
  }
  return {
    setup,
    aoiSet: setup.set,
    widthPx: image?.widthPx ?? null,
    heightPx: image?.heightPx ?? null,
    sections: [...sections.values()],
    points,
    totals,
    quarantinedCount,
  };
}

/** רווח גדול מזה בין סוף קיבוע לתחילת הבא אחריו אינו רצף סריקה אחד. */
export const SCANPATH_MAX_GAP_MS = 1_000;

/**
 * הקווים של רצף הסריקה. קו מחבר רק שני קיבועים עוקבים של אותו מקטע (ולכן של אותה הקלטה),
 * שהמרווח ביניהם אינו עולה על הסף. קיבוע שאינו מוצג – מסונן, מחוץ לתמונה או בלי מיפוי –
 * קוטע את הקו, וכך גם זמן חסר: הקו אינו מדלג על מה שלא ידוע.
 */
export function scanpathSegments(points: readonly InspectionPoint[]): InspectionPoint[][] {
  const sections = new Map<string, InspectionPoint[]>();
  for (const point of points) {
    const key = point.record.sectionKey;
    if (key === null) continue;
    const list = sections.get(key);
    if (list === undefined) sections.set(key, [point]);
    else list.push(point);
  }
  const segments: InspectionPoint[][] = [];
  for (const list of sections.values()) {
    list.sort((a, b) => a.order - b.order);
    let current: InspectionPoint[] = [];
    let previous: InspectionPoint | null = null;
    for (const point of list) {
      const end = previous?.record.endNs ?? null;
      const start = point.record.startNs;
      const continues =
        previous !== null &&
        point.order === previous.order + 1 &&
        end !== null &&
        start !== null &&
        start - end <= BigInt(SCANPATH_MAX_GAP_MS) * 1_000_000n;
      if (!continues) {
        if (current.length > 1) segments.push(current);
        current = [];
      }
      current.push(point);
      previous = point;
    }
    if (current.length > 1) segments.push(current);
  }
  return segments;
}

/** רדיוסים בפיקסלי מסך. שטח העיגול יחסי למשך, בין הגבולות. */
export const MIN_POINT_RADIUS = 3;
export const MAX_POINT_RADIUS = 26;

export function pointRadius(durationMs: number | null): number {
  const radius = 0.45 * Math.sqrt(Math.max(0, durationMs ?? 0));
  return Math.min(MAX_POINT_RADIUS, Math.max(MIN_POINT_RADIUS, radius));
}

/** הקיבועים שעל התמונה בכל רבע, מהארוך לקצר: נקודות נוחות לזיהוי. קיבוע בהסגר אינו מוצע. */
export function quadrantCandidates(inspection: FixationInspection): Record<ImageQuadrant, InspectionPoint[]> {
  const result: Record<ImageQuadrant, InspectionPoint[]> = {
    top_left: [],
    top_right: [],
    bottom_left: [],
    bottom_right: [],
  };
  const { widthPx, heightPx } = inspection;
  if (widthPx === null || heightPx === null) return result;
  for (const point of inspection.points) {
    if (point.insideImage && point.quarantine === null) {
      result[quadrantOf(point.x, point.y, widthPx, heightPx)].push(point);
    }
  }
  for (const quadrant of IMAGE_QUADRANTS) {
    result[quadrant].sort((a, b) => (b.record.durationMs ?? 0) - (a.record.durationMs ?? 0));
  }
  return result;
}

/** תשובת הבודק/ת לנקודה. `mismatch` אינה נשמרת לעולם: היא מונעת אימות. */
export type KnownPointAnswer = KnownPointResult | 'mismatch' | null;

/** מה חסר לפני שניתן לאשר. ריק – ניתן לאשר. */
export function verificationProblems(
  checks: readonly CoordinateCheck[],
  answers: Readonly<Record<ImageQuadrant, KnownPointAnswer>>,
): VerificationProblem[] {
  const values = IMAGE_QUADRANTS.map((quadrant) => answers[quadrant]);
  if (values.includes('mismatch')) return ['mismatch'];
  if (values.includes(null)) return ['unanswered_points'];
  const known = Object.fromEntries(
    IMAGE_QUADRANTS.map((quadrant) => [quadrant, answers[quadrant] === 'match' ? 'match' : 'no_points']),
  ) as Record<ImageQuadrant, KnownPointResult>;
  if (!isCompleteVerification(['source_format', 'image_identity', 'horizontal_orientation', 'vertical_orientation', 'scale'], known)) {
    return ['opposite_points_missing'];
  }
  return isCompleteVerification(checks, known) ? [] : ['checks_missing'];
}

/** האימות לרישום. `null` – התיקייה אינה עומדת בתנאי הסיווג המקומי, או שהבדיקה לא הושלמה. */
export function buildVerification(
  report: PupilGroupReport,
  setup: LocalAoiSetup,
  checks: readonly CoordinateCheck[],
  answers: Readonly<Record<ImageQuadrant, KnownPointAnswer>>,
  verifiedBy: string | null,
): GazeCoordinateVerification | null {
  const exported = report.group.referenceImage;
  const { image } = setup;
  if (
    image === null ||
    exported === null ||
    report.analysis.variant !== 'reference_image' ||
    exported.widthPx !== image.widthPx ||
    exported.heightPx !== image.heightPx ||
    verificationProblems(checks, answers).length > 0
  ) {
    return null;
  }
  const resultOf = (quadrant: ImageQuadrant): KnownPointResult => (answers[quadrant] === 'match' ? 'match' : 'no_points');
  return {
    groupSha256: report.group.id,
    referenceImageId: image.id,
    libraryImageSha256: image.sha256,
    exportImageSha256: exported.sha256,
    imageWidthPx: image.widthPx,
    imageHeightPx: image.heightPx,
    dimensionBasis: exported.sha256 === image.sha256 ? 'content' : 'confirmed_dimensions',
    sourceFormat: COORDINATE_SOURCE_FORMAT,
    convention: COORDINATE_CONVENTION,
    checks: [...checks],
    knownPoints: {
      top_left: resultOf('top_left'),
      top_right: resultOf('top_right'),
      bottom_left: resultOf('bottom_left'),
      bottom_right: resultOf('bottom_right'),
    },
    verifiedBy,
    verifiedAt: null,
    recordId: null,
  };
}
