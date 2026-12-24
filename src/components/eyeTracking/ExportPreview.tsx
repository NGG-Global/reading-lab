import type { AnalysisExportTable } from '../../services/analysisExports';
import { exportColumns } from '../../services/observationExports';
import type { FixationColumnId } from '../../services/fixationColumns';
import { MISSING_VALUE } from '../../utils/format';
import { LtrText } from '../ui/LtrText';

const HEAD = 'whitespace-nowrap px-2.5 py-1.5 text-start font-medium';
const CELL = 'whitespace-nowrap border-t border-line px-2.5 py-1.5';

/** השורות הראשונות של הקובץ כפי שייכתבו, ומילון העמודות שנבחרו. */
export function ExportPreview({ table, columns }: { table: AnalysisExportTable; columns: readonly FixationColumnId[] }) {
  return (
    <div className="space-y-3">
      <div role="region" aria-label={`תצוגה מקדימה של ${table.filename}`} tabIndex={0} className="scroll-thin relative max-h-72 overflow-auto rounded-md border border-line" dir="ltr">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-surface-sunken text-ink-2">
            <tr>
              {table.headers.map((header) => (
                <th key={header} scope="col" className={HEAD}>
                  <LtrText mono>{header}</LtrText>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (
                  <td key={table.headers[column]} className={CELL}>
                    {cell === null || cell === '' ? <span aria-label="תא ריק">{MISSING_VALUE}</span> : <LtrText mono>{String(cell)}</LtrText>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="rounded-md border border-line">
        <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-medium text-ink">משמעות העמודות, היחידות והערכים החסרים</summary>
        <div className="scroll-thin relative max-h-72 overflow-auto border-t border-line">
          <table className="w-full text-xs">
            <thead className="bg-surface-sunken text-ink-2">
              <tr>
                {['עמודה', 'שם במערכת', 'יחידה', 'תא ריק פירושו'].map((heading) => (
                  <th key={heading} scope="col" className={HEAD}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {exportColumns(columns).map((column) => (
                <tr key={column.id}>
                  <td className={CELL}><LtrText mono>{column.id}</LtrText></td>
                  <td className={CELL}>{column.labelHe}</td>
                  <td className={CELL}>{column.dictionary.unit === null ? MISSING_VALUE : <LtrText>{column.dictionary.unit}</LtrText>}</td>
                  <td className={CELL}>{column.dictionary.missing === null ? MISSING_VALUE : <LtrText>{column.dictionary.missing}</LtrText>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
