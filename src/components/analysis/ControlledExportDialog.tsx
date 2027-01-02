import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useReviewerCode, useWorkspace } from '../../hooks/useWorkspace';
import type { AnalysisRun, StudyDataset } from '../../models';
import {
  EXCLUSIONS_EXPORT_FILENAME,
  referenceCode,
  toExportFile,
  type AnalysisExportTable,
  type ChildAnalysis,
} from '../../services/analysisExports';
import {
  analysisStateSha256,
  analysisVersionLabel,
  analysisWarnings,
  buildExportRecordChanges,
  buildManifest,
  MANIFEST_FILENAME,
} from '../../services/analysisManifest';
import { exportableTables, integrityWarnings } from '../../services/integrityExports';
import type { IntegrityReport } from '../../services/dataIntegrity';
import type { CountableSection } from '../../services/printAttention';
import { toIsoDate } from '../../utils/dates';
import { downloadFile } from '../../utils/download';
import { formatCount, formatNumber } from '../../utils/format';
import { MEASUREMENT_SOURCE_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';

export interface ControlledExportScope {
  run: AnalysisRun;
  tables: readonly AnalysisExportTable[];
  analyses: readonly ChildAnalysis[];
  sections: readonly CountableSection[];
  sessionSelections: Readonly<Record<string, string>>;
  cdiScoringVerified: boolean;
  verifiedSectionCount: number;
  storedSectionCount: number;
  outdatedSectionCount: number;
  /** סתירות פתוחות חוסמות את הקבצים שהן נוגעות להם (שלב 21B). */
  integrity: IntegrityReport;
}

/**
 * ייצוא ניתוח מבוקר (שלב 14): בחירת היקף, מספרי השורות, גרסת הניתוח, אזהרות על נתונים
 * חסרים ואישור מפורש. רישום הייצוא נשמר לפני ההורדה; במסד הנתונים השרת מאשר אותו רק
 * למנהל/ת מחקר, כשמתג הייצוא של המחקר הופעל ידנית. כשהרישום נדחה – דבר אינו יורד.
 */
export function ControlledExportDialog({
  dataset,
  scope,
  onClose,
}: {
  dataset: StudyDataset;
  scope: ControlledExportScope;
  onClose: () => void;
}) {
  const workspace = useWorkspace();
  const reviewerCode = useReviewerCode();
  const { save, failure, isBusy } = useSaveAction();
  const { tables, blockedFilenames } = useMemo(() => exportableTables(scope.tables, scope.analyses, scope.integrity), [scope]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(tables.map((table) => table.filename)),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState(false);

  const allFiles = useMemo(() => scope.tables.map(toExportFile), [scope.tables]);
  const stateSha256 = useMemo(
    () =>
      analysisStateSha256({
        runCode: scope.run.code,
        files: allFiles,
        sections: scope.sections,
        sessionSelections: scope.sessionSelections,
        cdiScoringVerified: scope.cdiScoringVerified,
      }),
    [allFiles, scope],
  );
  const warnings = useMemo(
    () => [
      ...analysisWarnings(scope.analyses, {
        cdiScoringVerified: scope.cdiScoringVerified,
        storedSectionCount: scope.storedSectionCount,
        outdatedSectionCount: scope.outdatedSectionCount,
      }),
      ...integrityWarnings(scope.integrity),
    ],
    [scope],
  );
  const chosenTables = tables.filter((table) => selected.has(table.filename));

  const runExport = async () => {
    if (reviewerCode === null || chosenTables.length === 0) return;
    const now = new Date();
    const manifest = buildManifest({
      runCode: scope.run.code,
      measurementSource: scope.run.measurementSource,
      verifications: dataset.analysisCoordinateVerifications.filter(
        (entry) => entry.runId === scope.run.id && entry.withdrawnAt === null,
      ),
      stateSha256,
      workspace: workspace.kind,
      asOf: toIsoDate(now),
      tables: chosenTables,
      analyses: scope.analyses,
      sections: scope.sections,
      verifiedSectionCount: scope.verifiedSectionCount,
      storedSectionCount: scope.storedSectionCount,
      warnings,
      referenceCodes: scope.sections.flatMap((section) => referenceCode(dataset, section.referenceImageId) ?? []),
    });
    const files = [...chosenTables.map(toExportFile), manifest];
    const rowCounts = Object.fromEntries([
      ...chosenTables.map((table) => [table.filename, table.rows.length] as const),
      [MANIFEST_FILENAME, 0] as const,
    ]);
    const outcome = await save(
      buildExportRecordChanges({
        dataset,
        runId: scope.run.id,
        stateSha256,
        files,
        rowCounts,
        warnings,
        analyses: scope.analyses,
        researcherCode: reviewerCode,
        now,
      }),
      `ייצוא ניתוח מבוקר מהריצה ${scope.run.code}`,
    );
    if (!outcome.ok) return;
    for (const file of files) downloadFile(file);
    setDone(true);
  };

  return (
    <Modal
      title="ייצוא ניתוח מבוקר"
      description="הקבצים כוללים קודי נבדקים ושדות מחקר מאושרים בלבד: ללא שמות, פרטי קשר, קישורים להקלטות, מדיה, טקסט חופשי, מזהי רשומות או זהות משתמשים. המערכת אינה מריצה מבחן סטטיסטי."
      onClose={onClose}
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            סגירה
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={!confirmed || chosenTables.length === 0 || isBusy || reviewerCode === null}
              onClick={() => {
                void runExport();
              }}
            >
              רישום הייצוא והורדה
            </Button>
            <Button variant="ghost" onClick={onClose}>
              ביטול
            </Button>
          </div>
        )
      }
    >
      <div className="space-y-4 text-sm">
        {done ? (
          <p role="status" className="text-success-ink">
            הייצוא נרשם ({formatCount(chosenTables.length + 1, 'קובץ אחד', 'קבצים')}, כולל המניפסט) והקבצים הורדו.
          </p>
        ) : null}
        <SaveFeedback failure={failure} />
        {failure === 'forbidden' ? (
          <p className="text-danger-ink">
            השרת לא אישר את הייצוא: ייצוא ניתוח מותר למנהלי מחקר בלבד, וכאשר מתג הייצוא של המחקר הופעל. דבר לא הורד.
          </p>
        ) : null}

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-ink-2">ריצה</dt>
          <dd>
            <LtrText mono>{scope.run.code}</LtrText>
          </dd>
          <dt className="text-ink-2">מקור המדידה</dt>
          <dd>{MEASUREMENT_SOURCE_LABELS[scope.run.measurementSource]}</dd>
          <dt className="text-ink-2">גרסת הניתוח</dt>
          <dd>
            <LtrText mono>{analysisVersionLabel(scope.run.code, stateSha256)}</LtrText>
          </dd>
          <dt className="text-ink-2">ילדים</dt>
          <dd>{formatNumber(scope.analyses.length)}</dd>
          <dt className="text-ink-2">מקטעים שנספרו</dt>
          <dd>
            {formatNumber(scope.verifiedSectionCount)} אומתו מול הקבצים · {formatNumber(scope.storedSectionCount)} לפי
            הסכומים השמורים
          </dd>
        </dl>

        <fieldset className="space-y-1">
          <legend className="mb-1 font-semibold text-ink">היקף הייצוא</legend>
          {tables.map((table) => (
            <CheckboxField
              key={table.filename}
              checked={selected.has(table.filename)}
              disabled={done}
              onChange={(checked) => {
                setSelected((current) => {
                  const next = new Set(current);
                  if (checked) next.add(table.filename);
                  else next.delete(table.filename);
                  return next;
                });
              }}
            >
              <LtrText mono>{table.filename}</LtrText> – {formatCount(table.rows.length, 'שורה אחת', 'שורות')}
              {table.filename === EXCLUSIONS_EXPORT_FILENAME && blockedFilenames.length > 0 ? ' (H3 בלבד)' : ''}
            </CheckboxField>
          ))}
          {blockedFilenames.length === 0 ? null : (
            <div role="alert" className="rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-danger-ink">
              <p>
                קבצים שאינם זמינים עד להכרעה בסתירות בעמוד{' '}
                <Link to="/integrity" className="underline underline-offset-2">
                  תקינות נתוני המחקר
                </Link>
                :
              </p>
              <ul className="list-disc ps-5">
                {blockedFilenames.map((name) => (
                  <li key={name}>
                    <LtrText mono>{name}</LtrText>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-ink-2">
            <LtrText mono>{MANIFEST_FILENAME}</LtrText> נכלל תמיד: גרסת המפרט והניתוח, גיבוב כל קובץ, מספרי השורות
            והעמודות, האזהרות והעקיבות.
          </p>
        </fieldset>

        <section aria-labelledby="export-warnings-heading" className="space-y-1">
          <h3 id="export-warnings-heading" className="font-semibold text-ink">
            אזהרות על נתונים חסרים
          </h3>
          {warnings.length === 0 ? (
            <p className="text-ink-2">אין אזהרות.</p>
          ) : (
            <ul className="space-y-0.5 text-xs">
              {warnings.map((warning) => (
                <li key={warning.code}>
                  <LtrText mono>{warning.code}</LtrText>: {formatNumber(warning.count)}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-ink-2">
            ערך חסר נכתב כתא ריק ואינו 0. ילד/ה שאינו/ה זכאי/ת להשערה מופיע/ה בקובץ ההחרגות עם קוד הסיבה.
          </p>
        </section>

        {done ? null : (
          <CheckboxField checked={confirmed} onChange={setConfirmed}>
            אני מאשר/ת שהייצוא נועד לניתוח המחקר, שהוא כולל שדות מחקר פסאודונימיים מאושרים בלבד, ושהוא יתועד במחקר
            (ריצה, גרסת הניתוח, הקבצים, מספרי השורות והאזהרות).
          </CheckboxField>
        )}
      </div>
    </Modal>
  );
}
