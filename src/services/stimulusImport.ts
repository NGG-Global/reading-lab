import type { ImageSetIssue, ImageSetIssueCode, ReferenceImageKind } from '../models';
import { sha256Hex } from '../utils/sha256';
import { inspectPng } from './pngImage';
import { MAX_INDEX_BYTES, parseStimulusIndex } from './stimulusIndex';
import { MAX_IMAGE_BYTES } from './stimulusRules';
import {
  DEFAULT_ZIP_LIMITS,
  extractZipEntry,
  readZipDirectory,
  type ZipLimits,
} from './zipArchive';

/*
 * קריאה של סט תמונות ייחוס שנבחר במכשיר: תיקייה או קובץ ZIP, במבנה
 *   index.csv
 *   References/<file>.png
 *   Preview.jpg   (אם קיים – אינו נקרא)
 * הכול בזיכרון הדפדפן. שום דבר אינו נשלח, נשמר או נרשם: לא התמונות, לא שמות הקבצים
 * ולא הנתיבים. נקראים רק האינדקס והתמונות שהוא מונה; כל קובץ אחר (תמונת תצוגה מקדימה,
 * קובצי מערכת) נספר ואינו נקרא כלל.
 */

/** מספר הקבצים המרבי בתיקייה שנבחרה. */
export const MAX_SET_FILES = 1000;

/** סך הבתים המרבי של תמונות הסט. */
export const MAX_SET_IMAGE_BYTES = 512 * 1024 * 1024;

const INDEX_FILE = 'index.csv';
const REFERENCES_FOLDER = 'references';
const PREVIEW_FILE = 'preview.jpg';

export type ImageSetReadOutcome = { ok: true; data: Uint8Array } | { ok: false; detail: string };

/** קובץ בסט, לפני קריאתו. `path` יחסי לשורש הבחירה, עם `/` בין רכיבים. */
export interface ImageSetFile {
  path: string;
  size: number;
  read(): Promise<ImageSetReadOutcome>;
}

/** תמונת ייחוס שנקראה ונבדקה. התוכן נשמר בזיכרון בלבד. */
export interface LoadedReferenceImage {
  sequence: number;
  kind: ReferenceImageKind;
  pageLabel: string | null;
  /** שם הקובץ – להצגה בלבד; אינו נשמר ואינו נשלח. */
  file: string;
  sha256: string;
  widthPx: number;
  heightPx: number;
  byteSize: number;
  bytes: Uint8Array;
}

export interface ImageSetReadResult {
  /** התמונות, ממוינות לפי מקומן ברצף. ריק כשיש ממצא כלשהו. */
  images: LoadedReferenceImage[];
  issues: ImageSetIssue[];
  /** מספר הקבצים שלא נקראו (תמונת תצוגה מקדימה, קבצים שאינם באינדקס). */
  ignoredFiles: number;
  /** האם נמצאה תמונת תצוגה מקדימה (`Preview.jpg`), שאינה נקראת. */
  previewIgnored: boolean;
}

export interface ImageSetReadOptions {
  /**
   * בדיקת פענוח של הדפדפן (למשל `createImageBitmap`). `false` – התמונה אינה ניתנת
   * לפענוח. בבדיקות מוזרקת פונקציה מדומה, כי ב-jsdom אין פענוח תמונות.
   */
  decode?: (bytes: Uint8Array) => Promise<boolean>;
}

function issue(code: ImageSetIssueCode, detail: string | null = null, file: string | null = null): ImageSetIssue {
  return { code, line: null, column: null, file, detail };
}

function rejected(issues: ImageSetIssue[], ignoredFiles = 0, previewIgnored = false): ImageSetReadResult {
  return { images: [], issues, ignoredFiles, previewIgnored };
}

export type ImageSetRoot = { found: 'one'; prefix: string } | { found: 'none' } | { found: 'several' };

/**
 * מאתר את שורש הסט: `index.csv` בשורש, או בתיקייה אחת בלבד שמתחתיו (ארכיון ZIP
 * שנוצר מתיקייה). `prefix` הוא הנתיב של התיקייה, עם `/` בסופו, או מחרוזת ריקה.
 */
export function findImageSetRoot(paths: readonly string[]): ImageSetRoot {
  const atRoot = paths.filter((path) => path.toLowerCase() === INDEX_FILE);
  if (atRoot.length > 1) return { found: 'several' };
  if (atRoot.length === 1) return { found: 'one', prefix: '' };
  const nested = paths.filter((path) => {
    const parts = path.split('/');
    return parts.length === 2 && parts[1]?.toLowerCase() === INDEX_FILE;
  });
  if (nested.length > 1) return { found: 'several' };
  const first = nested[0];
  return first === undefined
    ? { found: 'none' }
    : { found: 'one', prefix: first.slice(0, first.length - INDEX_FILE.length) };
}

/** קורא ובודק סט תמונות מתוך רשימת קבצים. */
export async function readImageSet(
  files: readonly ImageSetFile[],
  options: ImageSetReadOptions = {},
): Promise<ImageSetReadResult> {
  if (files.length > MAX_SET_FILES) return rejected([issue('too_many_files')]);

  const found = findImageSetRoot(files.map((file) => file.path));
  if (found.found === 'none') return rejected([issue('index_missing')], files.length);
  if (found.found === 'several') return rejected([issue('index_duplicate')], files.length);
  const root = found.prefix;

  const inRoot = files.filter((file) => file.path.startsWith(root));
  const relative = (file: ImageSetFile): string => file.path.slice(root.length);
  const indexFile = inRoot.find((file) => relative(file).toLowerCase() === INDEX_FILE);
  const previewIgnored = inRoot.some((file) => relative(file).toLowerCase() === PREVIEW_FILE);

  // תמונות בתיקיית References בלבד; שם התיקייה אינו תלוי באותיות, שם הקובץ כן.
  const references = new Map<string, ImageSetFile[]>();
  for (const file of inRoot) {
    const parts = relative(file).split('/');
    if (parts.length === 2 && parts[0]?.toLowerCase() === REFERENCES_FOLDER && parts[1] !== undefined) {
      const list = references.get(parts[1]) ?? [];
      list.push(file);
      references.set(parts[1], list);
    }
  }

  if (indexFile === undefined) return rejected([issue('index_missing')], files.length, previewIgnored);
  if (indexFile.size > MAX_INDEX_BYTES) {
    return rejected([issue('index_unreadable', 'too_large')], files.length - 1, previewIgnored);
  }
  const indexBytes = await indexFile.read();
  if (!indexBytes.ok) {
    return rejected([issue('index_unreadable', indexBytes.detail)], files.length - 1, previewIgnored);
  }
  let indexText: string;
  try {
    indexText = new TextDecoder('utf-8', { fatal: true }).decode(indexBytes.data);
  } catch {
    return rejected([issue('index_unreadable', 'not_utf8')], files.length - 1, previewIgnored);
  }

  const index = parseStimulusIndex(indexText);
  const ignoredFiles = files.length - 1 - index.entries.length;
  if (index.issues.length > 0) return rejected(index.issues, files.length - 1, previewIgnored);

  const issues: ImageSetIssue[] = [];
  const images: LoadedReferenceImage[] = [];
  let totalBytes = 0;
  // אחת אחרי השנייה, כדי שהזיכרון יגדל רק בגודל התמונות עצמן.
  for (const entry of index.entries) {
    const matches = references.get(entry.file) ?? [];
    const file = matches[0];
    if (file === undefined || matches.length > 1) {
      issues.push({
        ...issue('image_missing', matches.length > 1 ? 'ambiguous' : null, entry.file),
        line: entry.line,
        column: 'file',
      });
      continue;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      issues.push(issue('image_too_large', null, entry.file));
      continue;
    }
    totalBytes += file.size;
    if (totalBytes > MAX_SET_IMAGE_BYTES) return rejected([issue('set_too_large')], ignoredFiles, previewIgnored);

    const read = await file.read();
    if (!read.ok) {
      issues.push(issue('invalid_image', read.detail, entry.file));
      continue;
    }
    const png = inspectPng(read.data);
    if (!png.ok) {
      issues.push(issue('invalid_image', png.issue, entry.file));
      continue;
    }
    if (options.decode !== undefined) {
      let decoded: boolean;
      try {
        decoded = await options.decode(read.data);
      } catch {
        decoded = false;
      }
      if (!decoded) {
        issues.push(issue('invalid_image', 'decode_failed', entry.file));
        continue;
      }
    }
    images.push({
      sequence: entry.sequence,
      kind: entry.kind,
      pageLabel: entry.pageLabel,
      file: entry.file,
      sha256: await sha256Hex(read.data),
      widthPx: png.widthPx,
      heightPx: png.heightPx,
      byteSize: read.data.length,
      bytes: read.data,
    });
  }

  if (issues.length > 0) return rejected(issues, ignoredFiles, previewIgnored);
  return { images, issues: [], ignoredFiles, previewIgnored };
}

/** קורא תמונת PNG בודדת למקום אחד ברצף. הסוג ומספר העמוד הם של המקום ואינם נלקחים מהקובץ. */
export async function readSingleReferenceImage(
  file: { name: string; size: number; read: () => Promise<Uint8Array> },
  slot: { sequence: number; kind: ReferenceImageKind; pageLabel: string | null },
  options: ImageSetReadOptions = {},
): Promise<ImageSetReadResult> {
  if (file.size > MAX_IMAGE_BYTES) return rejected([issue('image_too_large')]);
  let bytes: Uint8Array;
  try {
    bytes = await file.read();
  } catch {
    return rejected([issue('invalid_image', 'read_failed')]);
  }
  const png = inspectPng(bytes);
  if (!png.ok) return rejected([issue('invalid_image', png.issue)]);
  if (options.decode !== undefined && !(await options.decode(bytes).catch(() => false))) {
    return rejected([issue('invalid_image', 'decode_failed')]);
  }
  return {
    images: [
      {
        ...slot,
        file: file.name,
        sha256: await sha256Hex(bytes),
        widthPx: png.widthPx,
        heightPx: png.heightPx,
        byteSize: bytes.length,
        bytes,
      },
    ],
    issues: [],
    ignoredFiles: 0,
    previewIgnored: false,
  };
}

/** קורא סט תמונות מתוך ארכיון ZIP שנקרא לזיכרון. */
export async function readImageSetFromZip(
  bytes: Uint8Array,
  options: ImageSetReadOptions = {},
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Promise<ImageSetReadResult> {
  const directory = readZipDirectory(bytes, limits);
  if (!directory.ok) return rejected([issue('archive_rejected', directory.issue)]);
  const files: ImageSetFile[] = directory.entries
    .filter((entry) => !entry.isDirectory)
    .map((entry) => ({
      path: entry.name,
      size: entry.uncompressedSize,
      read: async (): Promise<ImageSetReadOutcome> => {
        const extracted = await extractZipEntry(bytes, entry, limits);
        return extracted.ok ? { ok: true, data: extracted.data } : { ok: false, detail: extracted.issue };
      },
    }));
  const result = await readImageSet(files, options);
  // דפדפן שאינו פורס ZIP: מומלץ לבחור את התיקייה עצמה.
  if (result.issues.some((found) => found.detail === 'inflate_unavailable')) {
    return rejected([issue('archive_unsupported_browser')], result.ignoredFiles, result.previewIgnored);
  }
  return result;
}

/** קובץ שנבחר בבורר תיקיות, לפני קריאתו. */
export interface SelectedFolderFile {
  /** הנתיב היחסי שהדפדפן מסר (`webkitRelativePath`), כולל שם התיקייה שנבחרה. */
  relativePath: string;
  size: number;
  read(): Promise<Uint8Array>;
}

/**
 * ממיר את קובצי התיקייה שנבחרה לרשימת קבצי סט: הרכיב הראשון בנתיב (שם התיקייה
 * שנבחרה) מוסר. נתיב לא בטוח (`..`, רכיב ריק, לוכסן הפוך) נשאר מחוץ לסט ונספר
 * כקובץ שלא נקרא.
 */
export function folderFilesToImageSet(files: readonly SelectedFolderFile[]): ImageSetFile[] {
  const result: ImageSetFile[] = [];
  for (const file of files) {
    const parts = file.relativePath.split('/');
    const rest = parts.slice(1);
    const safe =
      parts.length >= 2 &&
      !file.relativePath.includes('\\') &&
      rest.every((part) => part !== '' && part !== '.' && part !== '..');
    result.push({
      // נתיב ריק אינו מתאים לאינדקס ולא לתיקיית References, ולכן הקובץ אינו נקרא.
      path: safe ? rest.join('/') : '',
      size: file.size,
      read: async (): Promise<ImageSetReadOutcome> => {
        try {
          return { ok: true, data: await file.read() };
        } catch {
          return { ok: false, detail: 'read_failed' };
        }
      },
    });
  }
  return result;
}
