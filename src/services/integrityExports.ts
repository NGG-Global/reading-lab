import type { AnalysisExportWarning } from '../models';
import { EXCLUSIONS_EXPORT_FILENAME, type AnalysisExportTable, type ChildAnalysis } from './analysisExports';
import type { IntegrityReport } from './dataIntegrity';
import { buildH3ExclusionRows } from './h3Assessment';

/**
 * הקבצים שאפשר לייצא כעת. קובץ שסתירה פתוחה נוגעת לו אינו נכלל. H3 אינו נשען על נתוני מבט:
 * הקובץ שלו נשאר, וקובץ ההחרגות נבנה אז משורות H3 בלבד. השרת אינו בודק סתירות; החסימה
 * היא של הממשק.
 */
export function exportableTables(
  tables: readonly AnalysisExportTable[],
  analyses: readonly ChildAnalysis[],
  integrity: Pick<IntegrityReport, 'blocked'>,
): { tables: AnalysisExportTable[]; blockedFilenames: string[] } {
  const blocked = new Set<string>(integrity.blocked.map((entry) => entry.filename));
  return {
    tables: tables.flatMap((table) => {
      if (!blocked.has(table.filename)) return [table];
      if (table.filename !== EXCLUSIONS_EXPORT_FILENAME) return [];
      return [{ ...table, rows: buildH3ExclusionRows(analyses.map((analysis) => analysis.h3)) }];
    }),
    blockedFilenames: tables.filter((table) => blocked.has(table.filename)).map((table) => table.filename),
  };
}

/** מצב התקינות ברישום הייצוא ובמניפסט: קודים וספירות בלבד. */
export function integrityWarnings(integrity: IntegrityReport): AnalysisExportWarning[] {
  const count = (test: (finding: IntegrityReport['findings'][number]) => boolean) => integrity.findings.filter(test).length;
  return [
    { code: 'integrity_conflicts_open', count: count((finding) => finding.blocksExport) },
    { code: 'integrity_findings_to_review', count: count((finding) => finding.state === 'open' && finding.severity === 'review') },
    { code: 'integrity_findings_kept_by_decision', count: count((finding) => finding.state === 'resolved') },
  ].filter((warning) => warning.count > 0);
}
