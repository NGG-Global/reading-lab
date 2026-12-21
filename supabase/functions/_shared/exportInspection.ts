// Inspection of an enrichment export (a ZIP archive) in memory (Phase 18A).
//
// Only the four documented CSV files are opened. What leaves this module is the
// documented column names that were found, how many other columns there are, and row
// counts for one recording. Cell values, labels, names and file names never do.

export type ExportFileKind = 'fixations' | 'aoi_fixations' | 'aoi_metrics' | 'sections';

/** `reference_image_px` and `surface_normalized` are mapped; `scene_camera_px` is not. */
export type CoordinateSpace = 'reference_image_px' | 'surface_normalized' | 'scene_camera_px';

export interface InspectedFile {
  kind: ExportFileKind;
  status: 'read' | 'too_large' | 'unreadable';
  /** Documented column names in the header row (sections.csv: structural names), in file order. */
  columns: string[];
  /** Other columns; their names are not returned. */
  otherColumnCount: number;
  timeUnits: ('ns' | 'ms')[];
  coordinates: CoordinateSpace | null;
  /** Rows of the selected recording; `null` when they could not be counted. */
  recordingRows: number | null;
  /** Of these, fixations marked as mapped that carry both coordinates. */
  mappedRows: number | null;
}

export interface ExportInspection {
  files: InspectedFile[];
  hasReferenceImage: boolean;
}

/** Upper bound of one CSV file after decompression. */
export const MAX_CSV_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 1000;
const MAX_REPORTED_COLUMNS = 40;

const FILE_KINDS: Record<string, ExportFileKind> = {
  'fixations.csv': 'fixations',
  'aoi_fixations.csv': 'aoi_fixations',
  'aoi_metrics.csv': 'aoi_metrics',
  'sections.csv': 'sections',
};

/** Column names in the Pupil Labs documentation (docs/pupil-cloud-export-formats.md). */
export const DOCUMENTED_COLUMNS: readonly string[] = [
  'section id',
  'recording id',
  'recording name',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation detected in reference image',
  'fixation detected on surface',
  'fixation status',
  'fixation x [px]',
  'fixation y [px]',
  'fixation x [normalized]',
  'fixation y [normalized]',
  'azimuth [deg]',
  'elevation [deg]',
  'label id',
  'aoi label',
  'fixation duration [ms]',
  'average fixation duration [ms]',
  'total fixations',
  'time to first fixation [ms]',
  'total fixation duration [ms]',
];

/**
 * The columns of sections.csv are not documented, so its structural column names are
 * reported too: only when the row is a header (it names the section and the recording)
 * and only names made of letters with an optional unit – never a digit or a value.
 */
const STRUCTURAL_NAME = /^[a-z][a-z ]{0,48}( \[[a-z]{1,12}\])?$/;

interface ArchiveEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** True when the bytes start like a ZIP archive (a local file header). */
export function hasZipSignature(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Entries of the central directory; `null` for anything unusual (encrypted, ZIP64, damaged). */
function listArchiveEntries(bytes: Uint8Array): ArchiveEntry[] | null {
  if (bytes.byteLength < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 65_557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (count > MAX_ARCHIVE_ENTRIES || offset === 0xffffffff) return null;
  const entries: ArchiveEntry[] = [];
  const names = new TextDecoder('utf-8');
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return null;
    if ((view.getUint16(offset + 8, true) & 1) !== 0) return null;
    const nameLength = view.getUint16(offset + 28, true);
    const next = offset + 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end) return null;
    entries.push({
      name: names.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)),
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      localOffset: view.getUint32(offset + 42, true),
    });
    offset = next;
  }
  return entries;
}

/** The content of one entry, or why it was not read. Stops as soon as the limit is passed. */
async function readArchiveEntry(
  bytes: Uint8Array,
  entry: ArchiveEntry,
  maxBytes: number,
): Promise<Uint8Array | 'too_large' | 'unreadable'> {
  if (entry.uncompressedSize > maxBytes) return 'too_large';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.localOffset + 30 > bytes.byteLength || view.getUint32(entry.localOffset, true) !== 0x04034b50) {
    return 'unreadable';
  }
  const start =
    entry.localOffset + 30 + view.getUint16(entry.localOffset + 26, true) + view.getUint16(entry.localOffset + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) return 'unreadable';
  const data = bytes.slice(start, end);
  if (entry.method === 0) return data;
  if (entry.method !== 8) return 'unreadable';
  try {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const output = new Uint8Array(entry.uncompressedSize);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > output.byteLength) {
        await reader.cancel().catch(() => undefined);
        return 'unreadable';
      }
      output.set(value, size);
      size += value.byteLength;
    }
    return size === output.byteLength ? output : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/** Calls `onRow` for each CSV record. Handles quoted cells, CRLF and a byte order mark. */
export function forEachCsvRow(text: string, onRow: (cells: string[]) => void): void {
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0] !== '') onRow(cells);
    cells = [];
    cell = '';
  };
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    const char = text.charAt(at);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text.charAt(at + 1) === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
    at += 1;
  }
  if (cell !== '' || cells.length > 0) endRow();
}

function normalizeColumn(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function inspectCsv(kind: ExportFileKind, text: string, recordingId: string): InspectedFile {
  let header: string[] | null = null;
  let recordingRows = 0;
  let mappedRows = 0;
  let recordingAt = -1;
  let detectedAt = -1;
  let xAt = -1;
  let yAt = -1;
  forEachCsvRow(text, (cells) => {
    if (header === null) {
      header = cells.map(normalizeColumn);
      recordingAt = header.indexOf('recording id');
      detectedAt = header.findIndex((name) => name.startsWith('fixation detected '));
      xAt = header.findIndex((name) => name.startsWith('fixation x ['));
      yAt = header.findIndex((name) => name.startsWith('fixation y ['));
      return;
    }
    if (recordingAt < 0 || (cells[recordingAt] ?? '').trim().toLowerCase() !== recordingId) return;
    recordingRows += 1;
    if (
      (cells[detectedAt] ?? '').trim().toLowerCase() === 'true' &&
      (cells[xAt] ?? '').trim() !== '' &&
      (cells[yAt] ?? '').trim() !== ''
    ) {
      mappedRows += 1;
    }
  });
  const names: string[] = header ?? [];
  const isSectionsHeader = kind === 'sections' && names.includes('section id') && names.includes('recording id');
  const columns = [
    ...new Set(
      names.filter((name) => DOCUMENTED_COLUMNS.includes(name) || (isSectionsHeader && STRUCTURAL_NAME.test(name))),
    ),
  ].slice(0, MAX_REPORTED_COLUMNS);
  const isFixations = kind === 'fixations';
  const coordinates: CoordinateSpace | null = !isFixations
    ? null
    : columns.includes('fixation detected in reference image') && columns.includes('fixation x [px]')
      ? 'reference_image_px'
      : columns.includes('fixation detected on surface') && columns.includes('fixation x [normalized]')
        ? 'surface_normalized'
        : columns.includes('fixation x [px]')
          ? 'scene_camera_px'
          : null;
  return {
    kind,
    status: 'read',
    columns,
    otherColumnCount: names.length - columns.length,
    timeUnits: (['ns', 'ms'] as const).filter((unit) => columns.some((name) => name.endsWith(`[${unit}]`))),
    coordinates,
    // An empty file has no recording column and no rows: zero rows is what was measured.
    recordingRows: recordingAt >= 0 || names.length === 0 ? recordingRows : null,
    mappedRows: isFixations && detectedAt >= 0 && xAt >= 0 && yAt >= 0 && recordingAt >= 0 ? mappedRows : null,
  };
}

/** Inspects an enrichment export; `null` when it is not a readable ZIP archive. */
export async function inspectEnrichmentExport(
  bytes: Uint8Array,
  recordingId: string,
  maxCsvBytes: number = MAX_CSV_BYTES,
): Promise<ExportInspection | null> {
  const entries = listArchiveEntries(bytes);
  if (entries === null) return null;
  const files: InspectedFile[] = [];
  let hasReferenceImage = false;
  for (const entry of entries) {
    const base = (entry.name.split('/').pop() ?? '').toLowerCase();
    if (/^reference_image\.(png|jpe?g)$/.test(base)) hasReferenceImage = true;
    const kind = FILE_KINDS[base];
    // One file of each kind; a second one is not expected and not read.
    if (kind === undefined || files.some((file) => file.kind === kind)) continue;
    const unread: InspectedFile = {
      kind,
      status: 'unreadable',
      columns: [],
      otherColumnCount: 0,
      timeUnits: [],
      coordinates: null,
      recordingRows: null,
      mappedRows: null,
    };
    const content = await readArchiveEntry(bytes, entry, maxCsvBytes);
    if (typeof content === 'string') {
      files.push({ ...unread, status: content });
      continue;
    }
    try {
      files.push(inspectCsv(kind, new TextDecoder('utf-8', { fatal: true }).decode(content), recordingId));
    } catch {
      files.push(unread);
    }
  }
  return { files, hasReferenceImage };
}
