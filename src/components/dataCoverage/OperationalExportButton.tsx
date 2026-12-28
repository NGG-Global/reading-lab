import { FileDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CoverageState } from '../../hooks/useCoverage';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useCapabilities, useReviewerCode, useWorkspace } from '../../hooks/useWorkspace';
import type { AnalysisRun } from '../../models';
import { buildOperationalTables, prepareOperationalExport } from '../../services/coverageExports';
import { downloadFile } from '../../utils/download';
import { formatCount } from '../../utils/format';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';

const PURPOSE: Readonly<Record<string, string>> = {
  'Research_Coverage.csv': 'שורה לכל כפולה בכל קריאה, עם הסטטוס והממצאים.',
  'Participant_Readiness.csv': 'שורה לכל נבדק/ת, עם המוכנות לכל השערה.',
  'Enrichment_Inventory.csv': 'שורה לכל ייצוא של העשרה, עם מצב האימות והאישור.',
  'Outstanding_Findings.csv': 'שורה לכל בעיה פתוחה.',
};

/** הייצוא התפעולי. הרישום נשמר לפני ההורדה; כשהוא נדחה דבר אינו יורד. */
function OperationalExportDialog({ state, run, onClose }: { state: CoverageState; run: AnalysisRun; onClose: () => void }) {
  const { dataset, model, readiness, inventory, issues, gaze } = state;
  const workspace = useWorkspace();
  const researcherCode = useReviewerCode();
  const { save, failure, isBusy } = useSaveAction();
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState<readonly string[] | null>(null);
  const tables = useMemo(
    () => buildOperationalTables({ dataset, model, rows: model.rows, readiness, inventory, issues, runCode: run.code }),
    [dataset, model, readiness, inventory, issues, run.code],
  );
  const runExport = async () => {
    if (researcherCode === null) return;
    const { files, changes } = prepareOperationalExport({
      tables,
      dataset,
      run,
      state: gaze,
      workspace: workspace.kind,
      researcherCode,
      now: new Date(),
    });
    const outcome = await save(changes, `ייצוא תפעולי של כיסוי הנתונים מהריצה ${run.code}`);
    if (!outcome.ok) return;
    for (const file of files) downloadFile(file);
    setDone(files.map((file) => file.filename));
    setConfirmed(false);
  };
  return (
    <Modal
      title="ייצוא תפעולי"
      description={`ריצה ${run.code}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>סגירה</Button>
          <Button variant="primary" disabled={!confirmed || isBusy || researcherCode === null} onClick={() => void runExport()}>
            רישום הייצוא והורדה
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="leading-relaxed text-ink-2">
          הקבצים נועדו לניהול העבודה ואינם קובצי ניתוח. הם כוללים את כל המחקר, בלי קשר לסינון שעל המסך, עם קודי נבדקים בלבד.
        </p>
        <ul className="divide-y divide-line border-y border-line">
          {tables.map((table) => (
            <li key={table.filename} className="py-2">
              <LtrText mono className="font-medium text-ink">
                {table.filename}
              </LtrText>
              <span className="block text-ink-2">
                {PURPOSE[table.filename]} {formatCount(table.rows.length, 'שורה אחת', 'שורות')}.
              </span>
            </li>
          ))}
        </ul>
        {state.registry === 'ready' ? null : <p className="text-warning-ink">רשימת הייצואים השמורים אינה זמינה, ולכן קובץ ההעשרות חלקי.</p>}
        <CheckboxField checked={confirmed} onChange={setConfirmed}>
          אני מאשר/ת שהקבצים נועדו למעקב פנימי של צוות המחקר, ושהייצוא יתועד במחקר.
        </CheckboxField>
        <SaveFeedback failure={failure} />
        {failure === null ? null : <p className="text-danger-ink">רישום הייצוא נכשל, ולכן דבר לא הורד.</p>}
        {done === null ? null : (
          <p role="status" className="text-success-ink">
            {`הייצוא נרשם, והורדו ${formatCount(done.length, 'קובץ אחד', 'קבצים')}.`}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** מוצג רק למי שרשאי/ת לייצא ניתוח; אותן הרשאות ואותו מתג של הייצוא המבוקר. */
export function OperationalExportButton({ state }: { state: CoverageState }) {
  const { canExportAnalysis } = useCapabilities();
  const { activeRun, hasRunChanges } = useGazeImport();
  const [isOpen, setIsOpen] = useState(false);
  if (!canExportAnalysis) return null;
  const hint = activeRun === null ? 'הייצוא נרשם על ריצה שמורה. יש לבחור ריצה.' : hasRunChanges ? 'יש לשמור תחילה את השינויים בריצה.' : null;
  return (
    <div className="space-y-1">
      <Button
        icon={<FileDown size={16} aria-hidden="true" />}
        disabled={hint !== null}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        ייצוא תפעולי
      </Button>
      {hint === null ? null : <p className="max-w-56 text-xs text-ink-2">{hint}</p>}
      {isOpen && activeRun !== null ? (
        <OperationalExportDialog
          state={state}
          run={activeRun}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
