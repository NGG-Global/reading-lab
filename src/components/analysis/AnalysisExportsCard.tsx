import { Download, FileCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import {
  DICTIONARY_EXPORT_FILENAME,
  EXCLUSIONS_EXPORT_FILENAME,
  H1_EXPORT_FILENAME,
  H2_EXPORT_FILENAME,
  MASTER_EXPORT_FILENAME,
  RECORDING_METRICS_FILENAME,
  SPREAD_METRICS_FILENAME,
  toExportFile,
  type AnalysisExportTable,
} from '../../services/analysisExports';
import type { IntegrityReport } from '../../services/dataIntegrity';
import { formatCsvNumber, type CsvCell } from '../../services/csv';
import { H3_EXPORT_FILENAME } from '../../services/h3Assessment';
import { downloadFile } from '../../utils/download';
import { formatCount } from '../../utils/format';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { MeasurementSourceNote } from './MeasurementSourceNote';
import { ControlledExportDialog, type ControlledExportScope } from './ControlledExportDialog';

/** מספר השורות שמוצגות בתצוגה המקדימה. מספר השורות המלא מוצג תמיד. */
const PREVIEW_ROWS = 8;

const FILE_DESCRIPTIONS: Record<string, string> = {
  [H1_EXPORT_FILENAME]: 'מבחן t למדגמים מזווגים: שורה לכל ילד/ה עם שני יחסים תקפים מאותו מפגש.',
  [H2_EXPORT_FILENAME]: 'רגרסיה מרובה: ממוצע PA, ציון אוצר המילים הגולמי והגיל בחודשים כפי שהוזנו.',
  [H3_EXPORT_FILENAME]: 'מבחן בינומי: כפי שנבנה בשלב 10C, מאותה הכרעה שבלשונית "הכרעת H3".',
  [MASTER_EXPORT_FILENAME]: 'שורה לכל ילד/ה: הסכומים, היחסים, הזכאות לכל השערה, והעקיבות (גיבוב הקבצים, תמונות הייחוס וגרסאות ה-AOI).',
  [EXCLUSIONS_EXPORT_FILENAME]: 'שורה לכל ילד/ה שאינו/ה בקובץ של השערה, עם קוד הסיבה וקודי הפירוט – לכל השערה בנפרד.',
  [RECORDING_METRICS_FILENAME]:
    'שורה לכל הקלטה שיש בה מקטע שנספר: הסכומים ומספרי הקיבועים לכל קטגוריית מבט, ללא יחס, עם סימון המפגש שנבחר.',
  [SPREAD_METRICS_FILENAME]:
    'שורה לכל הקלטה ותמונת ייחוס (כריכה, שער או כפולה): הסכומים לכל קטגוריית מבט. ללא זמנים.',
  [DICTIONARY_EXPORT_FILENAME]: 'מילון המשתנים: שם, קבצים, תיאור, יחידה, ערכים מותרים ומשמעות של תא ריק.',
};

/** הערך כפי שייכתב בקובץ: מספר בנקודה עשרונית, תא ריק לחסר. */
function previewText(cell: CsvCell): string {
  if (cell === null) return '';
  return typeof cell === 'number' ? formatCsvNumber(cell) : cell;
}

/**
 * קובצי הניתוח ל-JASP: תצוגה מקדימה תמיד, והורדה במצב ההדגמה בלבד (`canExport`). המערכת
 * אינה מריצה מבחן סטטיסטי. אין בקבצים מזהי הקלטות, זמנים, מדיה או זהות סוקרים.
 */
export function AnalysisExportsCard({
  dataset,
  tables,
  controlled,
  integrity,
}: {
  dataset: StudyDataset;
  tables: readonly AnalysisExportTable[];
  /** היקף הייצוא המבוקר. `null` – לא נפתחה ריצה. */
  controlled: Omit<ControlledExportScope, 'run' | 'integrity'> | null;
  integrity: IntegrityReport;
}) {
  const { canExport, canExportAnalysis } = useCapabilities();
  const workspace = useWorkspace();
  const { activeRun, hasRunChanges } = useGazeImport();
  const [selected, setSelected] = useState(H1_EXPORT_FILENAME);
  const [exporting, setExporting] = useState(false);
  const blocked = new Set<string>(integrity.blocked.map((entry) => entry.filename));
  const preview = tables.find((table) => table.filename === selected) ?? tables[0];

  return (
    <Card
      title="קובצי הניתוח ל-JASP"
      headingId="analysis-exports-heading"
      description="UTF-8, נקודה עשרונית, יחסים בין 0 ל-1 ללא סימן אחוז, תא ריק לערך חסר. המזהה בכל הקבצים הוא קוד הנבדק/ת כטקסט."
    >
      <div className="space-y-4">
        <MeasurementSourceNote />
        <ul className="divide-y divide-line rounded-lg border border-line">
          {tables.map((table) => (
            <li key={table.filename} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold text-ink">
                  <LtrText mono>{table.filename}</LtrText>
                  <span className="ms-2 text-xs font-normal text-ink-2">
                    {formatCount(table.rows.length, 'שורה אחת', 'שורות')}
                  </span>
                </p>
                <p className="text-xs leading-relaxed text-ink-2">{FILE_DESCRIPTIONS[table.filename]}</p>
                {blocked.has(table.filename) ? <p className="text-xs font-medium text-danger-ink">חסום לייצוא: יש בנתונים סתירה מהותית שטרם הוכרעה.</p> : null}
              </div>
              {canExport ? (
                <Button
                  icon={<Download size={16} aria-hidden="true" />}
                  aria-label={`הורדת ${table.filename}`}
                  disabled={blocked.has(table.filename)}
                  onClick={() => {
                    downloadFile(toExportFile(table));
                  }}
                >
                  הורדה
                </Button>
              ) : null}
            </li>
          ))}
        </ul>

        {blocked.size === 0 ? null : (
          <p role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2.5 text-sm text-danger-ink">
            {`${formatCount(blocked.size, 'קובץ אחד חסום', 'קבצים חסומים')} עד להכרעה בסתירות בעמוד `}
            <Link to="/integrity" className="underline underline-offset-2">
              תקינות נתוני המחקר
            </Link>
            . קובץ H3 אינו מושפע.
          </p>
        )}

        {canExport ? null : (
          <p className="text-xs text-ink-3">
            הורדה ישירה של קבצים ממסד הנתונים המשותף אינה זמינה. התצוגה המקדימה מוצגת לבדיקה.
          </p>
        )}

        <section aria-labelledby="controlled-export-heading" className="space-y-2 rounded-lg border border-line p-3">
          <h3 id="controlled-export-heading" className="text-sm font-semibold text-ink">
            ייצוא ניתוח מבוקר
          </h3>
          {!canExportAnalysis ? (
            <p className="text-xs leading-relaxed text-ink-2">
              {workspace.kind === 'database'
                ? 'ייצוא ניתוח ממסד הנתונים מותר למנהלי מחקר בלבד, וגם אז רק לאחר שמתג הייצוא של המחקר הופעל ידנית במסד הנתונים (כבוי כברירת מחדל). השרת אוכף זאת ומתעד כל ייצוא.'
                : 'ייצוא ניתוח אינו זמין בתפקיד זה.'}
            </p>
          ) : activeRun === null || controlled === null ? (
            <p className="text-xs text-ink-2">
              ייצוא מבוקר נרשם על ריצת ניתוח שמורה. יש לפתוח ריצה או ליצור אחת בכרטיס &quot;ריצת ניתוח שמורה&quot;.
            </p>
          ) : (
            <>
              <p className="text-xs leading-relaxed text-ink-2">
                הייצוא נרשם במחקר לפני ההורדה – הריצה, גרסת הניתוח, הקבצים עם גיבוב ומספר שורות, והאזהרות – וכולל את{' '}
                <LtrText mono>Analysis_Manifest.json</LtrText>.
                {hasRunChanges ? ' יש בריצה שינויים שטרם נשמרו: יש לשמור או לבטל אותם לפני הייצוא.' : ''}
              </p>
              <Button
                variant="primary"
                icon={<FileCheck size={16} aria-hidden="true" />}
                disabled={hasRunChanges}
                onClick={() => {
                  setExporting(true);
                }}
              >
                ייצוא מבוקר…
              </Button>
            </>
          )}
        </section>

        <Field label="הקובץ בתצוגה המקדימה">
          {(control) => (
            <SelectInput
              {...control}
              value={preview?.filename ?? H1_EXPORT_FILENAME}
              options={tables.map((table) => ({ value: table.filename, label: table.filename }))}
              onChange={setSelected}
            />
          )}
        </Field>

        {preview ? (
          <div
            role="region"
            aria-label={`תצוגה מקדימה של ${preview.filename}`}
            tabIndex={0}
            className="relative overflow-x-auto rounded-lg border border-line"
            dir="ltr"
          >
            <table className="w-full border-collapse font-mono text-xs">
              <caption className="px-3 py-2 text-start font-sans text-sm text-ink-2" dir="rtl">
                {preview.rows.length === 0
                  ? 'אין שורות נתונים – הקובץ יכיל את שורת הכותרות בלבד.'
                  : preview.rows.length > PREVIEW_ROWS
                    ? `${String(PREVIEW_ROWS)} השורות הראשונות מתוך ${String(preview.rows.length)}`
                    : preview.rows.length === 1
                      ? 'השורה היחידה'
                      : `כל ${String(preview.rows.length)} השורות`}
              </caption>
              <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
                <tr>
                  {preview.headers.map((header) => (
                    <th key={header} scope="col" className="whitespace-nowrap px-2.5 py-1.5 text-start font-medium">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-b border-line last:border-b-0">
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className="whitespace-nowrap px-2.5 py-1.5 text-start">
                        {previewText(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      {exporting && activeRun !== null && controlled !== null ? (
        <ControlledExportDialog
          dataset={dataset}
          scope={{ ...controlled, run: activeRun, integrity }}
          onClose={() => {
            setExporting(false);
          }}
        />
      ) : null}
    </Card>
  );
}
