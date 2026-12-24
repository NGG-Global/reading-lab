import type { AoiSet, FixationCategory, ReferenceImage, StudyDataset } from '../models';
import { spreadCodeOf } from './fixationColumns';
import { observationKey, type FixationObservation } from './fixationDataset';
import type { InspectionPoint } from './fixationInspection';
import type { PupilGroupReport } from './gazeImport';
import type { HeatPoint } from './heatmap';
import { resolveLocalSetup } from './localMeasurement';
import type { PupilReferenceImageFile } from './pupilExport';

/*
 * התצפיות על תמונת הספר. קיבוע מצויר רק כשהקואורדינטות של הייצוא שלו אומתו במפורש מול
 * אותה תמונה; בלי אימות אין לדעת שהמיקום נכון, ולכן אין ציור.
 */

/** מעבר לזה התצוגה מאטה. מוצגים הקיבועים הארוכים, ומספר המוסתרים נכתב על המסך. */
export const MAX_DRAWN_POINTS = 2_000;

function numberOf(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** `null` – אין מיקום בתמונה, או שהקואורדינטות לא אומתו. */
export function toDrawnPoint(entry: FixationObservation, image: Pick<ReferenceImage, 'widthPx' | 'heightPx'>): InspectionPoint | null {
  if (!entry.context.coordinatesVerified || entry.record.mapping !== 'on' || entry.record.referencePoint === null) return null;
  const x = numberOf(entry.record.referencePoint.x);
  const y = numberOf(entry.record.referencePoint.y);
  if (x === null || y === null) return null;
  return {
    record: entry.record,
    key: observationKey(entry),
    order: entry.order,
    x,
    y,
    category: entry.category,
    quarantine: entry.quarantine,
    unknownReason: entry.localUnknownReason,
    regionIds: entry.regionIds,
    pupilCategory: entry.record.category,
    insideImage: x >= 0 && y >= 0 && x < image.widthPx && y < image.heightPx,
  };
}

export interface ViewableImage {
  image: ReferenceImage;
  code: string;
  /** שם קריא: הכפולה, או סוג העמוד. */
  spreadCode: string | null;
  /** תמונת הייחוס מאחד הייצואים הפתוחים, לתצוגה. עדיפות לתמונה זהה בתוכן לספרייה. */
  picture: PupilReferenceImageFile;
  aoiSet: AoiSet | null;
}

/** התמונות שיש להן ייצוא פתוח עם קואורדינטות מאומתות. */
export function viewableImages(
  dataset: StudyDataset,
  reports: readonly PupilGroupReport[],
  observations: readonly FixationObservation[],
): ViewableImage[] {
  const verified = new Map<string, FixationObservation['context']>();
  const seen = new Set<FixationObservation['context']>();
  for (const { context } of observations) {
    if (seen.has(context)) continue;
    seen.add(context);
    if (context.coordinatesVerified && context.groupId !== null) verified.set(context.groupId, context);
  }
  const result = new Map<string, ViewableImage>();
  for (const report of reports) {
    const context = verified.get(report.group.id);
    const picture = report.group.referenceImage;
    const image = dataset.referenceImages.find((entry) => entry.id === report.confirmation?.imageId);
    if (context?.referenceCode == null || picture === null || image === undefined) continue;
    const known = result.get(image.id);
    if (known !== undefined && (known.picture.sha256 === image.sha256 || picture.sha256 !== image.sha256)) continue;
    const setup = resolveLocalSetup(dataset, report.analysis.variant, image.id, picture);
    result.set(image.id, { image, code: context.referenceCode, spreadCode: spreadCodeOf(context), picture, aoiSet: setup.set });
  }
  return [...result.values()].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
}

export interface DrawnObservations {
  points: InspectionPoint[];
  /** תצפיות של התמונה שאין להן מיקום מאומת לציור. */
  withoutPosition: number;
}

export function drawnObservations(
  rows: readonly FixationObservation[],
  image: ReferenceImage,
  options: { recordingKey: string | null; hidden: ReadonlySet<FixationCategory> },
): DrawnObservations {
  const points: InspectionPoint[] = [];
  let withoutPosition = 0;
  for (const entry of rows) {
    if (entry.context.referenceImageId !== image.id) continue;
    if (options.recordingKey !== null && entry.context.recordingKey !== options.recordingKey) continue;
    if (entry.category !== null && options.hidden.has(entry.category)) continue;
    const point = toDrawnPoint(entry, image);
    if (point === null) withoutPosition += 1;
    else points.push(point);
  }
  return { points, withoutPosition };
}

/** הקיבועים הארוכים ביותר, בסדר המקורי. `selectedKey` נשאר תמיד. */
export function limitPoints(points: readonly InspectionPoint[], selectedKey: string | null): readonly InspectionPoint[] {
  if (points.length <= MAX_DRAWN_POINTS) return points;
  const kept = new Set(
    [...points]
      .sort((a, b) => (b.record.durationMs ?? 0) - (a.record.durationMs ?? 0))
      .slice(0, MAX_DRAWN_POINTS)
      .map((point) => point.key),
  );
  if (selectedKey !== null) kept.add(selectedKey);
  return points.filter((point) => kept.has(point.key));
}

/** הנקודות של מפת החום: בלי הסגר, ובלי קיבוע פיזי שמופיע פעמיים. */
export function heatPoints(rows: readonly FixationObservation[], points: readonly InspectionPoint[]): HeatPoint[] {
  const byKey = new Map(rows.map((entry) => [observationKey(entry), entry]));
  const seen = new Set<string>();
  return points.flatMap((point) => {
    const entry = byKey.get(point.key);
    const { record } = point;
    if (entry === undefined || point.quarantine !== null || !point.insideImage || record.durationMs === null) return [];
    if (entry.repeated) {
      const physical = `${record.recordingRef}|${record.fixationId}|${String(record.startNs)}`;
      if (seen.has(physical)) return [];
      seen.add(physical);
    }
    return [{ x: point.x, y: point.y, durationMs: record.durationMs, participant: entry.context.childId ?? record.recordingRef }];
  });
}
