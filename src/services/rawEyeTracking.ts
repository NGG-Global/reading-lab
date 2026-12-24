import type { PrintedLanguage, StudyDataset } from '../models';
import { parseIntegerNs } from '../utils/exactTime';
import { sha256Hex } from '../utils/sha256';
import { recordingKeyFor } from './analysisExports';
import { excludeArchived } from './archive';
import { parseCsv } from './csv';
import { recognizePupilHeaders, normalizePupilHeader } from './pupilExport';
import { gazeFileTypeOf } from './pupilStorage';

/*
 * נתונים גולמיים של הקלטה (שלב 18E): `fixations.csv` ו-`gaze.csv` של "Timeseries Data".
 * המיקום הוא בפיקסלים של מצלמת הסצנה, מערכת צירים אחרת מזו של תמונת הייחוס: אין כאן
 * המרה ביניהן, והנתונים לעולם אינם מצוירים על תמונה של ספר ואינם נכנסים למדידה.
 *
 * קובץ מבט כולל מאות דגימות לשנייה. לכן הערכים נשמרים במערכים מספריים ולא כאובייקט לכל
 * שורה, והקריאה מתבצעת במנות, כדי שהעמוד יישאר פעיל ואפשר יהיה לבטל.
 */

export type RawSampleKind = 'raw_fixations' | 'raw_gaze';

export interface RawSamples {
  kind: RawSampleKind;
  sha256: string;
  recordingRef: string;
  recordingId: string | null;
  participantCode: string | null;
  recordingKey: string | null;
  printedLanguage: PrintedLanguage | null;
  count: number;
  /** חותמת הזמן (או תחילת הקיבוע) בננושניות, מדויקת. */
  startNs: BigInt64Array;
  /** סוף הקיבוע. `null` בקובץ מבט. */
  endNs: BigInt64Array | null;
  /** פיקסלים של מצלמת הסצנה. `NaN` – הערך חסר או אינו מספר. */
  sceneX: Float64Array;
  sceneY: Float64Array;
  /** מזהה הקיבוע של השורה, כפי שנכתב. ריק – דגימה שאינה חלק מקיבוע. */
  fixationIds: string[];
  /** משך הקיבוע כפי שנכתב. `null` בקובץ מבט. */
  durationMs: Float64Array | null;
  /** המשקפיים הורכבו. `null` – לא נמסר. בקובץ מבט בלבד. */
  worn: (number | null)[] | null;
  /** שורות שלא נקראו: מפתח או זמן לא תקינים. */
  invalidRowCount: number;
}

export type RawReadFailure = 'not_utf8' | 'unrecognized' | 'too_many_rows' | 'several_recordings' | 'empty' | 'cancelled';

export type RawReadResult = { ok: true; samples: RawSamples } | { ok: false; reason: RawReadFailure };

/** 200 דגימות לשנייה במשך 80 דקות. קובץ גדול יותר נדחה ואינו נקרא חלקית. */
export const MAX_RAW_ROWS = 1_000_000;
const CHUNK_ROWS = 25_000;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** מחלק טקסט למנות של שורות שלמות. טקסט עם מירכאות נקרא כמנה אחת: שורה יכולה להכיל בו מעבר שורה. */
function* lineChunks(text: string, from: number): Generator<string> {
  if (text.includes('"', from)) {
    yield text.slice(from);
    return;
  }
  let start = from;
  while (start < text.length) {
    let end = start;
    for (let line = 0; line < CHUNK_ROWS && end < text.length; line += 1) {
      const next = text.indexOf('\n', end);
      end = next === -1 ? text.length : next + 1;
    }
    yield text.slice(start, end);
    start = end;
  }
}

function numberOf(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? Number.NaN : Number(trimmed);
}

export async function readRawSamples(
  source: StudyDataset,
  bytes: Uint8Array,
  kind: RawSampleKind,
  options: { signal?: AbortSignal; onProgress?: (share: number) => void } = {},
): Promise<RawReadResult> {
  let text: string;
  try {
    // מעבר שורה אחיד, כמו ב-`parseCsv`: קובץ עם מעברים מעורבים אינו מסתיר שורות.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    return { ok: false, reason: 'not_utf8' };
  }
  const headerEnd = text.indexOf('\n');
  if (headerEnd === -1) return { ok: false, reason: 'empty' };
  const headerText = text.slice(0, headerEnd + 1);
  const head = parseCsv(headerText, { allowNoDataRows: true });
  if (!head.ok) return { ok: false, reason: 'empty' };
  const recognized =
    kind === 'raw_fixations'
      ? recognizePupilHeaders(head.table.headers).kind === 'raw_fixations'
      : gazeFileTypeOf(head.table.headers) === 'raw';
  const indexOf = new Map(head.table.headers.map((header, index) => [normalizePupilHeader(header), index]));
  const column = (name: string) => indexOf.get(name) ?? -1;
  const isGaze = kind === 'raw_gaze';
  const columns = {
    recording: column('recording id'),
    start: column(isGaze ? 'timestamp [ns]' : 'start timestamp [ns]'),
    end: column('end timestamp [ns]'),
    x: column(isGaze ? 'gaze x [px]' : 'fixation x [px]'),
    y: column(isGaze ? 'gaze y [px]' : 'fixation y [px]'),
    fixation: column('fixation id'),
    duration: column('duration [ms]'),
    worn: column('worn'),
  };
  if (!recognized || columns.recording === -1 || columns.start === -1) return { ok: false, reason: 'unrecognized' };

  let capacity = 1;
  for (let at = headerEnd; at !== -1; at = text.indexOf('\n', at + 1)) capacity += 1;
  if (capacity > MAX_RAW_ROWS + 2) return { ok: false, reason: 'too_many_rows' };

  const startNs = new BigInt64Array(capacity);
  const endNs = isGaze ? null : new BigInt64Array(capacity);
  const sceneX = new Float64Array(capacity);
  const sceneY = new Float64Array(capacity);
  const durationMs = isGaze ? null : new Float64Array(capacity);
  const fixationIds: string[] = [];
  const worn: (number | null)[] | null = isGaze ? [] : null;
  let recordingRef: string | null = null;
  let count = 0;
  let invalidRowCount = 0;
  let consumed = headerEnd + 1;
  for (const chunk of lineChunks(text, headerEnd + 1)) {
    if (options.signal?.aborted === true) return { ok: false, reason: 'cancelled' };
    const parsed = parseCsv(headerText + chunk, { maxRows: MAX_RAW_ROWS, allowNoDataRows: true });
    if (!parsed.ok) return { ok: false, reason: parsed.error === 'too_many_rows' ? 'too_many_rows' : 'empty' };
    for (const row of parsed.table.rows) {
      const ref = (row[columns.recording] ?? '').trim();
      const start = parseIntegerNs((row[columns.start] ?? '').trim());
      const end = endNs === null ? 0n : parseIntegerNs((row[columns.end] ?? '').trim());
      if (ref === '' || start === null || end === null) {
        invalidRowCount += 1;
        continue;
      }
      if (recordingRef === null) recordingRef = ref;
      else if (recordingRef !== ref) return { ok: false, reason: 'several_recordings' };
      startNs[count] = start;
      if (endNs !== null) endNs[count] = end;
      sceneX[count] = numberOf(row[columns.x] ?? '');
      sceneY[count] = numberOf(row[columns.y] ?? '');
      if (durationMs !== null) durationMs[count] = numberOf(row[columns.duration] ?? '');
      fixationIds.push((row[columns.fixation] ?? '').trim());
      if (worn !== null) {
        const value = numberOf(row[columns.worn] ?? '');
        worn.push(Number.isNaN(value) ? null : value);
      }
      count += 1;
    }
    consumed += chunk.length;
    options.onProgress?.(Math.min(1, consumed / text.length));
    await pause();
  }
  if (recordingRef === null) return { ok: false, reason: 'empty' };

  const dataset = excludeArchived(source);
  const matches = dataset.recordings.filter((entry) => entry.pupilCloudId === recordingRef);
  const recording = matches.length === 1 ? (matches[0] ?? null) : null;
  const session = dataset.sessions.find((entry) => entry.id === recording?.sessionId);
  const child = dataset.participants.find((entry) => entry.id === session?.childId);
  return {
    ok: true,
    samples: {
      kind,
      sha256: await sha256Hex(bytes),
      recordingRef,
      recordingId: recording?.id ?? null,
      participantCode: child !== undefined && 'code' in child ? child.code : null,
      recordingKey: recording === null ? null : recordingKeyFor(dataset, recording),
      printedLanguage: dataset.conditions.find((entry) => entry.id === recording?.conditionId)?.printedLanguage ?? null,
      count,
      startNs: startNs.subarray(0, count),
      endNs: endNs === null ? null : endNs.subarray(0, count),
      sceneX: sceneX.subarray(0, count),
      sceneY: sceneY.subarray(0, count),
      fixationIds,
      durationMs: durationMs === null ? null : durationMs.subarray(0, count),
      worn,
      invalidRowCount,
    },
  };
}

/**
 * רגע תחילת ההקלטה מתוך `events.csv`: האירוע המתועד `recording.begin`. אותו שעון של חותמות
 * הזמן של הקיבועים. `null` – הקובץ אינו מכיל אירוע כזה, והזמן היחסי נשאר חסר.
 */
export function recordingStartOf(bytes: Uint8Array): { recordingRef: string; startNs: bigint } | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const parsed = parseCsv(text);
  if (!parsed.ok) return null;
  const headers = parsed.table.headers.map(normalizePupilHeader);
  const [ref, time, name] = ['recording id', 'timestamp [ns]', 'name'].map((header) => headers.indexOf(header));
  if (ref === undefined || time === undefined || name === undefined || ref < 0 || time < 0 || name < 0) return null;
  const begins = parsed.table.rows.filter((row) => (row[name] ?? '').trim() === 'recording.begin');
  const [only] = begins;
  // כמה אירועי התחלה: אין דרך לדעת לאיזה מהם מתייחס הזמן, ולכן לא נקבע.
  if (begins.length !== 1 || only === undefined) return null;
  const startNs = parseIntegerNs((only[time] ?? '').trim());
  const recordingRef = (only[ref] ?? '').trim();
  return startNs === null || recordingRef === '' ? null : { recordingRef, startNs };
}
