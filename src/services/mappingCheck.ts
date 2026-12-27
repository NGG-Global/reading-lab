import type { ReferenceImage } from '../models';
import type { FrameMapping } from './bookMapping';
import type { SceneGazeTrack, ScenePoint } from './sceneGaze';
import { atSeconds, replayMoment, type ReplayRecording } from './spreadReplay';

/*
 * בדיקה של המיפוי הניסיוני על מדגם של קיבועים מהקלטה אחת, והשוואה למיפוי של Pupil Cloud
 * כשיש ייצוא פתוח עם קואורדינטות מאומתות. לתצוגה בלבד: הבדיקה אינה מאשרת, אינה נשמרת ואינה
 * משנה מדידה.
 */

/** מספר הקיבועים במדגם. כל אחד דורש חישוב של פריים שלם. */
export const CHECK_SAMPLE = 40;

export interface SampledFixation {
  /** אמצע הקיבוע, בשניות מתחילת הווידאו. */
  seconds: number;
  at: ScenePoint;
}

/** קיבועים במרווחים שווים לאורך ההקלטה, כדי שהמדגם לא יבוא מתחילתה בלבד. */
export function sampleFixations({ fixations }: SceneGazeTrack, limit = CHECK_SAMPLE): SampledFixation[] {
  const valid: SampledFixation[] = [];
  fixations.startMs.forEach((start, index) => {
    const x = fixations.x[index] ?? Number.NaN;
    const y = fixations.y[index] ?? Number.NaN;
    const middle = (start + (fixations.endMs[index] ?? Number.NaN)) / 2;
    if (Number.isFinite(x) && Number.isFinite(y) && middle >= 0) valid.push({ seconds: middle / 1000, at: { x, y } });
  });
  if (valid.length <= limit) return valid;
  return Array.from({ length: limit }, (_, index) => valid[Math.floor(((index + 0.5) * valid.length) / limit)]).filter(
    (entry) => entry !== undefined,
  );
}

export interface CheckedFixation extends SampledFixation {
  mapping: FrameMapping | null;
}

export interface MappingSummary {
  checked: number;
  /** הקיבוע קיבל מקום על תמונת ספר. */
  mapped: number;
  /** הספר זוהה, והקיבוע מחוץ לתמונה. */
  offPage: number;
  /** הספר זוהה, ואין די פרטים ליד הקיבוע. */
  unsupported: number;
  /** אף תמונה לא זוהתה בפריים. */
  notFound: number;
  /** זיהוי ששתי תמונות מתאימות לו כמעט באותה מידה. */
  ambiguous: number;
}

export function summarizeCheck(checked: readonly CheckedFixation[]): MappingSummary {
  const count = (test: (entry: CheckedFixation) => boolean) => checked.filter(test).length;
  const withStatus = (status: 'mapped' | 'off_page' | 'unsupported') =>
    count(({ mapping }) => mapping?.points[0]?.status === status);
  return {
    checked: checked.length,
    mapped: withStatus('mapped'),
    offPage: withStatus('off_page'),
    unsupported: withStatus('unsupported'),
    notFound: count(({ mapping }) => mapping === null),
    ambiguous: count(({ mapping }) => mapping?.isAmbiguous === true),
  };
}

export interface MappingComparison {
  /** קיבועים שלשני המיפויים יש מקום עבורם באותה תמונה. */
  compared: number;
  /** המרחק בין שני המקומות, כחלק מרוחב התמונה. `null` – אין מה להשוות. */
  medianShare: number | null;
  /** 90% מהקיבועים שהושוו קרובים מזה. */
  p90Share: number | null;
  /** שני המיפויים בחרו תמונות שונות. */
  otherImage: number;
  /** רק ל-Pupil Cloud יש מקום. */
  onlyPupil: number;
}

/** האחוזון הנמוך ביותר שלפחות `share` מהערכים אינם גדולים ממנו. */
function percentile(sorted: readonly number[], share: number): number | null {
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? null;
}

export function compareWithPupil(
  checked: readonly CheckedFixation[],
  replay: ReplayRecording,
  zeroNs: bigint,
  images: readonly Pick<ReferenceImage, 'id' | 'widthPx'>[],
): MappingComparison {
  const distances: number[] = [];
  let otherImage = 0;
  let onlyPupil = 0;
  for (const { seconds, mapping } of checked) {
    const atNs = atSeconds(zeroNs, seconds);
    const pupil = replay.tracks.flatMap((track) => {
      const { current } = replayMoment(track, atNs);
      return current === null ? [] : [{ imageId: track.view.image.id, x: current.x, y: current.y }];
    });
    if (pupil.length === 0) continue;
    const own = mapping?.points[0];
    if (mapping === null || own?.status !== 'mapped') {
      onlyPupil += 1;
      continue;
    }
    const same = pupil.find((entry) => entry.imageId === mapping.pageId);
    const width = images.find((image) => image.id === mapping.pageId)?.widthPx;
    if (same === undefined || width === undefined) otherImage += 1;
    else distances.push(Math.hypot(same.x - own.x, same.y - own.y) / width);
  }
  distances.sort((a, b) => a - b);
  return {
    compared: distances.length,
    medianShare: percentile(distances, 0.5),
    p90Share: percentile(distances, 0.9),
    otherImage,
    onlyPupil,
  };
}
