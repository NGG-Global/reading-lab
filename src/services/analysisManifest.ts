import type {
  AnalysisCoordinateVerification,
  AnalysisExportFile,
  AnalysisExportFileName,
  AnalysisExportRecord,
  AnalysisExportWarning,
  AnalysisMeasurementSource,
  DatasetChanges,
  ObservationExportScope,
  ReconciliationStatus,
  StudyDataset,
} from '../models';
import { sha256Text } from '../utils/sha256';
import {
  toExportFile,
  type AnalysisExportTable,
  type ChildAnalysis,
} from './analysisExports';
import { ANALYSIS_SPEC_VERSION } from './analysisRuns';
import type { ExportFile } from './exportCsv';
import { createIdAllocator } from './ids';
import type { CountableSection } from './printAttention';

/*
 * מניפסט הניתוח, האזהרות על נתונים חסרים, מזהה מצב הניתוח ורישום הייצוא (שלב 14).
 *
 * מזהה מצב הניתוח (`analysis_state_sha256`) הוא SHA-256 של מה שקובע את הנתונים: גרסת
 * המפרט, קוד הריצה, תוכן כל קובצי ה-CSV, הטביעות של המקטעים שנספרו, בחירות המפגשים
 * ואישור שדה ה-CDI-III. אותו מצב – אותו מזהה. המניפסט אינו כולל זהות משתמש, שמות
 * קבצים, מזהי רשומות, מזהי הקלטות, זמנים או מדיה.
 */

export const MANIFEST_FILENAME: AnalysisExportFileName = 'Analysis_Manifest.json';
export const MANIFEST_MIME_TYPE = 'application/json;charset=utf-8';

/** אזהרות על נתונים חסרים ועל מקורם, לפי קוד, עם מספר הילדים או המקטעים. */
export function analysisWarnings(
  analyses: readonly ChildAnalysis[],
  options: { cdiScoringVerified: boolean; storedSectionCount: number; outdatedSectionCount: number },
): AnalysisExportWarning[] {
  const counts = new Map<string, number>();
  const add = (code: string, count = 1) => {
    if (count > 0) counts.set(code, (counts.get(code) ?? 0) + count);
  };
  for (const analysis of analyses) {
    if (!analysis.h1.eligible) add(`h1_${analysis.h1.reason}`);
    if (!analysis.h2.eligible) add(`h2_${analysis.h2.reason}`);
    if (analysis.h3.outcome.status !== 'eligible') add(`h3_${analysis.h3.outcome.reason}`);
    if (analysis.pa.session !== null) {
      if (analysis.pa.hebrew.ratio === null) add('pa_he_missing');
      if (analysis.pa.english.ratio === null) add('pa_en_missing');
    }
  }
  if (!options.cdiScoringVerified) add('cdi_scoring_not_verified');
  add('sections_counted_from_stored_totals', options.storedSectionCount);
  add('saved_sections_outdated', options.outdatedSectionCount);
  return [...counts.entries()]
    .map(([code, count]) => ({ code: code.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64), count }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** גיבוב לכל קובץ פעם אחת: קובץ תצפיות יכול להכיל מאות אלפי שורות. */
const fileHashes = new WeakMap<ExportFile, string>();

function hashOf(file: ExportFile): string {
  let sha256 = fileHashes.get(file);
  if (sha256 === undefined) {
    sha256 = fileSha256(file.content);
    fileHashes.set(file, sha256);
  }
  return sha256;
}

/** תוכן קובץ כבתים לגיבוב: כפי שיורד (UTF-8, כולל סימן סדר הבתים של קובצי ה-CSV). */
export function fileSha256(content: string): string {
  return sha256Text(content);
}

export interface AnalysisStateInput {
  runCode: string | null;
  files: readonly ExportFile[];
  /** המקטעים שנספרו, עם הטביעות שלהם כשישנן. */
  sections: readonly (CountableSection & {
    contextSha256?: string;
    configurationSha256?: string;
    dataSha256?: string | null;
  })[];
  sessionSelections: Readonly<Record<string, string>>;
  cdiScoringVerified: boolean;
}

export function analysisStateSha256(input: AnalysisStateInput): string {
  return sha256Text(
    JSON.stringify([
      'analysis-state-2',
      ANALYSIS_SPEC_VERSION,
      input.runCode,
      input.files.map((file) => [file.filename, hashOf(file)]),
      input.sections
        .filter((section) => section.counted)
        .map((section) => [
          section.key,
          section.contextSha256 ?? null,
          section.configurationSha256 ?? null,
          section.dataSha256 ?? null,
          section.sourceFileShas,
          section.referenceImageId,
          section.aoiVersion,
          section.measurementSource,
          section.local?.aoi?.geometrySha256 ?? null,
          section.local?.algorithm ?? null,
        ])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
      Object.entries(input.sessionSelections).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      input.cdiScoringVerified,
    ]),
  );
}

/** גרסת הניתוח הקריאה: קוד הריצה ו-12 התווים הראשונים של מזהה המצב. */
export function analysisVersionLabel(runCode: string | null, stateSha256: string): string {
  return `${runCode ?? 'LOCAL'}@${stateSha256.slice(0, 12)}`;
}

export interface ManifestInput {
  runCode: string | null;
  measurementSource: AnalysisMeasurementSource;
  /** אימותי הקואורדינטות הפעילים של הריצה (שלב 18B). ריק במקור `pupil_aoi`. */
  verifications: readonly AnalysisCoordinateVerification[];
  stateSha256: string;
  workspace: 'demo' | 'database';
  asOf: string;
  tables: readonly AnalysisExportTable[];
  analyses: readonly ChildAnalysis[];
  sections: readonly CountableSection[];
  verifiedSectionCount: number;
  storedSectionCount: number;
  warnings: readonly AnalysisExportWarning[];
  referenceCodes: readonly string[];
  /** הקבצים שכבר נבנו מהטבלאות, כדי לא לבנות קובץ גדול פעמיים. */
  files?: readonly ExportFile[];
  /** תיאור ייצוא ברמת התצפית (שלב 18E). בלעדיו המניפסט זהה לגרסה 2. */
  observations?: ObservationManifest;
  /** קובצי מעקב תפעוליים (שלב 21A), שאינם קובצי ניתוח. */
  isOperational?: boolean;
}

export interface ObservationManifest {
  export_scope: ObservationExportScope;
  is_primary_research_export: boolean;
  /** האם נכללו כל הנבדקים וההקלטות, או רק חלק שנבחר. */
  selection: 'all' | 'participants' | 'recordings';
  /** שמות השדות שסוננו. ערך חיפוש חופשי אינו נרשם. */
  filtered_by: string[];
  reconciliation: ReconciliationStatus;
  observation_rows: number;
  included_rows: number;
  timestamps: string;
}

/** גרסאות ה-AOI המקומיות של המקטעים שנספרו: תמונה, מספר גרסה וגיבוב הגאומטריה. */
function localDefinitions(sections: readonly CountableSection[]) {
  const definitions = new Map<string, { image_sha256: string; version: number; geometry_sha256: string }>();
  for (const section of sections) {
    const aoi = section.local?.aoi;
    if (aoi == null) continue;
    definitions.set(`${aoi.imageSha256}|${aoi.geometrySha256}|${String(aoi.versionNumber)}`, {
      image_sha256: aoi.imageSha256,
      version: aoi.versionNumber,
      geometry_sha256: aoi.geometrySha256,
    });
  }
  return [...definitions.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value);
}

/**
 * המניפסט של הייצוא, כ-JSON דטרמיניסטי. מתאר את הקבצים (שם, גיבוב, מספר שורות ועמודות),
 * את המספרים, האזהרות והעקיבות. אין בו זהות משתמש, שמות קבצים מקומיים, מזהי רשומות או
 * הקלטות, זמנים או מדיה.
 */
export function buildManifest(input: ManifestInput): ExportFile {
  const files = input.tables.map((table) => {
    const file = input.files?.find((entry) => entry.filename === table.filename) ?? toExportFile(table);
    return { name: table.filename, sha256: hashOf(file), rows: table.rows.length, columns: [...table.headers] };
  });
  const counted = input.sections.filter((section) => section.counted);
  const manifest = {
    format: 'daniel-test-analysis-manifest',
    manifest_version: input.observations === undefined ? 2 : 3,
    spec_version: ANALYSIS_SPEC_VERSION,
    analysis_run: input.runCode,
    analysis_state_sha256: input.stateSha256,
    analysis_version: analysisVersionLabel(input.runCode, input.stateSha256),
    workspace: input.workspace,
    as_of: input.asOf,
    measurement: {
      source: input.measurementSource,
      classification_algorithms: [...new Set(counted.flatMap((section) => section.local?.algorithm ?? []))].sort(),
      aoi_definitions: localDefinitions(counted),
      // רק אימותים שמקטע שנספר נשען עליהם. בלי זהות המאמת/ת ומועד: אלה נשמרים בריצה בלבד.
      coordinate_verifications: input.verifications
        .filter((entry) => counted.some((section) => section.local?.verificationId === entry.id))
        .map((entry) => ({
          enrichment_sha256: entry.groupSha256,
          source_format: entry.sourceFormat,
          coordinate_convention: entry.convention,
          export_image_sha256: entry.exportImageSha256,
          library_image_sha256: entry.libraryImageSha256,
          image_width_px: entry.imageWidthPx,
          image_height_px: entry.imageHeightPx,
          dimension_basis: entry.dimensionBasis,
        }))
        .sort((a, b) => (a.enrichment_sha256 < b.enrichment_sha256 ? -1 : 1)),
    },
    ...(input.observations === undefined ? {} : { observations: input.observations }),
    ...(input.isOperational === true ? { purpose: 'operational follow-up; not a research dataset', is_primary_research_export: false } : {}),
    statistics: 'none: no inferential test was run; the files are prepared for JASP',
    participant_identifier:
      'participant_id is the participant code exactly as stored (text; leading zeros and letter suffixes are significant); analysis_id is P_ followed by participant_id',
    missing_values: 'empty cell; a true zero is written as 0',
    counts: {
      children: input.analyses.length,
      h1_rows: input.analyses.filter((analysis) => analysis.h1.eligible).length,
      h2_rows: input.analyses.filter((analysis) => analysis.h2.eligible).length,
      h3_rows: input.analyses.filter((analysis) => analysis.h3.outcome.status === 'eligible').length,
      sections_counted: counted.length,
      sections_reverified_with_files: input.verifiedSectionCount,
      sections_from_stored_totals: input.storedSectionCount,
    },
    files,
    warnings: input.warnings.map((warning) => ({ code: warning.code, count: warning.count })),
    provenance: {
      gaze_source_sha256: [...new Set(counted.flatMap((section) => section.sourceFileShas))].sort(),
      reference_images: [...new Set(input.referenceCodes)].sort(),
      aoi_versions: [...new Set(counted.map((section) => section.aoiVersion))].sort(),
    },
  };
  return {
    filename: MANIFEST_FILENAME,
    mimeType: MANIFEST_MIME_TYPE,
    content: `${JSON.stringify(manifest, null, 2)}\n`,
  };
}

export interface ExportRecordInput {
  dataset: StudyDataset;
  runId: string;
  stateSha256: string;
  files: readonly ExportFile[];
  rowCounts: Readonly<Record<string, number>>;
  warnings: readonly AnalysisExportWarning[];
  analyses: readonly ChildAnalysis[];
  researcherCode: string;
  now: Date;
}

/** רישום הייצוא: הריצה, מצב הניתוח, הקבצים עם גיבוב ומספר שורות, האזהרות והספירות. */
export function buildExportRecordChanges(input: ExportRecordInput): DatasetChanges {
  const files: AnalysisExportFile[] = input.files.map((file) => ({
    name: file.filename as AnalysisExportFileName,
    sha256: hashOf(file),
    rowCount: input.rowCounts[file.filename] ?? 0,
  }));
  const record: AnalysisExportRecord = {
    id: createIdAllocator('AE', 4, input.dataset.analysisExports.map((entry) => entry.id))(),
    runId: input.runId,
    analysisStateSha256: input.stateSha256,
    specVersion: ANALYSIS_SPEC_VERSION,
    files,
    warnings: input.warnings.slice(0, 100).map((warning) => ({ ...warning })),
    childCount: input.analyses.length,
    h1Count: input.analyses.filter((analysis) => analysis.h1.eligible).length,
    h2Count: input.analyses.filter((analysis) => analysis.h2.eligible).length,
    h3Count: input.analyses.filter((analysis) => analysis.h3.outcome.status === 'eligible').length,
    exportedBy: input.researcherCode,
    exportedAt: input.now.toISOString(),
  };
  return { analysisExports: [record] };
}
