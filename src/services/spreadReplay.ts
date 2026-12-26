import type { PrintedLanguage } from '../models';
import { parseIntegerNs } from '../utils/exactTime';
import type { FixationObservation } from './fixationDataset';
import type { InspectionPoint } from './fixationInspection';
import { toDrawnPoint, type ViewableImage } from './observationView';
import { parseCsv } from './csv';
import { normalizePupilHeader } from './pupilExport';
import { gazeFileTypeOf } from './pupilStorage';
import { MAX_GAZE_DISTANCE_MS } from './sceneGaze';

/*
 * הצגת הקיבועים והמבט על תמונת הספר לאורך הזמן (שלב 19B). המיקומים הם אלה ש-Pupil Cloud
 * מיפה לתמונת הייחוס, אחרי אימות הקואורדינטות; נתוני מצלמת הסצנה אינם מגיעים לכאן, ואין
 * המרה בין שתי מערכות הצירים. תצוגה בלבד: דבר אינו נמדד, אינו נשמר ואינו מסמן כפולות.
 */

export interface TimedPoint {
  point: InspectionPoint;
  startNs: bigint;
  endNs: bigint;
}

/** הקיבועים של הקלטה אחת שמופו לתמונה אחת בייצוא אחד. */
export interface ReplayTrack {
  groupId: string;
  view: ViewableImage;
  /** לפי זמן ההתחלה. */
  points: TimedPoint[];
}

export interface ReplayRecording {
  recordingId: string;
  /** מזהה ההקלטה כפי שהוא בקבצים. */
  recordingRef: string;
  recordingKey: string | null;
  participantCode: string | null;
  printedLanguage: PrintedLanguage | null;
  tracks: ReplayTrack[];
  firstNs: bigint;
  lastNs: bigint;
}

/** ההקלטות שיש להן קיבועים עם מיקום מאומת וזמן, בייצואים הפתוחים. */
export function replayRecordings(
  observations: readonly FixationObservation[],
  images: readonly ViewableImage[],
): ReplayRecording[] {
  const byImage = new Map(images.map((view) => [view.image.id, view]));
  const recordings = new Map<string, ReplayRecording>();
  for (const entry of observations) {
    const { context, record } = entry;
    const { recordingId, groupId, referenceImageId } = context;
    const { startNs, endNs } = record;
    const view = referenceImageId === null ? undefined : byImage.get(referenceImageId);
    if (recordingId === null || groupId === null || view === undefined || startNs === null || endNs === null) continue;
    const point = toDrawnPoint(entry, view.image);
    if (point === null) continue;
    let recording = recordings.get(recordingId);
    if (recording === undefined) {
      recording = {
        recordingId,
        recordingRef: record.recordingRef,
        recordingKey: context.recordingKey,
        participantCode: context.participantCode,
        printedLanguage: context.printedLanguage,
        tracks: [],
        firstNs: startNs,
        lastNs: endNs,
      };
      recordings.set(recordingId, recording);
    }
    if (startNs < recording.firstNs) recording.firstNs = startNs;
    if (endNs > recording.lastNs) recording.lastNs = endNs;
    let track = recording.tracks.find((candidate) => candidate.groupId === groupId);
    if (track === undefined) {
      track = { groupId, view, points: [] };
      recording.tracks.push(track);
    }
    track.points.push({ point, startNs, endNs });
  }
  const result = [...recordings.values()];
  for (const { tracks } of result) {
    for (const { points } of tracks) points.sort((a, b) => (a.startNs < b.startNs ? -1 : a.startNs > b.startNs ? 1 : 0));
    tracks.sort((a, b) => a.view.code.localeCompare(b.view.code, 'en', { numeric: true }));
  }
  return result.sort((a, b) => (a.recordingKey ?? '').localeCompare(b.recordingKey ?? '', 'en', { numeric: true }));
}

/** האינדקס של הקיבוע האחרון שהתחיל עד הרגע הנתון. ‎-1‎ – אין. */
export function lastStartedIndex(points: readonly TimedPoint[], atNs: bigint): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((points[middle]?.startNs ?? atNs) <= atNs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** הקיבועים האחרונים שמוצגים יחד עם הנוכחי. */
export const REPLAY_TRAIL = 6;

export interface ReplayMoment {
  /** עד `REPLAY_TRAIL` קיבועים שהתחילו עד הרגע הזה. */
  points: InspectionPoint[];
  /** הקיבוע שמתרחש ברגע זה. `null` – אין קיבוע ממופה; זו אינה הסטת מבט. */
  current: InspectionPoint | null;
}

export function replayMoment(track: ReplayTrack, atNs: bigint): ReplayMoment {
  const index = lastStartedIndex(track.points, atNs);
  const last = track.points[index];
  return {
    points: track.points.slice(Math.max(0, index + 1 - REPLAY_TRAIL), index + 1).map((entry) => entry.point),
    current: last !== undefined && atNs < last.endNs ? last.point : null,
  };
}

/**
 * התמונה לתצוגה ברגע נתון: זו שהקיבוע האחרון מופה אליה, ולפני הראשון – זו שתופיע ראשונה.
 * `ambiguous` – ברגע זה מופה קיבוע ליותר מייצוא אחד, ולכן הבחירה האוטומטית אינה חד-משמעית.
 */
export function trackAt(tracks: readonly ReplayTrack[], atNs: bigint): { track: ReplayTrack | null; ambiguous: boolean } {
  let best: { track: ReplayTrack; startNs: bigint } | null = null;
  let first: { track: ReplayTrack; startNs: bigint } | null = null;
  let active = 0;
  for (const track of tracks) {
    const last = track.points[lastStartedIndex(track.points, atNs)];
    const [start] = track.points;
    if (last !== undefined) {
      if (atNs < last.endNs) active += 1;
      if (best === null || last.startNs > best.startNs) best = { track, startNs: last.startNs };
    }
    if (start !== undefined && (first === null || start.startNs < first.startNs)) first = { track, startNs: start.startNs };
  }
  return { track: (best ?? first)?.track ?? null, ambiguous: active > 1 };
}

/** דגימות המבט של הקלטה אחת שמופו לתמונת הייחוס, לפי סדר הזמן. */
export interface MappedGaze {
  timeNs: BigInt64Array;
  /** פיקסלים של תמונת הייחוס. `NaN` – הדגימה לא מופתה לתמונה. */
  x: Float64Array;
  y: Float64Array;
}

const MAX_GAZE_ROWS = 1_000_000;
const CHUNK_ROWS = 25_000;
const numberOf = (text: string | undefined) => (text === undefined || text.trim() === '' ? Number.NaN : Number(text));

/** קורא את `gaze.csv` של ייצוא מיפוי, להקלטה אחת. `null` – הקובץ אינו במבנה המתועד. */
export async function readMappedGaze(bytes: Uint8Array, recordingRef: string, signal: AbortSignal): Promise<MappedGaze | null> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
  const headerEnd = text.indexOf('\n') + 1;
  const header = text.slice(0, headerEnd);
  const head = parseCsv(header, { allowNoDataRows: true });
  if (!head.ok || gazeFileTypeOf(head.table.headers) !== 'mapped') return null;
  const names = head.table.headers.map(normalizePupilHeader);
  const [ref = -1, time = -1, detected = -1, xColumn = -1, yColumn = -1] = [
    'recording id',
    'timestamp [ns]',
    'gaze detected in reference image',
    'gaze position in reference image x [px]',
    'gaze position in reference image y [px]',
  ].map((name) => names.indexOf(name));
  if ([ref, time, detected, xColumn, yColumn].includes(-1)) return null;

  const samples: { at: bigint; x: number; y: number }[] = [];
  // מירכאות מאפשרות מעבר שורה בתוך תא, ולכן קובץ כזה נקרא במנה אחת.
  const inOnePart = text.includes('"', headerEnd);
  let position = headerEnd;
  let rowCount = 0;
  while (position < text.length) {
    if (signal.aborted) return null;
    let end = inOnePart ? text.length : position;
    for (let line = 0; !inOnePart && line < CHUNK_ROWS && end < text.length; line += 1) {
      const next = text.indexOf('\n', end);
      end = next === -1 ? text.length : next + 1;
    }
    const parsed = parseCsv(header + text.slice(position, end), { maxRows: MAX_GAZE_ROWS, allowNoDataRows: true });
    if (!parsed.ok) return null;
    rowCount += parsed.table.rows.length;
    if (rowCount > MAX_GAZE_ROWS) return null;
    for (const row of parsed.table.rows) {
      if ((row[ref] ?? '').trim() !== recordingRef) continue;
      const at = parseIntegerNs((row[time] ?? '').trim());
      if (at === null) continue;
      const onImage = (row[detected] ?? '').trim().toLowerCase() === 'true';
      samples.push({ at, x: onImage ? numberOf(row[xColumn]) : Number.NaN, y: onImage ? numberOf(row[yColumn]) : Number.NaN });
    }
    position = end;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  samples.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return {
    timeNs: BigInt64Array.from(samples, (sample) => sample.at),
    x: Float64Array.from(samples, (sample) => sample.x),
    y: Float64Array.from(samples, (sample) => sample.y),
  };
}

/** הדגימה הקרובה לרגע הנתון, עד 25 ms. פער אינו מושלם, ודגימה שלא מופתה אינה מוצגת. */
export function mappedGazeAt(gaze: MappedGaze, atNs: bigint): { x: number; y: number } | null {
  const { timeNs, x, y } = gaze;
  let low = 0;
  let high = timeNs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((timeNs[middle] ?? atNs) <= atNs) low = middle + 1;
    else high = middle;
  }
  const distance = (index: number) => {
    const at = timeNs[index];
    return at === undefined ? Number.POSITIVE_INFINITY : Math.abs(Number(at - atNs)) / 1e6;
  };
  const nearest = distance(low - 1) <= distance(low) ? low - 1 : low;
  if (distance(nearest) > MAX_GAZE_DISTANCE_MS) return null;
  const at = { x: x[nearest] ?? Number.NaN, y: y[nearest] ?? Number.NaN };
  return Number.isFinite(at.x) && Number.isFinite(at.y) ? at : null;
}

/** שניות לננושניות, בלי לאבד את הדיוק של חותמת הזמן הבסיסית. */
export function atSeconds(zeroNs: bigint, seconds: number): bigint {
  return zeroNs + BigInt(Math.round(seconds * 1e6)) * 1_000n;
}
