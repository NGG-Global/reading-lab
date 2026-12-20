import type { PupilLabelAssignment, PupilReferenceConfirmation, StudyDataset } from '../models';
import type { PupilImportState } from '../services/gazeImport';
import {
  readPupilEntries,
  type PupilExportGroup,
  type PupilExportSource,
  type PupilReadResult,
  type PupilSourceEntry,
} from '../services/pupilExport';
import { sha256HexSync } from '../utils/sha256';

/*
 * ייצוא העשרה סינתטי במבנה המתועד של Pupil Cloud (שלב 13B), לבדיקות בלבד. הכותרות הן
 * הכותרות המתועדות של Reference Image Mapper ו-Areas of Interest
 * (`docs/pupil-cloud-export-formats.md`); כותרות `sections.csv` אינן מתועדות ולכן משוערות.
 * כל המזהים, הזמנים והמשכים בדויים. הקבצים נכתבים כטקסט בקוד הבדיקה, ולא כקבצים בריפו.
 */

export const RIM_FIXATION_HEADERS = [
  'section id',
  'recording id',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation detected in reference image',
  'fixation x [px]',
  'fixation y [px]',
] as const;

export const AOI_FIXATION_HEADERS = [
  'label id',
  'aoi label',
  'section id',
  'recording id',
  'fixation id',
  'fixation duration [ms]',
] as const;

export const AOI_METRICS_HEADERS = [
  'label id',
  'recording id',
  'recording name',
  'aoi label',
  'average fixation duration [ms]',
  'total fixations',
  'time to first fixation [ms]',
  'total fixation duration [ms]',
] as const;

/** משוער: המבנה אינו מתועד. */
export const SECTIONS_HEADERS = ['section id', 'recording id', 'section start time [ns]', 'section end time [ns]'] as const;

/** חותמת זמן בסיסית גדולה מ-2^53, כדי שכל חישוב ייבדק על ערכים שאינם מיוצגים במדויק ב-`number`. */
export const BASE_NS = 1_766_210_000_000_000_000n;
export const NS_PER_MS = 1_000_000n;

export interface NativeLabel {
  id: string;
  name: string;
}

export const LABELS = {
  text: { id: 'synthetic-label-0001-text', name: 'Text' },
  illustration: { id: 'synthetic-label-0002-illustration', name: 'Illustration' },
  pageNumber: { id: 'synthetic-label-0003-page-number', name: 'Page number' },
  wholePage: { id: 'synthetic-label-0004-whole-page', name: 'Whole page' },
} as const satisfies Record<string, NativeLabel>;

/** השיוך של הבדיקות: טקסט, איור, מספר עמוד כטקסט מודפס אחר, ועמוד שלם שאינו קובע קטגוריה. */
export const NATIVE_ASSIGNMENTS: Readonly<Record<string, PupilLabelAssignment>> = {
  [LABELS.text.id]: 'print',
  [LABELS.illustration.id]: 'illustration',
  [LABELS.pageNumber.id]: 'other_print',
  [LABELS.wholePage.id]: 'not_used',
};

/** קיבוע אחד בקובץ הקיבועים, עם חברות ה-AOI שלו. כל הערכים כטקסט, כפי שייכתבו. */
export interface NativeFixation {
  section: string;
  recording: string;
  fixation: string;
  start: string;
  end: string;
  durationMs: string;
  detected: string;
  x: string;
  y: string;
  /** תוויות ה-AOI שהקיבוע בתוכן, עם המשך שנכתב בקובץ ה-AOI (ברירת מחדל: המשך של הקיבוע). */
  labels: { label: NativeLabel; durationMs?: string }[];
}

/**
 * מקום הקיבוע: טקסט, איור, מספר עמוד, עמוד שלם (תווית שאינה קובעת קטגוריה) בתוך הטקסט,
 * בעמוד מחוץ ל-AOI, מחוץ לתמונת הייחוס, ללא מיפוי, ובשני AOI מקטגוריות שונות.
 */
export type Spot = 'text' | 'illustration' | 'page_number' | 'text_in_page' | 'page' | 'off' | 'unmapped' | 'both';

const SPOT_LABELS: Record<Spot, NativeLabel[]> = {
  text: [LABELS.text],
  illustration: [LABELS.illustration],
  page_number: [LABELS.pageNumber],
  text_in_page: [LABELS.text, LABELS.wholePage],
  page: [],
  off: [],
  unmapped: [],
  both: [LABELS.text, LABELS.illustration],
};

/**
 * קיבועים של מקטע לפי רצף מקומות ומשכים (במילישניות שלמות), החל מזמן נתון, עם רווח של
 * 5 ms בין קיבועים. לפי התיעוד, מונה הקיבועים מתחיל בתחילת ההקלטה: מקטע שני של אותה
 * הקלטה ממשיך את המונה (`firstId`). בין הקלטות המזהים חוזרים – הם אינם גלובליים.
 */
export function nativeFixations(
  recording: string,
  section: string,
  spots: readonly (readonly [Spot, number])[],
  startNs: bigint = BASE_NS,
  firstId = 1,
): NativeFixation[] {
  let clock = startNs;
  return spots.map(([spot, ms], index) => {
    const start = clock;
    const end = start + BigInt(ms) * NS_PER_MS;
    clock = end + 5n * NS_PER_MS;
    const onImage = spot !== 'off' && spot !== 'unmapped';
    const hasCoordinates = spot !== 'unmapped';
    return {
      section,
      recording,
      fixation: String(firstId + index),
      start: start.toString(),
      end: end.toString(),
      durationMs: String(ms),
      detected: onImage ? 'true' : 'false',
      x: hasCoordinates ? (onImage ? '412.5' : '-35.0') : '',
      y: hasCoordinates ? (onImage ? '233.25' : '980.0') : '',
      labels: SPOT_LABELS[spot].map((label) => ({ label })),
    };
  });
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export interface CsvTextOptions {
  bom?: boolean;
  /** כותרות במקום הכותרות המתועדות (לבדיקת רווחים, אותיות ועמודות חסרות). */
  headers?: readonly string[];
  /** כל תא במירכאות. */
  quoteAll?: boolean;
}

export function csvText(headers: readonly string[], rows: readonly (readonly string[])[], options: CsvTextOptions = {}): string {
  const format = (cell: string) => (options.quoteAll === true ? `"${cell.replace(/"/g, '""')}"` : quote(cell));
  const lines = [options.headers ?? headers, ...rows].map((row) => row.map(format).join(','));
  return `${options.bom === true ? '\uFEFF' : ''}${lines.join('\r\n')}\r\n`;
}

export function rimFixationsCsv(rows: readonly NativeFixation[], options: CsvTextOptions = {}): string {
  return csvText(
    RIM_FIXATION_HEADERS,
    rows.map((row) => [row.section, row.recording, row.fixation, row.start, row.end, row.durationMs, row.detected, row.x, row.y]),
    options,
  );
}

export function aoiFixationsCsv(rows: readonly NativeFixation[], options: CsvTextOptions = {}): string {
  return csvText(
    AOI_FIXATION_HEADERS,
    rows.flatMap((row) =>
      row.labels.map((entry) => [
        entry.label.id,
        entry.label.name,
        row.section,
        row.recording,
        row.fixation,
        entry.durationMs ?? row.durationMs,
      ]),
    ),
    options,
  );
}

/** ערך העמודה `recording name` בבדיקות: היישום אינו קורא אותה, והבדיקות מוודאות שהיא אינה מופיעה. */
export const RECORDING_NAME_SENTINEL = 'SYNTHETIC-NAME-NEVER-READ';

/**
 * קובץ הסיכומים לפי הקלטה ותווית, מחושב מחברות ה-AOI. `adjustMs` – תוספת מכוונת לסך של
 * תווית (לבדיקת אי-התאמה).
 */
export function aoiMetricsCsv(
  rows: readonly NativeFixation[],
  adjustMs: Readonly<Record<string, number>> = {},
  options: CsvTextOptions = {},
): string {
  const totals = new Map<string, { recording: string; label: NativeLabel; ms: number; count: number }>();
  for (const row of rows) {
    for (const entry of row.labels) {
      const key = JSON.stringify([row.recording, entry.label.id]);
      const total = totals.get(key) ?? { recording: row.recording, label: entry.label, ms: 0, count: 0 };
      total.ms += Number(entry.durationMs ?? row.durationMs);
      total.count += 1;
      totals.set(key, total);
    }
  }
  return csvText(
    AOI_METRICS_HEADERS,
    [...totals.values()].map((total) => {
      const ms = total.ms + (adjustMs[total.label.id] ?? 0);
      return [
        total.label.id,
        total.recording,
        RECORDING_NAME_SENTINEL,
        total.label.name,
        String(ms / total.count),
        String(total.count),
        '0',
        String(ms),
      ];
    }),
    options,
  );
}

export function sectionsCsv(rows: readonly NativeFixation[], options: CsvTextOptions = {}): string {
  const pairs = new Map<string, [string, string]>();
  for (const row of rows) pairs.set(JSON.stringify([row.section, row.recording]), [row.section, row.recording]);
  return csvText(
    SECTIONS_HEADERS,
    [...pairs.values()].map(([section, recording]) => [section, recording, BASE_NS.toString(), BASE_NS.toString()]),
    options,
  );
}

/** תמונת ייחוס סינתטית: בתים שמזוהים לפי תוכנם בלבד (היישום מגבב אותם ואינו שומר אותם). */
export function syntheticReferenceBytes(marker: string): Uint8Array {
  return new TextEncoder().encode(`\u0089PNG synthetic reference ${marker}`);
}

export function referenceSha(marker: string): string {
  return sha256HexSync(syntheticReferenceBytes(marker));
}

/** תיקיית העשרה מלאה: קיבועים, AOI, סיכומים, מקטעים ותמונת ייחוס. */
export function enrichmentFolder(
  folder: string,
  rows: readonly NativeFixation[],
  options: {
    referenceMarker?: string | null;
    metricsAdjustMs?: Readonly<Record<string, number>>;
    omit?: readonly ('aoi_fixations' | 'aoi_metrics' | 'sections')[];
  } = {},
): Record<string, string | Uint8Array> {
  const prefix = folder === '' ? '' : `${folder}/`;
  const files: Record<string, string | Uint8Array> = { [`${prefix}fixations.csv`]: rimFixationsCsv(rows) };
  const omit = new Set(options.omit ?? []);
  if (!omit.has('aoi_fixations')) files[`${prefix}aoi_fixations.csv`] = aoiFixationsCsv(rows);
  if (!omit.has('aoi_metrics')) files[`${prefix}aoi_metrics.csv`] = aoiMetricsCsv(rows, options.metricsAdjustMs);
  if (!omit.has('sections')) files[`${prefix}sections.csv`] = sectionsCsv(rows);
  const marker = options.referenceMarker === undefined ? folder : options.referenceMarker;
  if (marker !== null) files[`${prefix}reference_image.png`] = syntheticReferenceBytes(marker);
  return files;
}

export interface SourceEntrySpy {
  entries: PupilSourceEntry[];
  /** הנתיבים שנקראו בפועל. */
  readPaths: string[];
}

/** רשומות בחירה בזיכרון; הקריאות נרשמות, כדי לבדוק שקבצים שאינם בשימוש אינם נפתחים. */
export function sourceEntries(files: Readonly<Record<string, string | Uint8Array>>): SourceEntrySpy {
  const readPaths: string[] = [];
  const encoder = new TextEncoder();
  const entries = Object.entries(files).map(([path, content]): PupilSourceEntry => {
    const bytes = typeof content === 'string' ? encoder.encode(content) : content;
    return {
      path,
      size: bytes.byteLength,
      read: () => {
        readPaths.push(path);
        return Promise.resolve({ ok: true, data: bytes });
      },
    };
  });
  return { entries, readPaths };
}

export function readNative(
  files: Readonly<Record<string, string | Uint8Array>>,
  source: PupilExportSource = 'folder',
): Promise<PupilReadResult> {
  return readPupilEntries(sourceEntries(files).entries, source);
}

export async function readGroups(
  files: Readonly<Record<string, string | Uint8Array>>,
  source: PupilExportSource = 'folder',
): Promise<PupilExportGroup[]> {
  return (await readNative(files, source)).groups;
}

export function groupByFolder(groups: readonly PupilExportGroup[], folder: string): PupilExportGroup {
  const found = groups.find((group) => group.folder === folder);
  if (found === undefined) throw new Error(`no group ${folder}`);
  return found;
}

/** אישור מפורש של שיוך תיקייה לתמונת ייחוס. */
export function confirmed(imageId: string, basis: PupilReferenceConfirmation['basis'] = 'hash_match'): PupilReferenceConfirmation {
  return { imageId, basis, confirmedBy: 'RA-01' };
}

export function pupilState(
  groups: readonly PupilExportGroup[],
  confirmations: Readonly<Record<string, PupilReferenceConfirmation>> = {},
): PupilImportState {
  return { groups, confirmations };
}

/** מחליף את גיבוב התוכן של תמונת ייחוס במערך הנתונים (כדי שתתאים לתמונה של הייצוא). */
export function withImageSha(dataset: StudyDataset, imageId: string, sha256: string): StudyDataset {
  return {
    ...dataset,
    referenceImages: dataset.referenceImages.map((image) => (image.id === imageId ? { ...image, sha256 } : image)),
  };
}

/** JSON שמתמודד עם `Map`, `Set` ו-`bigint`, לחיפוש טקסט בכל מבנה. */
export function deepText(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (typeof entry === 'bigint') return entry.toString();
    if (entry instanceof Map) return [...(entry as Map<unknown, unknown>).entries()];
    if (entry instanceof Set) return [...(entry as Set<unknown>).values()];
    return entry;
  });
}
