import type { AnalysisRun, DatasetChanges } from '../models';
import { toIsoDate } from '../utils/dates';
import { referenceCode, toExportFile, type AnalysisOptions, type ChildAnalysis } from './analysisExports';
import {
  analysisStateSha256,
  analysisWarnings,
  buildExportRecordChanges,
  buildManifest,
  MANIFEST_FILENAME,
} from './analysisManifest';
import type { ExportFile } from './exportCsv';
import { isIncluded, type FixationObservation } from './fixationDataset';
import { buildObservationTables, filteredFields, type ObservationExportInput } from './observationExports';
import type { CountableSection } from './printAttention';

/** הקבצים של ייצוא תצפיות והרישום שלו, מוכנים לשמירה. דבר אינו יורד מכאן. */
export function prepareObservationExport(input: {
  request: ObservationExportInput;
  rows: readonly FixationObservation[];
  run: AnalysisRun;
  state: { analyses: readonly ChildAnalysis[]; sections: readonly CountableSection[]; options: AnalysisOptions };
  workspace: 'demo' | 'database';
  researcherCode: string;
  now: Date;
}): { files: ExportFile[]; changes: DatasetChanges } {
  const { request, rows, run, state, now } = input;
  const { dataset, saved, scope, selection, filters, reconciliation } = request;
  const { analyses, sections, options } = state;
  const tables = buildObservationTables(request, rows);
  const files = tables.map(toExportFile);
  const countOf = (status: string) => (saved ?? []).filter((entry) => entry.status === status).length;
  const verifiedSectionCount = countOf('verified');
  const storedSectionCount = countOf('stored');
  const warnings = analysisWarnings(analyses, {
    cdiScoringVerified: options.cdiScoringVerified,
    storedSectionCount,
    outdatedSectionCount: countOf('outdated'),
  });
  const stateSha256 = analysisStateSha256({
    runCode: run.code,
    files,
    sections,
    sessionSelections: options.sessionSelections,
    cdiScoringVerified: options.cdiScoringVerified,
  });
  const manifest = buildManifest({
    runCode: run.code,
    measurementSource: run.measurementSource,
    verifications: dataset.analysisCoordinateVerifications.filter((entry) => entry.runId === run.id && entry.withdrawnAt === null),
    stateSha256,
    workspace: input.workspace,
    asOf: toIsoDate(now),
    tables,
    files,
    analyses,
    sections,
    verifiedSectionCount,
    storedSectionCount,
    warnings,
    referenceCodes: sections.flatMap((section) => referenceCode(dataset, section.referenceImageId) ?? []),
    observations: {
      export_scope: scope,
      is_primary_research_export: scope === 'approved',
      selection: selection.kind,
      filtered_by: scope === 'exploratory' ? filteredFields(filters) : [],
      reconciliation: reconciliation.status,
      observation_rows: rows.length,
      included_rows: rows.reduce((sum, entry) => sum + (isIncluded(entry) ? 1 : 0), 0),
      timestamps: 'columns ending in _ns are exact integers; read them as text or as 64-bit integers',
    },
  });
  const all = [...files, manifest];
  return {
    files: all,
    changes: buildExportRecordChanges({
      dataset,
      runId: run.id,
      stateSha256,
      files: all,
      rowCounts: Object.fromEntries([...tables.map((table) => [table.filename, table.rows.length] as const), [MANIFEST_FILENAME, 0] as const]),
      warnings,
      analyses,
      researcherCode: input.researcherCode,
      now,
    }),
  };
}
