import { useMemo, useState } from 'react';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import type { GazeAnalysisState } from '../../hooks/useGazeAnalysis';
import { useIntegrityReport } from '../../hooks/useIntegrity';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useReviewerCode, useWorkspace } from '../../hooks/useWorkspace';
import type { AnalysisRun, ObservationExportScope, StudyDataset } from '../../models';
import { DEFAULT_FIXATION_COLUMNS, type FixationColumnId } from '../../services/fixationColumns';
import type { FixationObservation } from '../../services/fixationDataset';
import { countActiveFilters, filterOptionsOf } from '../../services/fixationQuery';
import type { FixationReconciliation } from '../../services/fixationReconciliation';
import {
  exportBlockerOf,
  fixationTable,
  selectExportRows,
  type ExportSelection,
  type ObservationExportBlocker,
} from '../../services/observationExports';
import { prepareObservationExport } from '../../services/observationExportPackage';
import { downloadFile } from '../../utils/download';
import { formatCount, formatNumber } from '../../utils/format';
import { OBSERVATION_EXPORT_SCOPE_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { CheckboxGroup } from '../ui/CheckboxGroup';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { LtrText } from '../ui/LtrText';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ColumnPicker } from './ColumnPicker';
import { ExportPreview } from './ExportPreview';

const PREVIEW_ROWS = 10;

const SCOPES: readonly { value: ObservationExportScope; label: string; hint: string }[] = [
  { value: 'approved', label: OBSERVATION_EXPORT_SCOPE_LABELS.approved, hint: 'כל התצפיות של המקטעים שנספרו, אחרי התאמה מלאה לסכומים המאושרים.' },
  { value: 'exploratory', label: OBSERVATION_EXPORT_SCOPE_LABELS.exploratory, hint: 'מה שעבר את הסינון בלשונית הפיקסציות. אינו קובץ ניתוח ראשי.' },
  { value: 'quality_control', label: OBSERVATION_EXPORT_SCOPE_LABELS.quality_control, hint: 'תצפיות שלא נכללו או שיש עליהן ממצא.' },
];
const SELECTIONS: readonly { value: ExportSelection['kind']; label: string }[] = [
  { value: 'all', label: 'הכול' },
  { value: 'participants', label: 'נבדקים' },
  { value: 'recordings', label: 'הקלטות' },
];
const BLOCKER_TEXT: Record<ObservationExportBlocker, string> = {
  nothing_selected: 'אין תצפיות בבחירה הזאת.',
  not_reconciled: 'התצפיות אינן תואמות את הסכומים המאושרים. הייצוא המאושר חסום עד שהסיבה תימצא; הסכומים לא שונו.',
  files_missing: 'חלק מהמקטעים שנספרו נשענים על קבצים שאינם פתוחים. יש לפתוח את כולם לפני ייצוא מאושר.',
  integrity_conflict: 'יש סתירה מהותית פתוחה בנתונים שנספרים. יש להכריע בה בעמוד תקינות נתוני המחקר לפני ייצוא מאושר.',
  nothing_counted: 'אין בריצה מקטע מאושר שנספר.',
};

export interface ObservationExportFormProps {
  dataset: StudyDataset;
  run: AnalysisRun;
  state: GazeAnalysisState;
  observations: readonly FixationObservation[];
  reconciliation: FixationReconciliation;
}

/** בחירת התוכן, העמודות והאישור. הרישום נשמר לפני ההורדה; כשהוא נדחה דבר אינו יורד. */
export function ObservationExportForm({ dataset, run, state, observations, reconciliation }: ObservationExportFormProps) {
  const { filters, starts, raw } = useEyeTracking();
  const workspace = useWorkspace();
  const reviewerCode = useReviewerCode();
  const { save, failure, isBusy } = useSaveAction();
  const [scope, setScope] = useState<ObservationExportScope>('approved');
  const [kind, setKind] = useState<ExportSelection['kind']>('all');
  const [values, setValues] = useState<readonly string[]>([]);
  const [columns, setColumns] = useState<readonly FixationColumnId[]>(DEFAULT_FIXATION_COLUMNS);
  const [showColumns, setShowColumns] = useState(false);
  const [withRaw, setWithRaw] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [isPreparing, setPreparing] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);

  const { report: integrity } = useIntegrityReport(dataset, state);
  const options = useMemo(() => filterOptionsOf(observations), [observations]);
  const selection = useMemo<ExportSelection>(() => (kind === 'all' ? { kind } : { kind, values }), [kind, values]);
  const rows = useMemo(() => selectExportRows({ scope, observations, filters, selection }), [scope, observations, filters, selection]);
  const preview = useMemo(() => fixationTable(scope, rows.slice(0, PREVIEW_ROWS), columns, starts), [scope, rows, columns, starts]);
  const blocker = exportBlockerOf(scope, rows.length, reconciliation, integrity.blocked.length > 0);
  const canAddRaw = scope === 'exploratory' && raw?.kind === 'raw_fixations';
  const activeFilters = countActiveFilters(filters);

  // כל שינוי בתוכן מבטל את האישור שניתן לתוכן הקודם.
  const change = (apply: () => void) => {
    apply();
    setConfirmed(false);
    setDone(null);
  };
  const runExport = async () => {
    if (reviewerCode === null || blocker !== null) return;
    setPreparing(true);
    // בניית קובץ גדול תופסת את הדפדפן: ההודעה מוצגת לפניה.
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      const prepared = prepareObservationExport({
        request: { dataset, scope, observations, saved: state.saved, reconciliation, filters, selection, columns, starts, raw: canAddRaw && withRaw ? raw : null },
        rows,
        run,
        state,
        workspace: workspace.kind,
        researcherCode: reviewerCode,
        now: new Date(),
      });
      const outcome = await save(prepared.changes, `ייצוא תצפיות (${OBSERVATION_EXPORT_SCOPE_LABELS[scope]}) מהריצה ${run.code}`);
      if (!outcome.ok) return;
      for (const file of prepared.files) downloadFile(file);
      setDone(prepared.files.map((file) => file.filename));
      setConfirmed(false);
    } finally {
      setPreparing(false);
    }
  };

  return (
    <div className="space-y-5">
      <ChoiceGroup legend="תוכן הייצוא" name="observation-export-scope" options={SCOPES} value={scope} columns="lg:grid-cols-3" onChange={(next) => { change(() => { setScope(next); }); }} />
      {scope === 'exploratory' ? (
        <p className="text-sm text-ink-2">
          {activeFilters === 0 ? 'לא הופעל סינון, ולכן נכללות כל התצפיות הפתוחות.' : `מופעלים ${formatCount(activeFilters, 'מסנן אחד', 'מסננים')}.`} שמות
          הקבצים מתחילים ב-<LtrText mono>Exploratory</LtrText>, וכל שורה מסומנת בעמודה <LtrText mono>export_scope</LtrText>.
        </p>
      ) : null}
      <div className="space-y-2">
        <SegmentedControl
          label="נבדקים והקלטות"
          options={SELECTIONS}
          value={kind}
          onChange={(next) => { change(() => { setKind(next); setValues([]); }); }}
        />
        {kind === 'all' ? null : (
          <CheckboxGroup
            legend={kind === 'participants' ? 'נבדקים לייצוא' : 'הקלטות לייצוא'}
            options={(kind === 'participants' ? options.participants : options.recordings).map((value) => ({ value, label: value }))}
            values={values}
            onChange={(next) => { change(() => { setValues(next); }); }}
          />
        )}
      </div>
      {canAddRaw ? (
        <CheckboxField checked={withRaw} onChange={(checked) => { change(() => { setWithRaw(checked); }); }}>
          צירוף הקיבועים הגולמיים הפתוחים (<LtrText mono>{raw.recordingKey ?? ''}</LtrText>) כקובץ נפרד, בקואורדינטות של מצלמת הסצנה
        </CheckboxField>
      ) : null}
      <div className="space-y-3">
        <Button aria-expanded={showColumns} onClick={() => { setShowColumns(!showColumns); }}>
          בחירת עמודות
        </Button>
        {showColumns ? <ColumnPicker value={columns} onChange={(next) => { change(() => { setColumns(next); }); }} /> : null}
      </div>
      <section aria-labelledby="observation-preview-heading" className="space-y-2">
        <h3 id="observation-preview-heading" className="text-sm font-semibold text-ink">
          תצוגה מקדימה: <LtrText mono>{preview.filename}</LtrText>
        </h3>
        <p role="status" className="text-sm text-ink-2">
          {formatCount(rows.length, 'שורה אחת', 'שורות')} בקובץ התצפיות
          {rows.length > PREVIEW_ROWS ? `, מוצגות ${formatNumber(PREVIEW_ROWS)} הראשונות` : ''}. לייצוא מצורפים קובצי סיכום, מילון נתונים ומניפסט.
        </p>
        {rows.length === 0 ? null : <ExportPreview table={preview} columns={columns} />}
      </section>
      {blocker === null ? null : (
        <p role="alert" className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
          {BLOCKER_TEXT[blocker]}
        </p>
      )}
      <CheckboxField checked={confirmed} disabled={blocker !== null} onChange={setConfirmed}>
        {scope === 'approved'
          ? 'אני מאשר/ת שהייצוא נועד לניתוח המחקר ושהוא יתועד במחקר.'
          : 'אני מאשר/ת שזה אינו קובץ ניתוח ראשי, ושהייצוא יתועד במחקר.'}
      </CheckboxField>
      <Button
        variant="primary"
        disabled={!confirmed || blocker !== null || isBusy || isPreparing || reviewerCode === null}
        onClick={() => { void runExport(); }}
      >
        {isPreparing || isBusy ? 'מכין את הקבצים…' : 'רישום הייצוא והורדה'}
      </Button>
      <SaveFeedback failure={failure} />
      {failure === null ? null : <p className="text-sm text-danger-ink">רישום הייצוא נכשל, ולכן דבר לא הורד.</p>}
      {done === null ? null : (
        <div role="status" className="text-sm text-success-ink">
          <p>הייצוא נרשם והקבצים הורדו:</p>
          <ul className="list-disc ps-5">
            {done.map((name) => (
              <li key={name}><LtrText mono>{name}</LtrText></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
