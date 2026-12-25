import type { Recording, ResearchFile, ResearchFileKind, ResearchFileSnapshot } from '../models';
import { parseIntegerNs } from '../utils/exactTime';
import { parseCsv } from './csv';
import { normalizePupilHeader } from './pupilExport';
import type { RawSamples } from './rawEyeTracking';
import { isAvailableFile } from './researchFiles';

/*
 * שכבת מבט מעל וידאו הסצנה (שלב 18F), להמחשה בלבד. המיקומים הם בפיקסלים של מצלמת הסצנה,
 * אותה מערכת צירים של הווידאו עצמו; הם אינם מצוירים על תמונה של ספר ואינם נכנסים למדידה.
 *
 * הזמן: `world_timestamps.csv` מתעד את חותמת הזמן של כל פריים. ההנחה היא שהפריים הראשון
 * הוא זמן אפס של הווידאו, ולכן זמן נגן t הוא החותמת הראשונה ועוד t. ההנחה לא אומתה על
 * הקלטה אמיתית. כשמשך הווידאו אינו תואם את טווח החותמות, השכבה אינה מוצגת כלל.
 */

/** התמונה של מצלמת הסצנה של Neon, לפי התיעוד. גודל אחר – השכבה אינה מוצגת, ודבר אינו מוקטן. */
export const SCENE_WIDTH_PX = 1600;
export const SCENE_HEIGHT_PX = 1200;
/** הפרש מרבי בין משך הווידאו לטווח חותמות הזמן. */
export const SCENE_SPAN_TOLERANCE_MS = 500;
/** דגימה רחוקה יותר מהרגע המוצג אינה מוצגת: אין השלמה של פערים. */
export const MAX_GAZE_DISTANCE_MS = 25;

export const SCENE_GAZE_KINDS = ['raw_gaze', 'raw_fixations', 'scene_timestamps'] as const satisfies readonly ResearchFileKind[];
export type SceneGazeKind = (typeof SCENE_GAZE_KINDS)[number];

export interface SceneTimestamps {
  recordingRef: string;
  firstNs: bigint;
  lastNs: bigint;
}

export interface SceneGazeTrack {
  /** משך הווידאו לפי חותמות הזמן. */
  spanMs: number;
  gaze: { timeMs: Float64Array; x: Float64Array; y: Float64Array; worn: RawSamples['worn'] };
  fixations: { startMs: Float64Array; endMs: Float64Array; x: Float64Array; y: Float64Array };
}

export type SceneGazeProblem = 'files_missing' | 'unreadable' | 'other_recording';

/** הקובץ השמור העדכני מכל סוג שנדרש לשכבה. סוג חסר – `null`. */
export function sceneGazeFiles(
  snapshot: ResearchFileSnapshot | null,
  recording: Recording,
): Record<SceneGazeKind, ResearchFile | null> {
  const newest = (kind: SceneGazeKind): ResearchFile | null =>
    (snapshot?.files ?? [])
      .filter((file) => file.kind === kind && isAvailableFile(file) && file.recordingIds.includes(recording.id))
      .sort((a, b) => (b.storedAt ?? '').localeCompare(a.storedAt ?? ''))[0] ?? null;
  return {
    raw_gaze: newest('raw_gaze'),
    raw_fixations: newest('raw_fixations'),
    scene_timestamps: newest('scene_timestamps'),
  };
}

/** החותמת הראשונה והאחרונה של פריימי מצלמת הסצנה. `null` – מבנה לא מוכר, או כמה הקלטות. */
export function readSceneTimestamps(bytes: Uint8Array): SceneTimestamps | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const parsed = parseCsv(text, { maxRows: 1_000_000 });
  if (!parsed.ok) return null;
  const headers = parsed.table.headers.map(normalizePupilHeader);
  const ref = headers.indexOf('recording id');
  const time = headers.indexOf('timestamp [ns]');
  if (ref === -1 || time === -1) return null;
  let found: SceneTimestamps | null = null;
  for (const row of parsed.table.rows) {
    const recordingRef = (row[ref] ?? '').trim();
    const at = parseIntegerNs((row[time] ?? '').trim());
    if (recordingRef === '' || at === null) return null;
    if (found === null) found = { recordingRef, firstNs: at, lastNs: at };
    else if (found.recordingRef !== recordingRef || at < found.lastNs) return null;
    else found.lastNs = at;
  }
  return found;
}

const toMs = (ns: bigint, zero: bigint): number => Number(ns - zero) / 1e6;

export function buildSceneGazeTrack(
  recording: Recording,
  gaze: RawSamples,
  fixations: RawSamples,
  timestamps: SceneTimestamps,
): { ok: true; track: SceneGazeTrack } | { ok: false; problem: SceneGazeProblem } {
  const refs = [gaze.recordingRef, fixations.recordingRef, timestamps.recordingRef];
  if (recording.pupilCloudId === null || refs.some((ref) => ref.toLowerCase() !== recording.pupilCloudId?.toLowerCase())) {
    return { ok: false, problem: 'other_recording' };
  }
  const { endNs } = fixations;
  if (endNs === null) return { ok: false, problem: 'unreadable' };
  const zero = timestamps.firstNs;
  const relative = (values: BigInt64Array) => Float64Array.from(values, (value) => toMs(value, zero));
  const track: SceneGazeTrack = {
    spanMs: toMs(timestamps.lastNs, zero),
    gaze: { timeMs: relative(gaze.startNs), x: gaze.sceneX, y: gaze.sceneY, worn: gaze.worn },
    fixations: { startMs: relative(fixations.startNs), endMs: relative(endNs), x: fixations.sceneX, y: fixations.sceneY },
  };
  // החיפוש מסתמך על סדר עולה. קובץ שאינו מסודר נדחה ואינו מסודר מחדש.
  return isAscending(track.gaze.timeMs) && isAscending(track.fixations.startMs)
    ? { ok: true, track }
    : { ok: false, problem: 'unreadable' };
}

function isAscending(values: Float64Array): boolean {
  return values.every((value, index) => index === 0 || value >= (values[index - 1] ?? value));
}

/** המיקום האחרון שערכו אינו גדול מ-`time`, או `-1`. */
function lastAtOrBefore(values: Float64Array, time: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((values[middle] ?? 0) <= time) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export interface ScenePoint {
  x: number;
  y: number;
}

/** נקודת המבט הקרובה לרגע המוצג. `null` – אין דגימה קרובה, המיקום חסר או שהמשקפיים הוסרו. */
export function gazePointAt({ gaze }: SceneGazeTrack, timeMs: number): ScenePoint | null {
  const before = lastAtOrBefore(gaze.timeMs, timeMs);
  const distance = (index: number) => Math.abs((gaze.timeMs[index] ?? Number.POSITIVE_INFINITY) - timeMs);
  const index = distance(before + 1) < distance(before) ? before + 1 : before;
  if (distance(index) > MAX_GAZE_DISTANCE_MS || gaze.worn?.[index] === 0) return null;
  return pointOf(gaze.x[index], gaze.y[index]);
}

/** הקיבוע שהרגע המוצג נמצא בתוכו. */
export function fixationPointAt({ fixations }: SceneGazeTrack, timeMs: number): ScenePoint | null {
  const index = lastAtOrBefore(fixations.startMs, timeMs);
  if (index === -1 || timeMs >= (fixations.endMs[index] ?? 0)) return null;
  return pointOf(fixations.x[index], fixations.y[index]);
}

function pointOf(x: number | undefined, y: number | undefined): ScenePoint | null {
  return x === undefined || y === undefined || Number.isNaN(x) || Number.isNaN(y) ? null : { x, y };
}

export type SceneGazeMismatch = 'size' | 'duration';

/** האם מותר לצייר על הווידאו הזה. `null` – מותר. */
export function sceneGazeMismatch(
  track: SceneGazeTrack,
  video: { widthPx: number; heightPx: number; durationSeconds: number },
): SceneGazeMismatch | null {
  if (video.widthPx !== SCENE_WIDTH_PX || video.heightPx !== SCENE_HEIGHT_PX) return 'size';
  return Math.abs(video.durationSeconds * 1000 - track.spanMs) > SCENE_SPAN_TOLERANCE_MS ? 'duration' : null;
}
