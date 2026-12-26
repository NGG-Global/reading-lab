import type { ArchivePurityIssue, BookArchiveManifest, BookPackageSource, ImageSetIssue } from '../models';
import { sha256Hex } from '../utils/sha256';
import { findArchiveImpurities } from './archivePurity';
import {
  findImageSetRoot,
  folderFilesToImageSet,
  readImageSet,
  type ImageSetFile,
  type ImageSetReadOptions,
  type LoadedReferenceImage,
  type SelectedFolderFile,
} from './stimulusImport';
import { DEFAULT_ZIP_LIMITS, extractZipEntry, readZipDirectory, type ZipEntry } from './zipArchive';

/*
 * קריאה ובדיקה של חבילת ספר לפני העלאה לענן (שלב 19A): קובץ ZIP אחד, שני קבצים משלימים
 * של אותו ספר, או תיקייה שנפרסה. הבחירה אינה מעלה דבר.
 *
 * קבצים משלימים נבדקים כתיקייה וירטואלית אחת, רק אחרי שהמשתמש/ת קבע/ה שהם אותו ספר.
 * הבדיקה מחזיקה בזיכרון חבילה אחת בכל רגע: אחריה נשארים המטא-נתונים והכריכה בלבד,
 * והקבצים נקראים ונבדקים שוב בהעלאה.
 */

/**
 * גודל חלק של ZIP מקורי: 6 MiB. Supabase ממליצה על העלאה רגילה לקבצים עד 6MB, ולכן כל
 * חלק נשלח בבקשה אחת, נבדק בגיבוב משלו, ורק הוא נשלח שוב אחרי הפרעה.
 */
export const ARCHIVE_PART_BYTES = 6 * 1024 * 1024;

/** מספר הקבצים המרבי שמרכיבים ספר אחד. */
export const MAX_PACKAGE_ARCHIVES = 4;

/** קובץ שנבחר במכשיר. השם מוצג על המסך בלבד. */
export interface PickedFile {
  name: string;
  size: number;
  read: () => Promise<Uint8Array>;
}

export type BookPackageInput =
  | { source: 'single_zip' | 'complementary_zips'; files: readonly PickedFile[] }
  | { source: 'folder'; files: readonly SelectedFolderFile[] };

export interface BookPackageReadOptions extends ImageSetReadOptions {
  decodePreview?: (bytes: Uint8Array) => Promise<boolean>;
}

export type PackageImage = Omit<LoadedReferenceImage, 'bytes'>;

export interface InspectedArchive {
  manifest: BookArchiveManifest;
  /** ריק – הארכיון נקי ואפשר לשמור אותו כפי שהוא. */
  impurities: ArchivePurityIssue[];
}

/** סיכום של חבילה שנבדקה, בלי תוכן התמונות. */
export interface BookPackageReview {
  source: BookPackageSource;
  images: PackageImage[];
  cover: { sha256: string; bytes: Uint8Array } | null;
  issues: ImageSetIssue[];
  ignoredFiles: number;
  /** גודל הבחירה במכשיר. */
  selectedBytes: number;
  imageBytes: number;
  contentSha256: string;
  archives: InspectedArchive[];
}

/** חבילה פתוחה, עם התוכן: לשימוש בזמן הבדיקה או ההעלאה בלבד. */
export interface OpenedBookPackage {
  images: LoadedReferenceImage[];
  issues: ImageSetIssue[];
  ignoredFiles: number;
  archives: { bytes: Uint8Array; impurities: ArchivePurityIssue[] }[];
}

function issueOf(code: ImageSetIssue['code'], detail: string | null = null): ImageSetIssue {
  return { code, line: null, column: null, file: null, detail };
}

/**
 * גיבוב התוכן של ספר: הרצף, הסוגים, תוויות העמודים וגיבובי התמונות. אינו תלוי בשמות
 * הקבצים, באופן האריזה או בדחיסה, ולכן אותו ספר ב-ZIP ובתיקייה הוא אותה חבילה.
 */
export function bookContentSha256(
  images: readonly Pick<PackageImage, 'sequence' | 'kind' | 'pageLabel' | 'sha256'>[],
): Promise<string> {
  const ordered = [...images]
    .sort((a, b) => a.sequence - b.sequence)
    .map((image) => [image.sequence, image.kind, image.pageLabel, image.sha256]);
  return sha256Hex(new TextEncoder().encode(JSON.stringify(ordered)));
}

/** שורש הארכיון: התיקייה שבה האינדקס, או זו שבה תיקיית התמונות (חלק שאין בו אינדקס). */
function rootOf(paths: readonly string[]): string | null {
  const byIndex = findImageSetRoot(paths);
  if (byIndex.found === 'one') return byIndex.prefix;
  const roots = new Set(
    paths.flatMap((path) => {
      const match = /^((?:[^/]+\/)?)references\/[^/]+$/i.exec(path);
      return match === null ? [] : [match[1] ?? ''];
    }),
  );
  const [only] = roots;
  return roots.size === 1 && only !== undefined ? only : null;
}

interface ArchiveView {
  bytes: Uint8Array;
  entries: ZipEntry[];
  root: string;
}

type ArchivesResult = { ok: true; archives: ArchiveView[] } | { ok: false; issues: ImageSetIssue[] };

async function readArchives(files: readonly PickedFile[]): Promise<ArchivesResult> {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > DEFAULT_ZIP_LIMITS.maxArchiveBytes) return { ok: false, issues: [issueOf('archive_rejected', 'too_large')] };
  const archives: ArchiveView[] = [];
  for (const file of files) {
    let bytes: Uint8Array;
    try {
      bytes = await file.read();
    } catch {
      return { ok: false, issues: [issueOf('archive_rejected', 'read_failed')] };
    }
    const directory = readZipDirectory(bytes);
    if (!directory.ok) return { ok: false, issues: [issueOf('archive_rejected', directory.issue)] };
    const paths = directory.entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name);
    const root = rootOf(paths);
    if (root === null) {
      return { ok: false, issues: [issueOf(files.length === 1 ? 'index_missing' : 'part_without_images')] };
    }
    archives.push({ bytes, entries: directory.entries, root });
  }
  return { ok: true, archives };
}

function isPreview(relative: string): boolean {
  return relative.toLowerCase() === 'preview.jpg';
}

/** פותח חבילה, קורא את כל התמונות ובודק אותן. */
export async function openBookPackage(
  input: BookPackageInput,
  options: BookPackageReadOptions = {},
): Promise<OpenedBookPackage> {
  if (input.source === 'folder') {
    const result = await readImageSet(folderFilesToImageSet(input.files), options);
    return { images: result.images, issues: result.issues, ignoredFiles: result.ignoredFiles, archives: [] };
  }
  const rejected = (issues: ImageSetIssue[]): OpenedBookPackage => ({ images: [], issues, ignoredFiles: 0, archives: [] });
  if (input.files.length > MAX_PACKAGE_ARCHIVES) return rejected([issueOf('too_many_files')]);
  const read = await readArchives(input.files);
  if (!read.ok) return rejected(read.issues);

  const seen = new Set<string>();
  const files: ImageSetFile[] = [];
  let overlap = false;
  for (const { bytes, entries, root } of read.archives) {
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const inRoot = entry.name.startsWith(root);
      const path = inRoot ? entry.name.slice(root.length) : `outside/${entry.name}`;
      const isContent = inRoot && /^(index\.csv|references\/[^/]+)$/i.test(path);
      if (isContent && seen.has(path.toLowerCase())) overlap = true;
      seen.add(path.toLowerCase());
      files.push({
        path,
        size: entry.uncompressedSize,
        read: async () => {
          const extracted = await extractZipEntry(bytes, entry);
          return extracted.ok ? extracted : { ok: false, detail: extracted.issue };
        },
      });
    }
  }
  if (overlap) return rejected([issueOf('parts_overlap')]);
  const result = await readImageSet(files, options);
  if (result.issues.some((found) => found.detail === 'inflate_unavailable')) {
    return rejected([issueOf('archive_unsupported_browser')]);
  }

  const archives: OpenedBookPackage['archives'] = [];
  if (result.issues.length === 0) {
    const names = new Set(result.images.map((image) => image.file));
    for (const archive of read.archives) {
      archives.push({ bytes: archive.bytes, impurities: await inspectArchive(archive, names, options) });
    }
  }
  return { images: result.images, issues: result.issues, ignoredFiles: result.ignoredFiles, archives };
}

async function inspectArchive(
  { bytes, entries, root }: ArchiveView,
  imageNames: ReadonlySet<string>,
  options: BookPackageReadOptions,
): Promise<ArchivePurityIssue[]> {
  const imageEntries = new Set<string>();
  let index: ZipEntry | null = null;
  let preview: ZipEntry | null = null;
  const folders = new Set<string>(root === '' ? [] : [root]);
  for (const entry of entries) {
    if (!entry.name.startsWith(root)) continue;
    const path = entry.name.slice(root.length);
    if (entry.isDirectory) {
      if (/^references\/$/i.test(path)) folders.add(entry.name);
    } else if (path.toLowerCase() === 'index.csv') index = entry;
    else if (isPreview(path)) preview = entry;
    else if (/^references\/[^/]+$/i.test(path) && imageNames.has(path.slice('references/'.length))) {
      imageEntries.add(entry.name);
    }
  }
  const contentOf = async (entry: ZipEntry): Promise<Uint8Array> => {
    const extracted = await extractZipEntry(bytes, entry);
    // רשומה שאינה נפרסת נבדקת כתוכן ריק, ולכן הארכיון אינו נחשב נקי.
    return extracted.ok ? extracted.data : new Uint8Array();
  };
  const previewBytes = preview === null ? null : await contentOf(preview);
  return findArchiveImpurities({
    bytes,
    entries,
    imageEntries,
    folders,
    index: index === null ? null : { name: index.name, bytes: await contentOf(index) },
    preview:
      preview === null || previewBytes === null
        ? null
        : {
            name: preview.name,
            bytes: previewBytes,
            decodes: options.decodePreview === undefined || (await options.decodePreview(previewBytes).catch(() => false)),
          },
  });
}

/** המניפסט של ארכיון: הגיבוב של כולו ושל כל חלק לפי הסדר. */
export async function buildArchiveManifest(bytes: Uint8Array, partBytes = ARCHIVE_PART_BYTES): Promise<BookArchiveManifest> {
  const parts: BookArchiveManifest['parts'] = [];
  for (let start = 0; start < bytes.length; start += partBytes) {
    const part = bytes.subarray(start, start + partBytes);
    parts.push({ sha256: await sha256Hex(part), byteSize: part.length });
  }
  return { sha256: await sha256Hex(bytes), byteSize: bytes.length, parts };
}

/** בודק חבילה למסך הסקירה. אינו זורק ואינו מעלה דבר. */
export async function inspectBookPackage(
  input: BookPackageInput,
  options: BookPackageReadOptions = {},
): Promise<BookPackageReview> {
  const opened = await openBookPackage(input, options);
  const archives: InspectedArchive[] = [];
  for (const archive of opened.archives) {
    archives.push({ manifest: await buildArchiveManifest(archive.bytes), impurities: archive.impurities });
  }
  const cover = opened.images.find((image) => image.kind === 'cover') ?? opened.images[0];
  return {
    source: input.source,
    images: opened.images.map(({ bytes: _bytes, ...image }) => image),
    cover: cover === undefined ? null : { sha256: cover.sha256, bytes: cover.bytes },
    issues: opened.issues,
    ignoredFiles: opened.ignoredFiles,
    selectedBytes: input.files.reduce((sum, file) => sum + file.size, 0),
    imageBytes: opened.images.reduce((sum, image) => sum + image.byteSize, 0),
    contentSha256: await bookContentSha256(opened.images),
    archives,
  };
}

/** האם אפשר לשמור את ה-ZIP המקורי: נבחרו קובצי ZIP, וכולם נקיים. */
export function canStoreOriginal(review: BookPackageReview): boolean {
  return review.archives.length > 0 && review.archives.every((archive) => archive.impurities.length === 0);
}
