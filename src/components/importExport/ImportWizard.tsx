import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import type { ColumnMapping, ImportFileErrorCode, StudyDataset } from '../../models';
import { MAX_IMPORT_FILE_BYTES, parseCsv, type CsvTable } from '../../services/csv';
import { createEmptyDataset } from '../../services/emptyDataset';
import { suggestMapping } from '../../services/importFields';
import { buildImportChanges, buildImportPreview } from '../../services/importPlan';
import { toIsoDate } from '../../utils/dates';
import { hasFileType, readTextFile } from '../../utils/files';
import { formatCount } from '../../utils/format';
import { ConfirmStep } from './ConfirmStep';
import { FileStep } from './FileStep';
import { ImportDone } from './ImportDone';
import { MappingStep } from './MappingStep';
import { ReviewStep } from './ReviewStep';
import { WIZARD_STEP_TITLES, WizardSteps } from './WizardSteps';

type Step = 'file' | 'mapping' | 'review' | 'confirm' | 'done';

const STEP_INDEX: Record<Step, number> = { file: 0, mapping: 1, review: 2, confirm: 3, done: 4 };

interface LoadedFile {
  table: CsvTable;
  mapping: ColumnMapping;
}

interface ImportWizardProps {
  /** הנתונים הקיימים, או `null` כשלא נטענו נתונים. */
  dataset: StudyDataset | null;
}

/**
 * אשף הייבוא. הקובץ נקרא ומעובד בזיכרון הדפדפן בלבד. עד לאישור בשלב האחרון
 * דבר אינו נשמר, וביטול בכל שלב משאיר את הנתונים כפי שהיו.
 */
export function ImportWizard({ dataset }: ImportWizardProps) {
  const { importChanges, isBusy, actionError, lastChange, undoLastChange } = useStudyData();
  const [step, setStep] = useState<Step>('file');
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<ImportFileErrorCode | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [includeReviewRows, setIncludeReviewRows] = useState(true);
  const [result, setResult] = useState<{ count: number; description: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ללא נתונים טעונים הייבוא נבנה מול מערך ריק, שכולל את קטלוג ספרי המחקר.
  const base = useMemo(
    () => dataset ?? createEmptyDataset(toIsoDate(new Date()), 'imported'),
    [dataset],
  );
  const preview = useMemo(
    () =>
      loaded && (step === 'review' || step === 'confirm')
        ? buildImportPreview(base, loaded.table, loaded.mapping)
        : null,
    [base, loaded, step],
  );

  // במעבר בין שלבים המיקוד עובר לכותרת השלב, כדי שקורא מסך יכריז עליה.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      headingRef.current?.focus();
    }
  }, [step]);

  const reset = (message: string | null) => {
    setStep('file');
    setLoaded(null);
    setFileError(null);
    setIncludeReviewRows(true);
    setResult(null);
    setNotice(message);
  };

  const cancel = () => {
    reset('הייבוא בוטל. הנתונים לא השתנו.');
  };

  const handleFile = async (file: File) => {
    setNotice(null);
    setFileError(null);
    if (!hasFileType(file, '.csv', ['text/csv'])) {
      setFileError('not_csv');
      return;
    }
    setIsReading(true);
    const read = await readTextFile(file, MAX_IMPORT_FILE_BYTES);
    setIsReading(false);
    if (!read.ok) {
      setFileError(read.error);
      return;
    }
    const parsed = parseCsv(read.text);
    if (!parsed.ok) {
      setFileError(parsed.error);
      return;
    }
    setLoaded({ table: parsed.table, mapping: suggestMapping(parsed.table.headers) });
    setStep('mapping');
  };

  const confirm = async () => {
    if (!preview) return;
    const { changes, importedCount } = buildImportChanges(base, preview, { includeReviewRows });
    const description = `ייבוא של ${formatCount(importedCount, 'נבדק אחד', 'נבדקים')} מקובץ`;
    const saved = await importChanges(changes, description);
    if (saved) {
      setResult({ count: importedCount, description });
      setLoaded(null);
      setStep('done');
    }
  };

  const stepTitle = step === 'done' ? 'הייבוא הושלם' : WIZARD_STEP_TITLES[STEP_INDEX[step]];

  return (
    <div className="space-y-5">
      <WizardSteps current={STEP_INDEX[step]} />

      <h3
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold text-navy-900 focus:outline-none"
      >
        {step === 'done' ? stepTitle : `שלב ${String(STEP_INDEX[step] + 1)} מתוך 4: ${stepTitle}`}
      </h3>

      {notice ? (
        <p role="status" className="text-sm text-slate-700">
          {notice}
        </p>
      ) : null}

      {step === 'file' ? (
        <FileStep
          onFile={(file) => {
            void handleFile(file);
          }}
          error={fileError}
          isReading={isReading}
        />
      ) : null}

      {step === 'mapping' && loaded ? (
        <MappingStep
          headers={loaded.table.headers}
          rowCount={loaded.table.rows.length}
          mapping={loaded.mapping}
          onChange={(mapping) => {
            setLoaded({ ...loaded, mapping });
          }}
          onCancel={cancel}
          onBack={() => {
            reset(null);
          }}
          onNext={() => {
            setStep('review');
          }}
        />
      ) : null}

      {step === 'review' && preview ? (
        <ReviewStep
          preview={preview}
          stories={base.stories}
          onCancel={cancel}
          onBack={() => {
            setStep('mapping');
          }}
          onNext={() => {
            setStep('confirm');
          }}
        />
      ) : null}

      {step === 'confirm' && preview ? (
        <ConfirmStep
          preview={preview}
          includeReviewRows={includeReviewRows}
          onIncludeReviewRowsChange={setIncludeReviewRows}
          isBusy={isBusy}
          error={actionError}
          onCancel={cancel}
          onBack={() => {
            setStep('review');
          }}
          onConfirm={() => {
            void confirm();
          }}
        />
      ) : null}

      {step === 'done' && result ? (
        <ImportDone
          importedCount={result.count}
          canUndo={lastChange === result.description}
          isBusy={isBusy}
          onUndo={() => {
            void undoLastChange().then(() => {
              reset('הייבוא בוטל. הנתונים חזרו למצבם הקודם.');
            });
          }}
          onRestart={() => {
            reset(null);
          }}
        />
      ) : null}
    </div>
  );
}
